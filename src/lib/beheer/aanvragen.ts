/**
 * Aanvragen in het dashboard: lijst, detail, status, spam, notities,
 * downloads en het afhandelen van een mislukte mail.
 *
 * Alles gaat met de client van de ingelogde beheerder (zijn JWT, uit
 * paginaToegang of actieBeheerder): zo gelden de toegangsregels van de
 * database (actieve beheerder, MFA, sessie hooguit 12 uur) en vult het
 * logboek `wie` in. Nooit met de geheime sleutel; die komt hier niet voor.
 *
 * Geen aanvraaggegevens in het serverlog: alleen foutmeldingen van
 * Supabase en nummers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  filterStappen,
  perPagina,
  type AanvraagStatus,
  type Filters,
} from "@/lib/beheer/filters";
import {
  bijdrageVoorVerwijderen,
  cijferAanvraagKolommen,
  cijferReactieKolommen,
  reactieActies,
  type CijferAanvraag,
  type CijferReactie,
} from "@/lib/beheer/cijfers";
import type { ContactKanaal } from "@/lib/beheer/contact";
import type { Logregel } from "@/lib/beheer/weergave";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import {
  verwijderSchijfkopie,
  wisMailMisluktMarkering,
} from "@/lib/offerte/opslag";
import { bijlagenBucket } from "@/lib/offerte/supabase-opslag";

/** Eén aanvraag in de lijst. */
export interface AanvraagRegel {
  id: string;
  ontvangen: string;
  status: AanvraagStatus;
  verdacht: boolean;
  mail_mislukt: boolean;
  grote_klus: boolean;
  categorie: string;
  dienst: string | null;
  naam: string;
  bedrijf: string | null;
  plaats: string;
}

const lijstKolommen =
  "id, ontvangen, status, verdacht, mail_mislukt, grote_klus, categorie, dienst, naam, bedrijf, plaats";

export type Lijst =
  | { soort: "gelukt"; regels: AanvraagRegel[]; totaal: number }
  /** De pagina ligt voorbij het laatste resultaat. */
  | { soort: "buiten-bereik" }
  | { soort: "mislukt" };

/** PostgREST: de gevraagde range ligt voorbij het aantal rijen. */
const buitenBereikCode = "PGRST103";

/** Eén pagina aanvragen bij deze filters, nieuwste eerst. */
export async function lijstAanvragen(
  client: SupabaseClient,
  filters: Filters,
): Promise<Lijst> {
  let query = client
    .from("aanvragen")
    .select(lijstKolommen, { count: "exact" });
  for (const stap of filterStappen(filters)) {
    switch (stap.soort) {
      case "eq":
        query = query.eq(stap.kolom, stap.waarde);
        break;
      case "ilike":
        query = query.ilike(stap.kolom, stap.waarde);
        break;
      case "gte":
        query = query.gte(stap.kolom, stap.waarde);
        break;
      case "lt":
        query = query.lt(stap.kolom, stap.waarde);
        break;
    }
  }
  const vanaf = (filters.pagina - 1) * perPagina;
  const { data, error, count } = await query
    .order("ontvangen", { ascending: false })
    .order("id", { ascending: false })
    .range(vanaf, vanaf + perPagina - 1)
    .returns<AanvraagRegel[]>();
  if (error) {
    if (error.code === buitenBereikCode) return { soort: "buiten-bereik" };
    console.error(`Beheer: aanvragen ophalen mislukte (${error.message}).`);
    return { soort: "mislukt" };
  }
  if (data.length === 0 && filters.pagina > 1) {
    return { soort: "buiten-bereik" };
  }
  return { soort: "gelukt", regels: data, totaal: count ?? data.length };
}

export interface Aandacht {
  nieuw: number;
  mailMislukt: number;
  verdacht: number;
}

/** Wat aandacht vraagt, voor de startpagina; `undefined` als het mislukt. */
export async function telAandacht(
  client: SupabaseClient,
): Promise<Aandacht | undefined> {
  const tel = (filter: Record<string, string | boolean>) => {
    let query = client
      .from("aanvragen")
      .select("id", { count: "exact", head: true });
    for (const [kolom, waarde] of Object.entries(filter)) {
      query = query.eq(kolom, waarde);
    }
    return query;
  };
  const [nieuw, mail, verdacht] = await Promise.all([
    tel({ status: "nieuw", verdacht: false }),
    tel({ mail_mislukt: true }),
    tel({ verdacht: true, status: "nieuw" }),
  ]);
  const fout = nieuw.error ?? mail.error ?? verdacht.error;
  if (fout) {
    console.error(`Beheer: aanvragen tellen mislukte (${fout.message}).`);
    return undefined;
  }
  return {
    nieuw: nieuw.count ?? 0,
    mailMislukt: mail.count ?? 0,
    verdacht: verdacht.count ?? 0,
  };
}

