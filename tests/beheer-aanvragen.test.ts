/**
 * De datalaag van het dashboard (src/lib/beheer/aanvragen.ts) met een
 * nep-client: welke filters er naar Supabase gaan, optimistic concurrency
 * bij status en spam, downloadlinks, en het afhandelen van een mislukte mail
 * (database én schijf, in die volgorde, met de foutpaden).
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  downloadGeldigheidSeconden,
  downloadNaam,
  handelMailAf,
  lijstAanvragen,
  maakDownloadLink,
  metDownloadNaam,
  voegNotitieToe,
  wijzigStatus,
  wijzigVerdacht,
} from "@/lib/beheer/aanvragen";
import { standaardFilters } from "@/lib/beheer/filters";
import {
  mailMisluktBestand,
  mapNaam,
  wisMailMisluktMarkering,
} from "@/lib/offerte/opslag";

type Aanroep = [string, ...unknown[]];

/**
 * Een nep-querybouwer: elke methode wordt vastgelegd en geeft de bouwer
 * terug; `await` geeft het volgende resultaat uit de rij.
 */
function nepClient(resultaten: unknown[]) {
  const aanroepen: Aanroep[][] = [];
  const rpc = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () =>
    resultaten.shift(),
  );
  const storage = {
    from: vi.fn(() => ({
      createSignedUrl: vi.fn(async (...args: unknown[]) => {
        aanroepen.push([["createSignedUrl", ...args]]);
        return resultaten.shift();
      }),
    })),
  };
  function bouwer(lijst: Aanroep[]): unknown {
    return new Proxy(
      {},
      {
        get(_doel, naam) {
          if (naam === "then") {
            const resultaat = resultaten.shift();
            return (klaar: (waarde: unknown) => void) => klaar(resultaat);
          }
          return (...args: unknown[]) => {
            lijst.push([String(naam), ...args]);
            return bouwer(lijst);
          };
        },
      },
    );
  }
  const client = {
    from: vi.fn((tabel: string) => {
      const lijst: Aanroep[] = [["from", tabel]];
      aanroepen.push(lijst);
      return bouwer(lijst);
    }),
    rpc,
    storage,
  };
  return {
    client: client as unknown as SupabaseClient,
    aanroepen,
    rpc,
    storage,
  };
}

describe("lijstAanvragen", () => {
  it("stuurt elk filter als losse waarde, nieuwste eerst, per pagina van 25", async () => {
    const { client, aanroepen } = nepClient([
      { data: [], error: null, count: 0 },
    ]);
    await lijstAanvragen(client, {
      ...standaardFilters,
      q: "50% o'brien,(x)",
      status: "nieuw",
      pagina: 3,
    });
    const query = aanroepen[0]!;
    expect(query).toContainEqual(["eq", "status", "nieuw"]);
    expect(query).toContainEqual(["eq", "verdacht", false]);
    expect(query).toContainEqual(["ilike", "zoektekst", "%50\\%%"]);
    expect(query).toContainEqual(["ilike", "zoektekst", "%o'brien,(x)%"]);
    // Nooit een or-filter met de zoekterm erin.
    expect(query.some(([methode]) => methode === "or")).toBe(false);
    expect(query).toContainEqual(["order", "ontvangen", { ascending: false }]);
    expect(query).toContainEqual(["range", 50, 74]);
  });

  it("meldt een pagina voorbij het einde, en een fout", async () => {
    const buiten = nepClient([
      { data: null, error: { code: "PGRST103", message: "range" } },
    ]);
    expect(
      await lijstAanvragen(buiten.client, { ...standaardFilters, pagina: 9 }),
    ).toEqual({ soort: "buiten-bereik" });
    const fout = nepClient([
      { data: null, error: { code: "XX000", message: "stuk" } },
    ]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await lijstAanvragen(fout.client, standaardFilters)).toEqual({
      soort: "mislukt",
    });
  });
});

