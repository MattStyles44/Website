import type { Metadata } from "next";

import { titelMetMelding, veldFout } from "@/lib/beheer/meldingen";

import {
  BeheerderActies,
  UitnodigFormulier,
} from "@/components/beheer/formulieren";
import { Mislukt, PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { lijstBeheerders } from "@/lib/beheer/beheerders";
import { beheerPaden, type MetZoekParams } from "@/lib/beheer/paden";
import { paginaToegang } from "@/lib/beheer/sessie";
import { rolNamen } from "@/lib/beheer/toegang";

export async function generateMetadata({
  searchParams,
}: MetZoekParams): Promise<Metadata> {
  return { title: titelMetMelding("Beheerders", (await searchParams).melding) };
}

/** Alleen voor een eigenaar: wie het beheer mag gebruiken. */
export default async function BeheerdersPagina({
  searchParams,
}: MetZoekParams) {
  const toegang = await paginaToegang(beheerPaden.beheerders, "eigenaar");
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort === "geweigerd") return <Geweigerd email={toegang.email} />;
  if (toegang.soort === "alleen-eigenaar") {
    return (
      <BeheerPagina
        titel="Alleen voor eigenaren"
        intro="Beheerders uitnodigen en wijzigen kan alleen een eigenaar."
      >
        <div>
          <Knop href={beheerPaden.start} variant="secundair">
            Terug naar de start
          </Knop>
        </div>
      </BeheerPagina>
    );
  }

  const lijst = await lijstBeheerders(toegang.client);
  const { melding } = await searchParams;
  return (
    <BeheerPagina
      titel="Beheerders"
      intro="Wie het beheer mag gebruiken. Er blijft altijd minstens één actieve eigenaar."
    >
      <PaginaMelding code={melding} />
      <BeheerVlak label="Huidige beheerders">
        <h2 className="text-2xl">Huidige beheerders</h2>
        {"fout" in lijst ? (
          <Mislukt>De beheerders konden niet worden opgehaald.</Mislukt>
        ) : (
          <ul className="flex flex-col divide-y-2 divide-vlak">
            {lijst.waarde.map((regel) => (
              <li
                key={regel.user_id}
                className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0"
              >
                <p>
                  <strong>{regel.naam}</strong>
                  {regel.user_id === toegang.beheerder.gebruikerId
                    ? " (jij)"
                    : null}
                  <br />
                  {rolNamen[regel.rol]} ·{" "}
                  {regel.actief ? "Actief" : "Gedeactiveerd"}
                </p>
                <BeheerderActies
                  gebruiker={regel.user_id}
                  naam={regel.naam}
                  rol={regel.rol}
                  actief={regel.actief}
                  eigen={regel.user_id === toegang.beheerder.gebruikerId}
                />
              </li>
            ))}
          </ul>
        )}
      </BeheerVlak>
      <BeheerVlak label="Beheerder uitnodigen">
        <h2 className="text-2xl">Beheerder uitnodigen</h2>
        <p>
          De persoon krijgt een mail met een link. Daarmee kiest die een
          wachtwoord en koppelt een code-app.
        </p>
        <UitnodigFormulier
          fouten={{
            naam: veldFout(melding, "naam"),
            email: veldFout(melding, "email"),
            rol: veldFout(melding, "rol"),
          }}
        />
      </BeheerVlak>
      <div>
        <Knop href={beheerPaden.start} variant="secundair">
          Terug naar de start
        </Knop>
      </div>
    </BeheerPagina>
  );
}
