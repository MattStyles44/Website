/**
 * Globale opzet voor `npm run test:db`: een lege Postgres-database met de
 * Supabase-nabootsing (supabase/tests/supabase-stub.sql) en alle migraties
 * uit supabase/migrations.
 *
 * - Met `TEST_DATABASE_URL` naar een kale Postgres (een superuser, zoals in
 *   CI): maakt daarin een tijdelijke database aan en ruimt die na afloop op.
 * - Met `TEST_DATABASE_URL` naar een lokale Supabase-database van
 *   `supabase db start` (schema's auth en storage), alleen met
 *   `TEST_SUPABASE_LOKAAL=1` en op een adres op deze machine: gebruikt die
 *   zoals hij is, zonder nabootsing. De Supabase-CLI heeft de migraties dan
 *   al toegepast; de setup controleert dat ze er allemaal zijn. Een echt
 *   Supabase-project wordt altijd geweigerd: zie tests/db/doel.ts.
 * - Zonder: start een tijdelijke Postgres (initdb en pg_ctl) in een eigen map,
 *   alleen via een socket, en ruimt die na afloop op. De binaries komen uit
 *   `PG_BIN`, uit `pg_config --bindir` of uit /usr/lib/postgresql/<versie>/bin.
 *
 * Lukt geen van beide, dan mislukt de testrun met uitleg: de tests worden
 * nooit stil overgeslagen.
 *
 * Dit is testgereedschap, geen code van de site; daarom leest het zelf
 * process.env in plaats van via src/env.ts.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { chown, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";

import { Client } from "pg";
import type { TestProject } from "vitest/node";

import { kiesModus, weigerVooraf } from "./doel";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const root = path.resolve(import.meta.dirname, "../..");
const migratieMap = path.join(root, "supabase/migrations");
const stub = path.join(root, "supabase/tests/supabase-stub.sql");

export default async function setup(project: TestProject) {
  const gegeven = process.env.TEST_DATABASE_URL?.trim();
  const server = gegeven ? undefined : await startTijdelijkePostgres();
  const basisUrl = gegeven || server?.url;
  if (basisUrl === undefined) throw new Error("Geen database.");

  if (gegeven) {
    const vooraf = weigerVooraf(gegeven);
    if (vooraf !== undefined) throw new Error(`test:db geweigerd. ${vooraf}`);
    const keuze = kiesModus({
      url: gegeven,
      heeftSupabaseSchemas: await heeftSupabaseSchemas(gegeven),
      lokaalSupabaseGekozen: process.env.TEST_SUPABASE_LOKAAL?.trim() === "1",
    });
    if (keuze.modus === "geweigerd") {
      throw new Error(`test:db geweigerd. ${keuze.reden}`);
    }
    if (keuze.modus === "supabase") {
      await controleerToegepast(gegeven);
      project.provide("databaseUrl", gegeven);
      return;
    }
  }

  const naam = `beheer_test_${randomBytes(6).toString("hex")}`;
  await metClient(basisUrl, (client) =>
    client.query(`create database ${naam}`),
  );
  const url = metDatabase(basisUrl, naam);

  try {
    await metClient(url, async (client) => {
      await client.query(await readFile(stub, "utf8"));
      for (const bestand of migraties()) {
        try {
          await client.query(
            await readFile(path.join(migratieMap, bestand), "utf8"),
          );
        } catch (fout) {
          throw new Error(`Migratie ${bestand} mislukt: ${String(fout)}`);
        }
      }
    });
  } catch (fout) {
    await ruimOp(basisUrl, naam, server);
    throw fout;
  }

  project.provide("databaseUrl", url);
  return () => ruimOp(basisUrl, naam, server);
}

/** Of de database van Supabase is (met de schema's auth en storage). */
async function heeftSupabaseSchemas(url: string): Promise<boolean> {
  return metClient(url, async (client) => {
    const { rows } = await client.query<{ supabase: boolean }>(
      `select to_regnamespace('auth') is not null
          and to_regnamespace('storage') is not null as supabase`,
    );
    return rows[0]?.supabase === true;
  });
}

