/**
 * De controles van de rooktest (src/lib/rooktest.ts) met een nep-fetch: een
 * gezonde productiesite, een preview, en wat er misgaat als er iets
 * ontbreekt. Ook: alleen GET en HEAD, de WhatsApp-route met HEAD (telt nooit
 * als klik), en nooit doorverwijzingen volgen.
 */
import { describe, expect, it } from "vitest";

import { doorverwijzingen } from "@/content/redirects";
import { site } from "@/content/site";
import { PRODUCTIE_URL } from "@/env";
import {
  dienstPaden,
  isProductieAdres,
  onbekendPad,
  rapport,
  rooktest,
  type Controle,
} from "@/lib/rooktest";

const productieHeaders = {
  "content-security-policy":
    "default-src 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};

interface Pagina {
  status: number;
  tekst?: string;
  headers?: Record<string, string>;
}

type Site = Record<string, Pagina>;

/** Een gezonde site; `productie` bepaalt robots, sitemap en noindex. */
function gezondeSite(productie: boolean, origin: string): Site {
  const noindex = productie
    ? ""
    : '<meta name="robots" content="noindex, nofollow"/>';
  const html = (inhoud = "") => ({
    status: 200,
    tekst: `<html><head>${noindex}</head><body>${inhoud}</body></html>`,
    headers: { ...productieHeaders, "content-encoding": "zstd" },
  });
  const sitemapOrigin = productie ? PRODUCTIE_URL : origin;
  const pagina: Site = {
    "/": html(),
    [onbekendPad]: { status: 404, tekst: "niet gevonden" },
    "/robots.txt": {
      status: 200,
      tekst: productie
        ? `User-Agent: *\nAllow: /\nDisallow: /api/\nDisallow: /beheer\n\nSitemap: ${PRODUCTIE_URL}/sitemap.xml\n`
        : "User-Agent: *\nDisallow: /\n",
    },
    "/sitemap.xml": {
      status: 200,
      tekst: `<urlset><url><loc>${sitemapOrigin}/</loc></url><url><loc>${sitemapOrigin}/diensten</loc></url></urlset>`,
    },
    "/api/health": {
      status: 200,
      tekst: '{"status":"ok"}',
      headers: {
        "x-robots-tag": "noindex, nofollow",
        "cache-control": "no-store",
      },
    },
    "/api/health/aanvragen": { status: 200, tekst: '{"status":"ok"}' },
    "/beheer": {
      status: 307,
      headers: {
        location: `${origin}/beheer/inloggen`,
        "x-robots-tag": "noindex, nofollow",
        "cache-control": "private, no-store",
      },
    },
    "/privacy": html(`<p>KvK-nummer: ${site.kvk}</p>`),
    "HEAD /contact/whatsapp?plek=onbekend": {
      status: 302,
      headers: { location: site.whatsapp },
    },
  };
  for (const pad of dienstPaden()) pagina[pad] = html();
  for (const { van, naar } of doorverwijzingen) {
    pagina[van] = { status: 308, headers: { location: naar } };
    pagina[naar] = html();
  }
  if (productie) {
    // De reverse proxy: http en zonder www naar https://www.
    pagina["http://www.sign-up.nl/diensten"] = {
      status: 308,
      headers: { location: "https://www.sign-up.nl/diensten" },
    };
    pagina["https://sign-up.nl/diensten"] = {
      status: 301,
      headers: { location: "https://www.sign-up.nl/diensten" },
    };
    pagina["http://sign-up.nl/diensten"] = {
      status: 308,
      headers: { location: "https://sign-up.nl/diensten" },
    };
  }
  return pagina;
}

function nepFetch(siteInhoud: Site) {
  const verzoeken: { methode: string; pad: string; redirect?: string }[] = [];
  const fetchNep = (async (invoer: URL | RequestInfo, init?: RequestInit) => {
    const adres = new URL(String(invoer));
    const methode = init?.method ?? "GET";
    // Op de site zelf het pad; een ander adres (http, zonder www) volledig.
    const pad =
      adres.origin === PRODUCTIE_URL || !adres.href.includes("sign-up.nl")
        ? `${adres.pathname}${adres.search}`
        : adres.href;
    verzoeken.push({ methode, pad, redirect: init?.redirect });
    const pagina =
      siteInhoud[methode === "GET" ? pad : `${methode} ${pad}`] ??
      ({ status: 404, tekst: "" } satisfies Pagina);
    return new Response(methode === "HEAD" ? null : (pagina.tekst ?? ""), {
      status: pagina.status,
      headers: pagina.headers,
    });
  }) as typeof fetch;
  return { fetchNep, verzoeken };
}

function vind(controles: readonly Controle[], naam: string): Controle {
  const controle = controles.find((item) => item.naam === naam);
  if (controle === undefined) throw new Error(`Geen controle ${naam}`);
  return controle;
}

const fouten = (controles: readonly Controle[]) =>
  controles.filter((controle) => controle.uitslag !== "ok");

describe("rooktest: een gezonde site", () => {
  it("productie: alles in orde, alleen GET en HEAD, nooit doorverwijzingen volgen", async () => {
    const { fetchNep, verzoeken } = nepFetch(gezondeSite(true, PRODUCTIE_URL));
    const controles = await rooktest({
      basis: PRODUCTIE_URL,
      productie: true,
      fetch: fetchNep,
    });
    expect(fouten(controles)).toEqual([]);
    expect(rapport(PRODUCTIE_URL, true, controles).geslaagd).toBe(true);
    expect(new Set(verzoeken.map((verzoek) => verzoek.methode))).toEqual(
      new Set(["GET", "HEAD"]),
    );
    expect(verzoeken.every((verzoek) => verzoek.redirect === "manual")).toBe(
      true,
    );
    // Geen formulier versturen (alleen GET/HEAD, zie boven), niet inloggen.
    expect(
      verzoeken.some((verzoek) => verzoek.pad.startsWith("/beheer/inloggen")),
    ).toBe(false);
    // WhatsApp alleen met HEAD: telt nooit als klik.
    expect(
      verzoeken.filter((verzoek) =>
        verzoek.pad.startsWith("/contact/whatsapp"),
      ),
    ).toEqual([
      {
        methode: "HEAD",
        pad: "/contact/whatsapp?plek=onbekend",
        redirect: "manual",
      },
    ]);
  });

  it("preview: verwacht noindex en een robots.txt die alles weert", async () => {
    const basis = "http://127.0.0.1:3100";
    const { fetchNep } = nepFetch(gezondeSite(false, basis));
    const controles = await rooktest({
      basis,
      productie: false,
      fetch: fetchNep,
    });
    expect(fouten(controles)).toEqual([]);
    expect(vind(controles, "robots.txt").toelichting).toContain("geweerd");
  });

  it("controleert enkele dienstpagina's en alle oude URL's", async () => {
    const { fetchNep, verzoeken } = nepFetch(gezondeSite(true, PRODUCTIE_URL));
    await rooktest({ basis: PRODUCTIE_URL, productie: true, fetch: fetchNep });
    const paden = verzoeken.map((verzoek) => verzoek.pad);
    expect(dienstPaden().length).toBeGreaterThanOrEqual(3);
    for (const pad of dienstPaden()) expect(paden).toContain(pad);
    for (const { van } of doorverwijzingen) expect(paden).toContain(van);
  });
});

describe("rooktest: wat er mis kan gaan", () => {
  async function controleerMet(
    aanpassing: (site: Site) => void,
    productie = true,
  ) {
    const inhoud = gezondeSite(productie, PRODUCTIE_URL);
    aanpassing(inhoud);
    const { fetchNep } = nepFetch(inhoud);
    return rooktest({ basis: PRODUCTIE_URL, productie, fetch: fetchNep });
  }

  it("de homepage is onbereikbaar", async () => {
    const controles = await rooktest({
      basis: PRODUCTIE_URL,
      productie: true,
      fetch: (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch,
    });
    expect(vind(controles, "Homepage")).toMatchObject({
      uitslag: "fout",
      toelichting: expect.stringContaining("ECONNREFUSED"),
    });
    expect(rapport(PRODUCTIE_URL, true, controles).geslaagd).toBe(false);
  });

  it("een ontbrekende beveiligingsheader", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/"] = { ...inhoud["/"]!, headers: { "x-frame-options": "DENY" } };
    });
    const controle = vind(controles, "Beveiligingsheaders");
    expect(controle.uitslag).toBe("fout");
    expect(controle.toelichting).toContain("Content-Security-Policy");
    expect(controle.toelichting).toContain("Strict-Transport-Security");
  });

  it("noindex op de productiesite (gebouwd met de verkeerde APP_URL)", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/"] = {
        ...inhoud["/"]!,
        headers: { ...productieHeaders, "x-robots-tag": "noindex" },
      };
      inhoud["/robots.txt"] = {
        status: 200,
        tekst: "User-Agent: *\nDisallow: /\n",
      };
      inhoud["/sitemap.xml"] = {
        status: 200,
        tekst: "<urlset><url><loc>http://localhost:3000/</loc></url></urlset>",
      };
    });
    expect(vind(controles, "Homepage indexeerbaar").uitslag).toBe("fout");
    expect(vind(controles, "robots.txt").toelichting).toContain("Disallow: /");
    expect(vind(controles, "sitemap.xml").uitslag).toBe("fout");
  });

  it("productie: http en zonder www moeten permanent naar https://www", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["https://sign-up.nl/diensten"] = { status: 200 };
      inhoud["http://www.sign-up.nl/diensten"] = {
        status: 302,
        headers: { location: "https://www.sign-up.nl/diensten" },
      };
      inhoud["http://sign-up.nl/diensten"] = {
        status: 301,
        headers: { location: "https://www.sign-up.nl/" },
      };
    });
    const toelichting =
      vind(controles, "http en zonder www naar https://www").toelichting ?? "";
    expect(toelichting).toContain("https://sign-up.nl/diensten: status 200");
    expect(toelichting).toContain("http://www.sign-up.nl/diensten: status 302");
    expect(toelichting).toContain(
      "http://sign-up.nl/diensten: naar https://www.sign-up.nl/",
    );
  });

  it("productie via een ander adres: domein en https alleen een waarschuwing", async () => {
    const basis = "http://127.0.0.1:3000";
    const inhoud = gezondeSite(true, basis);
    const { fetchNep, verzoeken } = nepFetch(inhoud);
    const controles = await rooktest({
      basis,
      productie: true,
      fetch: fetchNep,
    });
    expect(vind(controles, "http en zonder www naar https://www").uitslag).toBe(
      "waarschuwing",
    );
    expect(
      verzoeken.some((verzoek) => verzoek.pad.includes("sign-up.nl")),
    ).toBe(false);
  });

  it("zonder compressie alleen een waarschuwing", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/"] = { ...inhoud["/"]!, headers: productieHeaders };
    });
    expect(vind(controles, "Compressie").uitslag).toBe("waarschuwing");
    expect(rapport(PRODUCTIE_URL, true, controles).geslaagd).toBe(true);
  });

  it("een bestaande pagina geeft 404, een onbekende 200", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/diensten"] = { status: 404 };
      inhoud[onbekendPad] = { status: 200 };
    });
    expect(vind(controles, "Dienstpagina /diensten").toelichting).toContain(
      "status 404",
    );
    expect(vind(controles, "Onbekende pagina geeft 404").uitslag).toBe("fout");
  });

  it("/api/health/aanvragen geeft 503: fout met uitleg waar de reden staat", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/api/health/aanvragen"] = {
        status: 503,
        tekst: '{"status":"aandacht"}',
      };
    });
    const controle = vind(controles, "/api/health/aanvragen");
    expect(controle.uitslag).toBe("fout");
    expect(controle.toelichting).toContain("503");
    expect(controle.toelichting).toContain("Gezondheid");
  });

  it("/beheer zonder Supabase-instellingen, of zonder doorverwijzing", async () => {
    const nietIngesteld = await controleerMet((inhoud) => {
      inhoud["/beheer"] = {
        status: 200,
        tekst: "<h1>Beheer is niet ingesteld</h1>",
      };
    });
    expect(
      vind(nietIngesteld, "/beheer stuurt naar inloggen").toelichting,
    ).toContain("SUPABASE_URL");
    const zonderNoStore = await controleerMet((inhoud) => {
      inhoud["/beheer"] = {
        status: 307,
        headers: { location: "/beheer/inloggen", "x-robots-tag": "noindex" },
      };
    });
    expect(
      vind(zonderNoStore, "/beheer stuurt naar inloggen").toelichting,
    ).toContain("no-store");
  });

  it("/privacy zonder KvK-nummer", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["/privacy"] = { status: 200, tekst: "<p>Privacy</p>" };
    });
    expect(vind(controles, "/privacy").toelichting).toContain(site.kvk);
  });

  it("een oude URL zonder doorverwijzing, naar de verkeerde pagina of tijdelijk", async () => {
    const [eerste, tweede, derde] = doorverwijzingen;
    const controles = await controleerMet((inhoud) => {
      inhoud[eerste!.van] = { status: 404 };
      inhoud[tweede!.van] = { status: 308, headers: { location: "/elders" } };
      inhoud[derde!.van] = {
        status: 307,
        headers: { location: derde!.naar },
      };
    });
    const toelichting = vind(controles, "Oude URL's").toelichting ?? "";
    expect(toelichting).toContain(`${eerste!.van}: status 404`);
    expect(toelichting).toContain(`${tweede!.van}: naar /elders`);
    expect(toelichting).toContain(`${derde!.van}: status 307`);
  });

  it("een doorverwijzing naar een pagina die niet bestaat", async () => {
    const { naar } = doorverwijzingen[0]!;
    const controles = await controleerMet((inhoud) => {
      inhoud[naar] = { status: 404 };
    });
    expect(vind(controles, "Oude URL's").toelichting).toContain(
      `doel ${naar}: status 404`,
    );
  });

  it("WhatsApp stuurt niet naar wa.me", async () => {
    const controles = await controleerMet((inhoud) => {
      inhoud["HEAD /contact/whatsapp?plek=onbekend"] = {
        status: 302,
        headers: { location: "https://kwaadaardig.example" },
      };
    });
    expect(vind(controles, "WhatsApp naar wa.me").uitslag).toBe("fout");
  });
});

describe("rooktest: adres en rapport", () => {
  it("herkent het productieadres", () => {
    expect(isProductieAdres("https://www.sign-up.nl")).toBe(true);
    expect(isProductieAdres("https://www.sign-up.nl/")).toBe(true);
    expect(isProductieAdres("http://127.0.0.1:3000")).toBe(false);
    expect(isProductieAdres("https://sign-up.nl")).toBe(false);
  });

  it("telt goed, fout en waarschuwingen", () => {
    const { tekst, geslaagd } = rapport(PRODUCTIE_URL, true, [
      { naam: "A", uitslag: "ok" },
      { naam: "B", uitslag: "waarschuwing", toelichting: "let op" },
      { naam: "C", uitslag: "fout", toelichting: "stuk" },
    ]);
    expect(geslaagd).toBe(false);
    expect(tekst).toContain("(productie)");
    expect(tekst).toContain("FOUT   C: stuk");
    expect(tekst).toContain("1 goed, 1 fout, 1 om op te letten");
  });
});
