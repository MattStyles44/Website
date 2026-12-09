/**
 * Maandcijfers vastleggen tegen een lokale Supabase: de server legt met de
 * geheime sleutel de afgesloten maanden vast, met dezelfde berekening als de
 * pagina; een beheerder (aal2) leest ze met zijn sessie, aal1 ziet niets en
 * anon mag niet. Idempotent. Eigen aanvragen en accounts, na afloop
 * opgeruimd, ook de vastgelegde maanden.
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import {
  berekenCijfers,
  maandBegin,
  maandPlus,
  maandVan,
} from "@/lib/beheer/cijfers";
import { haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import {
  haalMaandcijfers,
  haalStartMaand,
  haalVastlegGegevens,
  legMaandcijfersVast,
  naarMaandcijferRij,
  vastTeLeggen,
} from "@/lib/beheer/maandcijfers";
import { maakRecord } from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

import {
  verwijderAanvragenLokaal,
  verwijderAccounts,
  verwijderMaandcijfers,
} from "./opruimen";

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
const nu = new Date();
const vorige = maandPlus(maandVan(nu), -1);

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

async function zet(verdacht: boolean): Promise<void> {
  const id = randomUUID();
  aanvragen.push(id);
  await opslag.zet({
    record: maakRecord({
      id,
      // Twee dagen na het begin van de vorige maand.
      ontvangen: new Date(maandBegin(vorige).getTime() + 2 * 86_400_000),
      aanvraag: {
        naam: "Proef Maand",
        email: "maand@voorbeeld.test",
        telefoon: "0612345678",
        plaats: "Groningen",
        categorie: "raamfolie",
        dienst: "raambelettering",
        details: {},
      },
      bijlagen: [],
    }),
    verdacht,
    mailMislukt: false,
    inhoud: [],
  });
}

let beheerder: SupabaseClient;
let zonderCode: SupabaseClient;

beforeAll(async () => {
  const email = `maandcijfers-${randomUUID()}@voorbeeld.test`;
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
    naam: "Proef Maandcijfers",
    rol: "medewerker",
  });
  if (rij.error) throw rij.error;
  zonderCode = nieuweClient();
  await zonderCode.auth.signInWithPassword({ email, password: wachtwoord });

  await zet(false);
  await zet(false);
  await zet(true);
});

afterAll(async () => {
  await verwijderAanvragenLokaal(inject("supabaseDbUrl"), aanvragen);
  await service.from("verwijderde_aanvragen").delete().in("id", aanvragen);
  const periode = vastTeLeggen(nu);
  const maanden: string[] = [];
  for (let m = periode.van; m <= periode.tot; m = maandPlus(m, 1)) {
    maanden.push(`${m}-01`);
  }
  await verwijderMaandcijfers(inject("supabaseDbUrl"), maanden);
  await verwijderAccounts(inject("supabaseDbUrl"), accounts);
});

describe("maandcijfers", () => {
  it("legt de afgesloten maanden vast, gelijk aan de live berekening", async () => {
    const uitkomst = await legMaandcijfersVast(service, nu);
    expect(uitkomst).toMatchObject({ soort: "gelukt" });
    if (uitkomst.soort !== "gelukt") return;
    // Alleen vanaf de eerste aanvraag of klik: geen nullen vóór de livegang.
    const start = await haalStartMaand(service);
    if (start.soort !== "gelukt" || start.maand === undefined) {
      throw new Error("geen begin");
    }
    expect(start.maand <= vorige).toBe(true);
    expect(uitkomst.maanden.at(-1)).toBe(vorige);
    expect(uitkomst.maanden.every((maand) => maand >= start.maand!)).toBe(true);
    const eerste = vastTeLeggen(nu).van;
    if (eerste < start.maand) {
      const ervoor = await haalMaandcijfers(
        beheerder,
        eerste,
        maandPlus(start.maand, -1),
      );
      expect(ervoor).toEqual({ soort: "gelukt", rijen: [] });
    }

    const opgeslagen = await haalMaandcijfers(beheerder, vorige, vorige);
    if (opgeslagen.soort !== "gelukt") throw new Error("mislukt");
    const [rij] = opgeslagen.rijen;
    expect(rij?.maand).toBe(`${vorige}-01`);
    expect(rij?.aanvragen).toBeGreaterThanOrEqual(2);
    expect(rij?.spam).toBeGreaterThanOrEqual(1);
    expect(rij?.per_categorie.raamfolie).toBeGreaterThanOrEqual(2);

    // Dezelfde rekenregels: de beheerder rekent live precies hetzelfde uit.
    const live = await haalCijferGegevens(beheerder, {
      van: vorige,
      tot: vorige,
    });
    if (live.soort !== "gelukt") throw new Error("mislukt");
    // Plus de bijdragen van verwijderde aanvragen (alleen de server leest
    // die): de vastgelegde maand telt ze mee.
    const vastleg = await haalVastlegGegevens(service, {
      van: vorige,
      tot: vorige,
    });
    expect(vastleg).toBeDefined();
    expect(
      await haalVastlegGegevens(beheerder, { van: vorige, tot: vorige }),
    ).toBe(undefined);
    const bijdragen = vastleg?.bijdragen ?? [];
    const [maand] = berekenCijfers({
      aanvragen: live.aanvragen,
      reacties: live.reacties,
      bijdragen,
      maanden: [vorige],
      nu,
    }).maanden;
    expect({ ...rij, bevroren: undefined }).toEqual(
      naarMaandcijferRij(maand!, live.klikken),
    );
  });

  it("is idempotent: nogmaals vastleggen geeft één rij met dezelfde waarden", async () => {
    const voor = await haalMaandcijfers(beheerder, vorige, vorige);
    await legMaandcijfersVast(service, nu);
    const na = await haalMaandcijfers(beheerder, vorige, vorige);
    expect(na).toEqual(voor);
    if (na.soort === "gelukt") expect(na.rijen).toHaveLength(1);
  });

  it("geeft een sessie zonder code niets en weigert anon", async () => {
    expect(await haalMaandcijfers(zonderCode, vorige, vorige)).toEqual({
      soort: "gelukt",
      rijen: [],
    });
    expect(await haalMaandcijfers(nieuweClient(), vorige, vorige)).toEqual({
      soort: "mislukt",
    });
  });

  it("laat een beheerder niet zelf vastleggen", async () => {
    const uitkomst = await legMaandcijfersVast(beheerder, nu);
    expect(uitkomst.soort).toBe("mislukt");
  });
});
