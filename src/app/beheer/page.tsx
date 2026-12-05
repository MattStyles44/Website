import type { Metadata } from "next";

import { titelMetMelding } from "@/lib/beheer/meldingen";

import { PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
  UitlogKnoppen,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";
import { magBeheerdersBeheren, rolNamen } from "@/lib/beheer/toegang";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Start", (await searchParams).melding) };
}

export default async function BeheerStart({ searchParams }: MetZoekParams) {
  const toegang = await paginaToegang(beheerPaden.start);
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort === "geweigerd") return <Geweigerd email={toegang.email} />;
  const { beheerder } = toegang;
  const { melding } = await searchParams;

  return (
    <BeheerPagina titel={`Welkom, ${beheerder.naam}`}>
      <PaginaMelding code={melding} />
      <BeheerVlak label="Je account">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Ingelogd als</dt>
          <dd className="break-all">{beheerder.email ?? beheerder.naam}</dd>
          <dt className="font-semibold">Rol</dt>
          <dd>{rolNamen[beheerder.rol]}</dd>
        </dl>
        <div className="flex flex-wrap gap-3">
          {magBeheerdersBeheren(beheerder.rol) ? (
            <Knop href={beheerPaden.beheerders}>Beheerders</Knop>
          ) : null}
          <Knop href={beheerPaden.wachtwoord} variant="secundair">
            Wachtwoord wijzigen
          </Knop>
        </div>
      </BeheerVlak>
      <BeheerVlak label="Aanvragen">
        <h2 className="text-2xl">Aanvragen</h2>
        <p>
          Hier komen de offerteaanvragen te staan. Tot die tijd komen ze binnen
          per mail.
        </p>
      </BeheerVlak>
      <UitlogKnoppen overal />
    </BeheerPagina>
  );
}
