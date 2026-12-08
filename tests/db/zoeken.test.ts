/**
 * De zoekkolom van aanvragen (supabase/migrations/…_aanvragen_zoeken.sql):
 * door de database bijgehouden, te lezen en te filteren door een beheerder
 * met MFA, door niemand te schrijven. Draait met `npm run test:db`.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aanvraagId,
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

async function zoektekst(id: string): Promise<string | null> {
  const { rows } = await db.query<{ zoektekst: string | null }>(
    "select zoektekst from public.aanvragen where id = $1",
    [id],
  );
  return rows[0]?.zoektekst ?? null;
}

describe("zoektekst", () => {
  it("bevat nummer, naam, bedrijf, e-mail en plaats, in kleine letters", async () => {
    expect(await zoektekst(aanvraagId)).toBe(
      `${aanvraagId} test persoon testbedrijf test@example.com groningen`,
    );
  });

  it("volgt een wijziging, en werkt zonder bedrijf", async () => {
    await db.query("savepoint wijzig");
    try {
      await db.query(
        "update public.aanvragen set bedrijf = null, plaats = 'Ten Boer' where id = $1",
        [aanvraagId],
      );
      expect(await zoektekst(aanvraagId)).toBe(
        `${aanvraagId} test persoon  test@example.com ten boer`,
      );
    } finally {
      await db.query("rollback to savepoint wijzig");
    }
  });

  it("is niet te schrijven, ook niet door de server", async () => {
    await db.query("savepoint schrijf");
    try {
      await expect(
        db.query(
          "update public.aanvragen set zoektekst = 'iets' where id = $1",
          [aanvraagId],
        ),
      ).rejects.toThrow(/can only be updated to DEFAULT/);
    } finally {
      await db.query("rollback to savepoint schrijf");
    }
    await expect(
      als(db, "authenticated", gebruikers.eigenaar, () =>
        db.query(
          "update public.aanvragen set zoektekst = 'iets' where id = $1",
          [aanvraagId],
        ),
      ),
    ).rejects.toThrow(/permission denied|can only be updated to DEFAULT/);
  });

  it("is te doorzoeken door een beheerder met MFA, met ontsnapte jokertekens", async () => {
    const zoek = (patroon: string, aal: "aal1" | "aal2" = "aal2") =>
      als(
        db,
        "authenticated",
        gebruikers.medewerker,
        async () =>
          (
            await db.query<{ id: string }>(
              "select id from public.aanvragen where zoektekst ilike $1",
              [patroon],
            )
          ).rows.map((rij) => rij.id),
        { aal },
      );
    expect(await zoek("%testbedrijf%")).toEqual([aanvraagId]);
    // Een ontsnapt % zoekt naar het teken zelf, niet naar alles.
    expect(await zoek("%\\%%")).toEqual([]);
    expect(await zoek("%\\_%")).toEqual([]);
    // Zonder MFA: niets (RLS).
    expect(await zoek("%testbedrijf%", "aal1")).toEqual([]);
  });

  it("is niet te lezen voor anon", async () => {
    await expect(
      als(db, "anon", undefined, () =>
        db.query("select zoektekst from public.aanvragen"),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
