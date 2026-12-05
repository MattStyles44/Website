/**
 * Verwerkt een offerteaanvraag: spamcontrole, rate limit, validatie, opslaan
 * en de twee e-mails. Alles wat van buiten komt (opslag, transport, limiter,
 * tijd, id) wordt meegegeven, zodat de verwerking los te testen is.
 *
 * Volgorde: eerst bewaren, dan mailen, dan antwoorden. Mislukt de mail, dan
 * is de aanvraag niet weg: die staat op de server, en het log noemt het
 * nummer. Pas na het antwoord gaat er een kopie naar Supabase (`kopie`, via
 * `naAntwoord`), met de uitkomst van de mail erbij; zo wacht de bezoeker
 * nooit op Supabase.
 */
import { site } from "@/content/site";
import {
  MailFout,
  type Bijlage,
  type Mail,
  type MailTransport,
} from "@/lib/mail";
import {
  parseAanvraag,
  type Fouten,
  type Velden,
} from "@/lib/offerte/aanvraag";
import { maakBevestigingsMail, maakInterneMail } from "@/lib/offerte/emails";
import type { AanvraagKopie } from "@/lib/offerte/kies-opslag";
import type { AanvraagOpslag, TeBewarenAanvraag } from "@/lib/offerte/opslag";
import { limietSleutel } from "@/lib/offerte/ip";
import { spamSoort } from "@/lib/offerte/spam";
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
  bewaardZonderMail: `Bedankt, we hebben je aanvraag ontvangen en bewaard. Door een storing kregen we hem niet per e-mail binnen; we nemen zo snel mogelijk contact met je op. Je hoeft de aanvraag niet opnieuw te versturen.`,
  geenBevestiging: `Bedankt, we hebben je aanvraag ontvangen. Alleen de bevestiging per e-mail lukte niet: controleer of je e-mailadres klopt. Je hoeft de aanvraag niet opnieuw te versturen. ${site.reactiebelofte}.`,
} as const;

/**
 * Zo lang wacht het formulier op Supabase, alleen als schijf én mail
 * mislukten. Duurt het langer, dan krijgt de bezoeker de foutmelding (de
 * kopie loopt door).
 */
