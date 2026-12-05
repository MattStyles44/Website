/**
 * Het slot van de synchronisatie: een bestand in DATA_DIR, zodat er tussen
 * processen (de server en `npm run supabase:sync`, ook op een andere host
 * met dezelfde DATA_DIR) niet twee tegelijk lopen.
 *
 * - Het slot bevat een willekeurige token, de host en het pid.
 * - De houder raakt het slot elke minuut aan (hartslag). Een slot dat langer
 *   dan 5 minuten niet is aangeraakt, is verlaten: de houder is weg. Ook een
 *   synchronisatie van meer dan een uur houdt zo zijn slot.
 * - Op dezelfde host is een slot ook verlaten als het proces niet meer
 *   draait, of als het pid van dit proces zelf is terwijl dit proces het
 *   slot niet heeft (pid-hergebruik, bijv. een container die na een kill
 *   weer als pid 1 start).
 * - Vrijgeven gebeurt alleen als de token nog klopt.
 *
 * De synchronisatie is idempotent: het slot voorkomt dubbel werk, de
 * juistheid hangt er niet van af.
 *
 * Overgebleven randgevallen, die zichzelf herstellen:
 * - Geeft de houder zijn slot vrij terwijl een ander het (als verlaten)
 *   net opzij zet, dan vindt de houder het niet meer en de ander zet het
 *   terug (de token klopt niet). Dan blijft er een wees-slot staan tot het
 *   5 minuten niet is aangeraakt; tot dan wacht de volgende synchronisatie.
 * - Op een bestandssysteem zonder hardlinks lukt dat terugzetten niet; dan
 *   kunnen er hooguit twee (idempotente) synchronisaties tegelijk lopen.
 */
import { randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  utimes,
} from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";

import { z } from "zod";

/** Het slotbestand in DATA_DIR. */
export const syncSlotBestand = ".supabase-sync.lock";

export interface SlotOpties {
  /** Niet aangeraakt sinds zo lang: verlaten. */
  verlatenNaMs?: number;
  /** Zo vaak raakt de houder het slot aan. */
  hartslagMs?: number;
  /** Voor tests: de host en het pid van "dit" proces. */
  host?: string;
  pid?: number;
}

const standaard = {
  verlatenNaMs: 5 * 60 * 1000,
  hartslagMs: 60 * 1000,
} as const;

const slotSchema = z.object({
  token: z.string().min(1),
  host: z.string(),
  pid: z.number().int(),
  sinds: z.iso.datetime(),
});

type SlotInhoud = z.infer<typeof slotSchema>;

/** De tokens van de sloten die dit proces nu heeft (over bundels heen). */
function eigenTokens(): Set<string> {
  const sleutel = Symbol.for("signup-reclame.sync-slot-tokens");
  const g = globalThis as typeof globalThis & { [sleutel]?: Set<string> };
  g[sleutel] ??= new Set();
  return g[sleutel];
}

