/**
 * Klikken op WhatsApp en telefoon tellen (KPI uit docs/brief.md), zonder
 * cookies en zonder persoonsgegevens: alleen per dag, soort en plek een
 * aantal (supabase/migrations/…_klik_tellingen.sql).
 *
 * - WhatsApp: elke link op de site wijst naar `/contact/whatsapp?plek=…`.
 *   Die route telt en stuurt door naar de vaste wa.me-link uit
 *   src/content/site.ts. De bestemming komt nooit uit de URL (geen open
 *   redirect). Werkt zonder JavaScript.
 * - Telefoon: een tel:-link houdt zijn href. Met JavaScript meldt de browser
 *   de klik met `navigator.sendBeacon` aan `/contact/telefoon` (een kleine
 *   clientcomponent, KlikTeller). Zonder JavaScript telt een klik niet.
 *
 * Pure functies en vaste lijsten, zonder afhankelijkheden (ook voor de
 * browser); de server-kant, met de controle van de invoer, staat in
 * klikken-server.ts.
 */
export const klikSoorten = ["whatsapp", "telefoon"] as const;
export type KlikSoort = (typeof klikSoorten)[number];

/**
 * Waar op de site de knoppen staan. Gelijk aan de check in de migratie
 * (tests/klikken.test.ts controleert dat).
 */
export const klikPlekken = [
  "kop",
  "menu",
  "snelle-acties",
  "footer",
  "contactpagina",
  "dienstpagina",
  "offerte-blok",
  "offertepagina",
  "formulier",
  "foutpagina",
  "onbekend",
] as const;
export type KlikPlek = (typeof klikPlekken)[number];

/** Of een tekst een van de vaste plekken is. */
export function isKlikPlek(waarde: string): waarde is KlikPlek {
  return (klikPlekken as readonly string[]).includes(waarde);
}

export const klikPlekNamen: Record<KlikPlek, string> = {
  kop: "Kop van de site",
  menu: "Menu (mobiel)",
  "snelle-acties": "Balk onderaan (mobiel)",
  footer: "Footer",
  contactpagina: "Contactpagina",
  dienstpagina: "Dienstpagina",
  "offerte-blok": "Offerteblok onderaan pagina's",
  offertepagina: "Offertepagina",
  formulier: "Na het offerteformulier",
  foutpagina: "Foutpagina",
  onbekend: "Onbekend",
};

export const klikSoortNamen: Record<KlikSoort, string> = {
  whatsapp: "WhatsApp",
  telefoon: "Telefoon",
};

export const whatsappRoute = "/contact/whatsapp";
export const telefoonRoute = "/contact/telefoon";

/** De link naar WhatsApp op de site: via de teller. */
export function whatsappLink(plek: KlikPlek): string {
  return `${whatsappRoute}?${new URLSearchParams({ plek }).toString()}`;
}

/**
 * Of een link naar de WhatsApp-teller wijst. Zo'n link is een gewone `<a>`,
 * geen next/link: de router zou hem anders vooraf ophalen of eerst als
 * RSC-verzoek proberen, en de route stuurt door naar een ander domein.
 */
export function isTellerLink(href: string): boolean {
  return href === whatsappRoute || href.startsWith(`${whatsappRoute}?`);
}

/** Het data-attribuut op een tel:-link, voor KlikTeller. */
export function telefoonKlik(plek: KlikPlek): { "data-klik-plek": KlikPlek } {
  return { "data-klik-plek": plek };
}

/**
 * Of het verzoek van een bot of linkvoorbeeld komt (zoekmachines, previews
 * in chat-apps). Eenvoudig, op de user agent: wie zich als browser voordoet,
 * telt mee. De user agent wordt nergens bewaard.
 */
export function isBot(userAgent: string | null): boolean {
  if (userAgent === null || userAgent.trim() === "") return true;
  return /bot|crawl|spider|slurp|preview|fetch|curl|wget|python|httpclient|headless|lighthouse|facebookexternalhit|whatsapp|telegram|slack|discord|skype|embedly|quora|pinterest|vkshare|bingpreview/i.test(
    userAgent,
  );
}

/**
 * Of het verzoek een prefetch of een fetch van de Next.js-router is (geen
 * echte klik): die tellen niet.
 */
export function isVoorladen(koppen: Pick<Headers, "get">): boolean {
  return (
    koppen.get("next-router-prefetch") !== null ||
    koppen.get("rsc") !== null ||
    koppen.get("purpose") === "prefetch" ||
    koppen.get("sec-purpose")?.includes("prefetch") === true
  );
}
