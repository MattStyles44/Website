/**
 * Opruimen na de bewaartermijn (fase 6), in Supabase en op schijf.
 *
 * Volgorde (één run, dagelijks, zie opruim-taak.ts):
 *
 * 1. Supabase, per hele maand (supabase/migrations/…_opruimen_avg.sql):
 *    a. op_te_ruimen_maanden(): de maanden met aanvragen die volledig voorbij
 *       de bewaartermijn zijn, en of hun maandcijfers definitief zijn;
 *    b. een maand zonder definitieve cijfers eerst vastleggen
 *       (legMaandcijfersVast, dezelfde berekening als /beheer/cijfers);
 *       lukt dat niet, dan blijft die maand staan;
 *    c. ruim_maand_op(maand): de database weigert zelf een maand zonder
 *       definitieve cijfers en verwijdert elke aanvraag via de ene
 *       verwijderroute (met de anonieme bijdrage aan de maandcijfers).
 * 2. Bestanden in de bucket die geen aanvraag meer hebben
 *    (op_te_ruimen_bestanden()): van verwijderde aanvragen meteen, van een
 *    halve upload na twee dagen. Via de Storage API, in porties.
 * 3. ruim_hulptabellen_op() (oude tombstones, mislukte codes en bijdragen
 *    van maanden die verlopen en definitief zijn) en
 *    ruim_logboek_op() (logboek na 24 maanden).
 * 4. Schijf (DATA_DIR): aanvragen na hun bewaartermijn (per aanvraag, zoals
 *    altijd: schijfOpslag.ruimOp), en de kopie van aanvragen die in
 *    Supabase zijn verwijderd (tombstone), bijv. na een AVG-verwijdering
 *    waarvan de stap op schijf mislukte.
 *
 * Schijf en Supabase blijven zo in de pas: de schijf ruimt per aanvraag op
 * op de dag dat de termijn voorbij is, Supabase per hele maand (uiterlijk
 * een maand later). De synchronisatie zet niets terug: hij slaat verlopen
 * aanvragen op schijf over, en importeer_aanvraag weigert verlopen en
 * verwijderde nummers.
 *
 * Elke stap logt alleen aantallen, maanden en foutmeldingen van Supabase,
 * nooit gegevens van aanvragen. Een fout in een stap houdt de volgende niet
 * tegen; de run telt dan als mislukt (status voor /api/health/aanvragen).
 */
import { open, readFile, rename } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import type { Vastleggen } from "@/lib/beheer/maandcijfers";
import { schijfOpslag, verwijderSchijfkopie } from "@/lib/offerte/opslag";
import {
  bijlagenBucket,
  type BekendeAanvraag,
} from "@/lib/offerte/supabase-opslag";
import { aanvragenOpSchijf } from "@/lib/offerte/supabase-sync";
import type { SupabaseKoppeling } from "@/lib/supabase/server";

/** Zoveel paden per verzoek aan op_te_ruimen_bestanden. */
export const bestandenPerRonde = 1000;
/** Zoveel paden per verwijderverzoek aan de Storage API. */
export const padenPerVerwijdering = 100;
/** Na zoveel rondes stopt het opruimen van bestanden (de volgende dag verder). */
export const maximaleRondes = 50;

const maandenSchema = z.array(
  z.object({
    maand: z.string().regex(/^\d{4}-\d{2}-01$/),
    definitief: z.boolean(),
  }),
);
const padenSchema = z.array(z.string().min(1));
const aantalSchema = z.number().int().nonnegative();
const hulptabellenSchema = z.object({
  verwijderde_aanvragen: aantalSchema,
  mislukte_codes: aantalSchema,
  verwijderde_bijdragen: aantalSchema,
});

export interface SupabaseOpruiming {
  /** Per opgeruimde maand (JJJJ-MM) het aantal verwijderde aanvragen. */
  maanden: { maand: string; aanvragen: number }[];
  bestanden: number;
  tombstones: number;
  mislukteCodes: number;
  /** Bijdragen aan maandcijfers die niet meer nodig zijn. */
  bijdragen: number;
  logregels: number;
  /** Wat misging (zonder gegevens van aanvragen). Leeg: alles gelukt. */
  fouten: string[];
}

export interface OpruimDeps {
  koppeling: Pick<SupabaseKoppeling, "rpc" | "verwijder">;
  /** Legt deze maanden (JJJJ-MM) vast in maandcijfers. */
  legVast: (maanden: string[]) => Promise<Vastleggen>;
}

