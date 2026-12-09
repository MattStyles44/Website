/**
 * Integratietest van het dashboard tegen een lokale Supabase (`supabase
 * start`): de code van de site (src/lib/beheer/aanvragen.ts) met de
 * sessie-client van een beheerder (wachtwoord plus code, aal2), en wat een
 * sessie zonder code (aal1) of zonder login (anon) daarvan kan. Lijst,
 * filters en zoeken (ook met jokertekens), status, spam en notities met de
 * juiste `wie` in het logboek, tijdelijke downloadlinks, en het afhandelen
 * van een mislukte mail in de database en op schijf.
 *
 * Eigen accounts en aanvragen per run, na afloop opgeruimd; logregels
 * blijven staan. Alleen lokaal, zie doel.setup.ts.
 */
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import {
  handelMailAf,
  leesAanvraag,
  lijstAanvragen,
  maakDownloadLink,
  voegNotitieToe,
  wijzigStatus,
  wijzigVerdacht,
} from "@/lib/beheer/aanvragen";
import { leesFilters, standaardFilters } from "@/lib/beheer/filters";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { mailMisluktBestand, maakRecord, mapNaam } from "@/lib/offerte/opslag";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { maakServiceClient, supabaseKoppeling } from "@/lib/supabase/server";

import { verwijderAanvragenLokaal, verwijderAccounts } from "./opruimen";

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
const mappen: string[] = [];
/** Een kenmerk van deze run: zoeken vindt alleen deze aanvragen. */
const run = `dash${Date.now().toString(36)}`;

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
  const email = `dashboard-${randomUUID()}@voorbeeld.test`;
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

/** Alleen het wachtwoord: aal1. */
async function alleenWachtwoord(account: Account): Promise<SupabaseClient> {
  const client = nieuweClient();
  const { error } = await client.auth.signInWithPassword({
    email: account.email,
    password: wachtwoord,
  });
  if (error) throw error;
  return client;
}

/** Wachtwoord en code: aal2. */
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

const pdf = new TextEncoder().encode("%PDF-1.4 dashboard");

async function zet(
  deel: Partial<Aanvraag> & { naam: string },
  opties: { verdacht?: boolean; mailMislukt?: boolean; ontvangen?: Date } = {},
): Promise<{ id: string; ontvangen: Date }> {
  const id = randomUUID();
  aanvragen.push(id);
  const ontvangen = opties.ontvangen ?? new Date();
  const aanvraag: Aanvraag = {
    email: "klant@voorbeeld.test",
    telefoon: "0612345678",
    plaats: "Groningen",
    categorie: "voertuigreclame",
    details: { aantalVoertuigen: 1 },
    ...deel,
  };
  await opslag.zet({
    record: maakRecord({
      id,
      ontvangen,
      aanvraag,
      bijlagen: [
        {
          naam: "Schets (versie 2) é.pdf",
          type: "application/pdf",
          inhoud: pdf,
        },
      ],
    }),
    verdacht: opties.verdacht ?? false,
    mailMislukt: opties.mailMislukt ?? false,
    inhoud: [pdf],
  });
  return { id, ontvangen };
}

async function laatsteLog(id: string, actie: string) {
  const { data, error } = await service
    .from("logboek")
    .select("wie, details")
    .eq("aanvraag_id", id)
    .eq("actie", actie)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as {
    wie: string | null;
    details: Record<string, unknown>;
  } | null;
}

let eigenaar: Account;
let medewerker: Account;
let alsEigenaar: SupabaseClient;
let alsMedewerker: SupabaseClient;
let zonderCode: SupabaseClient;
const anoniem = nieuweClient();

let vloot: { id: string; ontvangen: Date };
let gevel: { id: string; ontvangen: Date };
let spam: { id: string; ontvangen: Date };

beforeAll(async () => {
  eigenaar = await maakBeheerder("Proef Eigenaar", "eigenaar");
  medewerker = await maakBeheerder("Proef Medewerker", "medewerker");
  alsEigenaar = await volledig(eigenaar);
  alsMedewerker = await volledig(medewerker);
  zonderCode = await alleenWachtwoord(medewerker);

  vloot = await zet(
    {
      naam: `Fleur Visser ${run}`,
      bedrijfsnaam: "Visser 100% Bouw_BV",
      dienst: "autobelettering",
      details: { aantalVoertuigen: 4 },
    },
    { mailMislukt: true, ontvangen: new Date(Date.now() - 2 * 60_000) },
  );
  gevel = await zet(
    {
      naam: `Bram de Boer ${run}`,
      plaats: "Winsum",
      categorie: "gevelreclame",
      dienst: "lichtbakken",
      details: {},
    },
    { ontvangen: new Date(Date.now() - 60_000) },
  );
  spam = await zet({ naam: `Snelle Invuller ${run}` }, { verdacht: true });
});

