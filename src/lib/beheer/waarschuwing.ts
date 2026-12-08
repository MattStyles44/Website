/**
 * De mail aan een beheerder na meerdere verkeerde codes uit de code-app:
 * iemand kent waarschijnlijk zijn wachtwoord. Via dezelfde verzending als de
 * offertemails (src/lib/mail.ts: Resend met MAIL_FROM).
 */
import "server-only";

import { env } from "@/env";
import { standaardTransport, type Mail, type MailTransport } from "@/lib/mail";
import { beheerPaden } from "@/lib/beheer/paden";

/** De mail zelf (zonder te versturen), los te testen. */
export function codeWaarschuwingsMail(aan: string, siteUrl: string): Mail {
  const herstel = new URL(beheerPaden.wachtwoordVergeten, siteUrl).toString();
  const tekst = [
    "Hoi,",
    "",
    "Bij het inloggen op het beheer van de website van SignUp Reclame is met jouw wachtwoord een paar keer een verkeerde code uit de code-app ingevuld. Daarom ben je op al je apparaten uitgelogd.",
    "",
    "Was jij dat zelf? Dan hoef je niets te doen.",
    "",
    `Was jij het niet? Dan kent iemand anders waarschijnlijk je wachtwoord. Kies meteen een nieuw wachtwoord via ${herstel}`,
  ].join("\n");
  const html = `<p>Hoi,</p>
<p>Bij het inloggen op het beheer van de website van SignUp Reclame is met jouw wachtwoord een paar keer een verkeerde code uit de code-app ingevuld. Daarom ben je op al je apparaten uitgelogd.</p>
<p>Was jij dat zelf? Dan hoef je niets te doen.</p>
<p>Was jij het niet? Dan kent iemand anders waarschijnlijk je wachtwoord. <a href="${herstel}">Kies meteen een nieuw wachtwoord</a>.</p>`;
  return {
    aan,
    onderwerp: "Verkeerde codes bij het inloggen op het beheer",
    tekst,
    html,
    bijlagen: [],
  };
}

/** Verstuurt de waarschuwing; een fout komt alleen in het log (zonder adres). */
export async function stuurCodeWaarschuwing(
  aan: string,
  transport: MailTransport = standaardTransport,
): Promise<void> {
  try {
    await transport.verstuur(codeWaarschuwingsMail(aan, env.APP_URL));
  } catch (fout) {
    console.error(
      `Beheer: waarschuwing over verkeerde codes versturen mislukte (${fout instanceof Error ? fout.message : "onbekend"}).`,
    );
  }
}