/** Controleert dat de Supabase-CLI alle migraties heeft toegepast. */
async function controleerToegepast(url: string): Promise<void> {
  const verwacht = migraties().map((bestand) => bestand.split("_")[0] ?? "");
  const toegepast = await metClient(url, async (client) => {
    const tabel = await client.query<{ bestaat: boolean }>(
      "select to_regclass('supabase_migrations.schema_migrations') is not null as bestaat",
    );
    if (tabel.rows[0]?.bestaat !== true) return [];
    const { rows } = await client.query<{ version: string }>(
      "select version from supabase_migrations.schema_migrations",
    );
    return rows.map((rij) => rij.version);
  });
  const ontbreekt = verwacht.filter((versie) => !toegepast.includes(versie));
  if (ontbreekt.length > 0) {
    throw new Error(
      `Deze Supabase-database mist de migraties ${ontbreekt.join(", ")}. ` +
        "Pas ze eerst toe (supabase db start of supabase db reset).",
    );
  }
}

/** De migraties op volgorde (de bestandsnaam begint met een tijdstempel). */
function migraties(): string[] {
  return readdirSync(migratieMap)
    .filter((bestand) => bestand.endsWith(".sql"))
    .sort();
}

async function metClient<T>(
  url: string,
  werk: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await werk(client);
  } finally {
    await client.end();
  }
}

function metDatabase(url: string, database: string): string {
  const adres = new URL(url);
  adres.pathname = `/${database}`;
  return adres.toString();
}

async function ruimOp(
  basisUrl: string,
  naam: string,
  server: TijdelijkePostgres | undefined,
): Promise<void> {
  try {
    await metClient(basisUrl, (client) =>
      client.query(`drop database if exists ${naam} with (force)`),
    );
  } finally {
    await server?.stop();
  }
}

interface TijdelijkePostgres {
  url: string;
  stop(): Promise<void>;
}

/** Start een Postgres in een tijdelijke map; alleen bereikbaar via een socket. */
async function startTijdelijkePostgres(): Promise<TijdelijkePostgres> {
  const bin = zoekPostgresBin();
  // initdb weigert als root te draaien; draai dan als de gebruiker postgres.
  const alsRoot = userInfo().uid === 0;
  const voor = alsRoot ? ["runuser", "-u", "postgres", "--"] : [];
  const draai = (programma: string, args: string[]) => {
    const [opdracht, ...rest] = [...voor, path.join(bin, programma), ...args];
    const uitkomst = spawnSync(opdracht ?? "", rest, { encoding: "utf8" });
    if (uitkomst.status !== 0) {
      throw new Error(
        `${programma} mislukt: ${uitkomst.error?.message ?? ""}${uitkomst.stderr ?? ""}`,
      );
    }
  };

  const map = await mkdtemp(path.join(tmpdir(), "beheer-db-"));
  if (alsRoot) {
    const id = execFileSync("id", ["-u", "postgres"], { encoding: "utf8" });
    const groep = execFileSync("id", ["-g", "postgres"], { encoding: "utf8" });
    await chown(map, Number(id.trim()), Number(groep.trim()));
  }
  const data = path.join(map, "data");
  // De socket staat in een eigen map, dus de standaardpoort botst nergens mee.
  const poort = 5432;

  try {
    draai("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync"]);
    draai("pg_ctl", [
      "-D",
      data,
      "-l",
      path.join(map, "postgres.log"),
      "-w",
      "-o",
      `-p ${poort} -k ${map} -c listen_addresses='' -c fsync=off`,
      "start",
    ]);
  } catch (fout) {
    await rm(map, { recursive: true, force: true });
    throw fout;
  }

  return {
    url: `postgresql://postgres@localhost:${poort}/postgres?host=${encodeURIComponent(map)}`,
    async stop() {
      try {
        draai("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      } finally {
        await rm(map, { recursive: true, force: true });
      }
    },
  };
}

function zoekPostgresBin(): string {
  const kandidaten: string[] = [];
  const uitOmgeving = process.env.PG_BIN?.trim();
  if (uitOmgeving) kandidaten.push(uitOmgeving);
  try {
    kandidaten.push(
      execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim(),
    );
  } catch {
    // pg_config staat niet op het PATH.
  }
  const debian = "/usr/lib/postgresql";
  if (existsSync(debian)) {
    for (const versie of readdirSync(debian).sort(
      (a, b) => Number(b) - Number(a),
    )) {
      kandidaten.push(path.join(debian, versie, "bin"));
    }
  }
  const gevonden = kandidaten.find((map) =>
    existsSync(path.join(map, "initdb")),
  );
  if (gevonden === undefined) {
    throw new Error(
      "Geen Postgres gevonden voor npm run test:db. Zet TEST_DATABASE_URL " +
        "(een superuser, bijv. postgresql://postgres:postgres@localhost:5432/postgres) " +
        "of PG_BIN (de map met initdb en pg_ctl).",
    );
  }
  return gevonden;
}
