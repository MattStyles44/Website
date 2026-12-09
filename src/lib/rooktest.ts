/**
 * De rooktest na een uitrol (`npm run rooktest -- https://www.sign-up.nl`):
 * controleert tegen een draaiende site of de belangrijkste dingen werken.
 *
 * Zonder bijwerkingen: alleen GET en HEAD, geen formulier, niet inloggen.
 * De WhatsApp-route wordt met HEAD opgevraagd; die telt nooit als klik
 * (src/app/(site)/contact/whatsapp/route.ts). /beheer zonder sessie stuurt
 * alleen door naar inloggen.
 *
 * Los van het script (scripts/rooktest.mts), met de fetch als parameter,
 * zodat de controles te testen zijn met een nep-fetch.
 */
import { categorieen } from "@/content/diensten";
import { categoriePad, dienstPad } from "@/content/paginas";
import { doorverwijzingen } from "@/content/redirects";
import { site } from "@/content/site";
import { PRODUCTIE_URL } from "@/env";

export type Uitslag = "ok" | "fout" | "waarschuwing";

export interface Controle {
  naam: string;
  uitslag: Uitslag;
  toelichting?: string;
}

export interface RooktestOpties {
  /** Het adres van de site, bijv. https://www.sign-up.nl. */
  basis: string;
  /**
   * Verwacht de productiesite: indexeren toegestaan, sitemap met
   * www.sign-up.nl, geen X-Robots-Tag op gewone pagina's. Anders (preview,
   * testserver): alles noindex.
   */
  productie: boolean;
  fetch: typeof fetch;
  /** Per verzoek, in milliseconden. */
  wachttijd?: number;
}

/** Productie verwachten als het adres de productie-URL is. */
export function isProductieAdres(basis: string): boolean {
  return new URL(basis).origin === PRODUCTIE_URL;
}

/** Een pagina die niet bestaat (geen route, geen oude URL). */
export const onbekendPad = "/rooktest-deze-pagina-bestaat-niet";

/** Een paar dienstpagina's: het overzicht, een categorie en twee diensten. */
export function dienstPaden(): string[] {
  const eerste = categorieen[0];
  const laatste = categorieen.at(-1);
  const paden = ["/diensten"];
  if (eerste !== undefined) {
    paden.push(categoriePad(eerste.slug));
    const dienst = eerste.diensten[0];
    if (dienst !== undefined) paden.push(dienstPad(eerste.slug, dienst.slug));
  }
  const dienst = laatste?.diensten.at(-1);
  if (laatste !== undefined && dienst !== undefined) {
    paden.push(dienstPad(laatste.slug, dienst.slug));
  }
  return paden;
}

const gezondheidUitleg =
  "Mogelijke redenen: de interne mail van een aanvraag kwam niet aan, de kopie in Supabase loopt achter, of het dagelijkse opruimen lukt niet. Het antwoord noemt de reden bewust niet; die staat in het serverlog (journalctl -u signup | grep Gezondheid). Een mislukte mail handel je af in /beheer.";

type Antwoord =
  | { soort: "antwoord"; response: Response; tekst: string }
  | { soort: "fout"; melding: string };

