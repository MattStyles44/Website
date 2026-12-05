/**
 * Beheerders beheren: lijst, uitnodigen, rol wijzigen en (de)activeren.
 *
 * Alles in `beheerders` gaat met de client van de ingelogde eigenaar (zijn
 * JWT): zo gelden de policies in de database en vult het logboek `wie` in.
 * Alleen de uitnodiging zelf in Supabase Auth gaat met de geheime sleutel
 * (`Uitnodiger`), en alleen nadat de actie heeft gecontroleerd dat de
 * aanvrager een actieve eigenaar is.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Rol } from "@/lib/beheer/toegang";

export interface BeheerderRegel {
  user_id: string;
  naam: string;
  rol: Rol;
  actief: boolean;
  aangemaakt: string;
}

export type Wijzigfout = "laatste-eigenaar" | "niet-gevonden" | "mislukt";

/** Gelukt (met een waarde), of een foutsoort; de tekst kiest de pagina. */
export type Uitkomst<T = undefined, F extends string = Wijzigfout> =
  { ok: true; waarde: T } | { fout: F };

/** Postgres-foutcode van de trigger "minstens één actieve eigenaar". */
const checkViolation = "23514";

/** Alle beheerders, zoals de eigenaar ze mag zien (RLS). */
export async function lijstBeheerders(
  client: SupabaseClient,
): Promise<Uitkomst<BeheerderRegel[], "mislukt">> {
  const { data, error } = await client
    .from("beheerders")
    .select("user_id, naam, rol, actief, aangemaakt")
    .order("aangemaakt", { ascending: true })
    .returns<BeheerderRegel[]>();
  if (error) {
    console.error(`Beheer: beheerders ophalen mislukte (${error.message}).`);
    return { fout: "mislukt" };
  }
  return { ok: true, waarde: data };
}

/** Wat de uitnodiging in Supabase Auth doet (met de geheime sleutel). */
export interface Uitnodiger {
  /**
   * Maakt een nieuw, onbevestigd account zonder wachtwoord. Precies één
   * verzoek kan een adres aanmaken; de rest krijgt "bestaat".
   */
  maakAccount(
    email: string,
  ): Promise<{ id: string } | { fout: "bestaat" | "mislukt"; melding: string }>;
  /**
   * Het id van een bestaand account dat de uitnodiging nog niet heeft
   * geaccepteerd; "bevestigd" als het account al in gebruik is.
   */
  zoekOnbevestigd(
    email: string,
  ): Promise<
    { id: string } | { fout: "bevestigd" | "mislukt"; melding: string }
  >;
  /** Stuurt de uitnodigingsmail (ook opnieuw, zolang niet geaccepteerd). */
  stuurMail(email: string): Promise<{ ok: true } | { fout: string }>;
  /** Verwijdert een account dat dit verzoek zelf net heeft aangemaakt. */
  verwijder(id: string): Promise<void>;
}

/** Een rij toevoegen in `beheerders`, met de JWT van de eigenaar. */
export interface BeheerdersOpslag {
  voegToe(rij: {
    user_id: string;
    naam: string;
    rol: Rol;
  }): Promise<"toegevoegd" | "bestond" | "mislukt">;
}

/** Postgres-foutcode voor een dubbele sleutel. */
const uniqueViolation = "23505";

/** De opslag op de client van de ingelogde eigenaar (RLS en logboek gelden). */
export function supabaseBeheerdersOpslag(
  client: SupabaseClient,
): BeheerdersOpslag {
  return {
    async voegToe(rij) {
      const { error } = await client.from("beheerders").insert(rij);
      if (!error) return "toegevoegd";
      if (error.code === uniqueViolation) return "bestond";
      console.error(`Beheer: beheerder toevoegen mislukte (${error.message}).`);
      return "mislukt";
    },
  };
}

/** De uitnodiger op een echte Supabase (client met de geheime sleutel). */
export function supabaseUitnodiger(service: SupabaseClient): Uitnodiger {
  return {
    async maakAccount(email) {
      const { data, error } = await service.auth.admin.createUser({ email });
      if (error || data.user === null) {
        return {
          fout: error?.code === "email_exists" ? "bestaat" : "mislukt",
          melding: error?.message ?? "geen gebruiker",
        };
      }
      return { id: data.user.id };
    },
    async zoekOnbevestigd(email) {
      // Via de databasefunctie zoek_account (alleen service_role): maakt niets
      // aan en laat een eerdere uitnodigingslink geldig.
      const { data, error } = await service.rpc("zoek_account", {
        adres: email,
      });
      if (error) return { fout: "mislukt", melding: error.message };
      const rij = (Array.isArray(data) ? data[0] : undefined) as
        { id?: unknown; bevestigd?: unknown } | undefined;
      if (rij === undefined || typeof rij.id !== "string") {
        return { fout: "mislukt", melding: "geen account gevonden" };
      }
      if (rij.bevestigd === true) {
        return { fout: "bevestigd", melding: "account al in gebruik" };
      }
      return { id: rij.id };
    },
    async stuurMail(email) {
      const { error } = await service.auth.admin.inviteUserByEmail(email);
      return error ? { fout: error.message } : { ok: true };
    },
    async verwijder(id) {
      const { error } = await service.auth.admin.deleteUser(id);
      if (error) {
        console.error(
          `Beheer: account ${id} opruimen na een mislukte uitnodiging mislukte (${error.message}).`,
        );
      }
    },
  };
}

