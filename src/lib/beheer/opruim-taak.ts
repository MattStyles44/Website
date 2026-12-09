/**
 * De dagelijkse opruimtaak (src/lib/beheer/opruimen.ts): vijf minuten na het
 * starten van de server (na de eerste synchronisatie en de maandcijfers) en
 * daarna elke 24 uur, op de achtergrond; en met de hand via
 * `npm run supabase:sync`.
 *
 * Nooit twee tegelijk: binnen het proces deelt iedereen dezelfde lopende
 * run (op globalThis, zoals de synchronisatie), en met DATA_DIR draait hij
 * onder hetzelfde slot als de synchronisatie (sync-slot.ts). Zo loopt het
 * opruimen van bestanden nooit tegelijk met een synchronisatie die net
 * bestanden van een aanvraag uploadt, ook niet vanuit een ander proces. Is
 * het slot bezet, dan volgt over tien minuten nog één poging.
 */
import "server-only";

import { legMaandcijfersVast } from "@/lib/beheer/maandcijfers";
import {
  opruimIntervalMs,
  opruimNaStartMs,
  ruimAllesOp,
  type OpruimUitkomst,
} from "@/lib/beheer/opruimen";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { metSyncSlot } from "@/lib/offerte/sync-slot";
import {
  heeftSupabase,
  maakServiceClient,
  supabaseKoppeling,
  type SupabaseInstellingen,
} from "@/lib/supabase/server";

type Instellingen = SupabaseInstellingen & { DATA_DIR?: string };

/** Zo lang na een bezet slot volgt nog een poging. */
export const opnieuwNaBezetMs = 10 * 60 * 1000;

export type OpruimRun =
  | { soort: "klaar"; uitkomst: OpruimUitkomst }
  | { soort: "bezet" }
  | { soort: "niets" }
  | { soort: "mislukt"; fout: string };

/** Eén run met de instellingen van de server. Gooit nooit. */
export async function ruimOpNu(
  instellingen: Instellingen,
  nu: () => Date = () => new Date(),
): Promise<OpruimRun> {
  const dataDir = instellingen.DATA_DIR;
  const metSupabase = heeftSupabase(instellingen);
  if (dataDir === undefined && !metSupabase) return { soort: "niets" };

  const werk = () => {
    if (!metSupabase) return ruimAllesOp({ dataDir, supabase: undefined, nu });
    const koppeling = supabaseKoppeling(instellingen);
    const client = maakServiceClient(instellingen);
    const opslag = supabaseOpslag(koppeling);
    return ruimAllesOp({
      dataDir,
      supabase: {
        koppeling,
        legVast: (maanden) => legMaandcijfersVast(client, nu(), maanden),
      },
      bekend: (ids) => opslag.bekend(ids),
      nu,
    });
  };

  try {
    if (dataDir === undefined) {
      return { soort: "klaar", uitkomst: await werk() };
    }
    const run = await metSyncSlot(dataDir, werk);
    return run.uitgevoerd
      ? { soort: "klaar", uitkomst: run.uitkomst }
      : { soort: "bezet" };
  } catch (fout) {
    const tekst = fout instanceof Error ? fout.message : String(fout);
    console.error(`Opruimen mislukt: ${tekst}`);
    return { soort: "mislukt", fout: tekst };
  }
}

interface Toestand {
  lopend?: Promise<OpruimRun>;
  gestart?: ReturnType<typeof setTimeout>;
  interval?: ReturnType<typeof setInterval>;
  opnieuw?: ReturnType<typeof setTimeout>;
}

const sleutel = Symbol.for("signup-reclame.opruimen");

function toestand(): Toestand {
  const g = globalThis as typeof globalThis & { [sleutel]?: Toestand };
  g[sleutel] ??= {};
  return g[sleutel];
}

/** Ruimt nu op; loopt er in dit proces al een run, dan die. */
export function ruimOpInProces(instellingen: Instellingen): Promise<OpruimRun> {
  const t = toestand();
  t.lopend ??= ruimOpNu(instellingen)
    .then((run) => {
      if (run.soort === "bezet" && t.opnieuw === undefined) {
        t.opnieuw = setTimeout(() => {
          t.opnieuw = undefined;
          void ruimOpInProces(instellingen);
        }, opnieuwNaBezetMs);
        t.opnieuw.unref();
      }
      return run;
    })
    .finally(() => {
      t.lopend = undefined;
    });
  return t.lopend;
}

/**
 * Start de dagelijkse taak; één keer per proces. Niet blokkerend. False als
 * er niets op te ruimen valt (geen DATA_DIR en geen Supabase).
 */
export function startOpruimen(
  instellingen: Instellingen,
  { naStartMs = opruimNaStartMs, intervalMs = opruimIntervalMs } = {},
): boolean {
  if (instellingen.DATA_DIR === undefined && !heeftSupabase(instellingen)) {
    return false;
  }
  const t = toestand();
  if (t.gestart !== undefined || t.interval !== undefined) return true;
  t.gestart = setTimeout(() => {
    void ruimOpInProces(instellingen);
    t.interval = setInterval(() => {
      void ruimOpInProces(instellingen);
    }, intervalMs);
    t.interval.unref();
  }, naStartMs);
  // Houdt het proces niet in leven.
  t.gestart.unref();
  return true;
}

/** Stopt de timers (voor tests). */
export function stopOpruimen(): void {
  const t = toestand();
  if (t.gestart !== undefined) clearTimeout(t.gestart);
  if (t.interval !== undefined) clearInterval(t.interval);
  if (t.opnieuw !== undefined) clearTimeout(t.opnieuw);
  t.gestart = undefined;
  t.interval = undefined;
  t.opnieuw = undefined;
}
