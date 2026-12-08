/**
 * End-to-end: inloggen op /beheer met wachtwoord en code-app, de rollen, en
 * een uitnodiging van mail tot eerste keer inloggen. Zie playwright.config.ts.
 */
import { expect, test, type Page } from "@playwright/test";

import {
  bekendeMails,
  fouteTotpCode,
  linkUitMail,
  logVolledigIn,
  maakAccount,
  ruimAccountsOp,
  ruimOokOp,
  service,
  totpCode,
  vulInlog,
  type Account,
} from "./hulp";

/**
 * De foutmelding boven het formulier. Alleen in <main>: de route-melder van
 * Next.js (ook role="alert") leest de nieuwe titel voor, die na een fout met
 * "Fout:" begint.
 */
function fout(page: Page) {
  return page.locator("main").getByRole("alert");
}

let eigenaar: Account;
let medewerker: Account;
let geenBeheerder: Account;
let zonderCodeApp: Account;
let zonderCodeAppZonderJs: Account;
let vergeetachtig: Account;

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
  geenBeheerder = await maakAccount({ naam: "Niet Beheerder", codeApp: true });
  zonderCodeApp = await maakAccount({ naam: "Nina Nieuw", rol: "medewerker" });
  vergeetachtig = await maakAccount({
    naam: "Vera Vergeten",
    rol: "medewerker",
    codeApp: true,
  });
  zonderCodeAppZonderJs = await maakAccount({
    naam: "Kees Kaal",
    rol: "medewerker",
  });
});

test.afterAll(async () => {
  await ruimAccountsOp();
});

test("zonder sessie: elke beheerpagina gaat naar inloggen, die niet wordt geïndexeerd", async ({
  page,
}) => {
  for (const pad of [
    "/beheer",
    "/beheer/beheerders",
    "/beheer/mfa",
    "/beheer/wachtwoord",
  ]) {
    const antwoord = await page.goto(pad);
    await expect(page, pad).toHaveURL(/\/beheer\/inloggen(\?|$)/);
    expect(antwoord?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  }
  await page.goto("/beheer/beheerders");
  await expect(page).toHaveURL(
    "/beheer/inloggen?volgende=%2Fbeheer%2Fbeheerders",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inloggen");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
});

test("eigenaar: wachtwoord, code, startpagina, beheerders en uitloggen", async ({
  page,
  context,
}) => {
  await page.goto("/beheer/beheerders");
  await vulInlog(page, eigenaar.email);
  await expect(page).toHaveURL("/beheer/mfa?volgende=%2Fbeheer%2Fbeheerders");
  // Met alleen het wachtwoord nog geen toegang.
  await page.goto("/beheer");
  await expect(page).toHaveURL(/\/beheer\/mfa$/);

  await page
    .getByLabel("Code uit je code-app")
    .fill(await totpCode(eigenaar.geheim!));
  await page.getByRole("button", { name: "Controleren" }).click();
  await expect(page).toHaveURL(/\/beheer$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Welkom, Eva Eigenaar",
  );
  await expect(page.getByText(eigenaar.email)).toBeVisible();
  await expect(page.getByText("Eigenaar", { exact: true })).toBeVisible();

  // De sessiecookies: httpOnly, sameSite lax, alleen voor /beheer.
  const cookies = (await context.cookies()).filter((c) =>
    c.name.startsWith("beheer-sessie"),
  );
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) {
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: "Lax",
      path: "/beheer",
    });
  }

  await page.getByRole("link", { name: "Beheerders" }).click();
  await expect(page).toHaveURL(/\/beheer\/beheerders$/);
  await expect(page.getByText("Eva Eigenaar (jij)")).toBeVisible();
  await expect(page.getByText("Mo Medewerker", { exact: true })).toBeVisible();

  await page.goto("/beheer");
  await page.getByRole("button", { name: "Uitloggen", exact: true }).click();
  await expect(page).toHaveURL("/beheer/inloggen?melding=uitgelogd");
  await expect(page.getByRole("status")).toHaveText("Je bent uitgelogd.");
  await page.goto("/beheer");
  await expect(page).toHaveURL(/\/beheer\/inloggen$/);
});

