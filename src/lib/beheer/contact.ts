/**
 * Contact opnemen met de klant vanuit een aanvraag: mailen, bellen en
 * WhatsApp. Het telefoonnummer staat in de aanvraag zoals de klant het
 * intypte (het formulier staat spaties, streepjes, haakjes en een + toe);
 * hier wordt het een internationaal nummer zonder +, zoals wa.me het wil.
 */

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

/** Een eenvoudig e-mailadres: geen spaties, haakjes, komma's of vraagtekens. */
const adresVorm =
  /^[^\s@<>()[\]",;:?&]+@[^\s@<>()[\]",;:?&]+\.[^\s@<>()[\]",;:?&]+$/;

/**
 * De mailto-link met een onderwerp, of `undefined` als het adres er niet
 * uitziet als één gewoon e-mailadres (dan zou de link meer kunnen doen dan
 * een mail aan de klant beginnen).
 */
export function mailLink(email: string, onderwerp: string): string | undefined {
  if (!adresVorm.test(email)) return undefined;
  return `mailto:${email}?subject=${encodeURIComponent(onderwerp)}`;
}
