/**
 * De klikteller voor WhatsApp en telefoon (src/lib/klikken.ts,
 * src/lib/klikken-server.ts en de routes /contact/whatsapp en
 * /contact/telefoon): vaste bestemming (geen open redirect), plekken uit
 * een vaste lijst, alleen echte navigaties op de eigen site (Fetch Metadata,
 * anders de Referer), geen telling bij bots, prefetches, een ontbrekende
 * IP-header of te veel klikken, en niets tellen zonder Supabase.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const staat = vi.hoisted(() => ({
  na: [] as (() => unknown)[],
}));

vi.mock("next/server", async (origineel) => ({
  ...(await origineel<typeof import("next/server")>()),
  connection: async () => undefined,
  after: (werk: () => unknown) => {
    staat.na.push(werk);
  },
}));
vi.mock("@/env", async (origineel) => {
  const echt = await origineel<typeof import("@/env")>();
  return {
    ...echt,
    env: new Proxy(echt.env, {
      get: (doel, naam) =>
        naam === "IP_HEADER" ? "x-real-ip" : Reflect.get(doel, naam),
    }),
  };
});
vi.mock("@/lib/klikken-server", async (origineel) => {
  const echt = await origineel<typeof import("@/lib/klikken-server")>();
  return { ...echt, telKlik: vi.fn(async () => true) };
});

import { POST as telefoon } from "@/app/(site)/contact/telefoon/route";
import {
  GET as whatsapp,
  HEAD as whatsappHead,
} from "@/app/(site)/contact/whatsapp/route";
import { MerkLink } from "@/components/ui/merk-link";
import { site } from "@/content/site";
import {
  isBot,
  isEigenMelding,
  isKlikNavigatie,
  isTellerLink,
  isVoorladen,
  klikPlekken,
  telefoonKlik,
  whatsappLink,
} from "@/lib/klikken";
import {
  beoordeelKlik,
  eigenOrigins,
  klikLimiet,
  leesKlikPlek,
  maakIpWaarschuwing,
  telKlik,
} from "@/lib/klikken-server";
import { maakRateLimiter } from "@/lib/offerte/spam";

const { telKlik: echteTelKlik } = await vi.importActual<
  typeof import("@/lib/klikken-server")
>("@/lib/klikken-server");

const browser =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
let volgnummer = 0;

/** Fetch Metadata van een gewone klik op een link op de eigen site. */
const navigatie = {
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  "sec-fetch-site": "same-origin",
  "sec-fetch-user": "?1",
};

/** Koppen van een gewone browser, elk verzoek een eigen IP-adres. */
function koppen(extra: Record<string, string> = {}): Headers {
  volgnummer += 1;
  return new Headers({
    "user-agent": browser,
    "x-real-ip": `192.0.2.${volgnummer % 250}`,
    ...extra,
  });
}

async function draaiNa() {
  for (const werk of staat.na.splice(0)) await werk();
}

beforeEach(() => {
  vi.mocked(telKlik).mockClear();
  staat.na.length = 0;
});

describe("vaste lijsten", () => {
  it("heeft dezelfde plekken als de migratie", () => {
    const sql = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../supabase/migrations/20261209090000_klik_tellingen.sql",
      ),
      "utf8",
    );
    const lijst = /plek in \(([^)]*)\)/.exec(sql)?.[1] ?? "";
    expect([...lijst.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])).toEqual([
      ...klikPlekken,
    ]);
  });

  it("leest een plek met zod; onbekend wordt 'onbekend'", () => {
    expect(leesKlikPlek("kop")).toBe("kop");
    expect(leesKlikPlek("https://kwaad.example")).toBe("onbekend");
    expect(leesKlikPlek(null)).toBe("onbekend");
    expect(leesKlikPlek(["kop"])).toBe("onbekend");
  });

  it("maakt links naar de teller en herkent ze", () => {
    expect(whatsappLink("footer")).toBe("/contact/whatsapp?plek=footer");
    expect(isTellerLink(whatsappLink("kop"))).toBe(true);
    expect(isTellerLink("/contact/whatsapp")).toBe(true);
    expect(isTellerLink("/contact")).toBe(false);
    expect(isTellerLink("/contact/whatsappx")).toBe(false);
    expect(telefoonKlik("menu")).toEqual({ "data-klik-plek": "menu" });
  });

  it("rendert een tellerlink als gewone <a> met nofollow, niet als next/link", () => {
    const html = renderToStaticMarkup(
      createElement(MerkLink, { href: whatsappLink("kop") }, "WhatsApp"),
    );
    expect(html).toBe(
      '<a href="/contact/whatsapp?plek=kop" rel="nofollow">WhatsApp</a>',
    );
  });
});

