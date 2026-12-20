"use client";

import Image from "next/image";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import type { Foto } from "@/lib/cms";
import {
  kanBladeren,
  tellerTekst,
  veegRichting,
  volgendeIndex,
  type Richting,
} from "@/lib/fotoset";
import { cn } from "@/lib/utils";

type Openen = (index: number, knop: HTMLButtonElement) => void;

const FotosetContext = createContext<Openen | null>(null);

const knopKlassen =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-wit px-4 font-semibold text-navy transition-colors duration-150 ease-out hover:bg-vlak disabled:opacity-40 motion-reduce:transition-none";

/**
 * Een set foto's die groot te bekijken is, bijvoorbeeld alle foto's van één
 * project. De foto's zelf blijven gewone foto's (next/image) in de HTML (goed
 * voor zoekmachines); `VergrootKnop` maakt ze aanklikbaar. De vergroter is
 * een native `<dialog>`: die houdt de focus vast en sluit met Esc.
 */
export function Fotoset({
  fotos,
  children,
}: {
  fotos: readonly Foto[];
  children: ReactNode;
}) {
  const dialoog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const veegStart = useRef<number | null>(null);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);

  const openen: Openen = (nieuw, knop) => {
    opener.current = knop;
    setIndex(nieuw);
    setOpen(true);
    dialoog.current?.showModal();
  };

  const blader = (richting: Richting) =>
    setIndex((huidig) => volgendeIndex(huidig, richting, fotos.length));

  const sluiten = () => dialoog.current?.close();

  function toets(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "ArrowLeft") blader("vorige");
    if (event.key === "ArrowRight") blader("volgende");
  }

  function veegEinde(event: PointerEvent<HTMLElement>) {
    if (veegStart.current === null) return;
    const richting = veegRichting(event.clientX - veegStart.current);
    veegStart.current = null;
    if (richting) blader(richting);
  }

  const foto = fotos[index];
  const meerdere = fotos.length > 1;

  return (
    <FotosetContext value={openen}>
      {children}
      <dialog
        ref={dialoog}
        aria-label="Foto vergroot"
        onKeyDown={toets}
        onClose={() => {
          setOpen(false);
          // Safari zet de focus niet op een aangeklikte knop; zelf terugzetten.
          opener.current?.focus();
        }}
        // Klik op de donkere achtergrond (de dialoog zelf) sluit.
        onClick={(event) => {
          if (event.target === event.currentTarget) sluiten();
        }}
        className="m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 text-wit backdrop:bg-navy/90"
      >
        {open && foto ? (
          <div
            className="flex h-full flex-col gap-4 p-4 sm:p-6"
            onClick={(event) => {
              if (event.target === event.currentTarget) sluiten();
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <p aria-live="polite" className="font-semibold">
                {meerdere ? tellerTekst(index, fotos.length) : null}
              </p>
              <button
                type="button"
                onClick={sluiten}
                className={knopKlassen}
                autoFocus
              >
                Sluiten
              </button>
            </div>
            <figure
              className="flex min-h-0 flex-1 flex-col items-center gap-3"
              onPointerDown={(event) => {
                veegStart.current = event.clientX;
              }}
              onPointerUp={veegEinde}
              onPointerCancel={() => {
                veegStart.current = null;
              }}
            >
              {/* Eigen vak: het bijschrift eronder krijgt eerst zijn ruimte,
                  de foto vult de rest zonder bij te snijden. */}
              <div className="relative min-h-0 w-full flex-1">
                <Image
                  key={foto.url}
                  src={foto.url}
                  alt={foto.alt}
                  fill
                  sizes="100vw"
                  className="touch-pan-y object-contain select-none"
                  draggable={false}
                />
              </div>
              <figcaption className="max-w-[60ch] shrink-0 text-center">
                {foto.alt}
              </figcaption>
            </figure>
            {meerdere ? (
              <div className="flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => blader("vorige")}
                  disabled={!kanBladeren(index, "vorige", fotos.length)}
                  className={knopKlassen}
                >
                  <span aria-hidden="true">←</span>
                  <span className="sr-only">Vorige foto</span>
                </button>
                <button
                  type="button"
                  onClick={() => blader("volgende")}
                  disabled={!kanBladeren(index, "volgende", fotos.length)}
                  className={knopKlassen}
                >
                  <span aria-hidden="true">→</span>
                  <span className="sr-only">Volgende foto</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </dialog>
    </FotosetContext>
  );
}

/**
 * Maakt een foto binnen een `Fotoset` aanklikbaar. `index` is de plek van de
 * foto in de set. Buiten een set blijft de foto gewoon staan.
 */
export function VergrootKnop({
  index,
  alt,
  className,
  children,
}: {
  index: number;
  alt: string;
  className?: string;
  children: ReactNode;
}) {
  const openen = useContext(FotosetContext);
  if (!openen) return children;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`Vergroot foto: ${alt}`}
      onClick={(event) => openen(index, event.currentTarget)}
      className={cn(
        "block w-full cursor-zoom-in transition-opacity duration-150 ease-out hover:opacity-90 motion-reduce:transition-none",
        className,
      )}
    >
      {children}
    </button>
  );
}
