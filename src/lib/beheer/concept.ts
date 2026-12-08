/**
 * Het concept van een notitie, in sessionStorage van het tabblad: wie een
 * halve notitie typt en de pagina herlaadt of een andere actie doet (die
 * de pagina opnieuw laadt), raakt de tekst niet kwijt. Alleen in de
 * browser, alleen dit tabblad, en weg als het tabblad sluit. Na een
 * geslaagde notitie wordt het concept gewist.
 *
 * Opslag kan ontbreken of weigeren (privévenster, geblokkeerd): dan doet
 * dit niets. Zonder JavaScript is er geen concept; het formulier werkt dan
 * gewoon met Post/Redirect/Get.
 */
/** Het deel van Storage dat hier nodig is (te vervangen in tests). */
export type ConceptOpslag = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function conceptSleutel(aanvraag: string): string {
  return `beheer-notitie:${aanvraag}`;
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
