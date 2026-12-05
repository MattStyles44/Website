import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gezondheid } from "@/lib/gezondheid";
import { geheugenTransport } from "@/lib/mail";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { kiesOpslag, schijfEnSupabaseOpslag } from "@/lib/offerte/kies-opslag";
import { schijfOpslag, type TeBewarenAanvraag } from "@/lib/offerte/opslag";
import type {
  AanvraagVoorSupabase,
  SupabaseOpslag,
} from "@/lib/offerte/supabase-opslag";
import {
  aanvragenOpSchijf,
  beoordeelSyncStatus,
  gezondheidsGrenzen,
  leesSyncStatus,
  metSyncSlot,
  schrijfSyncStatus,
  synchroniseer,
  synchroniseerMetStatus,
  synchroniseerNu,
  syncSlotBestand,
  type SyncStatus,
} from "@/lib/offerte/supabase-sync";
import { maakRateLimiter } from "@/lib/offerte/spam";
import { verwerkAanvraag } from "@/lib/offerte/verwerk";

const NU = new Date("2026-06-01T08:00:00Z");
const ID = "0b7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c11";
const ID2 = "1c8d7f3f-6e1b-4d2f-8b54-3f4c9f2e0d22";
const ID3 = "2d9e8a4a-7f2c-4e3a-9c65-4a5d0a3f1e33";

const aanvraag: Aanvraag = {
  naam: "Sara Mulder",
  email: "sara@mulder.nl",
  telefoon: "0612345678",
  plaats: "Emmen",
  categorie: "interieur",
  details: { breedteCm: 450 },
};

function invoer(
  id: string,
  extra: Partial<TeBewarenAanvraag> = {},
): TeBewarenAanvraag {
  return {
    id,
    ontvangen: NU,
    aanvraag,
    bijlagen: [
      {
        naam: "muur.pdf",
        type: "application/pdf",
        inhoud: new Uint8Array([1, 2, 3]),
      },
    ],
    ...extra,
  };
}

/**
 * Een nep-Supabase in het geheugen, met de regels van de database: geen
 * dubbele aanvragen, en een afgehandelde mail gaat niet opnieuw aan.
 */
function nepSupabase(gedrag: { zet?: () => Promise<void> } = {}) {
  const aanvragen = new Map<
    string,
    { aanvraag: AanvraagVoorSupabase; mailMislukt: boolean }
  >();
  const afgehandeld = new Set<string>();
  const opslag: SupabaseOpslag & { bekendFout?: Error } = {
    async zet(invoer) {
      await gedrag.zet?.();
      const nieuw = !aanvragen.has(invoer.record.id);
      if (nieuw) {
        aanvragen.set(invoer.record.id, {
          aanvraag: invoer,
          mailMislukt: false,
        });
      }
      if (invoer.mailMislukt) await this.markeerMailMislukt(invoer.record.id);
      return { nieuw };
    },
    async markeerMailMislukt(id) {
      const rij = aanvragen.get(id);
      if (rij && !afgehandeld.has(id)) rij.mailMislukt = true;
    },
    async bekend(ids) {
      if (opslag.bekendFout) throw opslag.bekendFout;
      return new Map(
        ids
          .filter((id) => aanvragen.has(id))
          .map((id) => [id, { mailMislukt: !!aanvragen.get(id)?.mailMislukt }]),
      );
    },
  };
  return { opslag, aanvragen, afgehandeld };
}

let map: string;

