/**
 * Cijfers over aanvragen (/beheer/cijfers), als pure functies over de rijen
 * uit de database: maanden in Nederlandse tijd, het doel per maand, diensten,
 * statussen en conversie, en de reactietijd in werkdagen. Zonder Supabase,
 * zodat alles los te testen is en de pagina, de CSV-export en het vastleggen
 * van maandcijfers dezelfde rekenregels gebruiken.
 *
 * Waarom in TypeScript en niet in SQL: binnen de bewaartermijn van 12
 * maanden gaat het om hooguit enkele honderden aanvragen, en de regels
 * (werkdagen, zomertijd, de eerste reactie) zijn hier eenvoudiger te lezen
 * en te testen dan in een databasefunctie.
 *
 * Verdachte aanvragen (spam) tellen nergens mee; ze staan alleen apart.
 */
import { z } from "zod";

import { categorieen } from "@/content/diensten";
import type { KlikPlek, KlikSoort } from "@/lib/klikken";
import {
  aanvraagStatussen,
  dagBeginAmsterdam,
  volgendeDag,
  type AanvraagStatus,
} from "@/lib/beheer/filters";

/**
 * Het doel: 15 tot 25 gekwalificeerde offerteaanvragen per maand.
 * Bron: docs/brief.md, KPI's ("Aanvragen: 15 tot 25 gekwalificeerde
 * offerteaanvragen per maand").
 */
export const doelPerMaand = { min: 15, max: 25 } as const;

/**
 * De belofte aan de klant: reactie binnen 24 uur op werkdagen.
 * Bron: docs/processen.md (offerteproces) en docs/brief.md.
 */
export const reactieTermijnMs = 24 * 60 * 60 * 1000;

/**
 * Logregels die gelden als reactie op een aanvraag: alleen het vastgelegde
 * contact met de klant (de knop "Klant gecontacteerd", functie
 * markeer_klant_gecontacteerd in supabase/migrations). Besluit van de
 * eigenaar: een statuswijziging of notitie zegt niet dat de klant iets
 * heeft gehoord, en telt dus niet. Aanvragen van vóór deze knop worden niet
 * achteraf afgeleid (er zijn nog geen echte aanvragen); zonder vastgelegd
 * contact is er geen reactie.
 */
export const reactieActies = ["klant_gecontacteerd"] as const;

const tijdZone = "Europe/Amsterdam";

// Datums in Nederlandse tijd --------------------------------------------------

