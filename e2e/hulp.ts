/**
 * Accounts voor de end-to-end-tests, aangemaakt in de lokale Supabase (zie
 * doel.ts) met de geheime sleutel van de lokale stack.
 */
import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";

import {
  bekendeMails as bekendeMailsInMailpit,
  linkUitMail as linkUitMailpit,
} from "../tests/supabase/mailpit";
import { verwijderAccounts } from "../tests/supabase/opruimen";
import { lokaleSupabase } from "./doel";

export const wachtwoord = "Proef met 42 fietsen";

const supabase = lokaleSupabase();
const opties = { auth: { persistSession: false, autoRefreshToken: false } };

export const service: SupabaseClient = createClient(
  supabase.url,
  supabase.geheim,
  opties,
);

export interface Account {
  id: string;
  email: string;
  naam: string;
  /** De sleutel van de code-app, of undefined zonder code-app. */
  geheim: string | undefined;
}

const aangemaakt: string[] = [];

export function totpCode(geheim: string): string {
  return new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(geheim),
  }).generate();
}

/**
 * Een account met wachtwoord; met `codeApp` ook een bevestigde code-app, met
 * `rol` ook een rij in `beheerders` (gezet met de geheime sleutel, zoals de
 * eerste eigenaar in de README).
 */
export async function maakAccount(opties2: {
  naam: string;
  rol?: "eigenaar" | "medewerker";
  codeApp?: boolean;
}): Promise<Account> {
  const email = `e2e-${randomUUID()}@voorbeeld.test`;
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: wachtwoord,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("geen gebruiker");
  aangemaakt.push(data.user.id);

  let geheim: string | undefined;
  if (opties2.codeApp) {
    const client = createClient(supabase.url, supabase.publishable, opties);
    const inloggen = await client.auth.signInWithPassword({
      email,
      password: wachtwoord,
    });
    if (inloggen.error) throw inloggen.error;
    const inschrijving = await client.auth.mfa.enroll({ factorType: "totp" });
    if (inschrijving.error) throw inschrijving.error;
    geheim = inschrijving.data.totp.secret;
    const bevestiging = await client.auth.mfa.challengeAndVerify({
      factorId: inschrijving.data.id,
      code: totpCode(geheim),
    });
    if (bevestiging.error) throw bevestiging.error;
  }
  if (opties2.rol) {
    const { error: rijFout } = await service
      .from("beheerders")
      .insert({ user_id: data.user.id, naam: opties2.naam, rol: opties2.rol });
    if (rijFout) throw rijFout;
  }
  return { id: data.user.id, email, naam: opties2.naam, geheim };
}

/** Een account dat via de site is aangemaakt (uitnodiging), om op te ruimen. */
export function ruimOokOp(id: string) {
  aangemaakt.unshift(id);
}

/** Verwijdert de accounts van deze run, ook de eigenaar (opruimen.ts). */
export async function ruimAccountsOp() {
  await verwijderAccounts(supabase.db, aangemaakt.splice(0));
}

/** Inloggen met e-mail en wachtwoord op /beheer/inloggen. */
export async function vulInlog(page: Page, email: string, ww = wachtwoord) {
  await page.getByLabel("E-mailadres").fill(email);
  await page.getByLabel(/^Wachtwoord/).fill(ww);
  await page.getByRole("button", { name: "Inloggen" }).click();
}

/** Wachtwoord en code: volledig ingelogd, op de startpagina. */
export async function logVolledigIn(page: Page, account: Account) {
  await page.goto("/beheer/inloggen");
  await vulInlog(page, account.email);
  await expect(page).toHaveURL(/\/beheer\/mfa$/);
  await page.getByLabel("Code uit je code-app").fill(totpCode(account.geheim!));
  await page.getByRole("button", { name: "Controleren" }).click();
  await expect(page).toHaveURL(/\/beheer$/);
}

/** De mails die nu al aan dit adres zijn verstuurd (vóór de actie opvragen). */
export function bekendeMails(aan: string): Promise<ReadonlySet<string>> {
  return bekendeMailsInMailpit(supabase.mailpit, aan);
}

/** De link naar /beheer/bevestigen uit een nieuwe mail aan dit adres. */
export function linkUitMail(
  aan: string,
  bekend: ReadonlySet<string>,
): Promise<URL> {
  return linkUitMailpit(supabase.mailpit, aan, bekend);
}
