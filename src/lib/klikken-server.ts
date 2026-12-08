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
 * niet meer mee. Zonder IP_HEADER (ontwikkeling) delen alle bezoekers één
 * sleutel.
 */
export const klikLimiet = { max: 20, vensterMs: 60 * 60 * 1000 } as const;

const limiter = maakRateLimiter(klikLimiet);

export type KlikBesluit = "tellen" | "bot" | "voorladen" | "te-vaak";

/** Of dit verzoek als klik telt (en telt het mee voor de limiet). */
export function beoordeelKlik(
  koppen: Pick<Headers, "get">,
  instellingen: { IP_HEADER?: string } = env,
  nu: number = Date.now(),
  limiet: { magDoor(sleutel: string, nu: number): boolean } = limiter,
): KlikBesluit {
  if (isVoorladen(koppen)) return "voorladen";
  if (isBot(koppen.get("user-agent"))) return "bot";
  const ip = bezoekerIp(koppen, instellingen.IP_HEADER);
  const sleutel = ip === undefined ? "zonder-ip" : limietSleutel(ip);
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
