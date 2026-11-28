"use client";

import { useEffect, useRef, useState } from "react";

import { type BolBesturing, startLogoBol } from "@/lib/logo-bol";
import { cn } from "@/lib/utils";

/**
 * De draaiende logo-bol op de homepage. Het tekenwerk staat in
 * src/lib/logo-bol.ts; dit component levert de canvassen en de knop om de
 * beweging te stoppen (WCAG 2.2.2).
 */
export function LogoBol({ className }: { className?: string }) {
  const achterRef = useRef<HTMLCanvasElement>(null);
  const bolRef = useRef<HTMLCanvasElement>(null);
  const voorRef = useRef<HTMLCanvasElement>(null);
  const besturing = useRef<BolBesturing | null>(null);
  const [beweging, setBeweging] = useState(true);

  useEffect(() => {
    const achter = achterRef.current;
    const bol = bolRef.current;
    const voor = voorRef.current;
    if (!achter || !bol || !voor) return;
    const b = startLogoBol({ achter, bol, voor });
    besturing.current = b;
    return () => {
      b.stop();
      besturing.current = null;
    };
  }, []);

  useEffect(() => {
    besturing.current?.zetBeweging(beweging);
  }, [beweging]);

  return (
    <div className={cn("flex flex-col items-center gap-4", className)}>
      <div role="img" aria-label="SignUp Reclame" className="bol-scene">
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
        onClick={() => setBeweging((aan) => !aan)}
        className="inline-flex min-h-11 items-center rounded-full border-2 border-wit/60 px-5 text-sm font-semibold text-wit hover:border-wit focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-wit aria-pressed:border-wit aria-pressed:bg-wit aria-pressed:text-navy motion-reduce:hidden"
      >
        Beweging uit
      </button>
    </div>
  );
}