// Detail ----------------------------------------------------------------------

/** Wat er in `details` en in het record staat, voorzichtig gelezen. */
const detailsSchema = z
  .record(z.string(), z.union([z.string(), z.number()]))
  .catch({});

const afspraakSchema = z
  .object({
    locatie: z.enum(["locatie", "werkplaats"]),
    datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dagdeel: z.enum(["ochtend", "middag"]),
    adres: z.string().optional(),
  })
  .optional()
  .catch(undefined);

const recordSchema = z
  .object({ aanvraag: z.object({ afspraak: afspraakSchema }) })
  .catch({ aanvraag: { afspraak: undefined } });

interface AanvraagRij extends AanvraagRegel {
  email: string;
  telefoon: string;
  toelichting: string | null;
  details: unknown;
  record: unknown;
  bijgewerkt: string;
}

export interface BijlageRegel {
  id: string;
  naam: string;
  type: string;
  bytes: number;
}

export interface NotitieRegel {
  id: string;
  auteur: string | null;
  tekst: string;
  aangemaakt: string;
}

export interface AanvraagDetail {
  regel: AanvraagRegel;
  /** De aanvraag zoals het formulier hem gaf (voor de regels uit regels.ts). */
  aanvraag: Aanvraag;
  bijlagen: BijlageRegel[];
  notities: NotitieRegel[];
  logboek: Logregel[];
  /** Namen van beheerders, voor `wie` en de auteur van een notitie. */
  namen: Map<string, string>;
}

export type DetailUitkomst =
  | { soort: "gelukt"; detail: AanvraagDetail }
  | { soort: "niet-gevonden" }
  | { soort: "geen-toegang" }
  | { soort: "mislukt" };

/** Eén aanvraag met bijlagen, notities, logboek en namen van beheerders. */
export async function leesAanvraag(
  client: SupabaseClient,
  id: string,
): Promise<DetailUitkomst> {
  const [aanvraag, bijlagen, notities, logboek, beheerders] = await Promise.all(
    [
      client
        .from("aanvragen")
        .select(
          `${lijstKolommen}, email, telefoon, toelichting, details, record, bijgewerkt`,
        )
        .eq("id", id)
        .maybeSingle<AanvraagRij>(),
      client
        .from("bijlagen")
        .select("id, naam, type, bytes")
        .eq("aanvraag_id", id)
        .order("opslagpad")
        .returns<BijlageRegel[]>(),
      client
        .from("notities")
        .select("id, auteur, tekst, aangemaakt")
        .eq("aanvraag_id", id)
        .order("aangemaakt")
        .returns<NotitieRegel[]>(),
      client
        .from("logboek")
        .select("id, wie, actie, details, tijd")
        .eq("aanvraag_id", id)
        .order("tijd")
        .order("id")
        .returns<Logregel[]>(),
      client
        .from("beheerders")
        .select("user_id, naam")
        .returns<{ user_id: string; naam: string }[]>(),
    ],
  );
  const fout =
    aanvraag.error ??
    bijlagen.error ??
    notities.error ??
    logboek.error ??
    beheerders.error;
  if (fout) {
    console.error(`Beheer: aanvraag ${id} ophalen mislukte (${fout.message}).`);
    return { soort: "mislukt" };
  }
  const rij = aanvraag.data;
  if (rij === null) {
    const reden = await nietGevondenOfGeenToegang(client);
    return { soort: reden };
  }

  const { afspraak } = recordSchema.parse(rij.record).aanvraag;
  return {
    soort: "gelukt",
    detail: {
      regel: {
        id: rij.id,
        ontvangen: rij.ontvangen,
        status: rij.status,
        verdacht: rij.verdacht,
        mail_mislukt: rij.mail_mislukt,
        grote_klus: rij.grote_klus,
        categorie: rij.categorie,
        dienst: rij.dienst,
        naam: rij.naam,
        bedrijf: rij.bedrijf,
        plaats: rij.plaats,
      },
      aanvraag: {
        naam: rij.naam,
        ...(rij.bedrijf === null ? {} : { bedrijfsnaam: rij.bedrijf }),
        email: rij.email,
        telefoon: rij.telefoon,
        plaats: rij.plaats,
        ...(rij.toelichting === null ? {} : { toelichting: rij.toelichting }),
        categorie: rij.categorie,
        ...(rij.dienst === null ? {} : { dienst: rij.dienst }),
        details: detailsSchema.parse(rij.details),
        ...(afspraak === undefined ? {} : { afspraak }),
      },
      bijlagen: bijlagen.data ?? [],
      notities: notities.data ?? [],
      logboek: logboek.data ?? [],
      namen: new Map(
        (beheerders.data ?? []).map((b) => [b.user_id, b.naam] as const),
      ),
    },
  };
}

