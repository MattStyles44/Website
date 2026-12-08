/**
 * Klikken op WhatsApp en telefoon tellen (KPI uit docs/brief.md), zonder
 * cookies en zonder persoonsgegevens: alleen per dag, soort en plek een
 * aantal (supabase/migrations/…_klik_tellingen.sql).
 *
 * - WhatsApp: elke link op de site wijst naar `/contact/whatsapp?plek=…`.
 *   Die route telt en stuurt door naar de vaste wa.me-link uit
 *   src/content/site.ts. De bestemming komt nooit uit de URL (geen open
 *   redirect). Werkt zonder JavaScript. Alleen een echte navigatie op de
 *   eigen site telt (isKlikNavigatie); doorsturen gebeurt altijd.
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
 * Herkenningstekens van bots, linkvoorbeelden en scripts in de user agent.
 * "bot" alleen als los woord of met een versie ("Googlebot/2.1"): een
 * telefoon als de Cubot telt gewoon mee.
 */
const botPatroon =
  /\bbot\b|bot\/|crawl|spider|slurp|preview|\bfetch|curl|wget|python|httpclient|go-http-client|okhttp|axios|java\/|libwww|scrapy|headless|phantomjs|lighthouse|externalhit|externalagent|whatsapp|telegram|slack|discord|skype|embedly|quora|pinterest|vkshare|petalbot|pingdom/i;

/**
 * Of het verzoek van een bot of linkvoorbeeld komt (zoekmachines, previews
 * in chat-apps). Eenvoudig, op de user agent: wie zich als browser voordoet,
 * telt mee. De user agent wordt nergens bewaard.
 */
export function isBot(userAgent: string | null): boolean {
  if (userAgent === null || userAgent.trim() === "") return true;
  return botPatroon.test(userAgent);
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

/** Of de browser Fetch Metadata (Sec-Fetch-*) meestuurt. */
function heeftFetchMetadata(koppen: Pick<Headers, "get">): boolean {
  return (
    koppen.get("sec-fetch-site") !== null ||
    koppen.get("sec-fetch-mode") !== null ||
    koppen.get("sec-fetch-dest") !== null
  );
}

/** Of een adres (Referer of Origin) bij een van de eigen origins hoort. */
export function isEigenAdres(
  adres: string | null,
  eigenOrigins: readonly string[],
): boolean {
  if (adres === null || adres === "" || adres === "null") return false;
  try {
    return eigenOrigins.includes(new URL(adres).origin);
  } catch {
    return false;
  }
}

/**
 * Of een verzoek naar de WhatsApp-teller een echte klik op de site is: een
 * GET (HEAD nooit) die de browser als navigatie van een document op de
 * eigen site doet.
 *
 * - Met Fetch Metadata (alle gangbare browsers): Sec-Fetch-Mode `navigate`,
 *   Sec-Fetch-Dest `document` en Sec-Fetch-Site `same-origin`. Zo tellen
 *   een `<img>`, een `fetch` (no-cors), een iframe, een link op een andere
 *   site of in een mail en een getypt adres of bladwijzer (`none`) niet:
 *   de KPI gaat over klikken óp de site.
 * - Zonder Fetch Metadata (oude browsers): alleen met een Referer van de
 *   eigen site. De site stuurt de standaard Referrer-Policy
 *   (strict-origin-when-cross-origin), dus een klik op de eigen site heeft
 *   die altijd; zonder Referer is niet te zien waar de klik vandaan kwam,
 *   en dan liever een klik te weinig dan een te veel.
 */
export function isKlikNavigatie(
  verzoek: { methode: string; koppen: Pick<Headers, "get"> },
  eigenOrigins: readonly string[],
): boolean {
  if (verzoek.methode !== "GET") return false;
  const { koppen } = verzoek;
  if (heeftFetchMetadata(koppen)) {
    return (
      koppen.get("sec-fetch-mode") === "navigate" &&
      koppen.get("sec-fetch-dest") === "document" &&
      koppen.get("sec-fetch-site") === "same-origin"
    );
  }
  return isEigenAdres(koppen.get("referer"), eigenOrigins);
}

/**
 * Of een melding van een telefoonklik (sendBeacon, een POST) van de eigen
 * site komt: Sec-Fetch-Site `same-origin` als de browser die stuurt, anders
 * een Origin of Referer van de eigen site.
 */
export function isEigenMelding(
  verzoek: { methode: string; koppen: Pick<Headers, "get"> },
  eigenOrigins: readonly string[],
): boolean {
  if (verzoek.methode !== "POST") return false;
  const { koppen } = verzoek;
  const herkomst = koppen.get("sec-fetch-site");
  if (herkomst !== null) return herkomst === "same-origin";
  return (
    isEigenAdres(koppen.get("origin"), eigenOrigins) ||
    isEigenAdres(koppen.get("referer"), eigenOrigins)
  );
}
