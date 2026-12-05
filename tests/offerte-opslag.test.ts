import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Aanvraag } from "@/lib/offerte/aanvraag";
import {
  controleerOpslagMap,
  bewaarGrens,
  isTeOud,
  isVerlopen,
  logOpslag,
  mailMisluktBestand,
  mapNaam,
  nietIngesteldeOpslag,
  schijfOpslag,
  type AanvraagRecord,
} from "@/lib/offerte/opslag";
import { kiesOpslag } from "@/lib/offerte/kies-opslag";

const NU = new Date("2026-06-01T08:00:00Z");
const ID = "0b7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c11";

const aanvraag: Aanvraag = {
  naam: "Sara Mulder",
  email: "sara@mulder.nl",
  telefoon: "+31 6 1234 5678",
  plaats: "Emmen",
  categorie: "interieur",
  dienst: "fotobehang",
  details: { breedteCm: 450, hoogteCm: 270 },
};

let map: string;

beforeEach(async () => {
  map = await mkdtemp(path.join(tmpdir(), "signup-opslag-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(map, { recursive: true, force: true });
});

describe("schijfOpslag", () => {
  it("schrijft de aanvraag en de bijlagen in een eigen map", async () => {
    const plek = await schijfOpslag(map).bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [
        {
          naam: "Gevel voorkant.JPG",
          type: "image/jpeg",
          inhoud: new Uint8Array([1, 2, 3]),
        },
        { naam: "logo.eps", type: "", inhoud: new Uint8Array([4]) },
      ],
    });

    expect(plek).toBe(path.join(map, "aanvragen", `2026-06-01-${ID}`));
    expect((await readdir(plek)).sort()).toEqual([
      "aanvraag.json",
      "bijlage-1.jpg",
      "bijlage-2.eps",
    ]);
    const record = JSON.parse(
      await readFile(path.join(plek, "aanvraag.json"), "utf8"),
    ) as AanvraagRecord;
    expect(record).toMatchObject({
      versie: 1,
      id: ID,
      ontvangen: NU.toISOString(),
      aanvraag,
    });
    expect(record.bijlagen[0]).toEqual({
      naam: "Gevel voorkant.JPG",
      type: "image/jpeg",
      bytes: 3,
      bestand: "bijlage-1.jpg",
    });
    expect([...(await readFile(path.join(plek, "bijlage-1.jpg")))]).toEqual([
      1, 2, 3,
    ]);
    // Alleen leesbaar voor de server zelf.
    expect((await stat(path.join(plek, "aanvraag.json"))).mode & 0o077).toBe(0);
    // Geen tijdelijke map achtergelaten.
    expect(await readdir(path.join(map, "aanvragen"))).toEqual([
      `2026-06-01-${ID}`,
    ]);
  });

  it("schrijft nooit buiten de map, wat de bestandsnaam ook is", async () => {
    const plek = await schijfOpslag(map).bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [
        { naam: "../../etc/passwd", type: "", inhoud: new Uint8Array([1]) },
        { naam: "x.p/../df", type: "", inhoud: new Uint8Array([1]) },
      ],
    });
    expect((await readdir(plek)).sort()).toEqual([
      "aanvraag.json",
      "bijlage-1.bin",
      "bijlage-2.bin",
    ]);
  });

  it("weigert een ongeldig id en laat geen halve aanvraag staan", async () => {
    await expect(
      schijfOpslag(map).bewaar({
        id: "../x",
        ontvangen: NU,
        aanvraag,
        bijlagen: [],
      }),
    ).rejects.toThrow(/ongeldig aanvraag-id/);
  });

  it("overschrijft een bestaande aanvraag niet", async () => {
    const opslag = schijfOpslag(map);
    const invoer = { id: ID, ontvangen: NU, aanvraag, bijlagen: [] };
    await opslag.bewaar(invoer);
    await expect(opslag.bewaar(invoer)).rejects.toThrow(/niet bewaard/);
    const rest = await readdir(path.join(map, "aanvragen"));
    expect(rest).toEqual([`2026-06-01-${ID}`]);
  });
});

describe("mapNaam", () => {
  it("zet de datum vooraan", () => {
    expect(mapNaam(ID, NU)).toBe(`2026-06-01-${ID}`);
  });
});

describe("kiesOpslag", () => {
  it("gebruikt de schijf als DATA_DIR is ingesteld", async () => {
    const plek = await kiesOpslag({ DATA_DIR: map }).bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
    });
    expect(plek.startsWith(map)).toBe(true);
  });

  it("logt alleen in ontwikkeling en test", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await kiesOpslag({ NODE_ENV: "test" }).bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
    });
    await logOpslag().bewaar({ id: ID, ontvangen: NU, aanvraag, bijlagen: [] });
    expect(info).toHaveBeenCalledTimes(2);
  });

  it("weigert in productie zonder DATA_DIR", async () => {
    const invoer = { id: ID, ontvangen: NU, aanvraag, bijlagen: [] };
    await expect(
      kiesOpslag({ NODE_ENV: "production" }).bewaar(invoer),
    ).rejects.toThrow(/DATA_DIR/);
    await expect(nietIngesteldeOpslag().bewaar(invoer)).rejects.toThrow(
      /DATA_DIR/,
    );
  });
});

