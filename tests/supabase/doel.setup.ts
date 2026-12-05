/**
 * Globale opzet voor `npm run test:supabase`: kiest vóór alles de lokale
 * Supabase van de CLI (tests/db/doel.ts, kiesLokaleSupabase): nooit gehost,
 * alleen met TEST_SUPABASE_LOKAAL=1, op deze machine, en alleen met het
 * adres en de sleutel die `supabase status` voor de lokale stack geeft.
 * Controleert daarna dat die bereikbaar is. Anders mislukt de run met
 * uitleg; de tests worden nooit stil overgeslagen.
 *
 * Testgereedschap, geen code van de site; daarom leest het zelf process.env.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";
import type { TestProject } from "vitest/node";

import {
  isGehosteSupabase,
  isLokaal,
  kiesLokaleSupabase,
  leesCliStatus,
} from "../db/doel";
import { wachtOpSjablonen } from "./mailpit";

declare module "vitest" {
  export interface ProvidedContext {
    supabaseUrl: string;
    supabaseSleutel: string;
    /** De publishable key van de lokale stack, voor de inlogtests. */
    supabasePublishableKey: string;
    /** Mailpit van de lokale stack (uitnodigingsmails), of "" zonder. */
    mailpitUrl: string;
    /** De database van de lokale stack, om testaccounts op te ruimen. */
    supabaseDbUrl: string;
  }
}

const root = path.resolve(import.meta.dirname, "../..");

function cliStatus(): Record<string, string> | undefined {
  const cli = process.env.SUPABASE_CLI?.trim() || "supabase";
  try {
    return leesCliStatus(
      execFileSync(cli, ["status", "-o", "env"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch {
    return undefined;
  }
}

export default async function setup(project: TestProject) {
  const status = cliStatus();
  const keuze = kiesLokaleSupabase({
    status,
    url: process.env.TEST_SUPABASE_URL?.trim() || undefined,
    sleutel: process.env.TEST_SUPABASE_SECRET_KEY?.trim() || undefined,
    lokaalSupabaseGekozen: process.env.TEST_SUPABASE_LOKAAL?.trim() === "1",
  });
  if ("reden" in keuze) {
    throw new Error(`test:supabase geweigerd. ${keuze.reden}`);
  }
  const { url, sleutel } = keuze;
  // Is de API er (en de opslag)? Liever nu een duidelijke fout dan 20 rare.
  const antwoord = await fetch(new URL("/storage/v1/bucket/bijlagen", url), {
    headers: { apikey: sleutel, authorization: `Bearer ${sleutel}` },
  }).catch((fout: unknown) => {
    throw new Error(
      `Supabase op ${url} is niet bereikbaar. Start eerst supabase start.`,
      { cause: fout },
    );
  });
  if (!antwoord.ok) {
    throw new Error(
      `Supabase op ${url} geeft ${antwoord.status} voor de bucket bijlagen. ` +
        "Zijn de migraties toegepast (supabase start / supabase db reset)?",
    );
  }
  const publishable = status?.PUBLISHABLE_KEY || status?.ANON_KEY;
  if (!publishable) {
    throw new Error("supabase status gaf geen PUBLISHABLE_KEY of ANON_KEY.");
  }
  const dbUrl = status?.DB_URL;
  if (!dbUrl || !isLokaal(dbUrl) || isGehosteSupabase(dbUrl)) {
    throw new Error("supabase status gaf geen lokale DB_URL.");
  }
  project.provide("supabaseDbUrl", dbUrl);
  const mailpit = status?.MAILPIT_URL ?? status?.INBUCKET_URL;
  if (mailpit) {
    await wachtOpSjablonen(
      createClient(url, sleutel, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
      mailpit,
    );
  }
  project.provide("supabaseUrl", url);
  project.provide("supabaseSleutel", sleutel);
  project.provide("supabasePublishableKey", publishable);
  project.provide(
    "mailpitUrl",
    status?.MAILPIT_URL ?? status?.INBUCKET_URL ?? "",
  );
}
