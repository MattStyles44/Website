/**
 * De verbinding van de server met Supabase, met de geheime sleutel
 * (service_role: omzeilt RLS). Alleen voor server-code: `server-only` laat
 * de build mislukken als dit in een clientcomponent belandt, zodat
 * SUPABASE_SECRET_KEY nooit naar de browser gaat.
 *
 * De rest van de code praat niet rechtstreeks met supabase-js, maar met de
 * smalle `SupabaseKoppeling` hieronder. Zo is alles wat Supabase gebruikt
 * te testen met een nep-koppeling, en staat hier op één plek wat de server
 * in Supabase mag doen.
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Een fout van Supabase, zonder de rest van de respons. */
export interface SupabaseFout {
  message: string;
}

export interface SupabaseUitkomst {
  data: unknown;
  error: SupabaseFout | null;
}

/** Wat de server in Supabase doet. */
export interface SupabaseKoppeling {
  /** Roept een databasefunctie aan (bijv. importeer_aanvraag). */
  rpc(
    functie: string,
    argumenten: Record<string, unknown>,
  ): Promise<SupabaseUitkomst>;
  /** Zet een bestand in een bucket; overschrijft een bestaand bestand op dat pad. */
  upload(
    bucket: string,
    pad: string,
    inhoud: Uint8Array,
    contentType: string,
  ): Promise<{ error: SupabaseFout | null }>;
  /** Verwijdert bestanden uit een bucket (bestaat een pad niet, dan geen fout). */
  verwijder(
    bucket: string,
    paden: string[],
  ): Promise<{ error: SupabaseFout | null }>;
  /** Vraagt een bucket op: een goedkope controle of de opslag bereikbaar is. */
  bucket(naam: string): Promise<{ error: SupabaseFout | null }>;
}

export interface SupabaseInstellingen {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}

/** Of de server Supabase kan gebruiken: adres én geheime sleutel. */
export function heeftSupabase(
  instellingen: SupabaseInstellingen,
): instellingen is Required<SupabaseInstellingen> {
  return (
    instellingen.SUPABASE_URL !== undefined &&
    instellingen.SUPABASE_SECRET_KEY !== undefined
  );
}

/** Zo lang mag één verzoek aan Supabase duren (een upload is tot 20 MiB). */
export const verzoekTijdslimietMs = 60_000;

/**
 * fetch met een tijdslimiet: zonder hangt een verzoek naar een onbereikbare
 * Supabase onbeperkt.
 */
function fetchMetTijdslimiet(ms: number): typeof fetch {
  return (invoer, init) => {
    const tijdslimiet = AbortSignal.timeout(ms);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, tijdslimiet])
      : tijdslimiet;
    return fetch(invoer, { ...init, signal });
  };
}

/** Een supabase-js-client met de geheime sleutel: zonder sessie, alleen voor de server. */
export function maakServiceClient(
  instellingen: Required<SupabaseInstellingen>,
  tijdslimietMs = verzoekTijdslimietMs,
): SupabaseClient {
  return createClient(
    instellingen.SUPABASE_URL,
    instellingen.SUPABASE_SECRET_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchMetTijdslimiet(tijdslimietMs) },
    },
  );
}

/** De koppeling op een echte Supabase. */
export function supabaseKoppeling(
  instellingen: Required<SupabaseInstellingen>,
): SupabaseKoppeling {
  const client = maakServiceClient(instellingen);
  return {
    async rpc(functie, argumenten) {
      const { data, error } = await client.rpc(functie, argumenten);
      return { data: data as unknown, error };
    },
    async upload(bucket, pad, inhoud, contentType) {
      const { error } = await client.storage
        .from(bucket)
        .upload(pad, inhoud, { contentType, upsert: true });
      return { error };
    },
    async verwijder(bucket, paden) {
      const { error } = await client.storage.from(bucket).remove(paden);
      return { error };
    },
    async bucket(naam) {
      const { error } = await client.storage.getBucket(naam);
      return { error };
    },
  };
}