test("eigenaar die zichzelf degradeert, moet eerst aanvinken", async ({
  page,
}) => {
  await logVolledigIn(page, eigenaar);
  await page.goto("/beheer/beheerders");
  const eigenRol = page.locator("form", {
    has: page.getByRole("group", { name: "Je eigen rol" }),
  });
  await eigenRol
    .getByLabel(`Rol van ${eigenaar.naam}`)
    .selectOption("medewerker");
  // Het vinkje is niet verplicht in de browser; de server weigert zonder.
  await eigenRol.getByRole("button", { name: "Rol opslaan" }).click();
  await expect(page).toHaveURL(/melding=bevestig-eigen-wijziging/);
  await expect(fout(page)).toContainText("Je wijzigt je eigen account");
  // Nog steeds eigenaar.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Beheerders",
  );
  // Deactiveren van jezelf: het vinkje is verplicht (browser), vóór de knop.
  const eigenActief = page.locator("form", {
    has: page.getByRole("group", { name: "Je eigen account deactiveren" }),
  });
  await expect(eigenActief.getByRole("checkbox")).toHaveAttribute(
    "required",
    "",
  );
});

test("medewerker: wel de start, niet de beheerders", async ({ page }) => {
  await logVolledigIn(page, medewerker);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Welkom, Mo Medewerker",
  );
  await expect(page.getByRole("link", { name: "Beheerders" })).toHaveCount(0);

  await page.goto("/beheer/beheerders");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Alleen voor eigenaren",
  );
  await expect(page.getByText("Eva Eigenaar")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Uitnodiging versturen" }),
  ).toHaveCount(0);
});

test("geen beheerder: na de code een weigerpagina zonder gegevens", async ({
  page,
}) => {
  await logVolledigIn(page, geenBeheerder);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Geen toegang",
  );
  await expect(page.getByText("Hier komen de offerteaanvragen")).toHaveCount(0);
  await page.getByRole("button", { name: "Uitloggen" }).click();
  await expect(page).toHaveURL("/beheer/inloggen?melding=uitgelogd");
});

test("dezelfde melding bij een onbekend adres en een fout wachtwoord", async ({
  page,
}) => {
  await page.goto("/beheer/inloggen");
  await vulInlog(page, "bestaat-niet@voorbeeld.test");
  const melding = fout(page);
  await expect(melding).toContainText("Inloggen lukte niet");
  const onbekend = await melding.innerText();

  await vulInlog(page, medewerker.email, "Fout wachtwoord 123");
  await expect(melding).toContainText("Inloggen lukte niet");
  expect(await melding.innerText()).toBe(onbekend);
  await expect(page).toHaveURL(/\/beheer\/inloggen\?melding=inloggen-mislukt$/);
});

