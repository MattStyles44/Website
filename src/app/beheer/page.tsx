import type { Metadata } from "next";
import Link from "next/link";

import { Mislukt, PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
  UitlogKnoppen,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { telAandacht, type Aandacht } from "@/lib/beheer/aanvragen";
import { lijstAdres } from "@/lib/beheer/filters";
import { titelMetMelding } from "@/lib/beheer/meldingen";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";
import { magBeheerdersBeheren, rolNamen } from "@/lib/beheer/toegang";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Start", (await searchParams).melding) };
}

function aantal(getal: number, een: string, meer: string): string {
  return getal === 1 ? `1 ${een}` : `${getal} ${meer}`;
}

/** Wat aandacht vraagt, met een link naar de lijst met dat filter. */
function aandachtRegels(aandacht: Aandacht): { tekst: string; href: string }[] {
  const lijst = beheerPaden.aanvragen;
  return [
    {
      tekst: aantal(aandacht.nieuw, "nieuwe aanvraag", "nieuwe aanvragen"),
      href: lijstAdres(lijst, { status: "nieuw" }),
    },
    ...(aandacht.mailMislukt > 0
      ? [
          {
            tekst: aantal(
              aandacht.mailMislukt,
              "aanvraag waarvan de mail niet aankwam",
              "aanvragen waarvan de mail niet aankwam",
            ),
            href: lijstAdres(lijst, { mail: true, spam: "alle" }),
          },
        ]
      : []),
    ...(aandacht.verdacht > 0
      ? [
          {
            tekst: aantal(
              aandacht.verdacht,
              "nieuwe aanvraag verdacht als spam",
              "nieuwe aanvragen verdacht als spam",
            ),
            href: lijstAdres(lijst, { status: "nieuw", spam: "alleen" }),
          },
        ]
      : []),
  ];
}

export default async function BeheerStart({ searchParams }: MetZoekParams) {
  const toegang = await paginaToegang(beheerPaden.start);
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort !== "beheerder") {
    return (
      <Geweigerd
        email={toegang.soort === "geweigerd" ? toegang.email : undefined}
      />
    );
  }
  const { beheerder } = toegang;
  const { melding } = await searchParams;
  const aandacht = await telAandacht(toegang.client);

  return (
    <BeheerPagina titel={`Welkom, ${beheerder.naam}`} navigatie="start">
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
        {aandacht === undefined ? (
          <Mislukt>Het aantal aanvragen kon niet worden opgehaald.</Mislukt>
        ) : (
          <ul className="flex flex-col gap-2">
            {aandachtRegels(aandacht).map((regel) => (
              <li key={regel.href}>
                <Link
                  href={regel.href}
                  className="font-semibold text-blauw underline decoration-2 underline-offset-4 hover:text-navy"
                >
                  {regel.tekst}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Knop href={beheerPaden.aanvragen}>Alle aanvragen</Knop>
        </div>
      </BeheerVlak>
      <BeheerVlak label="Cijfers">
        <h2 className="text-2xl">Cijfers</h2>
        <p>
          Aanvragen per maand tegenover het doel, per dienst, de conversie en
          hoe vaak de reactie binnen 24 uur op werkdagen lukt.
        </p>
        <div>
          <Knop href={beheerPaden.cijfers} variant="secundair">
            Bekijk de cijfers
          </Knop>
        </div>
      </BeheerVlak>
      <UitlogKnoppen overal />
    </BeheerPagina>
  );
}
