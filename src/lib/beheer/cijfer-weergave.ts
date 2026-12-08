/**
 * Hoe cijfers worden getoond: namen van diensten, percentages en duur. Pure
 * functies, voor de pagina en de export.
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

/** "42%" (afgerond), of "–" zonder waarde. */
export function procentTekst(aandeel: number | null): string {
  return aandeel === null ? "–" : `${Math.round(aandeel * 100)}%`;
}

/** "3 uur 25 min", "45 min" of "30 uur" (werktijd, in uren), of "–". */
export function duurTekst(ms: number | null): string {
  if (ms === null) return "–";
  const minuten = Math.round(ms / 60_000);
  if (minuten < 60) return `${minuten} min`;
  const uren = Math.floor(minuten / 60);
  const rest = minuten % 60;
  return rest === 0 ? `${uren} uur` : `${uren} uur ${rest} min`;
}
