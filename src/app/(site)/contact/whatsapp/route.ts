/**
 * Een klik op WhatsApp: tellen (src/lib/klikken.ts) en doorsturen naar de
 * vaste wa.me-link. De bestemming staat in de code (site.whatsapp), nooit in
 * de URL: alleen `plek` komt uit de query, en die bepaalt alleen waar de
 * klik wordt geteld. Werkt zonder JavaScript.
 *
 * Het tellen gebeurt na het antwoord (after), zodat de bezoeker niet op
 * Supabase wacht. Bots, prefetches en te veel klikken van één IP-adres
 * tellen niet; doorsturen gebeurt altijd.
 */
import { after, connection, NextResponse } from "next/server";

import { site } from "@/content/site";
import { beoordeelKlik, leesKlikPlek, telKlik } from "@/lib/klikken-server";

export async function GET(request: Request): Promise<NextResponse> {
  // Altijd per verzoek, nooit vooraf gerenderd.
  await connection();
  const plek = leesKlikPlek(new URL(request.url).searchParams.get("plek"));
  if (beoordeelKlik(request.headers) === "tellen") {
    after(() => telKlik("whatsapp", plek));
  }
  return new NextResponse(null, {
    status: 302,
    headers: {
      Location: site.whatsapp,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
