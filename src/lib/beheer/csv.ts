/**
 * De CSV-export van de cijfers (/beheer/cijfers/export), als pure functies.
 *
 * - Per aanvraag één regel, met alleen de maand, de dienst, grote klus, de
 *   status en de reactietijd. Geen nummer, geen datum en tijd, geen naam,
 *   e-mailadres, telefoon, plaats of toelichting (dataminimalisatie): een
 *   regel is zo niet terug te leiden naar een klant. Spam telt niet mee.
 * - Puntkomma als scheidingsteken en een komma in getallen: zo opent Excel
 *   met Nederlandse instellingen het bestand met een dubbelklik meteen in
 *   kolommen (daar is de komma het decimaalteken en de puntkomma het
 *   lijstscheidingsteken).
 * - UTF-8 met BOM, zodat Excel de tekens (é, ë, &) goed leest.
 * - Tegen formule-injectie: een cel die met =, +, -, @, tab of CR begint,
 *   krijgt een apostrof ervoor, zodat Excel hem als tekst toont en nooit als
 *   formule uitvoert. Daarna pas het gewone aanhalen.
 */
import { dienstNaam } from "@/lib/beheer/cijfer-weergave";
import type { AanvraagCijfer, ReactieSoort } from "@/lib/beheer/cijfers";
import { statusNamen } from "@/lib/beheer/filters";

export const scheidingsteken = ";";
export const bom = "﻿";

/** Tekens waarmee een cel als formule kan worden gelezen. */
const formuleBegin = /^[=+\-@\t\r]/;

/** Eén cel, veilig voor Excel en volgens RFC 4180 aangehaald. */
export function csvCel(waarde: string | number | null): string {
  let tekst = waarde === null ? "" : String(waarde);
  if (formuleBegin.test(tekst)) tekst = `'${tekst}`;
  return /[";\r\n]/.test(tekst) ? `"${tekst.replace(/"/g, '""')}"` : tekst;
}

/** Regels (elk een lijst cellen) als CSV-tekst, met BOM en CRLF. */
export function maakCsv(
  regels: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string {
  return (
    bom +
    regels
      .map((regel) => regel.map(csvCel).join(scheidingsteken))
      .join("\r\n") +
    "\r\n"
  );
}

const reactieTeksten: Record<ReactieSoort, string> = {
  "op-tijd": "binnen 24 uur",
  "te-laat": "later dan 24 uur",
  "te-laat-zonder": "geen reactie, termijn verstreken",
  "binnen-termijn": "nog binnen de termijn",
};

/** Uren met één decimaal en een komma ("3,5"). */
export function urenTekst(ms: number): string {
  return (Math.round(ms / 360_000) / 10).toFixed(1).replace(".", ",");
}

export const exportKoppen = [
  "Maand",
  "Categorie",
  "Dienst",
  "Grote klus",
  "Status",
  "Reactie",
  "Reactietijd (werkuren)",
] as const;

/** De export: een kopregel en per aanvraag (geen spam) één regel. */
export function exportCsv(regels: readonly AanvraagCijfer[]): string {
  return maakCsv([
    exportKoppen,
    ...regels.map((regel) => [
      regel.maand,
      dienstNaam(regel.categorie, null),
      regel.dienst === null ? "" : dienstNaam(regel.categorie, regel.dienst),
      regel.groteKlus ? "ja" : "nee",
      statusNamen[regel.status],
      reactieTeksten[regel.reactie.soort],
      regel.reactie.werktijdMs === null
        ? ""
        : urenTekst(regel.reactie.werktijdMs),
    ]),
  ]);
}

/** De bestandsnaam van de export voor deze periode. */
export function exportBestandsnaam(van: string, tot: string): string {
  return `aanvragen-${van}-tot-${tot}.csv`;
}