describe("wijzigStatus en wijzigVerdacht", () => {
  it("wijzigt alleen als de status nog de getoonde is", async () => {
    const { client, aanroepen } = nepClient([
      { data: [{ id: "a" }], error: null },
    ]);
    expect(await wijzigStatus(client, "aanvraag-1", "nieuw", "gewonnen")).toBe(
      "gewijzigd",
    );
    expect(aanroepen[0]).toEqual([
      ["from", "aanvragen"],
      ["update", { status: "gewonnen" }],
      ["eq", "id", "aanvraag-1"],
      ["eq", "status", "nieuw"],
      ["select", "id"],
    ]);
  });

  it("meldt een conflict als iemand anders intussen wijzigde", async () => {
    const { client } = nepClient([
      { data: [], error: null },
      { data: { id: "aanvraag-1" }, error: null },
    ]);
    expect(await wijzigStatus(client, "aanvraag-1", "nieuw", "gewonnen")).toBe(
      "conflict",
    );
  });

  it("meldt een onbekende aanvraag als de sessie nog beheerder is", async () => {
    const { client, rpc } = nepClient([
      { data: [], error: null },
      { data: null, error: null },
      { data: true, error: null },
    ]);
    expect(await wijzigVerdacht(client, "aanvraag-1", true, false)).toBe(
      "niet-gevonden",
    );
    expect(rpc).toHaveBeenCalledWith("is_beheerder");
  });

  it("meldt geen-toegang als de sessie intussen verlopen is (is_beheerder false)", async () => {
    const { client } = nepClient([
      { data: [], error: null },
      { data: null, error: null },
      { data: false, error: null },
    ]);
    expect(await wijzigStatus(client, "aanvraag-1", "nieuw", "gewonnen")).toBe(
      "geen-toegang",
    );
  });

  it("dezelfde status: alleen controleren, niets schrijven", async () => {
    const { client, aanroepen } = nepClient([
      { data: [{ id: "aanvraag-1" }], error: null },
    ]);
    expect(await wijzigStatus(client, "aanvraag-1", "nieuw", "nieuw")).toBe(
      "ongewijzigd",
    );
    expect(aanroepen[0]).toEqual([
      ["from", "aanvragen"],
      ["select", "id"],
      ["eq", "id", "aanvraag-1"],
      ["eq", "status", "nieuw"],
    ]);
    expect(aanroepen[0]!.some(([methode]) => methode === "update")).toBe(false);
  });

  it("dezelfde status op een intussen gewijzigde rij: conflict", async () => {
    const { client } = nepClient([
      { data: [], error: null },
      { data: { id: "aanvraag-1" }, error: null },
    ]);
    expect(await wijzigStatus(client, "aanvraag-1", "nieuw", "nieuw")).toBe(
      "conflict",
    );
    const spam = nepClient([
      { data: [], error: null },
      { data: { id: "aanvraag-1" }, error: null },
    ]);
    expect(await wijzigVerdacht(spam.client, "aanvraag-1", true, true)).toBe(
      "conflict",
    );
  });
});

describe("voegNotitieToe", () => {
  it("schrijft de notitie op naam van de beheerder", async () => {
    const { client, aanroepen } = nepClient([{ error: null }]);
    expect(
      await voegNotitieToe(client, {
        aanvraag: "aanvraag-1",
        tekst: "Gebeld",
        auteur: "u1",
      }),
    ).toBe("toegevoegd");
    expect(aanroepen[0]).toContainEqual([
      "insert",
      { aanvraag_id: "aanvraag-1", tekst: "Gebeld", auteur: "u1" },
    ]);
  });

  it("herkent een onbekende aanvraag (foreign key)", async () => {
    const { client } = nepClient([{ error: { code: "23503", message: "fk" } }]);
    expect(
      await voegNotitieToe(client, { aanvraag: "x", tekst: "y", auteur: "u" }),
    ).toBe("niet-gevonden");
  });
});

describe("voegNotitieToe met een verlopen sessie", () => {
  it("geeft geen-toegang als RLS weigert en is_beheerder false is", async () => {
    const { client } = nepClient([
      { error: { code: "42501", message: "row-level security" } },
      { data: false, error: null },
    ]);
    expect(
      await voegNotitieToe(client, { aanvraag: "x", tekst: "y", auteur: "u" }),
    ).toBe("geen-toegang");
  });
});

