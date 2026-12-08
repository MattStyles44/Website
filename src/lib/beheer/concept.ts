/**
 * Het concept van een notitie, in sessionStorage van het tabblad: wie een
 * halve notitie typt en de pagina herlaadt of een andere actie doet (die
 * de pagina opnieuw laadt), raakt de tekst niet kwijt. Alleen in de
 * browser, alleen dit tabblad, en weg als het tabblad sluit. Na een
 * geslaagde notitie wordt het concept gewist.
 *
 * Per beheerder en per aanvraag: logt in hetzelfde tabblad iemand anders
 * in, dan ziet die het concept van een ander niet. Bij uitloggen gaan alle
 * concepten weg (wisAlleConcepten). Verloopt de sessie (na 12 uur), dan
 * blijft het concept staan: na opnieuw inloggen kan de beheerder verder.
 *
 * Opslag kan ontbreken of weigeren (privévenster, geblokkeerd): dan doet
 * dit niets. Zonder JavaScript is er geen concept; het formulier werkt dan
 * gewoon met Post/Redirect/Get.
 */
/** Het deel van Storage dat hier nodig is (te vervangen in tests). */
export type ConceptOpslag = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Het begin van elke sleutel van een concept. */
export const conceptVoorvoegsel = "beheer-notitie:";

export function conceptSleutel(gebruiker: string, aanvraag: string): string {
  return `${conceptVoorvoegsel}${gebruiker}:${aanvraag}`;
}

/** Wist alle concepten in deze opslag (bij uitloggen). Gooit nooit. */
export function wisAlleConcepten(
  opslag: Pick<Storage, "length" | "key" | "removeItem">,
): void {
  probeer(() => {
    const sleutels: string[] = [];
    for (let index = 0; index < opslag.length; index += 1) {
      const sleutel = opslag.key(index);
      if (sleutel?.startsWith(conceptVoorvoegsel)) sleutels.push(sleutel);
    }
    for (const sleutel of sleutels) opslag.removeItem(sleutel);
  }, undefined);
}

/** Gezet bij het versturen; zo wist alleen die verzending het concept. */
function verzondenSleutel(sleutel: string): string {
  return `${sleutel}:verzonden`;
}

function probeer<T>(werk: () => T, anders: T): T {
  try {
    return werk();
  } catch {
    return anders;
  }
}

export function leesConcept(
  opslag: ConceptOpslag,
  sleutel: string,
): string | undefined {
  const tekst = probeer(() => opslag.getItem(sleutel), null);
  return tekst === null || tekst === "" ? undefined : tekst;
}

export function bewaarConcept(
  opslag: ConceptOpslag,
  sleutel: string,
  tekst: string,
): void {
  probeer(() => {
    if (tekst.trim() === "") opslag.removeItem(sleutel);
    else opslag.setItem(sleutel, tekst);
  }, undefined);
}

/** Bij het versturen van het formulier. */
export function markeerVerzonden(opslag: ConceptOpslag, sleutel: string): void {
  probeer(() => opslag.setItem(verzondenSleutel(sleutel), "1"), undefined);
}

/**
 * Bij het laden van de pagina. Na een geslaagde notitie (`gelukt`) die in dit
 * tabblad werd verstuurd: concept wissen, niets terugzetten. Anders: het
 * concept om terug te zetten (als het veld leeg is).
 */
export function conceptBijLaden(
  opslag: ConceptOpslag,
  sleutel: string,
  gelukt: boolean,
): string | undefined {
  const verzonden =
    probeer(() => opslag.getItem(verzondenSleutel(sleutel)), null) !== null;
  probeer(() => opslag.removeItem(verzondenSleutel(sleutel)), undefined);
  if (gelukt && verzonden) {
    probeer(() => opslag.removeItem(sleutel), undefined);
    return undefined;
  }
  return leesConcept(opslag, sleutel);
}
