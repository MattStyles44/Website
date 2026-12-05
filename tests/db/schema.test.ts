/**
 * Het schema van de beheeromgeving zelf: controles op de gegevens,
 * de bewaartermijn en dat RLS en de rechten overal kloppen.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { aanvraagRij, verbind } from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await verbind();
});

afterAll(async () => {
  await db.end();
});

/** Voert `werk` uit in een transactie die wordt teruggedraaid. */
async function terug<T>(werk: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    return await werk();
  } finally {
    await db.query("rollback");
  }
}

async function voegToe(id: string, ontvangen: string, record?: string) {
  const rij = aanvraagRij(id);
  const { rows } = await db.query<{ bewaren_tot: Date; status: string }>(
    `insert into public.aanvragen
       (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
     values ($1, $2, 'x', 'x', 'x', 'x', 'x', $3)
     returning bewaren_tot, status`,
    [id, ontvangen, record ?? rij.record],
  );
  return rows[0];
}

describe("aanvragen", () => {
  it("bewaart 12 maanden na ontvangst (in UTC) en begint als nieuw", async () => {
    await terug(async () => {
      const gewoon = await voegToe(
        "schema-test-0001",
        "2026-03-15T23:30:00.000Z",
        aanvraagRij("schema-test-0001").record,
      );
      expect(gewoon?.bewaren_tot.toISOString()).toBe(
        "2027-03-15T23:30:00.000Z",
      );
      expect(gewoon?.status).toBe("nieuw");

      const schrikkeldag = await voegToe(
        "schema-test-0002",
        "2028-02-29T12:00:00.000Z",
        aanvraagRij("schema-test-0002").record,
      );
      expect(schrikkeldag?.bewaren_tot.toISOString()).toBe(
        "2029-02-28T12:00:00.000Z",
      );
    });
  });

  it("weigert een ongeldig id, zoals de opslag op schijf", async () => {
    await terug(async () => {
      await expect(
        voegToe(
          "../kort",
          "2026-03-15T10:00:00Z",
          aanvraagRij("../kort").record,
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  it("weigert een record dat niet bij het id hoort of geen versie heeft", async () => {
    await terug(async () => {
      await expect(
        voegToe(
          "schema-test-0003",
          "2026-03-15T10:00:00Z",
          aanvraagRij("ander-id-00000").record,
        ),
      ).rejects.toThrow(/check constraint/);
    });
    await terug(async () => {
      await expect(
        voegToe(
          "schema-test-0004",
          "2026-03-15T10:00:00Z",
          JSON.stringify({ id: "schema-test-0004" }),
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  it("kent alleen de vijf statussen", async () => {
    const { rows } = await db.query<{ waarde: string }>(
      "select unnest(enum_range(null::public.aanvraag_status))::text as waarde",
    );
    expect(rows.map((rij) => rij.waarde)).toEqual([
      "nieuw",
      "in_behandeling",
      "offerte_verstuurd",
      "gewonnen",
      "verloren",
    ]);
  });
});

describe("RLS en rechten", () => {
  it("staat RLS aan op elke tabel in public", async () => {
    const { rows } = await db.query<{ tabel: string; rls: boolean }>(
      `select c.relname as tabel, c.relrowsecurity as rls
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
       order by 1`,
    );
    expect(rows.map((rij) => rij.tabel)).toEqual([
      "aanvragen",
      "beheerders",
      "bijlagen",
      "logboek",
      "notities",
    ]);
    expect(rows.every((rij) => rij.rls)).toBe(true);
  });

  it("geeft anon geen enkel recht op tabellen, sequences of functies in public", async () => {
    const { rows } = await db.query<{ object: string }>(
      `select c.relname as object
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'S')
         and (has_table_privilege('anon', c.oid,
                'select, insert, update, delete, truncate, references, trigger')
              or (c.relkind = 'S' and has_sequence_privilege('anon', c.oid, 'usage, select, update')))
       union all
       select p.proname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`,
    );
    expect(rows).toEqual([]);
  });

  it("draait de security-definer-functies met een vaste search_path", async () => {
    const { rows } = await db.query<{ naam: string; instellingen: string[] }>(
      `select p.proname as naam, p.proconfig as instellingen
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef
       order by 1`,
    );
    expect(rows.map((rij) => rij.naam)).toEqual([
      "bewaak_laatste_eigenaar",
      "is_beheerder",
      "is_eigenaar",
      "log_statuswijziging",
    ]);
    for (const rij of rows) {
      expect(rij.instellingen).toContain('search_path=""');
    }
  });

  it("maakt een privé bucket voor bijlagen", async () => {
    const { rows } = await db.query<{ public: boolean }>(
      "select public from storage.buckets where id = 'bijlagen'",
    );
    expect(rows).toEqual([{ public: false }]);
  });
});
