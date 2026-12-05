/**
 * Integratietest tegen een lokale Supabase (`supabase start`): aanvragen met
 * bijlagen in de database en de bucket, idempotent, de mislukte mail, en de
 * synchronisatie vanaf schijf (ook na een onbereikbare Supabase).
 *
 * Elke run gebruikt eigen, willekeurige nummers en ruimt aanvragen en
 * bestanden na afloop op. Logregels blijven staan (het logboek is alleen
 * aan te vullen); daarom alleen lokaal, zie doel.setup.ts.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { schijfEnSupabaseOpslag } from "@/lib/offerte/kies-opslag";
import {
  mailMisluktBestand,
  maakRecord,
  schijfOpslag,
  type TeBewarenAanvraag,
} from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import {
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

let map: string;

beforeAll(async () => {
  map = await mkdtemp(path.join(tmpdir(), "signup-supabase-"));
});

afterAll(async () => {
  await rm(map, { recursive: true, force: true });
  for (const id of gebruikt) {
    const { data } = await client.storage.from("bijlagen").list(id);
    const paden = (data ?? []).map((bestand) => `${id}/${bestand.name}`);
    if (paden.length > 0) await client.storage.from("bijlagen").remove(paden);
  }
  if (gebruikt.length > 0) {
    await client.from("aanvragen").delete().in("id", gebruikt);
  }
});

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
    ).toEqual({ nieuw: true });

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
    expect(await opslag.zet(voor)).toEqual({ nieuw: true });
    expect(await opslag.zet(voor)).toEqual({ nieuw: false });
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
    const onbekend = randomUUID();
    const bekend = await opslag.bekend([id, onbekend]);
    expect([...bekend]).toEqual([[id, { mailMislukt: true }]]);
  });
});

describe("schijf plus Supabase, en de synchronisatie", () => {
  it("zet aanvragen op schijf (ook verdachte en met mislukte mail) alsnog in Supabase", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});

    // Supabase onbereikbaar: de aanvraag slaagt op schijf.
    const onbereikbaar = supabaseOpslag(
      supabaseKoppeling({
        SUPABASE_URL: "http://127.0.0.1:9",
        SUPABASE_SECRET_KEY: instellingen.SUPABASE_SECRET_KEY,
      }),
    );
    const naFout = vi.fn();
    const samen = schijfEnSupabaseOpslag({
      map,
      supabase: onbereikbaar,
      naFout,
    });
    const gewoon = nieuwId();
    const verdacht = nieuwId();
    const plek = await samen.bewaar(invoer(gewoon));
    await samen.bewaar(invoer(verdacht, { verdacht: true }));
    await samen.markeerMailMislukt(plek);
    expect(naFout).toHaveBeenCalled();
    expect(await rij(gewoon)).toBeNull();

    // Een aanvraag van vóór fase 2: alleen op schijf, met markering.
    const oud = nieuwId();
    const oudePlek = await schijfOpslag(map).bewaar(invoer(oud));
    await writeFile(path.join(oudePlek, mailMisluktBestand), "x");

    // De synchronisatie haalt alles in.
    const eerste = await synchroniseerMetStatus(map, opslag);
    expect(eerste).toEqual({
      soort: "klaar",
      resultaat: { aantal: 3, toegevoegd: 3, mislukt: [] },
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
    expect(await synchroniseerMetStatus(map, opslag)).toEqual({
      soort: "klaar",
      resultaat: { aantal: 3, toegevoegd: 0, mislukt: [] },
    });

    // Met een bereikbare Supabase zet het formulier hem meteen neer.
    const direct = nieuwId();
    await schijfEnSupabaseOpslag({ map, supabase: opslag }).bewaar(
      invoer(direct),
    );
    expect(await rij(direct)).toMatchObject({ id: direct });
  });

  it("meldt een onbereikbare Supabase in de status", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onbereikbaar = supabaseOpslag(
      supabaseKoppeling({
        SUPABASE_URL: "http://127.0.0.1:9",
        SUPABASE_SECRET_KEY: instellingen.SUPABASE_SECRET_KEY,
      }),
    );
    const uitkomst = await synchroniseerMetStatus(map, onbereikbaar);
    expect(uitkomst.soort).toBe("mislukt");
    expect(await leesSyncStatus(map)).toMatchObject({ gelukt: false });
  });
});
