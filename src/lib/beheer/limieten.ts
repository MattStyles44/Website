/**
 * Eigen limieten op inloggen, codes en herstelmails, bovenop die van
 * Supabase, in het geheugen van het ene serverproces (zoals bij het
 * offerteformulier).
 *
 * Waarom en hoe:
 * - Alle verzoeken aan Supabase Auth lopen via deze server. Supabase ziet dus
 *   één IP-adres (de server) voor iedereen, en zijn limieten per IP werken
 *   als één limiet voor alle bezoekers samen. Een sitebrede limiet hier,
 *   onder die van Supabase, zorgt dat Supabase zelf nooit gaat weigeren (en
 *   dus ook niet iedereen tegelijk buitensluit); de README noemt de
 *   instellingen in Supabase Cloud die daarboven moeten liggen.
 * - Per bezoeker telt een limiet per IP (IPv6 per /64) en een per
 *   combinatie van IP en e-mailadres (of gebruiker). Wie alleen het
 *   e-mailadres van een beheerder kent, kan die vanaf zijn eigen IP dus niet
 *   buitensluiten: de beheerder logt vanaf een ander IP gewoon in.
 * - Daarnaast een veel ruimere limiet per e-mailadres alleen, tegen een
 *   aanval vanaf veel IP-adressen tegelijk.
 * - Bij inloggen en codes tellen alleen mislukte pogingen (een geslaagde
 *   inlog kost de bezoeker niets). Een poging die al door een limiet werd
 *   geweigerd, telt nergens meer mee: zo kan een geblokkeerd IP de
 *   limiet per e-mailadres niet verder opdrijven.
 */
import { limietSleutel } from "@/lib/offerte/ip";

const minuut = 60_000;
const kwartier = 15 * minuut;
const uur = 60 * minuut;

/** Telt gebeurtenissen per sleutel in een glijdend venster. */
export function maakTeller(opties: { max: number; vensterMs: number }) {
  const tijden = new Map<string, number[]>();
  let sindsOpruimen = 0;

  function recent(sleutel: string, nu: number): number[] {
    const grens = nu - opties.vensterMs;
    const lijst = (tijden.get(sleutel) ?? []).filter(
      (tijd) => tijd > grens && tijd <= nu,
    );
    if (lijst.length === 0) tijden.delete(sleutel);
    else tijden.set(sleutel, lijst);
    return lijst;
  }

  return {
    /** Of de sleutel zijn maximum in het venster heeft bereikt. */
    isVol(sleutel: string, nu: number): boolean {
      return recent(sleutel, nu).length >= opties.max;
    },
    /** Telt één gebeurtenis. */
    tel(sleutel: string, nu: number): void {
      sindsOpruimen += 1;
      if (sindsOpruimen >= 1000) {
        sindsOpruimen = 0;
        for (const sleutelNu of [...tijden.keys()]) recent(sleutelNu, nu);
      }
      tijden.set(sleutel, [...recent(sleutel, nu), nu]);
    },
  };
}

interface Venster {
  max: number;
  vensterMs: number;
}

export interface LimietInvoer {
  /** Het IP van de bezoeker, of undefined (geen IP_HEADER, ontwikkeling). */
  ip: string | undefined;
  /** E-mailadres of gebruikers-id. */
  sleutel: string;
}

/**
 * Een limiet voor pogingen bij Supabase Auth:
 * - `weiger`: vóór de poging; telt niets.
 * - `poging`: de poging gaat naar Supabase (telt voor de sitebrede limiet).
 * - `mislukt`: de poging mislukte (telt per IP, per IP+sleutel en per sleutel).
 */
export function maakPogingLimiet(opties: {
  siteBreed: Venster;
  perIp: Venster;
  perIpEnSleutel: Venster;
  perSleutel: Venster;
}) {
  const site = maakTeller(opties.siteBreed);
  const perIp = maakTeller(opties.perIp);
  const perIpEnSleutel = maakTeller(opties.perIpEnSleutel);
  const perSleutel = maakTeller(opties.perSleutel);

  const sleutels = (invoer: LimietInvoer) => {
    const sleutel = invoer.sleutel.trim().toLowerCase();
    const ip = invoer.ip === undefined ? undefined : limietSleutel(invoer.ip);
    return {
      sleutel,
      ip,
      ipEnSleutel: ip === undefined ? undefined : `${ip} ${sleutel}`,
    };
  };

  return {
    /** Of de poging nu geweigerd moet worden (zonder iets te tellen). */
    weiger(invoer: LimietInvoer, nu: number): boolean {
      const { sleutel, ip, ipEnSleutel } = sleutels(invoer);
      return (
        site.isVol("site", nu) ||
        (ip !== undefined && perIp.isVol(ip, nu)) ||
        (ipEnSleutel !== undefined && perIpEnSleutel.isVol(ipEnSleutel, nu)) ||
        perSleutel.isVol(sleutel, nu)
      );
    },
    /** De poging gaat naar Supabase. */
    poging(nu: number): void {
      site.tel("site", nu);
    },
    /** De poging mislukte (of kost iets, zoals een herstelmail). */
    mislukt(invoer: LimietInvoer, nu: number): void {
      const { sleutel, ip, ipEnSleutel } = sleutels(invoer);
      if (ip !== undefined) perIp.tel(ip, nu);
      if (ipEnSleutel !== undefined) perIpEnSleutel.tel(ipEnSleutel, nu);
      perSleutel.tel(sleutel, nu);
    },
  };
}

export type PogingLimiet = ReturnType<typeof maakPogingLimiet>;

/**
 * Inloggen. Sitebreed 20 per 5 minuten: onder de standaard van Supabase
 * (30 per 5 minuten per IP voor inloggen en aanmelden).
 */
export const inlogLimieten = {
  siteBreed: { max: 20, vensterMs: 5 * minuut },
  perIp: { max: 20, vensterMs: kwartier },
  perIpEnSleutel: { max: 5, vensterMs: kwartier },
  perSleutel: { max: 50, vensterMs: uur },
} as const;

/**
 * Codes uit de code-app (sleutel: de gebruiker). Sitebreed 20 per 5
 * minuten: onder de standaard van Supabase (30 per 5 minuten per IP).
 */
export const codeLimieten = {
  siteBreed: { max: 20, vensterMs: 5 * minuut },
  perIp: { max: 20, vensterMs: kwartier },
  perIpEnSleutel: { max: 5, vensterMs: kwartier },
  perSleutel: { max: 50, vensterMs: uur },
} as const;

/**
 * Herstelmails. Elke aanvraag kost een mail en telt dus altijd. Sitebreed 20
 * per uur: onder de mail-limiet die in Supabase Cloud moet staan (30 per uur
 * met eigen SMTP, zie README).
 */
export const herstelLimieten = {
  siteBreed: { max: 20, vensterMs: uur },
  perIp: { max: 5, vensterMs: uur },
  perIpEnSleutel: { max: 3, vensterMs: uur },
  perSleutel: { max: 10, vensterMs: uur },
} as const;

export const inlogLimiet = maakPogingLimiet(inlogLimieten);
export const codeLimiet = maakPogingLimiet(codeLimieten);
export const herstelLimiet = maakPogingLimiet(herstelLimieten);
