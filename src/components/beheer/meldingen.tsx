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
  return melding.soort === "gelukt" ? (
    <Gelukt>{melding.tekst}</Gelukt>
  ) : (
    <Mislukt>{melding.tekst}</Mislukt>
  );
}