// Wijzigen --------------------------------------------------------------------

export type Wijziging =
  | "gewijzigd"
  /** Er was niets te wijzigen: de getoonde en de nieuwe waarde zijn de huidige. */
  | "ongewijzigd"
  /** Iemand anders wijzigde intussen: de pagina toonde een oude waarde. */
  | "conflict"
  | "niet-gevonden"
  /** De sessie geeft geen toegang (meer), bijv. verlopen na 12 uur. */
  | "geen-toegang"
  | "mislukt";

/**
 * Niets gevonden: bestaat de aanvraag niet, of ziet deze sessie niets (meer)?
 * De database laat een sessie zonder toegang (verlopen, geen MFA, gedeactiveerd)
 * geen enkele rij zien; dan is "bestaat niet" de verkeerde melding.
 * `is_beheerder()` zegt welke van de twee het is.
 */
export async function nietGevondenOfGeenToegang(
  client: SupabaseClient,
): Promise<"niet-gevonden" | "geen-toegang" | "mislukt"> {
  const { data, error } = await client.rpc("is_beheerder");
  if (error) {
    console.error(`Beheer: toegang controleren mislukte (${error.message}).`);
    return "mislukt";
  }
  return data === true ? "niet-gevonden" : "geen-toegang";
}

/** Niets geraakt of gevonden met de getoonde waarde: wat is er aan de hand? */
async function verklaarGeenRij(
  client: SupabaseClient,
  id: string,
): Promise<Wijziging> {
  const { data: rij, error } = await client
    .from("aanvragen")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (error) return "mislukt";
  return rij === null ? nietGevondenOfGeenToegang(client) : "conflict";
}

/**
 * Wijzigt één kolom (status of verdacht) alleen als hij nog de waarde heeft
 * die de pagina toonde (optimistic concurrency): zo overschrijft niemand
 * ongemerkt de wijziging van een collega die net eerder was. Is de nieuwe
 * waarde gelijk aan de getoonde, dan wordt alleen gecontroleerd of dat nog
 * klopt ("ongewijzigd"), zodat ook dan een intussen gewijzigde rij als
 * conflict wordt gemeld.
 */
async function wijzigAlsOngewijzigd(
  client: SupabaseClient,
  id: string,
  kolom: "status" | "verdacht",
  van: string | boolean,
  naar: string | boolean,
): Promise<Wijziging> {
  const { data, error } =
    van === naar
      ? await client.from("aanvragen").select("id").eq("id", id).eq(kolom, van)
      : await client
          .from("aanvragen")
          .update({ [kolom]: naar })
          .eq("id", id)
          .eq(kolom, van)
          .select("id");
  if (error) {
    console.error(
      `Beheer: ${kolom} van ${id} wijzigen mislukte (${error.message}).`,
    );
    return "mislukt";
  }
  if (data.length > 0) return van === naar ? "ongewijzigd" : "gewijzigd";
  return verklaarGeenRij(client, id);
}

export function wijzigStatus(
  client: SupabaseClient,
  id: string,
  van: AanvraagStatus,
  naar: AanvraagStatus,
): Promise<Wijziging> {
  return wijzigAlsOngewijzigd(client, id, "status", van, naar);
}

export function wijzigVerdacht(
  client: SupabaseClient,
  id: string,
  van: boolean,
  naar: boolean,
): Promise<Wijziging> {
  return wijzigAlsOngewijzigd(client, id, "verdacht", van, naar);
}

/** Postgres: foreign key bestaat niet (de aanvraag is er niet). */
const foreignKeyViolation = "23503";
/** Postgres: geweigerd door RLS of rechten. */
const rlsGeweigerd = "42501";

