/**
 * Hulpfuncties voor de fotovergroter (src/components/fotoset.tsx): bladeren
 * door de foto's van één project of dienst. Los van React, zodat ze te testen
 * zijn.
 */

export type Richting = "vorige" | "volgende";

/**
 * De index na één stap in `richting`, binnen een set van `aantal` foto's.
 * `huidig` ligt altijd tussen 0 en aantal - 1, en `aantal` is minstens 1.
 */
export function volgendeIndex(
  huidig: number,
  richting: Richting,
  aantal: number,
): number {
  // Stoppen bij de rand: een project is een verhaal met een begin en eind,
  // en een grijze knop laat zien dat de set op is.
  const stap = richting === "volgende" ? 1 : -1;
  return Math.min(Math.max(huidig + stap, 0), aantal - 1);
}

/** Of er in `richting` nog een foto is; bepaalt of de knop actief is. */
export function kanBladeren(
  huidig: number,
  richting: Richting,
  aantal: number,
): boolean {
  return volgendeIndex(huidig, richting, aantal) !== huidig;
}

/** "Foto 3 van 5", voor de teller en schermlezers. */
export function tellerTekst(index: number, aantal: number): string {
  return `Foto ${index + 1} van ${aantal}`;
}

/** Minimale horizontale veegafstand in pixels voordat een swipe telt. */
export const veegDrempel = 50;

/** De richting van een horizontale veeg, of undefined als die te kort is. */
export function veegRichting(deltaX: number): Richting | undefined {
  if (Math.abs(deltaX) < veegDrempel) return undefined;
  // Naar links vegen haalt de volgende foto erbij, zoals in een fotoalbum.
  return deltaX < 0 ? "volgende" : "vorige";
}
