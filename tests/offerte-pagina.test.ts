import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import OffertePage, * as offerteModule from "@/app/(site)/offerte/page";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

async function pagina(zoek: Record<string, string | string[]> = {}) {
  return renderToStaticMarkup(
    await OffertePage({ searchParams: Promise.resolve(zoek) }),
  );
}

const aantal = (markup: string, patroon: RegExp) =>
  markup.match(new RegExp(patroon, "g"))?.length ?? 0;

describe("de offertepagina", () => {
  it("rendert per verzoek, zonder statische schil met een tweede formulier", () => {
    // Met een <Suspense>-fallback stond het formulier twee keer in de HTML.
    expect(offerteModule.instant).toBe(false);
  });

  it("bevat precies één formulier, één h1 en één categorieveld", async () => {
    const markup = await pagina();
    expect(aantal(markup, /<form\b/)).toBe(1);
    expect(aantal(markup, /<h1\b/)).toBe(1);
    expect(aantal(markup, /<select\b[^>]*\sname="categorie"/)).toBe(1);
  });

  it("vult de categorie en dienst uit de link meteen in, ook zonder JavaScript", async () => {
    const markup = await pagina({
      categorie: ["voertuigreclame", "gevelreclame"],
      dienst: "carwrapping",
    });
    expect(markup).toMatch(/<option value="voertuigreclame" selected="">/);
    expect(markup).toMatch(/<option value="carwrapping" selected="">/);
  });
});
