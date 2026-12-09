/**
 * Ruimt accounts van een testrun op in de lokale Supabase (test:supabase en
 * test:e2e), ook de laatste actieve eigenaar. Die kan via de API niet weg
 * (trigger beheerders_laatste_eigenaar); daarom rechtstreeks in de lokale
 * database, met de trigger alleen binnen deze transactie uit. ALTER TABLE is
 * transactioneel en neemt een slot: andere verbindingen zien de trigger
 * nooit uitgeschakeld. Zo blijven er geen eigenaren achter die test:db
 * (dat van één eigenaar uitgaat) in de war brengen.
 *
 * Alleen voor de lokale stack: het adres komt uit `supabase status` en moet
 * op deze machine zijn (tests/db/doel.ts).
 */
import pg from "pg";

import { isGehosteSupabase, isLokaal } from "../db/doel";

export async function verwijderAccounts(
  dbUrl: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  if (!isLokaal(dbUrl) || isGehosteSupabase(dbUrl)) {
    throw new Error(`Opruimen geweigerd: ${dbUrl} is niet de lokale database.`);
  }
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query("begin");
    await client.query(
      "alter table public.beheerders disable trigger beheerders_laatste_eigenaar",
    );
    await client.query("delete from auth.users where id = any($1::uuid[])", [
      [...ids],
    ]);
    await client.query(
      "alter table public.beheerders enable trigger beheerders_laatste_eigenaar",
    );
    await client.query("commit");
  } catch (fout) {
    await client.query("rollback");
    throw fout;
  } finally {
    await client.end();
  }
}

/**
 * Verwijdert vastgelegde maandcijfers van een testrun uit de lokale database
 * (de server zelf mag ze niet verwijderen). Maanden als JJJJ-MM-01.
 */
export async function verwijderMaandcijfers(
  dbUrl: string,
  maanden: readonly string[],
): Promise<void> {
  if (maanden.length === 0) return;
  if (!isLokaal(dbUrl) || isGehosteSupabase(dbUrl)) {
    throw new Error(`Opruimen geweigerd: ${dbUrl} is niet de lokale database.`);
  }
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query(
      "delete from public.maandcijfers where maand = any($1::date[])",
      [[...maanden]],
    );
  } finally {
    await client.end();
  }
}

/**
 * Verwijdert testaanvragen rechtstreeks uit de lokale database (rijen, met
 * bijlage-rijen en notities via cascade, en hun tombstones). Voor het
 * opruimen na een test: verwijder_aanvraag eist een bijdrage zodra de maand
 * in maandcijfers staat, en testgegevens horen niet in de cijfers. De
 * bestanden in de bucket haalt de test zelf weg (Storage API).
 */
export async function verwijderAanvragenLokaal(
  dbUrl: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  if (!isLokaal(dbUrl) || isGehosteSupabase(dbUrl)) {
    throw new Error(`Opruimen geweigerd: ${dbUrl} is niet de lokale database.`);
  }
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query("delete from public.aanvragen where id = any($1)", [
      [...ids],
    ]);
    await client.query(
      "delete from public.verwijderde_aanvragen where id = any($1)",
      [[...ids]],
    );
  } finally {
    await client.end();
  }
}
