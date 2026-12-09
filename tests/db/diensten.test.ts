/**
 * Alleen bekende categorieën en diensten in aanvragen (tabellen categorieen
 * en diensten met foreign keys, supabase/migrations/20261211090000_…), ook
 * via de import van de server (importeer_aanvraag). Na alle migraties staat
 * de database precies de lijst uit src/content/diensten.ts toe
 * (toegestane_diensten()), en geeft schema_versie() de versie die de code
 * verwacht. Alleen de server mag die functies aanroepen.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { categorieen } from "@/content/diensten";
import { verwachteSchemaVersie } from "@/lib/beheer/migratie";

import {
  als,
  gebruikers,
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

describe("de lijst in de database", () => {
  it("is precies die van src/content/diensten.ts", async () => {
    await als(db, "service_role", undefined, async () => {
      const { rows } = await db.query<{
        categorie: string;
        dienst: string | null;
      }>("select categorie, dienst from public.toegestane_diensten()");
      const sleutel = (rij: { categorie: string; dienst: string | null }) =>
        `${rij.categorie}/${rij.dienst ?? ""}`;
      expect(rows.map(sleutel).sort()).toEqual(
        categorieen
          .flatMap((categorie) => [
            `${categorie.slug}/`,
            ...categorie.diensten.map(
              (dienst) => `${categorie.slug}/${dienst.slug}`,
            ),
          ])
          .sort(),
      );
    });
  });

  it("geeft de schemaversie die de code verwacht", async () => {
    await als(db, "service_role", undefined, async () => {
      const { rows } = await db.query<{ versie: string }>(
        "select public.schema_versie() as versie",
      );
      expect(Number(rows[0]?.versie)).toBe(verwachteSchemaVersie);
    });
  });

  it("is alleen voor de server", async () => {
    for (const sql of [
      "select public.schema_versie()",
      "select * from public.toegestane_diensten()",
      "select * from public.diensten",
      "select * from public.categorieen",
    ]) {
      await als(db, "anon", undefined, async () => {
        await expect(db.query(sql)).rejects.toThrow(/permission denied/);
      });
      await als(db, "authenticated", gebruikers.eigenaar, async () => {
        await expect(db.query(sql)).rejects.toThrow(/permission denied/);
      });
    }
  });

  it("laat geen dienst weghalen die een aanvraag gebruikt", async () => {
    await terug(db, async () => {
      await voegToe("gevelreclame", "lichtbakken");
      await expect(
        db.query(
          "delete from public.diensten where categorie = 'gevelreclame' and slug = 'lichtbakken'",
        ),
      ).rejects.toMatchObject({ code: "23503" });
    });
  });
});

describe("aanvragen met een bekende categorie en dienst", () => {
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
        code: "23503",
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
      ).rejects.toMatchObject({ code: "23503" });
    });
  });
});
