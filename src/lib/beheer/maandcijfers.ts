/**
 * Maandtotalen langer bewaren dan de aanvragen (tabel maandcijfers,
 * supabase/migrations/…_maandcijfers.sql).
 *
 * - Vastleggen (de server, met de geheime sleutel): elke dag de afgesloten
 *   maanden waarvan alle aanvragen er nog zijn (de laatste 11), met precies
 *   dezelfde berekening als de pagina: haalCijferGegevens, berekenCijfers en
 *   berekenKlikken. Eén implementatie, dus de vastgelegde en de live cijfers
 *   kunnen niet uit elkaar lopen. Idempotent (upsert op de maand). Een maand
 *   waarvan het opruimen al begonnen is (ouder dan 11 afgesloten maanden),
 *   wordt niet meer overschreven: hij blijft zoals hij het laatst was.
 * - Lezen (de pagina, met de sessie van de beheerder): maanden die ouder
 *   zijn dan de bewaartermijn komen hieruit, nieuwere live uit de aanvragen.
 *
 * Eis voor het opruimen (fase 6): een maand moet zijn vastgelegd vóórdat de
 * eerste aanvraag eruit wordt verwijderd. Roep legMaandcijfersVast() aan
 * vlak vóór het opruimen (zie README).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  berekenCijfers,
  maandenTussen,
  maandPlus,
  maandVan,
  standaardAantalMaanden,
  type KlikMaand,
  type KlikRij,
  type MaandCijfer,
  type Periode,
} from "@/lib/beheer/cijfers";
import { alleRijen, haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import { isKlikPlek, klikSoorten, type KlikSoort } from "@/lib/klikken";

/** Een rij in maandcijfers. */
export interface MaandcijferRij {
  /** JJJJ-MM-01. */
  maand: string;
  aanvragen: number;
  grote_klussen: number;
  spam: number;
  gewonnen: number;
  verloren: number;
  open: number;
  reactie_op_tijd: number;
  reactie_beoordeeld: number;
  per_categorie: Record<string, number>;
  klikken: Partial<Record<KlikSoort, Record<string, number>>>;
}

export const maandcijferKolommen =
  "maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open, reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken";

/** De eerste maand waarvan alle aanvragen er nog zijn (live). */
export function eersteLiveMaand(nu: Date): string {
  return maandPlus(maandVan(nu), -(standaardAantalMaanden - 1));
}

/** De maanden die nu (opnieuw) worden vastgelegd: afgesloten en nog compleet. */
export function vastTeLeggen(nu: Date): Periode {
  return { van: eersteLiveMaand(nu), tot: maandPlus(maandVan(nu), -1) };
}

/** Een maand (berekend als op de pagina) als rij voor maandcijfers. */
export function naarMaandcijferRij(
  maand: MaandCijfer,
  klikken: readonly KlikRij[],
): MaandcijferRij {
  const perSoort: Partial<Record<KlikSoort, Record<string, number>>> = {};
  for (const rij of klikken) {
    if (rij.dag.slice(0, 7) !== maand.maand) continue;
    const plekken = (perSoort[rij.soort] ??= {});
    plekken[rij.plek] = (plekken[rij.plek] ?? 0) + rij.aantal;
  }
  return {
    maand: `${maand.maand}-01`,
    aanvragen: maand.aanvragen,
    grote_klussen: maand.groteKlussen,
    spam: maand.spam,
    gewonnen: maand.gewonnen,
    verloren: maand.verloren,
    open: maand.open,
    reactie_op_tijd: maand.reactieOpTijd,
    reactie_beoordeeld: maand.reactieBeoordeeld,
    per_categorie: { ...maand.perCategorie },
    klikken: perSoort,
  };
}

/** Een rij uit maandcijfers terug als maand en klikken (voor de pagina). */
export function uitMaandcijferRij(rij: MaandcijferRij): {
  maand: MaandCijfer;
  klikken: KlikMaand;
} {
  const maand = rij.maand.slice(0, 7);
  const som = (soort: KlikSoort) =>
    Object.values(rij.klikken[soort] ?? {}).reduce(
      (totaal, aantal) => totaal + aantal,
      0,
    );
  return {
    maand: {
      maand,
      lopend: false,
      aanvragen: rij.aanvragen,
      groteKlussen: rij.grote_klussen,
      spam: rij.spam,
      gewonnen: rij.gewonnen,
      verloren: rij.verloren,
      open: rij.open,
      reactieOpTijd: rij.reactie_op_tijd,
      reactieBeoordeeld: rij.reactie_beoordeeld,
      perCategorie: { ...rij.per_categorie },
    },
    klikken: { maand, whatsapp: som("whatsapp"), telefoon: som("telefoon") },
  };
}

