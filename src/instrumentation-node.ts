/**
 * Opstarten in de Node-runtime (aangeroepen vanuit `instrumentation.ts`).
 * Ontbreekt er op de productiesite iets (zie `productieProbleem`), dan staat
 * dat duidelijk in het log. De server blijft draaien: alleen het formulier
 * is dan geraakt, en de build had dit al moeten tegenhouden
 * (`controleerBuild`).
 *
 * Met DATA_DIR en Supabase start hier ook de synchronisatie naar Supabase
 * (src/lib/offerte/supabase-sync.ts): meteen en daarna elke 10 minuten, op
 * de achtergrond, zodat het opstarten er niet op wacht.
 */
import {
  appUrlAfwijking,
  appUrlBijStart,
  env,
  isBuildFase,
  productieProbleem,
} from "@/env";
import { controleerOpslagMap } from "@/lib/offerte/opslag";
import { startSupabaseSync } from "@/lib/offerte/kies-opslag";

export async function registreerNode(): Promise<void> {
  const problemen = [
    productieProbleem(env),
    appUrlAfwijking(env.APP_URL, appUrlBijStart()),
  ];
  if (env.DATA_DIR !== undefined) {
    problemen.push(await controleerOpslagMap(env.DATA_DIR));
    if (!isBuildFase()) startSupabaseSync(env);
  }
  for (const probleem of problemen) {
    if (probleem !== undefined) console.error(`LET OP: ${probleem}`);
  }
}
