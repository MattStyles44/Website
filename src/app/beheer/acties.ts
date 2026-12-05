"use server";

/**
 * Server Actions van het inloggen in /beheer. Elke actie controleert zelf de
 * invoer (zod) en de sessie; de proxy is niet de enige poort. Next.js
 * controleert bij Server Actions de Origin (CSRF).
 *
 * Elke actie stuurt daarna door (Post/Redirect/Get), met een vaste
 * meldingscode (src/lib/beheer/meldingen.ts). Zo werkt alles ook zonder
 * JavaScript. Meldingen verraden nooit of een e-mailadres bestaat.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { env } from "@/env";
import { koppelCookie } from "@/lib/beheer/beveiliging";
import {
  codeLimiet,
  herstelLimiet,
  inlogLimiet,
  maximaleMislukteCodes,
  meldNaMislukteCodes,
} from "@/lib/beheer/limieten";
import { metMelding, type MeldingCode } from "@/lib/beheer/meldingen";
import { beheerPaden, metVolgende, veiligVolgende } from "@/lib/beheer/paden";
import { codeAppNaam } from "@/lib/beheer/qr";
import {
  codeSchema,
  herstelSchema,
  inlogSchema,
  leesKoppeling,
  leesVelden,
  wachtwoordSchema,
} from "@/lib/beheer/schemas";
import { actieSessie } from "@/lib/beheer/sessie";
import {
  authInstellingen,
  maakLosseAuthClient,
  maakSessieClient,
} from "@/lib/beheer/supabase";
import {
  besluitVoorPad,
  magCodeAppKoppelen,
  type Sessie,
} from "@/lib/beheer/toegang";
import { stuurCodeWaarschuwing } from "@/lib/beheer/waarschuwing";
import { bezoekerIp } from "@/lib/offerte/ip";

const productie = env.NODE_ENV === "production";

async function ip(): Promise<string | undefined> {
  return bezoekerIp(await headers(), env.IP_HEADER);
}

function volgendeUit(formData: FormData): string | undefined {
  return veiligVolgende(formData.get("volgende"));
}

/** Terug naar de code-app met een melding (en het doel erna). */
function terugNaarMfa(code: MeldingCode, formData: FormData): never {
  redirect(metMelding(beheerPaden.mfa, code, volgendeUit(formData)));
}

/** Stap 1: e-mail en wachtwoord. Daarna altijd naar de code-app (aal2). */
export async function inloggen(formData: FormData): Promise<void> {
  const volgende = volgendeUit(formData);
  const terug: (code: MeldingCode) => never = (code) =>
    redirect(metMelding(beheerPaden.inloggen, code, volgende));

  const instellingen = authInstellingen();
  if (instellingen === undefined) terug("niet-ingesteld");

  const invoer = inlogSchema.safeParse(
    leesVelden(formData, ["email", "wachtwoord"]),
  );
  if (!invoer.success) terug("inloggen-mislukt");
  const limiet = { ip: await ip(), sleutel: invoer.data.email };
  // Reserveren vóór de volgende await: gelijktijdige verzoeken tellen mee.
  const reservering = inlogLimiet.reserveer(limiet, Date.now());
  if (reservering === undefined) terug("te-vaak");

  const client = await maakSessieClient(instellingen);
  const { error } = await client.auth.signInWithPassword({
    email: invoer.data.email,
    password: invoer.data.wachtwoord,
  });
  // Ook bij een onbekend adres of een uitgeschakeld account: dezelfde melding.
  if (error) terug(error.status === 429 ? "te-vaak" : "inloggen-mislukt");
  reservering.geslaagd();

  // Bewust niet in `beheerders` kijken: met alleen een wachtwoord (aal1)
  // geeft de database daar niets prijs. Eerst de code-app.
  redirect(metVolgende(beheerPaden.mfa, volgende));
}

