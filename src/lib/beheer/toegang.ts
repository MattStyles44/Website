/**
 * Wie waar mag komen in /beheer, als pure functies (zonder Supabase), zodat
 * de proxy, de pagina's en de Server Actions dezelfde regels gebruiken en de
 * regels los te testen zijn.
 *
 * Twee poorten:
 * 1. `besluitVoorPad`: alleen op grond van de sessie (ingelogd, en met welk
 *    niveau). Dit doet de proxy bij elk verzoek, en elke pagina en actie
 *    nog eens zelf.
 * 2. `beoordeelBeheerder`: of de gebruiker een actieve beheerder is (en met
 *    welke rol). Dat kan pas met aal2: de database geeft zonder aal2 ook de
 *    eigen rij in `beheerders` niet prijs (supabase/migrations).
 */
import {
  beheerPaden,
  isOpenPad,
  metVolgende,
  normaliseerPad,
} from "@/lib/beheer/paden";

/** Het niveau van de sessie: aal1 = alleen wachtwoord, aal2 = met code-app. */
export type Aal = "aal1" | "aal2";

export type Rol = "eigenaar" | "medewerker";

export interface Sessie {
  gebruikerId: string;
  email: string | undefined;
  aal: Aal;
  /** Of er een bevestigde code-app (TOTP) is gekoppeld. */
  heeftCodeApp: boolean;
  /**
   * Of de sessie begon met een link uit een mail (uitnodiging of
   * wachtwoord herstellen), niet met alleen een wachtwoord. Alleen dan mag
   * een eerste code-app worden gekoppeld: wie alleen een (uitgelekt)
   * wachtwoord heeft, kan zo geen eigen code-app aan het account hangen.
   */
  viaMailLink: boolean;
}

/** Na zoveel seconden sinds het inloggen is een sessie verlopen (12 uur). */
export const maximaleSessieDuurSeconden = 12 * 60 * 60;

/**
 * De methoden in de claim `amr` van Supabase voor een sessie uit een
 * mail-link. Supabase zet bij verifyOtp (uitnodiging, herstel) "otp"; de
 * andere namen staan erbij voor oudere of andere linksoorten.
 */
const mailLinkMethoden = new Set([
  "otp",
  "invite",
  "recovery",
  "magiclink",
  "email/signup",
]);

interface AmrRegel {
  method: string;
  timestamp: number;
}

function leesAmr(amr: unknown): AmrRegel[] {
  if (!Array.isArray(amr)) return [];
  return amr.filter(
    (regel): regel is AmrRegel =>
      typeof regel === "object" &&
      regel !== null &&
      typeof (regel as AmrRegel).method === "string" &&
      typeof (regel as AmrRegel).timestamp === "number",
  );
}

/**
 * De sessie uit de gecontroleerde gebruiker en claims van Supabase, of
 * `verlopen` als het inloggen (de eerste stap in `amr`) langer dan 12 uur
 * geleden is. Zonder bruikbare `amr` telt de sessie als verlopen.
 */
export function sessieUitClaims(
  invoer: {
    gebruikerId: string;
    email: string | undefined;
    aal: unknown;
    amr: unknown;
    factoren: ReadonlyArray<{ factor_type: string; status: string }>;
  },
  nuSeconden: number,
): { sessie: Sessie } | { verlopen: true } {
  const amr = leesAmr(invoer.amr);
  if (amr.length === 0) return { verlopen: true };
  const begin = Math.min(...amr.map((regel) => regel.timestamp));
  if (nuSeconden - begin > maximaleSessieDuurSeconden)
    return { verlopen: true };
  return {
    sessie: {
      gebruikerId: invoer.gebruikerId,
      email: invoer.email,
      aal: invoer.aal === "aal2" ? "aal2" : "aal1",
      heeftCodeApp: invoer.factoren.some(
        (factor) =>
          factor.factor_type === "totp" && factor.status === "verified",
      ),
      viaMailLink: amr.some((regel) => mailLinkMethoden.has(regel.method)),
    },
  };
}

