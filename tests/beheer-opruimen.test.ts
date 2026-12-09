/**
 * Het dagelijkse opruimen (src/lib/beheer/opruimen.ts en opruim-taak.ts)
 * met een nep-koppeling: volgorde, eerst vastleggen, fouten, bestanden in
 * porties, de schijf, de status en de planning met slot.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Vastleggen } from "@/lib/beheer/maandcijfers";
import {
  beoordeelOpruimStatus,
  leesOpruimStatus,
  ruimAllesOp,
  ruimBestandenOp,
  ruimSchijfOp,
  ruimSupabaseOp,
  type OpruimDeps,
} from "@/lib/beheer/opruimen";
import {
  ruimOpNu,
  startOpruimen,
  stopOpruimen,
} from "@/lib/beheer/opruim-taak";
import { syncSlotBestand } from "@/lib/offerte/sync-slot";
import type { SupabaseUitkomst } from "@/lib/supabase/server";

type Antwoord =
  SupabaseUitkomst | ((args: Record<string, unknown>) => SupabaseUitkomst);

/** Een nep-koppeling die elke aanroep vastlegt, met vaste antwoorden. */
function nepKoppeling(antwoorden: Record<string, Antwoord | Antwoord[]>) {
  const aanroepen: string[] = [];
  const verwijderd: string[][] = [];
  const teller = new Map<string, number>();
  let verwijderFout: string | undefined;
  return {
    aanroepen,
    verwijderd,
    zetVerwijderFout(fout: string) {
      verwijderFout = fout;
    },
    async rpc(functie: string, args: Record<string, unknown>) {
      aanroepen.push(
        functie === "ruim_maand_op"
          ? `${functie}:${String(args.maand)}`
          : functie,
      );
      const lijst = antwoorden[functie];
      const n = teller.get(functie) ?? 0;
      teller.set(functie, n + 1);
      const antwoord = Array.isArray(lijst)
        ? (lijst[Math.min(n, lijst.length - 1)] as Antwoord)
        : lijst;
      if (antwoord === undefined)
        return { data: null, error: { message: "onbekend" } };
      return typeof antwoord === "function" ? antwoord(args) : antwoord;
    },
    async verwijder(bucket: string, paden: string[]) {
      aanroepen.push(`verwijder:${bucket}:${paden.length}`);
      if (verwijderFout !== undefined)
        return { error: { message: verwijderFout } };
      verwijderd.push(paden);
      return { error: null };
    },
  };
}

const ok = (data: unknown): SupabaseUitkomst => ({ data, error: null });
const leeg = {
  op_te_ruimen_bestanden: ok([]),
  ruim_hulptabellen_op: ok({
    verwijderde_aanvragen: 0,
    mislukte_codes: 0,
    verwijderde_bijdragen: 0,
  }),
  ruim_logboek_op: ok(0),
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ruimSupabaseOp", () => {
  it("legt eerst ontbrekende maanden vast en ruimt dan per maand op, in volgorde", async () => {
    const koppeling = nepKoppeling({
      ...leeg,
      op_te_ruimen_maanden: ok([
        { maand: "2025-10-01", definitief: true },
        { maand: "2025-11-01", definitief: false },
      ]),
      ruim_maand_op: (args) => ok(args.maand === "2025-10-01" ? 3 : 2),
      ruim_hulptabellen_op: ok({
        verwijderde_aanvragen: 4,
        mislukte_codes: 1,
        verwijderde_bijdragen: 2,
      }),
      ruim_logboek_op: ok(7),
    });
    const legVast = vi.fn(async (maanden: string[]): Promise<Vastleggen> => {
      koppeling.aanroepen.push(`legVast:${maanden.join(",")}`);
      return { soort: "gelukt", maanden };
    });
    const uitkomst = await ruimSupabaseOp({ koppeling, legVast });
    expect(koppeling.aanroepen).toEqual([
      "op_te_ruimen_maanden",
      "legVast:2025-11",
      "ruim_maand_op:2025-10-01",
      "ruim_maand_op:2025-11-01",
      "op_te_ruimen_bestanden",
      "ruim_hulptabellen_op",
      "ruim_logboek_op",
    ]);
    expect(uitkomst).toEqual({
      maanden: [
        { maand: "2025-10", aanvragen: 3 },
        { maand: "2025-11", aanvragen: 2 },
      ],
      bestanden: 0,
      tombstones: 4,
      mislukteCodes: 1,
      bijdragen: 2,
      logregels: 7,
      fouten: [],
    });
  });

  it("gaat door na een fout en meldt die zonder gegevens van aanvragen", async () => {
    const koppeling = nepKoppeling({
      ...leeg,
      op_te_ruimen_maanden: ok([
        { maand: "2025-10-01", definitief: false },
        { maand: "2025-11-01", definitief: true },
      ]),
      ruim_maand_op: (args) =>
        args.maand === "2025-10-01"
          ? {
              data: null,
              error: {
                message:
                  "de maandcijfers van 2025-10-01 zijn niet definitief vastgelegd",
              },
            }
          : ok(1),
    });
    const uitkomst = await ruimSupabaseOp({
      koppeling,
      legVast: async () => ({ soort: "mislukt", fout: "netwerk" }),
    });
    expect(uitkomst.maanden).toEqual([{ maand: "2025-11", aanvragen: 1 }]);
    expect(uitkomst.fouten).toEqual([
      "maandcijfers van 2025-10 niet vastgelegd (netwerk); die maanden blijven staan.",
      "maand 2025-10 niet opgeruimd (de maandcijfers van 2025-10-01 zijn niet definitief vastgelegd).",
    ]);
    // Bestanden, hulptabellen en logboek gaan toch door.
    expect(koppeling.aanroepen.slice(-3)).toEqual([
      "op_te_ruimen_bestanden",
      "ruim_hulptabellen_op",
      "ruim_logboek_op",
    ]);
  });

  it("legt niets vast en ruimt niets op als er geen verlopen maanden zijn", async () => {
    const koppeling = nepKoppeling({ ...leeg, op_te_ruimen_maanden: ok([]) });
    const legVast = vi.fn();
    const uitkomst = await ruimSupabaseOp({ koppeling, legVast } as OpruimDeps);
    expect(legVast).not.toHaveBeenCalled();
    expect(uitkomst.fouten).toEqual([]);
    expect(uitkomst.maanden).toEqual([]);
  });

  it("weigert een onverwacht antwoord", async () => {
    const koppeling = nepKoppeling({
      ...leeg,
      op_te_ruimen_maanden: ok([{ maand: "2025-10-15", definitief: true }]),
    });
    const uitkomst = await ruimSupabaseOp({
      koppeling,
      legVast: async () => ({ soort: "gelukt", maanden: [] }),
    });
    expect(uitkomst.fouten).toEqual([
      "maanden: onverwacht antwoord van Supabase.",
    ]);
    expect(koppeling.aanroepen).not.toContain("ruim_maand_op:2025-10-15");
  });
});