export const kopieWachttijdMs = 15_000;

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
      // Een fout die niet vanzelf overgaat (instelling, afgewezen verzoek): niet opnieuw.
      if (fout instanceof MailFout && !fout.opnieuw) throw fout;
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
  if (ip !== undefined && !limiter.magDoor(`ip:${limietSleutel(ip)}`, tijd)) {
    return false;
  }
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
    /** De kopie in Supabase (als die is ingesteld). */
    kopie?: AanvraagKopie;
    /**
     * Voert werk uit na het antwoord aan de bezoeker (in de Server Action:
     * `after` van Next.js). Zonder: meteen, op de achtergrond.
     */
    naAntwoord?: (werk: () => Promise<void>) => void;
    /** Hoe lang het noodgeval (schijf en mail mislukt) op de kopie wacht. */
    kopieWachttijdMs?: number;
  },
): Promise<VerwerkResultaat> {
  const naAntwoord =
    deps.naAntwoord ??
    ((werk: () => Promise<void>) => {
      void werk();
    });
  /** Zet de aanvraag na het antwoord ook in Supabase. */
  const kopieer = (
    aanvraag: TeBewarenAanvraag,
    stand: { mailMislukt: boolean; opSchijf: boolean },
  ) => {
    const kopie = deps.kopie;
    if (kopie !== undefined) {
      naAntwoord(async () => {
        await kopie.zet(aanvraag, stand);
      });
    }
  };
  /** Zet de aanvraag nu in Supabase en wacht daar (begrensd) op; true als hij erin staat. */
  const kopieerNu = async (aanvraag: TeBewarenAanvraag): Promise<boolean> => {
    const kopie = deps.kopie;
    if (kopie === undefined) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const teLaat = new Promise<false>((klaar) => {
      timer = setTimeout(
        () => klaar(false),
        deps.kopieWachttijdMs ?? kopieWachttijdMs,
      );
    });
    try {
      return await Promise.race([
        kopie.zet(aanvraag, { mailMislukt: true, opSchijf: false }),
        teLaat,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Honeypot: zeker een bot. Doen alsof alles goed ging, zonder iets te
  //    bewaren, te mailen of de limiet te gebruiken.
  const spam = spamSoort(invoer.velden);
  if (spam === "honeypot") {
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

  // 3b. Te snel ingevuld: waarschijnlijk een bot, maar misschien een klant
  //     met autofill. Bewaren in verdacht/ (niet mailen), zodat er niets
  //     stil verloren gaat; de bezoeker ziet de gewone bevestiging.
  //     Lukt dat bewaren niet, dan gaat de aanvraag gewoon door de normale
  //     verwerking (mail): liever een spammail dan een verloren klant.
  if (spam === "te-snel") {
    const id = deps.maakId();
    const verdacht: TeBewarenAanvraag = {
      id,
      ontvangen: deps.nu,
      aanvraag: aanvraag.aanvraag,
      bijlagen: gekozenBestanden(invoer.bestanden).map(alsBijlage),
      verdacht: true,
    };
    try {
      const plek = await deps.opslag.bewaar(verdacht);
      console.info(
        `Offerteaanvraag ${id}: verdacht (te snel ingevuld), niet gemaild. Bewaard in ${plek}.`,
      );
      kopieer(verdacht, { mailMislukt: false, opSchijf: true });
      return { status: "ok", bericht: berichten.ok };
    } catch (fout) {
      console.error(
        `Offerteaanvraag ${id}: verdacht maar niet bewaard; wordt gewoon verwerkt.`,
        fout,
      );
    }
  }

  // 4. Eerst bewaren. Lukt dat niet (volle schijf, geen rechten), dan toch
  //    mailen, met die waarschuwing erin: de mail is dan het enige exemplaar.
  const id = deps.maakId();
  const bijlagen = gekozenBestanden(invoer.bestanden).map(alsBijlage);
  const teBewaren: TeBewarenAanvraag = {
    id,
    ontvangen: deps.nu,
    aanvraag: aanvraag.aanvraag,
    bijlagen,
  };
  let plek: string | undefined;
  try {
    plek = await deps.opslag.bewaar(teBewaren);
  } catch (fout) {
    console.error(
      `Offerteaanvraag ${id}: NIET bewaard; de interne mail is het enige exemplaar.`,
      fout,
    );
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
        ...maakInterneMail(aanvraag.aanvraag, bijlagen, {
          nu: deps.nu,
          id,
          bewaard: plek !== undefined,
        }),
        sleutel: `offerte-${id}-intern`,
      },
      deps.wacht,
    );
  } catch (fout) {
    if (plek === undefined) {
      // Noodgeval: niet op schijf en niet gemaild. Alleen hier wachten we
      // (begrensd) op de kopie in Supabase: lukt die, dan is de aanvraag
      // toch bewaard en hoeft de bezoeker niets opnieuw te versturen (wat
      // anders een dubbele aanvraag zou geven).
      const inSupabase = await kopieerNu(teBewaren);
      console.error(
        inSupabase
          ? `Offerteaanvraag ${id}: interne mail niet verstuurd en niet op schijf bewaard; staat alleen in Supabase.`
          : `Offerteaanvraag ${id}: interne mail niet verstuurd en niet bewaard. De aanvraag is verloren.`,
        fout,
      );
      return inSupabase
        ? {
            status: "ok-zonder-bevestiging",
            bericht: berichten.bewaardZonderMail,
          }
        : { status: "fout", bericht: berichten.nietVerstuurd };
    }
    console.error(
      `Offerteaanvraag ${id}: interne mail niet verstuurd. De aanvraag staat in ${plek}.`,
      fout,
    );
    kopieer(teBewaren, { mailMislukt: true, opSchijf: true });
    // Bewaard, maar niet gemaild: zichtbaar maken voor /api/health/aanvragen,
    // zodat de monitoring alarm slaat. De klant hoeft niets opnieuw te doen.
    await deps.opslag.markeerMailMislukt(plek).catch((markeerFout: unknown) => {
      console.error(
        `Offerteaanvraag ${id}: markering niet gezet.`,
        markeerFout,
      );
    });
    return {
      status: "ok-zonder-bevestiging",
      bericht: berichten.bewaardZonderMail,
    };
  }
  kopieer(teBewaren, { mailMislukt: false, opSchijf: plek !== undefined });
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
