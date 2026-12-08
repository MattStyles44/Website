/**
 * Proxy (vroeger middleware) voor /beheer: ververst de sessie van Supabase
 * en schermt de beheeromgeving af vóór er iets wordt gerenderd.
 *
 * - geen sessie: naar /beheer/inloggen;
 * - alleen wachtwoord (aal1) of nog geen code-app: naar /beheer/mfa;
 * - met code-app (aal2): door.
 *
 * Dit is niet de enige poort: elke pagina en elke Server Action in /beheer
 * controleert de sessie (en de rol) zelf opnieuw (src/lib/beheer/sessie.ts).
 * Zonder Supabase-instellingen doet de proxy niets; de pagina's melden dan
 * dat het beheer niet is ingesteld.
 */
import { NextResponse, type NextRequest } from "next/server";

import { beheerPaden, isOngeldigAanvraagPad } from "@/lib/beheer/paden";
import { besluitVoorPad } from "@/lib/beheer/toegang";
import { leesSessie } from "@/lib/beheer/sessie";
import { authInstellingen, maakProxyClient } from "@/lib/beheer/supabase";

/**
 * Een echte 404 voor een aanvraagnummer dat niet de vorm van een nummer
 * heeft. Hier, vóór het renderen: een pagina met Cache Components begint
 * zijn antwoord al met 200 (de shell), dus notFound() in de pagina kan de
 * status niet meer veranderen. Een geldig maar onbekend nummer toont de
 * pagina zelf als "niet gevonden" (status 200, noindex; zie README).
 * Alleen na de sessiecontrole, zodat zonder sessie gewoon inloggen volgt.
 */
function nietGevonden(): NextResponse {
  const html = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Aanvraag niet gevonden | Beheer SignUp Reclame</title></head><body><main><h1>Aanvraag niet gevonden</h1><p>Dit is geen geldig aanvraagnummer.</p><p><a href="${beheerPaden.aanvragen}">Naar de aanvragen</a></p></main></body></html>`;
  return new NextResponse(html, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function proxy(request: NextRequest) {
  const instellingen = authInstellingen();
  if (instellingen === undefined) return NextResponse.next();

  const antwoord = {
    huidig: NextResponse.next({ request }),
    nieuw: () => NextResponse.next({ request }),
  };
  const client = maakProxyClient(instellingen, request, antwoord);
  const sessie = await leesSessie(client);
  const besluit = besluitVoorPad(request.nextUrl.pathname, sessie);

  const resultaat =
    besluit.soort === "naar"
      ? NextResponse.redirect(new URL(besluit.pad, request.url))
      : isOngeldigAanvraagPad(request.nextUrl.pathname)
        ? nietGevonden()
        : antwoord.huidig;
  if (resultaat !== antwoord.huidig) {
    // Vernieuwde cookies ook bij een redirect meegeven.
    for (const cookie of antwoord.huidig.cookies.getAll()) {
      resultaat.cookies.set(cookie);
    }
  }
  // Nooit iets van een ingelogde gebruiker in een gedeelde cache.
  resultaat.headers.set("Cache-Control", "private, no-store");
  return resultaat;
}

export const config = {
  // /beheer en alles daaronder (ook de Server Actions, die als POST naar de
  // pagina gaan).
  matcher: ["/beheer", "/beheer/:path*"],
};
