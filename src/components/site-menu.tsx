"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  BerichtPictogram,
  MenuPictogram,
  PijlPictogram,
  SluitPictogram,
  TelefoonPictogram,
} from "@/components/pictogrammen";
import { BereikbaarStatus } from "@/components/bereikbaar-status";
import { Knop } from "@/components/ui/knop";
import { Logo } from "@/components/ui/logo";
import type { NavItem } from "@/content/navigatie";
import { telefoonKlik } from "@/lib/klikken";
import { huidigeLink } from "@/lib/weergave";

/** Het id van het menu op volledig scherm, voor `aria-controls` op de menuknop. */
export const menuPaneelId = "menu-paneel";

interface MenuLinkProps {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
}

/**
 * Een link in het hoofdmenu die de huidige pagina markeert met
 * `aria-current`. Kan het pad bij het vooraf bouwen nog niet gelezen worden,
 * dan staat er tot het laden een gewone link.
 */
export function MenuLink(props: MenuLinkProps) {
  const { href, className, children, onClick } = props;
  return (
    <Suspense
      fallback={
        <Link href={href} className={className} onClick={onClick}>
          {children}
        </Link>
      }
    >
      <HuidigeMenuLink {...props} />
    </Suspense>
  );
}

function HuidigeMenuLink({
  href,
  className,
  children,
  onClick,
}: MenuLinkProps) {
  const pad = usePathname();
  return (
    <Link
      href={href}
      className={className}
      aria-current={huidigeLink(pad, href)}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}

export interface MobielMenuProps {
  /** Naam van het menu, anders dan die van het brede menu. */
  naam: string;
  items: readonly NavItem[];
  /** De categorieën onder "Diensten", uitklapbaar in het menu. */
  diensten: readonly NavItem[];
  offerte: NavItem;
  telefoon: { weergave: string; link: string };
  whatsapp: string;
}

/**
 * Het menu voor kleine schermen: een knop die het menu op het volledige
 * scherm opent, met bovenaan offerte, bellen en WhatsApp.
 *
 * - Een modale `<dialog>`: de rest van de pagina is zolang onbereikbaar en
 *   Tab blijft in het menu (met een eigen rondgang als vangnet).
 * - Escape sluit het menu en zet de focus terug op de knop.
 * - De pagina erachter scrolt niet mee zolang het menu open is.
 * - Een link kiezen of het scherm breed genoeg maken sluit het.
 */
export function MobielMenu({
  naam,
  items,
  diensten,
  offerte,
  telefoon,
  whatsapp,
}: MobielMenuProps) {
  const [open, setOpen] = useState(false);
  const [dienstenOpen, setDienstenOpen] = useState(false);
  const venster = useRef<HTMLDialogElement>(null);
  const knop = useRef<HTMLButtonElement>(null);
  const dienstenId = useId();

  useEffect(() => {
    const dialoog = venster.current;
    const menuKnop = knop.current;
    if (!dialoog) return;
    if (!open) {
      if (dialoog.open) dialoog.close();
      return;
    }

    if (!dialoog.open) dialoog.showModal();
    // De pagina erachter vastzetten; de breedte van een schuifbalk opvangen.
    const html = document.documentElement;
    const vorige = html.style.overflow;
    html.style.overflow = "hidden";

    function bijToets(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !dialoog) return;
      const focusbaar = Array.from(
        dialoog.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled])",
        ),
      ).filter((element) => element.offsetParent !== null);
      const eerste = focusbaar[0];
      const laatste = focusbaar.at(-1);
      if (event.shiftKey && document.activeElement === eerste) {
        event.preventDefault();
        laatste?.focus();
      } else if (!event.shiftKey && document.activeElement === laatste) {
        event.preventDefault();
        eerste?.focus();
      }
    }
    // Wordt het scherm breed genoeg voor het gewone menu, dan gaat het dicht.
    const breed = window.matchMedia("(min-width: 64rem)");
    function bijBreedte() {
      if (breed.matches) setOpen(false);
    }

    dialoog.addEventListener("keydown", bijToets);
    breed.addEventListener("change", bijBreedte);
    return () => {
      html.style.overflow = vorige;
      dialoog.removeEventListener("keydown", bijToets);
      breed.removeEventListener("change", bijBreedte);
      if (dialoog.open) dialoog.close();
      menuKnop?.focus();
    };
  }, [open]);

  const sluit = () => setOpen(false);

  return (
    <div className="lg:hidden">
      <button
        ref={knop}
        type="button"
        aria-controls={menuPaneelId}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border-2 border-navy px-4 font-semibold text-navy transition-colors duration-150 ease-out hover:bg-navy hover:text-wit aria-expanded:bg-navy aria-expanded:text-wit motion-reduce:transition-none"
      >
        <MenuPictogram />
        <span>Menu</span>
      </button>

      <dialog
        ref={venster}
        id={menuPaneelId}
        aria-label="Menu"
        onClose={sluit}
        className="m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-wit p-0 text-navy backdrop:bg-navy/40 lg:hidden"
      >
        <div className="sticky top-0 z-10 flex h-17 items-center justify-between gap-4 border-b-2 border-vlak bg-wit px-4 sm:px-6">
          <Link
            href="/"
            onClick={sluit}
            className="inline-flex min-h-11 items-center rounded-lg"
          >
            <Logo className="h-auto w-32" />
          </Link>
          <button
            type="button"
            // Bij openen staat de focus op Sluiten: één Tab verder staat het menu.
            autoFocus
            onClick={sluit}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border-2 border-navy bg-navy px-4 font-semibold text-wit transition-colors duration-150 ease-out hover:bg-wit hover:text-navy motion-reduce:transition-none"
          >
            <SluitPictogram />
            <span>Sluiten</span>
          </button>
        </div>

        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-5 pb-8 sm:px-6">
          <div className="flex flex-col gap-3">
            <Knop href={offerte.href} grootte="groot" onClick={sluit}>
              {offerte.label}
            </Knop>
            <div className="grid grid-cols-2 gap-3">
              <Knop
                href={telefoon.link}
                {...telefoonKlik("menu")}
                variant="secundair"
                onClick={sluit}
              >
                <TelefoonPictogram />
                Bellen
                <span className="sr-only"> {telefoon.weergave}</span>
              </Knop>
              <Knop
                href={whatsapp}
                rel="nofollow"
                variant="secundair"
                onClick={sluit}
              >
                <BerichtPictogram />
                WhatsApp
              </Knop>
            </div>
            <p className="flex flex-wrap items-center justify-center gap-x-2 text-[0.9375rem]">
              <BereikbaarStatus />
              <span aria-hidden="true" className="text-inkt-zacht">
                {telefoon.weergave}
              </span>
            </p>
          </div>

          <nav aria-label={naam}>
            <ul className="flex flex-col">
              {items.map((item, index) =>
                index === 0 && diensten.length > 0 ? (
                  <li key={item.href} className="border-b-2 border-vlak">
                    <button
                      type="button"
                      aria-expanded={dienstenOpen}
                      aria-controls={dienstenId}
                      onClick={() => setDienstenOpen((huidig) => !huidig)}
                      className="flex min-h-14 w-full items-center justify-between gap-4 py-3 text-left font-display text-2xl leading-kop font-bold text-navy hover:text-blauw aria-expanded:text-blauw"
                    >
                      {item.label}
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className={`size-6 text-blauw transition-transform duration-150 motion-reduce:transition-none ${dienstenOpen ? "rotate-180" : ""}`}
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                    <ul
                      id={dienstenId}
                      hidden={!dienstenOpen}
                      className="mb-3 ml-1 flex flex-col border-l-2 border-vlak pl-4"
                    >
                      {diensten.map((dienst) => (
                        <li key={dienst.href}>
                          <MenuLink
                            href={dienst.href}
                            onClick={sluit}
                            className="flex min-h-11 items-center py-1 text-lg font-medium text-navy hover:text-blauw [&[aria-current]]:text-blauw"
                          >
                            {dienst.label}
                          </MenuLink>
                        </li>
                      ))}
                      <li>
                        <MenuLink
                          href={item.href}
                          onClick={sluit}
                          className="flex min-h-11 items-center gap-2 py-1 text-lg font-semibold text-blauw hover:text-navy"
                        >
                          Alle diensten
                          <PijlPictogram className="size-5" />
                        </MenuLink>
                      </li>
                    </ul>
                  </li>
                ) : (
                  <li key={item.href} className="border-b-2 border-vlak">
                    <MenuLink
                      href={item.href}
                      onClick={sluit}
                      className="flex min-h-14 items-center justify-between gap-4 py-3 font-display text-2xl leading-kop font-bold text-navy hover:text-blauw [&[aria-current]]:text-blauw"
                    >
                      {item.label}
                      <PijlPictogram className="size-6 text-blauw" />
                    </MenuLink>
                  </li>
                ),
              )}
            </ul>
          </nav>
        </div>
      </dialog>
    </div>
  );
}
