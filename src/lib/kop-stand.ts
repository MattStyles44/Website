/**
 * Hoe de kop zich gedraagt bij het scrollen. Zonder React, zodat het los te
 * testen is; `kop-gedrag.tsx` meet en past de uitkomst toe.
 *
 * - Compact: vanaf 16px scrollen, op elk scherm.
 * - Verborgen: alleen op kleine schermen, bij omlaag scrollen. Omhoog
 *   scrollen haalt de kop terug. Nooit verborgen als een menu open is, de
 *   focus in de kop staat of de pagina nog bijna bovenaan staat.
 */

export interface KopStand {
  compact: boolean;
  verborgen: boolean;
  /**
   * De scrollpositie waar de richting voor het laatst gekozen is. Kleine
   * bewegingen tellen zo op tot een echte beweging, in plaats van dat elk
   * scroll-event van 1 of 2 pixels opnieuw beslist.
   */
  anker: number;
}

export interface KopMeting {
  /** `window.scrollY` */
  y: number;
  /** Smaller dan 64rem (de grens `lg`): alleen daar verdwijnt de kop. */
  smal: boolean;
  /** Een menu in de kop is open (mega-menu of mobiel menu). */
  menuOpen: boolean;
  /** De focus staat ergens in de kop, bijvoorbeeld op de skip-link of een knop. */
  focusInKop: boolean;
  /** Hoogte van de kop in pixels: daarboven blijft de kop altijd staan. */
  kopHoogte: number;
}

/** Vanaf deze scrollpositie (px) wordt de kop compact. */
export const compactVanaf = 16;
/** Zoveel pixels moet je in één richting scrollen voor de kop wisselt. */
export const richtingDrempel = 12;

export const beginStand: KopStand = {
  compact: false,
  verborgen: false,
  anker: 0,
};

export function volgendeKopStand(
  vorige: KopStand,
  meting: KopMeting,
): KopStand {
  const { y, smal, menuOpen, focusInKop, kopHoogte } = meting;
  const compact = y > compactVanaf;

  if (!smal || menuOpen || focusInKop || y <= kopHoogte) {
    return { compact, verborgen: false, anker: y };
  }

  const verschil = y - vorige.anker;
  if (Math.abs(verschil) < richtingDrempel) {
    return { compact, verborgen: vorige.verborgen, anker: vorige.anker };
  }
  return { compact, verborgen: verschil > 0, anker: y };
}

/** Of twee standen er voor de gebruiker hetzelfde uitzien (anker telt niet mee). */
export function zelfdeWeergave(a: KopStand, b: KopStand): boolean {
  return a.compact === b.compact && a.verborgen === b.verborgen;
}
