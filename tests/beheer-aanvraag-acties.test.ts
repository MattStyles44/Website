/**
 * De Server Actions en de downloadroute bij aanvragen, rechtstreeks
 * aangeroepen (zoals een aanvaller een actie opnieuw kan versturen). Zonder
 * actieve beheerder met MFA (alleen een wachtwoord, geen beheerder, geen
 * sessie) weigeren ze vóórdat er iets met aanvragen, notities, de opslag of
 * een databasefunctie gebeurt, en nooit met de geheime sleutel. Daarna:
 * invoer met zod, Post/Redirect/Get met meldingscodes.
 *
 * De echte actieBeheerder (src/lib/beheer/sessie.ts) draait mee; alleen de
 * Supabase-client is nep.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/offerte/opslag", async (origineel) => ({
  ...(await origineel<typeof import("@/lib/offerte/opslag")>()),
  wisMailMisluktMarkering: vi.fn(async () => "verwijderd"),
}));

import {
  handelAanvraagMailAf,
  markeerAanvraagKlantGecontacteerd,
  voegAanvraagNotitieToe,
  wijzigAanvraagStatus,
  wijzigAanvraagVerdacht,
} from "@/app/beheer/aanvragen/acties";
import { GET as download } from "@/app/beheer/aanvragen/[id]/bijlagen/[bijlage]/route";
import { wisMailMisluktMarkering } from "@/lib/offerte/opslag";
import { maakServiceClient } from "@/lib/supabase/server";

const ik = "6f1c1d4e-0000-4000-8000-000000000001";
const aanvraag = "7d1f0c3a-1111-4222-8333-444455556666";
const bijlage = "7d1f0c3a-1111-4222-8333-000000000001";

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

  return {
    tabellen,
    queries,
    rpc: vi.fn(async () => resultaten.shift()),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn(async () => resultaten.shift()),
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

function downloadVerzoek(id = aanvraag, bestand = bijlage) {
  return download(new Request("http://localhost/x"), {
    params: Promise.resolve({ id, bijlage: bestand }),
  });
}

/** Of er iets met aanvraaggegevens gebeurde (meer dan de eigen beheerdersrij). */
function raakteGegevens(): boolean {
  return (
    client.tabellen.some((tabel) => tabel !== "beheerders") ||
    client.rpc.mock.calls.length > 0 ||
    client.storage.from.mock.calls.length > 0
  );
}

const acties = [
  [
    "status",
    () =>
      wijzigAanvraagStatus(
        formulier({ aanvraag, huidig: "nieuw", status: "gewonnen" }),
      ),
  ],
  [
    "spam",
    () =>
      wijzigAanvraagVerdacht(
        formulier({ aanvraag, huidig: "nee", verdacht: "ja" }),
      ),
  ],
  [
    "notitie",
    () => voegAanvraagNotitieToe(formulier({ aanvraag, tekst: "Gebeld." })),
  ],
  ["mail", () => handelAanvraagMailAf(formulier({ aanvraag }))],
  [
    "klant gecontacteerd",
    () =>
      markeerAanvraagKlantGecontacteerd(
        formulier({ aanvraag, kanaal: "telefoon" }),
      ),
  ],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  staat.dataDir = undefined;
});

describe.each([
  ["zonder sessie", { aal: null, beheerder: null }],
  ["met alleen een wachtwoord (aal1)", { aal: "aal1", beheerder: null }],
  [
    "met aal1, ook als de rij er wel is",
    { aal: "aal1", beheerder: { rol: "eigenaar", actief: true } },
  ],
  ["met code, maar geen beheerder", { aal: "aal2", beheerder: null }],
  [
    "als gedeactiveerde beheerder",
    { aal: "aal2", beheerder: { rol: "medewerker", actief: false } },
  ],
  [
    "met een verlopen sessie (ruim 12 uur na inloggen)",
    {
      aal: "aal2",
      beheerder: { rol: "eigenaar", actief: true },
      ingelogdSecondenGeleden: 12 * 60 * 60 + 60,
    },
  ],
] as const)("%s", (_naam, opties) => {
  beforeEach(() => {
    client = maakClient(opties as Opties);
  });

  it.each(acties)(
    "%s: weigert vóór elke aanroep met gegevens, zonder geheime sleutel",
    async (_actie, actie) => {
      expect(await doorgestuurdNaar(actie())).toBe(
        "/beheer?melding=geen-toegang",
      );
      expect(raakteGegevens()).toBe(false);
      expect(maakServiceClient).not.toHaveBeenCalled();
      expect(wisMailMisluktMarkering).not.toHaveBeenCalled();
    },
  );

  it("download: weigert zonder link te maken", async () => {
    const antwoord = await downloadVerzoek();
    expect(antwoord.status).toBe(303);
    expect(antwoord.headers.get("location")).toBe(
      "/beheer?melding=geen-toegang",
    );
    expect(raakteGegevens()).toBe(false);
  });
});

