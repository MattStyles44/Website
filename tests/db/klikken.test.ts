/**
 * De klikteller (supabase/migrations/…_klik_tellingen.sql): alleen de server
 * telt, via tel_klik(); beheerders met MFA lezen; verder niemand. Draait met
 * `npm run test:db`.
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

async function tel(soort: string, plek: string): Promise<number> {
  const { rows } = await db.query<{ aantal: number }>(
    "select public.tel_klik($1::public.klik_soort, $2) as aantal",
    [soort, plek],
  );
  return rows[0]?.aantal ?? -1;
}

describe("tel_klik", () => {
  it("telt per dag (Nederlandse tijd), soort en plek, steeds één erbij", async () => {
    await als(db, "service_role", undefined, async () => {
      // Relatief: in een lokale Supabase kunnen andere tests vandaag al
      // hebben geteld.
      const eerst = await tel("whatsapp", "kop");
      expect(eerst).toBeGreaterThanOrEqual(1);
      expect(await tel("whatsapp", "kop")).toBe(eerst + 1);
      expect(await tel("telefoon", "kop")).toBeGreaterThanOrEqual(1);
      const { rows } = await db.query<{ dag: string; vandaag: string }>(
        `select dag::text, ((now() at time zone 'Europe/Amsterdam')::date)::text as vandaag
         from public.klik_tellingen
         where soort = 'whatsapp' and plek = 'kop' and aantal = $1`,
        [eerst + 1],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.dag).toBe(rows[0]?.vandaag);
    });
  });

  it("weigert een onbekende soort of plek", async () => {
    await als(db, "service_role", undefined, async () => {
      await db.query("savepoint plek");
      await expect(tel("whatsapp", "ergens")).rejects.toThrow(/check/);
      await db.query("rollback to savepoint plek");
      await expect(tel("mail", "kop")).rejects.toThrow(/invalid input value/);
    });
  });

  it("is niet aan te roepen door anon of een ingelogde gebruiker", async () => {
    for (const [rol, gebruiker] of [
      ["anon", undefined],
      ["authenticated", gebruikers.eigenaar],
    ] as const) {
      await expect(
        als(db, rol, gebruiker, () => tel("whatsapp", "kop")),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("laat niemand de tabel rechtstreeks schrijven, ook de server niet", async () => {
    for (const [rol, gebruiker] of [
      ["service_role", undefined],
      ["authenticated", gebruikers.eigenaar],
      ["anon", undefined],
    ] as const) {
      await expect(
        als(db, rol, gebruiker, () =>
          db.query(
            "insert into public.klik_tellingen (dag, soort, plek, aantal) values (current_date, 'whatsapp', 'kop', 1000)",
          ),
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        als(db, rol, gebruiker, () =>
          db.query("update public.klik_tellingen set aantal = 1000"),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe("lezen", () => {
  beforeAll(async () => {
    await db.query(
      "insert into public.klik_tellingen (dag, soort, plek, aantal) values ('2001-01-02', 'telefoon', 'footer', 3)",
    );
  });

  it("laat een beheerder met MFA de tellingen lezen", async () => {
    const rijen = await als(db, "authenticated", gebruikers.medewerker, () =>
      db.query("select * from public.klik_tellingen where dag = '2001-01-02'"),
    );
    expect(rijen.rows).toEqual([
      expect.objectContaining({ soort: "telefoon", plek: "footer", aantal: 3 }),
    ]);
  });

  it("geeft zonder MFA, als oud-medewerker of buitenstaander niets", async () => {
    for (const [gebruiker, aal] of [
      [gebruikers.eigenaar, "aal1"],
      [gebruikers.inactief, "aal2"],
      [gebruikers.buitenstaander, "aal2"],
    ] as const) {
      const rijen = await als(
        db,
        "authenticated",
        gebruiker,
        () => db.query("select * from public.klik_tellingen"),
        { aal },
      );
      expect(rijen.rowCount).toBe(0);
    }
  });

  it("geeft anon geen leesrecht", async () => {
    await expect(
      als(db, "anon", undefined, () =>
        db.query("select * from public.klik_tellingen"),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
