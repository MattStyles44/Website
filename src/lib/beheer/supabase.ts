/**
 * De Supabase-clients voor het inloggen in /beheer. Alles gebeurt op de
 * server: de sessie staat in httpOnly-cookies (src/lib/beheer/beveiliging.ts)
 * en er is geen Supabase-client in de browser. Zo blijft de CSP strak (geen
 * Supabase-domein in connect-src) en komt geen token in JavaScript.
 *
 * - `maakSessieClient`: met de sessie van de gebruiker (publishable key en de
 *   cookies). Alles wat een beheerder doet of leest gaat hierlangs, zodat RLS
 *   geldt en het logboek `wie` invult.
 * - `maakProxyClient`: hetzelfde in proxy.ts, met de cookies van het verzoek.
 * - `maakLosseAuthClient`: zonder sessie, voor een herstelmail.
 * - De uitnodiging zelf gaat met de geheime sleutel (src/lib/supabase/server.ts).
 */
import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";

import { env, type Env } from "@/env";
import { sessieCookieOpties, veiligeCookie } from "@/lib/beheer/beveiliging";

export interface AuthInstellingen {
  url: string;
  publishableKey: string;
}

/** Adres en publishable key, of `undefined` als het beheer niet is ingesteld. */
export function authInstellingen(
  instellingen: Pick<Env, "SUPABASE_URL" | "SUPABASE_PUBLISHABLE_KEY"> = env,
): AuthInstellingen | undefined {
  if (
    instellingen.SUPABASE_URL === undefined ||
    instellingen.SUPABASE_PUBLISHABLE_KEY === undefined
  ) {
    return undefined;
  }
  return {
    url: instellingen.SUPABASE_URL,
    publishableKey: instellingen.SUPABASE_PUBLISHABLE_KEY,
  };
}

const productie = env.NODE_ENV === "production";

const authOpties = {
  // Geen sessie in de URL en geen automatische verversing op de achtergrond:
  // elke aanvraag maakt een nieuwe client en ververst zo nodig zelf.
  detectSessionInUrl: false,
  autoRefreshToken: false,
} as const;

/**
 * Client met de sessie uit de cookies, voor Server Components, Server
 * Actions en route handlers. In een Server Component kan Next.js geen
 * cookies zetten; dan verversen we niet hier maar in de proxy, die vóór elke
 * pagina in /beheer draait.
 */
export async function maakSessieClient(
  instellingen: AuthInstellingen,
): Promise<SupabaseClient> {
  const opslag = await cookies();
  return createServerClient(instellingen.url, instellingen.publishableKey, {
    auth: authOpties,
    cookieOptions: sessieCookieOpties(productie),
    cookies: {
      getAll: () => opslag.getAll(),
      setAll(lijst) {
        try {
          for (const { name, value, options } of lijst) {
            opslag.set(name, value, veiligeCookie(options, productie));
          }
        } catch {
          // Server Component: de proxy heeft de sessie al ververst.
        }
      },
    },
  });
}

/**
 * Client voor proxy.ts: leest de cookies van het verzoek en zet vernieuwde
 * cookies op het antwoord (en op het verzoek, zodat de pagina ze ziet).
 */
export function maakProxyClient(
  instellingen: AuthInstellingen,
  request: NextRequest,
  antwoord: { huidig: NextResponse; nieuw: () => NextResponse },
): SupabaseClient {
  return createServerClient(instellingen.url, instellingen.publishableKey, {
    auth: authOpties,
    cookieOptions: sessieCookieOpties(productie),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(lijst, koppen) {
        for (const { name, value } of lijst) request.cookies.set(name, value);
        antwoord.huidig = antwoord.nieuw();
        for (const { name, value, options } of lijst) {
          antwoord.huidig.cookies.set(
            name,
            value,
            veiligeCookie(options, productie),
          );
        }
        for (const [naam, waarde] of Object.entries(koppen)) {
          antwoord.huidig.headers.set(naam, waarde);
        }
      },
    },
  });
}

/** Client zonder sessie of cookies: alleen voor een herstelmail. */
export function maakLosseAuthClient(
  instellingen: AuthInstellingen,
): SupabaseClient {
  return createClient(instellingen.url, instellingen.publishableKey, {
    auth: {
      ...authOpties,
      persistSession: false,
      // Geen PKCE: de link in de mail werkt met token_hash (verifyOtp), en
      // zo zet deze client geen code-verifier-cookie.
      flowType: "implicit",
    },
  });
}
