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

import { besluitVoorPad } from "@/lib/beheer/toegang";
import { leesSessie } from "@/lib/beheer/sessie";
import { authInstellingen, maakProxyClient } from "@/lib/beheer/supabase";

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
