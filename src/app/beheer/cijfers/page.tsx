import type { Metadata } from "next";

import {
  DienstTabel,
  KlikOverzicht,
  MaandTabel,
  PeriodeFormulier,
  ReactieOverzicht,
  StatusTabel,
} from "@/components/beheer/cijfers";
import { Mislukt, PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { knopKlassen } from "@/components/ui";
import {
  berekenCijfers,
  berekenKlikken,
  doelPerMaand,
  kiesbareMaanden,
  leesPeriode,
  maandenTussen,
  maandNaam,
  periodeZoekParams,
} from "@/lib/beheer/cijfers";
import { haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import { titelMetMelding } from "@/lib/beheer/meldingen";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Cijfers", (await searchParams).melding) };
}

/**
 * Cijfers over de aanvragen: per maand tegenover het doel, per dienst,
 * status en conversie, en de reactietijd. Alleen lezen, per verzoek met de
 * sessie van de beheerder (RLS geldt); nooit uit een cache.
 */
export default async function CijfersPagina({ searchParams }: MetZoekParams) {
  const toegang = await paginaToegang(beheerPaden.cijfers);
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort !== "beheerder") {
    return (
      <Geweigerd
        email={toegang.soort === "geweigerd" ? toegang.email : undefined}
      />
    );
  }

  const zoekParams = await searchParams;
  const nu = new Date();
  const bereik = kiesbareMaanden(nu);
  const periode = leesPeriode(zoekParams, bereik);
  const gegevens = await haalCijferGegevens(toegang.client, periode);
  const maanden = maandenTussen(periode.van, periode.tot);
  const cijfers =
    gegevens.soort === "gelukt"
      ? berekenCijfers({
          aanvragen: gegevens.aanvragen,
          reacties: gegevens.reacties,
          maanden,
          nu,
        })
      : undefined;
  const klikken =
    gegevens.soort === "gelukt"
      ? berekenKlikken(gegevens.klikken, maanden)
      : undefined;
  const periodeTekst =
    periode.van === periode.tot
      ? maandNaam(periode.van)
      : `${maandNaam(periode.van)} tot en met ${maandNaam(periode.tot)}`;

  return (
    <BeheerPagina
      titel="Cijfers"
      navigatie="cijfers"
      breed
      intro={
        <p>
          Aanvragen per maand tegenover het doel van {doelPerMaand.min} tot{" "}
          {doelPerMaand.max} per maand. Verdachte aanvragen (spam) tellen niet
          mee. De cijfers gaan hooguit 12 maanden terug: na 12 maanden worden
          aanvragen verwijderd (bewaartermijn).
        </p>
      }
    >
      <PaginaMelding code={zoekParams.melding} />
      <BeheerVlak label="Periode">
        <h2 className="text-2xl">Periode</h2>
        <PeriodeFormulier periode={periode} bereik={bereik} />
      </BeheerVlak>
      {cijfers === undefined ? (
        <BeheerVlak label="Overzicht">
          <h2 className="text-2xl">Overzicht</h2>
          <Mislukt>
            De cijfers konden niet worden opgehaald. Laad de pagina opnieuw.
          </Mislukt>
        </BeheerVlak>
      ) : (
        <>
          <BeheerVlak label="Overzicht">
            <h2 className="text-2xl">Overzicht: {periodeTekst}</h2>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
              <dt className="font-semibold">Aanvragen</dt>
              <dd>{cijfers.totaal.aanvragen}</dd>
              <dt className="font-semibold">Grote klussen</dt>
              <dd>{cijfers.totaal.groteKlussen}</dd>
              <dt className="font-semibold">Verdacht als spam (apart)</dt>
              <dd>{cijfers.totaal.spam}</dd>
            </dl>
            <div className="flex flex-col gap-2">
              <div>
                <a
                  href={`${beheerPaden.cijfersExport}?${periodeZoekParams(periode)}`}
                  download
                  className={knopKlassen("secundair")}
                >
                  Download als CSV
                </a>
              </div>
              <p className="text-sm text-inkt-zacht">
                Per aanvraag de maand, dienst, grote klus, status en
                reactietijd. Zonder namen, contactgegevens of nummers. Voor
                Excel met Nederlandse instellingen.
              </p>
            </div>
          </BeheerVlak>
          {cijfers.totaal.aanvragen === 0 && cijfers.totaal.spam === 0 ? (
            <BeheerVlak label="Geen aanvragen">
              <h2 className="text-2xl">Geen aanvragen</h2>
              <p>
                Er zijn in deze periode geen aanvragen ontvangen. Kies een
                andere periode, of kijk later nog eens.
              </p>
            </BeheerVlak>
          ) : (
            <>
              <BeheerVlak label="Per maand">
                <h2 className="text-2xl">Per maand</h2>
                <MaandTabel maanden={cijfers.maanden} />
              </BeheerVlak>
              <BeheerVlak label="Per dienst">
                <h2 className="text-2xl">Per dienst</h2>
                {cijfers.diensten.length === 0 ? (
                  <p>Alleen spam in deze periode.</p>
                ) : (
                  <DienstTabel diensten={cijfers.diensten} />
                )}
              </BeheerVlak>
              <BeheerVlak label="Status en conversie">
                <h2 className="text-2xl">Status en conversie</h2>
                <StatusTabel cijfers={cijfers} />
              </BeheerVlak>
              <BeheerVlak label="Reactietijd">
                <h2 className="text-2xl">Reactie binnen 24 uur op werkdagen</h2>
                <ReactieOverzicht reactie={cijfers.reactie} />
              </BeheerVlak>
            </>
          )}
          {klikken === undefined ? null : (
            <BeheerVlak label="Klikken op WhatsApp en telefoon">
              <h2 className="text-2xl">Klikken op WhatsApp en telefoon</h2>
              <KlikOverzicht klikken={klikken} />
            </BeheerVlak>
          )}
        </>
      )}
    </BeheerPagina>
  );
}
