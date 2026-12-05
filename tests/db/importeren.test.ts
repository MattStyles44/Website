/**
 * Fase 2: de server zet aanvragen in de database met importeer_aanvraag() en
 * markeer_mail_mislukt() (supabase/migrations/20261206090000_…). Idempotent,
 * in één transactie, en alleen voor service_role.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aantal,
  als,
  gebruikers,
  openTestbestand,
  sluitTestbestand,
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
  const ontvangen = "2026-06-01T08:00:00.000Z";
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
): Promise<boolean> {
  const { rows } = await db.query<{ nieuw: boolean }>(
    "select public.importeer_aanvraag($1::jsonb, $2::jsonb) as nieuw",
    [JSON.stringify(invoer), JSON.stringify(lijst)],
  );
  return rows[0]?.nieuw === true;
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
      expect(await importeer(rij({ verdacht: true }))).toBe(true);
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
      expect(await importeer(rij({ verdacht: true }))).toBe(false);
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
        JSON.stringify({
          sub: gebruikers.medewerker,
          role: "authenticated",
          aal: "aal2",
        }),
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
    ]) {
      await als(db, rol, wie, async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });
});
