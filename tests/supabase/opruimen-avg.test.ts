/**
 * Integratietest van fase 6 tegen een lokale Supabase (`supabase start`):
 * het echte opruimen (een hele verlopen maand, eerst vastgelegd, met de
 * bestanden in de bucket en losse uploads), verwijderen op verzoek (AVG)
 * met de sessie van een eigenaar, maandcijfers die niet dalen, en een
 * synchronisatie vanaf schijf die niets terugzet.
 *
 * Eigen accounts, aanvragen en maanden per run, na afloop opgeruimd;
 * logregels blijven staan. Alleen lokaal, zie doel.setup.ts.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { verwijderAanvraagAvg } from "@/lib/beheer/aanvragen";
import { maandPlus, maandVan } from "@/lib/beheer/cijfers";
import { legMaandcijfersVast } from "@/lib/beheer/maandcijfers";
import { ruimSchijfOp, ruimSupabaseOp } from "@/lib/beheer/opruimen";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { maakRecord, schijfOpslag } from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { synchroniseer } from "@/lib/offerte/supabase-sync";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

import { isGehosteSupabase, isLokaal } from "../db/doel";
import {
  verwijderAanvragenLokaal,
  verwijderAccounts,
  verwijderMaandcijfers,
} from "./opruimen";

const url = inject("supabaseUrl");
const publishable = inject("supabasePublishableKey");
const dbUrl = inject("supabaseDbUrl");
const instellingen = {
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: inject("supabaseSleutel"),
};
const service = maakServiceClient(instellingen);
const koppeling = supabaseKoppeling(instellingen);
const opslag = supabaseOpslag(koppeling);

const wachtwoord = "Proef met 42 fietsen";
const accounts: string[] = [];
const aanvragen: string[] = [];
const mappen: string[] = [];
const maanden: string[] = [];

const nu = new Date();
/** Een maand die volledig voorbij de bewaartermijn is (14 maanden terug). */
const oudeMaand = maandPlus(maandVan(nu), -14);
/** Vorige maand: afgesloten, nog binnen de bewaartermijn. */
const vorigeMaand = maandPlus(maandVan(nu), -1);

async function metDb<T>(werk: (client: pg.Client) => Promise<T>): Promise<T> {
  if (!isLokaal(dbUrl) || isGehosteSupabase(dbUrl)) {
    throw new Error(`Geweigerd: ${dbUrl} is niet de lokale database.`);
  }
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return await werk(client);
  } finally {
    await client.end();
  }
}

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

async function maakBeheerder(
  naam: string,
  rol: "eigenaar" | "medewerker",
): Promise<Account> {
  const email = `opruimen-${randomUUID()}@voorbeeld.test`;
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
  const rij = await service
    .from("beheerders")
    .insert({ user_id: data.user.id, naam, rol });
  if (rij.error) throw rij.error;
  return { id: data.user.id, email, geheim };
}

async function alleenWachtwoord(account: Account): Promise<SupabaseClient> {
  const client = nieuweClient();
  const { error } = await client.auth.signInWithPassword({
    email: account.email,
    password: wachtwoord,
  });
  if (error) throw error;
  return client;
}

