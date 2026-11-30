/**
 * Draait één keer bij het opstarten van de server. Controleert of de
 * productiesite alles heeft wat nodig is (zie `controleerOpstart`).
 */
export async function register(): Promise<void> {
  const { controleerOpstart, env, nextFase } = await import("@/env");
  controleerOpstart(env, nextFase);
}