/** Voegt een notitie toe, op naam van de ingelogde beheerder. */
export async function voegNotitieToe(
  client: SupabaseClient,
  invoer: { aanvraag: string; tekst: string; auteur: string },
): Promise<"toegevoegd" | "niet-gevonden" | "geen-toegang" | "mislukt"> {
  const { error } = await client.from("notities").insert({
    aanvraag_id: invoer.aanvraag,
    tekst: invoer.tekst,
    auteur: invoer.auteur,
  });
  if (!error) return "toegevoegd";
  if (error.code === foreignKeyViolation) return "niet-gevonden";
  if (error.code === rlsGeweigerd) {
    const reden = await nietGevondenOfGeenToegang(client);
    if (reden === "geen-toegang") return reden;
  }
  console.error(
    `Beheer: notitie bij ${invoer.aanvraag} toevoegen mislukte (${error.message}).`,
  );
  return "mislukt";
}

// Contact met de klant ---------------------------------------------------------

/** Postgres: geen rij gevonden (de aanvraag bestaat niet). */
const geenGegevens = "P0002";

/**
 * Legt vast dat de beheerder de klant heeft gesproken
 * (markeer_klant_gecontacteerd, met de JWT van de beheerder: de database
 * controleert zelf of het een actieve beheerder met MFA is, en de trigger
 * zet `wie`). Vaker mag; het eerste contact telt voor de reactietijd.
 */
export async function markeerKlantGecontacteerd(
  client: SupabaseClient,
  id: string,
  kanaal: ContactKanaal,
): Promise<"vastgelegd" | "niet-gevonden" | "geen-toegang" | "mislukt"> {
  const { error } = await client.rpc("markeer_klant_gecontacteerd", {
    aanvraag_id: id,
    kanaal,
  });
  if (!error) return "vastgelegd";
  if (error.code === geenGegevens) return "niet-gevonden";
  if (error.code === rlsGeweigerd) {
    const reden = await nietGevondenOfGeenToegang(client);
    if (reden !== "mislukt") return "geen-toegang";
  }
  console.error(
    `Beheer: contact bij ${id} vastleggen mislukte (${error.message}).`,
  );
  return "mislukt";
}

// Mislukte mail ---------------------------------------------------------------

export type MailAfhandeling =
  | "afgehandeld"
  /** Stond al als afgehandeld (bijv. door een collega); schijf ook nagekeken. */
  | "was-al-afgehandeld"
  | "niet-gevonden"
  | "geen-toegang"
  | "mislukt"
  /** Supabase is bijgewerkt, maar de markering op schijf bleef staan. */
  | "schijf-mislukt";

/**
 * Handelt de mislukte interne mail van een aanvraag af, in deze volgorde:
 *
 * 1. de aanvraag lezen (met de JWT: bestaat hij en mag deze beheerder hem
 *    zien), voor de ontvangsttijd (de map op schijf);
 * 2. `markeer_mail_afgehandeld()` met de JWT van de beheerder: de database
 *    controleert zelf of het een actieve beheerder met MFA is, en het
 *    logboek legt vast wie het deed;
 * 3. pas dan, als er een `DATA_DIR` is, de markering
 *    `MAIL-NIET-VERSTUURD.txt` op schijf weghalen, zodat
 *    /api/health/aanvragen stopt met waarschuwen.
 *
 * Eerst de database: die beslist of deze gebruiker het mag. Mislukt stap 3,
 * dan meldt de pagina dat en kan de beheerder het opnieuw proberen: beide
 * stappen zijn veilig te herhalen (de functie geeft dan false, de schijf
 * wordt opnieuw nagekeken).
 */
export async function handelMailAf(
  client: SupabaseClient,
  id: string,
  schijf: {
    dataDir: string | undefined;
    wis?: typeof wisMailMisluktMarkering;
  },
): Promise<MailAfhandeling> {
  const { data: rij, error: leesFout } = await client
    .from("aanvragen")
    .select("id, ontvangen")
    .eq("id", id)
    .maybeSingle<{ id: string; ontvangen: string }>();
  if (leesFout) {
    console.error(
      `Beheer: aanvraag ${id} lezen mislukte (${leesFout.message}).`,
    );
    return "mislukt";
  }
  if (rij === null) return nietGevondenOfGeenToegang(client);

  const { data: gewijzigd, error } = await client.rpc(
    "markeer_mail_afgehandeld",
    { aanvraag: id },
  );
  if (error) {
    console.error(
      `Beheer: mislukte mail van ${id} afhandelen mislukte (${error.message}).`,
    );
    return "mislukt";
  }

  if (schijf.dataDir !== undefined) {
    try {
      await (schijf.wis ?? wisMailMisluktMarkering)(
        schijf.dataDir,
        id,
        new Date(rij.ontvangen),
      );
    } catch (fout) {
      const reden = fout instanceof Error ? fout.message : String(fout);
      console.error(
        `Beheer: markering van ${id} op schijf weghalen mislukte (${reden}).`,
      );
      return "schijf-mislukt";
    }
  }
  return gewijzigd === true ? "afgehandeld" : "was-al-afgehandeld";
}

