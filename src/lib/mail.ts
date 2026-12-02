/**
 * Mail versturen via een verwisselbaar transport.
 *
 * De rest van de code bouwt alleen `Mail`-objecten en geeft die aan een
 * `MailTransport`. Staan `RESEND_API_KEY` en `MAIL_FROM` ingesteld
 * (src/env.ts), dan verstuurt het standaardtransport de mail via de API van
 * Resend. Zonder die twee schrijft het in ontwikkeling en test alleen een
 * regel naar het log; in productie geeft het een fout, zodat het formulier
 * geen succes meldt als er niets is verstuurd.
 */
import { env } from "@/env";

export interface Bijlage {
  naam: string;
  type: string;
  inhoud: Uint8Array;
}

export interface Mail {
  aan: string;
  antwoordAan?: string;
  onderwerp: string;
  tekst: string;
  html: string;
  bijlagen: Bijlage[];
  /**
   * Unieke sleutel per mail. Resend verstuurt een mail met dezelfde sleutel
   * maar één keer, zodat een nieuwe poging nooit een dubbele mail geeft.
   */
  sleutel?: string;
}

/**
 * Een fout bij het versturen, met of een nieuwe poging zin heeft. Een
 * netwerkfout, time-out, 429 of 5xx kan bij een volgende poging lukken; een
 * ontbrekende instelling of een afgewezen verzoek (4xx) niet.
 */
export class MailFout extends Error {
  constructor(
    bericht: string,
    readonly opnieuw: boolean,
    opties?: { cause?: unknown },
  ) {
    super(bericht, opties);
    this.name = "MailFout";
  }
}

export interface MailTransport {
  verstuur(mail: Mail): Promise<void>;
}

/** Bewaart verstuurde mails in het geheugen, voor tests. */
export function geheugenTransport(): MailTransport & { verstuurd: Mail[] } {
  const verstuurd: Mail[] = [];
  return {
    verstuurd,
    async verstuur(mail) {
      verstuurd.push(mail);
    },
  };
}

/** Schrijft per mail een samenvatting van één regel naar het log; verstuurt niets. */
export function logTransport(): MailTransport {
  return {
    async verstuur(mail) {
      const bijlagen = mail.bijlagen.length;
      console.info(
        enkeleRegel(
          `[mail niet verstuurd] aan: ${mail.aan} | onderwerp: ${mail.onderwerp} | ${bijlagen} ${bijlagen === 1 ? "bijlage" : "bijlagen"}`,
        ),
      );
    },
  };
}

/**
 * Voor productie zonder mailinstellingen: weigert te versturen met een
 * duidelijke fout. Anders zou het formulier "verstuurd" melden terwijl er
 * niets de deur uit gaat. De fout komt via de offerte-actie in het log.
 */
export function nietIngesteldTransport(): MailTransport {
  return {
    async verstuur() {
      throw new MailFout(
        "Mail niet ingesteld: RESEND_API_KEY en MAIL_FROM ontbreken, mail niet verstuurd.",
        false,
      );
    },
  };
}

function enkeleRegel(tekst: string): string {
  return tekst.replace(/\s+/g, " ").trim();
}

const resendUrl = "https://api.resend.com/emails";

/**
 * Verstuurt mail via de API van Resend: één POST per mail. Nieuwe pogingen
 * regelt de aanroeper (`verstuurMetHerhaling`), met `Mail.sleutel` tegen
 * dubbele mail. Een fout is een `MailFout` die zegt of een nieuwe poging zin
 * heeft; de foutmelding bevat nooit de API-sleutel.
 */
