/**
 * Gebruikt de link uit een uitnodigings- of herstelmail (token_hash en type)
 * met verifyOtp van Supabase. Daarna is de gebruiker ingelogd (aal1) en gaat
 * hij naar het instellen van een wachtwoord; heeft hij al een code-app, dan
 * vraagt de proxy eerst de code.
 *
 * Alleen POST (vanaf /beheer/bevestigen), van deze site zelf (Origin), en
 * alleen naar vaste interne adressen: geen doel uit het verzoek, dus geen
 * open redirect.
 */
import { NextResponse, type NextRequest } from "next/server";

import { isZelfdeHerkomst } from "@/lib/beheer/beveiliging";
import { beheerPaden } from "@/lib/beheer/paden";
import { bevestigSchema, leesVelden } from "@/lib/beheer/schemas";
import { authInstellingen, maakSessieClient } from "@/lib/beheer/supabase";

/** Een redirect met 303: de browser haalt het doel op met GET. */
function naar(pad: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: pad, "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isZelfdeHerkomst(request.headers)) {
    return new NextResponse("Verzoek geweigerd.", { status: 403 });
  }
  const instellingen = authInstellingen();
  if (instellingen === undefined) return naar(beheerPaden.inloggen);

  let formulier: FormData;
  try {
    formulier = await request.formData();
  } catch {
    return naar(`${beheerPaden.inloggen}?melding=link-ongeldig`);
  }
  const link = bevestigSchema.safeParse(
    leesVelden(formulier, ["token_hash", "type", "email"]),
  );
  if (!link.success)
    return naar(`${beheerPaden.inloggen}?melding=link-ongeldig`);

  const client = await maakSessieClient(instellingen);
  const { data, error } = await client.auth.verifyOtp({
    token_hash: link.data.token_hash,
    type: link.data.type,
  });
  if (error) return naar(`${beheerPaden.inloggen}?melding=link-ongeldig`);
  // De pagina toonde dit adres; de sessie moet er ook bij horen.
  if (data.user?.email?.toLowerCase() !== link.data.email) {
    await client.auth.signOut({ scope: "local" });
    return naar(`${beheerPaden.inloggen}?melding=link-ongeldig`);
  }
  return naar(beheerPaden.wachtwoord);
}
