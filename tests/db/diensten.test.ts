/**
 * Alleen bekende categorieën en diensten in aanvragen (de check
 * aanvragen_dienst_bekend, supabase/migrations/20261211090000_…), ook via de
 * import van de server (importeer_aanvraag).
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { als, openTestbestand, sluitTestbestand, terug } from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await openTestbestand();
});

afterAll(async () => {
  await sluitTestbestand(db);
});

const id = "dienst-test-0001";

async function voegToe(categorie: string, dienst: string | null) {
  const ontvangen = new Date().toISOString();
  await db.query(
    `insert into public.aanvragen
       (id, ontvangen, categorie, dienst, naam, email, telefoon, plaats, record)
     values ($1, $2, $3, $4, 'x', 'x', 'x', 'x', $5)`,
    [
      id,
      ontvangen,
      categorie,
      dienst,
      JSON.stringify({ versie: 1, id, ontvangen }),
    ],
  );
}

describe("aanvragen_dienst_bekend", () => {
  it.each([
    ["gevelreclame", null],
    ["gevelreclame", "lichtbakken"],
    ["voertuigreclame", "autobelettering"],
    ["ontwerp", "demontage"],
  ])("accepteert %s / %s", async (categorie, dienst) => {
    await terug(db, async () => {
      await voegToe(categorie, dienst);
    });
  });

  it.each([
    ["onbekend", null],
    ["Gevelreclame", null],
    ["gevelreclame", "gevelletters"],
    ["gevelreclame", "autobelettering"],
    ["gevelreclame", ""],
  ])("weigert %s / %s", async (categorie, dienst) => {
    await terug(db, async () => {
      await expect(voegToe(categorie, dienst)).rejects.toMatchObject({
        code: "23514",
        constraint: "aanvragen_dienst_bekend",
      });
    });
  });

  it("weigert een onbekende dienst ook via importeer_aanvraag", async () => {
    await als(db, "service_role", undefined, async () => {
      const ontvangen = new Date().toISOString();
      const rij = {
        id,
        ontvangen,
        verdacht: false,
        mail_mislukt: false,
        grote_klus: false,
        categorie: "interieur",
        dienst: "gevelletters",
        naam: "x",
        bedrijf: null,
        email: "x",
        telefoon: "x",
        plaats: "x",
        toelichting: null,
        details: {},
        record: { versie: 1, id, ontvangen },
      };
      await expect(
        db.query("select public.importeer_aanvraag($1::jsonb, '[]'::jsonb)", [
          JSON.stringify(rij),
        ]),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });
});
