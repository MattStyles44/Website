"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  beginStand,
  volgendeKopStand,
  zelfdeWeergave,
  type KopStand,
} from "@/lib/kop-stand";

/**
 * De vaste kop en de ruimte die hij inneemt. De ruimte staat in de normale
 * flow en heeft altijd dezelfde hoogte; de kop zelf is `fixed`. Compact
 * worden en verdwijnen gaat alleen met `transform`, dus de pagina verspringt
 * nooit (CLS 0).
 *
 * De kop wordt compact na 16px scrollen en verdwijnt op kleine schermen bij
 * omlaag scrollen (`src/lib/kop-stand.ts`). Een menu dat open is
 * (`aria-expanded="true"` in de kop) of focus in de kop houdt hem in beeld.
 */
export function KopGedrag({ children }: { children: ReactNode }) {
  const kop = useRef<HTMLElement>(null);
  const [stand, setStand] = useState<KopStand>(beginStand);

  useEffect(() => {
    const element = kop.current;
    if (!element) return;

    const breed = window.matchMedia("(min-width: 64rem)");
    let huidig = beginStand;
    let gepland = 0;

    function meet() {
      gepland = 0;
      if (!element) return;
      const volgende = volgendeKopStand(huidig, {
        y: Math.max(0, window.scrollY),
        smal: !breed.matches,
        menuOpen:
          element.querySelector('[aria-expanded="true"]') !== null ||
          element.querySelector("dialog[open]") !== null,
        focusInKop: element.contains(document.activeElement),
        kopHoogte: element.offsetHeight,
      });
      const anders = !zelfdeWeergave(huidig, volgende);
      huidig = volgende;
      if (anders) setStand(volgende);
    }
    function plan() {
      if (!gepland) gepland = window.requestAnimationFrame(meet);
    }

    meet();
    window.addEventListener("scroll", plan, { passive: true });
    breed.addEventListener("change", plan);
    element.addEventListener("focusin", plan);
    element.addEventListener("focusout", plan);
    // Een menu dat opent of sluit, verandert aria-expanded: dan opnieuw kijken.
    const waarnemer = new MutationObserver(plan);
    waarnemer.observe(element, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "open"],
    });

    return () => {
      window.cancelAnimationFrame(gepland);
      window.removeEventListener("scroll", plan);
      breed.removeEventListener("change", plan);
      element.removeEventListener("focusin", plan);
      element.removeEventListener("focusout", plan);
      waarnemer.disconnect();
    };
  }, []);

  return (
    <>
      <div aria-hidden="true" className="h-17 shrink-0 lg:h-19" />
      <header
        ref={kop}
        data-compact={stand.compact ? "" : undefined}
        data-verborgen={stand.verborgen ? "" : undefined}
        className="group fixed inset-x-0 top-0 z-40 transition-transform duration-200 ease-out data-verborgen:-translate-y-full motion-reduce:transition-none"
      >
        <div className="h-17 border-b-2 border-vlak bg-wit transition-[translate,background-color,box-shadow,border-color] duration-200 ease-out group-data-compact:-translate-y-1.5 group-data-compact:border-rand/20 group-data-compact:bg-wit/85 group-data-compact:shadow-lg group-data-compact:shadow-navy/10 group-data-compact:backdrop-blur-md motion-reduce:transition-none lg:h-19 lg:group-data-compact:-translate-y-2">
          <div className="h-full transition-transform duration-200 ease-out group-data-compact:translate-y-0.75 motion-reduce:transition-none lg:group-data-compact:translate-y-1">
            {children}
          </div>
        </div>
      </header>
    </>
  );
}
