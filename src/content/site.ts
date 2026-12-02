/**
 * Vaste bedrijfsgegevens van SignUp Reclame.
 * Bron: docs/brief.md en docs/processen.md. Wijzig hier, niet in losse pagina's.
 */
export const site = {
  naam: "SignUp Reclame",
  slogan: "Signing en visuele communicatie in Groningen",
  /** De pay-off onder de logo-bol op de homepage. De slogan hierboven blijft voor zoekmachines. */
  payoff: "SignUp voor meer zichtbaarheid",
  regio: "Groningen en Noord-Nederland (Groningen, Friesland, Drenthe)",
  ervaring: "25 jaar",
  reactiebelofte: "Reactie binnen 24 uur op werkdagen",
  telefoon: {
    weergave: "06 51 55 64 33",
    link: "tel:+31651556433",
  },
  whatsapp: "https://wa.me/31651556433",
  email: "info@sign-up.nl",
  materialen: ["Oracal 751C", "3M 2080", "Avery Dennison SW900"],
} as const;

/** Provincies waar SignUp werkt (docs/brief.md), voor zoekmachines. */
export const werkgebied = ["Groningen", "Friesland", "Drenthe"] as const;

export interface Adres {
  straat: string;
  postcode: string;
  plaats: string;
  /** Plaats op de kaart (graden), voor zoekmachines en kaarten. */
  coordinaten?: { breedte: number; lengte: number };
}

/**
 * Vestigingsadres (werkplaats), openbaar in de gestructureerde gegevens.
 * Aangeleverd door SignUp op 18 november 2026; houd het gelijk aan het
 * Google Bedrijfsprofiel. Zonder adres beschrijven we SignUp als organisatie
 * met een werkgebied in plaats van als lokaal bedrijf.
 */
export const vestiging: Adres | undefined = {
  straat: "Koldingweg 9",
  postcode: "9723 HL",
  plaats: "Groningen",
  // Aangeleverd door SignUp op 2 december 2026.
  coordinaten: { breedte: 53.221732, lengte: 6.6068977 },
};

export type Weekdag =
  | "maandag"
  | "dinsdag"
  | "woensdag"
  | "donderdag"
  | "vrijdag"
  | "zaterdag"
  | "zondag";

/**
 * Openingstijden van de werkplaats (aangeleverd door SignUp op 2 december
 * 2026, gelijk aan het Google Bedrijfsprofiel). Dagen die er niet in staan,
 * zijn gesloten.
 */
export const openingstijden: readonly {
  dagen: readonly Weekdag[];
  open: string;
  dicht: string;
}[] = [
  {
    dagen: ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag"],
    open: "09:00",
    dicht: "16:00",
  },
];

const weekdagen: readonly Weekdag[] = [
  "maandag",
  "dinsdag",
  "woensdag",
  "donderdag",
  "vrijdag",
  "zaterdag",
  "zondag",
];

/** Een rij opeenvolgende dagen als "maandag t/m vrijdag", twee als "zaterdag en zondag". */
function dagenTekst(dagen: readonly Weekdag[]): string {
  const eerste = dagen[0];
  const laatste = dagen[dagen.length - 1];
  if (eerste === undefined || laatste === undefined) return "";
  if (dagen.length === 1) return eerste;
  if (dagen.length === 2) return `${eerste} en ${laatste}`;
  return `${eerste} t/m ${laatste}`;
}

/**
 * De openingstijden als leesbare regels, bijv. "maandag t/m vrijdag:
 * 09:00–16:00" en "zaterdag en zondag: gesloten".
 */
export function openingstijdenRegels(): string[] {
  const open = new Set(openingstijden.flatMap((blok) => blok.dagen));
  const gesloten = weekdagen.filter((dag) => !open.has(dag));
  return [
    ...openingstijden.map(
      (blok) => `${dagenTekst(blok.dagen)}: ${blok.open}–${blok.dicht}`,
    ),
    ...(gesloten.length > 0 ? [`${dagenTekst(gesloten)}: gesloten`] : []),
  ].map((regel) => regel.charAt(0).toUpperCase() + regel.slice(1));
}

/** De drie redenen om voor SignUp te kiezen (docs/brief.md). */
export const onderscheidend = [
  {
    titel: "Alleen A-merk materialen",
    tekst:
      "Uitsluitend hoogwaardige gietfolies van onder meer 3M, Avery Dennison en Oracal. Geen goedkope folies die na een jaar krimpen of loslaten.",
  },
  {
    titel: "25 jaar vakmanschap",
    tekst: "Strakke montage, naadloze afwerking en eerlijk technisch advies.",
  },
  {
    titel: "Korte lijnen",
    tekst:
      "Je hebt direct contact met de specialist die het werk ook uitvoert.",
  },
] as const;
