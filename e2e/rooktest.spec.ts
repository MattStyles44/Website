/**
 * End-to-end: de rooktest (src/lib/rooktest.ts) tegen de echte
 * productiebuild (next start, zie playwright.config.ts) met de lokale
 * Supabase. Dit is geen productiesite (APP_URL is localhost), dus de test
 * verwacht noindex en een robots.txt die alles weert. Alleen GET en HEAD.
 */
import { expect, test } from "@playwright/test";

import { rapport, rooktest } from "../src/lib/rooktest";

test("de rooktest slaagt tegen next start", async ({ baseURL }) => {
  const basis = baseURL ?? "http://localhost:3100";
  const controles = await rooktest({ basis, productie: false, fetch });
  const { tekst } = rapport(basis, false, controles);
  // /api/health/aanvragen hangt af van wat eerdere tests achterlieten
  // (bijv. een aanvraag met een mislukte mail); die controle apart.
  const fouten = controles.filter(
    (controle) =>
      controle.uitslag === "fout" && controle.naam !== "/api/health/aanvragen",
  );
  expect(fouten, tekst).toEqual([]);
  const namen = controles.map((controle) => controle.naam);
  expect(namen).toEqual(
    expect.arrayContaining([
      "Homepage",
      "Beveiligingsheaders",
      "Onbekende pagina geeft 404",
      "robots.txt",
      "sitemap.xml",
      "/api/health",
      "/api/health/aanvragen",
      "/beheer stuurt naar inloggen",
      "/privacy",
      "Oude URL's",
      "WhatsApp naar wa.me",
    ]),
  );
  const aanvragen = controles.find(
    (controle) => controle.naam === "/api/health/aanvragen",
  );
  expect(aanvragen?.toelichting ?? "").toMatch(/^(200|503)/);
});
