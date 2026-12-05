/**
 * Integratietest van het inloggen tegen een lokale Supabase (`supabase
 * start`, met Mailpit): wachtwoord, code-app (TOTP) en aal2, wat de database
 * met en zonder aal2 laat zien, en het beheren van beheerders met de JWT van
 * de eigenaar (logboek met `wie`). Gebruikt de code van de site zelf
 * (src/lib/beheer).
 *
 * Elke run maakt eigen accounts met willekeurige adressen en verwijdert ze na
 * afloop, ook de eigenaar (opruimen.ts). Logregels blijven staan. Daarom alleen lokaal, zie doel.setup.ts.
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import {
  lijstBeheerders,
  nodigBeheerderUit,
  supabaseBeheerdersOpslag,
  supabaseUitnodiger,
  wijzigActief,
  wijzigRol,
} from "@/lib/beheer/beheerders";
import { leesBeheerder, leesSessie } from "@/lib/beheer/sessie";
import { beoordeelBeheerder, besluitVoorPad } from "@/lib/beheer/toegang";
import { maakServiceClient } from "@/lib/supabase/server";

import { bekendeMails, linkUitMail } from "./mailpit";
import { verwijderAccounts } from "./opruimen";

const url = inject("supabaseUrl");
const publishable = inject("supabasePublishableKey");
const mailpit = inject("mailpitUrl");
const service = maakServiceClient({
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
});

const wachtwoord = "Proef met 42 fietsen";
const aangemaakt: string[] = [];

function nieuweClient(): SupabaseClient {
  return createClient(url, publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function code(geheim: string): string {
  return new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(geheim),
  }).generate();
}

interface Account {
  id: string;
  email: string;
  geheim: string;
}

/** Een account met wachtwoord en een bevestigde code-app. */
async function maakAccount(): Promise<Account> {
  const email = `inlog-${randomUUID()}@voorbeeld.test`;
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: wachtwoord,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("geen gebruiker");
  aangemaakt.push(data.user.id);

  const client = nieuweClient();
  await inloggenMetWachtwoord(client, email);
  const inschrijving = await client.auth.mfa.enroll({ factorType: "totp" });
  if (inschrijving.error) throw inschrijving.error;
  const geheim = inschrijving.data.totp.secret;
  const bevestiging = await client.auth.mfa.challengeAndVerify({
    factorId: inschrijving.data.id,
    code: code(geheim),
  });
  if (bevestiging.error) throw bevestiging.error;
  return { id: data.user.id, email, geheim };
}

async function inloggenMetWachtwoord(client: SupabaseClient, email: string) {
  const { error } = await client.auth.signInWithPassword({
    email,
    password: wachtwoord,
  });
  if (error) throw error;
}

/** Inloggen met wachtwoord én code: aal2. */
async function inloggenVolledig(account: Account): Promise<SupabaseClient> {
  const client = nieuweClient();
  await inloggenMetWachtwoord(client, account.email);
  const { data } = await client.auth.mfa.listFactors();
  const factor = data?.totp[0];
  if (!factor) throw new Error("geen code-app");
  const { error } = await client.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: code(account.geheim),
  });
  if (error) throw error;
  return client;
}

async function laatsteLogregel(actie: string, beheerder: string) {
  const { data, error } = await service
    .from("logboek")
    .select("wie, actie, details")
    .eq("actie", actie)
    .contains("details", { beheerder })
    .order("id", { ascending: false })
    .limit(1)
    .single();
  if (error) throw error;
  return data as {
    wie: string | null;
    actie: string;
    details: Record<string, unknown>;
  };
}

let eigenaar: Account;
let medewerker: Account;

beforeAll(async () => {
  eigenaar = await maakAccount();
  medewerker = await maakAccount();
  // De eerste eigenaar zet de server neer (zoals in de README met SQL).
  const { error } = await service
    .from("beheerders")
    .insert({ user_id: eigenaar.id, naam: "Proef Eigenaar", rol: "eigenaar" });
  if (error) throw error;
});

afterAll(async () => {
  await verwijderAccounts(inject("supabaseDbUrl"), aangemaakt);
});

