/**
 * Verwerkt een offerteaanvraag: spamcontrole, rate limit, validatie, opslaan
 * en de twee e-mails. Alles wat van buiten komt (opslag, transport, limiter,
 * tijd, id) wordt meegegeven, zodat de verwerking los te testen is.
 *
 * Volgorde: eerst bewaren, dan mailen. Mislukt de mail, dan is de aanvraag
 * niet weg: die staat op de server, en het log noemt het nummer.
 */
import { site } from "@/content/site";
import type { Bijlage, Mail, MailTransport } from "@/lib/mail";
import {
  parseAanvraag,
  type Fouten,
  type Velden,
} from "@/lib/offerte/aanvraag";
import { maakBevestigingsMail, maakInterneMail } from "@/lib/offerte/emails";
import type { AanvraagOpslag } from "@/lib/offerte/opslag";
import { isSpam } from "@/lib/offerte/spam";
import {
  gekozenBestanden,
  valideerUploads,
  type Bestand,
} from "@/lib/offerte/uploads";

export type VerwerkResultaat =
  | { status: "ok"; bericht: string }
  // Aanvraag bewaard en bij SignUp gemaild, alleen de bevestiging aan de klant mislukte.
  | { status: "ok-zonder-bevestiging"; bericht: string }
  | {
      status: "ongeldig";
      bericht: string;
      fouten: Fouten;
      /** Of er bestanden waren gekozen; zonder JavaScript moet de bezoeker die opnieuw kiezen. */
      metBestanden?: boolean;
    }
  | { status: "te-vaak"; bericht: string }
  | { status: "fout"; bericht: string };

const berichten = {
  ok: `Bedankt, we hebben je aanvraag ontvangen. Je krijgt een bevestiging per e-mail. ${site.reactiebelofte}.`,
  ongeldig:
    "Niet alle velden zijn goed ingevuld. Controleer de velden met een melding en verstuur je aanvraag opnieuw.",
  teVaak: `Je hebt in korte tijd al een paar aanvragen verstuurd. Probeer het later opnieuw, of stuur een WhatsApp of bel ${site.telefoon.weergave}.`,
  nietVerstuurd: `Het versturen van je aanvraag is niet gelukt. Stuur je aanvraag via WhatsApp of bel ${site.telefoon.weergave}.`,
  geenBevestiging: `Bedankt, we hebben je aanvraag ontvangen. Alleen de bevestiging per e-mail lukte niet: controleer of je e-mailadres klopt. Je hoeft de aanvraag niet opnieuw te versturen. ${site.reactiebelofte}.`,
} as const;

/** Wachttijden tussen de pogingen om een mail te versturen (3 pogingen). */
export const mailWachttijden = [500, 2000] as const;

function alsBijlage(bestand: Bestand): Bijlage {
  return {
    naam: bestand.naam,
    type: bestand.type === "" ? "application/octet-stream" : bestand.type,
    inhoud: bestand.inhoud,
  };
}

const wachtEcht = (ms: number) =>
  new Promise<void>((klaar) => setTimeout(klaar, ms));

/** Verstuurt een mail; mislukt het, dan nog een keer na elke wachttijd. */
export async function verstuurMetHerhaling(
  transport: MailTransport,
  mail: Mail,
  wacht: (ms: number) => Promise<void> = wachtEcht,
  wachttijden: readonly number[] = mailWachttijden,
): Promise<void> {
  for (let poging = 0; ; poging++) {
    try {
      await transport.verstuur(mail);
      return;
    } catch (fout) {
      const volgende = wachttijden[poging];
      if (volgende === undefined) throw fout;
      console.warn(
        `Mail "${mail.onderwerp}": poging ${poging + 1} mislukt, opnieuw over ${volgende} ms.`,
      );
      await wacht(volgende);
    }
  }
}

type Limiter = { magDoor(sleutel: string, nu: number): boolean };

/** Beide limieten moeten het toestaan; zonder IP-adres telt alleen het e-mailadres. */
function binnenLimiet(
  limiter: Limiter,
  ip: string | undefined,
  email: string,
  nu: Date,
): boolean {
  const tijd = nu.getTime();
  if (ip !== undefined && !limiter.magDoor(`ip:${ip}`, tijd)) return false;
  return limiter.magDoor(`email:${email.toLowerCase()}`, tijd);
}

