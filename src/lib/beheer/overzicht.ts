/**
 * Het overzicht op /beheer/cijfers: live cijfers voor de maanden waarvan
 * alle aanvragen er nog zijn, en vastgelegde maandtotalen (maandcijfers)
 * voor de maanden daarvoor. Alles met de sessie-client van de beheerder.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  berekenCijfers,
  berekenKlikken,
  maandenTussen,
  type CijferAanvraag,
  type CijferReactie,
  type Cijfers,
  type KlikCijfers,
  type KlikRij,
  type MaandCijfer,
  type Periode,
} from "@/lib/beheer/cijfers";
import { haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import {
  haalMaandcijfers,
  klikRijenUit,
  splitsPeriode,
  uitMaandcijferRij,
  type MaandcijferRij,
} from "@/lib/beheer/maandcijfers";

export interface MaandRegel {
  maand: string;
  /** live: uit de aanvragen; vastgelegd: uit maandcijfers; ontbreekt: geen van beide. */
  bron: "live" | "vastgelegd" | "ontbreekt";
  cijfer?: MaandCijfer;
}

export interface Overzicht {
  maanden: MaandRegel[];
  totaal: { aanvragen: number; groteKlussen: number; spam: number };
  /** De cijfers per aanvraag (dienst, status, reactie): alleen live. */
  live?: { periode: Periode; cijfers: Cijfers };
  klikken: KlikCijfers;
}

/** Zet live gegevens en vastgelegde maanden samen tot één overzicht. */
export function combineerOverzicht(invoer: {
  periode: Periode;
  nu: Date;
  live?: {
    periode: Periode;
    aanvragen: readonly CijferAanvraag[];
    reacties: readonly CijferReactie[];
    klikken: readonly KlikRij[];
  };
  opgeslagen: readonly MaandcijferRij[];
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
      const { maand } = uitMaandcijferRij(rij);
      return [maand.maand, maand];
    }),
  );
  const maanden: MaandRegel[] = maandenTussen(
    invoer.periode.van,
    invoer.periode.tot,
  ).map((maand) => {
    const liveMaand = liveMaanden.get(maand);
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
  const klikken = berekenKlikken(
    [
      ...(invoer.live?.klikken ?? []),
      ...klikRijenUit(
        invoer.opgeslagen.filter(
          (rij) => !liveMaanden.has(rij.maand.slice(0, 7)),
        ),
      ),
    ],
    maandenTussen(invoer.periode.van, invoer.periode.tot),
  );
  return { maanden, totaal, ...(live ? { live } : {}), klikken };
}

/** Haalt alles voor de pagina op; `undefined` als iets mislukt. */
export async function haalOverzicht(
  client: SupabaseClient,
  periode: Periode,
  nu: Date,
): Promise<Overzicht | undefined> {
  const { oud, live } = splitsPeriode(periode, nu);
  const [liveGegevens, opgeslagen] = await Promise.all([
    live ? haalCijferGegevens(client, live) : undefined,
    oud ? haalMaandcijfers(client, oud.van, oud.tot) : undefined,
  ]);
  if (liveGegevens?.soort === "mislukt" || opgeslagen?.soort === "mislukt") {
    return undefined;
  }
  return combineerOverzicht({
    periode,
    nu,
    ...(live && liveGegevens
      ? {
          live: {
            periode: live,
            aanvragen: liveGegevens.aanvragen,
            reacties: liveGegevens.reacties,
            klikken: liveGegevens.klikken,
          },
        }
      : {}),
    opgeslagen: opgeslagen?.rijen ?? [],
  });
}
