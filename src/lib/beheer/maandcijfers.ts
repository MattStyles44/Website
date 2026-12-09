/**
 * Maandtotalen langer bewaren dan de aanvragen (tabel maandcijfers,
 * supabase/migrations/…_maandcijfers.sql).
 *
 * - Vastleggen (de server, met de geheime sleutel): elke dag de afgesloten
 *   maanden waarvan alle aanvragen er nog zijn (de laatste 11), maar pas
 *   vanaf de maand van de eerste aanvraag of klik (haalStartMaand): van
 *   vóór de livegang zijn er geen cijfers, en een rij met nullen zou op de
 *   pagina "onder het doel" lijken. Met precies
 *   dezelfde berekening als de pagina: haalVastlegGegevens, berekenCijfers en
 *   berekenKlikken. Eén implementatie, dus de vastgelegde en de live cijfers
 *   kunnen niet uit elkaar lopen. Idempotent (upsert op de maand). Een maand
 *   waarvan het opruimen al begonnen is (ouder dan 11 afgesloten maanden),
 *   wordt niet meer overschreven: hij blijft zoals hij het laatst was.
 *   Verwijderde aanvragen (opgeruimd of op verzoek) tellen mee via hun
 *   anonieme bijdrage (verwijderde_bijdragen, zie de migratie
 *   …_opruimen_avg.sql): zo dalen de vastgelegde totalen niet door een
 *   verwijdering.
 * - Lezen (de pagina, met de sessie van de beheerder): maanden die ouder
 *   zijn dan de bewaartermijn komen hieruit, nieuwere live uit de aanvragen.
 *   De klikken komen altijd live uit klik_tellingen (die blijft bestaan);
 *   de kolom klikken is een reservekopie.
 *
 * Eis voor het opruimen (fase 6): een maand moet zijn vastgelegd vóórdat de
 * eerste aanvraag eruit wordt verwijderd. Roep legMaandcijfersVast() aan
 * vlak vóór het opruimen (zie README).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  berekenCijfers,
  reactieActies,
  type CijferAanvraag,
  type CijferBijdrage,
  type CijferReactie,
  maandenTussen,
  maandPlus,
  maandVan,
  standaardAantalMaanden,
  type KlikRij,
  type MaandCijfer,
  type Periode,
} from "@/lib/beheer/cijfers";
import { alleRijen } from "@/lib/beheer/cijfers-ophalen";
import { aanvraagStatussen } from "@/lib/beheer/filters";
import { klikPlekken, klikSoorten, type KlikSoort } from "@/lib/klikken";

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
  /** Alleen bij lezen: gezet als er in deze maand is verwijderd. */
  bevroren?: string | null;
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

/** Een rij uit maandcijfers terug als maand (voor de pagina). */
export function uitMaandcijferRij(rij: MaandcijferRij): MaandCijfer {
  const maand = rij.maand.slice(0, 7);
  return {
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
  };
}

export type Vastleggen =
  { soort: "gelukt"; maanden: string[] } | { soort: "mislukt"; fout: string };

/**
 * Legt de afgesloten, nog complete maanden vast (upsert). Met de geheime
 * sleutel aanroepen (alleen de server schrijft). Gooit nooit.
 *
 * `maanden` (JJJJ-MM): alleen deze maanden, voor het opruimen
 * (src/lib/beheer/opruimen.ts): een verlopen maand die nog niet definitief
 * is vastgelegd, wordt vlak voor het opruimen vastgelegd, met dezelfde
 * berekening. Alleen afgesloten maanden; de lopende maand nooit.
 */