test("eerste keer: met alleen een wachtwoord eerst een mail-link, dan de code-app koppelen", async ({
  page,
  baseURL,
}) => {
  await page.goto("/beheer/inloggen");
  await vulInlog(page, zonderCodeApp.email);
  await expect(page).toHaveURL(/\/beheer\/mfa$/);
  // Een (uitgelekt) wachtwoord alleen is niet genoeg om een code-app te koppelen.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Eerst een link uit je mail",
  );
  await expect(
    page.getByRole("button", { name: "Code-app koppelen" }),
  ).toHaveCount(0);

  await page.getByRole("link", { name: "Link aanvragen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Wachtwoord vergeten",
  );
  const bekend = await bekendeMails(zonderCodeApp.email);
  await page.getByLabel("E-mailadres").fill(zonderCodeApp.email);
  await page.getByRole("button", { name: "Stuur een link" }).click();
  const mail = await linkUitMail(zonderCodeApp.email, bekend);
  await page.goto(
    new URL(`${mail.pathname}${mail.search}`, baseURL).toString(),
  );
  await expect(page.getByText(zonderCodeApp.email)).toBeVisible();
  await page.getByRole("button", { name: "Verder" }).click();
  await expect(page).toHaveURL(/\/beheer\/wachtwoord$/);
  await page.getByLabel("Nieuw wachtwoord").fill("Nina haar 12 nieuwe tegels");
  await page
    .getByLabel("Herhaal je nieuwe wachtwoord")
    .fill("Nina haar 12 nieuwe tegels");
  await page.getByRole("button", { name: "Wachtwoord opslaan" }).click();
  await expect(page).toHaveURL(/\/beheer\/mfa$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Code-app koppelen",
  );
  await page.getByRole("button", { name: "Code-app koppelen" }).click();

  const qr = page.getByRole("img", { name: /QR-code/ });
  await expect(qr).toBeVisible();
  expect(await qr.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  const geheim = (await page.locator("code").innerText()).trim();

  // Eerst een foute code: het formulier blijft staan, met de QR-code en de
  // fout bij het veld.
  await page.getByLabel("Code uit je code-app").fill(fouteTotpCode(geheim));
  await page.getByRole("button", { name: "Koppelen bevestigen" }).click();
  await expect(fout(page)).toContainText("Niet alles is goed ingevuld");
  await expect(page.locator("#code-fout")).toContainText("klopt niet");
  await expect(page).toHaveTitle(/^Fout: /);
  await expect(page.getByLabel("Code uit je code-app")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(qr).toBeVisible();

  await page.getByLabel("Code uit je code-app").fill(await totpCode(geheim));
  await page.getByRole("button", { name: "Koppelen bevestigen" }).click();
  await expect(page).toHaveURL(/\/beheer$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Welkom, Nina Nieuw",
  );
});

test.describe("zonder JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("inloggen met wachtwoord en code werkt ook", async ({ page }) => {
    await page.goto("/beheer/inloggen");
    await vulInlog(page, medewerker.email);
    await expect(page).toHaveURL(/\/beheer\/mfa$/);
    await page
      .getByLabel("Code uit je code-app")
      .fill(fouteTotpCode(medewerker.geheim!));
    await page.getByRole("button", { name: "Controleren" }).click();
    await expect(fout(page)).toContainText("Niet alles is goed ingevuld");
    await expect(page.locator("#code-fout")).toContainText("klopt niet");
    await expect(page).toHaveURL(/melding=code-onjuist/);
    await page
      .getByLabel("Code uit je code-app")
      .fill(await totpCode(medewerker.geheim!));
    await page.getByRole("button", { name: "Controleren" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Welkom, Mo Medewerker",
    );
  });

  test("een code-app koppelen (na de mail-link) werkt ook", async ({
    page,
    baseURL,
  }) => {
    const bekend = await bekendeMails(zonderCodeAppZonderJs.email);
    await page.goto("/beheer/wachtwoord-vergeten");
    await page.getByLabel("E-mailadres").fill(zonderCodeAppZonderJs.email);
    await page.getByRole("button", { name: "Stuur een link" }).click();
    const mail = await linkUitMail(zonderCodeAppZonderJs.email, bekend);
    await page.goto(
      new URL(`${mail.pathname}${mail.search}`, baseURL).toString(),
    );
    await page.getByRole("button", { name: "Verder" }).click();
    await expect(page).toHaveURL(/\/beheer\/wachtwoord$/);
    await page.goto("/beheer/mfa");
    await page.getByRole("button", { name: "Code-app koppelen" }).click();
    await expect(page.getByRole("img", { name: /QR-code/ })).toBeVisible();
    const geheim = (await page.locator("code").innerText()).trim();
    await page.getByLabel("Code uit je code-app").fill(fouteTotpCode(geheim));
    await page.getByRole("button", { name: "Koppelen bevestigen" }).click();
    await expect(fout(page)).toContainText("Niet alles is goed ingevuld");
    await expect(page.locator("#code-fout")).toContainText("klopt niet");
    // Dezelfde sleutel blijft staan.
    expect((await page.locator("code").innerText()).trim()).toBe(geheim);
    await page.getByLabel("Code uit je code-app").fill(await totpCode(geheim));
    await page.getByRole("button", { name: "Koppelen bevestigen" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Welkom, Kees Kaal",
    );
  });
});

test("uitnodiging: van mail tot eerste keer inloggen", async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `e2e-uitnodiging-${Date.now()}@voorbeeld.test`;
  await logVolledigIn(page, eigenaar);
  await page.goto("/beheer/beheerders");
  const formulier = page.locator("form", {
    has: page.getByRole("button", { name: "Uitnodiging versturen" }),
  });
  const bekend = await bekendeMails(email);
  await formulier.getByLabel("Naam").fill("Ugo Uitgenodigd");
  await formulier.getByLabel("E-mailadres").fill(email);
  await formulier
    .getByRole("button", { name: "Uitnodiging versturen" })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "De uitnodiging is verstuurd",
  );
  await expect(
    page.getByText("Ugo Uitgenodigd", { exact: true }),
  ).toBeVisible();

  const { data } = await service
    .from("beheerders")
    .select("user_id")
    .eq("naam", "Ugo Uitgenodigd");
  for (const rij of data ?? []) ruimOokOp(rij.user_id as string);
  const logregel = await service
    .from("logboek")
    .select("wie")
    .eq("actie", "beheerder_toegevoegd")
    .contains("details", { beheerder: data?.[0]?.user_id })
    .single();
  expect(logregel.data?.wie).toBe(eigenaar.id);

  // De link uit de mail (in de lokale config wijst die naar localhost:3000).
  const mail = await linkUitMail(email, bekend);
  const link = new URL(`${mail.pathname}${mail.search}`, baseURL);

  // In de browser van de eigenaar: de pagina noemt het adres van de link en
  // waarschuwt dat er al iemand anders is ingelogd (login-CSRF).
  await page.goto(link.toString());
  await expect(page.getByText(email).first()).toBeVisible();
  await expect(fout(page)).toContainText(
    `Je bent in deze browser nu ingelogd als ${eigenaar.email}`,
  );
  const nieuw = await browser.newContext();
  const tab = await nieuw.newPage();
  await tab.goto(link.toString());
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText(
    "Uitnodiging accepteren",
  );
  await tab.getByRole("button", { name: "Verder" }).click();
  await expect(tab).toHaveURL(/\/beheer\/wachtwoord$/);

  await tab.getByLabel("Nieuw wachtwoord").fill("kort");
  await tab.getByLabel("Herhaal je nieuwe wachtwoord").fill("kort");
  await tab.getByRole("button", { name: "Wachtwoord opslaan" }).click();
  await expect(fout(tab)).toContainText("Niet alles is goed ingevuld");
  await expect(tab.locator("#wachtwoord-fout")).toContainText(
    "voldoet niet aan de eisen",
  );
  await expect(tab.getByLabel("Nieuw wachtwoord")).toHaveAttribute(
    "aria-describedby",
    /wachtwoord-fout/,
  );
  await expect(tab.getByLabel("Nieuw wachtwoord")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await tab.getByLabel("Nieuw wachtwoord").fill("Ugo zijn eerste 7 tegels");
  await tab
    .getByLabel("Herhaal je nieuwe wachtwoord")
    .fill("Ugo zijn eerste 7 tegels");
  await tab.getByRole("button", { name: "Wachtwoord opslaan" }).click();
  await expect(tab).toHaveURL(/\/beheer\/mfa$/);

  await tab.getByRole("button", { name: "Code-app koppelen" }).click();
  const geheim = (await tab.locator("code").innerText()).trim();
  await tab.getByLabel("Code uit je code-app").fill(await totpCode(geheim));
  await tab.getByRole("button", { name: "Koppelen bevestigen" }).click();
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText(
    "Welkom, Ugo Uitgenodigd",
  );

  // De link werkt maar één keer.
  const tweede = await browser.newContext();
  const tab2 = await tweede.newPage();
  await tab2.goto(link.toString());
  await tab2.getByRole("button", { name: "Verder" }).click();
  await expect(tab2).toHaveURL("/beheer/inloggen?melding=link-ongeldig");
  await nieuw.close();
  await tweede.close();
});

