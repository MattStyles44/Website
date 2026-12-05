/**
 * Kleine beveiligingsregels voor /beheer, zonder afhankelijkheden: de
 * cookies van de sessie en de herkomstcontrole van route handlers.
 */

export interface CookieOpties {
  name: string;
  path: string;
  sameSite: "lax";
  httpOnly: true;
  secure: boolean;
  maxAge: number;
}

/** Na 12 uur zonder bezoek aan /beheer is de sessie uit de browser verdwenen. */
export const sessieDuurSeconden = 12 * 60 * 60;

/**
 * De cookies van de sessie: alleen voor /beheer (de rest van de site krijgt
 * ze nooit), niet leesbaar voor JavaScript (er is geen Supabase-client in de
 * browser), alleen via HTTPS in productie, en sameSite lax (niet mee met
 * verzoeken van andere sites, behalve gewone links). Elke vernieuwing van
 * de sessie zet maxAge opnieuw: 12 uur na het laatste bezoek is hij weg.
 */
export function sessieCookieOpties(productie: boolean): CookieOpties {
  return {
    name: "beheer-sessie",
    path: "/beheer",
    sameSite: "lax",
    httpOnly: true,
    secure: productie,
    maxAge: sessieDuurSeconden,
  };
}

/**
 * De cookie met de sleutel van een code-app die nog wordt gekoppeld: alleen
 * voor /beheer/mfa, httpOnly, sameSite strict en tien minuten geldig. Na het
 * koppelen verwijdert de server hem.
 */
export function koppelCookie(productie: boolean) {
  return {
    name: "beheer-koppeling",
    path: "/beheer/mfa",
    sameSite: "strict" as const,
    httpOnly: true as const,
    secure: productie,
    maxAge: 10 * 60,
  };
}

/**
 * Opties van een cookie die Supabase wil zetten, met onze regels eroverheen.
 * maxAge en expires van Supabase blijven (0 betekent: verwijderen), maar
 * nooit langer dan de sessieduur.
 */
export function veiligeCookie<T extends { maxAge?: number }>(
  opties: T,
  productie: boolean,
): Omit<T, "maxAge"> & Omit<CookieOpties, "name"> {
  const {
    path,
    sameSite,
    httpOnly,
    secure,
    maxAge: duur,
  } = sessieCookieOpties(productie);
  const maxAge =
    opties.maxAge === undefined ? duur : Math.min(opties.maxAge, duur);
  return { ...opties, path, sameSite, httpOnly, secure, maxAge };
}

/**
 * Of een POST van deze site zelf komt: de Origin-header (die zet de browser,
 * een andere site kan hem niet vervalsen) moet dezelfde host hebben als het
 * verzoek. Zelfde regel als Next.js bij Server Actions: X-Forwarded-Host van
 * de eigen reverse proxy, anders Host. Zonder Origin: geweigerd.
 */
export function isZelfdeHerkomst(koppen: Pick<Headers, "get">): boolean {
  const origin = koppen.get("origin");
  const host = koppen.get("x-forwarded-host") ?? koppen.get("host");
  if (origin === null || host === null || origin === "null") return false;
  try {
    return new URL(origin).host === host.split(",")[0]?.trim().toLowerCase();
  } catch {
    return false;
  }
}
