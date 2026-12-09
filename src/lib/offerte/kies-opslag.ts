/**
 * Kiest waar offerteaanvragen worden bewaard, bij de instellingen:
 *
 * - `kiesOpslag`: de primaire opslag. Met `DATA_DIR` op schijf; zonder zoals
 *   altijd (opslag.ts: in ontwikkeling niets, in productie een fout zodat
 *   het formulier geen succes meldt). Met Supabase erbij meldt hij ook de
 *   stand van de kopie in Supabase (voor /api/health/aanvragen).
 * - `kiesKopie`: de kopie in Supabase (voor de beheeromgeving), als
 *   `DATA_DIR`, `SUPABASE_URL` en `SUPABASE_SECRET_KEY` alle drie zijn
 *   ingesteld. Het formulier zet die pas na het antwoord aan de bezoeker
 *   (verwerk.ts, `naAntwoord`), zodat niemand op Supabase wacht.
 *
 * De schijf blijft bepalend: lukt Supabase niet, dan slaagt de aanvraag toch,
 * en zet de synchronisatie (supabase-sync.ts) hem er later alsnog in.
 */
import { beoordeelOpruimStatus, leesOpruimStatus } from "@/lib/beheer/opruimen";
import {
  logOpslag,
  maakRecord,
  nietIngesteldeOpslag,
  schijfOpslag,
  type AanvraagOpslag,
  type TeBewarenAanvraag,
} from "@/lib/offerte/opslag";
import {
  supabaseOpslag,
  type SupabaseOpslag,
} from "@/lib/offerte/supabase-opslag";
import {
  beoordeelSyncStatus,
  leesSyncStatus,
  planSync,
  procesGestart,
  startPeriodiekeSync,
  synchroniseerNu,
} from "@/lib/offerte/supabase-sync";
import {
  heeftSupabase,
  supabaseKoppeling,
  type SupabaseInstellingen,
} from "@/lib/supabase/server";

/** De kopie van een aanvraag in Supabase. */
export interface AanvraagKopie {
  /**
   * Zet de aanvraag in Supabase; true als hij er (nu) in staat. Gooit nooit:
   * een fout komt in het log, en staat de aanvraag op schijf (`opSchijf`),
   * dan plant hij een synchronisatie die hem later alsnog neerzet.
   */
  zet(
    aanvraag: TeBewarenAanvraag,
    stand: { mailMislukt: boolean; opSchijf: boolean },
  ): Promise<boolean>;
}

/**
 * `naFout`: na een mislukte kopie van een aanvraag die op schijf staat (de
 * synchronisatie haalt hem later in). `naAlleenInSupabase`: na een gelukte
 * kopie van een aanvraag die niet op schijf staat en waarvan de mail
 * mislukte (het noodgeval): meteen synchroniseren, zodat de
 * gezondheidscontrole het aantal ziet en alarm slaat.
 */
export function supabaseKopie(
  supabase: SupabaseOpslag,
  naFout: () => void = () => {},
  naAlleenInSupabase: () => void = () => {},
): AanvraagKopie {
  return {
    async zet(aanvraag, { mailMislukt, opSchijf }) {
      try {
        const uitkomst = await supabase.zet({
          record: maakRecord(aanvraag),
          verdacht: aanvraag.verdacht === true,
          mailMislukt,
          inhoud: aanvraag.bijlagen.map((bijlage) => bijlage.inhoud),
        });
        const staatErIn = uitkomst === "nieuw" || uitkomst === "bestond";
        if (staatErIn && !opSchijf && mailMislukt) naAlleenInSupabase();
        return staatErIn;
      } catch (fout) {
        if (opSchijf) {
          console.error(
            `Offerteaanvraag ${aanvraag.id}: niet in Supabase gezet (wel op schijf). De synchronisatie zet hem er later in.`,
            fout,
          );
          naFout();
        } else {
          console.error(
            `Offerteaanvraag ${aanvraag.id}: niet op schijf en ook niet in Supabase gezet.`,
            fout,
          );
        }
        return false;
      }
    },
  };
}

/** De schijfopslag, plus de stand van de kopie in Supabase voor de gezondheidscontrole. */
export function metSupabaseStatus(
  opslag: AanvraagOpslag,
  map: string,
  opgestart: () => Date = procesGestart,
): AanvraagOpslag {
  return {
    ...opslag,
    async supabaseProbleem(nu) {
      return beoordeelSyncStatus(await leesSyncStatus(map), {
        nu,
        opgestart: opgestart(),
      });
    },
  };
}

/** De opslag, plus de stand van het dagelijkse opruimen (DATA_DIR/opruimen.json). */
export function metOpruimStatus(
  opslag: AanvraagOpslag,
  map: string,
  opgestart: () => Date = procesGestart,
): AanvraagOpslag {
  return {
    ...opslag,
    async opruimProbleem(nu) {
      return beoordeelOpruimStatus(await leesOpruimStatus(map), {
        nu,
        opgestart: opgestart(),
      });
    },
  };
}

type Instellingen = SupabaseInstellingen & {
  DATA_DIR?: string;
  NODE_ENV?: string;
};

/** Eén keer per proces iets melden. */
function meldEenKeer(bericht: string): void {
  const vlag = Symbol.for(`signup-reclame.melding.${bericht}`);
  const g = globalThis as typeof globalThis & Record<symbol, boolean>;
  if (g[vlag]) return;
  g[vlag] = true;
  console.info(bericht);
}

/** De primaire opslag, net als `kiesTransport` voor mail. */
export function kiesOpslag(instellingen: Instellingen): AanvraagOpslag {
  const map = instellingen.DATA_DIR;
  if (map === undefined) {
    if (heeftSupabase(instellingen)) {
      meldEenKeer(
        "Supabase is ingesteld, maar DATA_DIR niet: aanvragen gaan alleen naar Supabase als ze ook op schijf kunnen. Stel DATA_DIR in.",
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
    return metOpruimStatus(schijfOpslag(map), map);
  }
  return metOpruimStatus(metSupabaseStatus(schijfOpslag(map), map), map);
}

/** De kopie in Supabase, of `undefined` als DATA_DIR of Supabase ontbreekt. */
export function kiesKopie(
  instellingen: Instellingen,
): AanvraagKopie | undefined {
  const map = instellingen.DATA_DIR;
  if (map === undefined || !heeftSupabase(instellingen)) return undefined;
  const supabase = supabaseOpslag(supabaseKoppeling(instellingen));
  return supabaseKopie(
    supabase,
    () => planSync(map, supabase),
    () => void synchroniseerNu(map, supabase),
  );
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
