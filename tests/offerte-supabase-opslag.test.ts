import { afterEach, describe, expect, it, vi } from "vitest";

import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { maakRecord, type TeBewarenAanvraag } from "@/lib/offerte/opslag";
import {
  aanvraagRij,
  bijlageRijen,
  bijlagenBucket,
  opslagPad,
  opslagType,
  supabaseOpslag,
} from "@/lib/offerte/supabase-opslag";
import { opslagTypen } from "@/lib/offerte/uploads";
import type {
  SupabaseKoppeling,
  SupabaseUitkomst,
} from "@/lib/supabase/server";

const ID = "0b7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c11";
const NU = new Date("2026-06-01T08:00:00Z");

const aanvraag: Aanvraag = {
  naam: "Sara Mulder",
  bedrijfsnaam: "Mulder Interieur",
  email: "sara@mulder.nl",
  telefoon: "+31 6 1234 5678",
  plaats: "Emmen",
  toelichting: "Graag snel.",
  categorie: "voertuigreclame",
  dienst: "autobelettering",
  details: { merk: "Ford", aantalVoertuigen: 4 },
};

const pdf = new Uint8Array([1, 2, 3]);
const eps = new Uint8Array([4, 5]);

function invoer(extra: Partial<TeBewarenAanvraag> = {}): TeBewarenAanvraag {
  return {
    id: ID,
    ontvangen: NU,
    aanvraag,
    bijlagen: [
      { naam: "Plan.PDF", type: "application/pdf", inhoud: pdf },
      { naam: "logo.eps", type: "application/octet-stream", inhoud: eps },
    ],
    ...extra,
  };
}

type Aanroep =
  | { soort: "upload"; bucket: string; pad: string; type: string }
  | { soort: "rpc"; functie: string; argumenten: Record<string, unknown> }
  | { soort: "verwijder"; bucket: string; paden: string[] }
  | { soort: "bucket"; naam: string };

/**
 * Een nep-Supabase die zich gedraagt als de echte: bestanden overschrijven
 * (upsert), importeer_aanvraag met "on conflict do nothing" en
 * verwijderde aanvragen, en bekende_aanvragen.
 */
