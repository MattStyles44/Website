/**
 * De server-kant van de klikteller: een klik doorgeven aan Supabase
 * (tel_klik, alleen met de geheime sleutel) als het een echte klik lijkt en
 * het IP-adres niet te vaak klikte. Het IP-adres komt alleen uit IP_HEADER
 * (de eigen reverse proxy) en blijft in het geheugen van dit proces: het
 * wordt nergens opgeslagen. Zonder Supabase-instellingen telt er niets.
 */
import "server-only";

import { z } from "zod";

import { env } from "@/env";
import {
  isBot,
  isEigenMelding,
  isKlikNavigatie,
  isVoorladen,
  klikPlekken,
  type KlikPlek,
  type KlikSoort,
} from "@/lib/klikken";
import { bezoekerIp, limietSleutel } from "@/lib/offerte/ip";
import { maakRateLimiter } from "@/lib/offerte/spam";
import {
  heeftSupabase,
  supabaseKoppeling,
  type SupabaseInstellingen,
  type SupabaseKoppeling,
} from "@/lib/supabase/server";

/** Een plek uit de URL of het formulier; alles wat onbekend is wordt "onbekend". */
export const klikPlekSchema = z.enum(klikPlekken).catch("onbekend");

export function leesKlikPlek(waarde: unknown): KlikPlek {
  return klikPlekSchema.parse(waarde);
}

/**
 * Hooguit zoveel getelde klikken per IP-adres (of /64-blok) per uur. Ruim
 * genoeg voor een echte bezoeker; een script dat blijft klikken telt daarna
 * niet meer mee. Zonder IP_HEADER (alleen bij ontwikkeling; in productie is
 * hij verplicht) delen alle bezoekers één sleutel.
 */
export const klikLimiet = { max: 20, vensterMs: 60 * 60 * 1000 } as const;

/** Hooguit één waarschuwing over een ontbrekende IP-header per zoveel ms. */
export const waarschuwingIntervalMs = 60 * 60 * 1000;

const limiter = maakRateLimiter(klikLimiet);

export type KlikBesluit =
  | "tellen"
  | "bot"
  | "voorladen"
  /** Geen echte klik op de site (img, fetch, andere site, HEAD, ...). */
  | "geen-klik"
  /** IP_HEADER is ingesteld, maar ontbreekt (of is ongeldig) in het verzoek. */
  | "geen-ip"
  | "te-vaak";

/**
 * Eén waarschuwing per `intervalMs` (per proces) dat de IP-header ontbreekt:
 * dan klopt de reverse proxy niet, en telt er niets. Zonder IP-adres of
 * andere gegevens van het verzoek in het log.
 */
export function maakIpWaarschuwing(
  intervalMs: number = waarschuwingIntervalMs,
  log: (tekst: string) => void = (tekst) => console.warn(tekst),
): (header: string, nu: number) => void {
  let laatste: number | undefined;
  return (header, nu) => {
    if (laatste !== undefined && nu - laatste < intervalMs) return;
    laatste = nu;
    log(
      `Klikteller: de header ${header} (IP_HEADER) ontbreekt of is ongeldig; klikken tellen niet. Controleer de reverse proxy.`,
    );
  };
}

const ipWaarschuwing = maakIpWaarschuwing();

/** De origins van de eigen site: die van het verzoek en APP_URL. */
export function eigenOrigins(verzoekUrl: string, appUrl: string): string[] {
  const origins = new Set<string>();
  for (const adres of [verzoekUrl, appUrl]) {
    try {
      origins.add(new URL(adres).origin);
    } catch {
      // Geen bruikbaar adres: overslaan.
    }
  }
  return [...origins];
}

export interface KlikVerzoek {
  method: string;
  url: string;
  headers: Pick<Headers, "get">;
}

/**
 * Of dit verzoek als klik telt (en telt het mee voor de limiet). WhatsApp
 * moet een echte navigatie op de site zijn (isKlikNavigatie), telefoon een
 * melding van de eigen site (isEigenMelding). Het IP-adres komt alleen uit
 * IP_HEADER; ontbreekt die header terwijl hij is ingesteld, dan telt de klik
 * niet (geen gedeelde sleutel waarmee één script de limiet voor iedereen
 * opmaakt) en komt er één waarschuwing in het log.
 */
export function beoordeelKlik(
  verzoek: KlikVerzoek,
  soort: KlikSoort,
  opties: {
    instellingen?: { IP_HEADER?: string; APP_URL: string };
    nu?: number;
    limiet?: { magDoor(sleutel: string, nu: number): boolean };
    waarschuw?: (header: string, nu: number) => void;
  } = {},
): KlikBesluit {
  const {
    instellingen = env,
    nu = Date.now(),
    limiet = limiter,
    waarschuw = ipWaarschuwing,
  } = opties;
  const koppen = verzoek.headers;
  if (isVoorladen(koppen)) return "voorladen";
  if (isBot(koppen.get("user-agent"))) return "bot";
  const origins = eigenOrigins(verzoek.url, instellingen.APP_URL);
  const methode = verzoek.method.toUpperCase();
  const echt =
    soort === "whatsapp"
      ? isKlikNavigatie({ methode, koppen }, origins)
      : isEigenMelding({ methode, koppen }, origins);
  if (!echt) return "geen-klik";
  let sleutel = "zonder-ip-header";
  if (instellingen.IP_HEADER !== undefined) {
    const ip = bezoekerIp(koppen, instellingen.IP_HEADER);
    if (ip === undefined) {
      waarschuw(instellingen.IP_HEADER, nu);
      return "geen-ip";
    }
    sleutel = limietSleutel(ip);
  }
  return limiet.magDoor(sleutel, nu) ? "tellen" : "te-vaak";
}

/**
 * Telt één klik in Supabase. Gooit nooit: een fout komt alleen in het log
 * (zonder IP of andere gegevens van de bezoeker).
 */
export async function telKlik(
  soort: KlikSoort,
  plek: KlikPlek,
  instellingen: SupabaseInstellingen = env,
  koppeling?: SupabaseKoppeling,
): Promise<boolean> {
  let client = koppeling;
  if (client === undefined) {
    if (!heeftSupabase(instellingen)) return false;
    client = supabaseKoppeling(instellingen);
  }
  try {
    const { error } = await client.rpc("tel_klik", { soort, plek });
    if (error) {
      console.error(`Klikteller: tellen mislukte (${error.message}).`);
      return false;
    }
    return true;
  } catch (fout) {
    console.error("Klikteller: tellen mislukte.", fout);
    return false;
  }
}
