"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";

import { PijlPictogram } from "@/components/pictogrammen";
import { Knop } from "@/components/ui/knop";
import type { NavItem } from "@/content/navigatie";
import { cn } from "@/lib/utils";
import { huidigeLink } from "@/lib/weergave";

export interface MenuCategorie {
  naam: string;
  href: string;
  diensten: readonly NavItem[];
}

export interface DienstenMenuProps {
  /** Het knoplabel, "Diensten". */
  label: string;
  /** De overzichtspagina /diensten. */
  overzicht: string;
  categorieen: readonly MenuCategorie[];
  offerte: NavItem;
  /** Belofte voor de reactietijd, uit `site.reactiebelofte`. */
  reactiebelofte: string;
}

/**
 * "Diensten" in het brede menu: een knop die een mega-menu opent met alle
 * categorieën en hun diensten.
 *
 * - Enter of Spatie opent en sluit; pijl omlaag opent en gaat naar de eerste link.
 * - In het paneel: pijl omhoog en omlaag, Home en End lopen door de links,
 *   pijl links en rechts springen naar de vorige of volgende kolom.
 * - Escape sluit en zet de focus terug op de knop.
 * - Klikken buiten het menu, de focus eruit halen of een link kiezen sluit het.
 */
export function DienstenMenu(props: DienstenMenuProps) {
  return (
    <Suspense fallback={<Menu {...props} actief={false} />}>
      <MenuMetPad {...props} />
    </Suspense>
  );
}

function MenuMetPad(props: DienstenMenuProps) {
  const pad = usePathname();
  return (
    <Menu {...props} actief={huidigeLink(pad, props.overzicht) !== undefined} />
  );
}

function Menu({
  label,
  overzicht,
  categorieen,
  offerte,
  reactiebelofte,
  actief,
}: DienstenMenuProps & { actief: boolean }) {
  const [open, setOpen] = useState(false);
  const houder = useRef<HTMLDivElement>(null);
  const knop = useRef<HTMLButtonElement>(null);
  const paneel = useRef<HTMLDivElement>(null);
  const paneelId = useId();
  // Na "pijl omlaag" op de knop: zodra het paneel zichtbaar is, naar de eerste link.
  const focusNaOpenen = useRef(false);

  useEffect(() => {
    if (!open) return;

    if (focusNaOpenen.current) {
      focusNaOpenen.current = false;
      links()[0]?.focus();
    }

    function bijToets(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      knop.current?.focus();
    }
    function bijAanraking(event: PointerEvent) {
      if (!houder.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", bijToets);
    document.addEventListener("pointerdown", bijAanraking);
    return () => {
      document.removeEventListener("keydown", bijToets);
      document.removeEventListener("pointerdown", bijAanraking);
    };
  }, [open]);

  function links(): HTMLAnchorElement[] {
    return Array.from(paneel.current?.querySelectorAll("a") ?? []);
  }

  function bijKnopToets(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    if (open) {
      links()[0]?.focus();
    } else {
      focusNaOpenen.current = true;
      setOpen(true);
    }
  }

  function bijPaneelToets(event: KeyboardEvent<HTMLDivElement>) {
    const alle = links();
    const huidig = document.activeElement;
    const index = alle.findIndex((link) => link === huidig);
    if (index === -1) return;

    let doel: HTMLAnchorElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        doel = alle[(index + 1) % alle.length];
        break;
      case "ArrowUp":
        doel = alle[(index - 1 + alle.length) % alle.length];
        break;
      case "Home":
        doel = alle[0];
        break;
      case "End":
        doel = alle.at(-1);
        break;
      case "ArrowRight":
      case "ArrowLeft": {
        const kolommen = Array.from(
          paneel.current?.querySelectorAll<HTMLElement>("[data-kolom]") ?? [],
        );
        const kolom = kolommen.findIndex((k) => k.contains(huidig));
        const stap = event.key === "ArrowRight" ? 1 : -1;
        const volgende =
          kolommen[(kolom + stap + kolommen.length) % kolommen.length];
        doel = volgende?.querySelector("a") ?? undefined;
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    doel?.focus();
  }

  function bijFocusWeg(event: FocusEvent<HTMLDivElement>) {
    const naar = event.relatedTarget;
    if (naar instanceof Node && !event.currentTarget.contains(naar)) {
      setOpen(false);
    }
  }

  const sluit = () => setOpen(false);

  return (
    <div ref={houder} onBlur={bijFocusWeg}>
      <button
        ref={knop}
        type="button"
        aria-expanded={open}
        aria-controls={paneelId}
        onClick={() => setOpen((huidig) => !huidig)}
        onKeyDown={bijKnopToets}
        className={cn(
          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 font-semibold whitespace-nowrap text-navy decoration-2 underline-offset-8 transition-colors duration-150 ease-out hover:text-blauw motion-reduce:transition-none xl:px-4",
          "aria-expanded:bg-vlak aria-expanded:text-blauw",
          actief && "text-blauw underline",
        )}
      >
        {label}
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn(
            "size-4 transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {/* Donkere laag over de pagina; tikken erop sluit het menu. */}
      <div
        aria-hidden="true"
        hidden={!open}
        onClick={sluit}
        className="absolute inset-x-0 top-full h-dvh bg-navy/40 lg:group-data-compact:top-[calc(100%-0.25rem)]"
      />

      <div
        ref={paneel}
        id={paneelId}
        hidden={!open}
        onKeyDown={bijPaneelToets}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain border-t-2 border-vlak bg-wit shadow-2xl shadow-navy/25 lg:group-data-compact:top-[calc(100%-0.25rem)]"
      >
        <div className="mx-auto flex w-full max-w-6xl gap-10 px-8 pt-9 pb-10">
          <ul className="grid flex-1 grid-cols-3 gap-x-8 gap-y-8">
            {categorieen.map((categorie) => (
              <li
                key={categorie.href}
                data-kolom
                className="flex flex-col gap-2"
              >
                <Link
                  href={categorie.href}
                  onClick={sluit}
                  className="font-display text-lg leading-kop font-bold text-navy hover:text-blauw hover:underline"
                >
                  {categorie.naam}
                </Link>
                <ul className="flex flex-col">
                  {categorie.diensten.map((dienst) => (
                    <li key={dienst.href}>
                      <Link
                        href={dienst.href}
                        onClick={sluit}
                        className="block py-1 text-[0.9375rem] leading-snug text-inkt-zacht hover:text-blauw hover:underline"
                      >
                        {dienst.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>

          <div
            data-kolom
            className="flex w-64 shrink-0 flex-col gap-3 self-start rounded-kaart bg-vlak p-6"
          >
            <p className="font-display text-xl leading-kop font-bold text-navy">
              Weet je nog niet precies wat je nodig hebt?
            </p>
            <p className="text-[0.9375rem] leading-normal text-navy">
              Bel of app ons, we denken mee. {reactiebelofte}.
            </p>
            <Knop href={offerte.href} onClick={sluit} className="mt-1">
              {offerte.label}
            </Knop>
            <Link
              href={overzicht}
              onClick={sluit}
              className="inline-flex min-h-11 items-center gap-2 font-semibold text-blauw hover:text-navy hover:underline"
            >
              Alle diensten bekijken
              <PijlPictogram className="size-4" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
