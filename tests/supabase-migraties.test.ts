/**
 * Statische controles op de migraties in supabase/migrations, zonder
 * database. De echte toegangstests draaien met `npm run test:db`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { maxTotaleGrootte, opslagTypen } from "@/lib/offerte/uploads";

const map = path.resolve(import.meta.dirname, "../supabase/migrations");
const bestanden = readdirSync(map)
  .filter((bestand) => bestand.endsWith(".sql"))
  .sort();
/** Alle migraties samen, zonder commentaar en in kleine letters. */
const sql = bestanden
  .map((bestand) => readFileSync(path.join(map, bestand), "utf8"))
  .join("\n")
  .replace(/--.*$/gm, "")
  .toLowerCase();

describe("supabase-migraties", () => {
  it("hebben een naam in de indeling van de Supabase-CLI", () => {
    expect(bestanden.length).toBeGreaterThan(0);
    for (const bestand of bestanden) {
      expect(bestand).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    }
  });

  it("zetten RLS aan op elke tabel die ze aanmaken", () => {
    const tabellen = [...sql.matchAll(/create table\s+([a-z_.]+)/g)].map(
      (treffer) => treffer[1],
    );
    expect(tabellen.length).toBeGreaterThan(0);
    for (const tabel of tabellen) {
      expect(sql).toContain(`alter table ${tabel} enable row level security`);
    }
  });

  it("geven anon nergens rechten", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\s+[^;]*\banon\b/);
    expect(sql).not.toMatch(/create policy[^;]*\bto\s+[^;]*\banon\b/);
  });

  it("geven geen rechten aan public of maken een openbare bucket", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\s+public\b/);
    expect(sql).not.toMatch(/insert into storage\.buckets[^;]*\btrue\b/);
  });

  it("zetten een vaste search_path op elke security-definer-functie", () => {
    const functies = sql.split(/create (?:or replace )?function/).slice(1);
    for (const functie of functies) {
      const kop = functie.split("as $$")[0] ?? "";
      if (kop.includes("security definer")) {
        expect(kop).toContain("set search_path = ''");
      }
    }
  });

  it("geven de bucket bijlagen dezelfde grens en typen als het formulier", () => {
    const bucket = /insert into storage\.buckets[^;]*'bijlagen'[^;]*;/.exec(
      sql,
    )?.[0];
    expect(bucket).toBeDefined();
    const getallen = /'bijlagen',\s*false,\s*(\d+),\s*array\[([^\]]*)\]/.exec(
      bucket ?? "",
    );
    expect(Number(getallen?.[1])).toBe(maxTotaleGrootte);
    const typen = [...(getallen?.[2] ?? "").matchAll(/'([^']+)'/g)].map(
      (treffer) => treffer[1],
    );
    expect(typen.sort()).toEqual(
      [...new Set(Object.values(opslagTypen))].sort(),
    );
  });
});
