/**
 * De dagelijkse taak die de maandcijfers vastlegt (src/lib/beheer/
 * maandcijfers.ts), naast de synchronisatie van aanvragen: bij het starten
 * van de server en daarna elke 24 uur, en met de hand via
 * `npm run supabase:sync`. Met de geheime sleutel: alleen de server schrijft
 * maandcijfers. Eén timer per proces (op globalThis, zoals de
 * synchronisatie).
 */
import "server-only";

import {
  legMaandcijfersVast,
  type Vastleggen,
} from "@/lib/beheer/maandcijfers";
import {
  heeftSupabase,
  maakServiceClient,
  type SupabaseInstellingen,
} from "@/lib/supabase/server";

/** Zo vaak legt de server de maandcijfers vast. */
export const vastleggenIntervalMs = 24 * 60 * 60 * 1000;

/** Legt nu vast en logt de uitkomst (zonder gegevens van aanvragen). */
export async function legMaandcijfersVastNu(
  instellingen: Required<SupabaseInstellingen>,
  nu: Date = new Date(),
): Promise<Vastleggen> {
  const uitkomst = await legMaandcijfersVast(
    maakServiceClient(instellingen),
    nu,
  );
  if (uitkomst.soort === "mislukt") {
    console.error(`Maandcijfers vastleggen mislukt: ${uitkomst.fout}`);
  }
  return uitkomst;
}

const sleutel = Symbol.for("signup-reclame.maandcijfers");

/** Start de dagelijkse taak; één keer per proces. False zonder Supabase. */
export function startMaandcijfers(instellingen: SupabaseInstellingen): boolean {
  if (!heeftSupabase(instellingen)) return false;
  const g = globalThis as typeof globalThis & {
    [sleutel]?: ReturnType<typeof setInterval>;
  };
  if (g[sleutel] !== undefined) return true;
  void legMaandcijfersVastNu(instellingen);
  g[sleutel] = setInterval(() => {
    void legMaandcijfersVastNu(instellingen);
  }, vastleggenIntervalMs);
  // Houdt het proces niet in leven.
  g[sleutel].unref();
  return true;
}
