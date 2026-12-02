import { paginas } from "@/content/paginas";

export interface NavItem {
  label: string;
  href: string;
}

/** Hoofdmenu. De knop "Offerte aanvragen" staat er los naast. */
export const hoofdmenu: readonly NavItem[] = [
  { label: "Diensten", href: paginas.diensten.pad },
  { label: "Projecten", href: paginas.projecten.pad },
  { label: "Over ons", href: paginas.overOns.pad },
  { label: "Contact", href: paginas.contact.pad },
];

export const offerteKnop: NavItem = {
  label: "Offerte aanvragen",
  href: paginas.offerte.pad,
};

/**
 * Menu in de voet. "Offerte aanvragen" staat er niet in: die knop staat al in
 * de kop en in de offerte-oproep direct boven de voet.
 */
export const footermenu: readonly NavItem[] = [
  ...hoofdmenu,
  { label: "Privacyverklaring", href: paginas.privacy.pad },
];

/** Namen van de navigatieblokken, uniek per pagina (WCAG 2.4.1). */
export const navigatieNamen = {
  hoofdmenu: "Hoofdmenu",
  hoofdmenuMobiel: "Hoofdmenu (mobiel)",
} as const;
