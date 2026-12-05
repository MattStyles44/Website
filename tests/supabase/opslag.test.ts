/**
 * Integratietest tegen een lokale Supabase (`supabase start`): aanvragen met
 * bijlagen in de database en de bucket, idempotent, de mislukte mail, en de
 * synchronisatie vanaf schijf (ook na een onbereikbare Supabase, tegelijk
 * met het formulier, na een afgehandelde mail en na verwijderen).
 *
 * Elke run gebruikt eigen, willekeurige nummers en ruimt aanvragen en
 * bestanden na afloop op. Logregels blijven staan (het logboek is alleen
 * aan te vullen); daarom alleen lokaal, zie doel.setup.ts.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, afterEach, describe, expect, inject, it, vi } from "vitest";

import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { supabaseKopie } from "@/lib/offerte/kies-opslag";
import {
  mailMisluktBestand,
  maakRecord,
  schijfOpslag,
  type TeBewarenAanvraag,
} from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import {
  beoordeelSyncStatus,
  leesSyncStatus,
  synchroniseerMetStatus,
} from "@/lib/offerte/supabase-sync";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

const instellingen = {
  SUPABASE_URL: inject("supabaseUrl"),
  SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
};
const client = maakServiceClient(instellingen);
const opslag = supabaseOpslag(supabaseKoppeling(instellingen));

/** Alle nummers van deze run, om na afloop op te ruimen. */
const gebruikt: string[] = [];
function nieuwId(): string {
  const id = randomUUID();
  gebruikt.push(id);
  return id;
}

const aanvraag: Aanvraag = {
  naam: "Sara Mulder",
  bedrijfsnaam: "Mulder Interieur",
  email: "sara@mulder.nl",
  telefoon: "0612345678",
  plaats: "Emmen",
  toelichting: "Fotobehang voor de kantine.",
  categorie: "interieur",
  dienst: "fotobehang",
  details: { breedteCm: 450, hoogteCm: 270 },
};

const pdf = new TextEncoder().encode("%PDF-1.4 test");
const eps = new TextEncoder().encode("%!PS-Adobe-3.0 EPSF-3.0");

function invoer(id: string, extra: Partial<TeBewarenAanvraag> = {}) {
  return {
    id,
    ontvangen: new Date(),
    aanvraag,
    bijlagen: [
      { naam: "muur.pdf", type: "application/pdf", inhoud: pdf },
      // EPS komt uit de browser vaak als octet-stream.
      { naam: "logo.eps", type: "application/octet-stream", inhoud: eps },
    ],
    ...extra,
  } satisfies TeBewarenAanvraag;
}

async function rij(id: string) {
  const { data, error } = await client
    .from("aanvragen")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  expect(error).toBeNull();
  return data as Record<string, unknown> | null;
}

async function bijlagen(id: string) {
  const { data, error } = await client
    .from("bijlagen")
    .select("naam, type, bytes, opslagpad")
    .eq("aanvraag_id", id)
    .order("opslagpad");
  expect(error).toBeNull();
  return data;
}

/** Een eigen DATA_DIR per test. */
const mappen: string[] = [];
async function nieuweMap(): Promise<string> {
  const map = await mkdtemp(path.join(tmpdir(), "signup-supabase-"));
  mappen.push(map);
  return map;
}

const onbereikbaar = supabaseOpslag(
  supabaseKoppeling({
    SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_SECRET_KEY: instellingen.SUPABASE_SECRET_KEY,
  }),
);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const map of mappen) await rm(map, { recursive: true, force: true });
  for (const id of gebruikt) {
    const { data } = await client.storage.from("bijlagen").list(id);
    const paden = (data ?? []).map((bestand) => `${id}/${bestand.name}`);
    if (paden.length > 0) await client.storage.from("bijlagen").remove(paden);
  }
  if (gebruikt.length > 0) {
    await client.from("aanvragen").delete().in("id", gebruikt);
    await client.from("verwijderde_aanvragen").delete().in("id", gebruikt);
  }
});

function stil() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
}

