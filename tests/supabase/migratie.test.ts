/**
 * De controle van het databaseschema bij het opstarten
 * (src/lib/beheer/migratie.ts) tegen een lokale Supabase met alle migraties:
 * met de geheime sleutel, zoals de server, geen meldingen. Zonder geheime
 * sleutel (de publishable key) geeft de database de functies niet.
 */
import { describe, expect, inject, it } from "vitest";

import { controleerBeheerMigratie } from "@/lib/beheer/migratie";
import { supabaseKoppeling } from "@/lib/supabase/server";

describe("controle van het databaseschema", () => {
  it("vindt de verwachte schemaversie en alle diensten", async () => {
    const koppeling = supabaseKoppeling({
      SUPABASE_URL: inject("supabaseUrl"),
      SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
    });
    expect(await controleerBeheerMigratie(koppeling)).toEqual([]);
  });

  it("geeft de functies niet aan een client zonder geheime sleutel", async () => {
    const koppeling = supabaseKoppeling({
      SUPABASE_URL: inject("supabaseUrl"),
      SUPABASE_SECRET_KEY: inject("supabasePublishableKey"),
    });
    const meldingen = await controleerBeheerMigratie(koppeling);
    expect(meldingen).toHaveLength(2);
    expect(meldingen.join(" ")).toMatch(/permission denied/);
  });
});