/** Stap 2 (al gekoppeld): de code uit de code-app. */
export async function controleerCode(formData: FormData): Promise<void> {
  const toegang = await actieSessie();
  if (toegang === undefined) redirect(beheerPaden.inloggen);
  const { client, sessie } = toegang;
  const besluit = besluitVoorPad(beheerPaden.mfa, sessie);
  if (besluit.soort === "naar") redirect(besluit.pad);
  if (sessie === null) redirect(beheerPaden.inloggen);

  const code = codeSchema.safeParse(formData.get("code") ?? undefined);
  if (!code.success) terugNaarMfa("code-vorm", formData);
  const limiet = { ip: await ip(), sleutel: sessie.gebruikerId };
  // Reserveren vóór de volgende await: gelijktijdige verzoeken tellen mee.
  const reservering = codeLimiet.reserveer(limiet, Date.now());
  if (reservering === undefined) terugNaarMfa("te-vaak", formData);

  // De duurzame teller in de database (overleeft een herstart van de site).
  // Fail-closed: kan de teller niet worden gelezen, dan geen poging.
  const { data: eerder, error: tellerFout } = await client.rpc(
    "aantal_mislukte_codes",
  );
  if (tellerFout || typeof eerder !== "number") {
    console.error(
      `Beheer: teller van mislukte codes lezen mislukte (${tellerFout?.message ?? "geen getal"}); code geweigerd.`,
    );
    terugNaarMfa("te-vaak", formData);
  }
  if (eerder >= maximaleMislukteCodes) terugNaarMfa("te-vaak", formData);

  // Nooit een factor-id uit het formulier: alleen de eigen, bevestigde code-app.
  const { data: factoren } = await client.auth.mfa.listFactors();
  const factor = factoren?.totp.find((f) => f.status === "verified");
  if (factor === undefined) redirect(beheerPaden.mfa);

  const { error } = await client.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: code.data,
  });
  if (error) {
    await naMislukteCode(client, sessie, error.status === 429);
    terugNaarMfa(error.status === 429 ? "te-vaak" : "code-onjuist", formData);
  }
  reservering.geslaagd();
  // Nu aal2: de teller mag leeg.
  await client.rpc("wis_mislukte_codes");
  redirect(volgendeUit(formData) ?? beheerPaden.start);
}

/**
 * Na een mislukte code: duurzaam tellen (registreer_mislukte_code); lukt dat
 * niet, dan fail-closed "te vaak" (de fout komt in het log). Vanaf
 * `meldNaMislukteCodes` binnen een uur wordt de sessie (op alle apparaten)
 * afgemeld; precies bij die grens krijgt de beheerder ook een mail, zodat hij
 * weet dat iemand met zijn wachtwoord codes probeert.
 */
async function naMislukteCode(
  client: SupabaseClient,
  sessie: Sessie,
  limietVanSupabase: boolean,
): Promise<void> {
  if (limietVanSupabase) return;
  const { data: aantal, error } = await client.rpc("registreer_mislukte_code");
  if (error || typeof aantal !== "number") {
    console.error(
      `Beheer: mislukte code vastleggen mislukte (${error?.message ?? "geen getal"}); verdere pogingen geweigerd.`,
    );
    redirect(metMelding(beheerPaden.mfa, "te-vaak"));
  }
  if (aantal < meldNaMislukteCodes) return;
  const email = sessie.email;
  if (aantal === meldNaMislukteCodes && email !== undefined) {
    after(() => stuurCodeWaarschuwing(email));
  }
  await client.auth.signOut({ scope: "global" });
  redirect(metMelding(beheerPaden.inloggen, "code-geblokkeerd"));
}

/**
 * Stap 2 (eerste keer), deel 1: een code-app koppelen. Supabase maakt de
 * sleutel; die gaat voor tien minuten in een httpOnly-cookie (alleen voor
 * /beheer/mfa), zodat de pagina de QR-code kan tonen, ook zonder JavaScript
 * en na een foute code. Na het koppelen verdwijnt de cookie.
 */
export async function startKoppeling(formData: FormData): Promise<void> {
  const toegang = await actieSessie();
  if (toegang === undefined) redirect(beheerPaden.inloggen);
  const { client, sessie } = toegang;
  if (sessie === null) redirect(beheerPaden.inloggen);
  if (sessie.aal === "aal2" || sessie.heeftCodeApp) redirect(beheerPaden.mfa);
  // Een eerste code-app alleen na een mail-link (zie magCodeAppKoppelen).
  if (!magCodeAppKoppelen(sessie)) redirect(beheerPaden.mfa);

  // Halve koppelingen van eerder (QR-code getoond, nooit bevestigd) opruimen.
  const { data: factoren } = await client.auth.mfa.listFactors();
  for (const factor of factoren?.all ?? []) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await client.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await client.auth.mfa.enroll({
    factorType: "totp",
    issuer: codeAppNaam,
  });
  if (error) {
    console.error(`Beheer: code-app koppelen mislukte (${error.message}).`);
    terugNaarMfa("koppelen-mislukt", formData);
  }
  const { name, ...opties } = koppelCookie(productie);
  (await cookies()).set(
    name,
    JSON.stringify({ factor: data.id, geheim: data.totp.secret }),
    opties,
  );
  redirect(metVolgende(beheerPaden.mfa, volgendeUit(formData)));
}

