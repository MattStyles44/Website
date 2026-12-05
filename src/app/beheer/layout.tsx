import type { Metadata } from "next";
import type { ReactNode } from "react";

import { BeheerKop } from "@/components/beheer/omlijsting";

export const metadata: Metadata = {
  title: { template: "%s | Beheer SignUp Reclame", default: "Beheer" },
  // Nooit in zoekmachines, ook niet op de productiesite (zie ook robots.txt
  // en de header X-Robots-Tag in next.config.ts).
  robots: { index: false, follow: false, nocache: true },
};

/**
 * Elke pagina in /beheer leest de sessie (cookies) en wordt dus per verzoek
 * gerenderd, nooit vooraf of uit een cache. Bewust zonder Suspense-grens
 * ("blocking route"): dan staat de hele pagina in het eerste HTML-antwoord.
 * Zo werken de formulieren ook zonder JavaScript (gestreamde inhoud heeft
 * JavaScript nodig om zichtbaar te worden) en is een redirect een echte
 * HTTP-redirect. Een directe navigatie zonder wachten is hier niet nodig.
 */
export const instant = false;

/** De beheeromgeving: een eigen, kale omlijsting zonder menu en knoppen van de site. */
export default function BeheerLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <>
      <BeheerKop />
      <main id="inhoud" className="flex flex-1 flex-col bg-wit">
        {children}
      </main>
    </>
  );
}
