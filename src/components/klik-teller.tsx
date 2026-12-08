"use client";

import { useEffect } from "react";

import { telefoonRoute } from "@/lib/klikken";

/**
 * Telt klikken op telefoonnummers (src/lib/klikken.ts): bij een klik op een
 * tel:-link met `data-klik-plek` meldt de browser die plek met
 * `navigator.sendBeacon` aan de server. De link zelf werkt gewoon door; geen
 * cookie, geen gegevens van de bezoeker. Zonder JavaScript telt het niet.
 * Eén luisteraar voor de hele pagina, zodat de links zelf Server Components
 * kunnen blijven.
 */
export function KlikTeller() {
  useEffect(() => {
    function bijKlik(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[data-klik-plek]");
      if (!(link instanceof HTMLAnchorElement)) return;
      if (!link.href.startsWith("tel:")) return;
      const plek = link.dataset.klikPlek ?? "onbekend";
      try {
        navigator.sendBeacon(telefoonRoute, new URLSearchParams({ plek }));
      } catch {
        // Geen sendBeacon of geweigerd: dan telt deze klik niet.
      }
    }
    document.addEventListener("click", bijKlik, { capture: true });
    return () =>
      document.removeEventListener("click", bijKlik, { capture: true });
  }, []);
  return null;
}
