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

describe("bevroren maandcijfers", () => {
  const maand = "2024-07-01";
  const upsert = `insert into public.maandcijfers
      (maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
       reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken)
    values ($1, $2, 0, 0, $3, 0, 0, 0, 0, $4, '{"whatsapp": {"kop": 1, "menu": 5}}')
    on conflict (maand) do update set
      maand = excluded.maand, aanvragen = excluded.aanvragen, grote_klussen = excluded.grote_klussen,
      spam = excluded.spam, gewonnen = excluded.gewonnen,
      verloren = excluded.verloren, open = excluded.open,
      reactie_op_tijd = excluded.reactie_op_tijd,
      reactie_beoordeeld = excluded.reactie_beoordeeld,
      per_categorie = excluded.per_categorie, klikken = excluded.klikken,
      vastgelegd = excluded.vastgelegd`;

  it("laat een bevroren maand nooit dalen, wel stijgen", async () => {
    await terug(db, async () => {
      await legVast(maand, "2024-08-01T00:00:00Z");
      await db.query(
        "update public.maandcijfers set bevroren = now() where maand = $1",
        [maand],
      );
      await alsBlijvend("service_role", undefined, () =>
        db.query(upsert, [maand, 1, 3, '{"gevelreclame": 1, "nieuw": 2}']),
      );
      const { rows } = await db.query(
        `select aanvragen, grote_klussen, gewonnen, verloren, open,
                reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken,
                bevroren is not null as bevroren
         from public.maandcijfers where maand = $1`,
        [maand],
      );
      expect(rows).toEqual([
        {
          aanvragen: 4,
          grote_klussen: 1,
          gewonnen: 3,
          verloren: 1,
          open: 2,
          reactie_op_tijd: 2,
          reactie_beoordeeld: 3,
          per_categorie: { gevelreclame: 4, nieuw: 2 },
          klikken: { whatsapp: { kop: 2, menu: 5 } },
          bevroren: true,
        },
      ]);
    });
  });

  it("laat een niet-bevroren maand gewoon dalen (dagelijks bijwerken)", async () => {
    await terug(db, async () => {
      await legVast(maand, "2024-08-01T00:00:00Z");
      await alsBlijvend("service_role", undefined, () =>
        db.query(upsert, [maand, 1, 0, "{}"]),
      );
      const { rows } = await db.query(
        "select aanvragen from public.maandcijfers where maand = $1",
        [maand],
      );
      expect(rows).toEqual([{ aanvragen: 1 }]);
    });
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
      await expect(
        als(db, "service_role", undefined, () =>
          db.query(
            `insert into public.maandcijfers
               (maand, aanvragen, grote_klussen, spam, gewonnen, verloren,
                open, reactie_op_tijd, reactie_beoordeeld, bevroren)
             values ('2024-09-01', 0, 0, 0, 0, 0, 0, 0, 0, now())`,
          ),
        ),
      ).rejects.toThrow(/permission denied/);
    });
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
          "select public.verwijder_aanvraag_avg($1) as was",
          [aanvraagId],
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

  it("verwijdert voor een eigenaar met MFA: tombstone, logregel en bevroren maand", async () => {
    await terug(db, async () => {
      // De vaste testaanvraag is van maart 2026.
      await legVast("2026-03-01", "2026-04-02T00:00:00Z", 9);
      const verwijder = () =>
        alsBlijvend("authenticated", gebruikers.eigenaar, async () => {
          const { rows } = await db.query<{ was: boolean }>(
            "select public.verwijder_aanvraag_avg($1) as was",
            [aanvraagId],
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
      // De dagelijkse herberekening (nu zonder deze aanvraag) verlaagt niets.
      await alsBlijvend("service_role", undefined, () =>
        db.query(
          "update public.maandcijfers set aanvragen = 8, open = 0 where maand = '2026-03-01'",
        ),
      );
      const { rows } = await db.query(
        "select aanvragen, open, bevroren is not null as bevroren from public.maandcijfers where maand = '2026-03-01'",
      );
      expect(rows).toEqual([{ aanvragen: 9, open: 2, bevroren: true }]);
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
        db.query("select public.verwijder_aanvraag_avg($1)", [aanvraagId]),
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
        { uitkomst: { verwijderde_aanvragen: 1, mislukte_codes: 2 } },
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
    "select public.verwijder_aanvraag_via('test-aanvraag-0001', 'aanvraag_verwijderd')",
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

  it("weigert een onbekende logactie in de verwijderroute", async () => {
    await expect(
      als(db, "service_role", undefined, () =>
        db.query(
          "select public.verwijder_aanvraag_via('test-aanvraag-0001', 'iets_anders')",
        ),
      ),
    ).rejects.toThrow(/onbekende actie/);
  });
});
