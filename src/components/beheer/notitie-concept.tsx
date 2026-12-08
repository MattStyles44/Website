"use client";

import { useEffect } from "react";

import {
  bewaarConcept,
  conceptBijLaden,
  conceptSleutel,
  markeerVerzonden,
  type ConceptOpslag,
} from "@/lib/beheer/concept";

function sessieOpslag(): ConceptOpslag | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * Bewaart het concept van het notitieveld (`veldId`) in sessionStorage en
 * zet het terug na herladen (src/lib/beheer/concept.ts). Rendert niets; het
 * formulier zelf blijft een gewoon formulier, ook zonder JavaScript.
 */
export function NotitieConcept({
  veldId,
  gebruiker,
  aanvraag,
  gelukt,
}: {
  veldId: string;
  /** De ingelogde beheerder: elk concept hoort bij één beheerder. */
  gebruiker: string;
  aanvraag: string;
  /** Of de pagina net "notitie toegevoegd" meldt. */
  gelukt: boolean;
}) {
  useEffect(() => {
    const opslag = sessieOpslag();
    const veld = document.getElementById(veldId);
    if (opslag === undefined || !(veld instanceof HTMLTextAreaElement)) return;
    const sleutel = conceptSleutel(gebruiker, aanvraag);
    const concept = conceptBijLaden(opslag, sleutel, gelukt);
    if (concept !== undefined && veld.value === "") veld.value = concept;

    const bijInvoer = () => bewaarConcept(opslag, sleutel, veld.value);
    const bijVersturen = () => markeerVerzonden(opslag, sleutel);
    veld.addEventListener("input", bijInvoer);
    veld.form?.addEventListener("submit", bijVersturen);
    return () => {
      veld.removeEventListener("input", bijInvoer);
      veld.form?.removeEventListener("submit", bijVersturen);
    };
  }, [veldId, gebruiker, aanvraag, gelukt]);
  return null;
}
