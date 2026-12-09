/**
 * Opruimen na de bewaartermijn en verwijderen op verzoek (fase 6,
 * supabase/migrations/…_opruimen_avg.sql): per hele maand, alleen met
 * definitieve maandcijfers, via de tombstone-route, maandcijfers die nooit
 * omlaag gaan, de AVG-functie alleen voor een eigenaar met MFA, en het
 * opruimen van tombstones, mislukte codes en bestanden.
 * Draait met `npm run test:db`.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aanvraagId,
  aantal,
  als,
  gebruikers,
  jwtClaims,
  openTestbestand,
  sluitTestbestand,
  terug,
} from "./hulp";

let db: Client;
/** De eerste van de huidige maand (Nederlandse kalender), JJJJ-MM-DD. */
let huidigeMaand: string;

beforeAll(async () => {
  db = await openTestbestand();
  const { rows } = await db.query<{ maand: string }>(
    "select to_char(public.maand_van(now()), 'YYYY-MM-DD') as maand",
  );
  huidigeMaand = rows[0]?.maand ?? "";
});

afterAll(async () => {
  await sluitTestbestand(db);
});

/**
 * Zoals `als`, maar wat `werk` doet blijft staan (binnen de transactie van
 * het testbestand of een `terug`): rol en claims gaan daarna terug.
 */
async function alsBlijvend<T>(
  rol: "authenticated" | "service_role",
  gebruiker: string | undefined,
  werk: () => Promise<T>,
): Promise<T> {
  await db.query("savepoint blijvend");
  try {
    await db.query(`set local role ${rol}`);
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(
        gebruiker === undefined ? { role: rol } : jwtClaims(gebruiker, rol),
      ),
    ]);
    const uitkomst = await werk();
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims', '', true)");
    await db.query("release savepoint blijvend");
    return uitkomst;
  } catch (fout) {
    // Bij een fout gaat alles van dit blok terug, ook rol en claims.
    await db.query("rollback to savepoint blijvend");
    await db.query("release savepoint blijvend");
    throw fout;
  }
}

/** JJJJ-MM-01 van `maanden` maanden na `maand`. */
function maandPlus(maand: string, maanden: number): string {
  const [jaar, nummer] = maand.split("-").map(Number);
  const datum = new Date(Date.UTC(jaar ?? 0, (nummer ?? 1) - 1 + maanden, 1));
  return datum.toISOString().slice(0, 10);
}

/** Zet een aanvraag neer (als superuser) met deze ontvangsttijd. */
async function aanvraag(id: string, ontvangen: string): Promise<void> {
  await db.query(
    `insert into public.aanvragen
       (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
     values ($1, $2, 'gevelreclame', 'Test', 't@example.com', '0500000000',
       'Groningen', jsonb_build_object('versie', 1, 'id', $1::text))`,
    [id, ontvangen],
  );
}

/** Legt een maand vast (als superuser) op `vastgelegd`. */
async function legVast(
  maand: string,
  vastgelegd: string,
  aanvragen = 4,
): Promise<void> {
  await db.query(
    `insert into public.maandcijfers
       (maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
        reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken, vastgelegd)
     values ($1, $2, 1, 0, 1, 1, 2, 2, 3, '{"gevelreclame": 4}',
       '{"whatsapp": {"kop": 2}}', $3)
     on conflict (maand) do update set vastgelegd = excluded.vastgelegd`,
    [maand, aanvragen, vastgelegd],
  );
}

async function bestaatAanvraag(id: string): Promise<boolean> {
  return (
    (await aantal(db, "select 1 from public.aanvragen where id = $1", [id])) > 0
  );
}

async function ruimOp(maand: string): Promise<number> {
  return alsBlijvend("service_role", undefined, async () => {
    const { rows } = await db.query<{ aantal: number }>(
      "select public.ruim_maand_op($1) as aantal",
      [maand],
    );
    return rows[0]?.aantal ?? -1;
  });
}

