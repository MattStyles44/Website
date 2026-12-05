/**
 * Welke Supabase de end-to-end-tests (`npm run test:e2e`) gebruiken: alleen de
 * lokale stack van de Supabase-CLI, met dezelfde regels als test:supabase
 * (tests/db/doel.ts): nooit gehost Supabase, alleen met
 * TEST_SUPABASE_LOKAAL=1, op deze machine, en met het adres en de sleutels
 * die `supabase status` geeft. Er staat geen sleutel in de repo.
 *
 * Testgereedschap, geen code van de site; daarom leest het zelf process.env.
 */
import { execFileSync } from "node:child_process";

import {
  isGehosteSupabase,
  isLokaal,
  kiesLokaleSupabase,
  leesCliStatus,
} from "../tests/db/doel";

export interface LokaleSupabase {
  url: string;
  geheim: string;
  publishable: string;
  mailpit: string;
  /** De database van de lokale stack, om testaccounts op te ruimen. */
  db: string;
}

let gekozen: LokaleSupabase | undefined;

export function lokaleSupabase(): LokaleSupabase {
  if (gekozen !== undefined) return gekozen;
  const cli = process.env.SUPABASE_CLI?.trim() || "supabase";
  let status: Record<string, string> | undefined;
  try {
    status = leesCliStatus(
      execFileSync(cli, ["status", "-o", "env"], {
        // Playwright draait vanuit de root van het project.
        cwd: process.cwd(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch {
    status = undefined;
  }
  const keuze = kiesLokaleSupabase({
    status,
    url: process.env.TEST_SUPABASE_URL?.trim() || undefined,
    sleutel: process.env.TEST_SUPABASE_SECRET_KEY?.trim() || undefined,
    lokaalSupabaseGekozen: process.env.TEST_SUPABASE_LOKAAL?.trim() === "1",
  });
  if ("reden" in keuze) throw new Error(`test:e2e geweigerd. ${keuze.reden}`);
  const publishable = status?.PUBLISHABLE_KEY || status?.ANON_KEY;
  const mailpit = status?.MAILPIT_URL || status?.INBUCKET_URL;
  const db = status?.DB_URL;
  if (
    !publishable ||
    !mailpit ||
    !db ||
    !isLokaal(db) ||
    isGehosteSupabase(db)
  ) {
    throw new Error(
      "supabase status gaf geen PUBLISHABLE_KEY, MAILPIT_URL of lokale DB_URL. Start Supabase met Mailpit (zie README).",
    );
  }
  gekozen = { url: keuze.url, geheim: keuze.sleutel, publishable, mailpit, db };
  return gekozen;
}