describe("mislukte mail markeren en tellen", () => {
  it("telt alleen de gemarkeerde aanvragen", async () => {
    const opslag = schijfOpslag(map);
    expect(await opslag.telMailMislukt()).toBe(0);
    const eerste = await opslag.bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
    });
    await opslag.bewaar({
      id: "1c7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c12",
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
    });
    await opslag.markeerMailMislukt(eerste);
    expect(await opslag.telMailMislukt()).toBe(1);
    expect(await readdir(eerste)).toContain(mailMisluktBestand);
  });

  it("markeert niets buiten de eigen map", async () => {
    const opslag = schijfOpslag(map);
    const elders = path.join(map, "elders");
    await mkdir(elders);
    await opslag.markeerMailMislukt(elders);
    expect(await readdir(elders)).toEqual([]);
  });
});

describe("opruimen na de bewaartermijn", () => {
  it("bewaart precies twaalf maanden, ook rond schrikkeldagen (zoals Postgres)", () => {
    expect(bewaarGrens(new Date("2026-06-01T08:00:00Z")).toISOString()).toBe(
      "2027-06-01T08:00:00.000Z",
    );
    expect(bewaarGrens(new Date("2028-02-29T12:00:00Z")).toISOString()).toBe(
      "2029-02-28T12:00:00.000Z",
    );
    expect(bewaarGrens(new Date("2026-12-31T23:30:00Z")).toISOString()).toBe(
      "2027-12-31T23:30:00.000Z",
    );
    expect(isVerlopen(NU, new Date("2027-06-01T07:59:59.999Z"))).toBe(false);
    expect(isVerlopen(NU, new Date("2027-06-01T08:00:00Z"))).toBe(true);
  });

  it("ruimt op de grensdag op het uur van ontvangst op (uit aanvraag.json)", async () => {
    const opslag = schijfOpslag(map);
    await opslag.bewaar({ aanvraag, bijlagen: [], id: ID, ontvangen: NU });
    expect(await opslag.ruimOp(new Date("2027-06-01T07:00:00Z"))).toBe(0);
    expect(await opslag.ruimOp(new Date("2027-06-01T08:00:00Z"))).toBe(1);
  });

  it("herkent tijdelijke mappen van voor een datum", () => {
    expect(isTeOud(`2026-05-31-${ID}`, "2026-06-01")).toBe(true);
    expect(isTeOud(`2026-06-01-${ID}`, "2026-06-01")).toBe(false);
    expect(isTeOud("backup", "2026-06-01")).toBe(false);
  });

  it("verwijdert oude aanvragen en laat de rest staan", async () => {
    const opslag = schijfOpslag(map);
    const invoer = { aanvraag, bijlagen: [] };
    await opslag.bewaar({ ...invoer, id: ID, ontvangen: NU });
    await opslag.bewaar({
      ...invoer,
      id: "2c7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c13",
      ontvangen: new Date("2027-05-01T08:00:00Z"),
    });
    const weg = await opslag.ruimOp(new Date("2027-06-02T08:00:00Z"));
    expect(weg).toBe(1);
    expect(await readdir(path.join(map, "aanvragen"))).toEqual([
      "2027-05-01-2c7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c13",
    ]);
  });

  it("ruimt een verlaten tijdelijke map van voor vandaag op, niet die van vandaag", async () => {
    const basis = path.join(map, "aanvragen");
    await mkdir(path.join(basis, `.tmp-2027-06-01-${ID}`), { recursive: true });
    await mkdir(path.join(basis, `.tmp-2027-06-02-${ID}`), { recursive: true });
    await schijfOpslag(map).ruimOp(new Date("2027-06-02T08:00:00Z"));
    expect(await readdir(basis)).toEqual([`.tmp-2027-06-02-${ID}`]);
  });

  it("doet niets als er nog geen aanvragen zijn", async () => {
    expect(await schijfOpslag(map).ruimOp(NU)).toBe(0);
    expect(await schijfOpslag(map).telMailMislukt()).toBe(0);
  });
});

describe("controleerOpslagMap", () => {
  it("is tevreden met een beschrijfbare map, en maakt aanvragen/ aan", async () => {
    expect(await controleerOpslagMap(map)).toBeUndefined();
    expect(await readdir(map)).toContain("aanvragen");
  });

  it("meldt een map die niet gemaakt kan worden", async () => {
    const bestand = path.join(map, "geen-map");
    await writeFile(bestand, "x");
    expect(await controleerOpslagMap(bestand)).toMatch(/niet beschrijfbaar/);
  });
});

describe("verdachte aanvragen", () => {
  it("komen in verdacht/, niet tussen de echte aanvragen", async () => {
    const plek = await schijfOpslag(map).bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
      verdacht: true,
    });
    expect(plek).toBe(path.join(map, "verdacht", `2026-06-01-${ID}`));
    expect(await readdir(map)).toEqual(["verdacht"]);
  });
});

describe("opruimen van verdachte aanvragen", () => {
  it("valt onder dezelfde bewaartermijn", async () => {
    const opslag = schijfOpslag(map);
    await opslag.bewaar({
      id: ID,
      ontvangen: NU,
      aanvraag,
      bijlagen: [],
      verdacht: true,
    });
    expect(await opslag.ruimOp(new Date("2027-06-02T08:00:00Z"))).toBe(1);
    expect(await readdir(path.join(map, "verdacht"))).toEqual([]);
  });
});
