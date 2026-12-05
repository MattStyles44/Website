/**
 * Globale opzet voor `npm run test:supabase`: controleert vóór alles dat de
 * tests een lokale Supabase gebruiken (tests/db/doel.ts: nooit gehost, alleen
 * met TEST_SUPABASE_LOKAAL=1 en op deze machine) en dat die bereikbaar is.
 * Anders mislukt de run met uitleg; de tests worden nooit stil overgeslagen.
 *
 * Testgereedschap, geen code van de site; daarom leest het zelf process.env.
 */
import type { TestProject } from "vitest/node";

import { weigerSupabaseApi } from "../db/doel";

declare module "vitest" {
  export interface ProvidedContext {
    supabaseUrl: string;
    supabaseSleutel: string;
  }
}

export default async function setup(project: TestProject) {
  const url = process.env.TEST_SUPABASE_URL?.trim() || undefined;
  const sleutel = process.env.TEST_SUPABASE_SECRET_KEY?.trim() || undefined;
  const reden = weigerSupabaseApi({
    url,
    sleutel,
    lokaalSupabaseGekozen: process.env.TEST_SUPABASE_LOKAAL?.trim() === "1",
  });
  if (reden !== undefined || url === undefined || sleutel === undefined) {
    throw new Error(`test:supabase geweigerd. ${reden ?? ""}`);
  }
  // Is de API er (en de opslag)? Liever nu een duidelijke fout dan 20 rare.
  const antwoord = await fetch(new URL("/storage/v1/bucket/bijlagen", url), {
    headers: { apikey: sleutel, authorization: `Bearer ${sleutel}` },
  }).catch((fout: unknown) => {
    throw new Error(
      `Supabase op ${url} is niet bereikbaar. Start eerst supabase start.`,
      { cause: fout },
    );
  });
  if (!antwoord.ok) {
    throw new Error(
      `Supabase op ${url} geeft ${antwoord.status} voor de bucket bijlagen. ` +
        "Zijn de migraties toegepast (supabase start / supabase db reset)?",
    );
  }
  project.provide("supabaseUrl", url);
  project.provide("supabaseSleutel", sleutel);
}
