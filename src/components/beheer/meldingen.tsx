import type { ReactNode } from "react";

import { Foutmelding } from "@/components/ui/velden";
import { leesMelding } from "@/lib/beheer/meldingen";

/** Een melding dat iets gelukt is, voor schermlezers als status. */
export function Gelukt({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-veld border-l-4 border-blauw bg-vlak px-4 py-3 font-semibold"
    >
      {children}
    </p>
  );
}

/** Een foutmelding boven een formulier, voor schermlezers als alert. */
export function Mislukt({ children }: { children: ReactNode }) {
  return (
    <div role="alert">
      <Foutmelding>{children}</Foutmelding>
    </div>
  );
}

/** De melding bij `?melding=` in de URL (zie src/lib/beheer/meldingen.ts). */
export function PaginaMelding({ code }: { code: unknown }) {
  const melding = leesMelding(code);
  if (melding === undefined) return null;
  if (melding.soort === "gelukt") return <Gelukt>{melding.tekst}</Gelukt>;
  // Hoort de fout bij een veld, dan staat de tekst daar (aria-describedby);
  // hier alleen een korte samenvatting met een link naar dat veld.
  if (melding.veld !== undefined) {
    return (
      <Mislukt>
        Niet alles is goed ingevuld.{" "}
        <a href={`#${melding.veld}`} className="underline underline-offset-4">
          Bekijk de melding bij het veld
        </a>
        .
      </Mislukt>
    );
  }
  return <Mislukt>{melding.tekst}</Mislukt>;
}