describe("inloggen met code-app", () => {
  it("geeft na alleen het wachtwoord aal1, en de database geeft dan niets", async () => {
    const client = nieuweClient();
    await inloggenMetWachtwoord(client, eigenaar.email);

    const sessie = await leesSessie(client);
    expect(sessie).toMatchObject({
      gebruikerId: eigenaar.id,
      aal: "aal1",
      heeftCodeApp: true,
      // Alleen een wachtwoord: geen mail-link (amr "password").
      viaMailLink: false,
    });
    expect(besluitVoorPad("/beheer", sessie)).toEqual({
      soort: "naar",
      pad: "/beheer/mfa",
    });

    // Ook de eigen rij in beheerders niet, en geen aanvragen of logboek.
    expect(await leesBeheerder(client, eigenaar.id)).toBeNull();
    for (const tabel of ["beheerders", "aanvragen", "logboek", "notities"]) {
      const { data, error } = await client.from(tabel).select("*").limit(5);
      expect(error, tabel).toBeNull();
      expect(data, tabel).toEqual([]);
    }
  });

  it("geeft met de code aal2, en dan toegang via RLS", async () => {
    const client = await inloggenVolledig(eigenaar);
    const sessie = await leesSessie(client);
    expect(sessie).toMatchObject({ aal: "aal2", heeftCodeApp: true });
    expect(besluitVoorPad("/beheer", sessie)).toEqual({ soort: "door" });

    const rij = await leesBeheerder(client, eigenaar.id);
    expect(beoordeelBeheerder(sessie!, rij, "eigenaar")).toEqual({
      soort: "beheerder",
      rol: "eigenaar",
      naam: "Proef Eigenaar",
    });
    const { error } = await client.from("aanvragen").select("id").limit(1);
    expect(error).toBeNull();
  });

  it("weigert een foute code", async () => {
    const client = nieuweClient();
    await inloggenMetWachtwoord(client, eigenaar.email);
    const { data } = await client.auth.mfa.listFactors();
    const goed = code(eigenaar.geheim);
    const fout = goed === "000000" ? "111111" : "000000";
    const { error } = await client.auth.mfa.challengeAndVerify({
      factorId: data!.totp[0]!.id,
      code: fout,
    });
    expect(error).not.toBeNull();
    expect((await leesSessie(client))?.aal).toBe("aal1");
  });

  it("vereist aal2 om het wachtwoord te wijzigen als er een code-app is", async () => {
    const client = nieuweClient();
    await inloggenMetWachtwoord(client, eigenaar.email);
    const { error } = await client.auth.updateUser({
      password: "Ander wachtwoord 99",
    });
    expect(error?.code).toBe("insufficient_aal");
  });

  it("laat na uitloggen op alle apparaten ook andere sessies vervallen", async () => {
    const eerste = await inloggenVolledig(medewerker);
    const tweede = await inloggenVolledig(medewerker);
    expect(await leesSessie(eerste)).not.toBeNull();

    await tweede.auth.signOut({ scope: "global" });
    // getUser vraagt Supabase Auth: de sessie bestaat niet meer.
    expect(await leesSessie(eerste)).toBeNull();
  });
});