describe("welke maanden verlopen zijn", () => {
  it("rekent de maand van 12 maanden geleden nog niet, die daarvoor wel", async () => {
    const { rows } = await db.query<{ twaalf: boolean; dertien: boolean }>(
      `select public.maand_verlopen($1) as twaalf,
              public.maand_verlopen($2) as dertien`,
      [maandPlus(huidigeMaand, -12), maandPlus(huidigeMaand, -13)],
    );
    expect(rows).toEqual([{ twaalf: false, dertien: true }]);
  });

  it.each([
    // Februari 2024 (schrikkeljaar): einde 1 maart 00:00 CET = 29 februari
    // 23:00 UTC; plus 12 maanden met de regel van bewaren_tot: 28 februari
    // 2025 23:00 UTC.
    ["2024-02-01", "2025-02-28T22:59:59Z", false],
    ["2024-02-01", "2025-02-28T23:00:00Z", true],
    // Maart 2025: einde 1 april 00:00 CEST = 31 maart 22:00 UTC.
    ["2025-03-01", "2026-03-31T21:59:59Z", false],
    ["2025-03-01", "2026-03-31T22:00:00Z", true],
    // Oktober 2025: einde 1 november 00:00 CET = 31 oktober 23:00 UTC.
    ["2025-10-01", "2026-10-31T22:59:59Z", false],
    ["2025-10-01", "2026-10-31T23:00:00Z", true],
  ])("maand_verlopen(%s) op %s is %s", async (maand, op, verwacht) => {
    const { rows } = await db.query<{ verlopen: boolean }>(
      "select public.maand_verlopen($1, $2) as verlopen",
      [maand, op],
    );
    expect(rows).toEqual([{ verlopen: verwacht }]);
  });

  it("is consistent met bewaren_tot van de laatste aanvraag van de maand", async () => {
    await terug(db, async () => {
      // Het laatste moment van februari 2024 in Nederland.
      await aanvraag("grens-feb-0001", "2024-02-29T22:59:59.999Z");
      const { rows } = await db.query<{ gelijk: boolean }>(
        `select public.maand_verlopen('2024-02-01', bewaren_tot + interval '1 millisecond') as gelijk
         from public.aanvragen where id = 'grens-feb-0001'`,
      );
      expect(rows).toEqual([{ gelijk: true }]);
    });
  });

  it("geeft alleen maanden met aanvragen die volledig verlopen zijn", async () => {
    await terug(db, async () => {
      const oud = maandPlus(huidigeMaand, -13);
      const bijna = maandPlus(huidigeMaand, -12);
      // De eerste dag van de maand van 12 maanden geleden: deze aanvraag is
      // zelf al verlopen, maar de maand nog niet helemaal.
      await aanvraag("opruim-oud-0001", `${oud}T12:00:00Z`);
      await aanvraag("opruim-bijna-0001", `${bijna}T12:00:00Z`);
      await legVast(oud, "2099-01-01T00:00:00Z");
      const { rows } = await als(db, "service_role", undefined, () =>
        db.query<{ maand: string; definitief: boolean }>(
          "select to_char(maand, 'YYYY-MM-DD') as maand, definitief from public.op_te_ruimen_maanden()",
        ),
      );
      expect(rows).toEqual([{ maand: oud, definitief: true }]);
    });
  });
});

describe("ruim_maand_op", () => {
  // Mei 2024 (zomertijd): van 30 april 22:00 tot 31 mei 22:00 UTC.
  const mei = "2024-05-01";

  async function zetMeiKlaar(): Promise<void> {
    await aanvraag("opruim-april-0001", "2024-04-30T21:59:59.999Z");
    await aanvraag("opruim-mei-00001", "2024-04-30T22:00:00Z");
    await aanvraag("opruim-mei-00002", "2024-05-31T21:59:59.999Z");
    await aanvraag("opruim-juni-0001", "2024-05-31T22:00:00Z");
    await db.query(
      `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
       values ('opruim-mei-00001', 'logo.pdf', 'application/pdf', 10,
         'opruim-mei-00001/bijlage-1.pdf')`,
    );
  }

  it("weigert zonder vastgelegde maandcijfers", async () => {
    await terug(db, async () => {
      await zetMeiKlaar();
      await expect(ruimOp(mei)).rejects.toThrow(/niet definitief/);
      expect(await bestaatAanvraag("opruim-mei-00001")).toBe(true);
    });
  });

  it("weigert als de cijfers vóór het einde van de maand zijn vastgelegd", async () => {
    await terug(db, async () => {
      await zetMeiKlaar();
      // 23:59 op 31 mei in Nederland: de maand liep nog.
      await legVast(mei, "2024-05-31T21:59:00Z");
      await expect(ruimOp(mei)).rejects.toThrow(/niet definitief/);
      expect(await bestaatAanvraag("opruim-mei-00002")).toBe(true);
    });
  });

  it("weigert een maand die nog niet volledig verlopen is, ook met cijfers", async () => {
    await terug(db, async () => {
      const bijna = maandPlus(huidigeMaand, -12);
      await aanvraag("opruim-bijna-0002", `${bijna}T12:00:00Z`);
      await legVast(bijna, "2099-01-01T00:00:00Z");
      await expect(ruimOp(bijna)).rejects.toThrow(/nog niet volledig/);
      expect(await bestaatAanvraag("opruim-bijna-0002")).toBe(true);
    });
  });

  it("weigert een datum die niet de eerste van de maand is", async () => {
    await expect(ruimOp("2024-05-02")).rejects.toThrow(/eerste dag/);
  });

  it("ruimt precies de hele maand op, met tombstones, logregels en bevroren cijfers", async () => {
    await terug(db, async () => {
      await zetMeiKlaar();
      // Vastgelegd om 00:00 op 1 juni in Nederland: definitief.
      await legVast(mei, "2024-05-31T22:00:00Z");
      expect(await ruimOp(mei)).toBe(2);

      expect(await bestaatAanvraag("opruim-mei-00001")).toBe(false);
      expect(await bestaatAanvraag("opruim-mei-00002")).toBe(false);
      expect(await bestaatAanvraag("opruim-april-0001")).toBe(true);
      expect(await bestaatAanvraag("opruim-juni-0001")).toBe(true);
      expect(
        await aantal(
          db,
          "select 1 from public.bijlagen where aanvraag_id = 'opruim-mei-00001'",
        ),
      ).toBe(0);
      expect(
        await aantal(
          db,
          "select 1 from public.verwijderde_aanvragen where id like 'opruim-mei-%'",
        ),
      ).toBe(2);
      expect(
        await aantal(
          db,
          "select 1 from public.logboek where actie = 'aanvraag_opgeruimd' and aanvraag_id like 'opruim-mei-%' and wie is null",
        ),
      ).toBe(2);
      const { rows } = await db.query<{ bevroren: boolean }>(
        "select bevroren is not null as bevroren from public.maandcijfers where maand = $1",
        [mei],
      );
      expect(rows).toEqual([{ bevroren: true }]);

      // Een opgeruimde maand ligt vast: niet meer opnieuw vast te leggen.
      await expect(
        alsBlijvend("service_role", undefined, () =>
          db.query(
            "update public.maandcijfers set aanvragen = 0 where maand = $1",
            [mei],
          ),
        ),
      ).rejects.toThrow(/ligt vast/);

      // Nog een keer: niets meer te doen, geen fout.
      expect(await ruimOp(mei)).toBe(0);
      // Een import van een opgeruimde aanvraag komt niet terug.
      const { rows: import_ } = await als(db, "service_role", undefined, () =>
        db.query<{ uitkomst: string }>(
          `select public.importeer_aanvraag(
             jsonb_build_object(
               'id', 'opruim-mei-00001', 'ontvangen', '2024-04-30T22:00:00Z',
               'categorie', 'gevelreclame', 'naam', 'T', 'email', 't@example.com',
               'telefoon', '0500000000', 'plaats', 'G',
               'record', jsonb_build_object('versie', 1, 'id', 'opruim-mei-00001')),
             '[]'::jsonb) as uitkomst`,
        ),
      );
      expect(import_).toEqual([{ uitkomst: "verwijderd" }]);
    });
  });
});

