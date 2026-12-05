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

/** De uitnodiging in Supabase Auth (met de geheime sleutel). */
export interface Uitnodiger {
  /** Stuurt de uitnodigingsmail; geeft het id van het (nieuwe) account. */
  nodigUit(
    email: string,
  ): Promise<
    | { id: string; nieuw: boolean }
    | { fout: "bestaat-al" | "mislukt"; melding: string }
  >;
  /** Verwijdert een account dat net is aangemaakt, als de rest mislukte. */
  verwijder(id: string): Promise<void>;
}

/** De uitnodiger op een echte Supabase (client met de geheime sleutel). */
export function supabaseUitnodiger(service: SupabaseClient): Uitnodiger {
  return {
    async nodigUit(email) {
      const { data, error } = await service.auth.admin.inviteUserByEmail(email);
      if (error || data.user === null) {
        return {
          fout: error?.code === "email_exists" ? "bestaat-al" : "mislukt",
          melding: error?.message ?? "geen gebruiker",
        };
      }
      // Nog nooit ingelogd: een nieuw (of nog niet geaccepteerd) account.
      return { id: data.user.id, nieuw: data.user.last_sign_in_at == null };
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

/**
 * Nodigt een beheerder uit: eerst de mail (Supabase Auth), dan de rij in
 * `beheerders` met de JWT van de eigenaar. Heeft het account al een rij (een
 * uitnodiging die nog niet is geaccepteerd), dan is dit een herhaling van de
 * mail en verandert er verder niets.
 */
export async function nodigBeheerderUit(
  afhankelijkheden: { client: SupabaseClient; uitnodiger: Uitnodiger },
  invoer: { naam: string; email: string; rol: Rol },
): Promise<
  Uitkomst<"uitgenodigd" | "opnieuw-verstuurd", "bestaat-al" | "mislukt">
> {
  const { client, uitnodiger } = afhankelijkheden;
  const uitnodiging = await uitnodiger.nodigUit(invoer.email);
  if ("fout" in uitnodiging) {
    if (uitnodiging.fout === "bestaat-al") return { fout: "bestaat-al" };
    console.error(`Beheer: uitnodigen mislukte (${uitnodiging.melding}).`);
    return { fout: "mislukt" };
  }

  const { data: bestaand, error: zoekFout } = await client
    .from("beheerders")
    .select("user_id")
    .eq("user_id", uitnodiging.id)
    .maybeSingle();
  if (zoekFout) {
    console.error(`Beheer: beheerder opzoeken mislukte (${zoekFout.message}).`);
    return { fout: "mislukt" };
  }
  if (bestaand !== null) return { ok: true, waarde: "opnieuw-verstuurd" };

  const { error } = await client.from("beheerders").insert({
    user_id: uitnodiging.id,
    naam: invoer.naam,
    rol: invoer.rol,
  });
  if (error) {
    console.error(`Beheer: beheerder toevoegen mislukte (${error.message}).`);
    // Geen account zonder rij achterlaten: dan zou opnieuw uitnodigen
    // "bestaat al" melden. Alleen een account dat nog nooit is gebruikt.
    if (uitnodiging.nieuw) await uitnodiger.verwijder(uitnodiging.id);
    return { fout: "mislukt" };
  }
  return { ok: true, waarde: "uitgenodigd" };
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