describe("echte klik of niet", () => {
  it("herkent bots en lege user agents", () => {
    expect(isBot(browser)).toBe(false);
    for (const agent of [
      null,
      "",
      "Googlebot/2.1",
      "Mozilla/5.0 (compatible; bingbot/2.0)",
      "Mozilla/5.0 (compatible; Applebot/0.1)",
      "Mozilla/5.0 (Linux; Android 7.0;) (compatible; PetalBot;)",
      "TelegramBot (like TwitterBot)",
      "Slackbot-LinkExpanding 1.0",
      "WhatsApp/2.23.20",
      "facebookexternalhit/1.1",
      "meta-externalagent/1.1",
      "curl/8.0",
      "python-requests/2.32",
      "Go-http-client/2.0",
      "Mozilla/5.0 HeadlessChrome/140.0",
      "Some crawler bot",
    ]) {
      expect(isBot(agent), String(agent)).toBe(true);
    }
  });

  it("telt een telefoon met 'bot' in de naam (Cubot) gewoon mee", () => {
    for (const agent of [
      "Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 13; Cubot KingKong 9 Build/TP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    ]) {
      expect(isBot(agent), agent).toBe(false);
    }
  });

  it("herkent prefetches en verzoeken van de router", () => {
    expect(isVoorladen(new Headers())).toBe(false);
    expect(isVoorladen(new Headers({ "next-router-prefetch": "1" }))).toBe(
      true,
    );
    expect(isVoorladen(new Headers({ rsc: "1" }))).toBe(true);
    expect(isVoorladen(new Headers({ "sec-purpose": "prefetch" }))).toBe(true);
  });

  const eigen = ["https://www.signup-reclame.nl"];
  const navigeer = (koppen: Record<string, string>, methode = "GET") =>
    isKlikNavigatie({ methode, koppen: new Headers(koppen) }, eigen);

  it("telt alleen een echte navigatie op de eigen site (Fetch Metadata)", () => {
    expect(navigeer(navigatie)).toBe(true);
    // Zonder Sec-Fetch-User (bijv. een navigatie met het toetsenbord in een
    // oudere browser) telt het ook.
    expect(navigeer({ ...navigatie, "sec-fetch-user": "" })).toBe(true);
    for (const [naam, koppen] of [
      [
        "<img>",
        {
          ...navigatie,
          "sec-fetch-mode": "no-cors",
          "sec-fetch-dest": "image",
        },
      ],
      [
        "fetch no-cors",
        {
          ...navigatie,
          "sec-fetch-mode": "no-cors",
          "sec-fetch-dest": "empty",
        },
      ],
      [
        "fetch cors",
        { ...navigatie, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
      ],
      ["iframe", { ...navigatie, "sec-fetch-dest": "iframe" }],
      [
        "link op een andere site",
        { ...navigatie, "sec-fetch-site": "cross-site" },
      ],
      ["subdomein", { ...navigatie, "sec-fetch-site": "same-site" }],
      [
        "getypt adres of bladwijzer",
        { ...navigatie, "sec-fetch-site": "none" },
      ],
      ["alleen Sec-Fetch-Site", { "sec-fetch-site": "same-origin" }],
    ] as const) {
      expect(navigeer(koppen), naam).toBe(false);
    }
  });

  it("telt HEAD en andere methodes nooit", () => {
    expect(navigeer(navigatie, "HEAD")).toBe(false);
    expect(navigeer(navigatie, "POST")).toBe(false);
  });

  it("zonder Fetch Metadata: alleen met een Referer van de eigen site", () => {
    expect(navigeer({ referer: "https://www.signup-reclame.nl/contact" })).toBe(
      true,
    );
    expect(navigeer({})).toBe(false);
    expect(navigeer({ referer: "https://kwaad.example/" })).toBe(false);
    expect(navigeer({ referer: "https://signup-reclame.nl/" })).toBe(false);
    expect(navigeer({ referer: "geen adres" })).toBe(false);
  });

  it("een telefoonmelding komt van de eigen site (Sec-Fetch-Site, Origin of Referer)", () => {
    const melding = (koppen: Record<string, string>, methode = "POST") =>
      isEigenMelding({ methode, koppen: new Headers(koppen) }, eigen);
    expect(melding({ "sec-fetch-site": "same-origin" })).toBe(true);
    expect(melding({ "sec-fetch-site": "cross-site" })).toBe(false);
    expect(
      melding({
        "sec-fetch-site": "cross-site",
        origin: "https://www.signup-reclame.nl",
      }),
    ).toBe(false);
    expect(melding({ origin: "https://www.signup-reclame.nl" })).toBe(true);
    expect(melding({ referer: "https://www.signup-reclame.nl/contact" })).toBe(
      true,
    );
    expect(melding({ origin: "null" })).toBe(false);
    expect(melding({})).toBe(false);
    expect(melding({ "sec-fetch-site": "same-origin" }, "GET")).toBe(false);
  });

  it("kent de eigen origins: die van het verzoek en APP_URL", () => {
    expect(
      eigenOrigins(
        "http://127.0.0.1:3000/contact/whatsapp",
        "https://www.signup-reclame.nl",
      ),
    ).toEqual(["http://127.0.0.1:3000", "https://www.signup-reclame.nl"]);
  });

  const instellingen = {
    IP_HEADER: "x-real-ip",
    APP_URL: "https://www.signup-reclame.nl",
  };
  const klik = (koppen: Record<string, string>, methode = "GET") => ({
    method: methode,
    url: "https://www.signup-reclame.nl/contact/whatsapp?plek=kop",
    headers: new Headers({ "user-agent": browser, ...navigatie, ...koppen }),
  });

  it("begrenst per IP-adres (alleen uit IP_HEADER), zonder het te bewaren", () => {
    const limiet = maakRateLimiter(klikLimiet);
    const opties = { instellingen, nu: 1000, limiet };
    for (let i = 0; i < klikLimiet.max; i += 1) {
      expect(
        beoordeelKlik(
          klik({ "x-real-ip": "198.51.100.7" }),
          "whatsapp",
          opties,
        ),
      ).toBe("tellen");
    }
    expect(
      beoordeelKlik(klik({ "x-real-ip": "198.51.100.7" }), "whatsapp", opties),
    ).toBe("te-vaak");
    expect(
      beoordeelKlik(klik({ "x-real-ip": "198.51.100.8" }), "whatsapp", opties),
    ).toBe("tellen");
    // Zonder IP_HEADER (ontwikkeling): een eigen X-Forwarded-For van de
    // bezoeker telt niet als IP; alle bezoekers delen één limiet.
    expect(
      beoordeelKlik(klik({ "x-forwarded-for": "203.0.113.1" }), "whatsapp", {
        ...opties,
        instellingen: { APP_URL: instellingen.APP_URL },
      }),
    ).toBe("tellen");
    expect(
      beoordeelKlik(
        klik({ "user-agent": "Googlebot/2.1" }),
        "whatsapp",
        opties,
      ),
    ).toBe("bot");
    expect(beoordeelKlik(klik({ rsc: "1" }), "whatsapp", opties)).toBe(
      "voorladen",
    );
    expect(
      beoordeelKlik(
        klik({ "x-real-ip": "198.51.100.9" }, "HEAD"),
        "whatsapp",
        opties,
      ),
    ).toBe("geen-klik");
  });

  it("telt niet als IP_HEADER is ingesteld maar ontbreekt, en waarschuwt één keer", () => {
    const limiet = maakRateLimiter(klikLimiet);
    const regels: string[] = [];
    const waarschuw = maakIpWaarschuwing(60_000, (tekst) => regels.push(tekst));
    const opties = (nu: number) => ({ instellingen, nu, limiet, waarschuw });
    expect(beoordeelKlik(klik({}), "whatsapp", opties(1000))).toBe("geen-ip");
    expect(
      beoordeelKlik(klik({ "x-real-ip": "geen-ip" }), "whatsapp", opties(2000)),
    ).toBe("geen-ip");
    expect(regels).toHaveLength(1);
    expect(regels[0]).toContain("x-real-ip");
    expect(regels[0]).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    // Na het interval nog één keer.
    expect(beoordeelKlik(klik({}), "whatsapp", opties(70_000))).toBe("geen-ip");
    expect(regels).toHaveLength(2);
    // Geen gedeelde sleutel: een klik mét IP telt gewoon.
    expect(
      beoordeelKlik(
        klik({ "x-real-ip": "198.51.100.10" }),
        "whatsapp",
        opties(70_000),
      ),
    ).toBe("tellen");
  });
});

describe("telKlik", () => {
  it("telt niets zonder Supabase", async () => {
    expect(await echteTelKlik("whatsapp", "kop", {})).toBe(false);
  });

  it("roept alleen tel_klik aan, met soort en plek", async () => {
    const rpc = vi.fn(async () => ({ data: 1, error: null }));
    const koppeling = {
      rpc,
      upload: vi.fn(),
      verwijder: vi.fn(),
      bucket: vi.fn(),
    };
    expect(await echteTelKlik("telefoon", "footer", {}, koppeling)).toBe(true);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("tel_klik", {
      soort: "telefoon",
      plek: "footer",
    });
  });

  it("gooit niet bij een fout van Supabase", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    const koppeling = {
      rpc: vi.fn(async () => ({ data: null, error: { message: "weg" } })),
      upload: vi.fn(),
      verwijder: vi.fn(),
      bucket: vi.fn(),
    };
    expect(await echteTelKlik("whatsapp", "kop", {}, koppeling)).toBe(false);
    fout.mockRestore();
  });
});

describe("/contact/whatsapp", () => {
  function verzoek(query: string, extra: Record<string, string> = {}) {
    return whatsapp(
      new Request(`http://localhost/contact/whatsapp${query}`, {
        headers: koppen({ ...navigatie, ...extra }),
      }),
    );
  }

  it("telt de klik en stuurt door naar de vaste wa.me-link", async () => {
    const antwoord = await verzoek("?plek=kop");
    expect(antwoord.status).toBe(302);
    expect(antwoord.headers.get("location")).toBe(site.whatsapp);
    expect(antwoord.headers.get("cache-control")).toBe("no-store");
    expect(antwoord.headers.get("x-robots-tag")).toContain("noindex");
    await draaiNa();
    expect(telKlik).toHaveBeenCalledExactlyOnceWith("whatsapp", "kop");
  });

  it("stuurt nooit door naar een adres uit de URL (geen open redirect)", async () => {
    for (const query of [
      "?plek=https://kwaad.example",
      "?plek=kop&naar=https://kwaad.example",
      "?url=//kwaad.example",
      "",
    ]) {
      const antwoord = await verzoek(query);
      expect(antwoord.headers.get("location")).toBe(site.whatsapp);
    }
    await draaiNa();
    expect(vi.mocked(telKlik).mock.calls.map((c) => c[1])).toEqual([
      "onbekend",
      "kop",
      "onbekend",
      "onbekend",
    ]);
  });

  it("stuurt een bot of prefetch door, zonder te tellen", async () => {
    await verzoek("?plek=kop", { "user-agent": "Googlebot/2.1" });
    await verzoek("?plek=kop", { "next-router-prefetch": "1" });
    await draaiNa();
    expect(telKlik).not.toHaveBeenCalled();
  });

  it("stuurt een <img>, fetch, link van een andere site en HEAD door, zonder te tellen", async () => {
    const varianten: Record<string, string>[] = [
      { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" },
      { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "empty" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "none" },
    ];
    for (const extra of varianten) {
      const antwoord = await verzoek("?plek=kop", extra);
      expect(antwoord.status).toBe(302);
      expect(antwoord.headers.get("location")).toBe(site.whatsapp);
    }
    const kop = await whatsappHead();
    expect(kop.status).toBe(302);
    expect(kop.headers.get("location")).toBe(site.whatsapp);
    await draaiNa();
    expect(telKlik).not.toHaveBeenCalled();
  });
});

describe("/contact/telefoon", () => {
  function verzoek(body: string, extra: Record<string, string> = {}) {
    return telefoon(
      new Request("http://localhost/contact/telefoon", {
        method: "POST",
        headers: koppen({
          "content-type": "application/x-www-form-urlencoded",
          "sec-fetch-site": "same-origin",
          ...extra,
        }),
        body,
      }),
    );
  }

  it("telt een klik van de eigen site en antwoordt 204", async () => {
    const antwoord = await verzoek("plek=footer");
    expect(antwoord.status).toBe(204);
    await draaiNa();
    expect(telKlik).toHaveBeenCalledExactlyOnceWith("telefoon", "footer");
  });

  it("telt een onbekende plek als 'onbekend'", async () => {
    await verzoek("plek=%3Cscript%3E");
    await draaiNa();
    expect(telKlik).toHaveBeenCalledExactlyOnceWith("telefoon", "onbekend");
  });

  it("telt niet van een andere site, van een bot of bij te veel inhoud", async () => {
    expect(
      (await verzoek("plek=kop", { "sec-fetch-site": "cross-site" })).status,
    ).toBe(204);
    expect((await verzoek("plek=kop", { "user-agent": "curl/8" })).status).toBe(
      204,
    );
    expect((await verzoek(`plek=kop&x=${"a".repeat(500)}`)).status).toBe(204);
    await draaiNa();
    expect(telKlik).not.toHaveBeenCalled();
  });
});
