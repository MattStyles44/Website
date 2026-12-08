import type { Metadata } from "next";

import {
  AanvraagLijst,
  FilterFormulier,
  Paginering,
} from "@/components/beheer/aanvragen";
import { Mislukt, PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { lijstAanvragen } from "@/lib/beheer/aanvragen";
import { heeftFilters, leesFilters, lijstAdres } from "@/lib/beheer/filters";
import { titelMetMelding } from "@/lib/beheer/meldingen";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Aanvragen", (await searchParams).melding) };
}

/**
 * Alle aanvragen, nieuwste eerst, met zoeken en filters in de URL. Per
 * verzoek opgehaald met de sessie van de beheerder: nooit uit een cache.
 */
export default async function AanvragenPagina({ searchParams }: MetZoekParams) {
  const toegang = await paginaToegang(beheerPaden.aanvragen);
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort !== "beheerder") {
    return (
      <Geweigerd
        email={toegang.soort === "geweigerd" ? toegang.email : undefined}
      />
    );
  }

  const zoekParams = await searchParams;
  const filters = leesFilters(zoekParams);
  const lijst = await lijstAanvragen(toegang.client, filters);
  const gefilterd = heeftFilters(filters);

  return (
    <BeheerPagina
      titel="Aanvragen"
      navigatie="aanvragen"
      intro="Nieuwste eerst. Verdachte aanvragen (spam) staan er standaard niet bij."
    >
      <PaginaMelding code={zoekParams.melding} />
      <BeheerVlak label="Zoeken en filteren">
        <h2 className="text-2xl">Zoeken en filteren</h2>
        <FilterFormulier filters={filters} />
      </BeheerVlak>
      <BeheerVlak label="Resultaten">
        {lijst.soort === "mislukt" ? (
          <>
            <h2 className="text-2xl">Resultaten</h2>
            <Mislukt>
              De aanvragen konden niet worden opgehaald. Laad de pagina opnieuw.
            </Mislukt>
          </>
        ) : lijst.soort === "buiten-bereik" ? (
          <>
            <h2 className="text-2xl">Resultaten</h2>
            <p>Deze pagina bestaat niet (meer).</p>
            <div>
              <Knop
                href={lijstAdres(beheerPaden.aanvragen, {
                  ...filters,
                  pagina: 1,
                })}
                variant="secundair"
              >
                Naar de eerste pagina
              </Knop>
            </div>
          </>
        ) : lijst.totaal === 0 ? (
          <>
            <h2 className="text-2xl">Resultaten</h2>
            {gefilterd ? (
              <>
                <p>Geen aanvragen gevonden bij deze zoekterm of filters.</p>
                <div>
                  <Knop href={beheerPaden.aanvragen} variant="secundair">
                    Filters wissen
                  </Knop>
                </div>
              </>
            ) : (
              <p>
                Er zijn nog geen aanvragen. Zodra iemand het offerteformulier
                invult, staat de aanvraag hier.
              </p>
            )}
          </>
        ) : (
          <>
            <h2 className="text-2xl">
              {lijst.totaal === 1 ? "1 aanvraag" : `${lijst.totaal} aanvragen`}
              {gefilterd ? " gevonden" : null}
            </h2>
            <AanvraagLijst regels={lijst.regels} />
            <Paginering filters={filters} totaal={lijst.totaal} />
          </>
        )}
      </BeheerVlak>
      <div>
        <Knop href={beheerPaden.start} variant="secundair">
          Terug naar de start
        </Knop>
      </div>
    </BeheerPagina>
  );
}