describe("downloads", () => {
  it("maakt een veilige bestandsnaam", () => {
    expect(downloadNaam("Logo (definitief).pdf")).toBe("Logo (definitief).pdf");
    expect(downloadNaam("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(downloadNaam('a"b<c>|d:e*f?.eps')).toBe("a_b_c__d_e_f_.eps");
    expect(downloadNaam("regel\neinde‮.pdf")).toBe("regeleinde.pdf");
    expect(downloadNaam("   ")).toBe("bijlage");
    expect(downloadNaam(".verborgen")).toBe("verborgen");
    const lang = downloadNaam(`${"x".repeat(300)}.pdf`);
    expect(lang).toHaveLength(120);
    expect(lang.endsWith(".pdf")).toBe(true);
  });

  it("zet de naam éénmaal gecodeerd in de link", () => {
    const link = metDownloadNaam(
      "http://127.0.0.1:54321/storage/v1/object/sign/bijlagen/a/bijlage-1.pdf?token=abc.def",
      "Logo (definitief) é&x=1.pdf",
    );
    const adres = new URL(link);
    expect(adres.searchParams.get("token")).toBe("abc.def");
    expect(adres.searchParams.get("download")).toBe(
      "Logo (definitief) é&x=1.pdf",
    );
    expect(link).not.toContain("%25");
  });

  it("maakt een link van 60 seconden met de sessie-client, voor een bijlage van deze aanvraag", async () => {
    const { client, aanroepen, storage } = nepClient([
      {
        data: { naam: "foto.jpg", opslagpad: "aanvraag-1/bijlage-1.jpg" },
        error: null,
      },
      {
        data: { signedUrl: "http://opslag.test/sign/a?token=t" },
        error: null,
      },
    ]);
    const link = await maakDownloadLink(client, "aanvraag-1", "b-1");
    expect(link).toEqual({
      url: "http://opslag.test/sign/a?token=t&download=foto.jpg",
    });
    expect(aanroepen[0]).toContainEqual(["eq", "id", "b-1"]);
    expect(aanroepen[0]).toContainEqual(["eq", "aanvraag_id", "aanvraag-1"]);
    expect(storage.from).toHaveBeenCalledWith("bijlagen");
    expect(aanroepen[1]).toEqual([
      [
        "createSignedUrl",
        "aanvraag-1/bijlage-1.jpg",
        downloadGeldigheidSeconden,
      ],
    ]);
    expect(downloadGeldigheidSeconden).toBeLessThanOrEqual(60);
  });

  it("geeft niet-gevonden voor een bijlage van een andere aanvraag", async () => {
    const { client, storage } = nepClient([
      { data: null, error: null },
      { data: true, error: null },
    ]);
    expect(await maakDownloadLink(client, "aanvraag-1", "b-9")).toEqual({
      fout: "niet-gevonden",
    });
    expect(storage.from).not.toHaveBeenCalled();
  });

  it("geeft mislukt als de opslag weigert (bijv. sessie zonder MFA)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = nepClient([
      { data: { naam: "a.pdf", opslagpad: "x/bijlage-1.pdf" }, error: null },
      { data: null, error: { message: "Object not found" } },
    ]);
    expect(await maakDownloadLink(client, "aanvraag-1", "b-1")).toEqual({
      fout: "mislukt",
    });
  });
});

const mappen: string[] = [];
afterAll(async () => {
  for (const map of mappen) await rm(map, { recursive: true, force: true });
});

async function dataDirMetMarkering(id: string, ontvangen: Date) {
  const map = await mkdtemp(path.join(tmpdir(), "signup-afhandelen-"));
  mappen.push(map);
  const aanvraagMap = path.join(map, "aanvragen", mapNaam(id, ontvangen));
  await mkdir(aanvraagMap, { recursive: true });
  await writeFile(path.join(aanvraagMap, "aanvraag.json"), "{}");
  await writeFile(path.join(aanvraagMap, mailMisluktBestand), "x");
  return { map, aanvraagMap };
}

describe("wisMailMisluktMarkering", () => {
  const id = "aanvraag-0001";
  // Laat op de avond in Nederland, maar de map heeft de UTC-datum.
  const ontvangen = new Date("2026-12-07T23:30:00.000Z");

  it("haalt alleen de markering weg, en is te herhalen", async () => {
    const { map, aanvraagMap } = await dataDirMetMarkering(id, ontvangen);
    expect(await wisMailMisluktMarkering(map, id, ontvangen)).toBe(
      "verwijderd",
    );
    expect(await readdir(aanvraagMap)).toEqual(["aanvraag.json"]);
    expect(await wisMailMisluktMarkering(map, id, ontvangen)).toBe("geen");
  });

  it("geeft geen bij een aanvraag die niet op schijf staat", async () => {
    const map = await mkdtemp(path.join(tmpdir(), "signup-afhandelen-"));
    mappen.push(map);
    expect(await wisMailMisluktMarkering(map, id, ontvangen)).toBe("geen");
  });

  it("weigert een nummer dat buiten de opslag zou wijzen", async () => {
    await expect(
      wisMailMisluktMarkering("/tmp", "../../etc", ontvangen),
    ).rejects.toThrow(/ongeldig/);
  });
});

