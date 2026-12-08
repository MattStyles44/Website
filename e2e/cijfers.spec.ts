/**
 * End-to-end: /beheer/cijfers. Inloggen, de cijfers van geseede aanvragen
 * zien, een periode kiezen en de CSV downloaden (zonder persoonsgegevens).
 * Zie playwright.config.ts.
 */
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { ruimAanvragenOp, zetAanvraag } from "./aanvragen";
import {
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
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
