/**
 * /beheer/hulp: de handleiding voor beheerders.
 *
 * Toegang: dezelfde poort als de andere beheerpagina's (de echte
 * paginaToegang uit src/lib/beheer/sessie.ts, alleen de Supabase-client is
 * nep). Zonder sessie naar inloggen, met alleen een wachtwoord naar de
 * code, zonder (actieve) beheerder geweigerd; de pagina vraagt nooit
 * gegevens op en gebruikt nooit de geheime sleutel. De proxy zet er
 * Cache-Control: private, no-store op (zelfde matcher als de rest).
 *
 * Inhoud: alle onderwerpen staan erop, en de namen van knoppen en velden in
 * de tekst bestaan echt in het beheer (anders klopt de handleiding niet meer).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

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

import HulpPagina from "@/app/beheer/hulp/page";
import { Geweigerd } from "@/components/beheer/omlijsting";
import { beheerHulp } from "@/content/beheer-hulp";
import { beheerPaden, veiligVolgende } from "@/lib/beheer/paden";
import { besluitVoorPad } from "@/lib/beheer/toegang";
import { maakServiceClient } from "@/lib/supabase/server";
import { config as proxyConfig } from "@/proxy";

const ik = "6f1c1d4e-0000-4000-8000-000000000001";

interface Opties {
  aal: "aal1" | "aal2" | null;
  beheerder: { rol: "eigenaar" | "medewerker"; actief: boolean } | null;
  ingelogdSecondenGeleden?: number;
}

function maakClient(opties: Opties) {
  const tabellen: string[] = [];
  const nu = Math.floor(Date.now() / 1000);
  const bouwer = (): unknown =>
    new Proxy(
      {},
      {
        get(_doel, naam) {
          if (naam === "then") {
            return (klaar: (waarde: unknown) => void) =>
              klaar({
                data:
                  opties.beheerder === null
                    ? null
                    : { user_id: ik, naam: "Ik", ...opties.beheerder },
                error: null,
              });
          }
          return () => bouwer();
        },
      },
    );
  return {
    tabellen,
    rpc: vi.fn(),
    storage: { from: vi.fn() },
    from: vi.fn((tabel: string) => {
      tabellen.push(tabel);
      return bouwer();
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

/** Alleen de eigen rij in beheerders; geen aanvragen, logboek of opslag. */
function raakteGegevens(): boolean {
  return (
    client.tabellen.some((tabel) => tabel !== "beheerders") ||
    client.rpc.mock.calls.length > 0 ||
    client.storage.from.mock.calls.length > 0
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

describe("toegang tot /beheer/hulp", () => {
  it.each([
    ["zonder sessie", { aal: null, beheerder: null }, "/beheer/inloggen"],
    [
      "met alleen een wachtwoord (aal1)",
      { aal: "aal1", beheerder: { rol: "eigenaar", actief: true } },
      "/beheer/mfa",
    ],
    [
      "met een verlopen sessie",
      {
        aal: "aal2",
        beheerder: { rol: "eigenaar", actief: true },
        ingelogdSecondenGeleden: 12 * 60 * 60 + 60,
      },
      "/beheer/inloggen",
    ],
  ] as const)("%s: doorsturen", async (_naam, opties, naar) => {
    client = maakClient(opties as Opties);
    expect(await doorgestuurdNaar(HulpPagina())).toMatch(
      new RegExp(`^${naar}`),
    );
    expect(raakteGegevens()).toBe(false);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    ["geen beheerder", null],
    ["gedeactiveerde beheerder", { rol: "medewerker", actief: false }],
  ] as const)("%s: geweigerd, zonder handleiding", async (_naam, rij) => {
    client = maakClient({ aal: "aal2", beheerder: rij });
    const uitkomst = await HulpPagina();
    expect(isValidElement(uitkomst) && uitkomst.type).toBe(Geweigerd);
    expect(raakteGegevens()).toBe(false);
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it.each(["eigenaar", "medewerker"] as const)(
    "als %s: de hele handleiding, zonder gegevens op te vragen",
    async (rol) => {
      client = maakClient({ aal: "aal2", beheerder: { rol, actief: true } });
      const html = renderToStaticMarkup(await HulpPagina());
      expect(html).toContain("<h1");
      for (const onderdeel of beheerHulp.onderdelen) {
        expect(html).toContain(`id="${onderdeel.id}"`);
        expect(html).toContain(`href="#${onderdeel.id}"`);
      }
      expect(html).toContain("Alleen voor een eigenaar");
      // De navigatie, met Hulp als huidige pagina.
      const hulpLink = /<a [^>]*href="\/beheer\/hulp"[^>]*>/.exec(html)?.[0];
      expect(hulpLink).toContain('aria-current="page"');
      expect(raakteGegevens()).toBe(false);
      expect(maakServiceClient).not.toHaveBeenCalled();
    },
  );

  it("valt onder de proxy (no-store) en de poort van het beheer", () => {
    expect(proxyConfig.matcher).toContain("/beheer/:path*");
    expect(besluitVoorPad(beheerPaden.hulp, null)).toEqual({
      soort: "naar",
      pad: `${beheerPaden.inloggen}?volgende=%2Fbeheer%2Fhulp`,
    });
    // Na het inloggen mag je terug naar de hulp.
    expect(veiligVolgende(beheerPaden.hulp)).toBe(beheerPaden.hulp);
  });
});

describe("inhoud van de handleiding", () => {
  const tekst = JSON.stringify(beheerHulp);

  it("behandelt alle onderwerpen", () => {
    const titels = beheerHulp.onderdelen.map((onderdeel) => onderdeel.titel);
    expect(titels).toEqual([
      "Inloggen en de code-app",
      "Nieuwe telefoon of telefoon kwijt",
      "Aanvragen bekijken en filteren",
      "Status",
      "Notities",
      "Klant gecontacteerd",
      "Bijlagen",
      "Spam",
      "Mail niet aangekomen",
      "Cijfers en CSV",
      "Beheerders uitnodigen",
      "Verwijderen op verzoek van de klant",
      "Als de site een storing meldt",
    ]);
    const eigenaar = beheerHulp.onderdelen
      .filter((onderdeel) => "alleenEigenaar" in onderdeel)
      .map((onderdeel) => onderdeel.id);
    expect(eigenaar).toEqual(["beheerders", "verwijderen"]);
    expect(new Set(beheerHulp.onderdelen.map((o) => o.id)).size).toBe(
      beheerHulp.onderdelen.length,
    );
  });

  it("noemt de statussen, kanalen en spamkeuzes zoals in het beheer", () => {
    for (const naam of [
      "Nieuw",
      "In behandeling",
      "Offerte verstuurd",
      "Gewonnen",
      "Verloren",
      "‘Telefoon’, ‘E-mail’, ‘WhatsApp’ of ‘Op locatie of in de werkplaats’",
      "Alleen verdacht als spam",
      "Alles, ook verdacht als spam",
      "15 tot 25 per maand",
    ]) {
      expect(tekst).toContain(naam);
    }
  });

  /** Alle bronbestanden van het beheer, om knopteksten in terug te vinden. */
  function bronnen(): string {
    const mappen = ["src/app/beheer", "src/components/beheer"];
    const bestanden: string[] = [];
    const loop = (map: string) => {
      for (const naam of readdirSync(map)) {
        const pad = path.join(map, naam);
        if (statSync(pad).isDirectory()) loop(pad);
        else if (
          /\.tsx?$/.test(naam) &&
          !pad.includes(`${path.sep}hulp${path.sep}`)
        )
          bestanden.push(readFileSync(pad, "utf8"));
      }
    };
    for (const map of mappen) loop(path.join(__dirname, "..", map));
    return bestanden.join("\n");
  }

  it("de genoemde knoppen en velden bestaan echt", () => {
    const code = bronnen();
    for (const label of [
      "Wachtwoord vergeten",
      "Uitloggen op alle apparaten",
      "Filters",
      "Filteren",
      "Status opslaan",
      "Notitie toevoegen",
      "Hoe had je contact?",
      "Klant gecontacteerd",
      "Mailen",
      "Bellen",
      "Geen spam: vrijgeven",
      "Markeren als spam",
      "Mail niet aangekomen",
      "Mail als afgehandeld markeren",
      "Toon periode",
      "Download als CSV",
      "Uitnodiging versturen",
      "Aanvraag verwijderen…",
      "Definitief verwijderen",
    ]) {
      expect(tekst, `${label} in de handleiding`).toContain(label);
      expect(code, `${label} in het beheer`).toContain(label);
    }
  });

  it("nieuwe telefoon: de eigenaar heeft toegang tot het Supabase-dashboard nodig", () => {
    const telefoon = JSON.stringify(
      beheerHulp.onderdelen.find(
        (onderdeel) => onderdeel.id === "nieuwe-telefoon",
      ),
    );
    expect(telefoon).toContain("dashboard van Supabase");
    expect(telefoon).toContain("eigen account bij Supabase");
    expect(telefoon).toContain("livegang");
  });

  it("schrijft je/jij, niet u", () => {
    expect(tekst).not.toMatch(/\b(u|uw)\b/i);
  });
});