/** Of het proces met dit pid op deze host nog draait. */
function draaitNog(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (fout) {
    // EPERM: het proces bestaat, maar is van een andere gebruiker.
    return (fout as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function leesSlot(slot: string): Promise<SlotInhoud | undefined> {
  try {
    const inhoud = slotSchema.safeParse(
      JSON.parse(await readFile(slot, "utf8")),
    );
    return inhoud.success ? inhoud.data : undefined;
  } catch {
    return undefined;
  }
}

/** Of een bestaand slot verlaten is; `undefined` als het er niet meer is. */
async function isVerlaten(
  slot: string,
  opties: Required<SlotOpties>,
): Promise<{ verlaten: boolean; token?: string } | undefined> {
  let mtime: Date;
  try {
    ({ mtime } = await stat(slot));
  } catch {
    return undefined;
  }
  const inhoud = await leesSlot(slot);
  if (Date.now() - mtime.getTime() > opties.verlatenNaMs) {
    return { verlaten: true, token: inhoud?.token };
  }
  // Vers maar onleesbaar (net aangemaakt): niet aankomen.
  if (inhoud === undefined) return { verlaten: false };
  const zelfdeHost = inhoud.host === opties.host;
  const verlaten =
    zelfdeHost &&
    (inhoud.pid === opties.pid
      ? !eigenTokens().has(inhoud.token)
      : !draaitNog(inhoud.pid));
  return { verlaten, token: inhoud.token };
}

/**
 * Haalt een verlaten slot weg zonder venster: eerst in één keer opzij
 * zetten (hernoemen naar een unieke naam), dan pas de token controleren.
 * Was het intussen het nieuwe slot van een ander, dan komt dat terug (link:
 * overschrijft niets). Geeft true als het verlaten slot weg is.
 */
export async function haalVerlatenSlotWeg(
  slot: string,
  verlatenToken: string | undefined,
): Promise<boolean> {
  const opzij = `${slot}.verlaten-${randomUUID()}`;
  try {
    await rename(slot, opzij);
  } catch (fout) {
    // Al weg: dan is het vrij.
    if ((fout as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw fout;
  }
  const inhoud = await leesSlot(opzij);
  if (inhoud?.token === verlatenToken) {
    await rm(opzij, { force: true });
    return true;
  }
  try {
    await link(opzij, slot);
  } catch {
    // Er staat alweer een slot; de hartslag van de vorige houder meldt dat
    // hij het kwijt is. De synchronisatie is idempotent.
  }
  await rm(opzij, { force: true });
  return false;
}

/**
 * Voert `werk` uit met het slot in DATA_DIR, of niet als een ander het heeft
 * (`uitgevoerd: false`).
 */
export async function metSyncSlot<T>(
  dataMap: string,
  werk: () => Promise<T>,
  invoer: SlotOpties = {},
): Promise<{ uitgevoerd: true; uitkomst: T } | { uitgevoerd: false }> {
  const opties: Required<SlotOpties> = {
    ...standaard,
    host: hostname(),
    pid: process.pid,
    ...invoer,
  };
  await mkdir(dataMap, { recursive: true, mode: 0o700 });
  const slot = path.join(dataMap, syncSlotBestand);
  const token = randomUUID();

  for (let poging = 0; ; poging++) {
    try {
      const handvat = await open(slot, "wx", 0o600);
      try {
        await handvat.writeFile(
          JSON.stringify({
            token,
            host: opties.host,
            pid: opties.pid,
            sinds: new Date().toISOString(),
          } satisfies SlotInhoud),
        );
      } finally {
        await handvat.close();
      }
      break;
    } catch (fout) {
      if ((fout as NodeJS.ErrnoException).code !== "EEXIST") throw fout;
      if (poging > 0) return { uitgevoerd: false };
      const oordeel = await isVerlaten(slot, opties);
      if (oordeel?.verlaten === false) return { uitgevoerd: false };
      // Verlaten: weghalen, maar alleen als het nog hetzelfde slot is.
      if (
        oordeel !== undefined &&
        !(await haalVerlatenSlotWeg(slot, oordeel.token))
      ) {
        return { uitgevoerd: false };
      }
    }
  }

  eigenTokens().add(token);
  const hartslag = setInterval(() => {
    void (async () => {
      if ((await leesSlot(slot))?.token !== token) {
        console.error("Supabase-synchronisatie: slot kwijt (overgenomen).");
        return;
      }
      const nu = new Date();
      await utimes(slot, nu, nu);
    })().catch(() => {});
  }, opties.hartslagMs);
  hartslag.unref();

  try {
    return { uitgevoerd: true, uitkomst: await werk() };
  } finally {
    clearInterval(hartslag);
    eigenTokens().delete(token);
    if ((await leesSlot(slot))?.token === token) {
      await rm(slot, { force: true });
    }
  }
}
