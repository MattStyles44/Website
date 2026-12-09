/**
 * Contact opnemen met de klant vanuit een aanvraag: mailen, bellen en
 * WhatsApp. Het telefoonnummer staat in de aanvraag zoals de klant het
 * intypte (het formulier staat spaties, streepjes, haakjes en een + toe);
 * hier wordt het een internationaal nummer zonder +, zoals wa.me het wil.
 */
import { klantEmailSchema } from "@/lib/offerte/aanvraag";

/**
 * Het nummer in internationale vorm, alleen cijfers (`31612345678`), of
 * `undefined` als het geen bruikbaar nummer is. Nederlandse nummers zonder
 * landcode (`06 12 34 56 78`, `050-1234567`) krijgen 31 ervoor; `0031…`
 * en `+31 (0)6…` worden ook herkend.
 */
export function internationaalNummer(invoer: string): string | undefined {
  const tekst = invoer.trim().replace(/\(0\)/g, "");
  if (!/^\+?[\d\s().-]+$/.test(tekst)) return undefined;
  const cijfers = tekst.replace(/\D/g, "");

  let nummer: string;
  if (tekst.startsWith("+")) nummer = cijfers;
  else if (cijfers.startsWith("00")) nummer = cijfers.slice(2);
  else if (cijfers.startsWith("0") && cijfers.length === 10) {
    nummer = `31${cijfers.slice(1)}`;
  } else if (cijfers.startsWith("31") && cijfers.length === 11) {
    nummer = cijfers;
  } else return undefined;

  // Een Nederlands nummer met de 0 er nog in (+31 06…): die 0 hoort er niet.
  if (/^310\d{9}$/.test(nummer)) nummer = `31${nummer.slice(3)}`;
  // Nederland: 31 plus precies negen cijfers, zonder 0 vooraan.
  if (nummer.startsWith("31") && !/^31[1-9]\d{8}$/.test(nummer)) {
    return undefined;
  }
  // Elders: een landcode zonder 0, en samen hooguit 15 cijfers (E.164).
  return /^[1-9]\d{7,14}$/.test(nummer) ? nummer : undefined;
}

/** De WhatsApp-link (wa.me) bij een nummer van `internationaalNummer`. */
export function whatsappLink(nummer: string): string {
  return `https://wa.me/${nummer}`;
}

/** De bel-link bij een nummer van `internationaalNummer`. */
export function belLink(nummer: string): string {
  return `tel:+${nummer}`;
}

/**
 * De mailto-link met een onderwerp, of `undefined` als het adres niet door
 * dezelfde controle komt als in het offerteformulier (klantEmailSchema):
 * dan geen knop. Zo komen er nooit tekens als ?, %, # of een regeleinde in
 * de link, die meer zouden doen dan een mail aan de klant beginnen.
 */
export function mailLink(email: string, onderwerp: string): string | undefined {
  if (!klantEmailSchema.safeParse(email).success) return undefined;
  return `mailto:${email}?subject=${encodeURIComponent(onderwerp)}`;
}

/**
 * Hoe een beheerder de klant sprak (markeer_klant_gecontacteerd in
 * supabase/migrations/…_klant_gecontacteerd.sql; houd die lijst gelijk,
 * tests/beheer-klant-contact.test.ts controleert dat). Het eerste contact
 * na ontvangst bepaalt de reactietijd op /beheer/cijfers.
 */
export const contactKanalen = [
  "telefoon",
  "e-mail",
  "whatsapp",
  "op-locatie",
] as const;
export type ContactKanaal = (typeof contactKanalen)[number];

export const contactKanaalNamen: Record<ContactKanaal, string> = {
  telefoon: "Telefoon",
  "e-mail": "E-mail",
  whatsapp: "WhatsApp",
  "op-locatie": "Op locatie of in de werkplaats",
};

export function isContactKanaal(waarde: unknown): waarde is ContactKanaal {
  return (
    typeof waarde === "string" &&
    (contactKanalen as readonly string[]).includes(waarde)
  );
}

/** De naam van een kanaal uit het logboek; een onbekende waarde blijft staan. */
export function kanaalNaam(kanaal: unknown): string {
  if (isContactKanaal(kanaal)) return contactKanaalNamen[kanaal];
  return typeof kanaal === "string" ? kanaal : "onbekend kanaal";
}