beforeEach(async () => {
  map = await mkdtemp(path.join(tmpdir(), "signup-sync-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(map, { recursive: true, force: true });
});

function stil() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
}

describe("schijf plus Supabase", () => {
  it("bewaart op schijf en zet de aanvraag ook in Supabase", async () => {
    const nep = nepSupabase();
    const opslag = schijfEnSupabaseOpslag({ map, supabase: nep.opslag });
    const plek = await opslag.bewaar(invoer(ID, { verdacht: true }));
    expect(plek).toBe(path.join(map, "verdacht", `2026-06-01-${ID}`));
    const rij = nep.aanvragen.get(ID);
    expect(rij?.aanvraag).toMatchObject({
      verdacht: true,
      mailMislukt: false,
      record: { id: ID, bijlagen: [{ bestand: "bijlage-1.pdf", bytes: 3 }] },
      inhoud: [new Uint8Array([1, 2, 3])],
    });
  });

  it("laat de aanvraag niet mislukken als Supabase faalt, en plant een synchronisatie", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    const naFout = vi.fn();
    const opslag = schijfEnSupabaseOpslag({
      map,
      supabase: nepSupabase({
        zet: async () => {
          throw new Error("Supabase onbereikbaar");
        },
      }).opslag,
      naFout,
    });
    const plek = await opslag.bewaar(invoer(ID));
    expect(
      JSON.parse(await readFile(path.join(plek, "aanvraag.json"), "utf8")),
    ).toMatchObject({ id: ID });
    expect(naFout).toHaveBeenCalledOnce();
    expect(String(fout.mock.calls[0]?.[0])).toContain(
      `Offerteaanvraag ${ID}: niet in Supabase gezet`,
    );
  });

  it("laat het formulier slagen als Supabase faalt", async () => {
    stil();
    const transport = geheugenTransport();
    const opslag = schijfEnSupabaseOpslag({
      map,
      supabase: nepSupabase({
        zet: async () => {
          throw new Error("Supabase onbereikbaar");
        },
      }).opslag,
    });
    const resultaat = await verwerkAanvraag(
      {
        velden: {
          naam: "Sara Mulder",
          email: "sara@mulder.nl",
          telefoon: "+31 6 1234 5678",
          plaats: "Emmen",
          categorie: "interieur",
          dienst: "fotobehang",
          breedteCm: "450",
          hoogteCm: "270",
        },
        bestanden: [],
        ip: undefined,
      },
      {
        opslag,
        transport,
        limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
        nu: NU,
        maakId: () => ID,
      },
    );
    expect(resultaat.status).toBe("ok");
    expect(transport.verstuurd).toHaveLength(2);
    expect(await aanvragenOpSchijf(map, NU)).toMatchObject([{ id: ID }]);
  });

  it("wacht niet langer dan de wachttijd op Supabase", async () => {
    stil();
    const naFout = vi.fn();
    const opslag = schijfEnSupabaseOpslag({
      map,
      supabase: nepSupabase({ zet: () => new Promise(() => {}) }).opslag,
      naFout,
      wachttijdMs: 20,
    });
    await expect(opslag.bewaar(invoer(ID))).resolves.toContain(ID);
    expect(naFout).toHaveBeenCalledOnce();
  });

  it("markeert een mislukte mail op schijf én in Supabase", async () => {
    const nep = nepSupabase();
    const opslag = schijfEnSupabaseOpslag({ map, supabase: nep.opslag });
    const plek = await opslag.bewaar(invoer(ID));
    await opslag.markeerMailMislukt(plek);
    expect(await opslag.telMailMislukt()).toBe(1);
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(true);
  });

  it("markeert ook op schijf als Supabase faalt", async () => {
    stil();
    const nep = nepSupabase();
    nep.opslag.markeerMailMislukt = async () => {
      throw new Error("weg");
    };
    const naFout = vi.fn();
    const opslag = schijfEnSupabaseOpslag({
      map,
      supabase: nep.opslag,
      naFout,
    });
    const plek = await opslag.bewaar(invoer(ID));
    await opslag.markeerMailMislukt(plek);
    expect(await opslag.telMailMislukt()).toBe(1);
    expect(naFout).toHaveBeenCalledOnce();
  });
});

describe("synchroniseer", () => {
  it("zet gemiste aanvragen (ook verdachte, met mislukte mail) alsnog in Supabase", async () => {
    stil();
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(ID));
    await schijf.markeerMailMislukt(plek);
    await schijf.bewaar(invoer(ID2, { verdacht: true, bijlagen: [] }));
    const nep = nepSupabase();

    expect(await synchroniseer(map, nep.opslag, NU)).toEqual({
      aantal: 2,
      toegevoegd: 2,
      mislukt: [],
    });
    expect(nep.aanvragen.get(ID)).toMatchObject({
      mailMislukt: true,
      aanvraag: { verdacht: false, inhoud: [new Uint8Array([1, 2, 3])] },
    });
    expect(nep.aanvragen.get(ID2)?.aanvraag.verdacht).toBe(true);

    // Nog een keer: niets nieuws.
    expect(await synchroniseer(map, nep.opslag, NU)).toEqual({
      aantal: 2,
      toegevoegd: 0,
      mislukt: [],
    });
  });

  it("zet een later mislukte mail ook bij een aanvraag die er al staat", async () => {
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(ID));
    const nep = nepSupabase();
    await synchroniseer(map, nep.opslag, NU);
    await schijf.markeerMailMislukt(plek);
    await synchroniseer(map, nep.opslag, NU);
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(true);
  });

  it("laat een fout bij één aanvraag de rest niet tegenhouden", async () => {
    stil();
    const schijf = schijfOpslag(map);
    await schijf.bewaar(invoer(ID));
    const kapot = await schijf.bewaar(invoer(ID2));
    await writeFile(path.join(kapot, "aanvraag.json"), "{ kapot");
    const ander = await schijf.bewaar(invoer(ID3));
    // Een record dat bij een ander nummer hoort.
    const record = JSON.parse(
      await readFile(path.join(ander, "aanvraag.json"), "utf8"),
    );
    await writeFile(
      path.join(ander, "aanvraag.json"),
      JSON.stringify({ ...record, id: ID }),
    );
    const nep = nepSupabase();
    const resultaat = await synchroniseer(map, nep.opslag, NU);
    expect(resultaat.toegevoegd).toBe(1);
    expect(resultaat.mislukt.map((item) => item.id).sort()).toEqual(
      [ID2, ID3].sort(),
    );
    expect([...nep.aanvragen.keys()]).toEqual([ID]);
  });

  it("slaat aanvragen na de bewaartermijn en tijdelijke mappen over", async () => {
    const schijf = schijfOpslag(map);
    await schijf.bewaar(invoer(ID, { ontvangen: new Date("2025-01-01") }));
    await mkdir(path.join(map, "aanvragen", `.tmp-2026-06-01-${ID2}`));
    expect(await aanvragenOpSchijf(map, NU)).toEqual([]);
  });

  it("mislukt als geheel als Supabase onbereikbaar is", async () => {
    await schijfOpslag(map).bewaar(invoer(ID));
    const nep = nepSupabase();
    nep.opslag.bekendFout = new Error("fetch failed");
    await expect(synchroniseer(map, nep.opslag, NU)).rejects.toThrow(
      /fetch failed/,
    );
  });
});

