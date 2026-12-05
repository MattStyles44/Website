/**
 * Synchronisatie van de schijf (`DATA_DIR`) naar Supabase. De schijf is de
 * bron: elke aanvraag daar (in `aanvragen/` en `verdacht/`, binnen de
 * bewaartermijn) hoort ook in Supabase te staan, met de markering van een
 * mislukte mail. De synchronisatie zet wat ontbreekt er alsnog in.
 *
 * Wanneer:
 * - bij het starten van de server en daarna elke 10 minuten
 *   (src/instrumentation.ts);
 * - een minuut nadat het formulier een aanvraag niet in Supabase kreeg;
 * - met de hand: `npm run supabase:sync` (ook voor de eenmalige overzetting
 *   van bestaande aanvragen).
 *
 * Er loopt er nooit meer dan één tegelijk: binnen het proces deelt iedereen
 * dezelfde lopende synchronisatie, en tussen processen (server en script)
 * houdt een slotbestand in DATA_DIR de tweede tegen.
 *
 * Elke synchronisatie laat een status achter in DATA_DIR
 * (`supabase-sync.json`). /api/health/aanvragen leest alleen dat bestand,
 * zodat de controle goedkoop blijft. Er staan geen persoonsgegevens in,
 * alleen nummers van aanvragen.
 */
