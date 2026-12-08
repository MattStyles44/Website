/**
 * De rijen voor de cijfers ophalen, met de client van de ingelogde beheerder
 * (zijn JWT, uit paginaToegang of actieBeheerder): de toegangsregels van de
 * database gelden dus (actieve beheerder, MFA, sessie hooguit 12 uur). Nooit
 * met de geheime sleutel.
 *
 * Alleen de kolommen die de berekening nodig heeft: geen naam, e-mail,
 * telefoon, plaats of toelichting. Het rekenen zelf gebeurt in cijfers.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  cijferAanvraagKolommen,
  cijferReactieKolommen,
  klikKolommen,
  maandBegin,
  maandEinde,
  maandPlus,
  reactieActies,
  type CijferAanvraag,
  type CijferReactie,
  type KlikRij,
  type Periode,
} from "@/lib/beheer/cijfers";

/** PostgREST geeft hooguit zoveel rijen per verzoek (max_rows). */
export const blokGrootte = 1000;
/** Veiligheidsgrens: meer blokken dan dit halen we niet op. */
const maxBlokken = 50;

interface Blok<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/** Haalt alle rijen op in blokken van `blokGrootte`, of `undefined` bij een fout. */
export async function alleRijen<T>(
  blok: (van: number, tot: number) => PromiseLike<Blok<T>>,
): Promise<T[] | undefined> {
  const rijen: T[] = [];
  for (let index = 0; index < maxBlokken; index += 1) {
    const van = index * blokGrootte;
    const { data, error } = await blok(van, van + blokGrootte - 1);
    if (error || data === null) {
      console.error(
        `Beheer: cijfers ophalen mislukte (${error?.message ?? "geen gegevens"}).`,
      );
      return undefined;
    }
    rijen.push(...data);
    if (data.length < blokGrootte) return rijen;
  }
  console.error("Beheer: cijfers ophalen gestopt, te veel rijen.");
  return undefined;
}

/**
 * De klikken op WhatsApp en telefoon in de periode, uit klik_tellingen. Die
 * tabel heeft geen bewaartermijn (er staat niets persoonlijks in), dus de
 * klikken komen voor elke maand live uit de tellingen.
 */
export function haalKlikRijen(
  client: SupabaseClient,
  periode: Periode,
): Promise<KlikRij[] | undefined> {
  return alleRijen<KlikRij>((van, tot) =>
    client
      .from("klik_tellingen")
      .select(klikKolommen)
      .gte("dag", `${periode.van}-01`)
      .lt("dag", `${maandPlus(periode.tot, 1)}-01`)
      .order("dag", { ascending: true })
      .order("soort", { ascending: true })
      .order("plek", { ascending: true })
      .range(van, tot)
      .returns<KlikRij[]>(),
  );
}

export type CijferGegevens =
  | {
      soort: "gelukt";
      aanvragen: CijferAanvraag[];
      reacties: CijferReactie[];
      klikken: KlikRij[];
    }
  | { soort: "mislukt" };

/**
 * De aanvragen die in de periode (maanden in Nederlandse tijd) zijn
 * ontvangen, ook spam, en de logregels van beheerders die als reactie
 * tellen (statuswijziging of notitie, met een `wie`) vanaf het begin van de
 * periode. Plus de klikken op WhatsApp en telefoon in de periode.
 */
export async function haalCijferGegevens(
  client: SupabaseClient,
  periode: Periode,
): Promise<CijferGegevens> {
  const begin = maandBegin(periode.van).toISOString();
  const einde = maandEinde(periode.tot).toISOString();
  const [aanvragen, reacties, klikken] = await Promise.all([
    alleRijen<CijferAanvraag>((van, tot) =>
      client
        .from("aanvragen")
        .select(cijferAanvraagKolommen)
        .gte("ontvangen", begin)
        .lt("ontvangen", einde)
        .order("ontvangen", { ascending: true })
        .order("id", { ascending: true })
        .range(van, tot)
        .returns<CijferAanvraag[]>(),
    ),
    alleRijen<CijferReactie>((van, tot) =>
      client
        .from("logboek")
        .select(cijferReactieKolommen)
        .in("actie", [...reactieActies])
        .not("wie", "is", null)
        .not("aanvraag_id", "is", null)
        .gte("tijd", begin)
        .order("id", { ascending: true })
        .range(van, tot)
        .returns<CijferReactie[]>(),
    ),
    haalKlikRijen(client, periode),
  ]);
  if (
    aanvragen === undefined ||
    reacties === undefined ||
    klikken === undefined
  ) {
    return { soort: "mislukt" };
  }
  return { soort: "gelukt", aanvragen, reacties, klikken };
}