// Verwijderen op verzoek (AVG) -------------------------------------------------

export type AvgVerwijdering =
  | "verwijderd"
  /**
   * De aanvraag is verwijderd, maar een bestand in de opslag of de kopie op
   * schijf bleef staan. Het dagelijkse opruimen haalt die alsnog weg
   * (src/lib/beheer/opruimen.ts).
   */
  | "verwijderd-deels"
  /** De aanvraag is net gewijzigd (de bijdrage paste niet meer): opnieuw. */
  | "gewijzigd"
  | "niet-gevonden"
  | "geen-toegang"
  | "mislukt";

/** Postgres: check_violation (de bijdrage past niet bij de rij). */
const controleMislukt = "23514";

/**
 * Verwijdert een aanvraag op verzoek van de klant (AVG), in deze volgorde:
 *
 * 1. de paden van de bijlagen, de kolommen voor de cijfers en de reacties
 *    lezen (met de JWT: bestaat hij en mag deze beheerder hem zien), en
 *    daarmee de anonieme bijdrage aan de maandcijfers berekenen
 *    (berekenBijdrage, dezelfde rekenregels als de pagina);
 * 2. `verwijder_aanvraag_avg()` met de JWT van de eigenaar: de database
 *    controleert zelf of het een actieve eigenaar met MFA is, schrijft de
 *    tombstone, verwijdert de aanvraag (met bijlage-rijen en notities),
 *    logt `aanvraag_verwijderd_avg` op naam van de eigenaar en bewaart de
 *    anonieme bijdrage aan de maandcijfers (de totalen gaan niet omlaag);
 * 3. de bestanden in de bucket, met dezelfde JWT (een policy staat dat
 *    alleen een eigenaar toe, en alleen voor een verwijderde aanvraag);
 * 4. de kopie op schijf (DATA_DIR): de map met aanvraag.json en bijlagen.
 *
 * Eerst de database: die beslist en zorgt met de tombstone dat de
 * synchronisatie de kopie op schijf niet terugzet. Stap 3 en 4 zijn veilig
 * te herhalen; mislukt er een, dan ruimt de dagelijkse taak hem op.
 */
export async function verwijderAanvraagAvg(
  client: SupabaseClient,
  id: string,
  schijf: {
    dataDir: string | undefined;
    verwijder?: typeof verwijderSchijfkopie;
    nu?: Date;
  },
): Promise<AvgVerwijdering> {
  const [bijlagen, rij, reacties] = await Promise.all([
    client
      .from("bijlagen")
      .select("opslagpad")
      .eq("aanvraag_id", id)
      .returns<{ opslagpad: string }[]>(),
    client
      .from("aanvragen")
      .select(cijferAanvraagKolommen)
      .eq("id", id)
      .maybeSingle<CijferAanvraag>(),
    client
      .from("logboek")
      .select(cijferReactieKolommen)
      .eq("aanvraag_id", id)
      .in("actie", [...reactieActies])
      .not("wie", "is", null)
      .returns<CijferReactie[]>(),
  ]);
  const leesFout = bijlagen.error ?? rij.error ?? reacties.error;
  if (leesFout) {
    console.error(
      `Beheer: aanvraag ${id} lezen mislukte (${leesFout.message}).`,
    );
    return "mislukt";
  }
  const bijdrage =
    rij.data === null
      ? null
      : bijdrageVoorVerwijderen(
          rij.data,
          reacties.data ?? [],
          schijf.nu ?? new Date(),
        );

  const { data: was, error } = await client.rpc("verwijder_aanvraag_avg", {
    aanvraag: id,
    bijdrage,
  });
  if (error) {
    if (error.code === rlsGeweigerd) return "geen-toegang";
    if (error.code === controleMislukt) return "gewijzigd";
    console.error(
      `Beheer: aanvraag ${id} verwijderen (AVG) mislukte (${error.message}).`,
    );
    return "mislukt";
  }

  let compleet = true;
  const paden = (bijlagen.data ?? []).map((bijlage) => bijlage.opslagpad);
  if (paden.length > 0) {
    const { data: weg, error: wegFout } = await client.storage
      .from(bijlagenBucket)
      .remove(paden);
    if (wegFout) {
      console.error(
        `Beheer: bestanden van ${id} niet uit de opslag gehaald (${wegFout.message}); het dagelijkse opruimen doet het alsnog.`,
      );
      compleet = false;
    } else if ((weg?.length ?? 0) !== paden.length) {
      // De opslag geeft de verwijderde bestanden terug. Zonder fout maar met
      // minder (bijv. de policy weigerde stil): ook dan nog niet compleet.
      console.error(
        `Beheer: ${weg?.length ?? 0} van de ${paden.length} bestanden van ${id} uit de opslag gehaald; het dagelijkse opruimen doet de rest.`,
      );
      compleet = false;
    }
  }
  if (schijf.dataDir !== undefined) {
    try {
      await (schijf.verwijder ?? verwijderSchijfkopie)(schijf.dataDir, id);
    } catch (fout) {
      const reden = fout instanceof Error ? fout.message : String(fout);
      console.error(
        `Beheer: kopie van ${id} op schijf niet verwijderd (${reden}); het dagelijkse opruimen doet het alsnog.`,
      );
      compleet = false;
    }
  }
  if (was !== true) return "niet-gevonden";
  return compleet ? "verwijderd" : "verwijderd-deels";
}

