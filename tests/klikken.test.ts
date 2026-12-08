/**
 * De klikteller voor WhatsApp en telefoon (src/lib/klikken.ts,
 * src/lib/klikken-server.ts en de routes /contact/whatsapp en
 * /contact/telefoon): vaste bestemming (geen open redirect), plekken uit
 * een vaste lijst, geen telling bij bots, prefetches of te veel klikken, en
 * niets tellen zonder Supabase.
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
import { GET as whatsapp } from "@/app/(site)/contact/whatsapp/route";
import { MerkLink } from "@/components/ui/merk-link";
import { site } from "@/content/site";
import {
  isBot,
  isTellerLink,
  isVoorladen,
  klikPlekken,
  telefoonKlik,
  whatsappLink,
} from "@/lib/klikken";
import {
  beoordeelKlik,
  klikLimiet,
  leesKlikPlek,
  telKlik,
} from "@/lib/klikken-server";
import { maakRateLimiter } from "@/lib/offerte/spam";

const { telKlik: echteTelKlik } = await vi.importActual<
  typeof import("@/lib/klikken-server")
>("@/lib/klikken-server");

const browser =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
let volgnummer = 0;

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
      "WhatsApp/2.23.20",
      "facebookexternalhit/1.1",
      "curl/8.0",
      "Mozilla/5.0 HeadlessChrome/140.0",
    ]) {
      expect(isBot(agent), String(agent)).toBe(true);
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

  it("begrenst per IP-adres (alleen uit IP_HEADER), zonder het te bewaren", () => {
    const limiet = maakRateLimiter(klikLimiet);
    const instellingen = { IP_HEADER: "x-real-ip" };
    const van = (ip: string) =>
      new Headers({ "user-agent": browser, "x-real-ip": ip });
    for (let i = 0; i < klikLimiet.max; i += 1) {
      expect(
        beoordeelKlik(van("198.51.100.7"), instellingen, 1000, limiet),
      ).toBe("tellen");
    }
    expect(beoordeelKlik(van("198.51.100.7"), instellingen, 1000, limiet)).toBe(
      "te-vaak",
    );
    expect(beoordeelKlik(van("198.51.100.8"), instellingen, 1000, limiet)).toBe(
      "tellen",
    );
    // Een eigen X-Forwarded-For van de bezoeker telt niet als IP.
    const zonderHeader = { IP_HEADER: undefined };
    expect(
      beoordeelKlik(
        new Headers({
          "user-agent": browser,
          "x-forwarded-for": "203.0.113.1",
        }),
        zonderHeader,
        1000,
        limiet,
      ),
    ).toBe("tellen");
    expect(
      beoordeelKlik(new Headers({ "user-agent": "Googlebot" }), instellingen),
    ).toBe("bot");
    expect(
      beoordeelKlik(
        new Headers({ "user-agent": browser, rsc: "1" }),
        instellingen,
      ),
    ).toBe("voorladen");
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
        headers: koppen(extra),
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
