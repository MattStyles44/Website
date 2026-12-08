import type { Metadata } from "next";

import { titelMetMelding, veldFout } from "@/lib/beheer/meldingen";
import Link from "next/link";
import { connection } from "next/server";

import { HerstelFormulier } from "@/components/beheer/formulieren";
import { PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { authInstellingen } from "@/lib/beheer/supabase";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return {
    title: titelMetMelding("Wachtwoord vergeten", (await searchParams).melding),
  };
}

export default async function WachtwoordVergetenPagina({
  searchParams,
}: MetZoekParams) {
  await connection();
  if (authInstellingen() === undefined) return <NietIngesteld />;
  const { melding } = await searchParams;
  return (
    <BeheerPagina
      titel="Wachtwoord vergeten"
      intro="Vul je e-mailadres in. Je krijgt een mail met een link om een nieuw wachtwoord in te stellen. Daarna vraagt het beheer ook de code uit je code-app."
    >
      <BeheerVlak>
        <PaginaMelding code={melding} />
        {melding === "herstel-verstuurd" ? null : (
          <HerstelFormulier fout={veldFout(melding, "email")} />
        )}
        <p>
          <Link
            href={beheerPaden.inloggen}
            className="font-semibold text-blauw underline decoration-2 underline-offset-4 hover:text-navy"
          >
            Terug naar inloggen
          </Link>
        </p>
      </BeheerVlak>
    </BeheerPagina>
  );
}