describe("supabaseOpslag tegen een lokale Supabase", () => {
  it("zet de aanvraag, de bijlage-rijen en de bestanden neer", async () => {
    const id = nieuwId();
    const record = maakRecord(invoer(id));
    expect(
      await opslag.zet({
        record,
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, eps],
      }),
    ).toBe("nieuw");

    expect(await rij(id)).toMatchObject({
      id,
      status: "nieuw",
      verdacht: false,
      mail_mislukt: false,
      grote_klus: false,
      categorie: "interieur",
      dienst: "fotobehang",
      naam: "Sara Mulder",
      bedrijf: "Mulder Interieur",
      email: "sara@mulder.nl",
      telefoon: "0612345678",
      plaats: "Emmen",
      toelichting: "Fotobehang voor de kantine.",
      details: { breedteCm: 450, hoogteCm: 270 },
      record: JSON.parse(JSON.stringify(record)),
    });
    expect(await bijlagen(id)).toEqual([
      {
        naam: "muur.pdf",
        type: "application/pdf",
        bytes: pdf.byteLength,
        opslagpad: `${id}/bijlage-1.pdf`,
      },
      {
        naam: "logo.eps",
        type: "application/postscript",
        bytes: eps.byteLength,
        opslagpad: `${id}/bijlage-2.eps`,
      },
    ]);

    // Het bestand staat er, met het type van de server (niet octet-stream).
    const { data: lijst } = await client.storage.from("bijlagen").list(id);
    expect(
      (lijst ?? [])
        .map((bestand) => [bestand.name, bestand.metadata?.mimetype])
        .sort(),
    ).toEqual([
      ["bijlage-1.pdf", "application/pdf"],
      ["bijlage-2.eps", "application/postscript"],
    ]);
    const { data: blob } = await client.storage
      .from("bijlagen")
      .download(`${id}/bijlage-2.eps`);
    expect(new Uint8Array((await blob?.arrayBuffer()) ?? [])).toEqual(eps);
  });

  it("is idempotent: opnieuw zetten geeft geen fout en geen dubbele rijen", async () => {
    const id = nieuwId();
    const voor = {
      record: maakRecord(invoer(id)),
      verdacht: true,
      mailMislukt: false,
      inhoud: [pdf, eps],
    };
    expect(await opslag.zet(voor)).toBe("nieuw");
    expect(await opslag.zet(voor)).toBe("bestond");
    expect(await bijlagen(id)).toHaveLength(2);
    const { data } = await client.storage.from("bijlagen").list(id);
    expect(data).toHaveLength(2);
    expect(await rij(id)).toMatchObject({ verdacht: true });
  });

  it("markeert een mislukte mail en weet welke aanvragen er al zijn", async () => {
    const id = nieuwId();
    await opslag.zet({
      record: maakRecord(invoer(id, { bijlagen: [] })),
      verdacht: false,
      mailMislukt: false,
      inhoud: [],
    });
    await opslag.markeerMailMislukt(id);
    expect(await rij(id)).toMatchObject({ mail_mislukt: true });
    const bekend = await opslag.bekend([id, randomUUID()]);
    expect([...bekend]).toEqual([
      [id, { verwijderd: false, mailMislukt: true, mailAfgehandeld: false }],
    ]);
  });

  it("controleert de bereikbaarheid van database en opslag", async () => {
    await expect(opslag.controleerBereikbaar()).resolves.toBeUndefined();
    await expect(onbereikbaar.controleerBereikbaar()).rejects.toThrow(
      /niet bereikbaar/,
    );
  });
});

