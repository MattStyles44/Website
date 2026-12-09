/**
 * Het overzicht op /beheer/cijfers: live cijfers voor de maanden waarvan
 * alle aanvragen er nog zijn, en vastgelegde maandtotalen (maandcijfers)
 * voor de maanden daarvoor. De klikken komen voor elke maand live uit
 * klik_tellingen. Maanden van vóór de eerste aanvraag of klik hebben geen
 * gegevens (vóór de livegang): die staan er als "geen gegevens", niet als 0
 * onder het doel. Alles met de sessie-client van de beheerder.
 *
 * Een afgesloten maand waarin aanvragen zijn verwijderd (bevroren, bijv. na
 * een verwijdering op verzoek) komt uit maandcijfers, ook binnen de
 * bewaartermijn: de live berekening ziet de verwijderde aanvraag niet meer,
 * de vastgelegde rij telt zijn anonieme bijdrage wel mee (beheerders mogen
 * de bijdragen zelf niet lezen). Gekozen boven een aggregaat over de
 * bijdragen voor beheerders: één bron voor de maandtotalen, geen extra
 * toegang. Nadeel: zo'n maand loopt tot een dag achter op statuswijzigingen
 * (de server legt dagelijks vast). Andere maanden blijven live.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  berekenCijfers,
  berekenKlikken,
  maandenTussen,
  maandVan,
  type CijferAanvraag,
  type CijferReactie,
  type Cijfers,
  type KlikCijfers,
  type KlikRij,
  type MaandCijfer,
  type Periode,
} from "@/lib/beheer/cijfers";
import {
  haalCijferGegevens,
  haalKlikRijen,
} from "@/lib/beheer/cijfers-ophalen";
import {
  haalMaandcijfers,
  splitsPeriode,
  uitMaandcijferRij,
  type MaandcijferRij,
} from "@/lib/beheer/maandcijfers";

export interface MaandRegel {
  maand: string;
  /**
   * live: uit de aanvragen; vastgelegd: uit maandcijfers; ontbreekt: na de
   * start, maar niet vastgelegd; geen-gegevens: vóór de eerste aanvraag of
   * klik.
   */
  bron: "live" | "vastgelegd" | "ontbreekt" | "geen-gegevens";
  cijfer?: MaandCijfer;
}

export interface Overzicht {
  maanden: MaandRegel[];
  totaal: { aanvragen: number; groteKlussen: number; spam: number };
  /** De cijfers per aanvraag (dienst, status, reactie): alleen live. */
  live?: { periode: Periode; cijfers: Cijfers };
  klikken: KlikCijfers;
  /** De eerste maand met gegevens (JJJJ-MM), of `undefined` zonder gegevens. */
  start: string | undefined;
}

/** Of een maand vóór de start (de eerste aanvraag of klik) ligt. */
export function voorStart(maand: string, start: string | undefined): boolean {
  return start === undefined || maand < start;
}

/** Een maand, of een aaneengesloten reeks maanden zonder gegevens. */
export type MaandGroep<T> =
  | { soort: "maand"; item: T }
  | { soort: "geen-gegevens"; van: string; tot: string };

/**
 * Voegt opeenvolgende maanden zonder gegevens samen tot één groep, zodat de
 * pagina "januari t/m mei 2026: geen gegevens" toont in plaats van vijf
 * lege regels. De volgorde blijft zoals hij was (ook nieuwste eerst).
 */
export function groepeerMaanden<T>(
  items: readonly T[],
  maand: (item: T) => string,
  zonderGegevens: (item: T) => boolean,
): MaandGroep<T>[] {
  const groepen: MaandGroep<T>[] = [];
  for (const item of items) {
    const vorige = groepen.at(-1);
    if (!zonderGegevens(item)) {
      groepen.push({ soort: "maand", item });
    } else if (vorige?.soort === "geen-gegevens") {
      vorige.tot = maand(item);
    } else {
      groepen.push({
        soort: "geen-gegevens",
        van: maand(item),
        tot: maand(item),
      });
    }
  }
  return groepen;
}

