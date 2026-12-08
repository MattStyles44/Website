/**
 * De filters van de lijst met aanvragen (/beheer/aanvragen). Ze staan in de
 * URL (een GET-formulier, dus ook zonder JavaScript te gebruiken en te
 * delen of te bewaren), en worden hier met zod gelezen. Een onbekende of
 * kapotte waarde valt terug op de standaard, zodat een oude of aangepaste
 * link nooit een foutpagina geeft.
 *
 * Zoeken gaat per woord met een ilike-filter op de kolom `zoektekst`
 * (supabase/migrations/…_aanvragen_zoeken.sql). Elk woord is een losse
 * waarde in de query, nooit deel van een filtertekst: er wordt geen
 * or-filter samengesteld uit wat iemand intypt. Alleen de jokertekens van
 * LIKE worden ontsnapt (`escapeLike`), zodat `%` en `_` gewoon tekens zijn.
 * Het sterretje is in PostgREST een alias van `%` en valt daarom weg.
 */
import { z } from "zod";

import { categorieen, getCategorie, getDienst } from "@/content/diensten";
import { isKalenderdatum } from "@/lib/offerte/aanvraag";

export const aanvraagStatussen = [
  "nieuw",
  "in_behandeling",
  "offerte_verstuurd",
  "gewonnen",
  "verloren",
] as const;

export type AanvraagStatus = (typeof aanvraagStatussen)[number];

export const statusNamen: Record<AanvraagStatus, string> = {
  nieuw: "Nieuw",
  in_behandeling: "In behandeling",
  offerte_verstuurd: "Offerte verstuurd",
  gewonnen: "Gewonnen",
  verloren: "Verloren",
};

/** Verdacht als spam: standaard verborgen, of alleen die, of alles. */
export const spamKeuzes = ["zonder", "alleen", "alle"] as const;
export type SpamKeuze = (typeof spamKeuzes)[number];

export const spamNamen: Record<SpamKeuze, string> = {
  zonder: "Zonder verdachte aanvragen",
  alleen: "Alleen verdacht als spam",
  alle: "Alles, ook verdacht als spam",
};

/** Zoveel aanvragen per pagina. */
export const perPagina = 25;

/** Hooguit zoveel tekens en woorden in het zoekveld. */
export const maxZoekLengte = 100;
const maxZoekWoorden = 5;

export interface Filters {
  q: string;
  status?: AanvraagStatus;
  categorie?: string;
  dienst?: string;
  groot: boolean;
  mail: boolean;
  spam: SpamKeuze;
  /** JJJJ-MM-DD, een dag in Nederlandse tijd. */
  van?: string;
  tot?: string;
  pagina: number;
}

export const standaardFilters: Filters = {
  q: "",
  groot: false,
  mail: false,
  spam: "zonder",
  pagina: 1,
};

/** Een lege waarde uit het formulier telt als niet ingevuld. */
function optioneel<T extends z.ZodType>(schema: T) {
  return z
    .preprocess((waarde) => (waarde === "" ? undefined : waarde), schema)
    .optional()
    .catch(undefined);
}

const datumSchema = z.string().refine(isKalenderdatum);

/**
 * Een keuze uit de lijst diensten: een categorie (`gevelreclame`) of een
 * dienst daarbinnen (`gevelreclame/lichtbakken`).
 */
const dienstKeuzeSchema = z
  .string()
  .max(100)
  .transform((keuze, ctx) => {
    const [categorie, dienst, ...rest] = keuze.split("/");
    if (
      categorie === undefined ||
      rest.length > 0 ||
      getCategorie(categorie) === undefined ||
      (dienst !== undefined && getDienst(categorie, dienst) === undefined)
    ) {
      ctx.addIssue({ code: "custom", message: "Onbekende dienst." });
      return z.NEVER;
    }
    return { categorie, dienst };
  });

const filterSchema = z.object({
  q: z
    .string()
    .catch("")
    .default("")
    .transform((tekst) => tekst.trim().slice(0, maxZoekLengte)),
  status: optioneel(z.enum(aanvraagStatussen)),
  dienst: optioneel(dienstKeuzeSchema),
  groot: optioneel(z.literal("ja")),
  mail: optioneel(z.literal("mislukt")),
  spam: z.enum(spamKeuzes).catch("zonder").default("zonder"),
  van: optioneel(datumSchema),
  tot: optioneel(datumSchema),
  pagina: z.coerce.number().int().min(1).max(100_000).catch(1).default(1),
});

