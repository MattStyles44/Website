import type { Velden } from "@/lib/offerte/aanvraag";

/** Naam van het honeypotveld: onzichtbaar voor mensen, bots vullen het in. */
export const honeypotVeld = "website";

/**
 * Naam van het veld met de invulduur in milliseconden: hoe lang het formulier
 * open stond voordat het werd verstuurd. Het formulier vult dit zelf in.
 */
export const invulduurVeld = "invulduur";

/** Sneller ingevuld dan dit is geen mens. */
export const minimaleInvulduurMs = 3000;

function lees(velden: Velden, naam: string): string | undefined {
  if (!Object.hasOwn(velden, naam)) return undefined;
  const waarde = velden[naam];
  return typeof waarde === "string" ? waarde.trim() : undefined;
}

/**
 * Wat voor spam het is, als het spam lijkt:
 * - `honeypot`: het onzichtbare veld is ingevuld; zeker een bot.
 * - `te-snel`: sneller verstuurd dan een mens kan; waarschijnlijk een bot,
 *   maar met autofill kan het een haastige klant zijn.
 * Zonder invulduur (bijvoorbeeld zonder JavaScript) telt alleen de honeypot.
 */
export function spamSoort(velden: Velden): "honeypot" | "te-snel" | undefined {
  const honeypot = lees(velden, honeypotVeld);
  if (honeypot !== undefined && honeypot !== "") return "honeypot";

  const invulduur = lees(velden, invulduurVeld);
  if (invulduur === undefined || invulduur === "") return undefined;
  const ms = Number(invulduur);
  return !Number.isFinite(ms) || ms < minimaleInvulduurMs
    ? "te-snel"
    : undefined;
}

/** Of het verzoek op spam lijkt (zie `spamSoort`). */
export function isSpam(velden: Velden): boolean {
  return spamSoort(velden) !== undefined;
}

/**
 * Eenvoudige rate limiter in het geheugen. Een verzoek mag door als er voor
 * dezelfde sleutel minder dan `max` verzoeken zijn doorgelaten in het venster
 * `(nu - vensterMs, nu]`. Geweigerde verzoeken tellen niet mee.
 */
export function maakRateLimiter(opties: { max: number; vensterMs: number }): {
  magDoor(sleutel: string, nu: number): boolean;
} {
  const doorgelaten = new Map<string, number[]>();
  let sindsOpruimen = 0;

  // Vergeet sleutels zonder recente verzoeken, zodat het geheugen niet blijft groeien.
  function ruimOp(grens: number) {
    for (const [sleutel, tijden] of doorgelaten) {
      if (tijden.every((tijd) => tijd <= grens)) doorgelaten.delete(sleutel);
    }
  }

  return {
    magDoor(sleutel, nu) {
      const grens = nu - opties.vensterMs;

      sindsOpruimen += 1;
      if (sindsOpruimen >= 1000) {
        sindsOpruimen = 0;
        ruimOp(grens);
      }

      // Tijden op of voor de grens tellen nooit meer mee.
      const tijden = (doorgelaten.get(sleutel) ?? []).filter(
        (tijd) => tijd > grens,
      );
      const inVenster = tijden.filter((tijd) => tijd <= nu).length;

      if (inVenster >= opties.max) {
        doorgelaten.set(sleutel, tijden);
        return false;
      }
      tijden.push(nu);
      doorgelaten.set(sleutel, tijden);
      return true;
    },
  };
}
