/**
 * De CSV-export van de cijfers (/beheer/cijfers/export), als pure functies.
 *
 * - Per aanvraag één regel, met alleen de maand, de dienst, grote klus, de
 *   status, de reactie en de reactietijd in hele werkuren. Geen nummer,
 *   geen datum en tijd, geen naam, e-mailadres, telefoon, plaats of
 *   toelichting (dataminimalisatie). De regels staan gesorteerd op maand,
 *   categorie en dienst (en daarna de overige kolommen), niet op volgorde
 *   van binnenkomst. Dat is pseudonimisering, geen anonimisering: wie de
 *   aanvragen kent, kan een regel in een rustige maand soms nog aan een
 *   klant koppelen (een zeldzame dienst, één aanvraag in een maand). Het
 *   bestand is dus vertrouwelijk, net als het dashboard. Spam telt niet mee.
 * - Puntkomma als scheidingsteken en een komma in getallen: zo opent Excel
 *   met Nederlandse instellingen het bestand met een dubbelklik meteen in
 *   kolommen (daar is de komma het decimaalteken en de puntkomma het
 *   lijstscheidingsteken).
 * - UTF-8 met BOM, zodat Excel de tekens (é, ë, &) goed leest.
 * - Tegen formule-injectie: een cel die met =, +, -, @, tab of CR begint,
 *   ook na witruimte (spaties, NBSP en andere unicode-spaties, die Excel en
 *   LibreOffice overslaan), krijgt een apostrof ervoor, zodat Excel hem als
 *   tekst toont en nooit als formule uitvoert. Daarna pas het gewone
 *   aanhalen.
 */
import { dienstNaam, urenTekst } from "@/lib/beheer/cijfer-weergave";
import {
  dienstVolgorde,
  type AanvraagCijfer,
  type ReactieSoort,
} from "@/lib/beheer/cijfers";
import { aanvraagStatussen, statusNamen } from "@/lib/beheer/filters";

export const scheidingsteken = ";";
export const bom = "﻿";

/**
 * Tekens waarmee een cel als formule kan worden gelezen: tab of CR vooraan,
 * of =, +, -, @ (ook de brede varianten) na eventuele witruimte. `\s` dekt
 * spaties, tabs, regeleinden, NBSP en de unicode-spaties; de tekens zonder
 * breedte (U+200B tot U+200D, U+2060, U+FEFF) staan er apart bij.
 */
const formuleBegin =
  /^(?:[\t\r]|[\s\u200b-\u200d\u2060\ufeff]*[=+\-@＝＋－＠])/;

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

export const exportKoppen = [
  "Maand",
  "Categorie",
  "Dienst",
  "Grote klus",
  "Status",
  "Reactie",
  "Reactietijd (werkuren)",
] as const;

const reactieVolgorde: readonly ReactieSoort[] = [
  "op-tijd",
  "te-laat",
  "te-laat-zonder",
  "binnen-termijn",
];

/** De afgeronde reactietijd in uren (of -1 zonder reactie), om te sorteren. */
function sorteerUren(regel: AanvraagCijfer): number {
  return regel.reactie.werktijdMs === null
    ? -1
    : Math.round(regel.reactie.werktijdMs / (60 * 60 * 1000));
}

/**
 * De regels op maand, categorie en dienst (zoals op de site), en daarna op
 * alle andere kolommen. Zo hangt de volgorde alleen af van wat er in de
 * regels staat, nooit van wanneer een aanvraag binnenkwam.
 */
export function sorteerExportRegels(
  regels: readonly AanvraagCijfer[],
): AanvraagCijfer[] {
  return [...regels].sort(
    (a, b) =>
      a.maand.localeCompare(b.maand) ||
      dienstVolgorde(a.categorie, a.dienst) -
        dienstVolgorde(b.categorie, b.dienst) ||
      `${a.categorie}/${a.dienst ?? ""}`.localeCompare(
        `${b.categorie}/${b.dienst ?? ""}`,
      ) ||
      Number(b.groteKlus) - Number(a.groteKlus) ||
      aanvraagStatussen.indexOf(a.status) -
        aanvraagStatussen.indexOf(b.status) ||
      reactieVolgorde.indexOf(a.reactie.soort) -
        reactieVolgorde.indexOf(b.reactie.soort) ||
      sorteerUren(a) - sorteerUren(b),
  );
}

/** De export: een kopregel en per aanvraag (geen spam) één regel. */
export function exportCsv(regels: readonly AanvraagCijfer[]): string {
  return maakCsv([
    exportKoppen,
    ...sorteerExportRegels(regels).map((regel) => [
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