/** De eerste waarde van een zoekparameter (`?a=1&a=2` geeft "1"). */
function eerste(waarde: string | string[] | undefined): string | undefined {
  return Array.isArray(waarde) ? waarde[0] : waarde;
}

/** De filters uit de zoekparameters van de pagina. Gooit nooit. */
export function leesFilters(
  zoekParams: Record<string, string | string[] | undefined>,
): Filters {
  const invoer: Record<string, string | undefined> = {};
  for (const naam of Object.keys(filterSchema.shape)) {
    invoer[naam] = eerste(zoekParams[naam]);
  }
  const uitkomst = filterSchema.safeParse(invoer);
  if (!uitkomst.success) return { ...standaardFilters };
  const { q, status, dienst, groot, mail, spam, pagina } = uitkomst.data;
  // Een omgedraaide periode (vanaf na tot en met) omwisselen: wat er bedoeld
  // is, is duidelijk, en zo hoeft er geen foutmelding bij een filter. Het
  // formulier toont daarna de omgewisselde datums.
  const [van, tot] =
    uitkomst.data.van !== undefined &&
    uitkomst.data.tot !== undefined &&
    uitkomst.data.van > uitkomst.data.tot
      ? [uitkomst.data.tot, uitkomst.data.van]
      : [uitkomst.data.van, uitkomst.data.tot];
  return {
    q,
    ...(status === undefined ? {} : { status }),
    ...(dienst === undefined ? {} : { categorie: dienst.categorie }),
    ...(dienst?.dienst === undefined ? {} : { dienst: dienst.dienst }),
    groot: groot === "ja",
    mail: mail === "mislukt",
    spam,
    ...(van === undefined ? {} : { van }),
    ...(tot === undefined ? {} : { tot }),
    pagina,
  };
}

/** Of er een filter of zoekterm actief is (de pagina telt niet). */
export function heeftFilters(filters: Filters): boolean {
  return filters.q !== "" || heeftExtraFilters(filters);
}

/** Of er een filter naast de zoekterm actief is. */
export function heeftExtraFilters(filters: Filters): boolean {
  return (
    filters.status !== undefined ||
    filters.categorie !== undefined ||
    filters.groot ||
    filters.mail ||
    filters.spam !== "zonder" ||
    filters.van !== undefined ||
    filters.tot !== undefined
  );
}

/** De waarde van de keuzelijst Dienst bij deze filters ("" voor alles). */
export function dienstKeuze(filters: Filters): string {
  if (filters.categorie === undefined) return "";
  return filters.dienst === undefined
    ? filters.categorie
    : `${filters.categorie}/${filters.dienst}`;
}

/**
 * Korte tekst voor "alle diensten in deze categorie", zodat hij ook op een
 * telefoon in de keuzelijst past: het eerste deel van de naam
 * ("Voertuigreclame & carwrapping" wordt "Alle voertuigreclame").
 */
export function alleInCategorie(naam: string): string {
  const eerste = naam.split(/\s*[&,]\s*/)[0]?.trim() || naam;
  return `Alle ${eerste.toLowerCase()}`;
}

/** De keuzes van de keuzelijst Dienst, per categorie. */
export function dienstGroepen(): {
  label: string;
  opties: { waarde: string; label: string }[];
}[] {
  return categorieen.map((categorie) => ({
    label: categorie.naam,
    opties: [
      { waarde: categorie.slug, label: alleInCategorie(categorie.naam) },
      ...categorie.diensten.map((dienst) => ({
        waarde: `${categorie.slug}/${dienst.slug}`,
        label: dienst.naam,
      })),
    ],
  }));
}

/** De zoekparameters voor deze filters, zonder standaardwaarden. */
export function filterZoekParams(filters: Filters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q !== "") params.set("q", filters.q);
  if (filters.status !== undefined) params.set("status", filters.status);
  const dienst = dienstKeuze(filters);
  if (dienst !== "") params.set("dienst", dienst);
  if (filters.groot) params.set("groot", "ja");
  if (filters.mail) params.set("mail", "mislukt");
  if (filters.spam !== "zonder") params.set("spam", filters.spam);
  if (filters.van !== undefined) params.set("van", filters.van);
  if (filters.tot !== undefined) params.set("tot", filters.tot);
  if (filters.pagina > 1) params.set("pagina", String(filters.pagina));
  return params;
}

/** Het adres van de lijst met deze filters. */
export function lijstAdres(basis: string, filters: Partial<Filters>): string {
  const query = filterZoekParams({ ...standaardFilters, ...filters });
  const tekst = query.toString();
  return tekst === "" ? basis : `${basis}?${tekst}`;
}