const datumFormaat = new Intl.DateTimeFormat("en-CA", {
  timeZone: tijdZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** De dag (JJJJ-MM-DD) van een moment, in Nederlandse tijd. */
export function amsterdamDatum(moment: Date): string {
  return datumFormaat.format(moment);
}

/** De maand (JJJJ-MM) van een moment, in Nederlandse tijd. */
export function maandVan(moment: Date | string): string {
  return amsterdamDatum(new Date(moment)).slice(0, 7);
}

/** De maand `aantal` maanden na `maand` (negatief: ervoor). */
export function maandPlus(maand: string, aantal: number): string {
  const [jaar, nummer] = maand.split("-").map(Number);
  const index = (jaar ?? 0) * 12 + ((nummer ?? 1) - 1) + aantal;
  const nieuwJaar = Math.floor(index / 12);
  const nieuweMaand = index - nieuwJaar * 12 + 1;
  return `${String(nieuwJaar).padStart(4, "0")}-${String(nieuweMaand).padStart(2, "0")}`;
}

/** Alle maanden van `van` tot en met `tot` (oplopend). */
export function maandenTussen(van: string, tot: string): string[] {
  const maanden: string[] = [];
  for (let maand = van; maand <= tot; maand = maandPlus(maand, 1)) {
    maanden.push(maand);
  }
  return maanden;
}

/** Het begin van een maand (de 1e, middernacht in Nederlandse tijd). */
export function maandBegin(maand: string): Date {
  return dagBeginAmsterdam(`${maand}-01`);
}

/** Het moment net na een maand: het begin van de maand erna. */
export function maandEinde(maand: string): Date {
  return maandBegin(maandPlus(maand, 1));
}

const maandFormaat = new Intl.DateTimeFormat("nl-NL", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "december 2026". */
export function maandNaam(maand: string): string {
  const [jaar, nummer] = maand.split("-").map(Number);
  return maandFormaat.format(new Date(Date.UTC(jaar ?? 0, (nummer ?? 1) - 1)));
}

/**
 * Een reeks maanden kort: "mei 2026", "januari t/m mei 2026" of
 * "november 2025 t/m februari 2026". Volgorde maakt niet uit.
 */
export function maandReeksNaam(a: string, b: string): string {
  const [van, tot] = a <= b ? [a, b] : [b, a];
  if (van === tot) return maandNaam(van);
  if (van.slice(0, 4) === tot.slice(0, 4)) {
    const alleenMaand = maandNaam(van).replace(/ \d{4}$/, "");
    return `${alleenMaand} t/m ${maandNaam(tot)}`;
  }
  return `${maandNaam(van)} t/m ${maandNaam(tot)}`;
}

/** Of een dag (JJJJ-MM-DD) een werkdag is: maandag tot en met vrijdag. */
export function isWerkdag(datum: string): boolean {
  const [jaar, maand, dag] = datum.split("-").map(Number);
  const weekdag = new Date(
    Date.UTC(jaar ?? 0, (maand ?? 1) - 1, dag ?? 1),
  ).getUTCDay();
  return weekdag !== 0 && weekdag !== 6;
}

// Werkdagen -------------------------------------------------------------------

/**
 * Hoeveel tijd (ms) er tussen `van` en `tot` op werkdagen valt: zaterdag en
 * zondag (in Nederlandse tijd) tellen niet mee. Per kalenderdag in
 * Nederlandse tijd, dus een dag met de zomertijdwissel telt als 23 of 25
 * uur, zoals de klok echt liep. Feestdagen tellen gewoon mee (zie README).
 */
export function werktijdMs(van: Date, tot: Date): number {
  const begin = van.getTime();
  const eind = tot.getTime();
  if (eind <= begin) return 0;
  let totaal = 0;
  let dag = amsterdamDatum(van);
  for (;;) {
    const dagBegin = dagBeginAmsterdam(dag).getTime();
    if (dagBegin >= eind) break;
    const volgende = volgendeDag(dag);
    const dagEind = dagBeginAmsterdam(volgende).getTime();
    if (isWerkdag(dag)) {
      totaal += Math.max(
        0,
        Math.min(dagEind, eind) - Math.max(dagBegin, begin),
      );
    }
    dag = volgende;
  }
  return totaal;
}

/**
 * Het moment waarop de termijn (standaard 24 uur op werkdagen) na `ontvangen`
 * verstrijkt. Vrijdag 20:00 ontvangen: vrijdag telt nog 4 uur, het weekend
 * niet, dus maandag 20:00. Zaterdag ontvangen: dinsdag 0:00.
 */
export function termijnEinde(
  ontvangen: Date,
  termijnMs: number = reactieTermijnMs,
): Date {
  let rest = termijnMs;
  let dag = amsterdamDatum(ontvangen);
  for (;;) {
    const volgende = volgendeDag(dag);
    if (isWerkdag(dag)) {
      const start = Math.max(
        dagBeginAmsterdam(dag).getTime(),
        ontvangen.getTime(),
      );
      const beschikbaar = dagBeginAmsterdam(volgende).getTime() - start;
      if (beschikbaar >= rest) return new Date(start + rest);
      rest -= Math.max(0, beschikbaar);
    }
    dag = volgende;
  }
}

// Hulpjes ---------------------------------------------------------------------

/** De mediaan, of `null` zonder waarden. */
export function mediaan(waarden: readonly number[]): number | null {
  if (waarden.length === 0) return null;
  const gesorteerd = [...waarden].sort((a, b) => a - b);
  const midden = Math.floor(gesorteerd.length / 2);
  return gesorteerd.length % 2 === 1
    ? (gesorteerd[midden] ?? null)
    : ((gesorteerd[midden - 1] ?? 0) + (gesorteerd[midden] ?? 0)) / 2;
}

/** Een aandeel (0 tot 1), of `null` als er niets te delen is. */
export function aandeel(deel: number, geheel: number): number | null {
  return geheel > 0 ? deel / geheel : null;
}

/** Conversie: gewonnen / (gewonnen + verloren), met n. */
export function conversie(
  gewonnen: number,
  verloren: number,
): { gewonnen: number; verloren: number; n: number; aandeel: number | null } {
  const n = gewonnen + verloren;
  return { gewonnen, verloren, n, aandeel: aandeel(gewonnen, n) };
}

export type DoelUitkomst = "onder" | "binnen" | "boven";

/** Hoe een aantal aanvragen in een maand zich verhoudt tot het doel. */
export function vergelijkMetDoel(aantal: number): DoelUitkomst {
  if (aantal < doelPerMaand.min) return "onder";
  if (aantal > doelPerMaand.max) return "boven";
  return "binnen";
}

// Reactietijd -----------------------------------------------------------------

export type ReactieSoort =
  /** Eerste reactie binnen 24 uur op werkdagen. */
  | "op-tijd"
  /** Eerste reactie, maar later dan 24 uur op werkdagen. */
  | "te-laat"
  /** Geen reactie, en de termijn is verstreken. */
  | "te-laat-zonder"
  /** Geen reactie, maar de termijn loopt nog. */
  | "binnen-termijn";

export interface ReactieOordeel {
  soort: ReactieSoort;
  /** De reactietijd in werktijd (ms), alleen met een reactie. */
  werktijdMs: number | null;
}

/** Hoe snel er op een aanvraag is gereageerd, op het moment `nu`. */
export function beoordeelReactie(
  ontvangen: Date,
  eersteReactie: Date | undefined,
  nu: Date,
): ReactieOordeel {
  const einde = termijnEinde(ontvangen).getTime();
  if (eersteReactie === undefined) {
    return {
      soort: nu.getTime() > einde ? "te-laat-zonder" : "binnen-termijn",
      werktijdMs: null,
    };
  }
  return {
    soort: eersteReactie.getTime() <= einde ? "op-tijd" : "te-laat",
    werktijdMs: werktijdMs(ontvangen, eersteReactie),
  };
}

// De rijen --------------------------------------------------------------------

/** De kolommen van een aanvraag die de cijfers nodig hebben (geen persoonsgegevens). */
export interface CijferAanvraag {
  id: string;
  ontvangen: string;
  status: AanvraagStatus;
  verdacht: boolean;
  grote_klus: boolean;
  categorie: string;
  dienst: string | null;
}

/** Een logregel die als reactie kan tellen (zie `reactieActies`). */
export interface CijferReactie {
  aanvraag_id: string;
  tijd: string;
  actie: string;
}

/**
 * De anonieme bijdrage van een verwijderde aanvraag (tabel
 * verwijderde_bijdragen, alleen voor de server): wat de cijfers nodig
 * hebben, met de reactie zoals die bij het verwijderen was. Zo tellen
 * verwijderde aanvragen mee in de vastgelegde maandcijfers.
 */
export interface CijferBijdrage {
  /** JJJJ-MM-01. */
  maand: string;
  categorie: string;
  dienst: string | null;
  status: AanvraagStatus;
  verdacht: boolean;
  grote_klus: boolean;
  reactie: ReactieSoort;
  /** De reactietijd in werktijd, in hele minuten; alleen met een reactie. */
  reactie_werktijd_minuten: number | null;
}

/**
 * De bijdrage van één aanvraag, vlak vóór hij wordt verwijderd: met
 * dezelfde rekenregels als de pagina (eerste reactie, 24 uur op werkdagen).
 * De database controleert alleen de vorm en dat hij past bij de rij
 * (verwijder_aanvraag_via in supabase/migrations). Reactietijd afgerond op
 * hele minuten (dataminimalisatie).
 */
export function berekenBijdrage(
  rij: CijferAanvraag,
  reacties: readonly CijferReactie[],
  nu: Date,
): CijferBijdrage {
  const bijdrage: CijferBijdrage & { eerste_reactie?: string | null } =
    bijdrageVoorVerwijderen(rij, reacties, nu);
  delete bijdrage.eerste_reactie;
  return bijdrage;
}

/**
 * De bijdrage zoals de verwijder-RPC's hem verwachten: plus het eerste
 * vastgelegde contact dat de site zag (ISO, of null). De database vergelijkt
 * dat onder het slot met het logboek en weigert bij verschil (er is net
 * contact vastgelegd); het wordt niet bewaard.
 */
export function bijdrageVoorVerwijderen(
  rij: CijferAanvraag,
  reacties: readonly CijferReactie[],
  nu: Date,
): CijferBijdrage & { eerste_reactie: string | null } {
  const eerste = eersteReacties([rij], reacties).get(rij.id);
  const oordeel = beoordeelReactie(new Date(rij.ontvangen), eerste, nu);
  return {
    maand: `${maandVan(rij.ontvangen)}-01`,
    categorie: rij.categorie,
    dienst: rij.dienst,
    status: rij.status,
    verdacht: rij.verdacht,
    grote_klus: rij.grote_klus,
    reactie: oordeel.soort,
    reactie_werktijd_minuten:
      oordeel.werktijdMs === null
        ? null
        : Math.round(oordeel.werktijdMs / 60_000),
    eerste_reactie: eerste?.toISOString() ?? null,
  };
}

export const cijferAanvraagKolommen =
  "id, ontvangen, status, verdacht, grote_klus, categorie, dienst";
export const cijferReactieKolommen = "aanvraag_id, tijd, actie";

/** Eén aanvraag (geen spam) zoals hij in de cijfers en de export telt. */
export interface AanvraagCijfer {
  maand: string;
  categorie: string;
  dienst: string | null;
  groteKlus: boolean;
  status: AanvraagStatus;
  reactie: ReactieOordeel;
}

export interface MaandCijfer {
  maand: string;
  /** De maand loopt nog (de huidige maand). */
  lopend: boolean;
  aanvragen: number;
  groteKlussen: number;
  /** Verdacht als spam: apart, niet in `aanvragen`. */
  spam: number;
  gewonnen: number;
  verloren: number;
  /** Nieuw, in behandeling of offerte verstuurd. */
  open: number;
  /** Eerste reactie binnen 24 uur op werkdagen. */
  reactieOpTijd: number;
  /** Aanvragen waarvan vaststaat of de termijn gehaald is. */
  reactieBeoordeeld: number;
  /** Aanvragen per categorie (slug). */
  perCategorie: Record<string, number>;
}

export interface DienstCijfer {
  categorie: string;
  /** `null`: alleen een categorie gekozen, geen dienst. */
  dienst: string | null;
  aanvragen: number;
  groteKlussen: number;
}

export interface ReactieCijfers {
  opTijd: number;
  teLaat: number;
  teLaatZonder: number;
  binnenTermijn: number;
  /** opTijd + teLaat + teLaatZonder: daarvan staat de uitkomst vast. */
  beoordeeld: number;
  /** opTijd / beoordeeld. */
  aandeel: number | null;
  /** Mediane reactietijd (werktijd, ms) van aanvragen met een reactie. */
  mediaanMs: number | null;
}

export interface Cijfers {
  maanden: MaandCijfer[];
  totaal: { aanvragen: number; groteKlussen: number; spam: number };
  diensten: DienstCijfer[];
  statussen: Record<AanvraagStatus, number>;
  conversie: ReturnType<typeof conversie>;
  /** Nieuw, in behandeling of offerte verstuurd. */
  open: number;
  reactie: ReactieCijfers;
  /**
   * Per aanvraag (geen spam), voor de export. De export sorteert ze zelf
   * (csv.ts), zodat de volgorde van ontvangst niet in het bestand staat.
   */
  regels: AanvraagCijfer[];
}

const openStatussen = new Set<AanvraagStatus>([
  "nieuw",
  "in_behandeling",
  "offerte_verstuurd",
]);

/** De volgorde van categorieën en diensten zoals op de site. */
export function dienstVolgorde(
  categorie: string,
  dienst: string | null,
): number {
  const c = categorieen.findIndex((item) => item.slug === categorie);
  const d =
    dienst === null
      ? -1
      : (categorieen[c]?.diensten.findIndex((item) => item.slug === dienst) ??
        -1);
  return (c === -1 ? 999 : c) * 1000 + (d === -1 && dienst !== null ? 998 : d);
}

/**
 * De eerste reactie per aanvraag: de vroegste logregel na ontvangst met een
 * actie uit `reactieActies` (de query filtert al; hier nog eens, zodat een
 * notitie of statuswijziging nooit als reactie telt).
 */
export function eersteReacties(
  aanvragen: readonly CijferAanvraag[],
  reacties: readonly CijferReactie[],
): Map<string, Date> {
  const ontvangen = new Map(
    aanvragen.map((rij) => [rij.id, new Date(rij.ontvangen).getTime()]),
  );
  const eerste = new Map<string, Date>();
  const acties = new Set<string>(reactieActies);
  for (const reactie of reacties) {
    if (!acties.has(reactie.actie)) continue;
    const start = ontvangen.get(reactie.aanvraag_id);
    const tijd = new Date(reactie.tijd);
    if (start === undefined || tijd.getTime() < start) continue;
    const huidig = eerste.get(reactie.aanvraag_id);
    if (huidig === undefined || tijd < huidig) {
      eerste.set(reactie.aanvraag_id, tijd);
    }
  }
  return eerste;
}

function legeMaand(maand: string, lopend: boolean): MaandCijfer {
  return {
    maand,
    lopend,
    aanvragen: 0,
    groteKlussen: 0,
    spam: 0,
    gewonnen: 0,
    verloren: 0,
    open: 0,
    reactieOpTijd: 0,
    reactieBeoordeeld: 0,
    perCategorie: {},
  };
}

/**
 * Alle cijfers over de aanvragen in `maanden` (oplopend, Nederlandse tijd),
 * op het moment `nu`. Aanvragen buiten die maanden tellen niet mee.
 */
export function berekenCijfers(invoer: {
  aanvragen: readonly CijferAanvraag[];
  reacties: readonly CijferReactie[];
  /** Bijdragen van verwijderde aanvragen (alleen bij het vastleggen). */
  bijdragen?: readonly CijferBijdrage[];
  maanden: readonly string[];
  nu: Date;
}): Cijfers {
  const huidige = maandVan(invoer.nu);
  const perMaand = new Map(
    invoer.maanden.map((maand) => [maand, legeMaand(maand, maand >= huidige)]),
  );
  const eerste = eersteReacties(invoer.aanvragen, invoer.reacties);
  const diensten = new Map<string, DienstCijfer>();
  const statussen = Object.fromEntries(
    aanvraagStatussen.map((status) => [status, 0]),
  ) as Record<AanvraagStatus, number>;
  const regels: AanvraagCijfer[] = [];
  const reactietijden: number[] = [];
  const reactie = {
    opTijd: 0,
    teLaat: 0,
    teLaatZonder: 0,
    binnenTermijn: 0,
  };
  let spam = 0;

  // Eén rij (een aanvraag, of de bijdrage van een verwijderde) meetellen.
  const telMee = (
    rij: Omit<CijferAanvraag, "id" | "ontvangen">,
    maandSleutel: string,
    oordeel: ReactieOordeel,
  ) => {
    const maand = perMaand.get(maandSleutel);
    if (maand === undefined) return;
    if (rij.verdacht) {
      maand.spam += 1;
      spam += 1;
      return;
    }
    maand.aanvragen += 1;
    if (rij.grote_klus) maand.groteKlussen += 1;
    if (rij.status === "gewonnen") maand.gewonnen += 1;
    if (rij.status === "verloren") maand.verloren += 1;
    if (openStatussen.has(rij.status)) maand.open += 1;
    maand.perCategorie[rij.categorie] =
      (maand.perCategorie[rij.categorie] ?? 0) + 1;
    statussen[rij.status] += 1;

    const sleutel = `${rij.categorie}/${rij.dienst ?? ""}`;
    const dienst = diensten.get(sleutel) ?? {
      categorie: rij.categorie,
      dienst: rij.dienst,
      aanvragen: 0,
      groteKlussen: 0,
    };
    dienst.aanvragen += 1;
    if (rij.grote_klus) dienst.groteKlussen += 1;
    diensten.set(sleutel, dienst);

    switch (oordeel.soort) {
      case "op-tijd":
        reactie.opTijd += 1;
        maand.reactieOpTijd += 1;
        maand.reactieBeoordeeld += 1;
        break;
      case "te-laat":
        reactie.teLaat += 1;
        maand.reactieBeoordeeld += 1;
        break;
      case "te-laat-zonder":
        reactie.teLaatZonder += 1;
        maand.reactieBeoordeeld += 1;
        break;
      case "binnen-termijn":
        reactie.binnenTermijn += 1;
        break;
    }
    if (oordeel.werktijdMs !== null) reactietijden.push(oordeel.werktijdMs);

    regels.push({
      maand: maand.maand,
      categorie: rij.categorie,
      dienst: rij.dienst,
      groteKlus: rij.grote_klus,
      status: rij.status,
      reactie: oordeel,
    });
  };

  const gesorteerd = [...invoer.aanvragen].sort(
    (a, b) =>
      new Date(a.ontvangen).getTime() - new Date(b.ontvangen).getTime() ||
      a.id.localeCompare(b.id),
  );
  for (const rij of gesorteerd) {
    telMee(
      rij,
      maandVan(rij.ontvangen),
      beoordeelReactie(new Date(rij.ontvangen), eerste.get(rij.id), invoer.nu),
    );
  }
  for (const bijdrage of invoer.bijdragen ?? []) {
    telMee(bijdrage, bijdrage.maand.slice(0, 7), {
      soort: bijdrage.reactie,
      werktijdMs:
        bijdrage.reactie_werktijd_minuten === null
          ? null
          : bijdrage.reactie_werktijd_minuten * 60_000,
    });
  }

  const maanden = [...perMaand.values()];
  const beoordeeld = reactie.opTijd + reactie.teLaat + reactie.teLaatZonder;
  return {
    maanden,
    totaal: {
      aanvragen: regels.length,
      groteKlussen: regels.filter((regel) => regel.groteKlus).length,
      spam,
    },
    diensten: [...diensten.values()].sort(
      (a, b) =>
        dienstVolgorde(a.categorie, a.dienst) -
          dienstVolgorde(b.categorie, b.dienst) ||
        `${a.categorie}/${a.dienst ?? ""}`.localeCompare(
          `${b.categorie}/${b.dienst ?? ""}`,
        ),
    ),
    statussen,
    conversie: conversie(statussen.gewonnen, statussen.verloren),
    open: regels.filter((regel) => openStatussen.has(regel.status)).length,
    reactie: {
      ...reactie,
      beoordeeld,
      aandeel: aandeel(reactie.opTijd, beoordeeld),
      mediaanMs: mediaan(reactietijden),
    },
    regels,
  };
}

// Periode ---------------------------------------------------------------------

/** Zoveel maanden toont de pagina standaard (de bewaartermijn). */
export const standaardAantalMaanden = 12;

export interface Periode {
  /** JJJJ-MM, de eerste maand. */
  van: string;
  /** JJJJ-MM, de laatste maand (tot en met). */
  tot: string;
}

const maandSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const periodeSchema = z.object({
  van: maandSchema.optional().catch(undefined),
  tot: maandSchema.optional().catch(undefined),
});

/** De eerste waarde van een zoekparameter. */
function eerste(waarde: string | string[] | undefined): string | undefined {
  return Array.isArray(waarde) ? waarde[0] : waarde;
}

/**
 * De maanden die te kiezen zijn: van `vroegste` tot en met de huidige maand.
 * Standaard de laatste 12 maanden (de bewaartermijn).
 */
export function kiesbareMaanden(
  nu: Date,
  vroegste: string = maandPlus(maandVan(nu), -(standaardAantalMaanden - 1)),
): { vroegste: string; laatste: string } {
  return { vroegste, laatste: maandVan(nu) };
}

/**
 * De periode uit de zoekparameters (`?van=2026-01&tot=2026-06`). Een kapotte
 * of ontbrekende waarde valt terug op de standaard (de laatste 12 maanden),
 * een maand buiten het bereik wordt de grens, en een omgedraaide periode
 * wordt omgewisseld. Gooit nooit.
 */
export function leesPeriode(
  zoekParams: Record<string, string | string[] | undefined>,
  bereik: { vroegste: string; laatste: string },
): Periode {
  const uitkomst = periodeSchema.parse({
    van: eerste(zoekParams.van),
    tot: eerste(zoekParams.tot),
  });
  const binnen = (maand: string) =>
    maand < bereik.vroegste
      ? bereik.vroegste
      : maand > bereik.laatste
        ? bereik.laatste
        : maand;
  const standaardVan = maandPlus(bereik.laatste, -(standaardAantalMaanden - 1));
  let van = binnen(
    uitkomst.van ??
      (standaardVan < bereik.vroegste ? bereik.vroegste : standaardVan),
  );
  let tot = binnen(uitkomst.tot ?? bereik.laatste);
  if (van > tot) [van, tot] = [tot, van];
  return { van, tot };
}

/** De zoekparameters van een periode (voor links en de export). */
export function periodeZoekParams(periode: Periode): string {
  return new URLSearchParams({ van: periode.van, tot: periode.tot }).toString();
}

// Klikken op WhatsApp en telefoon ---------------------------------------------

/** Een rij uit klik_tellingen: per dag (Nederlandse tijd), soort en plek. */
export interface KlikRij {
  dag: string;
  soort: KlikSoort;
  plek: KlikPlek;
  aantal: number;
}

export const klikKolommen = "dag, soort, plek, aantal";

export interface KlikMaand {
  maand: string;
  whatsapp: number;
  telefoon: number;
}

export interface KlikCijfers {
  maanden: KlikMaand[];
  /** Per soort en plek, de meeste klikken eerst. */
  plekken: { soort: KlikSoort; plek: KlikPlek; aantal: number }[];
  totaal: Record<KlikSoort, number>;
}

/** De klikken in `maanden` (oplopend), per maand en per plek. */
export function berekenKlikken(
  rijen: readonly KlikRij[],
  maanden: readonly string[],
): KlikCijfers {
  const perMaand = new Map(
    maanden.map((maand) => [maand, { maand, whatsapp: 0, telefoon: 0 }]),
  );
  const plekken = new Map<
    string,
    { soort: KlikSoort; plek: KlikPlek; aantal: number }
  >();
  const totaal: Record<KlikSoort, number> = { whatsapp: 0, telefoon: 0 };
  for (const rij of rijen) {
    const maand = perMaand.get(rij.dag.slice(0, 7));
    if (maand === undefined) continue;
    maand[rij.soort] += rij.aantal;
    totaal[rij.soort] += rij.aantal;
    const sleutel = `${rij.soort}/${rij.plek}`;
    const plek = plekken.get(sleutel) ?? {
      soort: rij.soort,
      plek: rij.plek,
      aantal: 0,
    };
    plek.aantal += rij.aantal;
    plekken.set(sleutel, plek);
  }
  return {
    maanden: [...perMaand.values()],
    plekken: [...plekken.values()].sort(
      (a, b) =>
        b.aantal - a.aantal ||
        a.soort.localeCompare(b.soort) ||
        a.plek.localeCompare(b.plek),
    ),
    totaal,
  };
}
