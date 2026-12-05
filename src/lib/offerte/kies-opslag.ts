/**
 * Kiest waar offerteaanvragen worden bewaard, bij de instellingen:
 *
 * - `DATA_DIR` én Supabase (`SUPABASE_URL` en `SUPABASE_SECRET_KEY`): eerst
 *   op schijf, daarna ook in Supabase (voor de beheeromgeving);
 * - alleen `DATA_DIR`: alleen op schijf (met één logregel);
 * - geen `DATA_DIR`: zoals altijd (opslag.ts: in ontwikkeling niets, in
 *   productie een fout zodat het formulier geen succes meldt).
 *
 * De schijf blijft bepalend: lukt Supabase niet, dan slaagt de aanvraag toch,
 * en zet de synchronisatie (supabase-sync.ts) hem er later alsnog in.
 */
import path from "node:path";

import {
  logOpslag,
  maakRecord,
  nietIngesteldeOpslag,
  opslagMappen,
  schijfOpslag,
  type AanvraagOpslag,
} from "@/lib/offerte/opslag";
import {
  supabaseOpslag,
  type SupabaseOpslag,
} from "@/lib/offerte/supabase-opslag";
import {
  beoordeelSyncStatus,
  leesSyncStatus,
  planSync,
  startPeriodiekeSync,
} from "@/lib/offerte/supabase-sync";
import {
  heeftSupabase,
  supabaseKoppeling,
  type SupabaseInstellingen,
} from "@/lib/supabase/server";

/** Zo lang wacht het formulier op Supabase; daarna gaat het gewoon door. */
export const supabaseWachttijdMs = 10_000;

/** Wanneer dit proces startte (voor de gezondheidscontrole). */
const opgestart = new Date();

/** Wacht hooguit `ms` op `werk`; daarna een fout (het werk loopt door). */
async function binnen<T>(ms: number, werk: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const teLaat = new Promise<never>((_, nee) => {
    timer = setTimeout(
      () => nee(new Error(`Supabase antwoordde niet binnen ${ms} ms.`)),
      ms,
    );
  });
  try {
    return await Promise.race([werk, teLaat]);
  } finally {
    clearTimeout(timer);
  }
}

/** Het nummer van een aanvraag uit de map op schijf (`JJJJ-MM-DD-<id>`). */
function idUitPlek(plek: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}-([A-Za-z0-9-]{8,64})$/.exec(
    path.basename(plek),
  )?.[1];
}

/**
 * Bewaart op schijf (bepalend voor succes) en zet de aanvraag daarna ook in
 * Supabase. Een fout van Supabase komt in het log en laat de aanvraag niet
 * mislukken; `naFout` plant dan een synchronisatie.
 */
export function schijfEnSupabaseOpslag({
  map,
  supabase,
  naFout = () => {},
  wachttijdMs = supabaseWachttijdMs,
  start = opgestart,
}: {
  map: string;
  supabase: SupabaseOpslag;
  naFout?: () => void;
  wachttijdMs?: number;
  /** Wanneer het proces startte. */
  start?: Date;
}): AanvraagOpslag {
  const schijf = schijfOpslag(map);
  const aanvragenMap = path.join(map, opslagMappen.aanvragen);

  return {
    async bewaar(invoer) {
      const plek = await schijf.bewaar(invoer);
      try {
        await binnen(
          wachttijdMs,
          supabase.zet({
            record: maakRecord(invoer),
            verdacht: invoer.verdacht === true,
            mailMislukt: false,
            inhoud: invoer.bijlagen.map((bijlage) => bijlage.inhoud),
          }),
        );
      } catch (fout) {
        console.error(
          `Offerteaanvraag ${invoer.id}: niet in Supabase gezet (wel bewaard in ${plek}). De synchronisatie zet hem er later in.`,
          fout,
        );
        naFout();
      }
      return plek;
    },

    async markeerMailMislukt(plek) {
      await schijf.markeerMailMislukt(plek);
      const id = idUitPlek(plek);
      if (path.dirname(plek) !== aanvragenMap || id === undefined) return;
      try {
        await binnen(wachttijdMs, supabase.markeerMailMislukt(id));
      } catch (fout) {
        console.error(
          `Offerteaanvraag ${id}: mislukte mail niet in Supabase gemarkeerd. De synchronisatie doet het later.`,
          fout,
        );
        naFout();
      }
    },

    // De schijf is de bron voor de mislukte mails en voor het opruimen.
    // Opruimen in Supabase volgt in een latere fase.
    telMailMislukt: () => schijf.telMailMislukt(),
    ruimOp: (nu) => schijf.ruimOp(nu),

    async supabaseProbleem(nu) {
      return beoordeelSyncStatus(await leesSyncStatus(map), {
        nu,
        opgestart: start,
      });
    },
  };
}

type Instellingen = SupabaseInstellingen & {
  DATA_DIR?: string;
  NODE_ENV?: string;
};

/** Eén keer per proces zeggen dat Supabase niet wordt gebruikt. */
function meldEenKeer(bericht: string): void {
  const vlag = Symbol.for(`signup-reclame.melding.${bericht}`);
  const g = globalThis as typeof globalThis & Record<symbol, boolean>;
  if (g[vlag]) return;
  g[vlag] = true;
  console.info(bericht);
}

/** Kiest de opslag bij de instellingen, net als `kiesTransport` voor mail. */
export function kiesOpslag(instellingen: Instellingen): AanvraagOpslag {
  const map = instellingen.DATA_DIR;
  if (map === undefined) {
    if (heeftSupabase(instellingen)) {
      meldEenKeer(
        "Supabase is ingesteld, maar DATA_DIR niet: aanvragen gaan alleen naar Supabase als ze ook op schijf staan. Stel DATA_DIR in.",
      );
    }
    return instellingen.NODE_ENV === "production"
      ? nietIngesteldeOpslag()
      : logOpslag();
  }
  if (!heeftSupabase(instellingen)) {
    meldEenKeer(
      "Supabase is niet ingesteld (SUPABASE_URL en SUPABASE_SECRET_KEY): aanvragen staan alleen in DATA_DIR, niet in de beheeromgeving.",
    );
    return schijfOpslag(map);
  }
  const supabase = supabaseOpslag(supabaseKoppeling(instellingen));
  return schijfEnSupabaseOpslag({
    map,
    supabase,
    naFout: () => planSync(map, supabase),
  });
}

/**
 * Start de automatische synchronisatie (bij het opstarten van de server).
 * Niet blokkerend. Geeft false als DATA_DIR of Supabase ontbreekt.
 */
export function startSupabaseSync(instellingen: Instellingen): boolean {
  const map = instellingen.DATA_DIR;
  if (map === undefined || !heeftSupabase(instellingen)) return false;
  startPeriodiekeSync(map, supabaseOpslag(supabaseKoppeling(instellingen)));
  return true;
}