export type UitnodigFout = "bestaat-al" | "mislukt" | "mail-mislukt";

/**
 * Nodigt een beheerder uit, in deze volgorde:
 * 1. het account (onbevestigd) aanmaken; bestaat het adres al en is de
 *    uitnodiging nog niet geaccepteerd, dan dat account gebruiken;
 * 2. de rij in `beheerders` met de JWT van de eigenaar; bestond die al (een
 *    herhaalde of gelijktijdige uitnodiging), dan is dit een herhaling;
 * 3. pas dan de mail.
 *
 * Alleen een account dat dit verzoek aantoonbaar zelf aanmaakte (stap 1),
 * wordt weer verwijderd als stap 2 mislukt. Zo kan een tweede, gelijktijdige
 * uitnodiging nooit het account (en via cascade de rij) van de eerste
 * weghalen.
 */
export async function nodigBeheerderUit(
  afhankelijkheden: { opslag: BeheerdersOpslag; uitnodiger: Uitnodiger },
  invoer: { naam: string; email: string; rol: Rol },
): Promise<Uitkomst<"uitgenodigd" | "opnieuw-verstuurd", UitnodigFout>> {
  const { opslag, uitnodiger } = afhankelijkheden;

  let id: string;
  let zelfAangemaakt = false;
  const nieuw = await uitnodiger.maakAccount(invoer.email);
  if ("id" in nieuw) {
    id = nieuw.id;
    zelfAangemaakt = true;
  } else {
    // Het adres bestaat al. Ook bij "mislukt": twee gelijktijdige verzoeken
    // kunnen hetzelfde account aanmaken, en dan geeft Supabase de tweede een
    // databasefout in plaats van email_exists. Daarom altijd opzoeken.
    const bestaand = await uitnodiger.zoekOnbevestigd(invoer.email);
    if ("fout" in bestaand) {
      if (bestaand.fout === "bevestigd") return { fout: "bestaat-al" };
      console.error(
        `Beheer: account aanmaken (${nieuw.melding}) en opzoeken (${bestaand.melding}) mislukten.`,
      );
      return { fout: "mislukt" };
    }
    id = bestaand.id;
  }

  const rij = await opslag.voegToe({
    user_id: id,
    naam: invoer.naam,
    rol: invoer.rol,
  });
  if (rij === "mislukt") {
    if (zelfAangemaakt) await uitnodiger.verwijder(id);
    return { fout: "mislukt" };
  }

  const mail = await uitnodiger.stuurMail(invoer.email);
  if ("fout" in mail) {
    console.error(
      `Beheer: uitnodigingsmail versturen mislukte (${mail.fout}).`,
    );
    return { fout: "mail-mislukt" };
  }
  return {
    ok: true,
    waarde: rij === "bestond" ? "opnieuw-verstuurd" : "uitgenodigd",
  };
}

/** Wijzigt rol of actief van een beheerder, met de JWT van de eigenaar. */
async function wijzig(
  client: SupabaseClient,
  gebruiker: string,
  wijziging: { rol: Rol } | { actief: boolean },
): Promise<Uitkomst> {
  const { data, error } = await client
    .from("beheerders")
    .update(wijziging)
    .eq("user_id", gebruiker)
    .select("user_id");
  if (error) {
    if (error.code === checkViolation) {
      return { fout: "laatste-eigenaar" };
    }
    console.error(`Beheer: beheerder wijzigen mislukte (${error.message}).`);
    return { fout: "mislukt" };
  }
  // Geen rij geraakt: bestaat niet, of RLS laat het niet toe (geen eigenaar).
  if (data.length === 0) return { fout: "niet-gevonden" };
  return { ok: true, waarde: undefined };
}

export function wijzigRol(
  client: SupabaseClient,
  gebruiker: string,
  rol: Rol,
): Promise<Uitkomst> {
  return wijzig(client, gebruiker, { rol });
}

export function wijzigActief(
  client: SupabaseClient,
  gebruiker: string,
  actief: boolean,
): Promise<Uitkomst> {
  return wijzig(client, gebruiker, { actief });
}
