/**
 * De sessie en de beheerder van het huidige verzoek (de "data access layer"
 * van /beheer). Elke pagina en elke Server Action gaat hierlangs en
 * autoriseert zo zelf, ook al heeft de proxy het verzoek al gecontroleerd.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { connection } from "next/server";
import { redirect } from "next/navigation";

import { beheerPaden } from "@/lib/beheer/paden";
import {
  beoordeelBeheerder,
  besluitVoorPad,
  type BeheerderRij,
  sessieUitClaims,
  type Rol,
  type Sessie,
} from "@/lib/beheer/toegang";
import {
  authInstellingen,
  maakSessieClient,
  type AuthInstellingen,
} from "@/lib/beheer/supabase";

/**
 * De sessie, gecontroleerd door Supabase: `getUser()` vraagt de gebruiker op
 * bij Supabase Auth (dus ook een afgemelde sessie valt af) en `getClaims()`
 * controleert de handtekening van de JWT, waar het niveau (aal) en de
 * inlogmomenten (amr) in staan. Nooit alleen `getSession()`: die leest de
 * cookie zonder controle.
 *
 * Een sessie die langer dan 12 uur geleden begon, wordt hier afgemeld (ook
 * bij Supabase), los van hoe lang de cookie nog geldig zou zijn.
 */
export async function leesSessie(
  client: SupabaseClient,
): Promise<Sessie | null> {
  const { data: gebruiker, error: gebruikerFout } = await client.auth.getUser();
  if (gebruikerFout || gebruiker.user === null) return null;

  const { data: claims, error: claimsFout } = await client.auth.getClaims();
  if (claimsFout || claims === null) return null;
  if (claims.claims.sub !== gebruiker.user.id) return null;

  const uitkomst = sessieUitClaims(
    {
      gebruikerId: gebruiker.user.id,
      email: gebruiker.user.email,
      aal: claims.claims.aal,
      amr: claims.claims.amr,
      factoren: gebruiker.user.factors ?? [],
    },
    Math.floor(Date.now() / 1000),
  );
  if ("verlopen" in uitkomst) {
    // Ook bij Supabase afmelden; in een Server Component kan de cookie niet
    // weg, maar de sessie is dan toch ongeldig.
    await client.auth.signOut({ scope: "local" });
    return null;
  }
  return uitkomst.sessie;
}

/** De eigen rij in `beheerders`, met de JWT van de gebruiker (RLS geldt). */
export async function leesBeheerder(
  client: SupabaseClient,
  gebruikerId: string,
): Promise<BeheerderRij | null> {
  const { data, error } = await client
    .from("beheerders")
    .select("user_id, naam, rol, actief")
    .eq("user_id", gebruikerId)
    .maybeSingle<BeheerderRij>();
  if (error) {
    console.error(`Beheer: beheerder opzoeken mislukte (${error.message}).`);
    return null;
  }
  return data;
}

export interface Beheerder {
  gebruikerId: string;
  email: string | undefined;
  naam: string;
  rol: Rol;
}

export type PaginaToegang =
  | { soort: "niet-ingesteld" }
  | { soort: "geweigerd"; email: string | undefined }
  | { soort: "alleen-eigenaar"; beheerder: Beheerder }
  | {
      soort: "beheerder";
      beheerder: Beheerder;
      client: SupabaseClient;
    };

/**
 * Voor een pagina in /beheer die een actieve beheerder vereist. Stuurt door
 * (redirect) zonder sessie of zonder code; geeft anders aan wat de pagina
 * mag tonen. Altijd dynamisch: nooit iets van een gebruiker in de cache.
 */
export async function paginaToegang(
  pad: string,
  vereist: Rol | undefined = undefined,
): Promise<PaginaToegang> {
  await connection();
  const instellingen = authInstellingen();
  if (instellingen === undefined) return { soort: "niet-ingesteld" };

  const client = await maakSessieClient(instellingen);
  const sessie = await leesSessie(client);
  const besluit = besluitVoorPad(pad, sessie);
  if (besluit.soort === "naar") redirect(besluit.pad);
  if (sessie === null) redirect(beheerPaden.inloggen);

  const rij = await leesBeheerder(client, sessie.gebruikerId);
  const oordeel = beoordeelBeheerder(sessie, rij, vereist);
  if (oordeel.soort === "geweigerd") {
    return { soort: "geweigerd", email: sessie.email };
  }
  const beheerder: Beheerder = {
    gebruikerId: sessie.gebruikerId,
    email: sessie.email,
    naam: oordeel.naam,
    rol: oordeel.rol,
  };
  return oordeel.soort === "alleen-eigenaar"
    ? { soort: "alleen-eigenaar", beheerder }
    : { soort: "beheerder", beheerder, client };
}

/**
 * Voor de stappen van het inloggen (code-app, wachtwoord): de sessie, met de
 * regels van `besluitVoorPad` voor dit pad. Zonder instellingen `undefined`.
 */
export async function stapToegang(
  pad: string,
): Promise<
  | { instellingen: AuthInstellingen; client: SupabaseClient; sessie: Sessie }
  | undefined
> {
  await connection();
  const instellingen = authInstellingen();
  if (instellingen === undefined) return undefined;

  const client = await maakSessieClient(instellingen);
  const sessie = await leesSessie(client);
  const besluit = besluitVoorPad(pad, sessie);
  if (besluit.soort === "naar") redirect(besluit.pad);
  if (sessie === null) redirect(beheerPaden.inloggen);
  return { instellingen, client, sessie };
}

/** Voor een Server Action: de client en de sessie (of null), zonder redirect. */
export async function actieSessie(): Promise<
  | {
      instellingen: AuthInstellingen;
      client: SupabaseClient;
      sessie: Sessie | null;
    }
  | undefined
> {
  const instellingen = authInstellingen();
  if (instellingen === undefined) return undefined;
  const client = await maakSessieClient(instellingen);
  return { instellingen, client, sessie: await leesSessie(client) };
}

/**
 * Voor een Server Action die een actieve beheerder (en eventueel een
 * eigenaar) vereist. `undefined` als dat niet zo is: de actie doet dan niets.
 */
export async function actieBeheerder(
  vereist: Rol | undefined = undefined,
): Promise<{ client: SupabaseClient; beheerder: Beheerder } | undefined> {
  const toegang = await actieSessie();
  if (toegang === undefined || toegang.sessie === null) return undefined;
  const { client, sessie } = toegang;
  const oordeel = beoordeelBeheerder(
    sessie,
    await leesBeheerder(client, sessie.gebruikerId),
    vereist,
  );
  if (oordeel.soort !== "beheerder") return undefined;
  return {
    client,
    beheerder: {
      gebruikerId: sessie.gebruikerId,
      email: sessie.email,
      naam: oordeel.naam,
      rol: oordeel.rol,
    },
  };
}
