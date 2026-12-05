import type { Metadata } from "next";
import { cookies } from "next/headers";

import {
  CodeFormulier,
  KoppelBevestig,
  KoppelStart,
} from "@/components/beheer/formulieren";
import { PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  NietIngesteld,
  UitlogKnoppen,
} from "@/components/beheer/omlijsting";
import {
  beheerPaden,
  veiligVolgende,
  type MetZoekParams,
} from "@/lib/beheer/paden";
import { koppelCookie } from "@/lib/beheer/beveiliging";
import { otpauthUri, qrDataUrl } from "@/lib/beheer/qr";
import { leesKoppeling } from "@/lib/beheer/schemas";
import { stapToegang } from "@/lib/beheer/sessie";

export const metadata: Metadata = { title: "Code-app" };

/**
 * De tweede stap. Zonder gekoppelde code-app: koppelen (eerste keer). Met:
 * de code invullen. Pas daarna (aal2) is er toegang tot het beheer.
 */
export default async function MfaPagina({ searchParams }: MetZoekParams) {
  const toegang = await stapToegang(beheerPaden.mfa);
  if (toegang === undefined) return <NietIngesteld />;
  const params = await searchParams;
  const volgende = veiligVolgende(params.volgende);
  const { client, sessie } = toegang;

  if (!sessie.heeftCodeApp) {
    // Een koppeling die net is gestart (cookie), als de factor nog van deze
    // gebruiker is en niet bevestigd.
    const koppeling = leesKoppeling(
      (await cookies()).get(koppelCookie(true).name)?.value,
    );
    const { data: factoren } = await client.auth.mfa.listFactors();
    const geldig =
      koppeling !== undefined &&
      (factoren?.all ?? []).some(
        (f) =>
          f.id === koppeling.factor &&
          f.factor_type === "totp" &&
          f.status === "unverified",
      );
    return (
      <BeheerPagina
        titel="Code-app koppelen"
        intro="Het beheer is beveiligd met een tweede stap: na je wachtwoord vul je een code in uit een app op je telefoon. Daarvoor koppel je nu eenmalig een code-app, zoals Google Authenticator, Microsoft Authenticator of de app van je wachtwoordbeheerder."
      >
        <BeheerVlak>
          <PaginaMelding code={params.melding} />
          {geldig ? (
            <KoppelBevestig
              volgende={volgende}
              geheim={koppeling.geheim}
              qr={await qrDataUrl(
                otpauthUri(sessie.email ?? "beheer", koppeling.geheim),
              )}
            />
          ) : (
            <KoppelStart volgende={volgende} />
          )}
        </BeheerVlak>
        <UitlogKnoppen />
      </BeheerPagina>
    );
  }

  return (
    <BeheerPagina
      titel="Code uit je code-app"
      intro="Open de code-app op je telefoon en vul de code in die bij SignUp Reclame beheer staat."
    >
      <BeheerVlak>
        <PaginaMelding code={params.melding} />
        <CodeFormulier volgende={volgende} />
      </BeheerVlak>
      <p>Telefoon kwijt of nieuw? Neem dan contact op met een eigenaar.</p>
      <UitlogKnoppen />
    </BeheerPagina>
  );
}
