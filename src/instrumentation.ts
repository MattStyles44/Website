/**
 * Draait één keer bij het opstarten van de server.
 *
 * Next.js roept `register` aan in elke runtime. Alles wat Node nodig heeft
 * (bestanden, de synchronisatie naar Supabase) staat in
 * `instrumentation-node.ts` en wordt alleen in de Node-runtime geladen.
 *
 * Uitzondering op "process.env alleen via src/env.ts" (zie AGENTS.md):
 * `process.env.NEXT_RUNTIME` is geen instelling maar een constante die
 * Next.js zelf bij de build invult. Alleen als hij hier letterlijk staat,
 * kan de bundler de Node-code uit de edge-bundel weglaten
 * (node_modules/next/dist/docs/01-app/02-guides/instrumentation.md,
 * "Importing runtime-specific code").
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registreerNode } = await import("./instrumentation-node");
    await registreerNode();
  }
}
