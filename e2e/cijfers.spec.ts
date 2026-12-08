/**
 * End-to-end: /beheer/cijfers. Inloggen, de cijfers van geseede aanvragen
 * zien, een periode kiezen en de CSV downloaden (zonder persoonsgegevens).
 * Ook de klikteller: een klik op WhatsApp of het telefoonnummer telt.
 * Zie playwright.config.ts.
 */
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { verwijderMaandcijfers } from "../tests/supabase/opruimen";
import { ruimAanvragenOp, zetAanvraag } from "./aanvragen";
import { lokaleSupabase } from "./doel";
import {
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
  service,
  type Account,
} from "./hulp";

let eigenaar: Account;

/** De maand (JJJJ-MM) in Nederlandse tijd, `terug` maanden geleden. */
function maand(terug: number): string {
  const nu = new Date();
  const delen = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam",
    year: "numeric",
    month: "2-digit",
  })
    .format(nu)
    .split("-")
    .map(Number);
  const index = (delen[0] ?? 0) * 12 + (delen[1] ?? 1) - 1 - terug;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

test.beforeAll(async () => {
  eigenaar = await maakAccount({
    naam: "Cas Cijfers",
    rol: "eigenaar",
    codeApp: true,
  });
  await zetAanvraag({
    naam: "Fleur Visser",
    bedrijf: "Visser Installatietechniek",
    plaats: "Hoogezand",
    dienst: "autobelettering",
    details: { merk: "Volkswagen", aantalVoertuigen: 4 },
    groteKlus: true,
    ontvangen: new Date(Date.now() - 2 * 60 * 60 * 1000),
  });
  await zetAanvraag({
    naam: "Bram de Boer",
    plaats: "Winsum",
    categorie: "gevelreclame",
    dienst: "lichtbakken",
    details: { breedteCm: 400 },
  });
  await zetAanvraag({
    naam: "Snelle Invuller",
    plaats: "Nergenshuizen",
    verdacht: true,
  });
});

test.afterAll(async () => {
  await ruimAanvragenOp();
  await ruimAccountsOp();
});

test("cijfers bekijken, periode kiezen en de CSV downloaden", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page
    .getByRole("navigation", { name: "Beheer" })
    .getByRole("link", { name: "Cijfers" })
    .click();
  await expect(page).toHaveURL(/\/beheer\/cijfers$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cijfers");

  const perMaand = page.getByRole("table", { name: "Aanvragen per maand" });
  await expect(perMaand).toBeVisible();
  // Standaard 12 maanden; de huidige loopt nog.
  await expect(perMaand.locator("tbody tr")).toHaveCount(12);
  await expect(perMaand.locator("tbody tr").first()).toContainText(
    "Maand loopt nog",
  );
  const perDienst = page.getByRole("table", {
    name: "Per categorie en dienst",
  });
  await expect(
    perDienst.getByRole("rowheader", { name: /Lichtbakken/ }),
  ).toBeVisible();
  await expect(page.getByText("Nog binnen de termijn")).toBeVisible();

  // Periode kiezen: vorige maand tot en met deze maand.
  await page.getByLabel("Van", { exact: true }).selectOption(maand(1));
  await page.getByLabel("Tot en met").selectOption(maand(0));
  await page.getByRole("button", { name: "Toon periode" }).click();
  await expect(page).toHaveURL(
    new RegExp(`\\?van=${maand(1)}&tot=${maand(0)}$`),
  );
  await expect(perMaand.locator("tbody tr")).toHaveCount(2);

  // De CSV: een download, zonder namen, e-mail of telefoon.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download als CSV" }).click();
  const bestand = await download;
  expect(bestand.suggestedFilename()).toBe(
    `aanvragen-${maand(1)}-tot-${maand(0)}.csv`,
  );
  const pad = await bestand.path();
  const tekst = await readFile(pad, "utf8");
  expect(tekst.charCodeAt(0)).toBe(0xfeff);
  const regels = tekst.slice(1).trim().split("\r\n");
  expect(regels[0]).toBe(
    "Maand;Categorie;Dienst;Grote klus;Status;Reactie;Reactietijd (werkuren)",
  );
  expect(tekst).toContain(
    `${maand(0)};Gevelreclame & lichtreclame;Lichtbakken & uitsteekbakken;nee;Nieuw;nog binnen de termijn;`,
  );
  for (const persoonsgegeven of [
    "Fleur",
    "Visser",
    "Bram",
    "Boer",
    "Snelle",
    "Hoogezand",
    "Winsum",
    "@",
    "06 12",
  ]) {
    expect(tekst).not.toContain(persoonsgegeven);
  }
});