export async function verwerkAanvraag(
  /** `ip` is het adres van de bezoeker, of `undefined` als dat niet bekend is. */
  invoer: { velden: Velden; bestanden: Bestand[]; ip: string | undefined },
  deps: {
    opslag: AanvraagOpslag;
    transport: MailTransport;
    limiter: Limiter;
    nu: Date;
    /** Maakt het nummer van de aanvraag. */
    maakId: () => string;
    /** Wachten tussen mailpogingen; tests geven een directe versie mee. */
    wacht?: (ms: number) => Promise<void>;
  },
): Promise<VerwerkResultaat> {
  // 1. Spam: doen alsof alles goed ging, zonder te mailen of de limiet te gebruiken.
  if (isSpam(invoer.velden)) {
    return { status: "ok", bericht: berichten.ok };
  }

  // 2. Velden en bestanden samen controleren, zodat alle meldingen in één keer komen.
  const aanvraag = parseAanvraag(invoer.velden, { nu: deps.nu });
  const uploads = valideerUploads(invoer.bestanden);
  if (!aanvraag.ok || !uploads.ok) {
    const fouten: Fouten = {
      ...(aanvraag.ok ? {} : aanvraag.fouten),
      ...(uploads.ok ? {} : { bestanden: uploads.fout }),
    };
    return {
      status: "ongeldig",
      bericht: berichten.ongeldig,
      fouten,
      metBestanden: gekozenBestanden(invoer.bestanden).length > 0,
    };
  }

  // 3. Limiet: alleen geldige aanvragen tellen, per IP-adres (als dat bekend
  //    is) en per e-mailadres. Wie een veld vergeet, raakt dus geen kans kwijt.
  if (
    !binnenLimiet(deps.limiter, invoer.ip, aanvraag.aanvraag.email, deps.nu)
  ) {
    return { status: "te-vaak", bericht: berichten.teVaak };
  }

  // 4. Eerst bewaren. Lukt dat niet, dan niet mailen: de klant krijgt de
  //    andere contactmogelijkheden, en de fout staat in het log.
  const id = deps.maakId();
  const bijlagen = gekozenBestanden(invoer.bestanden).map(alsBijlage);
  let plek: string;
  try {
    plek = await deps.opslag.bewaar({
      id,
      ontvangen: deps.nu,
      aanvraag: aanvraag.aanvraag,
      bijlagen,
    });
  } catch (fout) {
    console.error(`Offerteaanvraag ${id}: niet bewaard.`, fout);
    return { status: "fout", bericht: berichten.nietVerstuurd };
  }

  // Oude aanvragen weg (bewaartermijn). Mislukt dat, dan gaat de aanvraag gewoon door.
  try {
    await deps.opslag.ruimOp(deps.nu);
  } catch (fout) {
    console.error("Offerteaanvragen: oude aanvragen niet opgeruimd.", fout);
  }

  // 5. Dan de aanvraag naar SignUp, daarna de bevestiging naar de klant.
  //    Elke mail heeft een vaste sleutel, zodat een nieuwe poging nooit dubbel aankomt.
  try {
    await verstuurMetHerhaling(
      deps.transport,
      {
        ...maakInterneMail(aanvraag.aanvraag, bijlagen, { nu: deps.nu, id }),
        sleutel: `offerte-${id}-intern`,
      },
      deps.wacht,
    );
  } catch (fout) {
    console.error(
      `Offerteaanvraag ${id}: interne mail niet verstuurd. De aanvraag staat in ${plek}.`,
      fout,
    );
    // Zichtbaar maken voor /api/health, zodat de monitoring op de server alarm slaat.
    await deps.opslag.markeerMailMislukt(plek).catch((markeerFout: unknown) => {
      console.error(
        `Offerteaanvraag ${id}: markering niet gezet.`,
        markeerFout,
      );
    });
    return { status: "fout", bericht: berichten.nietVerstuurd };
  }
  try {
    await verstuurMetHerhaling(
      deps.transport,
      {
        ...maakBevestigingsMail(aanvraag.aanvraag),
        sleutel: `offerte-${id}-bevestiging`,
      },
      deps.wacht,
    );
  } catch (fout) {
    console.error(
      `Offerteaanvraag ${id}: bevestigingsmail niet verstuurd.`,
      fout,
    );
    return {
      status: "ok-zonder-bevestiging",
      bericht: berichten.geenBevestiging,
    };
  }

  return { status: "ok", bericht: berichten.ok };
}
