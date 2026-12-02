"use client";

import { useEffect, useRef, useState } from "react";

import type { BolBesturing } from "@/lib/logo-bol";
import { cn } from "@/lib/utils";

/** Zo ver vóór het in beeld komen begint het laden van het tekenwerk. */
const laadMarge = "200px";

/**
 * De draaiende logo-bol. Het tekenwerk staat in src/lib/logo-bol.ts en wordt
 * pas geladen als de bol bijna in beeld is, zodat het de eerste keer laden
 * niet vertraagt. Dit component levert de canvassen en de knop om de
 * beweging te stoppen (WCAG 2.2.2).
 */
export function LogoBol({ className }: { className?: string }) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const achterRef = useRef<HTMLCanvasElement>(null);
  const bolRef = useRef<HTMLCanvasElement>(null);
  const voorRef = useRef<HTMLCanvasElement>(null);
  const besturing = useRef<BolBesturing | null>(null);
  const [beweging, setBeweging] = useState(true);
  const bewegingRef = useRef(beweging);
  const [aan, setAan] = useState(false);

  useEffect(() => {
    const scene = sceneRef.current;
    const achter = achterRef.current;
    const bol = bolRef.current;
    const voor = voorRef.current;
    if (!scene || !achter || !bol || !voor) return;

    let gestopt = false;
    let b: BolBesturing | null = null;

    async function start() {
      const { startLogoBol } = await import("@/lib/logo-bol");
      if (gestopt || !achter || !bol || !voor) return;
      b = startLogoBol({ achter, bol, voor });
      b.zetBeweging(bewegingRef.current);
      besturing.current = b;
      setAan(true);
    }

    const zicht = new IntersectionObserver(
      ([melding]) => {
        if (!melding?.isIntersecting) return;
        zicht.disconnect();
        void start();
      },
      { rootMargin: laadMarge },
    );
    zicht.observe(scene);

    return () => {
      gestopt = true;
      zicht.disconnect();
      b?.stop();
      besturing.current = null;
    };
  }, []);

  useEffect(() => {
    bewegingRef.current = beweging;
    besturing.current?.zetBeweging(beweging);
  }, [beweging]);

  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <div
        ref={sceneRef}
        role="img"
        aria-label="SignUp Reclame"
        className="bol-scene"
        data-aan={aan ? "" : undefined}
      >
        <div className="bol-kern" aria-hidden="true" />
        <canvas
          ref={achterRef}
          aria-hidden="true"
          className="bol-logo bol-logo-achter"
        />
        <canvas ref={bolRef} aria-hidden="true" />
        <canvas ref={voorRef} aria-hidden="true" className="bol-logo" />
      </div>
      <button
        type="button"
        aria-pressed={!beweging}
        onClick={() => setBeweging((huidig) => !huidig)}
        className="inline-flex min-h-11 items-center rounded-full border-2 border-wit/60 px-5 text-sm font-semibold text-wit hover:border-wit focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-wit aria-pressed:border-wit aria-pressed:bg-wit aria-pressed:text-navy motion-reduce:hidden"
      >
        Beweging uit
      </button>
    </div>
  );
}
