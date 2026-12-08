/**
 * End-to-end: het dashboard met aanvragen. Inloggen, de lijst met zoeken en
 * filters, een aanvraag openen, status wijzigen, notitie, bijlage
 * downloaden, spam en een mislukte mail afhandelen (ook op schijf). Voor de
 * eigenaar en een medewerker, en zonder JavaScript. Zie playwright.config.ts.
 */
import { existsSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { zetAanvraag, ruimAanvragenOp, type TestAanvraag } from "./aanvragen";
import { markering } from "./data";
import {
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
  service,
  type Account,
} from "./hulp";

/** Een kenmerk van deze run, zodat zoeken alleen deze aanvragen vindt. */
const run = `proef${Date.now().toString(36)}`;

let eigenaar: Account;
let medewerker: Account;
let vloot: TestAanvraag;
let gevel: TestAanvraag;
let spam: TestAanvraag;
let losse: TestAanvraag;

test.beforeAll(async () => {
  eigenaar = await maakAccount({
    naam: "Eva Eigenaar",
    rol: "eigenaar",
    codeApp: true,
  });
  medewerker = await maakAccount({
    naam: "Mo Medewerker",
    rol: "medewerker",
    codeApp: true,
  });
  vloot = await zetAanvraag({
    naam: `Fleur Visser ${run}`,
    bedrijf: "Visser Installatietechniek",
    plaats: "Hoogezand",
    dienst: "autobelettering",
    details: { merk: "Volkswagen", model: "Transporter", aantalVoertuigen: 4 },
    groteKlus: true,
    mailMislukt: true,
    opSchijf: true,
    ontvangen: new Date(Date.now() - 60 * 60 * 1000),
  });
  gevel = await zetAanvraag({
    naam: `Bram de Boer ${run}`,
    plaats: "Winsum",
    categorie: "gevelreclame",
    dienst: "lichtbakken",
    details: { breedteCm: 400, hoogteCm: 80, uitvoering: "lichtbak" },
    groteKlus: true,
  });
  spam = await zetAanvraag({
    naam: `Snelle Invuller ${run}`,
    plaats: "Nergenshuizen",
    verdacht: true,
  });
  losse = await zetAanvraag({
    naam: `Kim Kramer ${run}`,
    plaats: "Haren",
  });
});

test.afterAll(async () => {
  await ruimAanvragenOp();
  await ruimAccountsOp();
});

function fout(page: Page) {
  return page.locator("main").getByRole("alert");
}

function resultaten(page: Page) {
  return page.getByRole("region", { name: "Resultaten" });
}

async function zoek(page: Page, velden: Record<string, string> = {}) {
  const query = new URLSearchParams({ q: run, ...velden });
  await page.goto(`/beheer/aanvragen?${query.toString()}`);
}

async function laatsteLog(id: string, actie: string) {
  const { data, error } = await service
    .from("logboek")
    .select("wie, details")
    .eq("aanvraag_id", id)
    .eq("actie", actie)
    .order("id", { ascending: false })
    .limit(1)
    .single();
  if (error) throw error;
  return data as { wie: string | null; details: Record<string, unknown> };
}

test("eigenaar: lijst, filters, detail, status, notitie, download en mislukte mail", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  // De start wijst op wat aandacht vraagt.
  await expect(
    page.getByRole("link", { name: /waarvan de mail niet aankwam/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Alle aanvragen" }).click();
  await expect(page).toHaveURL(/\/beheer\/aanvragen$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Aanvragen");

  // Zoeken via het formulier (GET, in de URL).
  await page.getByRole("searchbox", { name: "Zoeken" }).fill(run);
  await page.getByRole("button", { name: "Filteren" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${run}`));
  const lijst = resultaten(page);
  await expect(lijst.getByRole("heading", { level: 2 })).toHaveText(
    "3 aanvragen gevonden",
  );
  // Nieuwste eerst; spam standaard niet; grote klus gemarkeerd.
  const titels = lijst.getByRole("heading", { level: 3 });
  await expect(titels).toHaveText([
    new RegExp(`Kim Kramer ${run}`),
    new RegExp(`Bram de Boer ${run}`),
    new RegExp(`Fleur Visser ${run}`),
  ]);
  await expect(
    lijst.getByRole("listitem").filter({ hasText: "Bram de Boer" }),
  ).toContainText("Grote klus");
  await expect(lijst).not.toContainText("Snelle Invuller");

  // De overige filters staan dicht zolang er geen actief is.
  const filters = page.locator("details", { hasText: "Filters" });
  await expect(filters).not.toHaveAttribute("open");
  await filters.locator("summary").click();
  // Filters: grote klus en een dienst.
  await page.getByLabel("Grote klussen").check();
  await page
    .getByRole("combobox", { name: "Dienst" })
    .selectOption("gevelreclame");
  await page.getByRole("button", { name: "Filteren" }).click();
  await expect(page).toHaveURL(/groot=ja/);
  await expect(titels).toHaveText([new RegExp(`Bram de Boer ${run}`)]);
  await expect(page.getByLabel("Grote klussen")).toBeChecked();
  // Met een actief filter staat het blok open (ook zonder JavaScript).
  await expect(filters).toHaveAttribute("open", "");

  // Alleen spam.
  await zoek(page, { spam: "alleen" });
  await expect(titels).toHaveText([new RegExp(`Snelle Invuller ${run}`)]);

  // Geen resultaten.
  await zoek(page, { status: "gewonnen" });
  await expect(lijst).toContainText(
    "Geen aanvragen gevonden bij deze zoekterm of filters.",
  );

  // Een % zoekt het teken zelf, niet alles.
  await page.goto("/beheer/aanvragen?q=%25");
  await expect(lijst).not.toContainText(run);

  // Detail.
  await zoek(page);
  await lijst
    .getByRole("link", { name: new RegExp(`Fleur Visser ${run}`) })
    .click();
  await expect(page).toHaveURL(`/beheer/aanvragen/${vloot.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(vloot.naam);
  await expect(page).toHaveTitle(/^Aanvraag /);
  const aanvraag = page.getByRole("region", { name: "Aanvraag" });
  await expect(aanvraag).toContainText("Aantal voertuigen");
  await expect(aanvraag).toContainText("4");
  await expect(aanvraag).toContainText("Lengte/hoogte-variant");
  await expect(aanvraag).toContainText("niet ingevuld");
  await expect(aanvraag).toContainText("Bel gerust tussen 9 en 5.");
  const contact = page.getByRole("region", { name: "Contact" });
  await expect(contact.getByRole("link", { name: /WhatsApp/ })).toHaveAttribute(
    "href",
    "https://wa.me/31612345678",
  );
  await expect(contact.getByRole("link", { name: "Bellen" })).toHaveAttribute(
    "href",
    "tel:+31612345678",
  );
  await expect(contact.getByRole("link", { name: "Mailen" })).toHaveAttribute(
    "href",
    /^mailto:fleur@voorbeeld\.test\?subject=/,
  );

  // Status wijzigen.
  await page
    .getByRole("combobox", { name: "Status" })
    .selectOption("in_behandeling");
  await page.getByRole("button", { name: "Status opslaan" }).click();
  await expect(page).toHaveURL(/melding=status-gewijzigd/);
  await expect(page.getByRole("status")).toHaveText("De status is gewijzigd.");
  const tijdlijn = page.getByRole("region", { name: "Tijdlijn" });
  await expect(tijdlijn).toContainText(
    "Status van Nieuw naar In behandeling, door Eva Eigenaar",
  );
  expect((await laatsteLog(vloot.id, "status_gewijzigd")).wie).toBe(
    eigenaar.id,
  );

  // Notitie: eerst leeg (de browser weigert al; de server ook).
  await page.getByLabel("Nieuwe notitie").fill("   ");
  await page
    .getByLabel("Nieuwe notitie")
    .evaluate((veld) => veld.removeAttribute("required"));
  await page.getByRole("button", { name: "Notitie toevoegen" }).click();
  await expect(page).toHaveURL(/melding=notitie-leeg/);
  await expect(page.locator("#tekst-fout")).toContainText(
    "Schrijf een notitie.",
  );
  await page
    .getByLabel("Nieuwe notitie")
    .fill("Gebeld: komt donderdag langs met de bus.");
  await page.getByRole("button", { name: "Notitie toevoegen" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Je notitie is toegevoegd.",
  );
  const notities = page.getByRole("region", { name: "Notities" });
  await expect(notities).toContainText(
    "Gebeld: komt donderdag langs met de bus.",
  );
  await expect(notities).toContainText("Eva Eigenaar");
  await expect(tijdlijn).toContainText("Notitie toegevoegd, door Eva Eigenaar");

  // Bijlage downloaden: een download met de oorspronkelijke naam.
  const download = page.waitForEvent("download");
  await page
    .getByRole("link", { name: /Logo ontwerp \(definitief\)\.pdf/ })
    .click();
  expect((await download).suggestedFilename()).toBe(vloot.bijlage);

  // Mislukte mail afhandelen: in Supabase en op schijf.
  expect(existsSync(path.join(vloot.map!, markering))).toBe(true);
  await page
    .getByRole("button", { name: "Mail als afgehandeld markeren" })
    .click();
  await expect(page.getByRole("status")).toHaveText(
    "De mislukte mail is afgehandeld.",
  );
  await expect(
    page.getByRole("region", { name: "Mail niet aangekomen" }),
  ).toHaveCount(0);
  await expect(tijdlijn).toContainText(
    "Mislukte mail afgehandeld, door Eva Eigenaar",
  );
  expect(existsSync(path.join(vloot.map!, markering))).toBe(false);
  expect(existsSync(path.join(vloot.map!, "aanvraag.json"))).toBe(true);
  expect((await laatsteLog(vloot.id, "mail_afgehandeld")).wie).toBe(
    eigenaar.id,
  );
});

test("statuswijziging op een verouderde pagina: geen stille overschrijving", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${losse.id}`);
  await page.getByRole("combobox", { name: "Status" }).selectOption("gewonnen");
  // Intussen wijzigt een collega de status.
  const { error } = await service
    .from("aanvragen")
    .update({ status: "verloren" })
    .eq("id", losse.id);
  expect(error).toBeNull();
  await page.getByRole("button", { name: "Status opslaan" }).click();
  await expect(page).toHaveURL(/melding=status-conflict/);
  await expect(fout(page)).toContainText(
    "Iemand anders heeft de status net gewijzigd",
  );
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue(
    "verloren",
  );
});

test("medewerker: status, notitie, spam markeren en vrijgeven", async ({
  page,
}) => {
  await logVolledigIn(page, medewerker);
  await page.goto(`/beheer/aanvragen/${gevel.id}`);
  await expect(page.getByRole("region", { name: "Aanvraag" })).toContainText(
    "Gewenste uitvoering",
  );
  await page
    .getByRole("combobox", { name: "Status" })
    .selectOption("offerte_verstuurd");
  await page.getByRole("button", { name: "Status opslaan" }).click();
  await expect(page.getByRole("status")).toHaveText("De status is gewijzigd.");
  await page.getByLabel("Nieuwe notitie").fill("Offerte gemaild als PDF.");
  await page.getByRole("button", { name: "Notitie toevoegen" }).click();
  await expect(page.getByRole("region", { name: "Notities" })).toContainText(
    "Mo Medewerker",
  );
  await page.getByRole("button", { name: "Markeren als spam" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "De aanvraag is gemarkeerd als spam.",
  );
  expect((await laatsteLog(gevel.id, "verdacht_gewijzigd")).wie).toBe(
    medewerker.id,
  );

  await page.goto(`/beheer/aanvragen/${spam.id}`);
  await page.getByRole("button", { name: "Geen spam: vrijgeven" }).click();
  await expect(page.getByRole("status")).toContainText(
    "De aanvraag is vrijgegeven",
  );
  // Medewerkers beheren geen beheerders.
  await page.goto("/beheer");
  await expect(page.getByRole("link", { name: "Beheerders" })).toHaveCount(0);
});

test("zonder sessie: lijst, detail en download gaan naar inloggen", async ({
  page,
}) => {
  for (const pad of [
    "/beheer/aanvragen",
    `/beheer/aanvragen/${vloot.id}`,
    `/beheer/aanvragen/${vloot.id}/bijlagen/00000000-0000-4000-8000-000000000000`,
  ]) {
    const antwoord = await page.goto(pad);
    await expect(page, pad).toHaveURL(/\/beheer\/inloggen(\?|$)/);
    expect(antwoord?.headers()["cache-control"]).toContain("no-store");
  }
});

test("een onbekende aanvraag: ongeldig nummer 404, onbekend nummer een nette pagina", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  for (const pad of [
    "/beheer/aanvragen/kort",
    "/beheer/aanvragen/geen.nummer.12345",
    "/beheer/aanvragen/kort/bijlagen/00000000-0000-4000-8000-000000000000",
  ]) {
    const antwoord = await page.goto(pad);
    expect(antwoord?.status(), pad).toBe(404);
    expect(antwoord?.headers()["cache-control"]).toContain("no-store");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Aanvraag niet gevonden",
    );
    await expect(
      page.getByRole("link", { name: "Naar de aanvragen" }),
    ).toHaveAttribute("href", "/beheer/aanvragen");
  }
  // Een geldig maar onbekend nummer: met Cache Components begint het
  // antwoord al met 200 (de shell); de pagina meldt het, met noindex.
  await page.goto("/beheer/aanvragen/bestaat-niet-12345");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Aanvraag niet gevonden",
  );
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
    "content",
    /noindex/,
  );
});

test("een notitieconcept blijft bewaard na herladen en verdwijnt na toevoegen", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${gevel.id}`);
  const veld = page.getByLabel("Nieuwe notitie");
  await veld.fill("Nog navragen: hoogte van de gevel.");
  await page.reload();
  await expect(veld).toHaveValue("Nog navragen: hoogte van de gevel.");
  // Een andere actie op de pagina laat het concept ook staan.
  await page.getByRole("button", { name: "Status opslaan" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await expect(veld).toHaveValue("Nog navragen: hoogte van de gevel.");
  await page.getByRole("button", { name: "Notitie toevoegen" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Je notitie is toegevoegd.",
  );
  await expect(veld).toHaveValue("");
  await page.reload();
  await expect(veld).toHaveValue("");
});

test("een concept is per beheerder, en uitloggen wist alle concepten", async ({
  page,
  context,
}) => {
  const concepten = () =>
    page.evaluate(() =>
      Object.keys(sessionStorage).filter((sleutel) =>
        sleutel.startsWith("beheer-notitie:"),
      ),
    );
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${losse.id}`);
  const veld = page.getByLabel("Nieuwe notitie");
  await veld.fill("Concept van de eigenaar.");
  expect(await concepten()).toEqual([
    `beheer-notitie:${eigenaar.id}:${losse.id}`,
  ]);

  // Een ander logt in hetzelfde tabblad in (sessie weg, opslag blijft).
  await context.clearCookies();
  await logVolledigIn(page, medewerker);
  await page.goto(`/beheer/aanvragen/${losse.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(veld).toHaveValue("");
  await veld.fill("Concept van de medewerker.");
  expect((await concepten()).sort()).toEqual(
    [
      `beheer-notitie:${eigenaar.id}:${losse.id}`,
      `beheer-notitie:${medewerker.id}:${losse.id}`,
    ].sort(),
  );

  // Uitloggen wist alle concepten in dit tabblad.
  await page.goto("/beheer");
  await page.getByRole("button", { name: "Uitloggen", exact: true }).click();
  await expect(page).toHaveURL("/beheer/inloggen?melding=uitgelogd");
  expect(await concepten()).toEqual([]);
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${losse.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(veld).toHaveValue("");
});

test.describe("zonder JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("filteren en een statuswijziging werken ook", async ({ page }) => {
    await logVolledigIn(page, eigenaar);
    await page.goto("/beheer/aanvragen");
    await page.getByRole("searchbox", { name: "Zoeken" }).fill(run);
    await page.locator("details summary", { hasText: "Filters" }).click();
    await page.getByRole("combobox", { name: "Spam" }).selectOption("alle");
    await page.getByRole("button", { name: "Filteren" }).click();
    await expect(page).toHaveURL(/spam=alle/);
    await page
      .getByRole("link", { name: new RegExp(`Kim Kramer ${run}`) })
      .click();
    await expect(page).toHaveURL(`/beheer/aanvragen/${losse.id}`);
    await page
      .getByRole("combobox", { name: "Status" })
      .selectOption("in_behandeling");
    await page.getByRole("button", { name: "Status opslaan" }).click();
    await expect(page).toHaveURL(
      `/beheer/aanvragen/${losse.id}?melding=status-gewijzigd`,
    );
    await expect(page.getByRole("status")).toHaveText(
      "De status is gewijzigd.",
    );
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue(
      "in_behandeling",
    );
  });
});