describe("synchroniseerMetStatus", () => {
  it("laat een status achter, ook als het mislukt", async () => {
    stil();
    await schijfOpslag(map).bewaar(invoer(ID));
    const nep = nepSupabase();
    expect(await synchroniseerMetStatus(map, nep.opslag, () => NU)).toEqual({
      soort: "klaar",
      resultaat: { aantal: 1, toegevoegd: 1, mislukt: [] },
    });
    expect(await leesSyncStatus(map)).toEqual({
      versie: 1,
      tijd: NU.toISOString(),
      gelukt: true,
      aantal: 1,
      toegevoegd: 1,
      mislukt: [],
    });

    nep.opslag.bekendFout = new Error("fetch failed");
    expect(await synchroniseerMetStatus(map, nep.opslag, () => NU)).toEqual({
      soort: "mislukt",
      fout: "fetch failed",
    });
    expect(await leesSyncStatus(map)).toMatchObject({
      gelukt: false,
      fout: "fetch failed",
    });
  });

  it("loopt niet als een ander proces bezig is, wel na een verlaten slot", async () => {
    stil();
    const nep = nepSupabase();
    const slot = path.join(map, syncSlotBestand);
    // Een levend proces (dit proces zelf) heeft het slot.
    await writeFile(
      slot,
      JSON.stringify({ pid: process.pid, sinds: new Date().toISOString() }),
    );
    expect(await synchroniseerMetStatus(map, nep.opslag)).toEqual({
      soort: "bezet",
    });
    // Een proces dat niet meer draait: het slot is verlaten.
    await writeFile(
      slot,
      JSON.stringify({ pid: 2 ** 22 + 12345, sinds: new Date().toISOString() }),
    );
    expect((await synchroniseerMetStatus(map, nep.opslag)).soort).toBe("klaar");
    // Na afloop is het slot weer weg.
    await expect(readFile(slot)).rejects.toThrow(/ENOENT/);
  });

  it("geeft het slot ook vrij als het werk faalt", async () => {
    await expect(
      metSyncSlot(map, async () => {
        throw new Error("mis");
      }),
    ).rejects.toThrow("mis");
    expect(await metSyncSlot(map, async () => 1)).toEqual({
      uitgevoerd: true,
      uitkomst: 1,
    });
  });

  it("deelt binnen het proces één lopende synchronisatie", async () => {
    stil();
    const nep = nepSupabase();
    const bekend = vi.spyOn(nep.opslag, "bekend");
    const [een, twee] = [
      synchroniseerNu(map, nep.opslag),
      synchroniseerNu(map, nep.opslag),
    ];
    expect(een).toBe(twee);
    await een;
    expect(bekend).toHaveBeenCalledOnce();
  });
});

