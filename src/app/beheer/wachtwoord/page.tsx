import type { Metadata } from "next";

import { titelMetMelding, veldFout } from "@/lib/beheer/meldingen";

import { WachtwoordFormulier } from "@/components/beheer/formulieren";
import { PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { stapToegang } from "@/lib/beheer/sessie";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Wachtwoord", (await searchParams).melding) };
}

/**
 * Een wachtwoord instellen (na een uitnodiging, nog zonder code-app) of
 * wijzigen en herstellen (met code-app: eerst de code, zie besluitVoorPad).
 */
export default async function WachtwoordPagina({
  searchParams,
}: MetZoekParams) {
  const toegang = await stapToegang(beheerPaden.wachtwoord);
  if (toegang === undefined) return <NietIngesteld />;
  const { sessie } = toegang;
  const { melding } = await searchParams;

  return (
    <BeheerPagina
      titel={sessie.heeftCodeApp ? "Nieuw wachtwoord" : "Kies een wachtwoord"}
      intro={
        sessie.heeftCodeApp
          ? "Kies een nieuw wachtwoord voor je account."
          : "Kies een wachtwoord voor je account. Daarna koppel je een code-app."
      }
    >
      <BeheerVlak>
        <PaginaMelding code={melding} />
        {sessie.email ? (
          <p>
            Account: <strong>{sessie.email}</strong>
          </p>
        ) : null}
        <WachtwoordFormulier
          email={sessie.email}
          fouten={{
            wachtwoord: veldFout(melding, "wachtwoord"),
            herhaling: veldFout(melding, "herhaling"),
          }}
        />
      </BeheerVlak>
    </BeheerPagina>
  );
}
