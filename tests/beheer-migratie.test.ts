/**
 * De controle van het databaseschema bij het opstarten
 * (src/lib/beheer/migratie.ts): de schemaversie en de toegestane diensten,
 * en dat de nieuwste migratie, schema_versie() en de constante in de code
 * dezelfde versie noemen.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { categorieen } from "@/content/diensten";
import {
  controleerBeheerMigratie,
  eisGelijkeVersie,
  leesSchemaStand,
  ontbrekendeDiensten,
  verwachteSchemaVersie,
} from "@/lib/beheer/migratie";

/** Alle combinaties uit diensten.ts, zoals toegestane_diensten() ze geeft. */
const alles = categorieen.flatMap((categorie) => [
  { categorie: categorie.slug, dienst: null },
  ...categorie.diensten.map((dienst) => ({
    categorie: categorie.slug,
    dienst: dienst.slug,
  })),
]);

function koppeling(antwoorden: Record<string, unknown>) {
  const aanroepen: string[] = [];
  return {
    aanroepen,
    rpc: async (functie: string) => {
      aanroepen.push(functie);
      const antwoord = antwoorden[functie];
      if (antwoord instanceof Error) throw antwoord;
      return typeof antwoord === "object" &&
        antwoord !== null &&
        "error" in antwoord
        ? (antwoord as { data: unknown; error: { message: string } })
        : { data: antwoord, error: null };
    },
  };
}

describe("controle van het databaseschema", () => {
  it("is stil als de versie en alle diensten kloppen", async () => {
    const nep = koppeling({
      schema_versie: verwachteSchemaVersie,
      toegestane_diensten: alles,
    });
    expect(await controleerBeheerMigratie(nep)).toEqual([]);
    expect(nep.aanroepen.sort()).toEqual([
      "schema_versie",
      "toegestane_diensten",
    ]);
    // Een nieuwere database (de migraties lopen voor op de code) is goed.
    expect(
      await controleerBeheerMigratie(
        koppeling({
          schema_versie: String(verwachteSchemaVersie + 1),
          toegestane_diensten: [...alles, { categorie: "oud", dienst: null }],
        }),
      ),
    ).toEqual([]);
  });

  it("meldt een te oude of ontbrekende schemaversie", async () => {
    const [oud] = await controleerBeheerMigratie(
      koppeling({ schema_versie: 20261210090000, toegestane_diensten: alles }),
    );
    expect(oud).toContain("schemaversie 20261210090000");
    expect(oud).toContain("supabase db push");
    const [weg] = await controleerBeheerMigratie(
      koppeling({
        schema_versie: {
          data: null,
          error: {
            message:
              "PGRST202: Could not find the function public.schema_versie in the schema cache",
          },
        },
        toegestane_diensten: alles,
      }),
    );
    expect(weg).toContain("functie schema_versie ontbreekt");
  });

  it("meldt diensten die de database niet toestaat", async () => {
    const zonder = alles.filter(
      (rij) =>
        !(rij.categorie === "gevelreclame" && rij.dienst === "lichtbakken"),
    );
    expect(ontbrekendeDiensten(zonder)).toEqual(["gevelreclame/lichtbakken"]);
    const meldingen = await controleerBeheerMigratie(
      koppeling({
        schema_versie: verwachteSchemaVersie,
        toegestane_diensten: zonder.filter(
          (rij) => rij.categorie !== "ontwerp",
        ),
      }),
    );
    expect(meldingen).toHaveLength(1);
    expect(meldingen[0]).toContain("gevelreclame/lichtbakken");
    expect(meldingen[0]).toContain("ontwerp/");
    expect(meldingen[0]).toContain("ontwerp/dtp");
  });

  it("meldt andere fouten, onleesbare antwoorden en onbereikbaarheid", async () => {
    expect(
      await controleerBeheerMigratie(
        koppeling({
          schema_versie: {
            data: null,
            error: { message: "permission denied" },
          },
          toegestane_diensten: "geen lijst",
        }),
      ),
    ).toEqual([
      "De schemaversie in Supabase kon niet worden gelezen (permission denied).",
      "De toegestane diensten uit Supabase zijn onleesbaar.",
    ]);
    const [onbereikbaar] = await controleerBeheerMigratie(
      koppeling({ schema_versie: new Error("fetch failed") }),
    );
    expect(onbereikbaar).toContain("niet bereikbaar");
  });
});

describe("de schemaversie zelf", () => {
  const map = path.resolve(import.meta.dirname, "../supabase/migrations");
  const migraties = readdirSync(map)
    .filter((naam) => naam.endsWith(".sql"))
    .sort();

  it("is de tijdstempel van de nieuwste migratie, in schema_versie() en in de code", () => {
    const nieuwste = migraties.at(-1) ?? "";
    expect(nieuwste.slice(0, 14)).toBe(String(verwachteSchemaVersie));
    const sql = readFileSync(path.join(map, nieuwste), "utf8");
    expect(sql).toMatch(/create or replace function public\.schema_versie\(\)/);
    expect(sql).toContain(`select ${verwachteSchemaVersie}::bigint;`);
  });
});

describe("schemastand voor de scripts (deploy en migraties)", () => {
  it("geeft de gelezen versie mee", async () => {
    const stand = await leesSchemaStand(
      koppeling({
        schema_versie: String(verwachteSchemaVersie),
        toegestane_diensten: alles,
      }),
    );
    expect(stand).toEqual({ versie: verwachteSchemaVersie, meldingen: [] });
    expect(eisGelijkeVersie(stand)).toEqual([]);
  });

  it("na het toepassen moet de versie precies gelijk zijn", async () => {
    const nieuwer = await leesSchemaStand(
      koppeling({
        schema_versie: verwachteSchemaVersie + 1,
        toegestane_diensten: alles,
      }),
    );
    expect(nieuwer.meldingen).toEqual([]);
    const [melding] = eisGelijkeVersie(nieuwer);
    expect(melding).toContain(
      `nieuwer dan deze code (${verwachteSchemaVersie})`,
    );
  });

  it("zonder bereikbare database is er geen versie", async () => {
    const stand = await leesSchemaStand(
      koppeling({ schema_versie: new Error("netwerk weg") }),
    );
    expect(stand.versie).toBeUndefined();
    expect(eisGelijkeVersie(stand)[0]).toContain("niet bereikbaar");
  });
});