describe("beoordeelSyncStatus", () => {
  const opgestart = new Date(NU.getTime() - 60 * 60 * 1000);
  const goed: SyncStatus = {
    versie: 1,
    tijd: new Date(NU.getTime() - 5 * 60 * 1000).toISOString(),
    gelukt: true,
    aantal: 3,
    toegevoegd: 0,
    mislukt: [],
  };

  it("is tevreden met een verse, gelukte synchronisatie", () => {
    expect(beoordeelSyncStatus(goed, { nu: NU, opgestart })).toBeUndefined();
  });

  it("vraagt aandacht als Supabase onbereikbaar was", () => {
    expect(
      beoordeelSyncStatus(
        { ...goed, gelukt: false, fout: "fetch failed" },
        { nu: NU, opgestart },
      ),
    ).toMatch(/mislukt \(fetch failed\)/);
  });

  it("vraagt aandacht als een aanvraag na een tijd nog niet in Supabase staat", () => {
    const oud = new Date(
      NU.getTime() - gezondheidsGrenzen.achterstandMs - 1000,
    ).toISOString();
    const vers = new Date(NU.getTime() - 60 * 1000).toISOString();
    expect(
      beoordeelSyncStatus(
        { ...goed, mislukt: [{ id: ID, ontvangen: vers }] },
        { nu: NU, opgestart },
      ),
    ).toBeUndefined();
    expect(
      beoordeelSyncStatus(
        { ...goed, mislukt: [{ id: ID, ontvangen: oud }] },
        { nu: NU, opgestart },
      ),
    ).toContain(ID);
  });

  it("vraagt aandacht als de synchronisatie niet meer loopt, maar niet net na het starten", () => {
    const oud = {
      ...goed,
      tijd: new Date(NU.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    };
    expect(beoordeelSyncStatus(oud, { nu: NU, opgestart })).toMatch(
      /laatste synchronisatie/,
    );
    expect(beoordeelSyncStatus(undefined, { nu: NU, opgestart })).toMatch(
      /nog geen synchronisatie/,
    );
    expect(beoordeelSyncStatus(oud, { nu: NU, opgestart: NU })).toBeUndefined();
    expect(
      beoordeelSyncStatus(undefined, { nu: NU, opgestart: NU }),
    ).toBeUndefined();
  });
});

describe("gezondheid met Supabase", () => {
  it("vraagt aandacht bij een probleem met Supabase, zonder details te tonen", async () => {
    const waarschuwing = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => "Supabase: onbereikbaar",
      }),
    ).toEqual({ http: 503, body: { status: "aandacht" } });
    expect(waarschuwing).toHaveBeenCalledWith(
      "Gezondheid: Supabase: onbereikbaar",
    );
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => undefined,
      }),
    ).toEqual({ http: 200, body: { status: "ok" } });
  });

  it("vraagt aandacht als de status niet te lezen is", async () => {
    stil();
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => {
          throw new Error("kapot");
        },
      }),
    ).toEqual({ http: 503, body: { status: "aandacht" } });
  });

  it("leest de status uit DATA_DIR", async () => {
    stil();
    const opslag = schijfEnSupabaseOpslag({
      map,
      supabase: nepSupabase().opslag,
      start: new Date(NU.getTime() - 60 * 60 * 1000),
    });
    // Nog geen status, lang na het starten: aandacht.
    expect((await gezondheid(opslag, NU)).http).toBe(503);
    await schrijfSyncStatus(map, {
      versie: 1,
      tijd: NU.toISOString(),
      gelukt: true,
      aantal: 0,
      toegevoegd: 0,
      mislukt: [],
    });
    expect((await gezondheid(opslag, NU)).http).toBe(200);
    await writeFile(path.join(map, "supabase-sync.json"), "{ kapot");
    expect((await gezondheid(opslag, NU)).http).toBe(503);
  });
});

describe("kiesOpslag", () => {
  const supabase = {
    SUPABASE_URL: "http://127.0.0.1:54321",
    // Geen echte sleutel: de client maakt pas bij een verzoek verbinding.
    SUPABASE_SECRET_KEY: "nep-geheime-sleutel",
  };

  it("kiest schijf plus Supabase als beide zijn ingesteld", () => {
    const opslag = kiesOpslag({ DATA_DIR: map, ...supabase });
    expect(opslag.supabaseProbleem).toBeTypeOf("function");
  });

  it("kiest alleen de schijf zonder Supabase, en zegt dat één keer", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const opslag = kiesOpslag({ DATA_DIR: map });
    kiesOpslag({ DATA_DIR: map });
    expect(opslag.supabaseProbleem).toBeUndefined();
    expect(
      info.mock.calls.filter(([bericht]) =>
        String(bericht).includes("Supabase is niet ingesteld"),
      ),
    ).toHaveLength(1);
    expect(await opslag.bewaar(invoer(ID))).toContain(ID);
    // Zonder Supabase geen aandacht om die reden.
    expect(await gezondheid(opslag, NU)).toEqual({
      http: 200,
      body: { status: "ok" },
    });
  });

  it("houdt het gedrag zonder DATA_DIR, ook met Supabase", async () => {
    stil();
    await expect(
      kiesOpslag({ NODE_ENV: "production", ...supabase }).bewaar(invoer(ID)),
    ).rejects.toThrow(/DATA_DIR ontbreekt/);
    expect(await kiesOpslag({ NODE_ENV: "test" }).bewaar(invoer(ID))).toBe(
      "niet bewaard",
    );
  });
});