/** Stap 1 tot en met 3: alles in Supabase. Gooit nooit. */
export async function ruimSupabaseOp(
  deps: OpruimDeps,
): Promise<SupabaseOpruiming> {
  const uitkomst: SupabaseOpruiming = {
    maanden: [],
    bestanden: 0,
    tombstones: 0,
    mislukteCodes: 0,
    bijdragen: 0,
    logregels: 0,
    fouten: [],
  };
  const fout = (tekst: string) => {
    uitkomst.fouten.push(tekst);
    console.error(`Opruimen: ${tekst}`);
  };

  // 1. Hele maanden.
  try {
    await ruimMaandenOp(deps, uitkomst, fout);
  } catch (reden) {
    fout(`maanden niet opgeruimd (${tekstVan(reden)}).`);
  }

  // 2. Bestanden.
  try {
    uitkomst.bestanden = await ruimBestandenOp(deps.koppeling);
  } catch (reden) {
    fout(`bestanden niet opgeruimd (${tekstVan(reden)}).`);
  }

  // 3. Hulptabellen en logboek.
  const hulp = await deps.koppeling.rpc("ruim_hulptabellen_op", {});
  const hulpRij = hulptabellenSchema.safeParse(hulp.data);
  if (hulp.error !== null || !hulpRij.success) {
    fout(
      `tombstones en codes niet opgeruimd (${hulp.error?.message ?? "onverwacht antwoord"}).`,
    );
  } else {
    uitkomst.tombstones = hulpRij.data.verwijderde_aanvragen;
    uitkomst.mislukteCodes = hulpRij.data.mislukte_codes;
    uitkomst.bijdragen = hulpRij.data.verwijderde_bijdragen;
  }
  const logboek = await deps.koppeling.rpc("ruim_logboek_op", {});
  const logAantal = aantalSchema.safeParse(logboek.data);
  if (logboek.error !== null || !logAantal.success) {
    fout(
      `logboek niet opgeruimd (${logboek.error?.message ?? "onverwacht antwoord"}).`,
    );
  } else {
    uitkomst.logregels = logAantal.data;
  }
  return uitkomst;
}

async function ruimMaandenOp(
  deps: OpruimDeps,
  uitkomst: SupabaseOpruiming,
  fout: (tekst: string) => void,
): Promise<void> {
  const lijst = await deps.koppeling.rpc("op_te_ruimen_maanden", {});
  if (lijst.error !== null) {
    fout(`maanden niet opgevraagd (${lijst.error.message}).`);
    return;
  }
  const maanden = maandenSchema.safeParse(lijst.data);
  if (!maanden.success) {
    fout("maanden: onverwacht antwoord van Supabase.");
    return;
  }
  if (maanden.data.length === 0) return;

  // Eerst vastleggen wat nog niet definitief is. Wat dan nog ontbreekt,
  // weigert ruim_maand_op hieronder zelf.
  const ontbrekend = maanden.data
    .filter((rij) => !rij.definitief)
    .map((rij) => rij.maand.slice(0, 7));
  if (ontbrekend.length > 0) {
    const vast = await deps.legVast(ontbrekend);
    if (vast.soort === "mislukt") {
      fout(
        `maandcijfers van ${ontbrekend.join(", ")} niet vastgelegd (${vast.fout}); die maanden blijven staan.`,
      );
    }
  }

  for (const { maand } of maanden.data) {
    const { data, error } = await deps.koppeling.rpc("ruim_maand_op", {
      maand,
    });
    const aantal = aantalSchema.safeParse(data);
    if (error !== null || !aantal.success) {
      fout(
        `maand ${maand.slice(0, 7)} niet opgeruimd (${error?.message ?? "onverwacht antwoord"}).`,
      );
      continue;
    }
    uitkomst.maanden.push({ maand: maand.slice(0, 7), aanvragen: aantal.data });
  }
}

/**
 * Stap 2: de bestanden in de bucket zonder aanvraag, in porties via de
 * Storage API. Geeft het aantal; gooit bij een fout. Stopt als een ronde
 * niets oplevert (dezelfde paden komen terug), zodat het nooit blijft
 * hangen.
 */
