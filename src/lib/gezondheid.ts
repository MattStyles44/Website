import type { AanvraagOpslag } from "@/lib/offerte/opslag";

export type Gezondheid = { status: "ok" } | { status: "aandacht" };

const ok = { http: 200, body: { status: "ok" } } as const;
const aandacht = { http: 503, body: { status: "aandacht" } } as const;

/**
 * De stand voor /api/health/aanvragen: "aandacht" (HTTP 503) als er aanvragen
 * zijn waarvan de interne mail niet is aangekomen, of (alleen als Supabase is
 * ingesteld) als de kopie in Supabase achterloopt of Supabase onbereikbaar
 * is, en (met DATA_DIR) als het dagelijkse opruimen al 48 uur niet lukte. Aantallen en redenen blijven binnen: het adres is openbaar. De reden
 * staat in het log; wie het moet weten, kijkt daar en in DATA_DIR.
 */
export async function gezondheid(
  opslag: Pick<
    AanvraagOpslag,
    "telMailMislukt" | "supabaseProbleem" | "opruimProbleem"
  >,
  nu: Date = new Date(),
): Promise<{ http: number; body: Gezondheid }> {
  let aantal: number;
  try {
    aantal = await opslag.telMailMislukt();
  } catch (fout) {
    // De opslag is niet te lezen (bijv. DATA_DIR is geen map): dat vraagt
    // net zo goed aandacht, en de monitor moet het zien als 503.
    console.error("Gezondheid: opslag niet te lezen.", fout);
    return aandacht;
  }
  if (aantal > 0) return aandacht;

  if (opslag.supabaseProbleem !== undefined) {
    try {
      const probleem = await opslag.supabaseProbleem(nu);
      if (probleem !== undefined) {
        console.warn(`Gezondheid: ${probleem}`);
        return aandacht;
      }
    } catch (fout) {
      console.error("Gezondheid: status van Supabase niet te lezen.", fout);
      return aandacht;
    }
  }

  if (opslag.opruimProbleem !== undefined) {
    try {
      const probleem = await opslag.opruimProbleem(nu);
      if (probleem !== undefined) {
        console.warn(`Gezondheid: ${probleem}`);
        return aandacht;
      }
    } catch (fout) {
      console.error("Gezondheid: status van het opruimen niet te lezen.", fout);
      return aandacht;
    }
  }
  return ok;
}