export type Vastleggen =
  { soort: "gelukt"; maanden: string[] } | { soort: "mislukt"; fout: string };

/**
 * Legt de afgesloten, nog complete maanden vast (upsert). Met de geheime
 * sleutel aanroepen (alleen de server schrijft). Gooit nooit.
 */
export async function legMaandcijfersVast(
  client: SupabaseClient,
  nu: Date = new Date(),
): Promise<Vastleggen> {
  const periode = vastTeLeggen(nu);
  try {
    const gegevens = await haalCijferGegevens(client, periode);
    if (gegevens.soort === "mislukt") {
      return { soort: "mislukt", fout: "gegevens ophalen mislukte" };
    }
    const maanden = maandenTussen(periode.van, periode.tot);
    const cijfers = berekenCijfers({
      aanvragen: gegevens.aanvragen,
      reacties: gegevens.reacties,
      maanden,
      nu,
    });
    const rijen = cijfers.maanden.map((maand) =>
      naarMaandcijferRij(maand, gegevens.klikken),
    );
    const { error } = await client.from("maandcijfers").upsert(
      rijen.map((rij) => ({ ...rij, vastgelegd: nu.toISOString() })),
      { onConflict: "maand" },
    );
    if (error) return { soort: "mislukt", fout: error.message };
    return { soort: "gelukt", maanden };
  } catch (fout) {
    return {
      soort: "mislukt",
      fout: fout instanceof Error ? fout.message : String(fout),
    };
  }
}

export type OpgeslagenMaanden =
  { soort: "gelukt"; rijen: MaandcijferRij[] } | { soort: "mislukt" };

/** De vastgelegde maanden van `van` tot en met `tot` (JJJJ-MM), oplopend. */
export async function haalMaandcijfers(
  client: SupabaseClient,
  van: string,
  tot: string,
): Promise<OpgeslagenMaanden> {
  if (van > tot) return { soort: "gelukt", rijen: [] };
  const rijen = await alleRijen<MaandcijferRij>((begin, eind) =>
    client
      .from("maandcijfers")
      .select(maandcijferKolommen)
      .gte("maand", `${van}-01`)
      .lte("maand", `${tot}-01`)
      .order("maand", { ascending: true })
      .range(begin, eind)
      .returns<MaandcijferRij[]>(),
  );
  return rijen === undefined
    ? { soort: "mislukt" }
    : { soort: "gelukt", rijen };
}

/** De vroegste vastgelegde maand (JJJJ-MM), of `undefined`. */
export async function vroegsteMaandcijfer(
  client: SupabaseClient,
): Promise<string | undefined> {
  const { data, error } = await client
    .from("maandcijfers")
    .select("maand")
    .order("maand", { ascending: true })
    .limit(1)
    .returns<{ maand: string }[]>();
  if (error) {
    console.error(`Beheer: maandcijfers opvragen mislukte (${error.message}).`);
    return undefined;
  }
  return data[0]?.maand.slice(0, 7);
}

/**
 * De vastgelegde klikken als rijen zoals in klik_tellingen (op de 1e van de
 * maand), zodat berekenKlikken ze samen met de live rijen kan tellen.
 */
export function klikRijenUit(rijen: readonly MaandcijferRij[]): KlikRij[] {
  return rijen.flatMap((rij) =>
    klikSoorten.flatMap((soort) =>
      Object.entries(rij.klikken[soort] ?? {}).map(([plek, aantal]) => ({
        dag: rij.maand,
        soort,
        plek: isKlikPlek(plek) ? plek : "onbekend",
        aantal,
      })),
    ),
  );
}

/**
 * Een periode gesplitst in maanden van vóór de bewaartermijn (uit
 * maandcijfers) en maanden waarvan alle aanvragen er nog zijn (live).
 */
export function splitsPeriode(
  periode: Periode,
  nu: Date,
): { oud?: Periode; live?: Periode } {
  const eerste = eersteLiveMaand(nu);
  const vorige = maandPlus(eerste, -1);
  return {
    ...(periode.van < eerste
      ? {
          oud: {
            van: periode.van,
            tot: periode.tot < eerste ? periode.tot : vorige,
          },
        }
      : {}),
    ...(periode.tot >= eerste
      ? {
          live: {
            van: periode.van < eerste ? eerste : periode.van,
            tot: periode.tot,
          },
        }
      : {}),
  };
}