// Downloads -------------------------------------------------------------------

/** Zo lang is een downloadlink geldig: hij wordt pas bij de klik gemaakt. */
export const downloadGeldigheidSeconden = 60;

/**
 * Een veilige bestandsnaam voor de download (Content-Disposition): zonder
 * stuurtekens, mappen of tekens die besturingssystemen weigeren, hooguit
 * 120 tekens, met de extensie behouden.
 */
export function downloadNaam(naam: string): string {
  const schoon = naam
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (schoon === "") return "bijlage";
  if (schoon.length <= 120) return schoon;
  const punt = schoon.lastIndexOf(".");
  const ext = punt > 0 && schoon.length - punt <= 10 ? schoon.slice(punt) : "";
  return `${schoon.slice(0, 120 - ext.length)}${ext}`;
}

/**
 * Een tijdelijke downloadlink voor een bijlage, met de sessie van de
 * beheerder: zo geldt ook de toegangsregel op de opslag (alleen actieve
 * beheerders met MFA). De link dwingt een download af (Content-Disposition:
 * attachment, met de oorspronkelijke naam): een bestand van een klant wordt
 * nooit in de browser geopend.
 */
export async function maakDownloadLink(
  client: SupabaseClient,
  aanvraag: string,
  bijlage: string,
): Promise<
  { url: string } | { fout: "niet-gevonden" | "geen-toegang" | "mislukt" }
> {
  const { data: rij, error } = await client
    .from("bijlagen")
    .select("naam, opslagpad")
    .eq("id", bijlage)
    .eq("aanvraag_id", aanvraag)
    .maybeSingle<{ naam: string; opslagpad: string }>();
  if (error) {
    console.error(`Beheer: bijlage opzoeken mislukte (${error.message}).`);
    return { fout: "mislukt" };
  }
  if (rij === null) return { fout: await nietGevondenOfGeenToegang(client) };

  const { data, error: linkFout } = await client.storage
    .from(bijlagenBucket)
    .createSignedUrl(rij.opslagpad, downloadGeldigheidSeconden);
  if (linkFout || !data?.signedUrl) {
    console.error(
      `Beheer: downloadlink voor een bijlage van ${aanvraag} mislukte (${linkFout?.message ?? "geen link"}).`,
    );
    return { fout: "mislukt" };
  }
  return { url: metDownloadNaam(data.signedUrl, rij.naam) };
}

/**
 * Zet `download=<naam>` op een tijdelijke link van Supabase Storage: dan
 * antwoordt de opslag met Content-Disposition: attachment en die naam.
 * Bewust niet via de optie `download` van createSignedUrl: supabase-js haalt
 * de hele link daarna nog door encodeURI, waardoor tekens als haakjes en
 * letters met accenten dubbel gecodeerd in de bestandsnaam komen.
 */
export function metDownloadNaam(link: string, naam: string): string {
  const adres = new URL(link);
  adres.searchParams.set("download", downloadNaam(naam));
  return adres.toString();
}
