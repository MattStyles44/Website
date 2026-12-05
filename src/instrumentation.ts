/**
 * Draait één keer bij het opstarten van de server. Ontbreekt er op de
 * productiesite iets (zie `productieProbleem`), dan staat dat duidelijk in
 * het log. De server blijft draaien: alleen het formulier is dan geraakt,
 * en de build had dit al moeten tegenhouden (`controleerBuild`).
 *
 * Met DATA_DIR en Supabase start hier ook de synchronisatie naar Supabase
 * (src/lib/offerte/supabase-sync.ts): meteen en daarna elke 10 minuten, op
 * de achtergrond, zodat het opstarten er niet op wacht.
 */
export async function register(): Promise<void> {
  const {
    appUrlAfwijking,
    appUrlBijStart,
    env,
    isBuildFase,
    nextRuntime,
    productieProbleem,
  } = await import("@/env");
  const problemen = [
    productieProbleem(env),
    appUrlAfwijking(env.APP_URL, appUrlBijStart()),
  ];
  // De opslagmap alleen in Node controleren (niet in de edge-runtime).
  if (nextRuntime === "nodejs" && env.DATA_DIR !== undefined) {
    const { controleerOpslagMap } = await import("@/lib/offerte/opslag");
    problemen.push(await controleerOpslagMap(env.DATA_DIR));
    if (!isBuildFase()) {
      const { startSupabaseSync } = await import("@/lib/offerte/kies-opslag");
      startSupabaseSync(env);
    }
  }
  for (const probleem of problemen) {
    if (probleem !== undefined) console.error(`LET OP: ${probleem}`);
  }
}