function nepKoppeling(
  fouten: { upload?: string; rpc?: string; bucket?: string } = {},
) {
  const aanroepen: Aanroep[] = [];
  const bestanden = new Map<string, Uint8Array>();
  const aanvragen = new Map<string, Record<string, unknown>>();
  const bijlagen = new Map<string, Record<string, unknown>>();
  const verwijderd = new Set<string>();
  const fout = (bericht?: string) =>
    bericht === undefined ? null : { message: bericht };

  const koppeling: SupabaseKoppeling = {
    async upload(bucket, pad, inhoud, type) {
      aanroepen.push({ soort: "upload", bucket, pad, type });
      if (fouten.upload) return { error: fout(fouten.upload) };
      bestanden.set(pad, inhoud);
      return { error: null };
    },
    async rpc(functie, argumenten): Promise<SupabaseUitkomst> {
      aanroepen.push({ soort: "rpc", functie, argumenten });
      if (fouten.rpc) return { data: null, error: fout(fouten.rpc) };
      if (functie === "importeer_aanvraag") {
        const rij = argumenten.rij as Record<string, unknown>;
        const id = String(rij.id);
        if (verwijderd.has(id)) return { data: "verwijderd", error: null };
        const nieuw = !aanvragen.has(id);
        if (nieuw) aanvragen.set(id, { ...rij, mail_mislukt: false });
        for (const bijlage of argumenten.bijlagen as Record<
          string,
          unknown
        >[]) {
          if (!bijlagen.has(String(bijlage.opslagpad))) {
            bijlagen.set(String(bijlage.opslagpad), bijlage);
          }
        }
        if (rij.mail_mislukt === true) {
          aanvragen.set(id, { ...aanvragen.get(id), mail_mislukt: true });
        }
        return { data: nieuw ? "nieuw" : "bestond", error: null };
      }
      if (functie === "markeer_mail_mislukt") {
        const id = String(argumenten.aanvraag);
        const bestaand = aanvragen.get(id);
        if (bestaand) aanvragen.set(id, { ...bestaand, mail_mislukt: true });
        return { data: bestaand !== undefined, error: null };
      }
      if (functie === "aantal_mail_mislukt") {
        const behalve = argumenten.behalve as string[];
        return {
          data: [...aanvragen].filter(
            ([id, rij]) => rij.mail_mislukt === true && !behalve.includes(id),
          ).length,
          error: null,
        };
      }
      if (functie === "bekende_aanvragen") {
        const nummers = argumenten.nummers as string[];
        return {
          data: nummers
            .filter((id) => aanvragen.has(id) || verwijderd.has(id))
            .map((id) => ({
              id,
              verwijderd: !aanvragen.has(id),
              mail_mislukt: aanvragen.get(id)?.mail_mislukt === true,
              mail_afgehandeld: false,
            })),
          error: null,
        };
      }
      return { data: null, error: { message: "onbekende functie" } };
    },
    async verwijder(bucket, paden) {
      aanroepen.push({ soort: "verwijder", bucket, paden });
      for (const pad of paden) bestanden.delete(pad);
      return { error: null };
    },
    async bucket(naam) {
      aanroepen.push({ soort: "bucket", naam });
      return { error: fout(fouten.bucket) };
    },
  };
  return { koppeling, aanroepen, bestanden, aanvragen, bijlagen, verwijderd };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("kolommen voor Supabase", () => {
  it("vult elke kolom van aanvragen uit het record", () => {
    const record = maakRecord(invoer());
    expect(aanvraagRij(record, { verdacht: true, mailMislukt: false })).toEqual(
      {
        id: ID,
        ontvangen: "2026-06-01T08:00:00.000Z",
        verdacht: true,
        mail_mislukt: false,
        grote_klus: true,
        categorie: "voertuigreclame",
        dienst: "autobelettering",
        naam: "Sara Mulder",
        bedrijf: "Mulder Interieur",
        email: "sara@mulder.nl",
        telefoon: "+31 6 1234 5678",
        plaats: "Emmen",
        toelichting: "Graag snel.",
        details: { merk: "Ford", aantalVoertuigen: 4 },
        record,
      },
    );
  });

  it("zet ontbrekende optionele velden op null", () => {
    const record = maakRecord(
      invoer({
        aanvraag: {
          naam: "Piet",
          email: "piet@example.com",
          telefoon: "0612345678",
          plaats: "Assen",
          categorie: "ontwerp",
          details: {},
        },
      }),
    );
    expect(
      aanvraagRij(record, { verdacht: false, mailMislukt: true }),
    ).toMatchObject({
      dienst: null,
      bedrijf: null,
      toelichting: null,
      grote_klus: false,
      mail_mislukt: true,
      details: {},
    });
  });

  it("geeft bijlagen het type van de server, in de map van de aanvraag", () => {
    expect(bijlageRijen(maakRecord(invoer()))).toEqual([
      {
        naam: "Plan.PDF",
        type: "application/pdf",
        bytes: 3,
        opslagpad: `${ID}/bijlage-1.pdf`,
      },
      {
        naam: "logo.eps",
        type: "application/postscript",
        bytes: 2,
        opslagpad: `${ID}/bijlage-2.eps`,
      },
    ]);
  });

  it("kent het type van elke toegestane extensie, en weigert de rest", () => {
    for (const [ext, type] of Object.entries(opslagTypen)) {
      expect(opslagType(`bijlage-1.${ext}`)).toBe(type);
    }
    expect(() => opslagType("bijlage-1.bin")).toThrow(/onbekend/);
    expect(() => opslagType("bijlage-1.toString")).toThrow(/onbekend/);
  });

  it("maakt geen pad buiten de map van de aanvraag", () => {
    expect(() => opslagPad(ID, "../x.pdf")).toThrow(/ongeldig pad/);
    expect(() => opslagPad("../kort", "bijlage-1.pdf")).toThrow(/ongeldig/);
  });
});

describe("supabaseOpslag", () => {
  it("zet eerst de bestanden (type uit opslagTypen), dan de rijen in één aanroep", async () => {
    const nep = nepKoppeling();
    const record = maakRecord(invoer());
    expect(
      await supabaseOpslag(nep.koppeling).zet({
        record,
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, eps],
      }),
    ).toBe("nieuw");

    expect(nep.aanroepen).toEqual([
      {
        soort: "upload",
        bucket: bijlagenBucket,
        pad: `${ID}/bijlage-1.pdf`,
        type: "application/pdf",
      },
      {
        soort: "upload",
        bucket: bijlagenBucket,
        pad: `${ID}/bijlage-2.eps`,
        type: "application/postscript",
      },
      {
        soort: "rpc",
        functie: "importeer_aanvraag",
        argumenten: {
          rij: aanvraagRij(record, { verdacht: false, mailMislukt: false }),
          bijlagen: bijlageRijen(record),
        },
      },
    ]);
    expect(nep.bestanden.get(`${ID}/bijlage-2.eps`)).toEqual(eps);
  });

  it("is idempotent: twee keer zetten geeft één aanvraag en geen dubbele bestanden", async () => {
    const nep = nepKoppeling();
    const opslag = supabaseOpslag(nep.koppeling);
    const aanvraag = {
      record: maakRecord(invoer()),
      verdacht: true,
      mailMislukt: false,
      inhoud: [pdf, eps],
    };
    expect(await opslag.zet(aanvraag)).toBe("nieuw");
    expect(await opslag.zet(aanvraag)).toBe("bestond");
    expect(nep.aanvragen.size).toBe(1);
    expect(nep.bijlagen.size).toBe(2);
    expect(nep.bestanden.size).toBe(2);
  });

  it("zet geen rijen als een bestand niet in de opslag komt", async () => {
    const nep = nepKoppeling({ upload: "bucket weigert" });
    await expect(
      supabaseOpslag(nep.koppeling).zet({
        record: maakRecord(invoer()),
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, eps],
      }),
    ).rejects.toThrow(/bijlage-1\.pdf niet in de opslag gezet: bucket weigert/);
    expect(nep.aanroepen.some((a) => a.soort === "rpc")).toBe(false);
  });

  it("meldt een fout van de database met het nummer van de aanvraag", async () => {
    const nep = nepKoppeling({ rpc: "verbinding verbroken" });
    await expect(
      supabaseOpslag(nep.koppeling).zet({
        record: maakRecord(invoer({ bijlagen: [] })),
        verdacht: false,
        mailMislukt: false,
        inhoud: [],
      }),
    ).rejects.toThrow(`Aanvraag ${ID}: niet in de database gezet`);
  });

  it("weigert bestanden die niet bij het record passen", async () => {
    const opslag = supabaseOpslag(nepKoppeling().koppeling);
    const record = maakRecord(invoer());
    await expect(
      opslag.zet({
        record,
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf],
      }),
    ).rejects.toThrow(/1 bestanden voor 2 bijlagen/);
    await expect(
      opslag.zet({
        record,
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, pdf],
      }),
    ).rejects.toThrow(/heeft 3 bytes, verwacht 2/);
  });

  it("markeert een mislukte mail via markeer_mail_mislukt", async () => {
    const nep = nepKoppeling();
    await supabaseOpslag(nep.koppeling).markeerMailMislukt(ID);
    expect(nep.aanroepen).toEqual([
      {
        soort: "rpc",
        functie: "markeer_mail_mislukt",
        argumenten: { aanvraag: ID },
      },
    ]);
    await expect(
      supabaseOpslag(
        nepKoppeling({ rpc: "kapot" }).koppeling,
      ).markeerMailMislukt(ID),
    ).rejects.toThrow(/mislukte mail niet gemarkeerd: kapot/);
  });

  it("zet een verwijderde aanvraag niet terug en haalt de bestanden weer weg", async () => {
    const nep = nepKoppeling();
    nep.verwijderd.add(ID);
    expect(
      await supabaseOpslag(nep.koppeling).zet({
        record: maakRecord(invoer()),
        verdacht: false,
        mailMislukt: false,
        inhoud: [pdf, eps],
      }),
    ).toBe("verwijderd");
    expect(nep.aanvragen.size).toBe(0);
    expect(nep.bestanden.size).toBe(0);
    expect(nep.aanroepen.at(-1)).toEqual({
      soort: "verwijder",
      bucket: bijlagenBucket,
      paden: [`${ID}/bijlage-1.pdf`, `${ID}/bijlage-2.eps`],
    });
  });

  it("telt mislukte mails in Supabase, zonder de opgegeven nummers", async () => {
    const nep = nepKoppeling();
    const opslag = supabaseOpslag(nep.koppeling);
    await opslag.zet({
      record: maakRecord(invoer({ bijlagen: [] })),
      verdacht: false,
      mailMislukt: true,
      inhoud: [],
    });
    expect(await opslag.telMailMislukt([])).toBe(1);
    expect(await opslag.telMailMislukt([ID])).toBe(0);
    await expect(
      supabaseOpslag(nepKoppeling({ rpc: "weg" }).koppeling).telMailMislukt([]),
    ).rejects.toThrow(/niet geteld: weg/);
  });

  it("controleert of database en opslag bereikbaar zijn", async () => {
    const nep = nepKoppeling();
    await supabaseOpslag(nep.koppeling).controleerBereikbaar();
    expect(nep.aanroepen).toEqual([
      {
        soort: "rpc",
        functie: "bekende_aanvragen",
        argumenten: { nummers: [] },
      },
      { soort: "bucket", naam: bijlagenBucket },
    ]);
    await expect(
      supabaseOpslag(
        nepKoppeling({ rpc: "fetch failed" }).koppeling,
      ).controleerBereikbaar(),
    ).rejects.toThrow(/database niet bereikbaar: fetch failed/);
    await expect(
      supabaseOpslag(
        nepKoppeling({ bucket: "Bucket not found" }).koppeling,
      ).controleerBereikbaar(),
    ).rejects.toThrow(/opslag niet bereikbaar: Bucket not found/);
  });

  it("vraagt in delen van 500 op wat Supabase van de aanvragen weet", async () => {
    const nep = nepKoppeling();
    const opslag = supabaseOpslag(nep.koppeling);
    await opslag.zet({
      record: maakRecord(invoer({ bijlagen: [] })),
      verdacht: false,
      mailMislukt: true,
      inhoud: [],
    });
    const ids = [
      ID,
      ...Array.from({ length: 600 }, (_, i) => `onbekend-${i}-000`),
    ];
    nep.aanroepen.length = 0;
    const bekend = await opslag.bekend(ids);
    expect([...bekend]).toEqual([
      [ID, { verwijderd: false, mailMislukt: true, mailAfgehandeld: false }],
    ]);
    const delen = nep.aanroepen.flatMap((a) =>
      a.soort === "rpc" ? [(a.argumenten.nummers as string[]).length] : [],
    );
    expect(delen).toEqual([500, 101]);
  });

  it("gooit bij een fout of een onverwacht antwoord van Supabase", async () => {
    await expect(
      supabaseOpslag(nepKoppeling({ rpc: "weg" }).koppeling).bekend([ID]),
    ).rejects.toThrow(/Aanvragen niet gelezen: weg/);
    const raar = nepKoppeling();
    raar.koppeling.rpc = async () => ({
      data: [{ id: 1 }],
      error: null,
    });
    await expect(supabaseOpslag(raar.koppeling).bekend([ID])).rejects.toThrow(
      /onverwacht antwoord/,
    );
  });
});
