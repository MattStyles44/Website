import type { Metadata } from "next";
import Link from "next/link";

import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { Label } from "@/components/beheer/aanvragen";
import { beheerHulp, type HulpBlok } from "@/content/beheer-hulp";
import { beheerPaden } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";

export const metadata: Metadata = { title: beheerHulp.titel };

const linkKlassen =
  "font-semibold text-blauw underline decoration-2 underline-offset-4 hover:text-navy";

function Blok({ blok }: { blok: HulpBlok }) {
  switch (blok.soort) {
    case "tekst":
      return <p>{blok.tekst}</p>;
    case "stappen":
      return (
        <ol className="flex list-decimal flex-col gap-2 pl-6">
          {blok.stappen.map((stap) => (
            <li key={stap}>{stap}</li>
          ))}
        </ol>
      );
    case "lijst":
      return (
        <ul className="flex list-disc flex-col gap-2 pl-6">
          {blok.punten.map((punt) => (
            <li key={punt}>{punt}</li>
          ))}
        </ul>
      );
  }
}

/**
 * De handleiding van het beheer, voor elke ingelogde beheerder (dezelfde
 * toegang als de andere pagina's: paginaToegang, en via de proxy
 * Cache-Control: private, no-store). De tekst staat in
 * src/content/beheer-hulp.ts. Leest geen aanvragen of andere gegevens.
 */
export default async function HulpPagina() {
  const toegang = await paginaToegang(beheerPaden.hulp);
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort !== "beheerder") {
    return (
      <Geweigerd
        email={toegang.soort === "geweigerd" ? toegang.email : undefined}
      />
    );
  }

  return (
    <BeheerPagina
      titel={beheerHulp.titel}
      navigatie="hulp"
      intro={<p>{beheerHulp.intro}</p>}
    >
      <nav aria-label="Inhoud van de hulp">
        <h2 className="mb-3 text-2xl">Inhoud</h2>
        <ul className="flex flex-col gap-2">
          {beheerHulp.onderdelen.map((onderdeel) => (
            <li key={onderdeel.id}>
              <a href={`#${onderdeel.id}`} className={linkKlassen}>
                {onderdeel.titel}
              </a>
              {"alleenEigenaar" in onderdeel && onderdeel.alleenEigenaar ? (
                <span className="text-inkt-zacht"> (eigenaar)</span>
              ) : null}
            </li>
          ))}
        </ul>
      </nav>
      {beheerHulp.onderdelen.map((onderdeel) => (
        <div key={onderdeel.id} id={onderdeel.id} className="scroll-mt-6">
          <BeheerVlak label={onderdeel.titel}>
            <div className="flex flex-col gap-2">
              <h2 className="text-2xl">{onderdeel.titel}</h2>
              {"alleenEigenaar" in onderdeel && onderdeel.alleenEigenaar ? (
                <p>
                  <Label toon="sterk">Alleen voor een eigenaar</Label>
                </p>
              ) : null}
            </div>
            <div className="flex max-w-[65ch] flex-col gap-4">
              {onderdeel.blokken.map((blok, index) => (
                <Blok key={index} blok={blok} />
              ))}
            </div>
            {"link" in onderdeel ? (
              <p>
                <Link href={onderdeel.link.href} className={linkKlassen}>
                  {onderdeel.link.tekst}
                </Link>
              </p>
            ) : null}
          </BeheerVlak>
        </div>
      ))}
    </BeheerPagina>
  );
}
