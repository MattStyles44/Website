/**
 * Een klik op een telefoonnummer tellen. De tel:-link zelf blijft gewoon
 * werken; met JavaScript meldt KlikTeller de klik hier met
 * `navigator.sendBeacon` (POST, formulierdata met alleen `plek`). Zonder
 * JavaScript telt een klik niet.
 *
 * Alleen van de eigen site (Sec-Fetch-Site same-origin, of zonder Fetch
 * Metadata een Origin of Referer van de eigen site: isEigenMelding in
 * src/lib/klikken.ts), niet van bots of te vaak van één IP-adres. Antwoordt altijd 204,
 * zodat een aanroeper niet kan zien of er geteld is.
 */
import { after, NextResponse } from "next/server";

import { beoordeelKlik, leesKlikPlek, telKlik } from "@/lib/klikken-server";

/** Hooguit zoveel bytes in het verzoek (alleen `plek=…`). */
const maxGrootte = 200;

/** De inhoud als tekst, of `undefined` als hij groter is dan `max` bytes. */
async function leesBeperkt(
  request: Request,
  max: number,
): Promise<string | undefined> {
  const lezer = request.body?.getReader();
  if (lezer === undefined) return "";
  const delen: Uint8Array[] = [];
  let totaal = 0;
  for (;;) {
    const { done, value } = await lezer.read();
    if (done) break;
    totaal += value.byteLength;
    if (totaal > max) {
      await lezer.cancel();
      return undefined;
    }
    delen.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(delen));
}

function leeg(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const herkomst = request.headers.get("sec-fetch-site");
  if (herkomst !== null && herkomst !== "same-origin") return leeg();
  const lengte = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(lengte) || lengte > maxGrootte) return leeg();

  let plekWaarde: unknown;
  try {
    const tekst = await leesBeperkt(request, maxGrootte);
    if (tekst === undefined) return leeg();
    plekWaarde = new URLSearchParams(tekst).get("plek");
  } catch {
    return leeg();
  }
  const plek = leesKlikPlek(plekWaarde);
  if (beoordeelKlik(request, "telefoon") === "tellen") {
    after(() => telKlik("telefoon", plek));
  }
  return leeg();
}
