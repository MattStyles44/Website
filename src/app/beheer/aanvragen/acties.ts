"use server";

/**
 * Server Actions bij een aanvraag: status, spam, notitie, contact met de
 * klant vastleggen, een mislukte mail afhandelen en (alleen een eigenaar)
 * verwijderen op verzoek van de klant. Voor elke actieve beheerder met code-app (eigenaar en
 * medewerker hebben dezelfde rechten op aanvragen). Elke actie:
 *
 * 1. controleert eerst zelf de beheerder (actieBeheerder), vóór er iets met
 *    gegevens gebeurt;
 * 2. controleert de invoer met zod;
 * 3. doet de wijziging met de JWT van de beheerder (RLS, logboek met `wie`),
 *    nooit met de geheime sleutel;
 * 4. stuurt door naar de aanvraag met een melding (Post/Redirect/Get), zodat
 *    alles ook zonder JavaScript werkt. Geen mail naar de klant.
 */
import { redirect } from "next/navigation";

import { env } from "@/env";
import {
  handelMailAf,
  markeerKlantGecontacteerd,
  voegNotitieToe,
  wijzigStatus,
  wijzigVerdacht,
  verwijderAanvraagAvg,
  type Wijziging,
} from "@/lib/beheer/aanvragen";
import { metMelding, type MeldingCode } from "@/lib/beheer/meldingen";
import {
  aanvraagPad,
  beheerPaden,
  verwijderBevestigPad,
} from "@/lib/beheer/paden";
import {
  aanvraagIdSchema,
  avgVerwijderSchema,
  klantContactSchema,
  leesVelden,
  mailAfhandelSchema,
  notitieSchema,
  statusWijzigSchema,
  verdachtWijzigSchema,
} from "@/lib/beheer/schemas";
import { actieBeheerder } from "@/lib/beheer/sessie";

/** Terug naar de aanvraag (of de lijst, bij een onbruikbaar nummer). */
function terug(aanvraag: unknown, code: MeldingCode): never {
  const id = aanvraagIdSchema.safeParse(aanvraag);
  redirect(
    id.success
      ? metMelding(aanvraagPad(id.data), code)
      : metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"),
  );
}

async function beheerder() {
  const toegang = await actieBeheerder();
  if (toegang === undefined) geenToegang();
  return toegang;
}

/** Terug naar de start: de sessie geeft geen toegang (meer). */
function geenToegang(): never {
  redirect(metMelding(beheerPaden.start, "geen-toegang"));
}

/** De meldingen bij één soort wijziging (status of spam). */
interface Meldingen {
  gelukt: MeldingCode;
  ongewijzigd: MeldingCode;
  conflict: MeldingCode;
}

function naWijziging(
  aanvraag: string,
  uitkomst: Wijziging,
  codes: Meldingen,
): never {
  switch (uitkomst) {
    case "gewijzigd":
      terug(aanvraag, codes.gelukt);
    case "ongewijzigd":
      terug(aanvraag, codes.ongewijzigd);
    case "conflict":
      terug(aanvraag, codes.conflict);
    case "niet-gevonden":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
    case "geen-toegang":
      geenToegang();
    case "mislukt":
      terug(aanvraag, "aanvraag-mislukt");
  }
}

export async function wijzigAanvraagStatus(formData: FormData): Promise<void> {
  const { client } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag", "huidig", "status"]);
  const invoer = statusWijzigSchema.safeParse(velden);
  if (!invoer.success) terug(velden.aanvraag, "status-ongeldig");
  const { aanvraag, huidig, status } = invoer.data;
  naWijziging(aanvraag, await wijzigStatus(client, aanvraag, huidig, status), {
    gelukt: "status-gewijzigd",
    ongewijzigd: "status-ongewijzigd",
    conflict: "status-conflict",
  });
}

export async function wijzigAanvraagVerdacht(
  formData: FormData,
): Promise<void> {
  const { client } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag", "huidig", "verdacht"]);
  const invoer = verdachtWijzigSchema.safeParse(velden);
  if (!invoer.success) terug(velden.aanvraag, "aanvraag-mislukt");
  const { aanvraag, huidig, verdacht } = invoer.data;
  naWijziging(
    aanvraag,
    await wijzigVerdacht(client, aanvraag, huidig, verdacht),
    verdacht
      ? {
          gelukt: "spam-gemarkeerd",
          ongewijzigd: "spam-al-gemarkeerd",
          conflict: "spam-conflict",
        }
      : {
          gelukt: "spam-vrijgegeven",
          ongewijzigd: "spam-al-vrijgegeven",
          conflict: "spam-conflict",
        },
  );
}

