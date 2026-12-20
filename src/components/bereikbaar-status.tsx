"use client";

import { useSyncExternalStore } from "react";

import { openingstijden } from "@/content/site";
import { bereikbaarheid, bereikbaarheidTekst } from "@/lib/bereikbaarheid";
import { cn } from "@/lib/utils";

interface Status {
  open: boolean;
  tekst: string;
}

// Dezelfde tekst geeft hetzelfde object terug, zodat React niet onnodig opnieuw tekent.
let laatste: Status | null = null;

function huidigeStatus(): Status | null {
  const status = bereikbaarheid(new Date(), openingstijden);
  if (!status) return null;
  const tekst = bereikbaarheidTekst(status);
  if (laatste?.tekst !== tekst) laatste = { open: status.open, tekst };
  return laatste;
}

/** Kijkt elke halve minuut opnieuw, en direct als het tabblad weer zichtbaar wordt. */
function abonneer(opnieuw: () => void): () => void {
  const klok = window.setInterval(opnieuw, 30_000);
  document.addEventListener("visibilitychange", opnieuw);
  return () => {
    window.clearInterval(klok);
    document.removeEventListener("visibilitychange", opnieuw);
  };
}

/** Op de server is de tijd van de bezoeker onbekend: daar nog niets tonen. */
const opServer = () => null;

/**
 * "Nu bereikbaar, tot 16:00" of "Weer bereikbaar maandag om 09:00".
 *
 * De server tekent een lege regel van dezelfde hoogte; pas in de browser komt
 * de tekst erin. Zo is er geen verschil tussen server en browser bij het
 * hydrateren, en verspringt er niets.
 */
export function BereikbaarStatus({ className }: { className?: string }) {
  const status = useSyncExternalStore(abonneer, huidigeStatus, opServer);

  return (
    <span
      className={cn(
        "inline-flex min-h-[1lh] items-center gap-2 text-inkt-zacht",
        className,
      )}
    >
      {status ? (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              status.open ? "bg-blauw ring-3 ring-vlak" : "bg-rand",
            )}
          />
          {status.tekst}
        </>
      ) : null}
    </span>
  );
}
