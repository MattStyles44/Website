/**
 * `npm run supabase:sync`: zet alle aanvragen uit DATA_DIR die nog niet in
 * Supabase staan erin (ook voor de eenmalige overzetting van bestaande
 * aanvragen). Veilig om vaker te draaien: wat er al staat, blijft zoals het
 * is. Draait de server ook net een synchronisatie, dan wacht dit niet maar
 * meldt het dat (en probeer je het later opnieuw).
 *
 * Leest dezelfde instellingen als de site (src/env.ts), ook uit .env.local.
 * Draai het op de server zelf, met DATA_DIR, SUPABASE_URL en
 * SUPABASE_SECRET_KEY. Exitcode 0 als alles in Supabase staat.
 */
import { env } from "@/env";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { synchroniseerMetStatus } from "@/lib/offerte/supabase-sync";
import { heeftSupabase, supabaseKoppeling } from "@/lib/supabase/server";

async function main(): Promise<number> {
  if (env.DATA_DIR === undefined) {
    console.error("DATA_DIR is niet ingesteld: er is niets te synchroniseren.");
    return 1;
  }
  if (!heeftSupabase(env)) {
    console.error("Stel SUPABASE_URL en SUPABASE_SECRET_KEY in.");
    return 1;
  }
  const uitkomst = await synchroniseerMetStatus(
    env.DATA_DIR,
    supabaseOpslag(supabaseKoppeling(env)),
  );
  switch (uitkomst.soort) {
    case "bezet":
      console.error(
        "Er loopt al een synchronisatie (bijv. van de server). Probeer het zo opnieuw.",
      );
      return 1;
    case "mislukt":
      console.error(`Synchronisatie mislukt: ${uitkomst.fout}`);
      return 1;
    case "klaar": {
      const { aantal, toegevoegd, overgeslagen, mislukt } = uitkomst.resultaat;
      console.info(
        `${aantal} aanvragen op schijf: ${toegevoegd} toegevoegd aan Supabase, ${overgeslagen} overgeslagen (verwijderd of verlopen), ${mislukt.length} mislukt.`,
      );
      for (const item of mislukt) console.error(`  niet gelukt: ${item.id}`);
      return mislukt.length === 0 ? 0 : 1;
    }
  }
}

process.exitCode = await main();