export async function voegAanvraagNotitieToe(
  formData: FormData,
): Promise<void> {
  const { client, beheerder: ik } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag", "tekst"]);
  const invoer = notitieSchema.safeParse(velden);
  if (!invoer.success) {
    const teLang = invoer.error.issues.some(
      (issue) => issue.path[0] === "tekst" && issue.code === "too_big",
    );
    terug(velden.aanvraag, teLang ? "notitie-te-lang" : "notitie-leeg");
  }
  const uitkomst = await voegNotitieToe(client, {
    aanvraag: invoer.data.aanvraag,
    tekst: invoer.data.tekst,
    auteur: ik.gebruikerId,
  });
  if (uitkomst === "niet-gevonden") {
    redirect(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
  }
  if (uitkomst === "geen-toegang") geenToegang();
  terug(
    invoer.data.aanvraag,
    uitkomst === "toegevoegd" ? "notitie-toegevoegd" : "aanvraag-mislukt",
  );
}

/**
 * Vastleggen dat de klant is gesproken (telefoon, e-mail, WhatsApp of op
 * locatie). Nooit automatisch: alleen met deze knop, zodat een klik op
 * "Bellen" zonder gesprek niet als reactie telt.
 */
export async function markeerAanvraagKlantGecontacteerd(
  formData: FormData,
): Promise<void> {
  const { client } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag", "kanaal"]);
  const invoer = klantContactSchema.safeParse(velden);
  if (!invoer.success) terug(velden.aanvraag, "contact-kanaal");
  const { aanvraag, kanaal } = invoer.data;
  switch (await markeerKlantGecontacteerd(client, aanvraag, kanaal)) {
    case "vastgelegd":
      terug(aanvraag, "contact-vastgelegd");
    case "niet-gevonden":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
    case "geen-toegang":
      geenToegang();
    case "mislukt":
      terug(aanvraag, "aanvraag-mislukt");
  }
}

export async function handelAanvraagMailAf(formData: FormData): Promise<void> {
  const { client } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag"]);
  const invoer = mailAfhandelSchema.safeParse(velden);
  if (!invoer.success) terug(velden.aanvraag, "aanvraag-mislukt");
  const { aanvraag } = invoer.data;
  const uitkomst = await handelMailAf(client, aanvraag, {
    dataDir: env.DATA_DIR,
  });
  switch (uitkomst) {
    case "afgehandeld":
      terug(aanvraag, "mail-afgehandeld");
    case "was-al-afgehandeld":
      terug(aanvraag, "mail-al-afgehandeld");
    case "schijf-mislukt":
      terug(aanvraag, "mail-schijf-mislukt");
    case "niet-gevonden":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
    case "geen-toegang":
      geenToegang();
    case "mislukt":
      terug(aanvraag, "aanvraag-mislukt");
  }
}

/**
 * Verwijderen op verzoek van de klant (AVG). Alleen voor een eigenaar: een
 * medewerker krijgt een melding, vóór er iets met Supabase gebeurt. De
 * database controleert het daarna zelf nog eens (is_eigenaar()). Het vinkje
 * is de tweede stap: zonder terug naar de bevestiging. Na afloop naar de
 * lijst met een melding.
 */
export async function verwijderAanvraagOpVerzoek(
  formData: FormData,
): Promise<void> {
  const { client, beheerder: ik } = await beheerder();
  const velden = leesVelden(formData, ["aanvraag", "bevestig"]);
  if (ik.rol !== "eigenaar") terug(velden.aanvraag, "avg-alleen-eigenaar");
  const invoer = avgVerwijderSchema.safeParse(velden);
  if (!invoer.success) {
    const id = aanvraagIdSchema.safeParse(velden.aanvraag);
    redirect(
      id.success
        ? metMelding(verwijderBevestigPad(id.data), "avg-bevestig")
        : metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"),
    );
  }
  const { aanvraag } = invoer.data;
  switch (
    await verwijderAanvraagAvg(client, aanvraag, { dataDir: env.DATA_DIR })
  ) {
    case "verwijderd":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-verwijderd"));
    case "verwijderd-deels":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-verwijderd-deels"));
    case "gewijzigd":
      terug(aanvraag, "avg-gewijzigd");
    case "niet-gevonden":
      redirect(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
    case "geen-toegang":
      geenToegang();
    case "mislukt":
      terug(aanvraag, "aanvraag-mislukt");
  }
}
