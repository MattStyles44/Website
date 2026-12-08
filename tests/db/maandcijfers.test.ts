/**
 * Vastgelegde maandcijfers (supabase/migrations/…_maandcijfers.sql): alleen
 * de server schrijft (vastleggen en bijwerken, niet verwijderen), beheerders
 * met MFA lezen, verder niemand. Draait met `npm run test:db`.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { als, gebruikers, openTestbestand, sluitTestbestand } from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await openTestbestand();
});

afterAll(async () => {
  await sluitTestbestand(db);
});

const invoegen = `insert into public.maandcijfers
  (maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
   reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken)
  values ($1, 18, 4, 2, 3, 1, 14, 15, 17, '{"voertuigreclame": 18}',
   '{"whatsapp": {"kop": 3}}')
  on conflict (maand) do update set aanvragen = excluded.aanvragen + 1`;

describe("schrijven", () => {
  it("laat de server vastleggen en bijwerken (upsert)", async () => {
    await als(db, "service_role", undefined, async () => {
      await db.query(invoegen, ["2001-03-01"]);
      await db.query(invoegen, ["2001-03-01"]);
      const { rows } = await db.query(
        "select aanvragen from public.maandcijfers where maand = '2001-03-01'",
      );
      expect(rows).toEqual([{ aanvragen: 19 }]);
    });
  });

  it("laat de server niet verwijderen of leegmaken", async () => {
    for (const sql of [
      "delete from public.maandcijfers",
      "truncate public.maandcijfers",
    ]) {
      await expect(
        als(db, "service_role", undefined, () => db.query(sql)),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("weigert een datum die niet de eerste van de maand is", async () => {
    await expect(
      als(db, "service_role", undefined, () =>
        db.query(invoegen, ["2001-03-02"]),
      ),
    ).rejects.toThrow(/check/);
  });

  it("laat een beheerder of anon niet schrijven", async () => {
    for (const [rol, gebruiker] of [
      ["authenticated", gebruikers.eigenaar],
      ["anon", undefined],
    ] as const) {
      await expect(
        als(db, rol, gebruiker, () => db.query(invoegen, ["2001-04-01"])),
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe("lezen", () => {
  beforeAll(async () => {
    await db.query(invoegen, ["2001-05-01"]);
  });

  it("laat een beheerder met MFA de maandcijfers lezen", async () => {
    const { rows } = await als(db, "authenticated", gebruikers.medewerker, () =>
      db.query(
        "select aanvragen, klikken from public.maandcijfers where maand = '2001-05-01'",
      ),
    );
    expect(rows).toEqual([
      { aanvragen: 18, klikken: { whatsapp: { kop: 3 } } },
    ]);
  });

  it("geeft zonder MFA, als oud-medewerker of buitenstaander niets", async () => {
    for (const [gebruiker, aal] of [
      [gebruikers.eigenaar, "aal1"],
      [gebruikers.inactief, "aal2"],
      [gebruikers.buitenstaander, "aal2"],
    ] as const) {
      const { rowCount } = await als(
        db,
        "authenticated",
        gebruiker,
        () => db.query("select * from public.maandcijfers"),
        { aal },
      );
      expect(rowCount).toBe(0);
    }
  });

  it("geeft anon geen leesrecht", async () => {
    await expect(
      als(db, "anon", undefined, () =>
        db.query("select * from public.maandcijfers"),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