afterAll(async () => {
  await verwijderAanvragenLokaal(inject("supabaseDbUrl"), aanvragen);
  for (const id of aanvragen) {
    await service.storage.from("bijlagen").remove([`${id}/bijlage-1.pdf`]);
  }
  await service.from("verwijderde_aanvragen").delete().in("id", aanvragen);
  for (const map of mappen) await rm(map, { recursive: true, force: true });
  await verwijderAccounts(inject("supabaseDbUrl"), accounts);
});

async function namen(client: SupabaseClient, zoek: Record<string, string>) {
  const lijst = await lijstAanvragen(client, leesFilters({ q: run, ...zoek }));
  if (lijst.soort !== "gelukt") throw new Error(lijst.soort);
  return lijst.regels.map((regel) => regel.naam.replace(` ${run}`, ""));
}

describe("lijst, filters en zoeken", () => {
  it("toont een beheerder de aanvragen, nieuwste eerst, zonder spam", async () => {
    expect(await namen(alsMedewerker, {})).toEqual([
      "Bram de Boer",
      "Fleur Visser",
    ]);
    expect(await namen(alsEigenaar, { spam: "alleen" })).toEqual([
      "Snelle Invuller",
    ]);
    expect(await namen(alsEigenaar, { spam: "alle" })).toHaveLength(3);
  });

  it("filtert op grote klus, dienst, status, mislukte mail en periode", async () => {
    expect(await namen(alsEigenaar, { groot: "ja" })).toEqual([
      "Bram de Boer",
      "Fleur Visser",
    ]);
    expect(await namen(alsEigenaar, { dienst: "gevelreclame" })).toEqual([
      "Bram de Boer",
    ]);
    expect(
      await namen(alsEigenaar, { dienst: "voertuigreclame/autobelettering" }),
    ).toEqual(["Fleur Visser"]);
    expect(await namen(alsEigenaar, { mail: "mislukt" })).toEqual([
      "Fleur Visser",
    ]);
    expect(await namen(alsEigenaar, { status: "gewonnen" })).toEqual([]);
    const morgen = new Date(Date.now() + 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(await namen(alsEigenaar, { van: morgen })).toEqual([]);
    expect(await namen(alsEigenaar, { tot: morgen })).toHaveLength(2);
  });

  it("zoekt op naam, bedrijf, e-mail, plaats en nummer", async () => {
    expect(await namen(alsEigenaar, { q: `${run} winsum` })).toEqual([
      "Bram de Boer",
    ]);
    expect(await namen(alsEigenaar, { q: `${run} VISSER` })).toEqual([
      "Fleur Visser",
    ]);
    expect(
      await namen(alsEigenaar, { q: `${run} ${vloot.id.slice(0, 13)}` }),
    ).toEqual(["Fleur Visser"]);
    expect(await namen(alsEigenaar, { q: `${run} klant@voorbeeld` })).toEqual([
      "Bram de Boer",
      "Fleur Visser",
    ]);
  });

  it("behandelt %, _, komma's en haakjes als gewone tekens", async () => {
    // % en _ komen alleen in het bedrijf van Fleur voor.
    expect(await namen(alsEigenaar, { q: `${run} 100%` })).toEqual([
      "Fleur Visser",
    ]);
    expect(await namen(alsEigenaar, { q: `${run} bouw_bv` })).toEqual([
      "Fleur Visser",
    ]);
    // Als joker zou % of _ alles vinden; als teken vindt het hier niets.
    expect(await namen(alsEigenaar, { q: `${run} %%` })).toEqual([]);
    expect(await namen(alsEigenaar, { q: `${run} w_nsum` })).toEqual([]);
    for (const vreemd of [
      "a,b",
      "(x)",
      "or=(id.eq.1)",
      "naam.ilike.*",
      "\\",
      "'; drop",
    ]) {
      expect(await namen(alsEigenaar, { q: `${run} ${vreemd}` })).toEqual([]);
    }
  });

  it("toont een sessie zonder code of zonder login niets", async () => {
    expect(await lijstAanvragen(zonderCode, standaardFilters)).toEqual({
      soort: "gelukt",
      regels: [],
      totaal: 0,
    });
    expect(await lijstAanvragen(anoniem, standaardFilters)).toEqual({
      soort: "mislukt",
    });
  });
});

describe("detail en wijzigingen", () => {
  it("leest een aanvraag met bijlagen, en niet zonder code", async () => {
    const uitkomst = await leesAanvraag(alsMedewerker, vloot.id);
    expect(uitkomst.soort).toBe("gelukt");
    if (uitkomst.soort !== "gelukt") return;
    expect(uitkomst.detail.aanvraag.details).toEqual({ aantalVoertuigen: 4 });
    expect(uitkomst.detail.bijlagen.map((b) => b.naam)).toEqual([
      "Schets (versie 2) é.pdf",
    ]);
    expect(uitkomst.detail.namen.get(eigenaar.id)).toBe("Proef Eigenaar");
    expect(uitkomst.detail.logboek.map((regel) => regel.actie)).toContain(
      "mail_mislukt",
    );
    expect((await leesAanvraag(zonderCode, vloot.id)).soort).toBe(
      "geen-toegang",
    );
    expect((await leesAanvraag(alsEigenaar, "bestaat-niet-1234")).soort).toBe(
      "niet-gevonden",
    );
  });

  it("wijzigt de status met de JWT, met de beheerder als wie, en weigert een verouderde status", async () => {
    expect(
      await wijzigStatus(alsMedewerker, gevel.id, "nieuw", "in_behandeling"),
    ).toBe("gewijzigd");
    expect(await laatsteLog(gevel.id, "status_gewijzigd")).toEqual({
      wie: medewerker.id,
      details: { van: "nieuw", naar: "in_behandeling" },
    });
    // De eigenaar had de pagina nog met "nieuw" open.
    expect(await wijzigStatus(alsEigenaar, gevel.id, "nieuw", "verloren")).toBe(
      "conflict",
    );
    expect(
      await wijzigStatus(alsEigenaar, "bestaat-niet-1234", "nieuw", "verloren"),
    ).toBe("niet-gevonden");
    // Zonder code (zoals een verlopen sessie): de database toont niets, en
    // is_beheerder() zegt waarom. Niets gewijzigd.
    expect(
      await wijzigStatus(zonderCode, gevel.id, "in_behandeling", "gewonnen"),
    ).toBe("geen-toegang");
  });

  it("dezelfde status: niets schrijven, maar wel een intussen gewijzigde rij melden", async () => {
    const voor = await laatsteLog(gevel.id, "status_gewijzigd");
    expect(
      await wijzigStatus(
        alsEigenaar,
        gevel.id,
        "in_behandeling",
        "in_behandeling",
      ),
    ).toBe("ongewijzigd");
    expect(await laatsteLog(gevel.id, "status_gewijzigd")).toEqual(voor);
    // De pagina toonde nog "nieuw"; intussen is het "in behandeling".
    expect(await wijzigStatus(alsEigenaar, gevel.id, "nieuw", "nieuw")).toBe(
      "conflict",
    );
  });

  it("geeft spam vrij en markeert opnieuw", async () => {
    expect(await wijzigVerdacht(alsEigenaar, spam.id, true, false)).toBe(
      "gewijzigd",
    );
    expect(await laatsteLog(spam.id, "verdacht_gewijzigd")).toEqual({
      wie: eigenaar.id,
      details: { van: true, naar: false },
    });
    expect(await wijzigVerdacht(alsMedewerker, spam.id, true, false)).toBe(
      "conflict",
    );
    expect(await wijzigVerdacht(alsMedewerker, spam.id, false, true)).toBe(
      "gewijzigd",
    );
  });

  it("voegt een notitie toe op naam van de beheerder, niet op naam van een ander", async () => {
    expect(
      await voegNotitieToe(alsMedewerker, {
        aanvraag: vloot.id,
        tekst: "Gebeld, komt langs.",
        auteur: medewerker.id,
      }),
    ).toBe("toegevoegd");
    expect((await laatsteLog(vloot.id, "notitie_toegevoegd"))?.wie).toBe(
      medewerker.id,
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await voegNotitieToe(alsMedewerker, {
        aanvraag: vloot.id,
        tekst: "Namens de eigenaar",
        auteur: eigenaar.id,
      }),
    ).toBe("mislukt");
    expect(
      await voegNotitieToe(zonderCode, {
        aanvraag: vloot.id,
        tekst: "Zonder code",
        auteur: medewerker.id,
      }),
    ).toBe("geen-toegang");
  });
});

describe("downloads", () => {
  async function bijlageId(): Promise<string> {
    const { data } = await service
      .from("bijlagen")
      .select("id")
      .eq("aanvraag_id", vloot.id)
      .single();
    return (data as { id: string }).id;
  }

  it("geeft een beheerder een tijdelijke link die als download komt", async () => {
    const link = await maakDownloadLink(
      alsMedewerker,
      vloot.id,
      await bijlageId(),
    );
    if (!("url" in link)) throw new Error(link.fout);
    const antwoord = await fetch(link.url);
    expect(antwoord.status).toBe(200);
    expect(antwoord.headers.get("content-disposition")).toBe(
      `attachment; filename="Schets (versie 2) _.pdf"; filename*=UTF-8''Schets%20%28versie%202%29%20%C3%A9.pdf`,
    );
    expect(new Uint8Array(await antwoord.arrayBuffer())).toEqual(pdf);
  });

  it("geeft geen link aan een bijlage van een andere aanvraag", async () => {
    expect(
      await maakDownloadLink(alsEigenaar, gevel.id, await bijlageId()),
    ).toEqual({ fout: "niet-gevonden" });
  });

  it("geeft zonder code of zonder login geen link, ook niet rechtstreeks bij de opslag", async () => {
    expect(
      await maakDownloadLink(zonderCode, vloot.id, await bijlageId()),
    ).toEqual({ fout: "geen-toegang" });
    for (const client of [zonderCode, anoniem]) {
      const { data, error } = await client.storage
        .from("bijlagen")
        .createSignedUrl(`${vloot.id}/bijlage-1.pdf`, 60);
      expect(data?.signedUrl).toBeUndefined();
      expect(error).not.toBeNull();
    }
  });
});

describe("mislukte mail afhandelen", () => {
  async function dataDir(): Promise<{ map: string; markering: string }> {
    const map = await mkdtemp(path.join(tmpdir(), "signup-dashboard-"));
    mappen.push(map);
    const aanvraagMap = path.join(
      map,
      "aanvragen",
      mapNaam(vloot.id, vloot.ontvangen),
    );
    await mkdir(aanvraagMap, { recursive: true });
    const markering = path.join(aanvraagMap, mailMisluktBestand);
    await writeFile(markering, "x");
    return { map, markering };
  }

  async function bestaat(bestand: string): Promise<boolean> {
    try {
      await access(bestand);
      return true;
    } catch {
      return false;
    }
  }

  it("doet niets zonder code: de database weigert, de schijf blijft", async () => {
    const { map, markering } = await dataDir();
    expect(await handelMailAf(zonderCode, vloot.id, { dataDir: map })).toBe(
      "geen-toegang",
    );
    expect(await bestaat(markering)).toBe(true);
    const { error } = await zonderCode.rpc("markeer_mail_afgehandeld", {
      aanvraag: vloot.id,
    });
    expect(error?.message).toContain("Alleen voor beheerders");
  });

  it("handelt af in de database (wie = de beheerder) en op schijf, en is te herhalen", async () => {
    const { map, markering } = await dataDir();
    expect(await handelMailAf(alsMedewerker, vloot.id, { dataDir: map })).toBe(
      "afgehandeld",
    );
    expect(await bestaat(markering)).toBe(false);
    const { data } = await service
      .from("aanvragen")
      .select("mail_mislukt")
      .eq("id", vloot.id)
      .single();
    expect(data).toEqual({ mail_mislukt: false });
    expect((await laatsteLog(vloot.id, "mail_afgehandeld"))?.wie).toBe(
      medewerker.id,
    );

    // Een collega die het ook doet: al afgehandeld, schijf opnieuw nagekeken.
    await writeFile(markering, "x");
    expect(await handelMailAf(alsEigenaar, vloot.id, { dataDir: map })).toBe(
      "was-al-afgehandeld",
    );
    expect(await bestaat(markering)).toBe(false);
  });
});