/** Het aantal klikken van vandaag (alle dagen samen) voor soort en plek. */
async function klikken(soort: string, plek: string): Promise<number> {
  const { data, error } = await service
    .from("klik_tellingen")
    .select("aantal")
    .eq("soort", soort)
    .eq("plek", plek);
  if (error) throw error;
  return data.reduce((som, rij) => som + Number(rij.aantal), 0);
}

test("een klik op WhatsApp telt en gaat door naar wa.me", async ({ page }) => {
  // wa.me zelf niet echt openen (in de test is er geen internet nodig).
  await page.route("https://wa.me/**", (route) => route.abort());
  const voor = await klikken("whatsapp", "footer");
  await page.goto("/contact");
  const link = page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Stuur een WhatsApp" });
  await expect(link).toHaveAttribute("href", "/contact/whatsapp?plek=footer");
  const antwoord = page.waitForResponse((verzoek) =>
    verzoek.url().endsWith("/contact/whatsapp?plek=footer"),
  );
  await link.click();
  const doorsturen = await antwoord;
  expect(doorsturen.status()).toBe(302);
  expect(doorsturen.headers().location).toBe("https://wa.me/31651556433");
  await expect.poll(() => klikken("whatsapp", "footer")).toBe(voor + 1);
});

test("een klik op het telefoonnummer telt (met JavaScript)", async ({
  page,
}) => {
  const voor = await klikken("telefoon", "contactpagina");
  await page.goto("/contact");
  const link = page.getByRole("link", { name: "Bel ons" });
  await expect(link).toHaveAttribute("href", "tel:+31651556433");
  // Niet echt bellen: de navigatie naar tel: tegenhouden, de klik wel laten
  // doorgaan naar de luisteraar van de klikteller.
  await page.evaluate(() => {
    document.addEventListener("click", (event) => event.preventDefault());
  });
  await link.click();
  await expect.poll(() => klikken("telefoon", "contactpagina")).toBe(voor + 1);
});

test("maanden van vóór de bewaartermijn komen uit de maandcijfers", async ({
  page,
}) => {
  const oud = maand(14);
  const { error } = await service.from("maandcijfers").upsert({
    maand: `${oud}-01`,
    aanvragen: 21,
    grote_klussen: 6,
    spam: 3,
    gewonnen: 4,
    verloren: 2,
    open: 15,
    reactie_op_tijd: 18,
    reactie_beoordeeld: 20,
    per_categorie: { voertuigreclame: 21 },
    klikken: { whatsapp: { kop: 7 } },
  });
  if (error) throw error;
  try {
    await logVolledigIn(page, eigenaar);
    // Een maand eerder dan de oudste vastgelegde maand: vóór de start.
    const ervoor = maand(15);
    await page.goto(`/beheer/cijfers?van=${ervoor}&tot=${maand(0)}`);
    const perMaand = page.getByRole("table", { name: "Aanvragen per maand" });
    await expect(perMaand.locator("tbody tr")).toHaveCount(16);
    const rij = perMaand.locator("tbody tr").nth(14);
    await expect(rij).toContainText("vastgelegd");
    await expect(rij).toContainText("21");
    await expect(rij).toContainText("Binnen het doel");
    await expect(rij).toContainText("18 van 20");
    // Maanden ertussen zonder vastgelegde cijfers.
    await expect(perMaand.getByText("niet bewaard").first()).toBeVisible();
    // Vóór de eerste aanvraag of klik: geen gegevens, geen 0 onder het doel.
    const eerste = perMaand.locator("tbody tr").last();
    await expect(eerste).toContainText("geen gegevens");
    await expect(eerste).not.toContainText("Onder het doel");
    // Klikken komen live uit klik_tellingen, niet uit maandcijfers.
    const klikRij = page
      .getByRole("table", { name: "Klikken per maand" })
      .locator("tbody tr")
      .nth(14);
    await expect(klikRij.locator("td").first()).toHaveText("0");
  } finally {
    await verwijderMaandcijfers(lokaleSupabase().db, [`${oud}-01`]);
  }
});