/** De bijdrage zoals berekenBijdrage() hem maakt. */
function bijdrage(deel: Record<string, unknown> = {}) {
  return JSON.stringify({
    maand: "2026-03-01",
    categorie: "gevelreclame",
    dienst: "3d-freesletters",
    status: "nieuw",
    verdacht: false,
    grote_klus: false,
    reactie: "te-laat-zonder",
    reactie_werktijd_minuten: null,
    eerste_reactie: null,
    ...deel,
  });
}

describe("bijdragen aan de maandcijfers", () => {
  const maand = "2024-07-01";

  async function bijdragen(): Promise<unknown[]> {
    const { rows } = await db.query(
      `select to_char(maand, 'YYYY-MM-DD') as maand, categorie, dienst,
              status, verdacht, grote_klus, reactie, reactie_werktijd_minuten
       from public.verwijderde_bijdragen order by reactie`,
    );
    return rows;
  }

  /** Verwijdert als de server met deze bijdrage; geeft de fout of undefined. */
  async function verwijder(id: string, mee: string | null) {
    return alsBlijvend("service_role", undefined, () =>
      db.query("select public.verwijder_aanvraag($1, $2::jsonb)", [id, mee]),
    );
  }

  it("bewaart de meegegeven bijdrage, gecontroleerd tegen de rij", async () => {
    await terug(db, async () => {
      // Alleen wat deze test neerzet (alles gaat na de test terug).
      await db.query("delete from public.verwijderde_bijdragen");
      await aanvraag("bijdrage-00001", "2024-07-05T08:00:00Z");
      await db.query(
        "update public.aanvragen set status = 'gewonnen', grote_klus = true where id = 'bijdrage-00001'",
      );
      await aanvraag("bijdrage-00002", "2024-07-20T08:00:00Z");
      await db.query(
        "update public.aanvragen set verdacht = true, dienst = 'lichtbakken' where id = 'bijdrage-00002'",
      );
      await legVast(maand, "2024-08-01T00:00:00Z");

      await verwijder(
        "bijdrage-00001",
        bijdrage({
          maand,
          dienst: null,
          status: "gewonnen",
          grote_klus: true,
          reactie: "op-tijd",
          reactie_werktijd_minuten: 23 * 60,
        }),
      );
      await alsBlijvend("authenticated", gebruikers.eigenaar, () =>
        db.query("select public.verwijder_aanvraag_avg($1, $2::jsonb)", [
          "bijdrage-00002",
          bijdrage({ maand, dienst: "lichtbakken", verdacht: true }),
        ]),
      );
      expect(await bijdragen()).toEqual([
        {
          maand,
          categorie: "gevelreclame",
          dienst: null,
          status: "gewonnen",
          verdacht: false,
          grote_klus: true,
          reactie: "op-tijd",
          reactie_werktijd_minuten: 23 * 60,
        },
        {
          maand,
          categorie: "gevelreclame",
          dienst: "lichtbakken",
          status: "nieuw",
          verdacht: true,
          grote_klus: false,
          reactie: "te-laat-zonder",
          reactie_werktijd_minuten: null,
        },
      ]);
      // Geen nummer en geen tijdstip, en een willekeurig id (uuid).
      const { rows: kolommen } = await db.query<{ naam: string; type: string }>(
        `select column_name as naam, data_type as type
         from information_schema.columns
         where table_schema = 'public' and table_name = 'verwijderde_bijdragen'
         order by ordinal_position`,
      );
      expect(kolommen.map((k) => k.naam)).toEqual([
        "id",
        "maand",
        "categorie",
        "dienst",
        "status",
        "verdacht",
        "grote_klus",
        "reactie",
        "reactie_werktijd_minuten",
      ]);
      expect(kolommen[0]?.type).toBe("uuid");
      // De maand is als bevroren gemarkeerd.
      const { rows } = await db.query(
        "select bevroren is not null as bevroren from public.maandcijfers where maand = $1",
        [maand],
      );
      expect(rows).toEqual([{ bevroren: true }]);
    });
  });

  it.each([
    ["een andere maand", { maand: "2024-06-01" }],
    ["een andere status", { status: "verloren" }],
    ["een andere categorie", { categorie: "interieur" }],
    ["spam anders", { verdacht: true }],
    ["een onbekende reactie", { reactie: "snel" }],
    ["minuten zonder reactie", { reactie_werktijd_minuten: 5 }],
    ["geen minuten bij een reactie", { reactie: "op-tijd" }],
    ["negatieve minuten", { reactie: "te-laat", reactie_werktijd_minuten: -1 }],
    [
      "minuten als tekst",
      { reactie: "te-laat", reactie_werktijd_minuten: "5" },
    ],
    ["geen object", null],
  ])(
    "weigert een bijdrage met %s, en verwijdert niets",
    async (_naam, deel) => {
      await terug(db, async () => {
        await aanvraag("bijdrage-00003", "2024-07-05T08:00:00Z");
        const mee =
          deel === null ? JSON.stringify([1]) : bijdrage({ maand, ...deel });
        await expect(verwijder("bijdrage-00003", mee)).rejects.toThrow(
          /past niet bij de aanvraag/,
        );
        expect(await bestaatAanvraag("bijdrage-00003")).toBe(true);
      });
    },
  );

  it("bevroren blokkeert geen correcties binnen het venster", async () => {
    await terug(db, async () => {
      const recent = maandPlus(huidigeMaand, -2);
      await legVast(recent, "2099-01-01T00:00:00Z");
      await db.query(
        "update public.maandcijfers set bevroren = now() where maand = $1",
        [recent],
      );
      await alsBlijvend("service_role", undefined, () =>
        db.query("update public.maandcijfers set open = 0 where maand = $1", [
          recent,
        ]),
      );
      const { rows } = await db.query(
        "select open from public.maandcijfers where maand = $1",
        [recent],
      );
      expect(rows).toEqual([{ open: 0 }]);
    });
  });

  it("verwijdert zonder bijdrage alleen in de lopende maand", async () => {
    await terug(db, async () => {
      await db.query("delete from public.verwijderde_bijdragen");
      // Juli 2024 is voorbij, ook zonder rij in maandcijfers.
      await aanvraag("bijdrage-00004", "2024-07-05T08:00:00Z");
      await expect(verwijder("bijdrage-00004", null)).rejects.toThrow(
        /is voorbij; geef de bijdrage mee/,
      );
      expect(await bestaatAanvraag("bijdrage-00004")).toBe(true);
      // De lopende maand is nog nooit vastgelegd.
      const { rows } = await db.query<{ nu: Date }>("select now() as nu");
      await aanvraag(
        "bijdrage-00005",
        (rows[0]?.nu ?? new Date()).toISOString(),
      );
      await verwijder("bijdrage-00005", null);
      expect(await bestaatAanvraag("bijdrage-00005")).toBe(false);
      expect(await bijdragen()).toEqual([]);
    });
  });

  it("vergelijkt het eerste contact dat de site zag met het logboek", async () => {
    await terug(db, async () => {
      await aanvraag("bijdrage-00006", "2024-07-05T08:00:00Z");
      // Contact vastgelegd door een beheerder (wie gezet), nu.
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: gebruikers.medewerker }),
      ]);
      await db.query(
        `insert into public.logboek (actie, aanvraag_id, details)
         values ('klant_gecontacteerd', 'bijdrage-00006', '{"kanaal": "telefoon"}')`,
      );
      await db.query("select set_config('request.jwt.claims', '', true)");
      const { rows } = await db.query<{ tijd: Date }>(
        "select tijd from public.logboek where aanvraag_id = 'bijdrage-00006'",
      );
      const tijd = rows[0]?.tijd.toISOString() ?? "";
      const basis = {
        maand,
        dienst: null,
        reactie: "te-laat",
        reactie_werktijd_minuten: 1,
      };
      for (const [eerste, fout] of [
        [null, true], // de site zag nog geen contact
        ["2020-01-01T00:00:00.000Z", true],
        ["geen tijd", true],
        [tijd, false],
      ] as const) {
        const mee = bijdrage({ ...basis, eerste_reactie: eerste });
        if (fout) {
          await expect(verwijder("bijdrage-00006", mee)).rejects.toThrow(
            /past niet bij de aanvraag/,
          );
        } else {
          await verwijder("bijdrage-00006", mee);
        }
      }
      expect(await bestaatAanvraag("bijdrage-00006")).toBe(false);
    });
  });

  it("eist het veld eerste_reactie in de bijdrage", async () => {
    await terug(db, async () => {
      await aanvraag("bijdrage-00007", "2024-07-05T08:00:00Z");
      const zonder = JSON.parse(bijdrage({ maand, dienst: null })) as Record<
        string,
        unknown
      >;
      delete zonder.eerste_reactie;
      for (const mee of [zonder, { ...zonder, eerste_reactie: 5 }]) {
        await expect(
          verwijder("bijdrage-00007", JSON.stringify(mee)),
        ).rejects.toThrow(/past niet bij de aanvraag/);
      }
    });
  });

  it("bevriest een maand die wordt vastgelegd terwijl er al bijdragen zijn", async () => {
    await terug(db, async () => {
      await db.query("delete from public.verwijderde_bijdragen");
      await db.query(
        `insert into public.verwijderde_bijdragen
           (maand, categorie, status, verdacht, grote_klus, reactie)
         values ('2024-07-01', 'gevelreclame', 'nieuw', false, false, 'te-laat-zonder')`,
      );
      const leg = (m: string) =>
        alsBlijvend("service_role", undefined, () =>
          db.query(
            `insert into public.maandcijfers
               (maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
                reactie_op_tijd, reactie_beoordeeld)
             values ($1, 1, 0, 0, 0, 0, 1, 0, 0)`,
            [m],
          ),
        );
      await leg("2024-07-01");
      await leg("2024-08-01");
      const { rows } = await db.query(
        `select to_char(maand, 'YYYY-MM-DD') as maand, bevroren is not null as bevroren
         from public.maandcijfers where maand in ('2024-07-01', '2024-08-01')
         order by maand`,
      );
      expect(rows).toEqual([
        { maand: "2024-07-01", bevroren: true },
        { maand: "2024-08-01", bevroren: false },
      ]);
    });
  });

  it("laat een verlopen, bevroren maand die nog niet definitief is gewoon vastleggen", async () => {
    await terug(db, async () => {
      // Vastgelegd vóór het einde van de maand: niet definitief.
      await legVast(maand, "2024-07-20T00:00:00Z");
      await db.query(
        "update public.maandcijfers set bevroren = now() where maand = $1",
        [maand],
      );
      await alsBlijvend("service_role", undefined, () =>
        db.query(
          "update public.maandcijfers set aanvragen = 7, vastgelegd = now() where maand = $1",
          [maand],
        ),
      );
      const { rows } = await db.query(
        "select aanvragen from public.maandcijfers where maand = $1",
        [maand],
      );
      expect(rows).toEqual([{ aanvragen: 7 }]);
    });
  });

  it("eist een bijdrage bij een AVG-verwijdering", async () => {
    await expect(
      alsBlijvend("authenticated", gebruikers.eigenaar, () =>
        db.query("select public.verwijder_aanvraag_avg($1, null)", [
          aanvraagId,
        ]),
      ),
    ).rejects.toThrow(/bijdrage ontbreekt/);
    expect(await bestaatAanvraag(aanvraagId)).toBe(true);
  });

  it("ruimt bijdragen op zodra hun maand verlopen en definitief is", async () => {
    await terug(db, async () => {
      await db.query("delete from public.verwijderde_bijdragen");
      const oud = maandPlus(huidigeMaand, -13);
      const recent = maandPlus(huidigeMaand, -2);
      const zonderCijfers = maandPlus(huidigeMaand, -14);
      for (const m of [oud, recent, zonderCijfers]) {
        await db.query(
          `insert into public.verwijderde_bijdragen
             (maand, categorie, status, verdacht, grote_klus, reactie)
           values ($1, 'gevelreclame', 'nieuw', false, false, 'te-laat-zonder')`,
          [m],
        );
      }
      await legVast(oud, "2099-01-01T00:00:00Z");
      await legVast(recent, "2099-01-01T00:00:00Z");
      const { rows } = await alsBlijvend("service_role", undefined, () =>
        db.query("select public.ruim_hulptabellen_op() as uitkomst"),
      );
      expect(rows[0]?.uitkomst).toMatchObject({ verwijderde_bijdragen: 1 });
      const { rows: over } = await db.query<{ maand: string }>(
        "select to_char(maand, 'YYYY-MM-DD') as maand from public.verwijderde_bijdragen order by maand",
      );
      // Verlopen maar niet vastgelegd: blijft (eerst vastleggen).
      expect(over.map((r) => r.maand)).toEqual([zonderCijfers, recent]);
    });
  });

  it("legt niets vast als er geen aanvraag was", async () => {
    await terug(db, async () => {
      await db.query("delete from public.verwijderde_bijdragen");
      await verwijder("bestaat-niet-001", null);
      expect(await bijdragen()).toEqual([]);
    });
  });

  it("laat alleen de server de bijdragen lezen, en niemand schrijven", async () => {
    await als(db, "service_role", undefined, () =>
      db.query("select * from public.verwijderde_bijdragen"),
    );
    for (const sql of [
      `insert into public.verwijderde_bijdragen
         (maand, categorie, status, verdacht, grote_klus, reactie)
       values ('2024-07-01', 'gevelreclame', 'nieuw', false, false, 'te-laat-zonder')`,
      "update public.verwijderde_bijdragen set verdacht = true",
      "delete from public.verwijderde_bijdragen",
    ]) {
      await expect(
        als(db, "service_role", undefined, () => db.query(sql)),
      ).rejects.toThrow(/permission denied/);
    }
    for (const [rol, gebruiker] of [
      ["anon", undefined],
      ["authenticated", gebruikers.eigenaar],
    ] as const) {
      await expect(
        als(db, rol, gebruiker, () =>
          db.query("select * from public.verwijderde_bijdragen"),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("laat de server bevroren niet zelf zetten of wissen", async () => {
    await terug(db, async () => {
      await legVast(maand, "2024-08-01T00:00:00Z");
      for (const sql of [
        "update public.maandcijfers set bevroren = null where maand = $1",
        "update public.maandcijfers set bevroren = now() where maand = $1",
      ]) {
        await expect(
          als(db, "service_role", undefined, () => db.query(sql, [maand])),
        ).rejects.toThrow(/permission denied/);
      }
    });
  });

  it("laat een upsert zoals PostgREST die doet toe (ook maand in de update)", async () => {
    await terug(db, async () => {
      await alsBlijvend("service_role", undefined, () =>
        db.query(
          `insert into public.maandcijfers
             (maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
              reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken, vastgelegd)
           values ($1, 1, 0, 0, 0, 0, 1, 0, 0, '{}', '{}', now())
           on conflict (maand) do update set maand = excluded.maand,
             aanvragen = excluded.aanvragen, vastgelegd = excluded.vastgelegd`,
          [maand],
        ),
      );
    });
  });
});

describe("cijfer_gegevens", () => {
  it("geeft aanvragen, reacties, bijdragen en klikken van de periode, zonder persoonsgegevens", async () => {
    await terug(db, async () => {
      await db.query("delete from public.verwijderde_bijdragen");
      await aanvraag("cijfer-000001", "2024-07-05T08:00:00Z");
      await aanvraag("cijfer-000002", "2024-09-05T08:00:00Z");
      await db.query(
        `insert into public.verwijderde_bijdragen
           (maand, categorie, status, verdacht, grote_klus, reactie)
         values ('2024-07-01', 'gevelreclame', 'gewonnen', false, true, 'te-laat-zonder')`,
      );
      const { rows } = await als(db, "service_role", undefined, () =>
        db.query<{ g: Record<string, unknown[]> }>(
          "select public.cijfer_gegevens('2024-07-01', '2024-08-01', array['klant_gecontacteerd']) as g",
        ),
      );
      const g = rows[0]?.g;
      expect(g?.aanvragen).toEqual([
        {
          id: "cijfer-000001",
          ontvangen: "2024-07-05T08:00:00+00:00",
          status: "nieuw",
          verdacht: false,
          grote_klus: false,
          categorie: "gevelreclame",
          dienst: null,
        },
      ]);
      expect(g?.bijdragen).toHaveLength(1);
      expect(Object.keys(g ?? {}).sort()).toEqual([
        "aanvragen",
        "bijdragen",
        "klikken",
        "reacties",
      ]);
    });
  });

  it("is alleen voor de server", async () => {
    for (const [rol, gebruiker] of [
      ["anon", undefined],
      ["authenticated", gebruikers.eigenaar],
    ] as const) {
      await expect(
        als(db, rol, gebruiker, () =>
          db.query(
            "select public.cijfer_gegevens('2024-07-01', '2024-07-01', array['klant_gecontacteerd'])",
          ),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe("verwijder_aanvraag_avg", () => {
  async function avg(
    rol: "anon" | "authenticated" | "service_role",
    gebruiker: string | undefined,
    opties: { aal?: "aal1" | "aal2"; ingelogdSecondenGeleden?: number } = {},
  ): Promise<boolean | undefined> {
    return als(
      db,
      rol,
      gebruiker,
      async () => {
        const { rows } = await db.query<{ was: boolean }>(
          "select public.verwijder_aanvraag_avg($1, $2::jsonb) as was",
          [aanvraagId, bijdrage()],
        );
        return rows[0]?.was;
      },
      opties,
    );
  }

  it("weigert anon, een medewerker, een eigenaar zonder MFA, een oud-eigenaar en de server", async () => {
    await expect(avg("anon", undefined)).rejects.toThrow(/permission denied/);
    for (const [gebruiker, opties] of [
      [gebruikers.medewerker, {}],
      [gebruikers.eigenaar, { aal: "aal1" }],
      [gebruikers.eigenaar, { ingelogdSecondenGeleden: 13 * 60 * 60 }],
      [gebruikers.inactieveEigenaar, {}],
      [gebruikers.buitenstaander, {}],
    ] as const) {
      await expect(avg("authenticated", gebruiker, opties)).rejects.toThrow(
        /Alleen voor een eigenaar/,
      );
    }
    await expect(avg("service_role", undefined)).rejects.toThrow(
      /permission denied|Alleen voor een eigenaar/,
    );
    expect(await bestaatAanvraag(aanvraagId)).toBe(true);
  });

  it("verwijdert voor een eigenaar met MFA: tombstone, logregel en bijdrage", async () => {
    await terug(db, async () => {
      // De vaste testaanvraag is van maart 2026.
      await legVast("2026-03-01", "2026-04-02T00:00:00Z", 9);
      const verwijder = () =>
        alsBlijvend("authenticated", gebruikers.eigenaar, async () => {
          const { rows } = await db.query<{ was: boolean }>(
            "select public.verwijder_aanvraag_avg($1, $2::jsonb) as was",
            [aanvraagId, bijdrage()],
          );
          return rows[0]?.was;
        });
      expect(await verwijder()).toBe(true);
      expect(await bestaatAanvraag(aanvraagId)).toBe(false);
      expect(
        await aantal(
          db,
          "select 1 from public.verwijderde_aanvragen where id = $1",
          [aanvraagId],
        ),
      ).toBe(1);
      const { rows: log } = await db.query(
        "select wie, details from public.logboek where actie = 'aanvraag_verwijderd_avg' and aanvraag_id = $1",
        [aanvraagId],
      );
      expect(log).toEqual([{ wie: gebruikers.eigenaar, details: {} }]);
      // De maand is gemarkeerd en de bijdrage staat klaar voor de vastlegging.
      const { rows } = await db.query(
        `select (select bevroren is not null from public.maandcijfers
                 where maand = '2026-03-01') as bevroren,
                (select count(*)::int from public.verwijderde_bijdragen
                 where maand = '2026-03-01') as bijdragen`,
      );
      expect(rows).toEqual([{ bevroren: true, bijdragen: 1 }]);
      // Nog een keer: geen fout, niets meer.
      expect(await verwijder()).toBe(false);
    });
  });

  it("laat de eigenaar daarna de bestanden van die aanvraag wissen, en verder niets", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into storage.objects (bucket_id, name) values
           ('bijlagen', 'test-aanvraag-0002/bijlage-1.pdf')`,
      );
      const wis = (gebruiker: string, naam: string) =>
        als(db, "authenticated", gebruiker, async () => {
          // In een echte Supabase blokkeert een trigger SQL-deletes buiten
          // de Storage API om; die zet deze instelling zelf.
          await db.query("set local storage.allow_delete_query = 'true'");
          const { rowCount } = await db.query(
            "delete from storage.objects where bucket_id = 'bijlagen' and name = $1",
            [naam],
          );
          return rowCount;
        });
      const pad = `${aanvraagId}/bijlage-1.jpg`;
      // Zolang de aanvraag bestaat: niemand.
      expect(await wis(gebruikers.eigenaar, pad)).toBe(0);
      await alsBlijvend("authenticated", gebruikers.eigenaar, () =>
        db.query("select public.verwijder_aanvraag_avg($1, $2::jsonb)", [
          aanvraagId,
          bijdrage(),
        ]),
      );
      expect(await bestaatAanvraag(aanvraagId)).toBe(false);
      expect(await wis(gebruikers.medewerker, pad)).toBe(0);
      expect(await wis(gebruikers.eigenaar, pad)).toBe(1);
      // Een map zonder tombstone (een andere aanvraag): niet.
      expect(
        await wis(gebruikers.eigenaar, "test-aanvraag-0002/bijlage-1.pdf"),
      ).toBe(0);
    });
  });
});

describe("opruimen van bestanden, tombstones en codes", () => {
  it("geeft de server bestanden van verwijderde aanvragen en oude halve uploads", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into public.verwijderde_aanvragen (id) values ('weg-aanvraag-0001')`,
      );
      await db.query(
        `insert into storage.objects (bucket_id, name, created_at, updated_at) values
           ('bijlagen', 'weg-aanvraag-0001/bijlage-1.pdf', now(), now()),
           ('bijlagen', 'half-oud-00001/bijlage-1.pdf', now() - interval '3 days', now() - interval '3 days'),
           ('bijlagen', 'half-oud-00001/bijlage-2.png', now() - interval '3 days', now() - interval '3 days'),
           ('bijlagen', 'half-nieuw-0001/bijlage-1.pdf', now() - interval '3 days', now() - interval '1 hour'),
           ('anders', 'weg-aanvraag-0001/x.pdf', now(), now())`,
      );
      const { rows } = await als(db, "service_role", undefined, () =>
        db.query<{ pad: string }>(
          "select public.op_te_ruimen_bestanden(100) as pad",
        ),
      );
      expect(rows.map((rij) => rij.pad)).toEqual([
        "half-oud-00001/bijlage-1.pdf",
        "half-oud-00001/bijlage-2.png",
        "weg-aanvraag-0001/bijlage-1.pdf",
      ]);
      // Het bestand van de bestaande testaanvraag blijft altijd.
      expect(rows.map((rij) => rij.pad)).not.toContain(
        `${aanvraagId}/bijlage-1.jpg`,
      );
      const { rows: een } = await als(db, "service_role", undefined, () =>
        db.query("select public.op_te_ruimen_bestanden(1) as pad"),
      );
      expect(een).toHaveLength(1);
    });
  });

  it("ruimt alleen tombstones na 13 maanden en mislukte codes na een dag op", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into public.verwijderde_aanvragen (id, verwijderd) values
           ('tomb-oud-000001', now() - interval '13 months 1 day'),
           ('tomb-nieuw-0001', now() - interval '12 months')`,
      );
      await db.query(
        `insert into public.mislukte_codes (user_id, tijd) values
           ($1, now() - interval '25 hours'), ($2, now() - interval '25 hours'),
           ($1, now() - interval '1 hour')`,
        [gebruikers.eigenaar, gebruikers.medewerker],
      );
      const { rows } = await alsBlijvend("service_role", undefined, () =>
        db.query("select public.ruim_hulptabellen_op() as uitkomst"),
      );
      expect(rows).toEqual([
        {
          uitkomst: {
            verwijderde_aanvragen: 1,
            mislukte_codes: 2,
            verwijderde_bijdragen: expect.any(Number),
          },
        },
      ]);
      expect(
        await aantal(
          db,
          "select 1 from public.verwijderde_aanvragen where id like 'tomb-%'",
        ),
      ).toBe(1);
      expect(await aantal(db, "select 1 from public.mislukte_codes")).toBe(1);
    });
  });

  it("laat de server het logboek na 24 maanden opruimen, niet eerder", async () => {
    const { rows } = await als(db, "service_role", undefined, () =>
      db.query<{ aantal: number }>("select public.ruim_logboek_op() as aantal"),
    );
    expect(rows).toEqual([{ aantal: 0 }]);
    expect(
      await aantal(
        db,
        "select 1 from public.logboek where actie = 'test_regel'",
      ),
    ).toBe(1);
  });
});

describe("rechten", () => {
  const serverFuncties = [
    "select public.op_te_ruimen_maanden()",
    "select public.ruim_maand_op('2024-05-01')",
    "select public.op_te_ruimen_bestanden(10)",
    "select public.ruim_hulptabellen_op()",
    "select public.cijfer_gegevens('2024-07-01', '2024-07-01', array['x'])",
    "select public.verwijder_aanvraag_via('test-aanvraag-0001', 'aanvraag_verwijderd', null)",
  ];

  it("laat anon en beheerders de functies van de server niet aanroepen", async () => {
    for (const sql of serverFuncties) {
      for (const [rol, gebruiker] of [
        ["anon", undefined],
        ["authenticated", gebruikers.eigenaar],
        ["authenticated", gebruikers.medewerker],
      ] as const) {
        await expect(
          als(db, rol, gebruiker, () => db.query(sql)),
        ).rejects.toThrow(/permission denied/);
      }
    }
    expect(await bestaatAanvraag(aanvraagId)).toBe(true);
  });

  it("laat ook de server de verwijderroute niet rechtstreeks aanroepen", async () => {
    await expect(
      als(db, "service_role", undefined, () =>
        db.query(
          "select public.verwijder_aanvraag_via('test-aanvraag-0001', 'aanvraag_verwijderd', null)",
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    expect(await bestaatAanvraag(aanvraagId)).toBe(true);
  });

  it("weigert een onbekende logactie in de verwijderroute", async () => {
    await expect(
      terug(db, () =>
        db.query(
          "select public.verwijder_aanvraag_via('test-aanvraag-0001', 'iets_anders', null)",
        ),
      ),
    ).rejects.toThrow(/onbekende actie/);
  });
});
