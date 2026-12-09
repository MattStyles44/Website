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
 *
 * Met Supabase (adres en geheime sleutel) controleert het ook, op de
 * achtergrond, of het databaseschema bij de code past: de schemaversie en
 * de toegestane diensten (src/lib/beheer/migratie.ts), en legt het elke dag
 * de maandcijfers vast
 * (src/lib/beheer/maandcijfers-taak.ts). Elke dag ruimt het op na de
 * bewaartermijn (src/lib/beheer/opruim-taak.ts).
 */
import {
  appUrlAfwijking,
  appUrlBijStart,
  env,
  isBuildFase,
  productieProbleem,
} from "@/env";
import { startMaandcijfers } from "@/lib/beheer/maandcijfers-taak";
import { startOpruimen } from "@/lib/beheer/opruim-taak";
import { controleerBeheerMigratie } from "@/lib/beheer/migratie";
import { controleerOpslagMap } from "@/lib/offerte/opslag";
import { startSupabaseSync } from "@/lib/offerte/kies-opslag";
import { heeftSupabase, supabaseKoppeling } from "@/lib/supabase/server";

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
  if (heeftSupabase(env) && !isBuildFase()) {
    // Niet wachten: het opstarten mag niet afhangen van Supabase.
    void controleerBeheerMigratie(supabaseKoppeling(env)).then((meldingen) => {
      for (const melding of meldingen) console.error(`LET OP: ${melding}`);
    });
    startMaandcijfers(env);
  }
  // Dagelijks opruimen na de bewaartermijn (Supabase en DATA_DIR), voor het
  // eerst vijf minuten na het starten; niet blokkerend.
  if (!isBuildFase()) startOpruimen(env);
}
