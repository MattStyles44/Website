import type { AanvraagOpslag } from "@/lib/offerte/opslag";

export type Gezondheid =
  { status: "ok" } | { status: "aandacht"; mailNietVerstuurd: number };

/**
 * De stand voor /api/health. "aandacht" (HTTP 503) als er aanvragen zijn
 * waarvan de interne mail niet is aangekomen: dan slaat de monitoring op de
 * server alarm, ook als niemand het log leest.
 */
export async function gezondheid(
  opslag: Pick<AanvraagOpslag, "telMailMislukt">,
): Promise<{ http: number; body: Gezondheid }> {
  const mailNietVerstuurd = await opslag.telMailMislukt();
  return mailNietVerstuurd === 0
    ? { http: 200, body: { status: "ok" } }
    : { http: 503, body: { status: "aandacht", mailNietVerstuurd } };
}