export function resendTransport(opties: {
  apiKey: string;
  /** De afzender: `adres@domein.tld` of `Naam <adres@domein.tld>`. */
  van: string;
  /** Standaard `globalThis.fetch`; tests geven een eigen fetch mee. */
  fetch?: typeof globalThis.fetch;
  /** Na zoveel milliseconden wordt het verzoek afgebroken. Standaard 10 seconden. */
  timeoutMs?: number;
}): MailTransport {
  const { apiKey, van, timeoutMs = 10_000 } = opties;
  const verzend: typeof globalThis.fetch =
    opties.fetch ?? ((invoer, init) => globalThis.fetch(invoer, init));

  return {
    async verstuur(mail) {
      const signaal = AbortSignal.timeout(timeoutMs);
      let antwoord: Response;
      try {
        antwoord = await verzend(resendUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            ...(mail.sleutel !== undefined && {
              "Idempotency-Key": mail.sleutel,
            }),
          },
          body: JSON.stringify(resendLichaam(van, mail)),
          signal: signaal,
        });
      } catch (fout) {
        throw new MailFout(
          signaal.aborted
            ? `Resend: geen antwoord binnen ${timeoutMs} ms, mail niet verstuurd.`
            : "Resend: de API is niet bereikbaar, mail niet verstuurd.",
          true,
          { cause: fout },
        );
      }

      if (antwoord.ok) {
        // Het antwoord is niet nodig; de verbinding komt zo direct weer vrij.
        await antwoord.body?.cancel().catch(() => undefined);
        return;
      }
      const { naam, melding } = await foutmelding(antwoord);
      const tekst = verberg(melding, apiKey);
      throw new MailFout(
        `Resend: mail niet verstuurd, status ${antwoord.status}${tekst === "" ? "" : ` (${tekst})`}.`,
        opnieuwBijStatus(antwoord.status, naam),
      );
    },
  };
}

/** Het JSON-lichaam voor `POST /emails` van Resend. */
function resendLichaam(van: string, mail: Mail) {
  return {
    from: van,
    to: [mail.aan],
    subject: mail.onderwerp,
    text: mail.tekst,
    html: mail.html,
    ...(mail.antwoordAan !== undefined && { reply_to: mail.antwoordAan }),
    ...(mail.bijlagen.length > 0 && {
      attachments: mail.bijlagen.map((bijlage) => ({
        filename: bijlage.naam,
        content: base64(bijlage.inhoud),
        content_type: bijlage.type,
      })),
    }),
  };
}

function base64(inhoud: Uint8Array): string {
  return Buffer.from(
    inhoud.buffer,
    inhoud.byteOffset,
    inhoud.byteLength,
  ).toString("base64");
}

/**
 * Of een nieuwe poging zin heeft bij deze status. 409 met
 * `concurrent_idempotent_requests` betekent dat een eerdere poging met
 * dezelfde sleutel nog bezig is: later nog eens. Een 409 om andere inhoud
 * met dezelfde sleutel, en andere 4xx, lossen zich niet vanzelf op.
 */
export function opnieuwBijStatus(status: number, naam: string): boolean {
  if (status === 429 || status >= 500) return true;
  return status === 409 && naam === "concurrent_idempotent_requests";
}

/** De fout van Resend (`{ "name": ..., "message": ... }`), voor zover aanwezig. */
async function foutmelding(
  antwoord: Response,
): Promise<{ naam: string; melding: string }> {
  try {
    const data: unknown = await antwoord.json();
    if (typeof data === "object" && data !== null) {
      const naam =
        "name" in data && typeof data.name === "string" ? data.name : "";
      const melding =
        "message" in data && typeof data.message === "string"
          ? enkeleRegel(data.message).slice(0, 200)
          : "";
      return { naam, melding };
    }
  } catch {
    // Geen JSON: dan alleen de statuscode.
  }
  return { naam: "", melding: "" };
}

/** Haalt de API-sleutel uit een tekst, voor het geval die erin staat. */
function verberg(tekst: string, apiKey: string): string {
  return apiKey === "" ? tekst : tekst.replaceAll(apiKey, "[verborgen]");
}

/**
 * Kiest het transport bij de instellingen: Resend als `RESEND_API_KEY` en
 * `MAIL_FROM` allebei zijn ingevuld. Anders loggen in ontwikkeling en test,
 * en in productie een fout geven, zodat een ontbrekende instelling niet
 * onopgemerkt blijft.
 */
export function kiesTransport(
  instellingen: {
    RESEND_API_KEY?: string;
    MAIL_FROM?: string;
    NODE_ENV?: string;
  },
  opties: { fetch?: typeof globalThis.fetch } = {},
): MailTransport {
  const apiKey = instellingen.RESEND_API_KEY?.trim();
  const van = instellingen.MAIL_FROM?.trim();
  if (!apiKey || !van) {
    return instellingen.NODE_ENV === "production"
      ? nietIngesteldTransport()
      : logTransport();
  }
  return resendTransport({ apiKey, van, fetch: opties.fetch });
}

/** Het transport dat de offerte-actie gebruikt: Resend als dat is ingesteld, anders loggen (productie: een fout). */
export const standaardTransport: MailTransport = kiesTransport(env);

export default standaardTransport;