export async function ruimBestandenOp(
  koppeling: Pick<SupabaseKoppeling, "rpc" | "verwijder">,
): Promise<number> {
  let aantal = 0;
  let vorige: string | undefined;
  for (let ronde = 0; ronde < maximaleRondes; ronde++) {
    const { data, error } = await koppeling.rpc("op_te_ruimen_bestanden", {
      maximaal: bestandenPerRonde,
    });
    if (error !== null) throw new Error(error.message);
    const paden = padenSchema.safeParse(data);
    if (!paden.success) throw new Error("onverwacht antwoord van Supabase");
    if (paden.data.length === 0) return aantal;
    const sleutel = paden.data.join("\n");
    if (sleutel === vorige) {
      throw new Error(
        "dezelfde bestanden kwamen terug; de opslag verwijdert ze niet",
      );
    }
    vorige = sleutel;
    for (
      let start = 0;
      start < paden.data.length;
      start += padenPerVerwijdering
    ) {
      const deel = paden.data.slice(start, start + padenPerVerwijdering);
      const { error: weg } = await koppeling.verwijder(bijlagenBucket, deel);
      if (weg !== null) throw new Error(weg.message);
      aantal += deel.length;
    }
  }
  return aantal;
}

export interface SchijfOpruiming {
  /** Aanvragen na hun bewaartermijn. */
  verlopen: number;
  /** Kopieën van aanvragen die in Supabase zijn verwijderd. */
  verwijderd: number;
}

/**
 * Stap 4: de schijf. Eerst aanvragen na hun bewaartermijn (zoals het
 * formulier dat ook doet), dan, als `bekend` er is (Supabase ingesteld),
 * de kopie van aanvragen met een tombstone in Supabase. Gooit bij een fout.
 */
export async function ruimSchijfOp(
  dataDir: string,
  nu: Date,
  bekend?: (ids: string[]) => Promise<Map<string, BekendeAanvraag>>,
): Promise<SchijfOpruiming> {
  const verlopen = await schijfOpslag(dataDir).ruimOp(nu);
  let verwijderd = 0;
  if (bekend !== undefined) {
    const lijst = await aanvragenOpSchijf(dataDir, nu);
    const stand = await bekend(lijst.map((item) => item.id));
    for (const item of lijst) {
      if (stand.get(item.id)?.verwijderd !== true) continue;
      verwijderd += await verwijderSchijfkopie(dataDir, item.id);
    }
  }
  return { verlopen, verwijderd };
}

// Status ----------------------------------------------------------------------

/** Het statusbestand in DATA_DIR (zonder persoonsgegevens). */
export const opruimStatusBestand = "opruimen.json";

/** Zo vaak ruimt de server op. */
export const opruimIntervalMs = 24 * 60 * 60 * 1000;
/** Zo lang na het starten volgt de eerste run (na sync en maandcijfers). */
export const opruimNaStartMs = 5 * 60 * 1000;

/** Grenzen voor de gezondheidscontrole. */
export const opruimGrenzen = {
  /** Eén mislukte dag is nog geen alarm; twee wel. */
  geenSuccesMs: 48 * 60 * 60 * 1000,
  /** Zo lang na het starten mag er nog geen gelukte run zijn. */
  opstartMs: 2 * 60 * 60 * 1000,
} as const;

const statusSchema = z.object({
  versie: z.literal(1),
  tijd: z.iso.datetime(),
  gelukt: z.boolean(),
  laatstGelukt: z.iso.datetime().optional(),
  /** Korte omschrijving van wat misging (geen gegevens van aanvragen). */
  fouten: z.array(z.string()).default([]),
  aanvragen: z.number().int().nonnegative().default(0),
  bestanden: z.number().int().nonnegative().default(0),
  schijf: z.number().int().nonnegative().default(0),
});

export type OpruimStatus = z.infer<typeof statusSchema>;