describe("ruimBestandenOp", () => {
  it("verwijdert in porties van 100 tot er niets meer is", async () => {
    const eerste = Array.from(
      { length: 250 },
      (_, i) => `weg-${i}/bijlage-1.pdf`,
    );
    const koppeling = nepKoppeling({
      op_te_ruimen_bestanden: [ok(eerste), ok(["los-0001/x.pdf"]), ok([])],
    });
    expect(await ruimBestandenOp(koppeling)).toBe(251);
    expect(koppeling.verwijderd.map((deel) => deel.length)).toEqual([
      100, 100, 50, 1,
    ]);
    expect(
      koppeling.aanroepen.filter((a) => a.startsWith("verwijder:")),
    ).toEqual([
      "verwijder:bijlagen:100",
      "verwijder:bijlagen:100",
      "verwijder:bijlagen:50",
      "verwijder:bijlagen:1",
    ]);
  });

  it("gooit bij een fout van de opslag", async () => {
    const koppeling = nepKoppeling({
      op_te_ruimen_bestanden: ok(["a-000001/x.pdf"]),
    });
    koppeling.zetVerwijderFout("opslag weg");
    await expect(ruimBestandenOp(koppeling)).rejects.toThrow("opslag weg");
  });

  it("stopt als dezelfde bestanden terugkomen", async () => {
    const koppeling = nepKoppeling({
      op_te_ruimen_bestanden: ok(["a-000001/x.pdf"]),
    });
    await expect(ruimBestandenOp(koppeling)).rejects.toThrow(
      /dezelfde bestanden/,
    );
    expect(koppeling.verwijderd).toHaveLength(1);
  });
});

