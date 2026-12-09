/**
 * Verwijderen op verzoek van de klant (AVG): de Server Action rechtstreeks
 * aangeroepen. Zonder eigenaar met MFA weigert hij vóór elke aanroep met
 * gegevens (een medewerker krijgt een melding), zonder vinkje terug naar de
 * bevestiging, en met: eerst de database (de JWT van de eigenaar, nooit de
 * geheime sleutel), dan de bestanden en de kopie op schijf. Plus de
 * padveiligheid van verwijderSchijfkopie.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verwijderSchijfkopie } from "@/lib/offerte/opslag";

class Doorsturen extends Error {
  constructor(readonly pad: string) {
    super(`redirect ${pad}`);
  }
}

const staat = vi.hoisted(() => ({
  dataDir: undefined as string | undefined,
}));

vi.mock("next/navigation", () => ({
  redirect: (pad: string) => {
    throw new Doorsturen(pad);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: vi.fn() }),
}));
vi.mock("@/env", async (origineel) => {
  const echt = await origineel<typeof import("@/env")>();
  return {
    ...echt,
    env: new Proxy(echt.env, {
      get: (doel, naam) =>
        naam === "DATA_DIR" ? staat.dataDir : Reflect.get(doel, naam),
    }),
  };
});
vi.mock("@/lib/supabase/server", () => ({
  heeftSupabase: () => true,
  maakServiceClient: vi.fn(),
}));
vi.mock("@/lib/beheer/supabase", () => ({
  authInstellingen: () => ({ url: "http://127.0.0.1:1", publishableKey: "x" }),
  maakSessieClient: vi.fn(async () => client),
}));

import { verwijderAanvraagOpVerzoek } from "@/app/beheer/aanvragen/acties";
import { maakServiceClient } from "@/lib/supabase/server";

const ik = "6f1c1d4e-0000-4000-8000-000000000001";
const aanvraag = "7d1f0c3a-1111-4222-8333-444455556666";

interface Opties {
  /** null: geen sessie. */
  aal: "aal1" | "aal2" | null;
  /** De eigen rij in beheerders (null: geen beheerder). */
  beheerder: { rol: "eigenaar" | "medewerker"; actief: boolean } | null;
  /** Wat elke query op een gegevenstabel oplevert. */
  resultaten?: unknown[];
  /** Hoe lang geleden het inloggen was (standaard een minuut). */
  ingelogdSecondenGeleden?: number;
}

