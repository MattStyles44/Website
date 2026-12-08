/**
 * De check aanvragen_dienst_bekend in de database (supabase/migrations)
 * heeft precies de categorieën en diensten uit src/content/diensten.ts. Zo
 * kunnen de lijst op de site en de lijst in de database niet uit elkaar
 * lopen: een nieuwe dienst zonder nieuwe migratie laat deze test falen.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { categorieen } from "@/content/diensten";

const map = path.resolve(import.meta.dirname, "../supabase/migrations");

/** De nieuwste migratie die de constraint (opnieuw) toevoegt. */
function nieuwsteMigratie(): { naam: string; sql: string } {
  const migraties = readdirSync(map)
    .filter((naam) => naam.endsWith(".sql"))
    .sort()
    .map((naam) => ({ naam, sql: readFileSync(path.join(map, naam), "utf8") }))
    .filter(({ sql }) => /add constraint aanvragen_dienst_bekend\b/.test(sql));
  const laatste = migraties.at(-1);
  if (laatste === undefined) throw new Error("Geen migratie met de check.");
  return laatste;
}

/** De lijst uit de check: categorie → diensten. */
function lijstUitSql(sql: string): Record<string, string[]> {
  const deel = sql.slice(sql.indexOf("add constraint aanvragen_dienst_bekend"));
  const lijst: Record<string, string[]> = {};
  for (const treffer of deel.matchAll(
    /when '([a-z0-9-]+)' then dienst is null or dienst in \(([^)]*)\)/g,
  )) {
    lijst[treffer[1] ?? ""] = [
      ...(treffer[2] ?? "").matchAll(/'([a-z0-9-]+)'/g),
    ].map((m) => m[1] ?? "");
  }
  return lijst;
}

describe("aanvragen_dienst_bekend", () => {
  it("heeft dezelfde categorieën en diensten als src/content/diensten.ts", () => {
    const { sql } = nieuwsteMigratie();
    expect(lijstUitSql(sql)).toEqual(
      Object.fromEntries(
        categorieen.map((categorie) => [
          categorie.slug,
          categorie.diensten.map((dienst) => dienst.slug),
        ]),
      ),
    );
  });

  it("weigert een onbekende categorie (else false)", () => {
    const { sql } = nieuwsteMigratie();
    expect(sql).toMatch(/else false\s+end/);
  });
});
