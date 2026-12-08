/**
 * De klikteller tegen een lokale Supabase: de server telt met telKlik (de
 * geheime sleutel, RPC tel_klik), een beheerder (aal2) leest de tellingen met
 * zijn sessie, een sessie zonder code (aal1) ziet niets en anon mag niet.
 * Relatief: andere tests kunnen vandaag al hebben geteld. Tellingen blijven
 * staan (er staan geen persoonsgegevens in).
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { telKlik } from "@/lib/klikken-server";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

import { verwijderAccounts } from "./opruimen";

const url = inject("supabaseUrl");
const publishable = inject("supabasePublishableKey");
const instellingen = {
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
};
const service = maakServiceClient(instellingen);
const wachtwoord = "Proef met 42 fietsen";
const accounts: string[] = [];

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

let beheerder: SupabaseClient;
let zonderCode: SupabaseClient;

beforeAll(async () => {
  const email = `klikken-${randomUUID()}@voorbeeld.test`;
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: wachtwoord,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("geen gebruiker");
  accounts.push(data.user.id);
  beheerder = nieuweClient();
  await beheerder.auth.signInWithPassword({ email, password: wachtwoord });
  const inschrijving = await beheerder.auth.mfa.enroll({ factorType: "totp" });
  if (inschrijving.error) throw inschrijving.error;
  const bevestiging = await beheerder.auth.mfa.challengeAndVerify({
    factorId: inschrijving.data.id,
    code: code(inschrijving.data.totp.secret),
  });
  if (bevestiging.error) throw bevestiging.error;
  const rij = await service.from("beheerders").insert({
    user_id: data.user.id,
    naam: "Proef Klikken",
    rol: "medewerker",
  });
  if (rij.error) throw rij.error;
  zonderCode = nieuweClient();
  await zonderCode.auth.signInWithPassword({ email, password: wachtwoord });
});

afterAll(async () => {
  await verwijderAccounts(inject("supabaseDbUrl"), accounts);
});

async function aantal(client: SupabaseClient): Promise<number> {
  const { data, error } = await client
    .from("klik_tellingen")
    .select("aantal")
    .eq("soort", "telefoon")
    .eq("plek", "foutpagina");
  if (error) throw error;
  return data.reduce((som, rij) => som + Number(rij.aantal), 0);
}

describe("klikteller", () => {
  it("telt via de server en is te lezen door een beheerder", async () => {
    const voor = await aantal(beheerder);
    const koppeling = supabaseKoppeling(instellingen);
    expect(await telKlik("telefoon", "foutpagina", {}, koppeling)).toBe(true);
    expect(await telKlik("telefoon", "foutpagina", {}, koppeling)).toBe(true);
    expect(await aantal(beheerder)).toBe(voor + 2);
  });

  it("laat een beheerder niet zelf tellen of schrijven", async () => {
    const rpc = await beheerder.rpc("tel_klik", {
      soort: "whatsapp",
      plek: "kop",
    });
    expect(rpc.error).not.toBeNull();
    const schrijf = await beheerder
      .from("klik_tellingen")
      .insert({ dag: "2001-01-01", soort: "whatsapp", plek: "kop", aantal: 9 });
    expect(schrijf.error).not.toBeNull();
  });

  it("geeft een sessie zonder code niets en weigert anon", async () => {
    expect(await aantal(zonderCode)).toBe(0);
    const anoniem = await nieuweClient()
      .from("klik_tellingen")
      .select("aantal");
    expect(anoniem.error).not.toBeNull();
    const anoniemTellen = await nieuweClient().rpc("tel_klik", {
      soort: "whatsapp",
      plek: "kop",
    });
    expect(anoniemTellen.error).not.toBeNull();
  });
});