/** Of deze sessie een eerste code-app mag koppelen (zie `viaMailLink`). */
export function magCodeAppKoppelen(sessie: Sessie): boolean {
  return !sessie.heeftCodeApp && sessie.viaMailLink;
}

export type Besluit = { soort: "door" } | { soort: "naar"; pad: string };

const door: Besluit = { soort: "door" };
const naar = (pad: string): Besluit => ({ soort: "naar", pad });

/**
 * Waar een verzoek naar `pad` heen moet, gegeven de sessie:
 * - open pagina's (inloggen, wachtwoord vergeten, mail-links): altijd door;
 *   wie al volledig is ingelogd gaat van de inlogpagina naar de start;
 * - geen sessie: naar inloggen;
 * - de pagina voor de code-app: elke sessie, behalve aal2 (die is klaar);
 * - wachtwoord instellen: ook met aal1, zolang er nog geen code-app is (na
 *   een uitnodiging). Met een code-app eerst de code: zo is een
 *   herstel-link alleen niet genoeg om het wachtwoord te wijzigen;
 * - al het andere: alleen met aal2, anders eerst naar de code-app.
 */
export function besluitVoorPad(pad: string, sessie: Sessie | null): Besluit {
  const schoon = normaliseerPad(pad);

  if (isOpenPad(schoon)) {
    return schoon === beheerPaden.inloggen && sessie?.aal === "aal2"
      ? naar(beheerPaden.start)
      : door;
  }
  if (sessie === null) return naar(metVolgende(beheerPaden.inloggen, schoon));

  if (schoon === beheerPaden.mfa) {
    return sessie.aal === "aal2" ? naar(beheerPaden.start) : door;
  }
  if (schoon === beheerPaden.wachtwoord) {
    return sessie.aal === "aal1" && sessie.heeftCodeApp
      ? naar(metVolgende(beheerPaden.mfa, schoon))
      : door;
  }
  return sessie.aal === "aal2"
    ? door
    : naar(metVolgende(beheerPaden.mfa, schoon));
}

/** De rij van de gebruiker in `beheerders`, zoals de database hem geeft. */
export interface BeheerderRij {
  user_id: string;
  naam: string;
  rol: Rol;
  actief: boolean;
}

export type Beoordeling =
  | { soort: "beheerder"; rol: Rol; naam: string }
  /** Geen (actieve) beheerder: weigeren, zonder gegevens. */
  | { soort: "geweigerd" }
  /** Wel beheerder, maar deze pagina is alleen voor een eigenaar. */
  | { soort: "alleen-eigenaar"; rol: Rol; naam: string };

/**
 * Of de gebruiker deze pagina mag zien. Een ontbrekende rij (geen beheerder,
 * of inactief: de database laat die dan niet zien), een rij van een ander of
 * een inactieve rij betekent: geweigerd.
 */
export function beoordeelBeheerder(
  sessie: Pick<Sessie, "gebruikerId" | "aal">,
  rij: BeheerderRij | null,
  vereist: Rol | undefined = undefined,
): Beoordeling {
  if (
    sessie.aal !== "aal2" ||
    rij === null ||
    rij.user_id !== sessie.gebruikerId ||
    !rij.actief
  ) {
    return { soort: "geweigerd" };
  }
  if (vereist === "eigenaar" && !magBeheerdersBeheren(rij.rol)) {
    return { soort: "alleen-eigenaar", rol: rij.rol, naam: rij.naam };
  }
  return { soort: "beheerder", rol: rij.rol, naam: rij.naam };
}

/** Alleen een eigenaar beheert de beheerders (zoals de policies in de database). */
export function magBeheerdersBeheren(rol: Rol): boolean {
  return rol === "eigenaar";
}

export const rolNamen: Record<Rol, string> = {
  eigenaar: "Eigenaar",
  medewerker: "Medewerker",
};
