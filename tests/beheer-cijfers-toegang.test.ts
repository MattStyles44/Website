/**
 * /beheer/cijfers en de CSV-export, rechtstreeks aangeroepen. Zonder actieve
 * beheerder met MFA (geen sessie, alleen een wachtwoord, geen of een
 * inactieve beheerder, een verlopen sessie) vragen ze niets op over
 * aanvragen of het logboek, en nooit met de geheime sleutel. Als beheerder:
 * alleen de kolommen die nodig zijn, met de eigen JWT.
 *
 * De echte paginaToegang en actieBeheerder (src/lib/beheer/sessie.ts) draaien
 * mee; alleen de Supabase-client is nep.
 */
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

class Doorsturen extends Error {
  constructor(readonly pad: string) {
    super(`redirect ${pad}`);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (pad: string) => {
    throw new Doorsturen(pad);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: vi.fn() }),
}));
vi.mock("next/server", async (origineel) => ({
  ...(await origineel<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("@/lib/supabase/server", () => ({
  heeftSupabase: () => true,
  maakServiceClient: vi.fn(),
}));
vi.mock("@/lib/beheer/supabase", () => ({
  authInstellingen: () => ({ url: "http://127.0.0.1:1", publishableKey: "x" }),
  maakSessieClient: vi.fn(async () => client),
}));

import CijfersPagina from "@/app/beheer/cijfers/page";
import { GET as exporteer } from "@/app/beheer/cijfers/export/route";
import { Geweigerd } from "@/components/beheer/omlijsting";
import { maakServiceClient } from "@/lib/supabase/server";

const ik = "6f1c1d4e-0000-4000-8000-000000000001";

interface Opties {
  aal: "aal1" | "aal2" | null;
  beheerder: { rol: "eigenaar" | "medewerker"; actief: boolean } | null;
  ingelogdSecondenGeleden?: number;
  /** Wat een query op deze tabel oplevert (per blok). */
  rijen?: Record<string, unknown[]>;
  fout?: boolean;
}

function maakClient(opties: Opties) {
  const queries: unknown[][] = [];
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
                        : { user_id: ik, naam: "Ik", ...opties.beheerder },
                    error: null,
                  }
                : opties.fout
                  ? { data: null, error: { message: "stuk" } }
                  : { data: opties.rijen?.[tabel] ?? [], error: null };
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

  return {
    queries,
    rpc: vi.fn(),
    storage: { from: vi.fn() },
    from: vi.fn((tabel: string) => {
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

function tabellen(): string[] {
  return client.queries.map((query) => String(query[0]));
}

function raakteGegevens(): boolean {
  return (
    tabellen().some((tabel) => tabel !== "beheerders") ||
    client.rpc.mock.calls.length > 0 ||
    client.storage.from.mock.calls.length > 0
  );
}

function pagina(zoek: Record<string, string> = {}) {
  return CijfersPagina({ searchParams: Promise.resolve(zoek) });
}

function exportVerzoek(query = "") {
  return exporteer(
    new Request(`http://localhost/beheer/cijfers/export${query}`),
  );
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each([
  ["zonder sessie", { aal: null, beheerder: null }, "/beheer/inloggen"],
  [
    "met alleen een wachtwoord (aal1)",
    { aal: "aal1", beheerder: { rol: "eigenaar", actief: true } },
    "/beheer/mfa",
  ],
  ["met code, maar geen beheerder", { aal: "aal2", beheerder: null }, null],
  [
    "als gedeactiveerde beheerder",
    { aal: "aal2", beheerder: { rol: "medewerker", actief: false } },
    null,
  ],
  [
    "met een verlopen sessie (ruim 12 uur na inloggen)",
    {
      aal: "aal2",
      beheerder: { rol: "eigenaar", actief: true },
      ingelogdSecondenGeleden: 12 * 60 * 60 + 60,
    },
    "/beheer/inloggen",
  ],
] as const)("%s", (_naam, opties, doorsturen) => {
  beforeEach(() => {
    client = maakClient(opties as Opties);
  });

  it("pagina: toont niets en vraagt niets op", async () => {
    if (doorsturen === null) {
      const uitkomst = await pagina();
      expect(isValidElement(uitkomst) && uitkomst.type).toBe(Geweigerd);
    } else {
      expect(await doorgestuurdNaar(pagina())).toMatch(
        new RegExp(`^${doorsturen}`),
      );
    }
    expect(raakteGegevens()).toBe(false);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("export: weigert met een redirect, zonder gegevens", async () => {
    const antwoord = await exportVerzoek("?van=2026-01&tot=2026-12");
    expect(antwoord.status).toBe(303);
    expect(antwoord.headers.get("location")).toBe(
      "/beheer?melding=geen-toegang",
    );
    expect(antwoord.headers.get("cache-control")).toBe("private, no-store");
    expect(antwoord.headers.get("content-disposition")).toBeNull();
    expect(raakteGegevens()).toBe(false);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });
});

describe.each(["eigenaar", "medewerker"] as const)("als %s", (rol) => {
  const ontvangen = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const rijen = {
    aanvragen: [
      {
        id: "aanvraag-1",
        ontvangen: ontvangen.toISOString(),
        status: "gewonnen",
        verdacht: false,
        grote_klus: true,
        categorie: "voertuigreclame",
        dienst: "autobelettering",
      },
      {
        id: "aanvraag-2",
        ontvangen: ontvangen.toISOString(),
        status: "nieuw",
        verdacht: true,
        grote_klus: false,
        categorie: "gevelreclame",
        dienst: null,
      },
    ],
    logboek: [],
    klik_tellingen: [
      { dag: "2026-11-02", soort: "whatsapp", plek: "kop", aantal: 4 },
    ],
  };

  beforeEach(() => {
    client = maakClient({
      aal: "aal2",
      beheerder: { rol, actief: true },
      rijen,
    });
  });

  it("pagina: alleen de nodige kolommen, en de cijfers in tabellen", async () => {
    const html = renderToStaticMarkup(await pagina());
    const aanvragen = client.queries.find(
      (query) =>
        query[0] === "aanvragen" &&
        query.some((stap) => (stap as unknown[])[0] === "gte"),
    );
    const logboek = client.queries.find((query) => query[0] === "logboek");
    expect(aanvragen).toContainEqual([
      "select",
      "id, ontvangen, status, verdacht, grote_klus, categorie, dienst",
    ]);
    expect(logboek).toContainEqual(["select", "aanvraag_id, tijd"]);
    expect(logboek).toContainEqual([
      "in",
      "actie",
      ["status_gewijzigd", "notitie_toegevoegd"],
    ]);
    expect(logboek).toContainEqual(["not", "wie", "is", null]);
    const klikken = client.queries.find(
      (query) =>
        query[0] === "klik_tellingen" &&
        query.some((stap) => (stap as unknown[])[0] === "gte"),
    );
    // Het begin van de cijfers: alleen het eerste tijdstip, geen andere kolommen.
    expect(
      client.queries.find(
        (query) =>
          query[0] === "aanvragen" &&
          query.some((stap) => (stap as unknown[])[0] === "limit"),
      ),
    ).toContainEqual(["select", "ontvangen"]);
    expect(klikken).toContainEqual(["select", "dag, soort, plek, aantal"]);
    expect(maakServiceClient).not.toHaveBeenCalled();
    expect(html).toContain("<caption");
    expect(html).toContain('scope="row"');
    expect(html).toContain("Aanvragen per maand");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("/beheer/cijfers/export?van=");
    expect(html).toContain("Klikken per maand");
  });

  it("pagina: een kapotte periode valt terug op de laatste 12 maanden", async () => {
    await pagina({ van: "kapot", tot: "2099-99" });
    const aanvragen = client.queries.filter(
      (query) => query[0] === "aanvragen",
    );
    expect(
      aanvragen.some((query) =>
        query.some((stap) => (stap as unknown[])[0] === "gte"),
      ),
    ).toBe(true);
  });

  it("export: CSV als download, zonder cache en zonder persoonsgegevens", async () => {
    const antwoord = await exportVerzoek("?van=2026-01&tot=2026-12");
    expect(antwoord.status).toBe(200);
    expect(antwoord.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(antwoord.headers.get("cache-control")).toBe("private, no-store");
    expect(antwoord.headers.get("content-disposition")).toBe(
      'attachment; filename="aanvragen-2026-01-tot-2026-12.csv"',
    );
    const bytes = new Uint8Array(await antwoord.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const tekst = new TextDecoder().decode(bytes);
    expect(tekst).not.toContain("aanvraag-1");
    expect(tekst.split("\r\n")[0]).toContain("Maand;Categorie;Dienst");
    // Spam telt niet mee: alleen de kopregel en één aanvraag.
    expect(tekst.trim().split("\r\n")).toHaveLength(2);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("export: bij een fout terug naar de pagina met een melding", async () => {
    client = maakClient({
      aal: "aal2",
      beheerder: { rol, actief: true },
      fout: true,
    });
    const antwoord = await exportVerzoek();
    expect(antwoord.status).toBe(303);
    expect(antwoord.headers.get("location")).toBe(
      "/beheer/cijfers?melding=export-mislukt",
    );
  });
});
