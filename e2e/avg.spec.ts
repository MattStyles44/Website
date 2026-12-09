/**
 * End-to-end: verwijderen op verzoek van de klant (AVG) en de
 * privacyverklaring. De eigenaar verwijdert een aanvraag vanaf de
 * detailpagina, met een bevestigingsstap; daarna is hij weg uit de lijst, de
 * map op schijf is weg en de vastgelegde maandcijfers zijn niet gedaald. Een
 * medewerker ziet de knop niet. /privacy toont de verklaring.
 * Zie playwright.config.ts.
 */
import { existsSync } from "node:fs";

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

const run = `avg${Date.now().toString(36)}`;

let eigenaar: Account;
/**
 * Een tweede eigenaar voor de test zonder vinkje: een code uit de code-app
 * werkt maar één keer, dus direct opnieuw inloggen met hetzelfde account
 * moet wachten op de volgende code (tot 30 seconden).
 */
let tweedeEigenaar: Account;
let medewerker: Account;
let klant: TestAanvraag;
let ander: TestAanvraag;

/** Vorige maand (JJJJ-MM-01) in Nederlandse tijd, en een moment daarin. */
function vorigeMaand(): { maand: string; moment: Date } {
  const delen = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const jaar = Number(delen.find((d) => d.type === "year")?.value);
  const nummer = Number(delen.find((d) => d.type === "month")?.value);
  const eerste = new Date(Date.UTC(jaar, nummer - 2, 1));
  return {
    maand: eerste.toISOString().slice(0, 10),
    moment: new Date(Date.UTC(jaar, nummer - 2, 12, 10)),
  };
}

const vorige = vorigeMaand();

test.beforeAll(async () => {
  eigenaar = await maakAccount({
    naam: "Eva Eigenaar",
    rol: "eigenaar",
    codeApp: true,
  });
  tweedeEigenaar = await maakAccount({
    naam: "Erik Eigenaar",
    rol: "eigenaar",
    codeApp: true,
  });
  medewerker = await maakAccount({
    naam: "Mo Medewerker",
    rol: "medewerker",
    codeApp: true,
  });
  klant = await zetAanvraag({
    naam: `Iris Jansen ${run}`,
    plaats: "Assen",
    opSchijf: true,
    ontvangen: vorige.moment,
  });
  ander = await zetAanvraag({ naam: `Tom Bakker ${run}`, plaats: "Leek" });
  const { error } = await service.from("maandcijfers").upsert({
    maand: vorige.maand,
    aanvragen: 17,
    grote_klussen: 3,
    spam: 1,
    gewonnen: 2,
    verloren: 1,
    open: 14,
    reactie_op_tijd: 9,
    reactie_beoordeeld: 10,
    per_categorie: { voertuigreclame: 17 },
    klikken: {},
  });
  if (error) throw error;
});

test.afterAll(async () => {
  await ruimAanvragenOp();
  await ruimAccountsOp();
  await verwijderMaandcijfers(lokaleSupabase().db, [vorige.maand]);
});

test("eigenaar verwijdert een aanvraag op verzoek, met bevestiging", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page.goto(`/beheer/aanvragen/${klant.id}`);
  await page.getByRole("link", { name: "Aanvraag verwijderen…" }).click();
  await expect(page).toHaveURL(/\?verwijderen=bevestigen/);
  const formulier = page.getByRole("form", {
    name: "Aanvraag verwijderen op verzoek van de klant",
  });
  await expect(formulier).toContainText("niet terug te draaien");

  // Annuleren laat alles staan.
  await formulier.getByRole("link", { name: "Annuleren" }).click();
  await expect(page).toHaveURL(new RegExp(`/beheer/aanvragen/${klant.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Iris Jansen",
  );

  await page.getByRole("link", { name: "Aanvraag verwijderen…" }).click();
  await formulier.getByLabel(/De klant heeft gevraagd om verwijdering/).check();
  await formulier
    .getByRole("button", { name: "Definitief verwijderen" })
    .click();

  await expect(page).toHaveURL(
    /\/beheer\/aanvragen\?melding=aanvraag-verwijderd$/,
  );
  await expect(page.locator("main").getByRole("status")).toContainText(
    "De aanvraag is verwijderd",
  );
  await page.goto(`/beheer/aanvragen?q=${run}`);
  await expect(page.getByText(`Tom Bakker ${run}`)).toBeVisible();
  await expect(page.getByText(`Iris Jansen ${run}`)).toHaveCount(0);

  // De kopie op schijf en het bestand in de opslag zijn weg.
  expect(klant.map && existsSync(klant.map)).toBe(false);
  const { data: bestanden } = await service.storage
    .from("bijlagen")
    .list(klant.id);
  expect(bestanden ?? []).toEqual([]);

  // De vastgelegde maand is niet gedaald (en nu bevroren).
  const { data: maand } = await service
    .from("maandcijfers")
    .select("aanvragen")
    .eq("maand", vorige.maand)
    .single();
  expect(maand?.aanvragen).toBe(17);
});

test("zonder vinkje stuurt de server terug naar de bevestiging", async ({
  page,
}) => {
  await logVolledigIn(page, tweedeEigenaar);
  await page.goto(`/beheer/aanvragen/${ander.id}?verwijderen=bevestigen`);
  const formulier = page.getByRole("form", {
    name: "Aanvraag verwijderen op verzoek van de klant",
  });
  // De browser houdt het tegen (verplicht vinkje); haal dat weg om de
  // controle van de server te zien.
  await formulier
    .getByLabel(/De klant heeft gevraagd om verwijdering/)
    .evaluate((veld) => veld.removeAttribute("required"));
  await formulier
    .getByRole("button", { name: "Definitief verwijderen" })
    .click();
  await expect(page).toHaveURL(/melding=avg-bevestig/);
  await expect(formulier.getByText(/^Vink aan dat de klant/)).toBeVisible();
  await expect(
    formulier.getByLabel(/De klant heeft gevraagd om verwijdering/),
  ).toHaveAttribute("aria-invalid", "true");
  const { data } = await service
    .from("aanvragen")
    .select("id")
    .eq("id", ander.id);
  expect(data).toHaveLength(1);
});

test("een medewerker ziet de knop niet", async ({ page }) => {
  await logVolledigIn(page, medewerker);
  await page.goto(`/beheer/aanvragen/${ander.id}?verwijderen=bevestigen`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Tom Bakker",
  );
  await expect(
    page.getByRole("link", { name: "Aanvraag verwijderen…" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Definitief verwijderen" }),
  ).toHaveCount(0);
});

test("/privacy toont de privacyverklaring", async ({ page }) => {
  await page.goto("/privacy");
  await expect(
    page.getByRole("heading", { level: 1, name: "Privacyverklaring" }),
  ).toBeVisible();
  await expect(page.getByText("Laatst bijgewerkt op")).toBeVisible();
  await expect(page.getByText("KvK-nummer: 42173927")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Hoe lang we ze bewaren" }),
  ).toBeVisible();
  await expect(page.getByText(/Supabase \(servers in Frankfurt/)).toBeVisible();
});
