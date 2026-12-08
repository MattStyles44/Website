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
  doelPerMaand,
  kiesbareMaanden,
  leesPeriode,
  maandNaam,
  periodeZoekParams,
  type Periode,
} from "@/lib/beheer/cijfers";
import { eersteLiveMaand, haalStartMaand } from "@/lib/beheer/maandcijfers";
import { getalTekst } from "@/lib/beheer/cijfer-weergave";
import { titelMetMelding } from "@/lib/beheer/meldingen";
import { haalOverzicht } from "@/lib/beheer/overzicht";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Cijfers", (await searchParams).melding) };
}

function periodeTekst(periode: Periode): string {
  return periode.van === periode.tot
    ? maandNaam(periode.van)
    : `${maandNaam(periode.van)} tot en met ${maandNaam(periode.tot)}`;
}

/**
 * Cijfers over de aanvragen: per maand tegenover het doel, per dienst,
 * status en conversie, de reactietijd en de klikken op WhatsApp en telefoon.
 * Alleen lezen, per verzoek met de sessie van de beheerder (RLS geldt);
 * nooit uit een cache. Maanden van vóór de bewaartermijn komen uit de
 * vastgelegde maandcijfers; maanden van vóór de eerste aanvraag of klik
 * hebben geen gegevens.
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
  const eersteLive = eersteLiveMaand(nu);
  const start = await haalStartMaand(toegang.client);
  const startMaand = start.soort === "gelukt" ? start.maand : undefined;
  const bereik = kiesbareMaanden(
    nu,
    startMaand !== undefined && startMaand < eersteLive
      ? startMaand
      : eersteLive,
  );
  const periode = leesPeriode(zoekParams, bereik);
  const overzicht =
    start.soort === "mislukt"
      ? undefined
      : await haalOverzicht(toegang.client, periode, nu, startMaand);
  const live = overzicht?.live;

  return (
    <BeheerPagina
      titel="Cijfers"
      navigatie="cijfers"
      breed
      intro={
        <p>
          Aanvragen per maand tegenover het doel van {doelPerMaand.min} tot{" "}
          {doelPerMaand.max} per maand. Verdachte aanvragen (spam) tellen niet
          mee. Aanvragen worden na 12 maanden verwijderd (bewaartermijn); van
          oudere maanden zijn alleen de vastgelegde maandtotalen er nog.
        </p>
      }
    >
      <PaginaMelding code={zoekParams.melding} />
      <BeheerVlak label="Periode">
        <h2 className="text-2xl">Periode</h2>
        <PeriodeFormulier periode={periode} bereik={bereik} />
      </BeheerVlak>
      {overzicht === undefined ? (
        <BeheerVlak label="Overzicht">
          <h2 className="text-2xl">Overzicht</h2>
          <Mislukt>
            De cijfers konden niet worden opgehaald. Laad de pagina opnieuw.
          </Mislukt>
        </BeheerVlak>
      ) : (
        <>
          <BeheerVlak label="Overzicht">
            <h2 className="text-2xl">Overzicht: {periodeTekst(periode)}</h2>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
              <dt className="font-semibold">Aanvragen</dt>
              <dd>{getalTekst(overzicht.totaal.aanvragen)}</dd>
              <dt className="font-semibold">Grote klussen</dt>
              <dd>{getalTekst(overzicht.totaal.groteKlussen)}</dd>
              <dt className="font-semibold">Verdacht als spam (apart)</dt>
              <dd>{getalTekst(overzicht.totaal.spam)}</dd>
            </dl>
            {live === undefined ? null : (
              <div className="flex flex-col gap-2">
                <div>
                  <a
                    href={`${beheerPaden.cijfersExport}?${periodeZoekParams(live.periode)}`}
                    download
                    className={knopKlassen("secundair")}
                  >
                    Download als CSV
                  </a>
                </div>
                <p className="text-sm text-inkt-zacht">
                  Per aanvraag de maand, dienst, grote klus, status en
                  reactietijd in hele werkuren, voor{" "}
                  {periodeTekst(live.periode)}. Zonder namen, contactgegevens,
                  nummers of tijdstippen, en niet op volgorde van binnenkomst.
                  Behandel het bestand toch als vertrouwelijk: in een rustige
                  maand is een regel soms nog aan een klant te koppelen. Voor
                  Excel met Nederlandse instellingen.
                </p>
              </div>
            )}
          </BeheerVlak>
          <BeheerVlak label="Per maand">
            <h2 className="text-2xl">Per maand</h2>
            {overzicht.totaal.aanvragen === 0 && overzicht.totaal.spam === 0 ? (
              <p>
                Er zijn in deze periode geen aanvragen ontvangen. Kies een
                andere periode, of kijk later nog eens.
              </p>
            ) : (
              <MaandTabel maanden={overzicht.maanden} />
            )}
          </BeheerVlak>
          {live === undefined ? (
            <BeheerVlak label="Per aanvraag">
              <h2 className="text-2xl">Diensten, status en reactietijd</h2>
              <p>
                Deze periode ligt helemaal vóór de bewaartermijn. Van die
                maanden zijn alleen de totalen per maand vastgelegd.
              </p>
            </BeheerVlak>
          ) : live.cijfers.totaal.aanvragen === 0 ? null : (
            <>
              {live.periode.van === periode.van ? null : (
                <p className="text-inkt-zacht">
                  Diensten, status en reactietijd gaan over{" "}
                  {periodeTekst(live.periode)}: van eerdere maanden zijn alleen
                  de totalen per maand vastgelegd.
                </p>
              )}
              <BeheerVlak label="Per dienst">
                <h2 className="text-2xl">Per dienst</h2>
                <DienstTabel diensten={live.cijfers.diensten} />
              </BeheerVlak>
              <BeheerVlak label="Status en conversie">
                <h2 className="text-2xl">Status en conversie</h2>
                <StatusTabel cijfers={live.cijfers} />
              </BeheerVlak>
              <BeheerVlak label="Reactietijd">
                <h2 className="text-2xl">Reactie binnen 24 uur op werkdagen</h2>
                <ReactieOverzicht reactie={live.cijfers.reactie} />
              </BeheerVlak>
            </>
          )}
          <BeheerVlak label="Klikken op WhatsApp en telefoon">
            <h2 className="text-2xl">Klikken op WhatsApp en telefoon</h2>
            <KlikOverzicht
              klikken={overzicht.klikken}
              start={overzicht.start}
            />
          </BeheerVlak>
        </>
      )}
    </BeheerPagina>
  );
}