describe("kopie en synchronisatie", () => {
  it("zet aanvragen op schijf (ook verdachte en met mislukte mail) alsnog in Supabase", async () => {
    stil();
    const map = await nieuweMap();
    const schijf = schijfOpslag(map);

    // Supabase onbereikbaar: op schijf staat hij, de kopie plant een sync.
    const naFout = vi.fn();
    const gewoon = nieuwId();
    const verdacht = nieuwId();
    const plek = await schijf.bewaar(invoer(gewoon));
    await schijf.markeerMailMislukt(plek);
    await supabaseKopie(onbereikbaar, naFout).zet(invoer(gewoon), {
      mailMislukt: true,
      opSchijf: true,
    });
    await schijf.bewaar(invoer(verdacht, { verdacht: true }));
    expect(naFout).toHaveBeenCalledOnce();
    expect(await rij(gewoon)).toBeNull();

    // Een aanvraag van vóór fase 2: alleen op schijf, met markering.
    const oud = nieuwId();
    const oudePlek = await schijf.bewaar(invoer(oud));
    await writeFile(path.join(oudePlek, mailMisluktBestand), "x");

    // De synchronisatie haalt alles in.
    expect(await synchroniseerMetStatus(map, opslag)).toMatchObject({
      soort: "klaar",
      resultaat: { aantal: 3, toegevoegd: 3, overgeslagen: 0, mislukt: [] },
    });
    expect(await rij(gewoon)).toMatchObject({
      verdacht: false,
      mail_mislukt: true,
    });
    expect(await rij(verdacht)).toMatchObject({
      verdacht: true,
      mail_mislukt: false,
    });
    expect(await rij(oud)).toMatchObject({ mail_mislukt: true });
    expect(await bijlagen(verdacht)).toHaveLength(2);
    expect(await leesSyncStatus(map)).toMatchObject({
      gelukt: true,
      toegevoegd: 3,
    });

    // Nog een keer: niets nieuws, geen fout.
    expect(await synchroniseerMetStatus(map, opslag)).toMatchObject({
      soort: "klaar",
      resultaat: { aantal: 3, toegevoegd: 0, overgeslagen: 0, mislukt: [] },
    });
  });

  it("verdraagt het formulier en de synchronisatie tegelijk op dezelfde aanvraag", async () => {
    stil();
    const map = await nieuweMap();
    const id = nieuwId();
    await schijfOpslag(map).bewaar(invoer(id));
    const naFout = vi.fn();
    const [, sync] = await Promise.all([
      supabaseKopie(opslag, naFout).zet(invoer(id), {
        mailMislukt: false,
        opSchijf: true,
      }),
      synchroniseerMetStatus(map, opslag),
    ]);
    expect(sync.soort).toBe("klaar");
    // Hoe het ook uitpakte: daarna staat alles er precies één keer.
    expect(await synchroniseerMetStatus(map, opslag)).toMatchObject({
      soort: "klaar",
      resultaat: { aantal: 1, toegevoegd: 0, overgeslagen: 0, mislukt: [] },
    });
    expect(await rij(id)).toMatchObject({ id });
    expect(await bijlagen(id)).toHaveLength(2);
    const { data } = await client.storage.from("bijlagen").list(id);
    expect(data).toHaveLength(2);
  });

  it("zet een mislukte mail niet opnieuw aan nadat een beheerder hem afhandelde", async () => {
    stil();
    const map = await nieuweMap();
    const id = nieuwId();
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(id));
    await schijf.markeerMailMislukt(plek);
    await synchroniseerMetStatus(map, opslag);
    expect(await rij(id)).toMatchObject({ mail_mislukt: true });

    // Afhandelen zoals markeer_mail_afgehandeld() doet: de trigger schrijft
    // de logregel mail_afgehandeld. De markering op schijf blijft staan.
    const { error } = await client
      .from("aanvragen")
      .update({ mail_mislukt: false })
      .eq("id", id);
    expect(error).toBeNull();

    await synchroniseerMetStatus(map, opslag);
    expect(await rij(id)).toMatchObject({ mail_mislukt: false });
    const { data: regels } = await client
      .from("logboek")
      .select("actie")
      .eq("aanvraag_id", id)
      .order("id");
    expect((regels ?? []).map((regel) => regel.actie)).toEqual([
      "mail_mislukt",
      "mail_afgehandeld",
    ]);
  });

  it("zet een verwijderde aanvraag niet terug, en laat geen bestanden achter", async () => {
    stil();
    const map = await nieuweMap();
    const id = nieuwId();
    await schijfOpslag(map).bewaar(invoer(id));
    await synchroniseerMetStatus(map, opslag);
    expect(await rij(id)).toMatchObject({ id });

    // Verwijderen zoals fase 6: eerst verwijder_aanvraag (tombstone en rij
    // in één transactie), dan de bestanden.
    const { data: was, error } = await client.rpc("verwijder_aanvraag", {
      aanvraag: id,
    });
    expect(error).toBeNull();
    expect(was).toBe(true);
    await client.storage
      .from("bijlagen")
      .remove([`${id}/bijlage-1.pdf`, `${id}/bijlage-2.eps`]);

    expect(await synchroniseerMetStatus(map, opslag)).toMatchObject({
      soort: "klaar",
      resultaat: { aantal: 1, toegevoegd: 0, overgeslagen: 1, mislukt: [] },
    });
    // Ook rechtstreeks (zoals het formulier): niets terug, bestanden weg.
    expect(
      await opslag.zet({
        record: maakRecord(invoer(id)),
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, eps],
      }),
    ).toBe("verwijderd");
    expect(await rij(id)).toBeNull();
    const { data } = await client.storage.from("bijlagen").list(id);
    expect(data ?? []).toEqual([]);
  });

  it("geeft alarm voor een mislukte mail die alleen in Supabase staat, tot hij is afgehandeld", async () => {
    stil();
    const map = await nieuweMap();
    const id = nieuwId();
    const naAlleenInSupabase = vi.fn();
    // Het noodgeval: niet op schijf, mail mislukt, kopie gelukt.
    expect(
      await supabaseKopie(opslag, undefined, naAlleenInSupabase).zet(
        invoer(id),
        { mailMislukt: true, opSchijf: false },
      ),
    ).toBe(true);
    expect(naAlleenInSupabase).toHaveBeenCalledOnce();

    await synchroniseerMetStatus(map, opslag);
    const voor = (await leesSyncStatus(map))?.mailMisluktAlleenInSupabase ?? 0;
    expect(voor).toBeGreaterThanOrEqual(1);
    expect(
      beoordeelSyncStatus(await leesSyncStatus(map), {
        nu: new Date(),
        opgestart: new Date(),
      }),
    ).toMatch(/alleen in Supabase/);

    // Afhandelen zoals markeer_mail_afgehandeld() doet.
    await client.from("aanvragen").update({ mail_mislukt: false }).eq("id", id);
    await synchroniseerMetStatus(map, opslag);
    expect((await leesSyncStatus(map))?.mailMisluktAlleenInSupabase).toBe(
      voor - 1,
    );
  });

  it("meldt een onbereikbare Supabase in de status, met de laatste gelukte keer", async () => {
    stil();
    const map = await nieuweMap();
    await synchroniseerMetStatus(map, opslag);
    const gelukt = (await leesSyncStatus(map))?.laatstGelukt;
    expect(gelukt).toBeDefined();
    const uitkomst = await synchroniseerMetStatus(map, onbereikbaar);
    expect(uitkomst.soort).toBe("mislukt");
    expect(await leesSyncStatus(map)).toMatchObject({
      gelukt: false,
      laatstGelukt: gelukt,
    });
  });
});