import {
  access,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import {
  aanvraagMappen,
  isTeOud,
  mailMisluktBestand,
  opruimGrens,
  opslagMappen,
  type AanvraagRecord,
} from "@/lib/offerte/opslag";
import type {
  AanvraagVoorSupabase,
  SupabaseOpslag,
} from "@/lib/offerte/supabase-opslag";

/** Het statusbestand in DATA_DIR. */
export const syncStatusBestand = "supabase-sync.json";
/** Het slotbestand in DATA_DIR: er loopt een synchronisatie. */
export const syncSlotBestand = ".supabase-sync.lock";

/** Zo vaak synchroniseert de server. */
export const syncIntervalMs = 10 * 60 * 1000;
/** Zo lang na een mislukte poging van het formulier volgt een synchronisatie. */
export const syncNaFoutMs = 60 * 1000;
/** Een slot dat ouder is, is verlaten (een synchronisatie duurt veel korter). */
const slotVerlatenMs = 60 * 60 * 1000;

/** Grenzen voor de gezondheidscontrole. */
export const gezondheidsGrenzen = {
  /** Zo lang mag een aanvraag ontbreken in Supabase (een paar pogingen). */
  achterstandMs: 30 * 60 * 1000,
  /** Is de laatste synchronisatie ouder, dan loopt hij niet meer. */
  statusOuderdomMs: 30 * 60 * 1000,
  /** Zo lang na het starten mag er nog geen (verse) status zijn. */
  opstartMs: 15 * 60 * 1000,
} as const;

/** Een aanvraag op schijf. */
export interface AanvraagOpSchijf {
  id: string;
  /** De map van de aanvraag. */
  map: string;
  /** JJJJ-MM-DD uit de mapnaam. */
  datum: string;
  verdacht: boolean;
  mailMislukt: boolean;
}

const mapnaamVorm = /^(\d{4}-\d{2}-\d{2})-([A-Za-z0-9-]{8,64})$/;

/** Alle aanvragen op schijf die nog binnen de bewaartermijn vallen. */
export async function aanvragenOpSchijf(
  dataMap: string,
  nu: Date,
): Promise<AanvraagOpSchijf[]> {
  const grens = opruimGrens(nu);
  const lijst: AanvraagOpSchijf[] = [];
  for (const soort of Object.values(opslagMappen)) {
    const basis = path.join(dataMap, soort);
    for (const naam of (await aanvraagMappen(basis)).sort()) {
      const delen = mapnaamVorm.exec(naam);
      // Na de bewaartermijn niet opnieuw in Supabase zetten: daar wordt hij
      // net zo goed opgeruimd.
      if (delen === null || isTeOud(naam, grens)) continue;
      const map = path.join(basis, naam);
      lijst.push({
        id: delen[2] ?? "",
        map,
        datum: delen[1] ?? "",
        verdacht: soort === opslagMappen.verdacht,
        mailMislukt:
          soort === opslagMappen.aanvragen &&
          (await bestaat(path.join(map, mailMisluktBestand))),
      });
    }
  }
  return lijst;
}

async function bestaat(bestand: string): Promise<boolean> {
  try {
    await access(bestand);
    return true;
  } catch {
    return false;
  }
}

/** Het AanvraagRecord uit aanvraag.json (opslag.ts). Onbekende velden blijven staan. */
const recordSchema = z.looseObject({
  versie: z.literal(1),
  id: z.string(),
  ontvangen: z.iso.datetime(),
  groteKlus: z.boolean(),
  aanvraag: z.looseObject({
    naam: z.string(),
    bedrijfsnaam: z.string().optional(),
    email: z.string(),
    telefoon: z.string(),
    plaats: z.string(),
    toelichting: z.string().optional(),
    categorie: z.string(),
    dienst: z.string().optional(),
    details: z.record(z.string(), z.union([z.string(), z.number()])),
    afspraak: z
      .object({
        locatie: z.enum(["locatie", "werkplaats"]),
        datum: z.string(),
        dagdeel: z.enum(["ochtend", "middag"]),
        adres: z.string().optional(),
      })
      .optional(),
  }),
  bijlagen: z.array(
    z.object({
      naam: z.string(),
      type: z.string(),
      bytes: z.number().int().nonnegative(),
      // Alleen een veilige bestandsnaam in de map van de aanvraag.
      bestand: z.string().regex(/^[a-z0-9-]+\.[a-z0-9]+$/),
    }),
  ),
}) satisfies z.ZodType<AanvraagRecord>;

/** Leest een aanvraag met bijlagen van schijf, klaar voor Supabase. */
export async function leesVoorSupabase(
  item: AanvraagOpSchijf,
): Promise<AanvraagVoorSupabase> {
  const json: unknown = JSON.parse(
    await readFile(path.join(item.map, "aanvraag.json"), "utf8"),
  );
  const uitkomst = recordSchema.safeParse(json);
  if (!uitkomst.success) {
    throw new Error(`Aanvraag ${item.id}: aanvraag.json klopt niet.`);
  }
  const record = uitkomst.data;
  if (record.id !== item.id) {
    throw new Error(`Aanvraag ${item.id}: het id in aanvraag.json wijkt af.`);
  }
  const inhoud: Uint8Array[] = [];
  for (const bijlage of record.bijlagen) {
    inhoud.push(
      new Uint8Array(await readFile(path.join(item.map, bijlage.bestand))),
    );
  }
  return {
    record,
    verdacht: item.verdacht,
    mailMislukt: item.mailMislukt,
    inhoud,
  };
}

export interface SyncResultaat {
  /** Aanvragen op schijf (binnen de bewaartermijn). */
  aantal: number;
  /** Nieuw in Supabase gezet. */
  toegevoegd: number;
  /** Niet gelukt; de volgende synchronisatie probeert ze opnieuw. */
  mislukt: { id: string; ontvangen: string }[];
}

/**
 * Zet alle aanvragen op schijf die nog niet in Supabase staan erin, en zet
 * daar mail_mislukt aan waar de schijf een mislukte mail markeert. Een fout
 * bij één aanvraag houdt de rest niet tegen. Is Supabase onbereikbaar, dan
 * mislukt het geheel (met een fout).
 */
export async function synchroniseer(
  dataMap: string,
  opslag: SupabaseOpslag,
  nu: Date,
): Promise<SyncResultaat> {
  const lijst = await aanvragenOpSchijf(dataMap, nu);
  const bekend = await opslag.bekend(lijst.map((item) => item.id));
  const resultaat: SyncResultaat = {
    aantal: lijst.length,
    toegevoegd: 0,
    mislukt: [],
  };

  for (const item of lijst) {
    const inSupabase = bekend.get(item.id);
    let ontvangen = `${item.datum}T00:00:00.000Z`;
    try {
      if (inSupabase === undefined) {
        const aanvraag = await leesVoorSupabase(item);
        ontvangen = aanvraag.record.ontvangen;
        await opslag.zet(aanvraag);
        resultaat.toegevoegd += 1;
      } else if (item.mailMislukt && !inSupabase.mailMislukt) {
        // De database beslist: niet opnieuw als een beheerder de mail al
        // heeft afgehandeld (markeer_mail_mislukt).
        await opslag.markeerMailMislukt(item.id);
      }
    } catch (fout) {
      console.error(
        `Supabase-synchronisatie: aanvraag ${item.id} niet gezet.`,
        fout,
      );
      resultaat.mislukt.push({ id: item.id, ontvangen });
    }
  }
  return resultaat;
}

/** Wat de laatste synchronisatie achterliet. */
const statusSchema = z.object({
  versie: z.literal(1),
  tijd: z.iso.datetime(),
  gelukt: z.boolean(),
  fout: z.string().optional(),
  aantal: z.number().int().nonnegative(),
  toegevoegd: z.number().int().nonnegative(),
  mislukt: z.array(z.object({ id: z.string(), ontvangen: z.iso.datetime() })),
});

export type SyncStatus = z.infer<typeof statusSchema>;

/** Schrijft de status in één keer (tijdelijk bestand, dan hernoemen). */
export async function schrijfSyncStatus(
  dataMap: string,
  status: SyncStatus,
): Promise<void> {
  const doel = path.join(dataMap, syncStatusBestand);
  const tijdelijk = `${doel}.tmp`;
  const handvat = await open(tijdelijk, "w", 0o600);
  try {
    await handvat.writeFile(`${JSON.stringify(status, null, 2)}\n`);
    await handvat.sync();
  } finally {
    await handvat.close();
  }
  await rename(tijdelijk, doel);
}

/** De laatste status, of `undefined` als er nog geen is. Gooit bij een kapot bestand. */
export async function leesSyncStatus(
  dataMap: string,
): Promise<SyncStatus | undefined> {
  let tekst: string;
  try {
    tekst = await readFile(path.join(dataMap, syncStatusBestand), "utf8");
  } catch (fout) {
    if ((fout as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw fout;
  }
  const uitkomst = statusSchema.safeParse(JSON.parse(tekst));
  if (!uitkomst.success) {
    throw new Error(`${syncStatusBestand} klopt niet.`);
  }
  return uitkomst.data;
}

/**
 * Of de kopie in Supabase aandacht vraagt, gegeven de laatste status. Geeft
 * de reden (voor het log), of `undefined` als het goed is.
 */
export function beoordeelSyncStatus(
  status: SyncStatus | undefined,
  { nu, opgestart }: { nu: Date; opgestart: Date },
): string | undefined {
  const netGestart =
    nu.getTime() - opgestart.getTime() < gezondheidsGrenzen.opstartMs;
  if (status === undefined) {
    return netGestart
      ? undefined
      : "Supabase: er is nog geen synchronisatie gelopen.";
  }
  if (!status.gelukt) {
    return `Supabase: synchronisatie van ${status.tijd} mislukt (${status.fout ?? "onbekende fout"}).`;
  }
  const ouderdom = nu.getTime() - Date.parse(status.tijd);
  if (ouderdom > gezondheidsGrenzen.statusOuderdomMs && !netGestart) {
    return `Supabase: de laatste synchronisatie was op ${status.tijd}.`;
  }
  const achter = status.mislukt.filter(
    (item) =>
      nu.getTime() - Date.parse(item.ontvangen) >
      gezondheidsGrenzen.achterstandMs,
  );
  if (achter.length > 0) {
    return `Supabase: ${achter.length} aanvraag/aanvragen staan nog niet in Supabase (${achter.map((item) => item.id).join(", ")}).`;
  }
  return undefined;
}

/** Of het proces met dit pid nog draait (op deze machine). */
function draaitNog(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (fout) {
    // EPERM: het proces bestaat, maar is van een andere gebruiker.
    return (fout as NodeJS.ErrnoException).code === "EPERM";
  }
}

const slotSchema = z.object({ pid: z.number().int(), sinds: z.iso.datetime() });

/**
 * Of een bestaand slot verlaten is: het proces draait niet meer, of het slot
 * is veel te oud (ook als het kapot is).
 */
async function isVerlaten(slot: string, nu: Date): Promise<boolean> {
  try {
    const { mtime } = await stat(slot);
    if (nu.getTime() - mtime.getTime() > slotVerlatenMs) return true;
    const inhoud = slotSchema.safeParse(
      JSON.parse(await readFile(slot, "utf8")),
    );
    // Kapot of half geschreven, maar nog vers: niet aankomen.
    return inhoud.success && !draaitNog(inhoud.data.pid);
  } catch (fout) {
    // Net weggehaald door de eigenaar: dan is het vrij.
    return (fout as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * Voert `werk` uit met het slot in DATA_DIR, of niet als een ander proces
 * het heeft (`uitgevoerd: false`).
 */
export async function metSyncSlot<T>(
  dataMap: string,
  werk: () => Promise<T>,
  nu: Date = new Date(),
): Promise<{ uitgevoerd: true; uitkomst: T } | { uitgevoerd: false }> {
  await mkdir(dataMap, { recursive: true, mode: 0o700 });
  const slot = path.join(dataMap, syncSlotBestand);
  for (let poging = 0; poging < 2; poging++) {
    let handvat;
    try {
      handvat = await open(slot, "wx", 0o600);
    } catch (fout) {
      if ((fout as NodeJS.ErrnoException).code !== "EEXIST") throw fout;
      if (poging === 0 && (await isVerlaten(slot, nu))) {
        await rm(slot, { force: true });
        continue;
      }
      return { uitgevoerd: false };
    }
    try {
      await handvat.writeFile(
        JSON.stringify({ pid: process.pid, sinds: nu.toISOString() }),
      );
    } finally {
      await handvat.close();
    }
    try {
      return { uitgevoerd: true, uitkomst: await werk() };
    } finally {
      await rm(slot, { force: true });
    }
  }
  return { uitgevoerd: false };
}

/** Hoe een synchronisatie afliep. */
export type SyncUitkomst =
  | { soort: "klaar"; resultaat: SyncResultaat }
  /** Er liep al een (in een ander proces). */
  | { soort: "bezet" }
  /** Supabase of DATA_DIR niet te gebruiken; de reden staat in het log. */
  | { soort: "mislukt"; fout: string };

/**
 * Eén synchronisatie met slot en status. Gooit nooit: een fout komt in het
 * log en (als DATA_DIR te gebruiken is) in de status.
 */
export async function synchroniseerMetStatus(
  dataMap: string,
  opslag: SupabaseOpslag,
  nu: () => Date = () => new Date(),
): Promise<SyncUitkomst> {
  try {
    const uitkomst = await metSyncSlot(dataMap, async () => {
      try {
        const resultaat = await synchroniseer(dataMap, opslag, nu());
        await schrijfSyncStatus(dataMap, {
          versie: 1,
          tijd: nu().toISOString(),
          gelukt: true,
          ...resultaat,
        });
        if (resultaat.toegevoegd > 0 || resultaat.mislukt.length > 0) {
          console.info(
            `Supabase-synchronisatie: ${resultaat.toegevoegd} aanvragen toegevoegd, ${resultaat.mislukt.length} mislukt (van ${resultaat.aantal}).`,
          );
        }
        return { soort: "klaar", resultaat } as const;
      } catch (fout) {
        const reden = (
          fout instanceof Error ? fout.message : String(fout)
        ).slice(0, 500);
        console.error("Supabase-synchronisatie mislukt.", fout);
        await schrijfSyncStatus(dataMap, {
          versie: 1,
          tijd: nu().toISOString(),
          gelukt: false,
          fout: reden,
          aantal: 0,
          toegevoegd: 0,
          mislukt: [],
        });
        return { soort: "mislukt", fout: reden } as const;
      }
    });
    return uitkomst.uitgevoerd ? uitkomst.uitkomst : { soort: "bezet" };
  } catch (fout) {
    // Slot of status niet te schrijven (DATA_DIR): alleen loggen.
    console.error("Supabase-synchronisatie: DATA_DIR niet te gebruiken.", fout);
    return {
      soort: "mislukt",
      fout: fout instanceof Error ? fout.message : String(fout),
    };
  }
}

/**
 * De synchronisatie binnen dit proces. Staat op globalThis: Next.js bundelt
 * instrumentation, Server Actions en route handlers apart, en ook dan moet
 * er per proces één timer en één lopende synchronisatie zijn.
 */
interface Toestand {
  lopend?: Promise<SyncUitkomst>;
  gepland?: ReturnType<typeof setTimeout>;
  interval?: ReturnType<typeof setInterval>;
}

const sleutel = Symbol.for("signup-reclame.supabase-sync");

function toestand(): Toestand {
  const opslag = globalThis as typeof globalThis & { [sleutel]?: Toestand };
  opslag[sleutel] ??= {};
  return opslag[sleutel];
}

/** Synchroniseert nu; loopt er in dit proces al een, dan die. */
export function synchroniseerNu(
  dataMap: string,
  opslag: SupabaseOpslag,
): Promise<SyncUitkomst> {
  const t = toestand();
  t.lopend ??= synchroniseerMetStatus(dataMap, opslag).finally(() => {
    t.lopend = undefined;
  });
  return t.lopend;
}

/** Plant een synchronisatie over `naMs` (er staat er hooguit één gepland). */
export function planSync(
  dataMap: string,
  opslag: SupabaseOpslag,
  naMs: number = syncNaFoutMs,
): void {
  const t = toestand();
  if (t.gepland !== undefined) return;
  t.gepland = setTimeout(() => {
    t.gepland = undefined;
    void synchroniseerNu(dataMap, opslag);
  }, naMs);
  // Houdt het proces niet in leven.
  t.gepland.unref();
}

/** Synchroniseert nu en daarna elke `intervalMs`; één keer per proces. */
export function startPeriodiekeSync(
  dataMap: string,
  opslag: SupabaseOpslag,
  intervalMs: number = syncIntervalMs,
): void {
  const t = toestand();
  if (t.interval !== undefined) return;
  void synchroniseerNu(dataMap, opslag);
  t.interval = setInterval(() => {
    void synchroniseerNu(dataMap, opslag);
  }, intervalMs);
  t.interval.unref();
}

/** Stopt de timers (voor tests). */
export function stopSync(): void {
  const t = toestand();
  if (t.gepland !== undefined) clearTimeout(t.gepland);
  if (t.interval !== undefined) clearInterval(t.interval);
  t.gepland = undefined;
  t.interval = undefined;
}
