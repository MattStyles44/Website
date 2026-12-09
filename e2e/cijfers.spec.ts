/**
 * End-to-end: /beheer/cijfers. Inloggen, de cijfers van geseede aanvragen
 * zien, een periode kiezen en de CSV downloaden (zonder persoonsgegevens).
 * Ook de klikteller: een klik op WhatsApp of het telefoonnummer telt. En
 * de knop "Klant gecontacteerd": het eerste contact staat op de aanvraag en
 * telt in de cijfers als reactie binnen 24 uur.
 * Zie playwright.config.ts.
 */
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { verwijderMaandcijfers } from "../tests/supabase/opruimen";
import { ruimAanvragenOp, zetAanvraag, type TestAanvraag } from "./aanvragen";
import { lokaleSupabase } from "./doel";
import {
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
  service,
  type Account,
} from "./hulp";

let eigenaar: Account;
let vloot: TestAanvraag;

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
  vloot = await zetAanvraag({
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
  // Standaard 12 maanden; de huidige loopt nog. Maanden vóór de eerste
  // aanvraag of klik staan samen op één regel.
  await expect(page.getByLabel("Van", { exact: true })).toHaveValue(maand(11));
  await expect(page.getByLabel("Tot en met")).toHaveValue(maand(0));
  await expect(perMaand.locator("tbody tr").last()).toContainText(
    /geen gegevens|vastgelegd|niet bewaard|het doel/,
  );
  await expect(perMaand.locator("tbody tr").first()).toContainText(
    "Maand loopt nog",
  );
  const perDienst = page.getByRole("table", {
    name: "Per categorie en dienst",
  });
  await expect(
    perDienst.getByRole("rowheader", { name: /Lichtbakken/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Eerste reactie" })
      .getByText("Nog binnen de termijn"),
  ).toBeVisible();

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

test("klant gecontacteerd: eerste contact op de aanvraag, en in de cijfers binnen 24 uur", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${vloot.id}`);
  const eerste = page
    .locator("dt", { hasText: "Eerste contact" })
    .locator("xpath=following-sibling::dd[1]");
  await expect(eerste).toHaveText("Nog geen contact vastgelegd.");

  const formulier = page.getByRole("form", {
    name: "Contact met de klant vastleggen",
  });
  await formulier.getByLabel(/Hoe had je contact/).selectOption("telefoon");
  await formulier.getByRole("button", { name: "Klant gecontacteerd" }).click();
  await expect(page).toHaveURL(/melding=contact-vastgelegd/);
  await expect(page.getByRole("status")).toContainText(
    "Het contact met de klant is vastgelegd",
  );
  await expect(eerste).toContainText("via Telefoon, door Cas Cijfers");
  await expect(
    page
      .getByRole("region", { name: "Tijdlijn" })
      .getByText("Klant gecontacteerd: Telefoon, door Cas Cijfers"),
  ).toBeVisible();

  // Een tweede contact wordt gelogd, maar het eerste blijft het eerste.
  await formulier.getByLabel(/Hoe had je contact/).selectOption("e-mail");
  await formulier.getByRole("button", { name: "Klant gecontacteerd" }).click();
  await expect(page).toHaveURL(/melding=contact-vastgelegd/);
  await expect(eerste).toContainText("via Telefoon");
  await expect(
    page
      .getByRole("region", { name: "Tijdlijn" })
      .getByText("Klant gecontacteerd: E-mail, door Cas Cijfers"),
  ).toBeVisible();

  // In de cijfers: binnen 24 uur.
  await page.goto(`/beheer/cijfers?van=${maand(1)}&tot=${maand(0)}`);
  const reactie = page.getByRole("table", { name: "Eerste reactie" });
  await expect(
    reactie.getByRole("row", { name: /^Binnen 24 uur/ }).locator("td"),
  ).toHaveText("1");
  await expect(
    page.getByText(/binnen 24 uur op werkdagen \(1 van 1\)/),
  ).toBeVisible();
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
    await page.goto(`/beheer/cijfers?van=${oud}&tot=${maand(0)}`);
    const perMaand = page.getByRole("table", { name: "Aanvragen per maand" });
    await expect(perMaand.locator("tbody tr")).toHaveCount(15);
    const rij = perMaand.locator("tbody tr").last();
    await expect(rij).toContainText("vastgelegd");
    await expect(rij).toContainText("21");
    await expect(rij).toContainText("Binnen het doel");
    await expect(rij).toContainText("18 van 20");
    // Maanden ertussen zonder vastgelegde cijfers.
    await expect(perMaand.getByText("niet bewaard").first()).toBeVisible();
    // De periode begint bij de eerste maand met gegevens: niet eerder.
    await page.goto(`/beheer/cijfers?van=${maand(15)}&tot=${maand(0)}`);
    await expect(perMaand.locator("tbody tr")).toHaveCount(15);
    // Klikken komen live uit klik_tellingen, niet uit maandcijfers.
    const klikRij = page
      .getByRole("table", { name: "Klikken per maand" })
      .locator("tbody tr")
      .last();
    await expect(klikRij.locator("td").first()).toHaveText("0");
  } finally {
    await verwijderMaandcijfers(lokaleSupabase().db, [`${oud}-01`]);
  }
});