/** Een nep-client met sessie; legt vast welke tabellen en functies worden gebruikt. */
function maakClient(opties: Opties) {
  const tabellen: string[] = [];
  const queries: unknown[][] = [];
  const resultaten = [...(opties.resultaten ?? [])];
  const nu = Math.floor(Date.now() / 1000);

  function bouwer(tabel: string, lijst: unknown[]): unknown {
    return new Proxy(
      {},
      {
        get(_doel, naam) {
          if (naam === "then") {
            const uitkomst =
              tabel === "beheerders"
                ? {
                    data:
                      opties.beheerder === null
                        ? null
                        : {
                            user_id: ik,
                            naam: "Ik",
                            ...opties.beheerder,
                          },
                    error: null,
                  }
                : resultaten.shift();
            return (klaar: (waarde: unknown) => void) => klaar(uitkomst);
          }
          return (...args: unknown[]) => {
            lijst.push([String(naam), ...args]);
            return bouwer(tabel, lijst);
          };
        },
      },
    );
  }

  const verwijderdePaden: string[] = [];
  return {
    tabellen,
    queries,
    verwijderdePaden,
    rpc: vi.fn(async () => resultaten.shift()),
    storage: {
      from: vi.fn(() => ({
        remove: vi.fn(async (paden: string[]) => {
          verwijderdePaden.push(...paden);
          return resultaten.shift();
        }),
      })),
    },
    from: vi.fn((tabel: string) => {
      tabellen.push(tabel);
      const lijst: unknown[] = [tabel];
      queries.push(lijst);
      return bouwer(tabel, lijst);
    }),
    auth: {
      getUser: vi.fn(async () =>
        opties.aal === null
          ? { data: { user: null }, error: { message: "geen sessie" } }
          : {
              data: { user: { id: ik, email: "ik@voorbeeld.nl", factors: [] } },
              error: null,
            },
      ),
      getClaims: vi.fn(async () => ({
        data: {
          claims: {
            sub: ik,
            aal: opties.aal,
            amr: [
              {
                method: "password",
                timestamp: nu - (opties.ingelogdSecondenGeleden ?? 60),
              },
            ],
          },
        },
        error: null,
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
}

let client: ReturnType<typeof maakClient>;

function formulier(velden: Record<string, string>): FormData {
  const data = new FormData();
  for (const [naam, waarde] of Object.entries(velden)) data.set(naam, waarde);
  return data;
}

async function doorgestuurdNaar(belofte: Promise<unknown>): Promise<string> {
  try {
    await belofte;
  } catch (fout) {
    if (fout instanceof Doorsturen) return fout.pad;
    throw fout;
  }
  throw new Error("geen redirect");
}

/** Of er iets met aanvraaggegevens gebeurde (meer dan de eigen beheerdersrij). */
function raakteGegevens(): boolean {
  return (
    client.tabellen.some((tabel) => tabel !== "beheerders") ||
    client.rpc.mock.calls.length > 0 ||
    client.storage.from.mock.calls.length > 0
  );
}

const verwijder = (
  velden: Record<string, string> = { aanvraag, bevestig: "ja" },
) => verwijderAanvraagOpVerzoek(formulier(velden));

/** De kolommen voor de cijfers (geen persoonsgegevens). */
const rijVoorCijfers = {
  id: aanvraag,
  ontvangen: "2026-11-02T10:00:00Z",
  status: "gewonnen",
  verdacht: false,
  grote_klus: true,
  categorie: "gevelreclame",
  dienst: null,
};

const eigenaar = {
  aal: "aal2",
  beheerder: { rol: "eigenaar", actief: true },
} as const;

let map: string;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  staat.dataDir = undefined;
  map = await mkdtemp(path.join(tmpdir(), "avg-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(map, { recursive: true, force: true });
});

describe("weigeren", () => {
  it.each([
    ["zonder sessie", { aal: null, beheerder: null }],
    [
      "met alleen een wachtwoord",
      { aal: "aal1", beheerder: { rol: "eigenaar", actief: true } },
    ],
    [
      "als gedeactiveerde eigenaar",
      { aal: "aal2", beheerder: { rol: "eigenaar", actief: false } },
    ],
  ] as const)("%s: geen toegang, niets aangeraakt", async (_naam, opties) => {
    client = maakClient(opties as Opties);
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer?melding=geen-toegang",
    );
    expect(raakteGegevens()).toBe(false);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("een medewerker krijgt een melding, vóór er iets met Supabase gebeurt", async () => {
    client = maakClient({
      aal: "aal2",
      beheerder: { rol: "medewerker", actief: true },
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      `/beheer/aanvragen/${aanvraag}?melding=avg-alleen-eigenaar`,
    );
    expect(raakteGegevens()).toBe(false);
  });

  it("zonder vinkje terug naar de bevestiging, zonder iets te verwijderen", async () => {
    client = maakClient(eigenaar);
    expect(await doorgestuurdNaar(verwijder({ aanvraag }))).toBe(
      `/beheer/aanvragen/${aanvraag}?verwijderen=bevestigen&melding=avg-bevestig`,
    );
    expect(
      await doorgestuurdNaar(verwijder({ aanvraag, bevestig: "nee" })),
    ).toContain("melding=avg-bevestig");
    expect(raakteGegevens()).toBe(false);
  });

  it("een ongeldig nummer gaat terug naar de lijst", async () => {
    client = maakClient(eigenaar);
    expect(
      await doorgestuurdNaar(
        verwijder({ aanvraag: "../../etc", bevestig: "ja" }),
      ),
    ).toBe("/beheer/aanvragen?melding=aanvraag-onbekend");
    expect(raakteGegevens()).toBe(false);
  });

  it("weigert de database (geen eigenaar meer), dan geen toegang en niets op schijf", async () => {
    staat.dataDir = map;
    await mkdir(path.join(map, "aanvragen", `2026-11-01-${aanvraag}`), {
      recursive: true,
    });
    client = maakClient({
      ...eigenaar,
      resultaten: [
        { data: [], error: null },
        { data: rijVoorCijfers, error: null },
        { data: [], error: null },
        {
          data: null,
          error: { code: "42501", message: "Alleen voor een eigenaar." },
        },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer?melding=geen-toegang",
    );
    expect(await readdir(path.join(map, "aanvragen"))).toHaveLength(1);
  });
});

describe("verwijderen als eigenaar", () => {
  it("database eerst, dan de bestanden en de kopie op schijf; terug naar de lijst", async () => {
    staat.dataDir = map;
    await mkdir(path.join(map, "aanvragen", `2026-11-01-${aanvraag}`), {
      recursive: true,
    });
    await writeFile(
      path.join(map, "aanvragen", `2026-11-01-${aanvraag}`, "bijlage-1.pdf"),
      "x",
    );
    await mkdir(path.join(map, "aanvragen", "2026-11-01-andere-aanvraag-1"), {
      recursive: true,
    });
    client = maakClient({
      ...eigenaar,
      resultaten: [
        { data: [{ opslagpad: `${aanvraag}/bijlage-1.pdf` }], error: null },
        { data: rijVoorCijfers, error: null },
        { data: [], error: null },
        { data: true, error: null },
        { data: [{ name: `${aanvraag}/bijlage-1.pdf` }], error: null },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer/aanvragen?melding=aanvraag-verwijderd",
    );
    expect(client.rpc).toHaveBeenCalledWith("verwijder_aanvraag_avg", {
      aanvraag,
      bijdrage: {
        maand: "2026-11-01",
        categorie: "gevelreclame",
        dienst: null,
        status: "gewonnen",
        verdacht: false,
        grote_klus: true,
        reactie: "te-laat-zonder",
        reactie_werktijd_minuten: null,
        eerste_reactie: null,
      },
    });
    expect(client.verwijderdePaden).toEqual([`${aanvraag}/bijlage-1.pdf`]);
    expect(await readdir(path.join(map, "aanvragen"))).toEqual([
      "2026-11-01-andere-aanvraag-1",
    ]);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("meldt het als de opslag faalt; de aanvraag is wel weg", async () => {
    client = maakClient({
      ...eigenaar,
      resultaten: [
        { data: [{ opslagpad: `${aanvraag}/bijlage-1.pdf` }], error: null },
        { data: rijVoorCijfers, error: null },
        { data: [], error: null },
        { data: true, error: null },
        { data: null, error: { message: "opslag weg" } },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer/aanvragen?melding=aanvraag-verwijderd-deels",
    );
  });

  it("haalt de opslag minder bestanden weg dan gevraagd, dan deels", async () => {
    client = maakClient({
      ...eigenaar,
      resultaten: [
        {
          data: [
            { opslagpad: `${aanvraag}/bijlage-1.pdf` },
            { opslagpad: `${aanvraag}/bijlage-2.png` },
          ],
          error: null,
        },
        { data: rijVoorCijfers, error: null },
        { data: [], error: null },
        { data: true, error: null },
        // Geen fout, maar maar één van de twee verwijderd.
        { data: [{ name: `${aanvraag}/bijlage-1.pdf` }], error: null },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer/aanvragen?melding=aanvraag-verwijderd-deels",
    );
    expect(client.verwijderdePaden).toHaveLength(2);
  });

  it("past de bijdrage niet meer (net gewijzigd), dan niets verwijderd en een melding", async () => {
    staat.dataDir = map;
    await mkdir(path.join(map, "aanvragen", `2026-11-01-${aanvraag}`), {
      recursive: true,
    });
    client = maakClient({
      ...eigenaar,
      resultaten: [
        { data: [], error: null },
        { data: rijVoorCijfers, error: null },
        { data: [], error: null },
        { data: null, error: { code: "23514", message: "past niet" } },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      `/beheer/aanvragen/${aanvraag}?melding=avg-gewijzigd`,
    );
    expect(await readdir(path.join(map, "aanvragen"))).toHaveLength(1);
    expect(client.storage.from).not.toHaveBeenCalled();
  });

  it("bestond hij niet (meer), dan die melding", async () => {
    client = maakClient({
      ...eigenaar,
      resultaten: [
        { data: [], error: null },
        { data: null, error: null },
        { data: [], error: null },
        { data: false, error: null },
      ],
    });
    expect(await doorgestuurdNaar(verwijder())).toBe(
      "/beheer/aanvragen?melding=aanvraag-onbekend",
    );
  });
});

describe("verwijderSchijfkopie", () => {
  it("raakt alleen de mappen van precies dit nummer", async () => {
    for (const naam of [
      "aanvragen/2026-11-01-abcdefgh-1",
      "aanvragen/.tmp-2026-11-01-abcdefgh-1",
      "verdacht/2026-11-02-abcdefgh-1",
      "aanvragen/2026-11-01-xabcdefgh-1",
      "aanvragen/2026-11-01-abcdefgh-12",
    ]) {
      await mkdir(path.join(map, naam), { recursive: true });
    }
    expect(await verwijderSchijfkopie(map, "abcdefgh-1")).toBe(3);
    expect((await readdir(path.join(map, "aanvragen"))).sort()).toEqual([
      "2026-11-01-abcdefgh-12",
      "2026-11-01-xabcdefgh-1",
    ]);
    expect(await verwijderSchijfkopie(map, "abcdefgh-1")).toBe(0);
  });

  it("weigert een nummer dat geen aanvraagnummer is", async () => {
    for (const id of ["../aanvragen", "a/b/c/d/e/f", "", "kort"]) {
      await expect(verwijderSchijfkopie(map, id)).rejects.toThrow(/ongeldig/);
    }
  });
});