describe("handelMailAf", () => {
  const id = "aanvraag-0002";
  const ontvangen = "2026-12-08T09:00:00.000Z";
  const rij = { data: { id, ontvangen }, error: null };

  it("handelt eerst in de database af (met de JWT), daarna op schijf", async () => {
    const { map, aanvraagMap } = await dataDirMetMarkering(
      id,
      new Date(ontvangen),
    );
    const volgorde: string[] = [];
    const { client, rpc } = nepClient([rij]);
    rpc.mockImplementationOnce(async (...args: unknown[]) => {
      volgorde.push(`rpc ${JSON.stringify(args)}`);
      return { data: true, error: null };
    });
    const wis = vi.fn(
      async (...args: Parameters<typeof wisMailMisluktMarkering>) => {
        volgorde.push("schijf");
        return wisMailMisluktMarkering(...args);
      },
    );
    expect(await handelMailAf(client, id, { dataDir: map, wis })).toBe(
      "afgehandeld",
    );
    expect(volgorde).toEqual([
      `rpc ["markeer_mail_afgehandeld",{"aanvraag":"${id}"}]`,
      "schijf",
    ]);
    expect(await readdir(aanvraagMap)).toEqual(["aanvraag.json"]);
  });

  it("laat de schijf met rust als de database weigert", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, rpc } = nepClient([rij]);
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Alleen voor beheerders." },
    });
    const wis = vi.fn();
    expect(await handelMailAf(client, id, { dataDir: "/data", wis })).toBe(
      "mislukt",
    );
    expect(wis).not.toHaveBeenCalled();
  });

  it("meldt het als de schijf faalt, en ruimt bij herhalen alsnog op", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const eerste = nepClient([rij]);
    eerste.rpc.mockResolvedValueOnce({ data: true, error: null });
    const wis = vi.fn(async () => {
      throw new Error("EACCES");
    });
    expect(
      await handelMailAf(eerste.client, id, { dataDir: "/data", wis }),
    ).toBe("schijf-mislukt");

    // Opnieuw: de database zegt "was al afgehandeld", de schijf lukt nu.
    const tweede = nepClient([rij]);
    tweede.rpc.mockResolvedValueOnce({ data: false, error: null });
    const wisNu = vi.fn(async () => "verwijderd" as const);
    expect(
      await handelMailAf(tweede.client, id, { dataDir: "/data", wis: wisNu }),
    ).toBe("was-al-afgehandeld");
    expect(wisNu).toHaveBeenCalledWith("/data", id, new Date(ontvangen));
  });

  it("zonder DATA_DIR alleen de database; een onbekende aanvraag doet niets", async () => {
    const zonder = nepClient([rij]);
    zonder.rpc.mockResolvedValueOnce({ data: true, error: null });
    const wis = vi.fn();
    expect(
      await handelMailAf(zonder.client, id, { dataDir: undefined, wis }),
    ).toBe("afgehandeld");
    expect(wis).not.toHaveBeenCalled();

    const onbekend = nepClient([
      { data: null, error: null },
      { data: true, error: null },
    ]);
    expect(
      await handelMailAf(onbekend.client, id, { dataDir: "/data", wis }),
    ).toBe("niet-gevonden");
    expect(onbekend.rpc).toHaveBeenCalledTimes(1);
    expect(onbekend.rpc).toHaveBeenCalledWith("is_beheerder");
  });

  it("met een verlopen sessie: geen-toegang, niets afgehandeld", async () => {
    const wis = vi.fn();
    const verlopen = nepClient([
      { data: null, error: null },
      { data: false, error: null },
    ]);
    expect(
      await handelMailAf(verlopen.client, id, { dataDir: "/data", wis }),
    ).toBe("geen-toegang");
    expect(verlopen.rpc).not.toHaveBeenCalledWith(
      "markeer_mail_afgehandeld",
      expect.anything(),
    );
    expect(wis).not.toHaveBeenCalled();
  });
});
