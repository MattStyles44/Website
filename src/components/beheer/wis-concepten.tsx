"use client";

import { useEffect, useRef } from "react";

import { wisAlleConcepten } from "@/lib/beheer/concept";

/**
 * In een uitlogformulier: wist bij het versturen alle notitieconcepten uit
 * sessionStorage (src/lib/beheer/concept.ts). Concepten bestaan alleen met
 * JavaScript, dus dit dekt ze altijd; zonder JavaScript is er niets te
 * wissen. Rendert alleen een leeg, verborgen anker om het formulier te
 * vinden.
 */
export function WisConceptenBijUitloggen() {
  const anker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const formulier = anker.current?.closest("form");
    if (!formulier) return;
    const wis = () => {
      try {
        wisAlleConcepten(window.sessionStorage);
      } catch {
        // Geen toegang tot de opslag: dan staat er ook niets.
      }
    };
    formulier.addEventListener("submit", wis);
    return () => formulier.removeEventListener("submit", wis);
  }, []);
  return <span ref={anker} hidden />;
}
