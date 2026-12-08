/**
 * Een klik op WhatsApp: tellen (src/lib/klikken.ts) en doorsturen naar de
 * vaste wa.me-link. De bestemming staat in de code (site.whatsapp), nooit in
 * de URL: alleen `plek` komt uit de query, en die bepaalt alleen waar de
 * klik wordt geteld. Werkt zonder JavaScript.
 *
 * Het tellen gebeurt na het antwoord (after), zodat de bezoeker niet op
 * Supabase wacht. Alleen een echte navigatie op de eigen site telt
 * (isKlikNavigatie in src/lib/klikken.ts): geen HEAD, geen `<img>` of fetch,
 * geen link van een andere site. Ook bots, prefetches en te veel klikken van
 * één IP-adres tellen niet. Doorsturen gebeurt altijd.
 */
import { after, connection, NextResponse } from "next/server";

import { site } from "@/content/site";
import { beoordeelKlik, leesKlikPlek, telKlik } from "@/lib/klikken-server";

function doorsturen(): NextResponse {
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

export async function GET(request: Request): Promise<NextResponse> {
  // Altijd per verzoek, nooit vooraf gerenderd.
  await connection();
  const plek = leesKlikPlek(new URL(request.url).searchParams.get("plek"));
  if (beoordeelKlik(request, "whatsapp") === "tellen") {
    after(() => telKlik("whatsapp", plek));
  }
  return doorsturen();
}

/**
 * HEAD (linkcontrole, sommige previews): wel hetzelfde antwoord, nooit
 * tellen. Zonder deze functie zou Next.js GET aanroepen.
 */
export async function HEAD(): Promise<NextResponse> {
  await connection();
  return doorsturen();
}
