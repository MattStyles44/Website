/**
 * End-to-end: de handleiding op /beheer/hulp. Zonder inloggen naar het
 * inlogscherm; ingelogd (eigenaar en medewerker) via de navigatie, met alle
 * onderwerpen, de inhoudsopgave en no-store. Zie playwright.config.ts.
 */
import { expect, test } from "@playwright/test";

import { beheerHulp } from "../src/content/beheer-hulp";
import {
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
  type Account,
} from "./hulp";

let eigenaar: Account;
let medewerker: Account;

test.beforeAll(async () => {
  eigenaar = await maakAccount({
    naam: "Hanna Hulp",
    rol: "eigenaar",
    codeApp: true,
  });
  medewerker = await maakAccount({
    naam: "Mees Medewerker",
    rol: "medewerker",
    codeApp: true,
  });
});

test.afterAll(async () => {
  await ruimAccountsOp();
});

test("zonder inloggen: naar het inlogscherm, nooit in een cache", async ({
  page,
}) => {
  const antwoord = await page.request.get("/beheer/hulp", {
    maxRedirects: 0,
  });
  expect(antwoord.status()).toBe(307);
  expect(antwoord.headers()["location"]).toMatch(/\/beheer\/inloggen/);
  expect(antwoord.headers()["cache-control"]).toBe("private, no-store");
});

for (const rol of ["eigenaar", "medewerker"] as const) {
  test(`als ${rol}: de handleiding via de navigatie`, async ({ page }) => {
    await logVolledigIn(page, rol === "eigenaar" ? eigenaar : medewerker);
    await page
      .getByRole("navigation", { name: "Beheer" })
      .getByRole("link", { name: "Hulp" })
      .click();
    await expect(page).toHaveURL(/\/beheer\/hulp$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hulp");
    await expect(page).toHaveTitle(/^Hulp \| Beheer SignUp Reclame$/);
    await expect(
      page
        .getByRole("navigation", { name: "Beheer" })
        .getByRole("link", { name: "Hulp" }),
    ).toHaveAttribute("aria-current", "page");

    for (const onderdeel of beheerHulp.onderdelen) {
      await expect(
        page.getByRole("heading", { level: 2, name: onderdeel.titel }),
      ).toBeVisible();
    }
    await expect(page.getByText("Alleen voor een eigenaar")).toHaveCount(2);

    // De inhoudsopgave springt naar het onderwerp.
    await page
      .getByRole("navigation", { name: "Inhoud van de hulp" })
      .getByRole("link", { name: "Mail niet aangekomen" })
      .click();
    await expect(page).toHaveURL(/#mislukte-mail$/);

    const antwoord = await page.request.get("/beheer/hulp");
    expect(antwoord.status()).toBe(200);
    expect(antwoord.headers()["cache-control"]).toBe("private, no-store");
    expect(antwoord.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  });
}
