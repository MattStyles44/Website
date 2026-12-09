/**
 * Integratietest van /beheer/cijfers tegen een lokale Supabase: de rijen
 * ophalen met de sessie-client van een beheerder (aal2), de reacties uit het
 * echte logboek (klant_gecontacteerd met `wie`, via de knop), en de
 * berekening daarover. Een notitie of statuswijziging telt niet als
 * reactie. Een sessie zonder code (aal1) of zonder login (anon) krijgt
 * niets, en de server kan geen contact vastleggen.
 *
 * Eigen accounts en aanvragen per run, na afloop opgeruimd. Andere aanvragen
 * in de lokale database tellen niet mee: de test kijkt alleen naar de eigen.
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import {
  markeerKlantGecontacteerd,
  voegNotitieToe,
  wijzigStatus,
} from "@/lib/beheer/aanvragen";
import {
  berekenCijfers,
  maandenTussen,
  maandVan,
  type CijferAanvraag,
  type Periode,
} from "@/lib/beheer/cijfers";
import { haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { maakRecord } from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

import { verwijderAccounts } from "./opruimen";

const url = inject("supabaseUrl");
const publishable = inject("supabasePublishableKey");
const instellingen = {
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
};
const service = maakServiceClient(instellingen);
const opslag = supabaseOpslag(supabaseKoppeling(instellingen));

const wachtwoord = "Proef met 42 fietsen";
const accounts: string[] = [];
const aanvragen: string[] = [];
const uur = 60 * 60 * 1000;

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

async function maakBeheerder(): Promise<{
  id: string;
  email: string;
  geheim: string;
}> {
  const email = `cijfers-${randomUUID()}@voorbeeld.test`;
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: wachtwoord,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("geen gebruiker");
  accounts.push(data.user.id);
  const client = nieuweClient();
  await client.auth.signInWithPassword({ email, password: wachtwoord });
  const inschrijving = await client.auth.mfa.enroll({ factorType: "totp" });
  if (inschrijving.error) throw inschrijving.error;
  const geheim = inschrijving.data.totp.secret;
  const bevestiging = await client.auth.mfa.challengeAndVerify({
    factorId: inschrijving.data.id,
    code: code(geheim),
  });
  if (bevestiging.error) throw bevestiging.error;
  const rij = await service.from("beheerders").insert({
    user_id: data.user.id,
    naam: "Proef Cijfers",
    rol: "medewerker",
  });
  if (rij.error) throw rij.error;
  return { id: data.user.id, email, geheim };
}

async function inloggen(
  account: { email: string; geheim: string },
  metCode: boolean,
): Promise<SupabaseClient> {
  const client = nieuweClient();
  const { error } = await client.auth.signInWithPassword({
    email: account.email,
    password: wachtwoord,
  });
  if (error) throw error;
  if (!metCode) return client;
  const { data } = await client.auth.mfa.listFactors();
  const factor = data?.totp[0];
  if (!factor) throw new Error("geen code-app");
  const bevestiging = await client.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: code(account.geheim),
  });
  if (bevestiging.error) throw bevestiging.error;
  return client;
}

async function zet(
  deel: Partial<Aanvraag>,
  opties: { verdacht?: boolean; ontvangen: Date },
): Promise<string> {
  const id = randomUUID();
  aanvragen.push(id);
  await opslag.zet({
    record: maakRecord({
      id,
      ontvangen: opties.ontvangen,
      aanvraag: {
        naam: "Proef Klant",
        email: "klant@voorbeeld.test",
        telefoon: "0612345678",
        plaats: "Groningen",
        categorie: "voertuigreclame",
        dienst: "autobelettering",
        details: { aantalVoertuigen: 1 },
        ...deel,
      },
      bijlagen: [],
    }),
    verdacht: opties.verdacht ?? false,
    mailMislukt: false,
    inhoud: [],
  });
  return id;
}

const nu = new Date();
const periode: Periode = {
  van: maandVan(new Date(nu.getTime() - 10 * 24 * uur)),
  tot: maandVan(nu),
};

let beheerder: SupabaseClient;
let zonderCode: SupabaseClient;
const anoniem = nieuweClient();
let ids: {
  snel: string;
  notitie: string;
  oud: string;
  vers: string;
  spam: string;
};

beforeAll(async () => {
  const account = await maakBeheerder();
  beheerder = await inloggen(account, true);
  zonderCode = await inloggen(account, false);

  ids = {
    // Contact vastgelegd door de beheerder, een uur na ontvangst: op tijd.
    snel: await zet(
      { dienst: "autobelettering" },
      { ontvangen: new Date(nu.getTime() - uur) },
    ),
    // Alleen een notitie: telt niet als reactie, nog binnen de termijn.
    notitie: await zet(
      { categorie: "gevelreclame", dienst: "lichtbakken" },
      { ontvangen: new Date(nu.getTime() - 2 * uur) },
    ),
    // Tien dagen oud, alleen door de server gewijzigd: te laat, geen reactie.
    oud: await zet(
      { dienst: "carwrapping" },
      { ontvangen: new Date(nu.getTime() - 10 * 24 * uur) },
    ),
    // Net binnen: nog binnen de termijn.
    vers: await zet(
      { categorie: "raamfolie", dienst: "raambelettering" },
      { ontvangen: new Date(nu.getTime() - 60_000) },
    ),
    spam: await zet({}, { verdacht: true, ontvangen: nu }),
  };

  expect(await wijzigStatus(beheerder, ids.snel, "nieuw", "gewonnen")).toBe(
    "gewijzigd",
  );
  expect(await markeerKlantGecontacteerd(beheerder, ids.snel, "telefoon")).toBe(
    "vastgelegd",
  );
  expect(
    await voegNotitieToe(beheerder, {
      aanvraag: ids.notitie,
      tekst: "Gebeld.",
      auteur: account.id,
    }),
  ).toBe("toegevoegd");
  const server = await service
    .from("aanvragen")
    .update({ status: "verloren" })
    .eq("id", ids.oud);
  if (server.error) throw server.error;
});

afterAll(async () => {
  for (const id of aanvragen) {
    await service.rpc("verwijder_aanvraag", { aanvraag: id });
  }
  await service.from("verwijderde_aanvragen").delete().in("id", aanvragen);
  await verwijderAccounts(inject("supabaseDbUrl"), accounts);
});

function alleenEigen<T extends { id: string }>(rijen: T[]): T[] {
  return rijen.filter((rij) => aanvragen.includes(rij.id));
}

describe("cijfers uit echte rijen", () => {
  it("haalt aanvragen en reacties op met de sessie van de beheerder", async () => {
    const gegevens = await haalCijferGegevens(beheerder, periode);
    if (gegevens.soort !== "gelukt") throw new Error("mislukt");
    const eigen: CijferAanvraag[] = alleenEigen(gegevens.aanvragen);
    expect(eigen).toHaveLength(5);
    // Alleen de gevraagde kolommen, geen persoonsgegevens.
    expect(Object.keys(eigen[0] ?? {}).sort()).toEqual([
      "categorie",
      "dienst",
      "grote_klus",
      "id",
      "ontvangen",
      "status",
      "verdacht",
    ]);
    const reactiesVoor = new Set(
      gegevens.reacties.map((reactie) => reactie.aanvraag_id),
    );
    expect(reactiesVoor.has(ids.snel)).toBe(true);
    // Een notitie (of statuswijziging) is geen contact met de klant.
    expect(reactiesVoor.has(ids.notitie)).toBe(false);
    // De wijziging door de server (zonder wie) telt niet als reactie.
    expect(reactiesVoor.has(ids.oud)).toBe(false);

    const cijfers = berekenCijfers({
      aanvragen: eigen,
      reacties: gegevens.reacties,
      maanden: maandenTussen(periode.van, periode.tot),
      nu: new Date(),
    });
    expect(cijfers.totaal).toEqual({
      aanvragen: 4,
      groteKlussen: eigen.filter((rij) => rij.grote_klus && !rij.verdacht)
        .length,
      spam: 1,
    });
    expect(cijfers.reactie).toMatchObject({
      opTijd: 1,
      teLaat: 0,
      teLaatZonder: 1,
      binnenTermijn: 2,
      beoordeeld: 2,
    });
    expect(cijfers.conversie).toEqual({
      gewonnen: 1,
      verloren: 1,
      n: 2,
      aandeel: 0.5,
    });
    expect(cijfers.statussen.nieuw).toBe(2);
    expect(cijfers.diensten.map((regel) => regel.dienst)).toEqual([
      "autobelettering",
      "carwrapping",
      "lichtbakken",
      "raambelettering",
    ]);
  });

  it("geeft een sessie zonder code (aal1) niets", async () => {
    const gegevens = await haalCijferGegevens(zonderCode, periode);
    expect(gegevens).toEqual({
      soort: "gelukt",
      aanvragen: [],
      reacties: [],
      klikken: [],
    });
  });

  it("legt contact alleen vast met de sessie van een beheerder (aal2)", async () => {
    expect(
      await markeerKlantGecontacteerd(zonderCode, ids.vers, "e-mail"),
    ).toBe("geen-toegang");
    const { error } = await service.rpc("markeer_klant_gecontacteerd", {
      aanvraag_id: ids.vers,
      kanaal: "e-mail",
    });
    expect(error?.code).toBe("42501");
    expect(
      await markeerKlantGecontacteerd(beheerder, randomUUID(), "e-mail"),
    ).toBe("niet-gevonden");
  });

  it("weigert anon (geen leesrecht)", async () => {
    expect(await haalCijferGegevens(anoniem, periode)).toEqual({
      soort: "mislukt",
    });
  });
});
