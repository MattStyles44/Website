/**
 * Fase 2: de server zet aanvragen in de database met importeer_aanvraag() en
 * markeer_mail_mislukt() (supabase/migrations/20261206090000_…). Idempotent,
 * in één transactie, en alleen voor service_role.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bewaarGrens } from "@/lib/offerte/opslag";

import {
  aantal,
  als,
  gebruikers,
  jwtClaims,
  openTestbestand,
  sluitTestbestand,
  terug,
} from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await openTestbestand();
});

afterAll(async () => {
  await sluitTestbestand(db);
});

const geweigerd = /permission denied/;
const id = "import-test-0001";

function rij(overschrijf: Record<string, unknown> = {}) {
  // Gisteren: binnen de bewaartermijn, ook als de test later draait.
  const ontvangen = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const aanvraag = {
    naam: "Sara Mulder",
    email: "sara@mulder.nl",
    telefoon: "0612345678",
    plaats: "Emmen",
    categorie: "interieur",
    details: { breedteCm: 450 },
  };
  return {
    id,
    ontvangen,
    verdacht: false,
    mail_mislukt: false,
    grote_klus: false,
    categorie: "interieur",
    dienst: null,
    naam: "Sara Mulder",
    bedrijf: null,
    email: "sara@mulder.nl",
    telefoon: "0612345678",
    plaats: "Emmen",
    toelichting: null,
    details: aanvraag.details,
    record: {
      versie: 1,
      id,
      ontvangen,
      groteKlus: false,
      aanvraag,
      bijlagen: [
        { naam: "muur.pdf", type: "", bytes: 3, bestand: "bijlage-1.pdf" },
      ],
    },
    ...overschrijf,
  };
}

const bijlagen = [
  {
    naam: "muur.pdf",
    type: "application/pdf",
    bytes: 3,
    opslagpad: `${id}/bijlage-1.pdf`,
  },
];

async function importeer(
  invoer: Record<string, unknown>,
  lijst: unknown[] = bijlagen,
): Promise<string | undefined> {
  const { rows } = await db.query<{ uitkomst: string }>(
    "select public.importeer_aanvraag($1::jsonb, $2::jsonb) as uitkomst",
    [JSON.stringify(invoer), JSON.stringify(lijst)],
  );
  return rows[0]?.uitkomst;
}

async function logregels(actie: string): Promise<number> {
  return aantal(
    db,
    "select * from public.logboek where aanvraag_id = $1 and actie = $2",
    [id, actie],
  );
}

describe("importeer_aanvraag (service_role)", () => {
  it("zet de aanvraag en zijn bijlagen erin, en is daarna idempotent", async () => {
    await als(db, "service_role", undefined, async () => {
      expect(await importeer(rij({ verdacht: true }))).toBe("nieuw");
      const { rows } = await db.query(
        `select status, verdacht, mail_mislukt, grote_klus, categorie, dienst,
                naam, bedrijf, email, telefoon, plaats, toelichting, details,
                record ->> 'id' as record_id
         from public.aanvragen where id = $1`,
        [id],
      );
      expect(rows).toEqual([
        {
          status: "nieuw",
          verdacht: true,
          mail_mislukt: false,
          grote_klus: false,
          categorie: "interieur",
          dienst: null,
          naam: "Sara Mulder",
          bedrijf: null,
          email: "sara@mulder.nl",
          telefoon: "0612345678",
          plaats: "Emmen",
          toelichting: null,
          details: { breedteCm: 450 },
          record_id: id,
        },
      ]);
      const { rows: bestanden } = await db.query(
        "select naam, type, bytes::int, opslagpad from public.bijlagen where aanvraag_id = $1",
        [id],
      );
      expect(bestanden).toEqual(bijlagen);

      // Nog een keer: geen fout, geen dubbele rijen, niet "nieuw".
      expect(await importeer(rij({ verdacht: true }))).toBe("bestond");
      expect(
        await aantal(db, "select * from public.aanvragen where id = $1", [id]),
      ).toBe(1);
      expect(
        await aantal(
          db,
          "select * from public.bijlagen where aanvraag_id = $1",
          [id],
        ),
      ).toBe(1);
    });
  });

  it("laat wat een beheerder wijzigde staan bij een nieuwe import", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij({ verdacht: true }));
      await db.query(
        "update public.aanvragen set status = 'gewonnen', verdacht = false where id = $1",
        [id],
      );
      await importeer(rij({ verdacht: true }));
      const { rows } = await db.query(
        "select status, verdacht from public.aanvragen where id = $1",
        [id],
      );
      expect(rows).toEqual([{ status: "gewonnen", verdacht: false }]);
    });
  });

  it("zet een mislukte mail via een update, met logregel", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij({ mail_mislukt: true }));
      const { rows } = await db.query(
        "select mail_mislukt from public.aanvragen where id = $1",
        [id],
      );
      expect(rows).toEqual([{ mail_mislukt: true }]);
      expect(await logregels("mail_mislukt")).toBe(1);
      // Opnieuw: geen tweede logregel.
      await importeer(rij({ mail_mislukt: true }));
      expect(await logregels("mail_mislukt")).toBe(1);
    });
  });

  it("vult ontbrekende bijlage-rijen aan bij een bestaande aanvraag", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij(), []);
      await importeer(rij());
      expect(
        await aantal(
          db,
          "select * from public.bijlagen where aanvraag_id = $1",
          [id],
        ),
      ).toBe(1);
    });
  });

  it("zet niets neer als een bijlage niet klopt (één transactie)", async () => {
    await als(db, "service_role", undefined, async () => {
      await db.query("savepoint fout");
      await expect(
        importeer(rij(), [
          { ...bijlagen[0], opslagpad: "ander-id-0001/bijlage-1.pdf" },
        ]),
      ).rejects.toThrow(/check constraint/);
      await db.query("rollback to savepoint fout");
      expect(
        await aantal(db, "select * from public.aanvragen where id = $1", [id]),
      ).toBe(0);
    });
  });

  it("weigert iets anders dan een object en een array", async () => {
    await als(db, "service_role", undefined, async () => {
      await db.query("savepoint fout");
      await expect(
        db.query("select public.importeer_aanvraag('[]'::jsonb, '[]'::jsonb)"),
      ).rejects.toThrow(/object/);
      await db.query("rollback to savepoint fout");
    });
  });
});

describe("verwijderde en verlopen aanvragen", () => {
  it("zet een verwijderde aanvraag niet terug, en ruimt geen bestanden in de tabel op", async () => {
    await als(db, "service_role", undefined, async () => {
      await db.query(
        "insert into public.verwijderde_aanvragen (id) values ($1)",
        [id],
      );
      expect(await importeer(rij())).toBe("verwijderd");
      expect(
        await aantal(db, "select * from public.aanvragen where id = $1", [id]),
      ).toBe(0);
      expect(
        await aantal(
          db,
          "select * from public.bijlagen where aanvraag_id = $1",
          [id],
        ),
      ).toBe(0);
    });
  });

  it("zet geen aanvraag na de bewaartermijn neer (zelfde regel als bewaren_tot)", async () => {
    await als(db, "service_role", undefined, async () => {
      const oud = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000);
      const ontvangen = oud.toISOString();
      const record = { ...rij().record, ontvangen };
      expect(await importeer(rij({ ontvangen, record }))).toBe("verlopen");
      expect(
        await aantal(db, "select * from public.aanvragen where id = $1", [id]),
      ).toBe(0);
    });
  });

  it("rekent de bewaartermijn net zo als de site (ook rond schrikkeldagen)", async () => {
    for (const tijd of [
      "2028-02-29T12:00:00.000Z",
      "2027-01-31T23:59:59.999Z",
      "2026-03-31T00:00:00.000Z",
      "2026-12-31T22:30:00.000Z",
    ]) {
      const { rows } = await db.query<{ grens: Date }>(
        `select ((($1::timestamptz at time zone 'UTC') + interval '12 months')
                 at time zone 'UTC') as grens`,
        [tijd],
      );
      expect(rows[0]?.grens.toISOString()).toBe(
        bewaarGrens(new Date(tijd)).toISOString(),
      );
    }
  });
});

describe("een bestaande aanvraag gaat voor (bestond)", () => {
  it("meldt bestond, ook met een tombstone of na de bewaartermijn", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij());
      await db.query(
        "insert into public.verwijderde_aanvragen (id) values ($1)",
        [id],
      );
      expect(await importeer(rij())).toBe("bestond");
    });
    await terug(db, async () => {
      // Een oude aanvraag die er (nog) staat.
      const ontvangen = new Date(
        Date.now() - 400 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const oud = rij({ ontvangen, record: { ...rij().record, ontvangen } });
      await db.query(
        `insert into public.aanvragen
           (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
         values ($1, $2, 'interieur', 'x', 'x', 'x', 'x', $3)`,
        [id, ontvangen, JSON.stringify(oud.record)],
      );
      await db.query("set local role service_role");
      expect(await importeer(oud)).toBe("bestond");
    });
  });
});

describe("verwijder_aanvraag (service_role)", () => {
  it("verwijdert de aanvraag, schrijft de tombstone en een logregel, in één keer", async () => {
    // Nu ontvangen: in de lopende maand mag het zonder bijdrage.
    const ontvangen = new Date().toISOString();
    await als(db, "service_role", undefined, async () => {
      await importeer(
        rij({ ontvangen, record: { ...rij().record, ontvangen } }),
      );
      const { rows } = await db.query<{ was: boolean }>(
        "select public.verwijder_aanvraag($1) as was",
        [id],
      );
      expect(rows).toEqual([{ was: true }]);
      expect(
        await aantal(db, "select * from public.aanvragen where id = $1", [id]),
      ).toBe(0);
      expect(
        await aantal(
          db,
          "select * from public.bijlagen where aanvraag_id = $1",
          [id],
        ),
      ).toBe(0);
      expect(
        await aantal(
          db,
          "select * from public.verwijderde_aanvragen where id = $1",
          [id],
        ),
      ).toBe(1);
      expect(await logregels("aanvraag_verwijderd")).toBe(1);

      // Nog een keer: geen fout, niets meer te verwijderen.
      const { rows: weer } = await db.query<{ was: boolean }>(
        "select public.verwijder_aanvraag($1) as was",
        [id],
      );
      expect(weer).toEqual([{ was: false }]);
      expect(await logregels("aanvraag_verwijderd")).toBe(1);
      // En een latere import zet hem niet terug.
      expect(await importeer(rij())).toBe("verwijderd");
    });
  });
});

describe("aantal_mail_mislukt (service_role)", () => {
  it("telt mislukte mails, zonder de opgegeven nummers en zonder afgehandelde", async () => {
    await als(db, "service_role", undefined, async () => {
      const tel = async (behalve: string[]) => {
        const { rows } = await db.query<{ aantal: number }>(
          "select public.aantal_mail_mislukt($1) as aantal",
          [behalve],
        );
        return rows[0]?.aantal;
      };
      const voor = await tel([]);
      await importeer(rij({ mail_mislukt: true }));
      expect(await tel([])).toBe((voor ?? 0) + 1);
      expect(await tel([id])).toBe(voor);
      // Na de bewaartermijn: telt niet mee.
      await db.query(
        `insert into public.aanvragen
           (id, ontvangen, mail_mislukt, categorie, naam, email, telefoon, plaats, record)
         values ('verlopen-aanvraag-01', now() - interval '13 months', true,
           'interieur', 'x', 'x', 'x', 'x',
           jsonb_build_object('versie', 1, 'id', 'verlopen-aanvraag-01'))`,
      );
      expect(await tel([])).toBe((voor ?? 0) + 1);
      expect(await tel([id, "verlopen-aanvraag-01"])).toBe(voor);
      // Afgehandeld (mail_mislukt weer uit): telt niet meer.
      await db.query(
        "update public.aanvragen set mail_mislukt = false where id = $1",
        [id],
      );
      expect(await tel([])).toBe(voor);
    });
  });
});

describe("bekende_aanvragen (service_role)", () => {
  it("geeft per nummer: bestaat, verwijderd, mislukte mail en afhandeling", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij({ mail_mislukt: true }));
      await db.query(
        "insert into public.verwijderde_aanvragen (id) values ('weg-aanvraag-0001')",
      );
      const { rows } = await db.query(
        "select * from public.bekende_aanvragen($1) order by id",
        [[id, "weg-aanvraag-0001", "onbekend-0001"]],
      );
      expect(rows).toEqual([
        {
          id,
          verwijderd: false,
          mail_mislukt: true,
          mail_afgehandeld: false,
        },
        {
          id: "weg-aanvraag-0001",
          verwijderd: true,
          mail_mislukt: false,
          mail_afgehandeld: false,
        },
      ]);
      await db.query(
        "insert into public.logboek (actie, aanvraag_id) values ('mail_afgehandeld', $1)",
        [id],
      );
      const { rows: daarna } = await db.query(
        "select mail_afgehandeld from public.bekende_aanvragen($1)",
        [[id]],
      );
      expect(daarna).toEqual([{ mail_afgehandeld: true }]);
    });
  });
});

describe("markeer_mail_mislukt (service_role)", () => {
  async function markeer(aanvraag: string): Promise<boolean> {
    const { rows } = await db.query<{ gewijzigd: boolean }>(
      "select public.markeer_mail_mislukt($1) as gewijzigd",
      [aanvraag],
    );
    return rows[0]?.gewijzigd === true;
  }

  it("zet mail_mislukt één keer aan, met logregel", async () => {
    await als(db, "service_role", undefined, async () => {
      await importeer(rij());
      expect(await markeer(id)).toBe(true);
      expect(await markeer(id)).toBe(false);
      expect(await logregels("mail_mislukt")).toBe(1);
    });
  });

  it("doet niets bij een onbekende aanvraag", async () => {
    await als(db, "service_role", undefined, async () => {
      expect(await markeer("bestaat-niet-0001")).toBe(false);
    });
  });

  it("zet hem niet opnieuw aan nadat een beheerder hem afhandelde", async () => {
    // Binnen één savepoint: importeren, afhandelen als beheerder, opnieuw markeren.
    await db.query("savepoint afgehandeld");
    try {
      await db.query("set local role service_role");
      await importeer(rij({ mail_mislukt: true }));
      await db.query("reset role");
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(jwtClaims(gebruikers.medewerker, "authenticated")),
      ]);
      await db.query("select public.markeer_mail_afgehandeld($1)", [id]);
      await db.query("reset role");
      await db.query("set local role service_role");
      expect(await markeer(id)).toBe(false);
      await importeer(rij({ mail_mislukt: true }));
      const { rows } = await db.query(
        "select mail_mislukt from public.aanvragen where id = $1",
        [id],
      );
      expect(rows).toEqual([{ mail_mislukt: false }]);
    } finally {
      await db.query("rollback to savepoint afgehandeld");
      await db.query("release savepoint afgehandeld");
    }
  });
});

describe("rechten", () => {
  it.each([
    ["anon", undefined],
    ["authenticated", gebruikers.eigenaar],
  ] as const)("%s mag de importfuncties niet aanroepen", async (rol, wie) => {
    for (const sql of [
      "select public.importeer_aanvraag('{}'::jsonb, '[]'::jsonb)",
      "select public.markeer_mail_mislukt('x')",
      "select public.verwijder_aanvraag('x-00000000')",
      "select public.aanvraag_slot('x')",
      "select public.aantal_mail_mislukt(array[]::text[])",
      "select * from public.bekende_aanvragen(array['x'])",
      "select * from public.verwijderde_aanvragen",
      "insert into public.verwijderde_aanvragen (id) values ('x-00000000')",
    ]) {
      await als(db, rol, wie, async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });
});