describe("beheerders beheren met de JWT van de eigenaar", () => {
  const uitgenodigd = `uitnodiging-${randomUUID()}@voorbeeld.test`;
  let mailsVooraf: ReadonlySet<string> = new Set();
  const afhankelijkheden = (client: SupabaseClient) => ({
    opslag: supabaseBeheerdersOpslag(client),
    uitnodiger: supabaseUitnodiger(service),
  });

  it("nodigt uit: mail via de geheime sleutel, rij en logregel met wie = eigenaar", async () => {
    const client = await inloggenVolledig(eigenaar);
    mailsVooraf = await bekendeMails(mailpit, uitgenodigd);
    const uitkomst = await nodigBeheerderUit(afhankelijkheden(client), {
      naam: "Proef Medewerker",
      email: uitgenodigd,
      rol: "medewerker",
    });
    expect(uitkomst).toEqual({ ok: true, waarde: "uitgenodigd" });

    const lijst = await lijstBeheerders(client);
    expect("ok" in lijst).toBe(true);
    const nieuw =
      "ok" in lijst
        ? lijst.waarde.find((r) => r.naam === "Proef Medewerker")
        : undefined;
    expect(nieuw).toMatchObject({ rol: "medewerker", actief: true });
    aangemaakt.unshift(nieuw!.user_id);

    const regel = await laatsteLogregel("beheerder_toegevoegd", nieuw!.user_id);
    expect(regel.wie).toBe(eigenaar.id);
    expect(regel.details).toMatchObject({ rol: "medewerker", actief: true });

    // Nog een keer: dezelfde rij, alleen de mail opnieuw.
    expect(
      await nodigBeheerderUit(afhankelijkheden(client), {
        naam: "Proef Medewerker",
        email: uitgenodigd,
        rol: "medewerker",
      }),
    ).toEqual({ ok: true, waarde: "opnieuw-verstuurd" });
  });

  it("verdraagt twee gelijktijdige uitnodigingen voor hetzelfde adres", async () => {
    const client = await inloggenVolledig(eigenaar);
    const adres = `tegelijk-${randomUUID()}@voorbeeld.test`;
    const invoer = {
      naam: "Proef Tegelijk",
      email: adres,
      rol: "medewerker" as const,
    };
    const uitkomsten = await Promise.all([
      nodigBeheerderUit(afhankelijkheden(client), invoer),
      nodigBeheerderUit(afhankelijkheden(client), invoer),
    ]);
    // Geen van beide verwijdert het account of de rij van de ander.
    expect(
      uitkomsten.map((u) => ("ok" in u ? u.waarde : u.fout)).sort(),
    ).toEqual(["opnieuw-verstuurd", "uitgenodigd"]);
    const { data } = await service
      .from("beheerders")
      .select("user_id")
      .eq("naam", "Proef Tegelijk");
    expect(data).toHaveLength(1);
    const id = (data?.[0] as { user_id: string }).user_id;
    aangemaakt.unshift(id);
    const { data: account } = await service.auth.admin.getUserById(id);
    expect(account.user?.email).toBe(adres);
  });

  it("weigert een adres waarvan het account al in gebruik is", async () => {
    const client = await inloggenVolledig(eigenaar);
    expect(
      await nodigBeheerderUit(afhankelijkheden(client), {
        naam: "Al Bekend",
        email: medewerker.email,
        rol: "medewerker",
      }),
    ).toEqual({ fout: "bestaat-al" });
  });

  it("de link uit de uitnodigingsmail geeft een sessie om een wachtwoord te kiezen", async () => {
    expect(mailpit, "Mailpit hoort bij supabase start").not.toBe("");
    const link = await linkUitMail(mailpit, uitgenodigd, mailsVooraf);
    expect(link.searchParams.get("email")).toBe(uitgenodigd);
    expect(link.pathname).toBe("/beheer/bevestigen");
    expect(link.searchParams.get("type")).toBe("invite");

    const client = nieuweClient();
    const { error } = await client.auth.verifyOtp({
      token_hash: link.searchParams.get("token_hash")!,
      type: "invite",
    });
    expect(error).toBeNull();
    const sessie = await leesSessie(client);
    expect(sessie).toMatchObject({
      aal: "aal1",
      heeftCodeApp: false,
      viaMailLink: true,
    });
    expect(besluitVoorPad("/beheer/wachtwoord", sessie)).toEqual({
      soort: "door",
    });
    // Zonder code-app mag het wachtwoord met aal1 worden ingesteld.
    const { error: wachtwoordFout } = await client.auth.updateUser({
      password: "Nieuw wachtwoord 2026",
    });
    expect(wachtwoordFout).toBeNull();
  });

  it("wijzigt rol en actief, met logregels op naam van de eigenaar", async () => {
    const client = await inloggenVolledig(eigenaar);
    const { error } = await client.from("beheerders").insert({
      user_id: medewerker.id,
      naam: "Proef Twee",
      rol: "medewerker",
    });
    expect(error).toBeNull();

    expect(await wijzigRol(client, medewerker.id, "eigenaar")).toEqual({
      ok: true,
      waarde: undefined,
    });
    let regel = await laatsteLogregel("beheerder_gewijzigd", medewerker.id);
    expect(regel.wie).toBe(eigenaar.id);
    expect(regel.details).toMatchObject({
      naar: { rol: "eigenaar", actief: true },
    });

    expect(await wijzigRol(client, medewerker.id, "medewerker")).toEqual({
      ok: true,
      waarde: undefined,
    });
    expect(await wijzigActief(client, medewerker.id, false)).toEqual({
      ok: true,
      waarde: undefined,
    });
    regel = await laatsteLogregel("beheerder_gewijzigd", medewerker.id);
    expect(regel.wie).toBe(eigenaar.id);
    expect(regel.details).toMatchObject({
      naar: { rol: "medewerker", actief: false },
    });
  });

  it("geeft een inactieve beheerder met aal2 geen toegang", async () => {
    const client = await inloggenVolledig(medewerker);
    const sessie = await leesSessie(client);
    expect(sessie?.aal).toBe("aal2");
    expect(await leesBeheerder(client, medewerker.id)).toBeNull();
    expect(beoordeelBeheerder(sessie!, null)).toEqual({ soort: "geweigerd" });
    const { data } = await client.from("aanvragen").select("id").limit(1);
    expect(data).toEqual([]);
  });

  it("laat een medewerker geen beheerders wijzigen", async () => {
    const eigenaarClient = await inloggenVolledig(eigenaar);
    expect(await wijzigActief(eigenaarClient, medewerker.id, true)).toEqual({
      ok: true,
      waarde: undefined,
    });

    const client = await inloggenVolledig(medewerker);
    const rij = await leesBeheerder(client, medewerker.id);
    expect(
      beoordeelBeheerder((await leesSessie(client))!, rij, "eigenaar"),
    ).toMatchObject({
      soort: "alleen-eigenaar",
    });
    // RLS: de wijziging raakt geen enkele rij.
    expect(await wijzigRol(client, eigenaar.id, "medewerker")).toEqual({
      fout: "niet-gevonden",
    });
    expect(await wijzigRol(client, medewerker.id, "eigenaar")).toEqual({
      fout: "niet-gevonden",
    });
    const { error } = await client
      .from("beheerders")
      .insert({ user_id: randomUUID(), naam: "Indringer", rol: "eigenaar" });
    expect(error).not.toBeNull();
  });
});