describe("schijf en status", () => {
  let map: string;
  beforeEach(async () => {
    map = await mkdtemp(path.join(tmpdir(), "opruimen-"));
  });
  afterEach(async () => {
    await rm(map, { recursive: true, force: true });
  });

  async function zetMap(soort: string, naam: string, ontvangen: string) {
    const doel = path.join(map, soort, naam);
    await mkdir(doel, { recursive: true });
    await writeFile(
      path.join(doel, "aanvraag.json"),
      JSON.stringify({ ontvangen }),
    );
    await writeFile(path.join(doel, "bijlage-1.pdf"), "pdf");
  }

  it("ruimt verlopen aanvragen en kopieën van verwijderde aanvragen op", async () => {
    await zetMap(
      "aanvragen",
      "2025-01-10-oud-aanvraag-01",
      "2025-01-10T10:00:00Z",
    );
    await zetMap(
      "aanvragen",
      "2026-11-01-blijft-aanvraag",
      "2026-11-01T10:00:00Z",
    );
    await zetMap(
      "verdacht",
      "2026-11-02-avg-aanvraag-1",
      "2026-11-02T10:00:00Z",
    );
    const bekend = vi.fn(async (ids: string[]) => {
      expect(ids.sort()).toEqual(["avg-aanvraag-1", "blijft-aanvraag"]);
      return new Map([
        [
          "avg-aanvraag-1",
          { verwijderd: true, mailMislukt: false, mailAfgehandeld: false },
        ],
        [
          "blijft-aanvraag",
          { verwijderd: false, mailMislukt: false, mailAfgehandeld: false },
        ],
      ]);
    });
    expect(
      await ruimSchijfOp(map, new Date("2026-12-09T08:00:00Z"), bekend),
    ).toEqual({ verlopen: 1, verwijderd: 1 });
    expect(await readdir(path.join(map, "aanvragen"))).toEqual([
      "2026-11-01-blijft-aanvraag",
    ]);
    expect(await readdir(path.join(map, "verdacht"))).toEqual([]);
  });

  it("schrijft een status zonder persoonsgegevens en onthoudt de laatste gelukte run", async () => {
    const eerste = new Date("2026-12-08T03:00:00Z");
    await ruimAllesOp({
      dataDir: map,
      supabase: {
        koppeling: nepKoppeling({ ...leeg, op_te_ruimen_maanden: ok([]) }),
        legVast: vi.fn(),
      },
      nu: () => eerste,
    });
    const tweede = new Date("2026-12-09T03:00:00Z");
    const uitkomst = await ruimAllesOp({
      dataDir: map,
      supabase: {
        koppeling: nepKoppeling({
          ...leeg,
          op_te_ruimen_maanden: { data: null, error: { message: "weg" } },
        }),
        legVast: vi.fn(),
      },
      nu: () => tweede,
    });
    expect(uitkomst.gelukt).toBe(false);
    const status = await leesOpruimStatus(map);
    expect(status).toMatchObject({
      gelukt: false,
      laatstGelukt: eerste.toISOString(),
      fouten: ["maanden niet opgevraagd (weg)."],
    });
  });

  it("slaat pas na 48 uur zonder gelukte run alarm, en niet vlak na het starten", () => {
    const opgestart = new Date("2026-12-01T00:00:00Z");
    const status = {
      versie: 1 as const,
      tijd: "2026-12-09T03:00:00.000Z",
      gelukt: false,
      laatstGelukt: "2026-12-07T03:00:00.000Z",
      fouten: ["x"],
      aanvragen: 0,
      bestanden: 0,
      schijf: 0,
    };
    expect(
      beoordeelOpruimStatus(status, {
        nu: new Date("2026-12-09T02:00:00Z"),
        opgestart,
      }),
    ).toBeUndefined();
    expect(
      beoordeelOpruimStatus(status, {
        nu: new Date("2026-12-09T04:00:00Z"),
        opgestart,
      }),
    ).toMatch(/laatste gelukte opruimronde/);
    expect(
      beoordeelOpruimStatus(undefined, {
        nu: new Date("2026-12-01T01:00:00Z"),
        opgestart,
      }),
    ).toBeUndefined();
    expect(
      beoordeelOpruimStatus(undefined, {
        nu: new Date("2026-12-01T03:00:00Z"),
        opgestart,
      }),
    ).toMatch(/nog geen opruimronde/);
  });
});

describe("planning", () => {
  let map: string;
  beforeEach(async () => {
    map = await mkdtemp(path.join(tmpdir(), "opruim-taak-"));
  });
  afterEach(async () => {
    stopOpruimen();
    vi.useRealTimers();
    await rm(map, { recursive: true, force: true });
  });

  it("draait niet als het slot van de synchronisatie bezet is", async () => {
    await writeFile(
      path.join(map, syncSlotBestand),
      JSON.stringify({
        token: "ander",
        host: "andere-host",
        pid: 1,
        sinds: new Date().toISOString(),
      }),
    );
    expect(await ruimOpNu({ DATA_DIR: map })).toEqual({ soort: "bezet" });
    expect(await leesOpruimStatus(map)).toBeUndefined();
  });

  it("ruimt zonder Supabase alleen de schijf op, onder het slot", async () => {
    const run = await ruimOpNu({ DATA_DIR: map });
    expect(run).toMatchObject({ soort: "klaar", uitkomst: { gelukt: true } });
    expect(await leesOpruimStatus(map)).toMatchObject({ gelukt: true });
    // Het slot is weer vrij.
    expect(await readdir(map)).not.toContain(syncSlotBestand);
  });

  it("doet niets zonder DATA_DIR en zonder Supabase", async () => {
    expect(await ruimOpNu({})).toEqual({ soort: "niets" });
    expect(startOpruimen({})).toBe(false);
  });

  it("start niet meteen bij het opstarten, en maar één keer per proces", async () => {
    vi.useFakeTimers();
    expect(
      startOpruimen({ DATA_DIR: map }, { naStartMs: 1000, intervalMs: 5000 }),
    ).toBe(true);
    expect(
      startOpruimen({ DATA_DIR: map }, { naStartMs: 1000, intervalMs: 5000 }),
    ).toBe(true);
    expect(await leesOpruimStatus(map)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await vi.waitFor(async () => {
      expect(await leesOpruimStatus(map)).toMatchObject({ gelukt: true });
    });
  });
});