test("wachtwoord vergeten: dezelfde melding, en de link vraagt eerst de code", async ({
  page,
  baseURL,
}) => {
  await page.goto("/beheer/wachtwoord-vergeten");
  await page.getByLabel("E-mailadres").fill("bestaat-niet@voorbeeld.test");
  await page.getByRole("button", { name: "Stuur een link" }).click();
  const onbekend = await page.getByRole("status").innerText();

  const bekend = await bekendeMails(vergeetachtig.email);
  await page.goto("/beheer/wachtwoord-vergeten");
  await page.getByLabel("E-mailadres").fill(vergeetachtig.email);
  await page.getByRole("button", { name: "Stuur een link" }).click();
  await expect(page.getByRole("status")).toHaveText(onbekend);

  const mail = await linkUitMail(vergeetachtig.email, bekend);
  expect(mail.searchParams.get("type")).toBe("recovery");
  await page.goto(
    new URL(`${mail.pathname}${mail.search}`, baseURL).toString(),
  );
  await page.getByRole("button", { name: "Verder" }).click();
  // Een herstel-link alleen is niet genoeg: eerst de code.
  await expect(page).toHaveURL("/beheer/mfa?volgende=%2Fbeheer%2Fwachtwoord");
  await page
    .getByLabel("Code uit je code-app")
    .fill(await totpCode(vergeetachtig.geheim!));
  await page.getByRole("button", { name: "Controleren" }).click();
  await expect(page).toHaveURL(/\/beheer\/wachtwoord$/);
  await page.getByLabel("Nieuw wachtwoord").fill("Vera haar nieuwe 9 stoelen");
  await page
    .getByLabel("Herhaal je nieuwe wachtwoord")
    .fill("Vera haar nieuwe 9 stoelen");
  await page.getByRole("button", { name: "Wachtwoord opslaan" }).click();
  await expect(page).toHaveURL("/beheer?melding=wachtwoord-gewijzigd");
  await expect(page.getByRole("status")).toHaveText(
    "Je nieuwe wachtwoord is opgeslagen.",
  );
});

test("de route handler voor mail-links weigert een POST van een andere site", async ({
  request,
}) => {
  const antwoord = await request.post("/beheer/bevestigen/controle", {
    form: { token_hash: "a".repeat(56), type: "invite" },
    headers: { origin: "https://kwaadaardig.example" },
    maxRedirects: 0,
  });
  expect(antwoord.status()).toBe(403);
});