export async function legMaandcijfersVast(
  client: SupabaseClient,
  nu: Date = new Date(),
  maanden?: readonly string[],
): Promise<Vastleggen> {
  const huidige = maandVan(nu);
  const gekozen =
    maanden === undefined
      ? undefined
      : [...new Set(maanden)]
          .filter((maand) => /^\d{4}-\d{2}$/.test(maand) && maand < huidige)
          .sort();
  if (gekozen !== undefined && gekozen.length === 0) {
    return { soort: "gelukt", maanden: [] };
  }
  const periode: Periode =
    gekozen === undefined
      ? vastTeLeggen(nu)
      : { van: gekozen[0] ?? huidige, tot: gekozen.at(-1) ?? huidige };
  try {
    const [gegevens, start] = await Promise.all([
      haalVastlegGegevens(client, periode),
      haalStartMaand(client),
    ]);
    if (gegevens === undefined || start.soort === "mislukt") {
      return { soort: "mislukt", fout: "gegevens ophalen mislukte" };
    }
    const vastTe = maandenVanaf(
      gekozen ?? maandenTussen(periode.van, periode.tot),
      start.maand,
    );
    if (vastTe.length === 0) return { soort: "gelukt", maanden: vastTe };
    const cijfers = berekenCijfers({
      aanvragen: gegevens.aanvragen,
      reacties: gegevens.reacties,
      bijdragen: gegevens.bijdragen,
      maanden: vastTe,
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
    return { soort: "gelukt", maanden: vastTe };
  } catch (fout) {
    return {
      soort: "mislukt",
      fout: fout instanceof Error ? fout.message : String(fout),
    };
  }
}

const vastlegSchema = z.object({
  aanvragen: z.array(
    z.object({
      id: z.string(),
      ontvangen: z.string(),
      status: z.enum(aanvraagStatussen),
      verdacht: z.boolean(),
      grote_klus: z.boolean(),
      categorie: z.string(),
      dienst: z.string().nullable(),
    }),
  ),
  reacties: z.array(
    z.object({ aanvraag_id: z.string(), tijd: z.string(), actie: z.string() }),
  ),
  bijdragen: z.array(
    z.object({
      maand: z.string().regex(/^\d{4}-\d{2}-01$/),
      categorie: z.string(),
      dienst: z.string().nullable(),
      status: z.enum(aanvraagStatussen),
      verdacht: z.boolean(),
      grote_klus: z.boolean(),
      reactie: z.enum([
        "op-tijd",
        "te-laat",
        "te-laat-zonder",
        "binnen-termijn",
      ]),
      reactie_werktijd_minuten: z.number().int().nonnegative().nullable(),
    }),
  ),
  klikken: z.array(
    z.object({
      dag: z.string(),
      soort: z.enum(klikSoorten),
      plek: z.enum(klikPlekken),
      aantal: z.number().int().nonnegative(),
    }),
  ),
});

export interface VastlegGegevens {
  aanvragen: CijferAanvraag[];
  reacties: CijferReactie[];
  bijdragen: CijferBijdrage[];
  klikken: KlikRij[];
}

/**
 * Alles wat de vastlegging nodig heeft, in één statement en dus één
 * momentopname (cijfer_gegevens in supabase/migrations): de aanvragen, de
 * reacties, de bijdragen van verwijderde aanvragen en de klikken. Zo telt
 * een aanvraag die net op verzoek wordt verwijderd precies één keer mee:
 * als rij of als bijdrage. Alleen met de geheime sleutel; `undefined` bij
 * een fout.
 */
export async function haalVastlegGegevens(
  client: SupabaseClient,
  periode: Periode,
): Promise<VastlegGegevens | undefined> {
  const { data, error } = await client.rpc("cijfer_gegevens", {
    van: `${periode.van}-01`,
    tot: `${periode.tot}-01`,
    acties: [...reactieActies],
  });
  if (error) {
    console.error(`Beheer: cijfers ophalen mislukte (${error.message}).`);
    return undefined;
  }
  const gegevens = vastlegSchema.safeParse(data);
  if (!gegevens.success) {
    console.error("Beheer: cijfers ophalen gaf een onverwacht antwoord.");
    return undefined;
  }
  return gegevens.data;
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
      .select(`${maandcijferKolommen}, bevroren`)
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

/** Alleen de maanden vanaf `start` (zonder start: geen). */
export function maandenVanaf(
  maanden: readonly string[],
  start: string | undefined,
): string[] {
  return start === undefined ? [] : maanden.filter((maand) => maand >= start);
}

/**
 * De vroegste maand (JJJJ-MM) van de momenten (tijdstip, dag of maand), of
 * `undefined` zonder momenten.
 */
export function vroegsteMaand(momenten: {
  ontvangen?: string | undefined;
  dag?: string | undefined;
  maand?: string | undefined;
}): string | undefined {
  const maanden = [
    momenten.ontvangen === undefined ? undefined : maandVan(momenten.ontvangen),
    momenten.dag?.slice(0, 7),
    momenten.maand?.slice(0, 7),
  ].filter((maand): maand is string => maand !== undefined);
  return maanden.length === 0 ? undefined : maanden.sort()[0];
}

export type StartMaand =
  { soort: "gelukt"; maand: string | undefined } | { soort: "mislukt" };

/**
 * De maand waarin de cijfers beginnen: die van de eerste aanvraag (ook
 * spam), de eerste klik of de eerste vastgelegde maand met aanvragen.
 * Maanden daarvóór hebben geen gegevens (vóór de livegang), geen nullen.
 * `maand` is `undefined` als er nog niets is. Werkt met de sessie van een
 * beheerder en met de geheime sleutel.
 */
export async function haalStartMaand(
  client: SupabaseClient,
): Promise<StartMaand> {
  const [aanvraag, klik, vastgelegd] = await Promise.all([
    client
      .from("aanvragen")
      .select("ontvangen")
      .order("ontvangen", { ascending: true })
      .limit(1)
      .returns<{ ontvangen: string }[]>(),
    client
      .from("klik_tellingen")
      .select("dag")
      .order("dag", { ascending: true })
      .limit(1)
      .returns<{ dag: string }[]>(),
    client
      .from("maandcijfers")
      .select("maand")
      .or("aanvragen.gt.0,spam.gt.0")
      .order("maand", { ascending: true })
      .limit(1)
      .returns<{ maand: string }[]>(),
  ]);
  const fout = aanvraag.error ?? klik.error ?? vastgelegd.error;
  if (fout) {
    console.error(
      `Beheer: begin van de cijfers opvragen mislukte (${fout.message}).`,
    );
    return { soort: "mislukt" };
  }
  return {
    soort: "gelukt",
    maand: vroegsteMaand({
      ontvangen: aanvraag.data?.[0]?.ontvangen,
      dag: klik.data?.[0]?.dag,
      maand: vastgelegd.data?.[0]?.maand,
    }),
  };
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
