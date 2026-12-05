import type { Metadata } from "next";
import { connection } from "next/server";

import { Mislukt } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { bevestigSchema } from "@/lib/beheer/schemas";
import { authInstellingen } from "@/lib/beheer/supabase";

export const metadata: Metadata = {
  title: "Link uit je mail",
  // De link bevat een eenmalige code: alleen naar de eigen site in de
  // Referer. (Niet no-referrer: dan stuurt de browser "Origin: null" mee en
  // weigert de route handler het formulier.)
  referrer: "same-origin",
};

const titels = {
  invite: "Uitnodiging accepteren",
  recovery: "Nieuw wachtwoord instellen",
} as const;

/**
 * De link uit een uitnodigings- of herstelmail komt hier binnen. Deze pagina
 * doet zelf nog niets: pas de knop (een POST naar de route handler
 * ./controle) gebruikt de link. Zo maakt een virusscanner of
 * voorbeeldweergave die de link opent hem niet onbruikbaar.
 */
export default async function BevestigenPagina({
  searchParams,
}: MetZoekParams) {
  await connection();
  if (authInstellingen() === undefined) return <NietIngesteld />;

  const link = bevestigSchema.safeParse(await searchParams);
  if (!link.success) {
    return (
      <BeheerPagina titel="Deze link werkt niet">
        <BeheerVlak>
          <Mislukt>
            De link is onvolledig of ongeldig. Kopieer hem in zijn geheel uit de
            mail, of vraag een nieuwe aan.
          </Mislukt>
          <div className="flex flex-wrap gap-3">
            <Knop href={beheerPaden.wachtwoordVergeten}>
              Nieuwe link aanvragen
            </Knop>
            <Knop href={beheerPaden.inloggen} variant="secundair">
              Naar inloggen
            </Knop>
          </div>
        </BeheerVlak>
      </BeheerPagina>
    );
  }

  return (
    <BeheerPagina
      titel={titels[link.data.type]}
      intro={
        link.data.type === "invite"
          ? "Je bent uitgenodigd voor het beheer van SignUp Reclame. Ga verder om een wachtwoord te kiezen en een code-app te koppelen."
          : "Ga verder om een nieuw wachtwoord in te stellen. Daarvoor vraagt het beheer eerst de code uit je code-app."
      }
    >
      <BeheerVlak>
        <form
          method="post"
          action={beheerPaden.bevestigenControle}
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="token_hash" value={link.data.token_hash} />
          <input type="hidden" name="type" value={link.data.type} />
          <div>
            <Knop type="submit">Verder</Knop>
          </div>
        </form>
      </BeheerVlak>
    </BeheerPagina>
  );
}