/**
 * Ontsnapt de jokertekens van LIKE/ILIKE (`\`, `%` en `_`), zodat een
 * zoekwoord alleen zichzelf vindt.
 */
export function escapeLike(tekst: string): string {
  return tekst.replace(/[\\%_]/g, (teken) => `\\${teken}`);
}

/**
 * De zoekwoorden: in kleine letters, gesplitst op witruimte, hooguit vijf.
 * Het sterretje (in PostgREST een jokerteken) telt als witruimte.
 */
export function zoekWoorden(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/\*/g, " ")
    .split(/\s+/)
    .filter((woord) => woord !== "")
    .slice(0, maxZoekWoorden);
}

/** Het verschil tussen Nederlandse tijd en UTC op dat moment, in minuten. */
function amsterdamVerschilMinuten(moment: Date): number {
  const delen = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Amsterdam",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(moment);
  const deel = (soort: Intl.DateTimeFormatPartTypes) =>
    Number(delen.find((onderdeel) => onderdeel.type === soort)?.value);
  const alsUtc = Date.UTC(
    deel("year"),
    deel("month") - 1,
    deel("day"),
    deel("hour"),
    deel("minute"),
  );
  const zonderSeconden = Math.floor(moment.getTime() / 60_000) * 60_000;
  return Math.round((alsUtc - zonderSeconden) / 60_000);
}

/**
 * Het begin (middernacht) van een dag (JJJJ-MM-DD) in Nederlandse tijd, als
 * moment. De zomertijd wisselt nooit rond middernacht, dus twee stappen
 * zijn genoeg.
 */
export function dagBeginAmsterdam(datum: string): Date {
  const [jaar, maand, dag] = datum.split("-").map(Number);
  const middernachtUtc = Date.UTC(jaar ?? 0, (maand ?? 1) - 1, dag ?? 1);
  let gok =
    middernachtUtc -
    amsterdamVerschilMinuten(new Date(middernachtUtc)) * 60_000;
  gok = middernachtUtc - amsterdamVerschilMinuten(new Date(gok)) * 60_000;
  return new Date(gok);
}

/** De dag na `datum` (JJJJ-MM-DD). */
export function volgendeDag(datum: string): string {
  const [jaar, maand, dag] = datum.split("-").map(Number);
  return new Date(Date.UTC(jaar ?? 0, (maand ?? 1) - 1, (dag ?? 1) + 1))
    .toISOString()
    .slice(0, 10);
}

/** Eén filter op de query, los van supabase-js (zo is hij te testen). */
export type FilterStap =
  | { soort: "eq"; kolom: string; waarde: string | boolean }
  | { soort: "ilike"; kolom: "zoektekst"; waarde: string }
  | { soort: "gte" | "lt"; kolom: "ontvangen"; waarde: string };

/** De filters als losse stappen voor de query. */
export function filterStappen(filters: Filters): FilterStap[] {
  const stappen: FilterStap[] = [];
  if (filters.status !== undefined) {
    stappen.push({ soort: "eq", kolom: "status", waarde: filters.status });
  }
  if (filters.categorie !== undefined) {
    stappen.push({
      soort: "eq",
      kolom: "categorie",
      waarde: filters.categorie,
    });
  }
  if (filters.dienst !== undefined) {
    stappen.push({ soort: "eq", kolom: "dienst", waarde: filters.dienst });
  }
  if (filters.groot) {
    stappen.push({ soort: "eq", kolom: "grote_klus", waarde: true });
  }
  if (filters.mail) {
    stappen.push({ soort: "eq", kolom: "mail_mislukt", waarde: true });
  }
  if (filters.spam !== "alle") {
    stappen.push({
      soort: "eq",
      kolom: "verdacht",
      waarde: filters.spam === "alleen",
    });
  }
  if (filters.van !== undefined) {
    stappen.push({
      soort: "gte",
      kolom: "ontvangen",
      waarde: dagBeginAmsterdam(filters.van).toISOString(),
    });
  }
  if (filters.tot !== undefined) {
    // Tot en met die dag: alles vóór het begin van de dag erna.
    stappen.push({
      soort: "lt",
      kolom: "ontvangen",
      waarde: dagBeginAmsterdam(volgendeDag(filters.tot)).toISOString(),
    });
  }
  for (const woord of zoekWoorden(filters.q)) {
    stappen.push({
      soort: "ilike",
      kolom: "zoektekst",
      waarde: `%${escapeLike(woord)}%`,
    });
  }
  return stappen;
}