/** Stap 2 (eerste keer), deel 2: de eerste code bevestigt de koppeling. */
export async function bevestigKoppeling(formData: FormData): Promise<void> {
  const toegang = await actieSessie();
  if (toegang === undefined) redirect(beheerPaden.inloggen);
  const { client, sessie } = toegang;
  if (sessie === null) redirect(beheerPaden.inloggen);
  if (sessie.aal === "aal2" || sessie.heeftCodeApp) redirect(beheerPaden.mfa);
  if (!magCodeAppKoppelen(sessie)) redirect(beheerPaden.mfa);

  const opslag = await cookies();
  const { name, path } = koppelCookie(productie);
  const koppeling = leesKoppeling(opslag.get(name)?.value);
  if (koppeling === undefined) terugNaarMfa("koppelen-mislukt", formData);

  const code = codeSchema.safeParse(formData.get("code") ?? undefined);
  if (!code.success) terugNaarMfa("code-vorm", formData);
  const limiet = { ip: await ip(), sleutel: sessie.gebruikerId };
  const reservering = codeLimiet.reserveer(limiet, Date.now());
  if (reservering === undefined) terugNaarMfa("te-vaak", formData);

  // Alleen een eigen, nog niet bevestigde code-app.
  const { data: factoren } = await client.auth.mfa.listFactors();
  const eigen = factoren?.all.find(
    (f) =>
      f.id === koppeling.factor &&
      f.factor_type === "totp" &&
      f.status === "unverified",
  );
  if (eigen === undefined) terugNaarMfa("koppelen-mislukt", formData);

  const { error } = await client.auth.mfa.challengeAndVerify({
    factorId: koppeling.factor,
    code: code.data,
  });
  if (error) {
    terugNaarMfa(error.status === 429 ? "te-vaak" : "code-onjuist", formData);
  }
  reservering.geslaagd();

  opslag.delete({ name, path });
  redirect(volgendeUit(formData) ?? beheerPaden.start);
}

/** Wachtwoord instellen (na een uitnodiging) of herstellen (na de code). */
export async function stelWachtwoordIn(formData: FormData): Promise<void> {
  const toegang = await actieSessie();
  if (toegang === undefined) redirect(beheerPaden.inloggen);
  const { client, sessie } = toegang;
  const besluit = besluitVoorPad(beheerPaden.wachtwoord, sessie);
  if (besluit.soort === "naar") redirect(besluit.pad);
  if (sessie === null) redirect(beheerPaden.inloggen);
  const terug: (code: MeldingCode) => never = (code) =>
    redirect(metMelding(beheerPaden.wachtwoord, code));

  const invoer = wachtwoordSchema(sessie.email).safeParse(
    leesVelden(formData, ["wachtwoord", "herhaling"]),
  );
  if (!invoer.success) {
    const alleenHerhaling = invoer.error.issues.every(
      (issue) => issue.path[0] === "herhaling",
    );
    terug(alleenHerhaling ? "wachtwoord-ongelijk" : "wachtwoord-eisen");
  }

  const { error } = await client.auth.updateUser({
    password: invoer.data.wachtwoord,
  });
  if (error) {
    if (error.code === "same_password") terug("wachtwoord-zelfde");
    if (error.code === "weak_password") terug("wachtwoord-eisen");
    console.error(`Beheer: wachtwoord instellen mislukte (${error.message}).`);
    terug("wachtwoord-mislukt");
  }
  // Met code-app klaar; na een uitnodiging nu de code-app koppelen.
  redirect(
    sessie.aal === "aal2"
      ? metMelding(beheerPaden.start, "wachtwoord-gewijzigd")
      : beheerPaden.mfa,
  );
}

/**
 * Wachtwoord vergeten: altijd dezelfde melding, en de mail gaat pas na het
 * antwoord weg (after), zodat ook de wachttijd niet verraadt of het adres
 * bestaat.
 */
export async function vraagHerstelAan(formData: FormData): Promise<void> {
  const terug: (code: MeldingCode) => never = (code) =>
    redirect(metMelding(beheerPaden.wachtwoordVergeten, code));
  const instellingen = authInstellingen();
  if (instellingen === undefined) terug("niet-ingesteld");

  const invoer = herstelSchema.safeParse(leesVelden(formData, ["email"]));
  if (!invoer.success) terug("email-ongeldig");
  const limiet = { ip: await ip(), sleutel: invoer.data.email };
  // Elke aanvraag kost een mail: altijd tellen (nooit geslaagd()).
  if (herstelLimiet.reserveer(limiet, Date.now()) === undefined) {
    terug("herstel-te-vaak");
  }
  const { email } = invoer.data;
  after(async () => {
    const { error } =
      await maakLosseAuthClient(instellingen).auth.resetPasswordForEmail(email);
    // Zonder e-mailadres in het log.
    if (error) {
      console.error(
        `Beheer: herstelmail versturen mislukte (${error.message}).`,
      );
    }
  });
  terug("herstel-verstuurd");
}

/** Uitloggen op dit apparaat. */
export async function uitloggen(): Promise<void> {
  const toegang = await actieSessie();
  if (toegang !== undefined) {
    await toegang.client.auth.signOut({ scope: "local" });
  }
  redirect(metMelding(beheerPaden.inloggen, "uitgelogd"));
}

/** Uitloggen op alle apparaten: alle sessies van dit account vervallen. */
export async function uitloggenOveral(): Promise<void> {
  const toegang = await actieSessie();
  if (toegang !== undefined) {
    await toegang.client.auth.signOut({ scope: "global" });
  }
  redirect(metMelding(beheerPaden.inloggen, "overal-uitgelogd"));
}