/** Zet live gegevens en vastgelegde maanden samen tot één overzicht. */
export function combineerOverzicht(invoer: {
  periode: Periode;
  nu: Date;
  start: string | undefined;
  live?: {
    periode: Periode;
    aanvragen: readonly CijferAanvraag[];
    reacties: readonly CijferReactie[];
  };
  opgeslagen: readonly MaandcijferRij[];
  /** De klikken van de hele periode, uit klik_tellingen. */
  klikken: readonly KlikRij[];
}): Overzicht {
  const live = invoer.live
    ? {
        periode: invoer.live.periode,
        cijfers: berekenCijfers({
          aanvragen: invoer.live.aanvragen,
          reacties: invoer.live.reacties,
          maanden: maandenTussen(
            invoer.live.periode.van,
            invoer.live.periode.tot,
          ),
          nu: invoer.nu,
        }),
      }
    : undefined;
  const liveMaanden = new Map(
    (live?.cijfers.maanden ?? []).map((maand) => [maand.maand, maand]),
  );
  const vastgelegd = new Map(
    invoer.opgeslagen.map((rij) => {
      const maand = uitMaandcijferRij(rij);
      return [maand.maand, maand];
    }),
  );
  const bevroren = new Set(
    invoer.opgeslagen
      .filter((rij) => rij.bevroren !== undefined && rij.bevroren !== null)
      .map((rij) => rij.maand.slice(0, 7)),
  );
  const huidige = maandVan(invoer.nu);
  const alleMaanden = maandenTussen(invoer.periode.van, invoer.periode.tot);
  const maanden: MaandRegel[] = alleMaanden.map((maand) => {
    if (voorStart(maand, invoer.start)) return { maand, bron: "geen-gegevens" };
    const liveMaand = liveMaanden.get(maand);
    const opgeslagen = vastgelegd.get(maand);
    if (liveMaand && maand < huidige && bevroren.has(maand) && opgeslagen) {
      return { maand, bron: "vastgelegd", cijfer: opgeslagen };
    }
    if (liveMaand) return { maand, bron: "live", cijfer: liveMaand };
    const oud = vastgelegd.get(maand);
    return oud
      ? { maand, bron: "vastgelegd", cijfer: oud }
      : { maand, bron: "ontbreekt" };
  });
  const totaal = { aanvragen: 0, groteKlussen: 0, spam: 0 };
  for (const regel of maanden) {
    totaal.aanvragen += regel.cijfer?.aanvragen ?? 0;
    totaal.groteKlussen += regel.cijfer?.groteKlussen ?? 0;
    totaal.spam += regel.cijfer?.spam ?? 0;
  }
  return {
    maanden,
    totaal,
    ...(live ? { live } : {}),
    klikken: berekenKlikken(invoer.klikken, alleMaanden),
    start: invoer.start,
  };
}

/** Haalt alles voor de pagina op; `undefined` als iets mislukt. */
export async function haalOverzicht(
  client: SupabaseClient,
  periode: Periode,
  nu: Date,
  start: string | undefined,
): Promise<Overzicht | undefined> {
  const { live } = splitsPeriode(periode, nu);
  const [liveGegevens, opgeslagen, klikken] = await Promise.all([
    live ? haalCijferGegevens(client, live) : undefined,
    // Ook de afgesloten live maanden: daarvan telt een bevroren rij.
    haalMaandcijfers(client, periode.van, periode.tot),
    haalKlikRijen(client, periode),
  ]);
  if (
    liveGegevens?.soort === "mislukt" ||
    opgeslagen.soort === "mislukt" ||
    klikken === undefined
  ) {
    return undefined;
  }
  return combineerOverzicht({
    periode,
    nu,
    start,
    ...(live && liveGegevens
      ? {
          live: {
            periode: live,
            aanvragen: liveGegevens.aanvragen,
            reacties: liveGegevens.reacties,
          },
        }
      : {}),
    opgeslagen: opgeslagen.rijen,
    klikken,
  });
}
