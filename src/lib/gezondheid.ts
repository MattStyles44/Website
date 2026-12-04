import type { AanvraagOpslag } from "@/lib/offerte/opslag";

export type Gezondheid = { status: "ok" } | { status: "aandacht" };

/**
 * De stand voor /api/health/aanvragen: "aandacht" (HTTP 503) als er aanvragen
 * zijn waarvan de interne mail niet is aangekomen. Het aantal blijft binnen:
 * het adres is openbaar, en wie het moet weten, kijkt in DATA_DIR.
 */
export async function gezondheid(
  opslag: Pick<AanvraagOpslag, "telMailMislukt">,
): Promise<{ http: number; body: Gezondheid }> {
  let aantal: number;
  try {
    aantal = await opslag.telMailMislukt();
  } catch (fout) {
    // De opslag is niet te lezen (bijv. DATA_DIR is geen map): dat vraagt
    // net zo goed aandacht, en de monitor moet het zien als 503.
    console.error("Gezondheid: opslag niet te lezen.", fout);
    return { http: 503, body: { status: "aandacht" } };
  }
  return aantal === 0
    ? { http: 200, body: { status: "ok" } }
    : { http: 503, body: { status: "aandacht" } };
}
