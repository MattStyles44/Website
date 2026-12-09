/**
 * `npm run supabase:schema`: past het databaseschema in Supabase bij deze
 * code? Dezelfde controle als bij het opstarten van de server
 * (src/lib/beheer/migratie.ts): de schemaversie en de toegestane diensten.
 *
 * - Zonder argument (deploy/deploy.sh, vóór het wisselen naar een nieuwe
 *   versie): de database moet minstens de versie van de code hebben. Een
 *   nieuwere database is goed (de migraties mogen voorlopen op de code).
 * - Met `--gelijk` (deploy/migraties.sh, direct na `supabase db push` vanuit
 *   dezelfde checkout): precies de versie van de code.
 *
 * Leest dezelfde instellingen als de site (src/env.ts): SUPABASE_URL en
 * SUPABASE_SECRET_KEY. Alleen lezen; verandert niets. Exitcode 0 als alles
 * klopt.
 */
import { env } from "@/env";
import {
  eisGelijkeVersie,
  leesSchemaStand,
  verwachteSchemaVersie,
} from "@/lib/beheer/migratie";
import { heeftSupabase, supabaseKoppeling } from "@/lib/supabase/server";

async function controleer(gelijk: boolean): Promise<number> {
  if (!heeftSupabase(env)) {
    console.error("Stel SUPABASE_URL en SUPABASE_SECRET_KEY in.");
    return 1;
  }
  const stand = await leesSchemaStand(supabaseKoppeling(env));
  const meldingen = gelijk ? eisGelijkeVersie(stand) : stand.meldingen;
  console.info(
    `Schemaversie in Supabase: ${stand.versie ?? "onbekend"}; deze code verwacht ${gelijk ? "precies" : "minstens"} ${verwachteSchemaVersie}.`,
  );
  for (const melding of meldingen) console.error(`LET OP: ${melding}`);
  if (meldingen.length === 0) {
    console.info("Het databaseschema past bij deze code.");
    return 0;
  }
  return 1;
}

process.exitCode = await controleer(process.argv.includes("--gelijk"));
