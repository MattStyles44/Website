import type { Metadata } from "next";

import { OfferteCta } from "@/components/offerte-cta";
import { Intro, PaginaKop } from "@/components/pagina-kop";
import { Sectie } from "@/components/ui";
import { paginaMetadata, paginas } from "@/content/paginas";
import { privacyVerklaring } from "@/content/privacy";

export const metadata: Metadata = paginaMetadata(paginas.privacy);

/** "2026-12-09" als "9 december 2026". */
function datumTekst(datum: string): string {
  return new Intl.DateTimeFormat("nl-NL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${datum}T00:00:00Z`));
}

/** De privacyverklaring; de tekst staat in src/content/privacy.ts. */
export default function PrivacyPage() {
  const { intro, blokken, bijgewerkt } = privacyVerklaring;
  return (
    <>
      <PaginaKop titel={paginas.privacy.titel}>
        <Intro>{intro}</Intro>
        <p className="text-inkt-zacht">
          Laatst bijgewerkt op{" "}
          <time dateTime={bijgewerkt}>{datumTekst(bijgewerkt)}</time>.
        </p>
      </PaginaKop>

      <Sectie aria-label="Privacyverklaring">
        <div className="flex max-w-[70ch] flex-col gap-12">
          {blokken.map((blok) => (
            <section
              key={blok.id}
              aria-labelledby={`${blok.id}-kop`}
              className="flex flex-col gap-4"
            >
              <h2
                id={`${blok.id}-kop`}
                className="text-2xl leading-kop text-pretty sm:text-3xl"
              >
                {blok.titel}
              </h2>
              {blok.alineas?.map((alinea) => (
                <p key={alinea}>{alinea}</p>
              ))}
              {blok.lijst !== undefined ? (
                <ul className="flex list-disc flex-col gap-2 pl-6">
                  {blok.lijst.map((regel) => (
                    <li key={regel} className="break-words">
                      {regel}
                    </li>
                  ))}
                </ul>
              ) : null}
              {blok.slot?.map((alinea) => (
                <p key={alinea}>{alinea}</p>
              ))}
            </section>
          ))}
        </div>
      </Sectie>
      <OfferteCta />
    </>
  );
}