describe.each(["eigenaar", "medewerker"] as const)("als %s", (rol) => {
  function alsBeheerder(resultaten: unknown[] = []) {
    client = maakClient({
      aal: "aal2",
      beheerder: { rol, actief: true },
      resultaten,
    });
  }

  it("status: wijzigt alleen vanaf de getoonde status, met de eigen JWT", async () => {
    alsBeheerder([{ data: [{ id: aanvraag }], error: null }]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "gewonnen" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=status-gewijzigd`);
    expect(client.queries.at(-1)).toEqual([
      "aanvragen",
      ["update", { status: "gewonnen" }],
      ["eq", "id", aanvraag],
      ["eq", "status", "nieuw"],
      ["select", "id"],
    ]);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("status: meldt een conflict als iemand anders net wijzigde", async () => {
    alsBeheerder([
      { data: [], error: null },
      { data: { id: aanvraag }, error: null },
    ]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "gewonnen" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=status-conflict`);
  });

  it("status: weigert een onbekende status of een kapot nummer zonder query", async () => {
    alsBeheerder();
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "weg" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=status-ongeldig`);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag: "../x", huidig: "nieuw", status: "nieuw" }),
        ),
      ),
    ).toBe("/beheer/aanvragen?melding=aanvraag-onbekend");
    expect(raakteGegevens()).toBe(false);
  });

  it("status: dezelfde status kiezen wijzigt niets en zegt dat", async () => {
    alsBeheerder([{ data: [{ id: aanvraag }], error: null }]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({
            aanvraag,
            huidig: "offerte_verstuurd",
            status: "offerte_verstuurd",
          }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=status-ongewijzigd`);
    expect(client.queries.at(-1)).not.toContainEqual(
      expect.arrayContaining(["update"]),
    );
  });

  it("status: dezelfde status op een intussen gewijzigde rij is een conflict", async () => {
    alsBeheerder([
      { data: [], error: null },
      { data: { id: aanvraag }, error: null },
    ]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "nieuw" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=status-conflict`);
  });

  it("spam: nogmaals markeren zegt dat er niets gebeurde", async () => {
    alsBeheerder([{ data: [{ id: aanvraag }], error: null }]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagVerdacht(
          formulier({ aanvraag, huidig: "ja", verdacht: "ja" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=spam-al-gemarkeerd`);
    alsBeheerder([{ data: [{ id: aanvraag }], error: null }]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagVerdacht(
          formulier({ aanvraag, huidig: "nee", verdacht: "nee" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=spam-al-vrijgegeven`);
  });

  it("niets gevonden en de database ziet geen beheerder meer: opnieuw inloggen", async () => {
    alsBeheerder([
      { data: [], error: null },
      { data: null, error: null },
      { data: false, error: null },
    ]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "gewonnen" }),
        ),
      ),
    ).toBe("/beheer?melding=geen-toegang");
    expect(client.rpc).toHaveBeenCalledWith("is_beheerder");
  });

  it("niets gevonden en is_beheerder zelf faalt: een foutmelding, geen 'bestaat niet'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    alsBeheerder([
      { data: [], error: null },
      { data: null, error: null },
      { data: null, error: { message: "verbinding verbroken" } },
    ]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagStatus(
          formulier({ aanvraag, huidig: "nieuw", status: "gewonnen" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=aanvraag-mislukt`);
  });

  it("download: bijlage niet gevonden en is_beheerder faalt: download-mislukt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    alsBeheerder([
      { data: null, error: null },
      { data: null, error: { message: "verbinding verbroken" } },
    ]);
    const antwoord = await downloadVerzoek();
    expect(antwoord.headers.get("location")).toBe(
      `/beheer/aanvragen/${aanvraag}?melding=download-mislukt`,
    );
    expect(client.storage.from).not.toHaveBeenCalled();
  });

  it("spam: vrijgeven en markeren", async () => {
    alsBeheerder([{ data: [{ id: aanvraag }], error: null }]);
    expect(
      await doorgestuurdNaar(
        wijzigAanvraagVerdacht(
          formulier({ aanvraag, huidig: "ja", verdacht: "nee" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=spam-vrijgegeven`);
    expect(client.queries.at(-1)).toContainEqual(["eq", "verdacht", true]);
  });

  it("notitie: leeg of te lang wordt geweigerd vóór de database", async () => {
    alsBeheerder();
    expect(
      await doorgestuurdNaar(
        voegAanvraagNotitieToe(formulier({ aanvraag, tekst: "   " })),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=notitie-leeg`);
    expect(
      await doorgestuurdNaar(
        voegAanvraagNotitieToe(
          formulier({ aanvraag, tekst: "x".repeat(10_001) }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=notitie-te-lang`);
    expect(raakteGegevens()).toBe(false);
  });

  it("notitie: op eigen naam, getrimd", async () => {
    alsBeheerder([{ error: null }]);
    expect(
      await doorgestuurdNaar(
        voegAanvraagNotitieToe(formulier({ aanvraag, tekst: "  Gebeld.  " })),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=notitie-toegevoegd`);
    expect(client.queries.at(-1)).toContainEqual([
      "insert",
      { aanvraag_id: aanvraag, tekst: "Gebeld.", auteur: ik },
    ]);
  });

  it("klant gecontacteerd: met de JWT van de beheerder, en een melding", async () => {
    alsBeheerder([{ data: "2026-12-08T10:00:00Z", error: null }]);
    expect(
      await doorgestuurdNaar(
        markeerAanvraagKlantGecontacteerd(
          formulier({ aanvraag, kanaal: "whatsapp" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=contact-vastgelegd`);
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith(
      "markeer_klant_gecontacteerd",
      { aanvraag_id: aanvraag, kanaal: "whatsapp" },
    );
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("klant gecontacteerd: weigert een onbekend of leeg kanaal zonder aanroep", async () => {
    alsBeheerder();
    for (const kanaal of ["", "fax", "Telefoon"]) {
      expect(
        await doorgestuurdNaar(
          markeerAanvraagKlantGecontacteerd(formulier({ aanvraag, kanaal })),
        ),
      ).toBe(`/beheer/aanvragen/${aanvraag}?melding=contact-kanaal`);
    }
    expect(
      await doorgestuurdNaar(
        markeerAanvraagKlantGecontacteerd(
          formulier({ aanvraag: "../x", kanaal: "telefoon" }),
        ),
      ),
    ).toBe("/beheer/aanvragen?melding=aanvraag-onbekend");
    expect(raakteGegevens()).toBe(false);
  });

  it("klant gecontacteerd: een onbekende aanvraag of een fout", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    alsBeheerder([
      { data: null, error: { code: "P0002", message: "bestaat niet" } },
    ]);
    expect(
      await doorgestuurdNaar(
        markeerAanvraagKlantGecontacteerd(
          formulier({ aanvraag, kanaal: "telefoon" }),
        ),
      ),
    ).toBe("/beheer/aanvragen?melding=aanvraag-onbekend");
    alsBeheerder([
      { data: null, error: { code: "42501", message: "geen beheerder" } },
      { data: false, error: null },
    ]);
    expect(
      await doorgestuurdNaar(
        markeerAanvraagKlantGecontacteerd(
          formulier({ aanvraag, kanaal: "telefoon" }),
        ),
      ),
    ).toBe("/beheer?melding=geen-toegang");
    alsBeheerder([{ data: null, error: { code: "XX000", message: "stuk" } }]);
    expect(
      await doorgestuurdNaar(
        markeerAanvraagKlantGecontacteerd(
          formulier({ aanvraag, kanaal: "telefoon" }),
        ),
      ),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=aanvraag-mislukt`);
  });

  it("mail: database met de JWT, daarna de markering in DATA_DIR", async () => {
    staat.dataDir = "/data";
    alsBeheerder([
      {
        data: { id: aanvraag, ontvangen: "2026-12-08T09:00:00Z" },
        error: null,
      },
      { data: true, error: null },
    ]);
    expect(
      await doorgestuurdNaar(handelAanvraagMailAf(formulier({ aanvraag }))),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=mail-afgehandeld`);
    expect(client.rpc).toHaveBeenCalledWith("markeer_mail_afgehandeld", {
      aanvraag,
    });
    expect(wisMailMisluktMarkering).toHaveBeenCalledWith(
      "/data",
      aanvraag,
      new Date("2026-12-08T09:00:00Z"),
    );
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("mail: een fout op schijf krijgt een eigen melding", async () => {
    staat.dataDir = "/data";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(wisMailMisluktMarkering).mockRejectedValueOnce(
      new Error("EACCES"),
    );
    alsBeheerder([
      {
        data: { id: aanvraag, ontvangen: "2026-12-08T09:00:00Z" },
        error: null,
      },
      { data: true, error: null },
    ]);
    expect(
      await doorgestuurdNaar(handelAanvraagMailAf(formulier({ aanvraag }))),
    ).toBe(`/beheer/aanvragen/${aanvraag}?melding=mail-schijf-mislukt`);
  });

  it("download: een tijdelijke link met de eigen sessie, als download", async () => {
    alsBeheerder([
      {
        data: {
          naam: "Logo (def).pdf",
          opslagpad: `${aanvraag}/bijlage-1.pdf`,
        },
        error: null,
      },
      { data: { signedUrl: "http://opslag.test/sign?token=t" }, error: null },
    ]);
    const antwoord = await downloadVerzoek();
    expect(antwoord.status).toBe(303);
    expect(antwoord.headers.get("cache-control")).toBe("private, no-store");
    expect(antwoord.headers.get("referrer-policy")).toBe("no-referrer");
    const doel = new URL(antwoord.headers.get("location") ?? "");
    expect(doel.searchParams.get("download")).toBe("Logo (def).pdf");
    expect(client.storage.from).toHaveBeenCalledWith("bijlagen");
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("download: een kapot adres maakt geen link", async () => {
    alsBeheerder();
    const antwoord = await downloadVerzoek(aanvraag, "geen-uuid");
    expect(antwoord.headers.get("location")).toBe(
      "/beheer/aanvragen?melding=aanvraag-onbekend",
    );
    expect(raakteGegevens()).toBe(false);
  });
});