export async function rooktest(opties: RooktestOpties): Promise<Controle[]> {
  const basis = new URL(opties.basis).origin;
  const wachttijd = opties.wachttijd ?? 15_000;
  const controles: Controle[] = [];

  const ok = (naam: string, toelichting?: string) =>
    controles.push({ naam, uitslag: "ok", toelichting });
  const fout = (naam: string, toelichting: string) =>
    controles.push({ naam, uitslag: "fout", toelichting });
  const waarschuwing = (naam: string, toelichting: string) =>
    controles.push({ naam, uitslag: "waarschuwing", toelichting });

  async function haal(
    pad: string,
    methode: "GET" | "HEAD" = "GET",
  ): Promise<Antwoord> {
    try {
      const response = await opties.fetch(new URL(pad, basis), {
        method: methode,
        redirect: "manual",
        cache: "no-store",
        headers: { "User-Agent": "SignUp-rooktest" },
        signal: AbortSignal.timeout(wachttijd),
      });
      const tekst = methode === "HEAD" ? "" : await response.text();
      return { soort: "antwoord", response, tekst };
    } catch (oorzaak) {
      return {
        soort: "fout",
        melding: `niet bereikbaar (${oorzaak instanceof Error ? oorzaak.message : String(oorzaak)})`,
      };
    }
  }

  /** Het pad waar een doorverwijzing heen wijst, of undefined. */
  function doel(response: Response): string | undefined {
    const location = response.headers.get("location");
    if (location === null) return undefined;
    const adres = new URL(location, basis);
    return adres.origin === basis
      ? `${adres.pathname}${adres.search}`
      : adres.href;
  }

  function verwachtStatus(
    naam: string,
    antwoord: Antwoord,
    status: number,
  ): antwoord is Extract<Antwoord, { soort: "antwoord" }> {
    if (antwoord.soort === "fout") {
      fout(naam, antwoord.melding);
      return false;
    }
    if (antwoord.response.status !== status) {
      fout(naam, `status ${antwoord.response.status}, verwacht ${status}`);
      return false;
    }
    return true;
  }

  const heeftNoindexMeta = (html: string) =>
    /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(html);

  // 1. De homepage, met de beveiligingsheaders en de indexering.
  const home = await haal("/");
  if (verwachtStatus("Homepage", home, 200)) {
    ok("Homepage", "200");
    const headers = home.response.headers;
    const csp = headers.get("content-security-policy") ?? "";
    const hsts = headers.get("strict-transport-security") ?? "";
    const missend = [
      !csp.includes("default-src 'self'") && "Content-Security-Policy",
      !csp.includes("frame-ancestors 'none'") && "CSP frame-ancestors",
      !/max-age=\d{7,}/.test(hsts) && "Strict-Transport-Security",
      headers.get("x-content-type-options") !== "nosniff" &&
        "X-Content-Type-Options",
      headers.get("x-frame-options") !== "DENY" && "X-Frame-Options",
      headers.get("referrer-policy") === null && "Referrer-Policy",
    ].filter((naam): naam is string => naam !== false);
    if (missend.length === 0) ok("Beveiligingsheaders");
    else
      fout(
        "Beveiligingsheaders",
        `ontbreekt of klopt niet: ${missend.join(", ")}`,
      );

    const robotsHeader = headers.get("x-robots-tag");
    const noindex = heeftNoindexMeta(home.tekst);
    if (opties.productie) {
      if (robotsHeader === null && !noindex) ok("Homepage indexeerbaar");
      else
        fout(
          "Homepage indexeerbaar",
          `de productiesite krijgt noindex (${robotsHeader ?? "meta robots"}). Gebouwd met de juiste APP_URL?`,
        );
      const codering = headers.get("content-encoding");
      if (codering !== null && /gzip|zstd|br/.test(codering)) {
        ok("Compressie", codering);
      } else {
        waarschuwing(
          "Compressie",
          "de homepage komt ongecomprimeerd binnen; staat encode aan in de reverse proxy (deploy/Caddyfile)?",
        );
      }
    } else if (noindex) {
      ok("Homepage noindex (geen productie)");
    } else {
      fout(
        "Homepage noindex (geen productie)",
        "een preview of testserver hoort noindex te hebben",
      );
    }
  }

  // 2. Enkele dienstpagina's.
  for (const pad of dienstPaden()) {
    const antwoord = await haal(pad);
    if (verwachtStatus(`Dienstpagina ${pad}`, antwoord, 200)) {
      ok(`Dienstpagina ${pad}`, "200");
    }
  }

  // 3. Een onbekende pagina geeft 404.
  const onbekend = await haal(onbekendPad);
  if (verwachtStatus("Onbekende pagina geeft 404", onbekend, 404)) {
    ok("Onbekende pagina geeft 404");
  }

  // 4. robots.txt.
  const robots = await haal("/robots.txt");
  if (verwachtStatus("robots.txt", robots, 200)) {
    const regels = robots.tekst.split("\n").map((regel) => regel.trim());
    const allesDicht = regels.some((regel) => /^Disallow:\s*\/$/i.test(regel));
    if (opties.productie) {
      const sitemap = `Sitemap: ${PRODUCTIE_URL}/sitemap.xml`;
      const problemen = [
        allesDicht && "Disallow: / (zoekmachines geweerd)",
        !regels.some((regel) => /^Allow:\s*\/$/i.test(regel)) &&
          "Allow: / ontbreekt",
        !regels.includes(sitemap) && `${sitemap} ontbreekt`,
        !regels.some((regel) => /^Disallow:\s*\/beheer$/i.test(regel)) &&
          "Disallow: /beheer ontbreekt",
      ].filter((tekst): tekst is string => tekst !== false);
      if (problemen.length === 0)
        ok("robots.txt", "indexeren toegestaan, met sitemap");
      else fout("robots.txt", problemen.join("; "));
    } else if (allesDicht) {
      ok("robots.txt", "alles geweerd (geen productie)");
    } else {
      fout("robots.txt", "een preview of testserver hoort alles te weren");
    }
  }

  // 5. sitemap.xml.
  const sitemap = await haal("/sitemap.xml");
  if (verwachtStatus("sitemap.xml", sitemap, 200)) {
    const adressen = [...sitemap.tekst.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (treffer) => treffer[1] ?? "",
    );
    // Productie: alles op www.sign-up.nl. Anders volgt de sitemap de
    // APP_URL van de build (die kan afwijken van het adres van de test).
    const eersteAdres = adressen[0];
    const verwachtOrigin = opties.productie
      ? PRODUCTIE_URL
      : eersteAdres !== undefined && URL.canParse(eersteAdres)
        ? new URL(eersteAdres).origin
        : basis;
    const vreemd = adressen.filter(
      (adres) => !adres.startsWith(`${verwachtOrigin}/`),
    );
    if (adressen.length === 0) fout("sitemap.xml", "geen adressen");
    else if (!adressen.includes(`${verwachtOrigin}/`))
      fout("sitemap.xml", `de homepage (${verwachtOrigin}/) ontbreekt`);
    else if (vreemd.length > 0)
      fout(
        "sitemap.xml",
        `adressen buiten ${verwachtOrigin}, bijv. ${vreemd[0]}. Gebouwd met de juiste APP_URL?`,
      );
    else ok("sitemap.xml", `${adressen.length} adressen`);
  }

  // 6. Gezondheid: de app draait.
  const gezond = await haal("/api/health");
  if (verwachtStatus("/api/health", gezond, 200)) {
    const robotsTag = gezond.response.headers.get("x-robots-tag") ?? "";
    const cache = gezond.response.headers.get("cache-control") ?? "";
    if (!gezond.tekst.includes('"ok"')) {
      fout("/api/health", `onverwacht antwoord: ${gezond.tekst.slice(0, 80)}`);
    } else if (!robotsTag.includes("noindex") || !cache.includes("no-store")) {
      fout(
        "/api/health",
        "X-Robots-Tag noindex of Cache-Control no-store ontbreekt op /api",
      );
    } else {
      ok("/api/health", "200, noindex, no-store");
    }
  }

  // 7. Gezondheid van de aanvragen (mail, Supabase, opruimen).
  const aanvragen = await haal("/api/health/aanvragen");
  if (aanvragen.soort === "fout") {
    fout("/api/health/aanvragen", aanvragen.melding);
  } else if (aanvragen.response.status === 200) {
    ok("/api/health/aanvragen", "200");
  } else if (aanvragen.response.status === 503) {
    fout("/api/health/aanvragen", `503 (aandacht). ${gezondheidUitleg}`);
  } else {
    fout(
      "/api/health/aanvragen",
      `status ${aanvragen.response.status}, verwacht 200`,
    );
  }

  // 8. Het beheer: zonder sessie naar inloggen, nooit gecachet of geïndexeerd.
  const beheer = await haal("/beheer");
  if (beheer.soort === "fout") {
    fout("/beheer stuurt naar inloggen", beheer.melding);
  } else {
    const status = beheer.response.status;
    const naar = doel(beheer.response);
    const robotsTag = beheer.response.headers.get("x-robots-tag") ?? "";
    const cache = beheer.response.headers.get("cache-control") ?? "";
    if (status === 200 && beheer.tekst.includes("Beheer is niet ingesteld")) {
      fout(
        "/beheer stuurt naar inloggen",
        "het beheer is niet ingesteld (SUPABASE_URL en SUPABASE_PUBLISHABLE_KEY ontbreken op de server)",
      );
    } else if (![302, 303, 307, 308].includes(status) || naar === undefined) {
      fout(
        "/beheer stuurt naar inloggen",
        `status ${status}, verwacht een doorverwijzing`,
      );
    } else if (!naar.startsWith("/beheer/inloggen")) {
      fout("/beheer stuurt naar inloggen", `stuurt naar ${naar}`);
    } else if (!robotsTag.includes("noindex") || !cache.includes("no-store")) {
      fout(
        "/beheer stuurt naar inloggen",
        "X-Robots-Tag noindex of Cache-Control no-store ontbreekt op /beheer",
      );
    } else {
      ok("/beheer stuurt naar inloggen", `${status} naar ${naar}`);
    }
  }

  // 9. De privacyverklaring, met het KvK-nummer.
  const privacy = await haal("/privacy");
  if (verwachtStatus("/privacy", privacy, 200)) {
    if (privacy.tekst.includes(site.kvk)) ok("/privacy", "met KvK-nummer");
    else fout("/privacy", `het KvK-nummer ${site.kvk} staat er niet op`);
  }

  // 10. Oude URL's: permanent naar een bestaande pagina.
  const misluktOud: string[] = [];
  const doelen = new Set<string>();
  for (const { van, naar } of doorverwijzingen) {
    const antwoord = await haal(van);
    if (antwoord.soort === "fout") {
      misluktOud.push(`${van}: ${antwoord.melding}`);
      continue;
    }
    const status = antwoord.response.status;
    const gekregen = doel(antwoord.response);
    if (status !== 301 && status !== 308) {
      misluktOud.push(`${van}: status ${status}, verwacht 301 of 308`);
    } else if (gekregen !== naar) {
      misluktOud.push(
        `${van}: naar ${gekregen ?? "(geen Location)"}, verwacht ${naar}`,
      );
    } else {
      doelen.add(naar);
    }
  }
  for (const pad of doelen) {
    const antwoord = await haal(pad);
    if (antwoord.soort === "fout")
      misluktOud.push(`${pad}: ${antwoord.melding}`);
    else if (antwoord.response.status !== 200)
      misluktOud.push(`doel ${pad}: status ${antwoord.response.status}`);
  }
  if (misluktOud.length === 0) {
    ok(
      "Oude URL's",
      `${doorverwijzingen.length} doorverwijzingen naar ${doelen.size} bestaande pagina's`,
    );
  } else {
    fout("Oude URL's", misluktOud.join("; "));
  }

  // 11. WhatsApp: met HEAD (telt nooit als klik) naar de vaste wa.me-link.
  const whatsapp = await haal("/contact/whatsapp?plek=onbekend", "HEAD");
  if (whatsapp.soort === "fout") {
    fout("WhatsApp naar wa.me", whatsapp.melding);
  } else {
    const naar = whatsapp.response.headers.get("location");
    if (whatsapp.response.status !== 302) {
      fout(
        "WhatsApp naar wa.me",
        `status ${whatsapp.response.status}, verwacht 302`,
      );
    } else if (naar !== site.whatsapp) {
      fout("WhatsApp naar wa.me", `stuurt naar ${naar ?? "(niets)"}`);
    } else {
      ok("WhatsApp naar wa.me", naar);
    }
  }

  // 12. Productie: http en het domein zonder www komen permanent op
  // https://www.sign-up.nl uit, met hetzelfde pad. Dat doet de reverse proxy;
  // het kan dus alleen via het echte adres (niet via 127.0.0.1).
  if (opties.productie) {
    const naam = "http en zonder www naar https://www";
    if (basis !== PRODUCTIE_URL) {
      waarschuwing(
        naam,
        `niet gecontroleerd: dat kan alleen bij de rooktest tegen ${PRODUCTIE_URL}`,
      );
    } else {
      const www = new URL(PRODUCTIE_URL).host;
      const apex = www.replace(/^www\./, "");
      const pad = "/diensten";
      const verwacht = `${PRODUCTIE_URL}${pad}`;
      const gevallen = [
        { van: `http://${www}${pad}`, naar: [verwacht] },
        { van: `https://${apex}${pad}`, naar: [verwacht] },
        // Eerst naar https (zelfde host) of meteen naar www: allebei goed.
        {
          van: `http://${apex}${pad}`,
          naar: [verwacht, `https://${apex}${pad}`],
        },
      ];
      const problemen: string[] = [];
      for (const geval of gevallen) {
        const antwoord = await haal(geval.van);
        if (antwoord.soort === "fout") {
          problemen.push(`${geval.van}: ${antwoord.melding}`);
          continue;
        }
        const status = antwoord.response.status;
        const location = antwoord.response.headers.get("location");
        const doelAdres =
          location === null ? undefined : new URL(location, geval.van).href;
        if (status !== 301 && status !== 308) {
          problemen.push(`${geval.van}: status ${status}, verwacht 301 of 308`);
        } else if (doelAdres === undefined || !geval.naar.includes(doelAdres)) {
          problemen.push(`${geval.van}: naar ${doelAdres ?? "(niets)"}`);
        }
      }
      if (problemen.length === 0) ok(naam, `${gevallen.length} adressen`);
      else fout(naam, problemen.join("; "));
    }
  }

  return controles;
}

/** Het rapport voor de terminal, en of de rooktest geslaagd is. */
export function rapport(
  basis: string,
  productie: boolean,
  controles: readonly Controle[],
): { tekst: string; geslaagd: boolean } {
  const label: Record<Uitslag, string> = {
    ok: "ok   ",
    fout: "FOUT ",
    waarschuwing: "LET OP",
  };
  const regels = controles.map(
    (controle) =>
      `  ${label[controle.uitslag].padEnd(6)} ${controle.naam}${controle.toelichting ? `: ${controle.toelichting}` : ""}`,
  );
  const tel = (uitslag: Uitslag) =>
    controles.filter((controle) => controle.uitslag === uitslag).length;
  const fouten = tel("fout");
  return {
    tekst: [
      `Rooktest voor ${new URL(basis).origin} (${productie ? "productie" : "geen productie"})`,
      ...regels,
      `Uitslag: ${tel("ok")} goed, ${fouten} fout, ${tel("waarschuwing")} om op te letten.`,
    ].join("\n"),
    geslaagd: fouten === 0,
  };
}