export async function schrijfOpruimStatus(
  dataMap: string,
  status: OpruimStatus,
): Promise<void> {
  const doel = path.join(dataMap, opruimStatusBestand);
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

/** De laatste status, of `undefined`. Gooit bij een kapot bestand. */
export async function leesOpruimStatus(
  dataMap: string,
): Promise<OpruimStatus | undefined> {
  let tekst: string;
  try {
    tekst = await readFile(path.join(dataMap, opruimStatusBestand), "utf8");
  } catch (fout) {
    if ((fout as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw fout;
  }
  const uitkomst = statusSchema.safeParse(JSON.parse(tekst));
  if (!uitkomst.success) throw new Error(`${opruimStatusBestand} klopt niet.`);
  return uitkomst.data;
}

/**
 * Of het opruimen aandacht vraagt: geen gelukte run in 48 uur (of nog nooit,
 * na de opstarttijd). De reden is voor het log, niet voor de respons.
 */
export function beoordeelOpruimStatus(
  status: OpruimStatus | undefined,
  { nu, opgestart }: { nu: Date; opgestart: Date },
): string | undefined {
  const netGestart =
    nu.getTime() - opgestart.getTime() < opruimGrenzen.opstartMs;
  const laatsteFout =
    status !== undefined && !status.gelukt
      ? ` Laatste run (${status.tijd}): ${status.fouten.join(" ") || "onbekende fout"}`
      : "";
  if (status?.laatstGelukt === undefined) {
    return netGestart
      ? undefined
      : `Opruimen: er is nog geen opruimronde gelukt.${laatsteFout}`;
  }
  const sinds = nu.getTime() - Date.parse(status.laatstGelukt);
  if (sinds > opruimGrenzen.geenSuccesMs && !netGestart) {
    return `Opruimen: de laatste gelukte opruimronde was op ${status.laatstGelukt}.${laatsteFout}`;
  }
  return undefined;
}

export interface OpruimUitkomst {
  gelukt: boolean;
  supabase?: SupabaseOpruiming;
  schijf?: SchijfOpruiming;
  fouten: string[];
}

/**
 * Eén volledige run: Supabase (als `supabase` er is), dan de schijf (als
 * `dataDir` er is), met de status in DATA_DIR. Gooit nooit.
 */
export async function ruimAllesOp({
  dataDir,
  supabase,
  bekend,
  nu = () => new Date(),
}: {
  dataDir: string | undefined;
  supabase: OpruimDeps | undefined;
  bekend?: (ids: string[]) => Promise<Map<string, BekendeAanvraag>>;
  nu?: () => Date;
}): Promise<OpruimUitkomst> {
  const uitkomst: OpruimUitkomst = { gelukt: true, fouten: [] };
  if (supabase !== undefined) {
    uitkomst.supabase = await ruimSupabaseOp(supabase);
    uitkomst.fouten.push(...uitkomst.supabase.fouten);
  }
  if (dataDir !== undefined) {
    try {
      uitkomst.schijf = await ruimSchijfOp(dataDir, nu(), bekend);
    } catch (reden) {
      const tekst = `schijf niet opgeruimd (${tekstVan(reden)}).`;
      console.error(`Opruimen: ${tekst}`);
      uitkomst.fouten.push(tekst);
    }
  }
  uitkomst.gelukt = uitkomst.fouten.length === 0;

  const aanvragen =
    uitkomst.supabase?.maanden.reduce((som, m) => som + m.aanvragen, 0) ?? 0;
  const bestanden = uitkomst.supabase?.bestanden ?? 0;
  const schijf =
    (uitkomst.schijf?.verlopen ?? 0) + (uitkomst.schijf?.verwijderd ?? 0);
  if (aanvragen + bestanden + schijf > 0 || !uitkomst.gelukt) {
    console.info(
      `Opruimen: ${aanvragen} aanvragen in Supabase (${uitkomst.supabase?.maanden.map((m) => m.maand).join(", ") || "geen maand"}), ${bestanden} bestanden, ${schijf} mappen op schijf${uitkomst.gelukt ? "" : `, ${uitkomst.fouten.length} fout(en)`}.`,
    );
  }

  if (dataDir !== undefined) {
    try {
      const vorige = await leesOpruimStatus(dataDir).catch(() => undefined);
      const tijd = nu().toISOString();
      await schrijfOpruimStatus(dataDir, {
        versie: 1,
        tijd,
        gelukt: uitkomst.gelukt,
        laatstGelukt: uitkomst.gelukt ? tijd : vorige?.laatstGelukt,
        fouten: uitkomst.fouten.map((tekst) => tekst.slice(0, 300)),
        aanvragen,
        bestanden,
        schijf,
      });
    } catch (reden) {
      console.error(`Opruimen: status niet geschreven (${tekstVan(reden)}).`);
    }
  }
  return uitkomst;
}

function tekstVan(reden: unknown): string {
  return (reden instanceof Error ? reden.message : String(reden)).slice(0, 300);
}
