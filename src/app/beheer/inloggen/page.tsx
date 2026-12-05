import type { Metadata } from "next";

import { titelMetMelding } from "@/lib/beheer/meldingen";
import Link from "next/link";
import { connection } from "next/server";

import { InlogFormulier } from "@/components/beheer/formulieren";
import { PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import {
  beheerPaden,
  veiligVolgende,
  type MetZoekParams,
} from "@/lib/beheer/paden";
import { authInstellingen } from "@/lib/beheer/supabase";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Inloggen", (await searchParams).melding) };
}

export default async function InloggenPagina({ searchParams }: MetZoekParams) {
  await connection();
  if (authInstellingen() === undefined) return <NietIngesteld />;

  const params = await searchParams;
  return (
    <BeheerPagina
      titel="Inloggen"
      intro="Alleen voor beheerders van SignUp Reclame. Na je wachtwoord vraagt het beheer de code uit je code-app."
    >
      <BeheerVlak>
        <PaginaMelding code={params.melding} />
        <InlogFormulier volgende={veiligVolgende(params.volgende)} />
        <p>
          <Link
            href={beheerPaden.wachtwoordVergeten}
            className="font-semibold text-blauw underline decoration-2 underline-offset-4 hover:text-navy"
          >
            Wachtwoord vergeten?
          </Link>
        </p>
      </BeheerVlak>
    </BeheerPagina>
  );
}
