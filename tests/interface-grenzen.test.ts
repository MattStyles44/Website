import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function lees(bestand: string): string {
  return readFileSync(path.join(root, bestand), "utf8");
}

/** Alle .tsx-bestanden onder een map, als pad vanaf de root. */
function tsxBestanden(map: string): string[] {
  return readdirSync(path.join(root, map), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((item) => item.isFile() && item.name.endsWith(".tsx"))
    .map((item) =>
      path
        .relative(root, path.join(item.parentPath, item.name))
        .split(path.sep)
        .join("/"),
    );
}

const isClient = (inhoud: string) => /^\s*["']use client["']/.test(inhoud);

describe("server en browser", () => {
  it("houdt pagina's, layouts, de kop en de voet als Server Components", () => {
    const bestanden = [
      ...tsxBestanden("src/app").filter((bestand) =>
        /\/(page|layout|not-found)\.tsx$/.test(bestand),
      ),
      "src/components/site-header.tsx",
      "src/components/site-footer.tsx",
    ];
    expect(bestanden.length).toBeGreaterThan(8);
    for (const bestand of bestanden) {
      expect(isClient(lees(bestand)), bestand).toBe(false);
    }
  });

  it("draait alleen de menu's, het scrollgedrag en de bereikbaarheid in de kop, de snelle acties, de logo-bol, de fotovergroter, de formulieren (offerte, verzendknop, notitieconcept en concepten wissen bij uitloggen), de klikteller en de foutpagina's in de browser", () => {
    const client = [
      ...tsxBestanden("src/app"),
      ...tsxBestanden("src/components"),
    ].filter((bestand) => isClient(lees(bestand)));
    expect(client.sort()).toEqual([
      "src/app/(site)/error.tsx",
      "src/app/beheer/error.tsx",
      "src/components/beheer/notitie-concept.tsx",
      "src/components/beheer/verzend-knop.tsx",
      "src/components/beheer/wis-concepten.tsx",
      "src/components/bereikbaar-status.tsx",
      "src/components/diensten-menu.tsx",
      "src/components/fotoset.tsx",
      "src/components/klik-teller.tsx",
      "src/components/kop-gedrag.tsx",
      "src/components/logo-bol.tsx",
      "src/components/offerte/offerte-formulier.tsx",
      "src/components/site-menu.tsx",
      "src/components/snelle-acties.tsx",
    ]);
  });

  it("geeft de menuknoppen aria-expanded en aria-controls, en Escape sluit", () => {
    const menu = lees("src/components/site-menu.tsx");
    expect(menu).toMatch(/aria-expanded=\{open\}/);
    expect(menu).toMatch(/aria-controls=\{menuPaneelId\}/);
    expect(menu).toContain("showModal()");
    expect(menu).toContain('"Escape"');
    expect(menu).toContain('"Tab"');

    const mega = lees("src/components/diensten-menu.tsx");
    expect(mega).toMatch(/aria-expanded=\{open\}/);
    expect(mega).toMatch(/aria-controls=\{paneelId\}/);
    expect(mega).toMatch(/hidden=\{!open\}/);
    expect(mega).toContain('"Escape"');
    expect(mega).toContain('"ArrowDown"');
  });

  it("laat de kop alleen met transform bewegen en respecteert minder beweging", () => {
    const kop = lees("src/components/kop-gedrag.tsx");
    expect(kop).toMatch(/data-verborgen:-translate-y-full/);
    expect(kop).not.toMatch(/group-data-compact:(h|py|pt|pb)-/);
    expect(kop).toContain("motion-reduce:transition-none");
  });
});

describe("regels voor de opmaak", () => {
  const bestanden = [
    ...tsxBestanden("src/app"),
    ...tsxBestanden("src/components"),
  ];

  it("gebruikt alleen next/image, geen <img> en geen <iframe>", () => {
    for (const bestand of bestanden) {
      const inhoud = lees(bestand);
      expect(inhoud, bestand).not.toMatch(/<img\b/);
      expect(inhoud, bestand).not.toMatch(/<iframe\b/);
    }
  });

  it("gebruikt dangerouslySetInnerHTML alleen voor de JSON-LD", () => {
    const met = bestanden.filter((bestand) =>
      lees(bestand).includes("dangerouslySetInnerHTML"),
    );
    expect(met).toEqual(["src/components/json-ld.tsx"]);
  });

  it("toont geen prijzen en laadt niets van andere sites", () => {
    for (const bestand of bestanden) {
      const inhoud = lees(bestand);
      expect(inhoud, bestand).not.toContain("€");
      expect(inhoud, bestand).not.toMatch(/<script\b[^>]*\ssrc=/);
      expect(inhoud, bestand).not.toMatch(/<link\b[^>]*\shref="https?:/);
    }
  });

  it("laat next/image alleen foto's van het CDN van Sanity laden", () => {
    const config = lees("next.config.ts");
    expect(config).toMatch(/hostname:\s*"cdn\.sanity\.io"/);
    expect(config).toMatch(/protocol:\s*"https"/);
  });
});
