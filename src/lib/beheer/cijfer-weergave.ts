/**
 * Hoe cijfers worden getoond: namen van diensten, getallen, percentages en
 * duur. Pure functies, voor de pagina en de export. Alle getallen gaan door
 * één Nederlandse notatie (Intl.NumberFormat met nl-NL): punt voor
 * duizendtallen, komma voor decimalen ("1.234", "42%", "3,5").
 */
import { getCategorie, getDienst } from "@/content/diensten";

/**
 * De naam van een categorie (`dienst` null) of van een dienst daarbinnen.
 * Een onbekende slug (bijv. een dienst die later uit de lijst is gehaald)
 * blijft zichtbaar als slug.
 */
export function dienstNaam(categorie: string, dienst: string | null): string {
  if (dienst === null) return getCategorie(categorie)?.naam ?? categorie;
  return getDienst(categorie, dienst)?.naam ?? dienst;
}

/** De taal van alle getallen op de pagina en in de export. */
export const getalTaal = "nl-NL";

const getalFormaat = new Intl.NumberFormat(getalTaal, {
  maximumFractionDigits: 1,
});
const procentFormaat = new Intl.NumberFormat(getalTaal, {
  style: "percent",
  maximumFractionDigits: 0,
});
/** Voor de CSV: zonder punt voor duizendtallen, zodat Excel een getal leest. */
const csvGetalFormaat = new Intl.NumberFormat(getalTaal, {
  maximumFractionDigits: 0,
  useGrouping: false,
});

const uurMs = 60 * 60 * 1000;

/** "1.234" (hooguit één decimaal: "3,5"). */
export function getalTekst(waarde: number): string {
  return getalFormaat.format(waarde);
}

/** "42%" (afgerond), of "–" zonder waarde. */
export function procentTekst(aandeel: number | null): string {
  return aandeel === null ? "–" : procentFormaat.format(aandeel);
}

/** "3 uur 25 min", "45 min" of "30 uur" (werktijd, in uren), of "–". */
export function duurTekst(ms: number | null): string {
  if (ms === null) return "–";
  const minuten = Math.round(ms / 60_000);
  if (minuten < 60) return `${getalTekst(minuten)} min`;
  const uren = getalTekst(Math.floor(minuten / 60));
  const rest = minuten % 60;
  return rest === 0 ? `${uren} uur` : `${uren} uur ${getalTekst(rest)} min`;
}

/**
 * Hele werkuren voor de CSV ("4"), afgerond. Op het uur, niet fijner: samen
 * met de maand zou een tijd op de minuut een aanvraag makkelijker
 * herkenbaar maken, en voor de belofte (24 uur) is het uur genoeg.
 */
export function urenTekst(ms: number): string {
  return csvGetalFormaat.format(Math.round(ms / uurMs));
}