async function volledig(account: Account): Promise<SupabaseClient> {
  const client = await alleenWachtwoord(account);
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

const pdf = new TextEncoder().encode("%PDF-1.4 opruimen");
const aanvraag: Aanvraag = {
  naam: "Opruim Proef",
  email: "opruim@voorbeeld.test",
  telefoon: "0612345678",
  plaats: "Groningen",
  categorie: "gevelreclame",
  dienst: "lichtbakken",
  details: {},
};

function bijlagen() {
  return [{ naam: "gevel.pdf", type: "application/pdf", inhoud: pdf }];
}

/** Een aanvraag met bijlage in Supabase (via de gewone route). */
async function zet(ontvangen: Date): Promise<string> {
  const id = randomUUID();
  aanvragen.push(id);
  await opslag.zet({
    record: maakRecord({ id, ontvangen, aanvraag, bijlagen: bijlagen() }),
    verdacht: false,
    mailMislukt: false,
    inhoud: [pdf],
  });
  return id;
}

/**
 * Een aanvraag van lang geleden: importeer_aanvraag weigert die (verlopen),
 * dus rechtstreeks in de lokale database, plus het bestand in de bucket.
 */
async function zetOud(ontvangen: string): Promise<string> {
  const id = randomUUID();
  aanvragen.push(id);
  const record = maakRecord({
    id,
    ontvangen: new Date(ontvangen),
    aanvraag,
    bijlagen: bijlagen(),
  });
  await metDb(async (db) => {
    await db.query(
      `insert into public.aanvragen
         (id, ontvangen, categorie, dienst, naam, email, telefoon, plaats, record)
       values ($1, $2, 'gevelreclame', 'lichtbakken', 'Opruim Proef',
         'opruim@voorbeeld.test', '0612345678', 'Groningen', $3)`,
      [id, ontvangen, JSON.stringify(record)],
    );
    await db.query(
      `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
       values ($1, 'gevel.pdf', 'application/pdf', $2, $3)`,
      [id, pdf.byteLength, `${id}/bijlage-1.pdf`],
    );
  });
  const { error } = await service.storage
    .from("bijlagen")
    .upload(`${id}/bijlage-1.pdf`, pdf, { contentType: "application/pdf" });
  if (error) throw error;
  return id;
}

async function bestanden(id: string): Promise<string[]> {
  const { data, error } = await service.storage.from("bijlagen").list(id);
  if (error) throw error;
  return (data ?? []).map((item) => item.name);
}

async function bestaat(id: string): Promise<boolean> {
  const { data, error } = await service
    .from("aanvragen")
    .select("id")
    .eq("id", id);
  if (error) throw error;
  return data.length > 0;
}

let eigenaar: Account;
let medewerker: Account;

beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  eigenaar = await maakBeheerder("Opruim Eigenaar", "eigenaar");
  medewerker = await maakBeheerder("Opruim Medewerker", "medewerker");
});

afterAll(async () => {
  await verwijderAanvragenLokaal(inject("supabaseDbUrl"), aanvragen);
  for (const id of aanvragen) {
    await service.storage.from("bijlagen").remove([`${id}/bijlage-1.pdf`]);
  }
  await service.from("verwijderde_aanvragen").delete().in("id", aanvragen);
  await verwijderMaandcijfers(dbUrl, maanden);
  for (const map of mappen) await rm(map, { recursive: true, force: true });
  await verwijderAccounts(dbUrl, accounts);
});

describe("opruimen na de bewaartermijn", () => {
  it("legt een verlopen maand eerst vast, ruimt hem dan op, met bestanden en oude losse uploads", async () => {
    // Midden in de oude maand, en een losse upload (zonder aanvraag) van
    // drie dagen oud en een van nu.
    const oud = await zetOud(`${oudeMaand}-15T12:00:00Z`);
    maanden.push(`${oudeMaand}-01`);
    const losOud = randomUUID();
    const losNieuw = randomUUID();
    aanvragen.push(losOud, losNieuw);
    const { error } = await service.storage
      .from("bijlagen")
      .upload(`${losNieuw}/bijlage-1.pdf`, pdf, {
        contentType: "application/pdf",
      });
    if (error) throw error;
    // Een oude halve upload: een trigger van Storage zet updated_at bij elke
    // update op nu, dus de rij meteen met oude tijden neerzetten (het
    // bestand zelf hoeft er voor deze test niet te zijn).
    await metDb((db) =>
      db.query(
        `insert into storage.objects (bucket_id, name, created_at, updated_at)
         values ('bijlagen', $1, now() - interval '3 days', now() - interval '3 days')`,
        [`${losOud}/bijlage-1.pdf`],
      ),
    );

    const uitkomst = await ruimSupabaseOp({
      koppeling,
      legVast: (lijst) => legMaandcijfersVast(service, new Date(), lijst),
    });
    expect(uitkomst.fouten).toEqual([]);
    expect(uitkomst.maanden).toContainEqual({
      maand: oudeMaand,
      aanvragen: expect.any(Number),
    });

    expect(await bestaat(oud)).toBe(false);
    expect(await bestanden(oud)).toEqual([]);
    expect(await bestanden(losOud)).toEqual([]);
    expect(await bestanden(losNieuw)).toEqual(["bijlage-1.pdf"]);

    const { data: rij } = await service
      .from("maandcijfers")
      .select("aanvragen")
      .eq("maand", `${oudeMaand}-01`)
      .single();
    expect(rij?.aanvragen).toBeGreaterThanOrEqual(1);
    const bevroren = await metDb((db) =>
      db.query(
        "select bevroren is not null as bevroren from public.maandcijfers where maand = $1",
        [`${oudeMaand}-01`],
      ),
    );
    expect(bevroren.rows).toEqual([{ bevroren: true }]);

    // Een opgeruimde maand ligt vast: opnieuw vastleggen weigert de
    // database (hij zou anders dalen).
    expect(
      await legMaandcijfersVast(service, new Date(), [oudeMaand]),
    ).toMatchObject({ soort: "mislukt" });
    const { data: daarna } = await service
      .from("maandcijfers")
      .select("aanvragen")
      .eq("maand", `${oudeMaand}-01`)
      .single();
    expect(daarna?.aanvragen).toBe(rij?.aanvragen);
  });
});

