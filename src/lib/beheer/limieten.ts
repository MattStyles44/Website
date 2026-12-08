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
 * - Per IP krap, sitebreed minstens tien keer zo ruim in hetzelfde venster:
 *   één IP kan de sitebrede limiet niet vullen.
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
    /** Haalt één eerder getelde gebeurtenis (op tijdstip `tijd`) weer weg. */
    verwijder(sleutel: string, tijd: number): void {
      const lijst = tijden.get(sleutel);
      const plek = lijst?.indexOf(tijd) ?? -1;
      if (lijst === undefined || plek < 0) return;
      lijst.splice(plek, 1);
      if (lijst.length === 0) tijden.delete(sleutel);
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

/** Een gereserveerde poging (zie `reserveer`). */
export interface Reservering {
  /**
   * De poging lukte: trek hem weer af van de limieten per bezoeker (een
   * geslaagde inlog kost niets). De sitebrede telling blijft: de poging ging
   * wel naar Supabase.
   */
  geslaagd(): void;
}

/**
 * Een limiet voor pogingen bij Supabase Auth. `reserveer` controleert en telt
 * in één synchrone stap, vóór de eerste `await`: zo kunnen gelijktijdige
 * verzoeken (Promise.all, tientallen tegelijk) nooit samen langs de limiet
 * glippen. Een geweigerde poging telt nergens.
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

  return {
    /** Weigert (undefined) of telt de poging meteen overal. */
    reserveer(invoer: LimietInvoer, nu: number): Reservering | undefined {
      const sleutel = invoer.sleutel.trim().toLowerCase();
      const ip = invoer.ip === undefined ? undefined : limietSleutel(invoer.ip);
      const ipEnSleutel = ip === undefined ? undefined : `${ip} ${sleutel}`;
      if (
        site.isVol("site", nu) ||
        (ip !== undefined && perIp.isVol(ip, nu)) ||
        (ipEnSleutel !== undefined && perIpEnSleutel.isVol(ipEnSleutel, nu)) ||
        perSleutel.isVol(sleutel, nu)
      ) {
        return undefined;
      }
      site.tel("site", nu);
      if (ip !== undefined) perIp.tel(ip, nu);
      if (ipEnSleutel !== undefined) perIpEnSleutel.tel(ipEnSleutel, nu);
      perSleutel.tel(sleutel, nu);
      let afgerond = false;
      return {
        geslaagd() {
          if (afgerond) return;
          afgerond = true;
          if (ip !== undefined) perIp.verwijder(ip, nu);
          if (ipEnSleutel !== undefined) {
            perIpEnSleutel.verwijder(ipEnSleutel, nu);
          }
          perSleutel.verwijder(sleutel, nu);
        },
      };
    },
  };
}

export type PogingLimiet = ReturnType<typeof maakPogingLimiet>;

/**
 * De limieten die in Supabase Cloud minstens moeten staan (Authentication >
 * Rate Limits; zie README). Ze tellen per IP, en alle verzoeken komen van de
 * server: het zijn dus limieten voor iedereen samen. De sitebrede limieten
 * hieronder blijven er ruim onder.
 */
export const supabaseMinimaleLimieten = {
  inloggen: { max: 150, vensterMs: 5 * minuut },
  codes: { max: 150, vensterMs: 5 * minuut },
  mails: { max: 50, vensterMs: uur },
} as const;

/**
 * Inloggen. Per IP krap (5 mislukte pogingen per 5 minuten), sitebreed
 * minstens tien keer zo ruim: één IP kan de site niet buitensluiten.
 */
export const inlogLimieten = {
  siteBreed: { max: 100, vensterMs: 5 * minuut },
  perIp: { max: 5, vensterMs: 5 * minuut },
  perIpEnSleutel: { max: 5, vensterMs: kwartier },
  perSleutel: { max: 50, vensterMs: uur },
} as const;

/**
 * Codes uit de code-app (sleutel: de gebruiker). Per gebruiker krap: 10
 * mislukte codes per uur (zes cijfers raden lukt zo niet). Daarnaast telt de
 * database de mislukte codes duurzaam (registreer_mislukte_code), met een
 * mail en afmelden na `meldNaMislukteCodes`.
 */
export const codeLimieten = {
  siteBreed: { max: 100, vensterMs: 5 * minuut },
  perIp: { max: 5, vensterMs: 5 * minuut },
  perIpEnSleutel: { max: 5, vensterMs: kwartier },
  perSleutel: { max: 10, vensterMs: uur },
} as const;

/** Zoveel mislukte codes per uur (duurzaam geteld) mag een gebruiker hooguit. */
export const maximaleMislukteCodes = 10;
/** Na zoveel mislukte codes: mail aan de beheerder en afmelden. */
export const meldNaMislukteCodes = 5;

/** Herstelmails. Elke aanvraag kost een mail en telt dus altijd. */
export const herstelLimieten = {
  siteBreed: { max: 30, vensterMs: uur },
  perIp: { max: 3, vensterMs: uur },
  perIpEnSleutel: { max: 3, vensterMs: uur },
  perSleutel: { max: 10, vensterMs: uur },
} as const;

export const inlogLimiet = maakPogingLimiet(inlogLimieten);
export const codeLimiet = maakPogingLimiet(codeLimieten);
export const herstelLimiet = maakPogingLimiet(herstelLimieten);
