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
  const aantal = await opslag.telMailMislukt();
  return aantal === 0
    ? { http: 200, body: { status: "ok" } }
    : { http: 503, body: { status: "aandacht" } };
}
