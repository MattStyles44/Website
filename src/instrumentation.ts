/**
 * Draait één keer bij het opstarten van de server. Ontbreekt er op de
 * productiesite iets (zie `productieProbleem`), dan staat dat duidelijk in
 * het log. De server blijft draaien: alleen het formulier is dan geraakt,
 * en de build had dit al moeten tegenhouden (`controleerBuild`).
 */
export async function register(): Promise<void> {
  const { appUrlAfwijking, appUrlBijStart, env, productieProbleem } =
    await import("@/env");
  for (const probleem of [
    productieProbleem(env),
    appUrlAfwijking(env.APP_URL, appUrlBijStart()),
  ]) {
    if (probleem !== undefined) console.error(`LET OP: ${probleem}`);
  }
}