describe("verwijderen op verzoek (AVG)", () => {
  it("weigert een medewerker en een eigenaar zonder code in de database", async () => {
    const id = await zet(new Date());
    for (const client of [
      await volledig(medewerker),
      await alleenWachtwoord(eigenaar),
    ]) {
      const { error } = await client.rpc("verwijder_aanvraag_avg", {
        aanvraag: id,
        bijdrage: null,
      });
      expect(error?.code).toBe("42501");
    }
    expect(await bestaat(id)).toBe(true);
    expect(await bestanden(id)).toEqual(["bijlage-1.pdf"]);
  });

  it("laat een eigenaar via de Storage API geen bestanden van een bestaande aanvraag wissen", async () => {
    const id = await zet(new Date());
    const alsEigenaar = await volledig(eigenaar);
    const { data, error } = await alsEigenaar.storage
      .from("bijlagen")
      .remove([`${id}/bijlage-1.pdf`]);
    // De policy laat niets door: geen fout, maar ook niets verwijderd.
    expect(error === null ? (data ?? []) : []).toEqual([]);
    expect(await bestanden(id)).toEqual(["bijlage-1.pdf"]);
  });

  it("verwijdert voor de eigenaar: database, bucket en logboek; de maand daalt niet", async () => {
    const ontvangen = new Date(`${vorigeMaand}-10T10:00:00Z`);
    const id = await zet(ontvangen);
    // Vorige maand vastleggen zoals de server dat doet, met daarna een
    // vaste waarde om te zien dat hij niet daalt.
    maanden.push(`${vorigeMaand}-01`);
    await legMaandcijfersVast(service, new Date(), [vorigeMaand]);
    const { data: voor } = await service
      .from("maandcijfers")
      .select("aanvragen")
      .eq("maand", `${vorigeMaand}-01`)
      .single();
    expect(voor?.aanvragen).toBeGreaterThanOrEqual(1);

    const alsEigenaar = await volledig(eigenaar);
    expect(
      await verwijderAanvraagAvg(alsEigenaar, id, { dataDir: undefined }),
    ).toBe("verwijderd");
    expect(await bestaat(id)).toBe(false);
    expect(await bestanden(id)).toEqual([]);
    const { data: log } = await service
      .from("logboek")
      .select("wie, details")
      .eq("aanvraag_id", id)
      .eq("actie", "aanvraag_verwijderd_avg");
    expect(log).toEqual([{ wie: eigenaar.id, details: {} }]);

    await legMaandcijfersVast(service, new Date(), [vorigeMaand]);
    const { data: na } = await service
      .from("maandcijfers")
      .select("aanvragen")
      .eq("maand", `${vorigeMaand}-01`)
      .single();
    expect(na?.aanvragen).toBe(voor?.aanvragen);
  });

  it("de synchronisatie zet een AVG-verwijderde aanvraag niet terug; het opruimen haalt de schijfkopie weg", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "avg-sync-"));
    mappen.push(dataDir);
    const id = randomUUID();
    aanvragen.push(id);
    const invoer = {
      id,
      ontvangen: new Date(),
      aanvraag,
      bijlagen: bijlagen(),
    };
    await schijfOpslag(dataDir).bewaar(invoer);
    await synchroniseer(dataDir, opslag, new Date());
    expect(await bestaat(id)).toBe(true);

    // Verwijderen zonder de stap op schijf (alsof die mislukte).
    const alsEigenaar = await volledig(eigenaar);
    expect(
      await verwijderAanvraagAvg(alsEigenaar, id, { dataDir: undefined }),
    ).toBe("verwijderd");

    const sync = await synchroniseer(dataDir, opslag, new Date());
    expect(sync.overgeslagen).toBeGreaterThanOrEqual(1);
    expect(await bestaat(id)).toBe(false);
    expect(await bestanden(id)).toEqual([]);

    expect(
      await ruimSchijfOp(dataDir, new Date(), (ids) => opslag.bekend(ids)),
    ).toEqual({ verlopen: 0, verwijderd: 1 });
    expect(await readdir(path.join(dataDir, "aanvragen"))).toEqual([]);
  });
});
