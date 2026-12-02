import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LogoBol } from "@/components/logo-bol";
import { OfferteCta } from "@/components/offerte-cta";
import { merkKleuren } from "@/content/merk";
import {
  bolGloed,
  maakBol,
  maakDraaier,
  maakToeval,
  mengKleur,
  type Vec,
} from "@/lib/logo-bol";
import { logoKader, logoPaden } from "@/lib/logo-paden";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lees = (bestand: string) =>
  readFileSync(path.join(root, bestand), "utf8");
const lengte = (v: Vec) => Math.hypot(v[0], v[1], v[2]);

describe("logo-paden", () => {
  it("zijn dezelfde paden als het witte logo in public/brand", () => {
    const svg = lees("public/brand/signup-logo-wit.svg");
    const bron = [...svg.matchAll(/<path style="([^"]*)" d="([^"]+)"/g)].map(
      (treffer) => ({
        d: (treffer[2] ?? "").trim().replace(/\s+/g, " "),
        uitsparing: (treffer[1] ?? "").includes("fill:#172746"),
      }),
    );
    expect(logoPaden).toEqual(bron);
    expect(logoPaden.filter((pad) => pad.uitsparing)).toHaveLength(1);
    expect(svg).toContain(
      `viewBox="${logoKader.x} ${logoKader.y} ${logoKader.breedte} ${logoKader.hoogte}"`,
    );
  });
});

describe("maakToeval", () => {
  it("geeft bij dezelfde start dezelfde reeks tussen 0 en 1", () => {
    const a = maakToeval(42);
    const b = maakToeval(42);
    const reeks = Array.from({ length: 50 }, () => a());
    expect(Array.from({ length: 50 }, () => b())).toEqual(reeks);
    expect(reeks.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(maakToeval(43)()).not.toBe(reeks[0]);
  });
});

describe("maakBol", () => {
  const bol = maakBol();

  it("ziet er elke keer hetzelfde uit", () => {
    expect(maakBol()).toEqual(bol);
  });

  it("legt alle punten, lijnen en bogen op het oppervlak", () => {
    const punten = [
      ...bol.puntjes.map((p) => p.p),
      ...bol.knopen.map((k) => k.p),
      ...bol.lijnen.flat(),
      ...bol.bogen.flat(),
    ];
    for (const p of punten) expect(lengte(p)).toBeCloseTo(1, 6);
    expect(bol.knopen).toHaveLength(64);
    expect(bol.bogen).toHaveLength(4);
    expect(bol.puntjes.length).toBeGreaterThan(160);
    expect(bol.lijnen.length).toBeGreaterThan(0);
  });
});

describe("maakDraaier", () => {
  it("houdt de lengte gelijk en draait zonder kanteling om de verticale as", () => {
    const draai = maakDraaier(0.7);
    expect(lengte(draai([0.3, -0.5, 0.81]))).toBeCloseTo(
      lengte([0.3, -0.5, 0.81]),
      10,
    );
    const recht = maakDraaier(Math.PI / 2, 0, 0)([1, 0, 0]);
    expect(recht[0]).toBeCloseTo(0, 10);
    expect(recht[1]).toBeCloseTo(0, 10);
    expect(recht[2]).toBeCloseTo(-1, 10);
  });
});

describe("mengKleur", () => {
  it("mengt twee merkkleuren", () => {
    expect(mengKleur(merkKleuren.blauw, merkKleuren.wit, 0)).toBe(
      merkKleuren.blauw,
    );
    expect(mengKleur(merkKleuren.blauw, merkKleuren.wit, 1)).toBe(
      merkKleuren.wit,
    );
    expect(mengKleur("#000000", "#FFFFFF", 0.5)).toBe("#808080");
    expect(bolGloed).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("LogoBol", () => {
  const markup = renderToStaticMarkup(createElement(LogoBol));

  it("is één afbeelding met een naam, de canvassen zijn verborgen", () => {
    expect(markup.match(/role="img"/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="SignUp Reclame"');
    expect(markup.match(/<canvas aria-hidden="true"/g)).toHaveLength(3);
  });

  it("heeft een knop om de beweging te stoppen", () => {
    expect(markup).toMatch(/<button type="button" aria-pressed="false"/);
    expect(markup).toContain("Beweging uit");
  });
});

describe("logo-bol op de homepage", () => {
  it("staat klein in de eindbanner, niet als eigen vlak", () => {
    const pagina = lees("src/app/page.tsx");
    expect(pagina).not.toContain("<LogoBol");
    expect(pagina).toContain("<OfferteCta metBol />");
    const met = renderToStaticMarkup(
      createElement(OfferteCta, { metBol: true }),
    );
    const zonder = renderToStaticMarkup(createElement(OfferteCta));
    expect(met).toContain('class="bol-scene"');
    expect(met).toContain("Beweging uit");
    expect(met).toContain('href="/offerte"');
    expect(zonder).not.toContain("bol-scene");
  });

  it("laadt het tekenwerk pas als de bol in beeld komt", () => {
    const component = lees("src/components/logo-bol.tsx");
    expect(component).not.toMatch(
      /^import\s+\{[^}]*\bstartLogoBol\b[^}]*\}\s+from/m,
    );
    expect(component).toMatch(
      /^import type \{ BolBesturing \} from "@\/lib\/logo-bol";/m,
    );
    expect(component).toContain('await import("@/lib/logo-bol")');
    expect(component).toContain("IntersectionObserver");
  });

  it("zet het opkomen stil bij prefers-reduced-motion", () => {
    const css = lees("src/app/globals.css");
    const blokken = [
      ...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g),
    ].map((treffer) => css.slice(treffer.index, treffer.index + 200));
    expect(blokken.some((blok) => /\.bol-scene/.test(blok))).toBe(true);
  });
});
