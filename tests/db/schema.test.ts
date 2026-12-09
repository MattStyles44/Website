/**
 * Het schema van de beheeromgeving zelf: controles op de gegevens, de
 * bewaartermijnen, het logboek en dat RLS en de rechten overal kloppen.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aanvraagId,
  aanvraagRij,
  als,
  gebruikers,
  openTestbestand,
  sluitTestbestand,
  terug,
} from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await openTestbestand();
});

afterAll(async () => {
  await sluitTestbestand(db);
});

async function voegToe(id: string, ontvangen: string, record?: string) {
  const { rows } = await db.query<{ bewaren_tot: Date; status: string }>(
    `insert into public.aanvragen
       (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
     values ($1, $2, 'interieur', 'x', 'x', 'x', 'x', $3)
     returning bewaren_tot, status`,
    [id, ontvangen, record ?? aanvraagRij(id).record],
  );
  return rows[0];
}

describe("aanvragen", () => {
  it("bewaart 12 maanden na ontvangst (in UTC) en begint als nieuw", async () => {
    await terug(db, async () => {
      const gewoon = await voegToe("schema-test-0001", "2026-03-15T23:30:00Z");
      expect(gewoon?.bewaren_tot.toISOString()).toBe(
        "2027-03-15T23:30:00.000Z",
      );
      expect(gewoon?.status).toBe("nieuw");
      const schrikkeldag = await voegToe(
        "schema-test-0002",
        "2028-02-29T12:00:00Z",
      );
      expect(schrikkeldag?.bewaren_tot.toISOString()).toBe(
        "2029-02-28T12:00:00.000Z",
      );
    });
  });

  it("weigert een ongeldig id, zoals de opslag op schijf", async () => {
    await terug(db, async () => {
      await expect(voegToe("../kort", "2026-03-15T10:00:00Z")).rejects.toThrow(
        /check constraint/,
      );
    });
  });

  it("weigert een record dat niet bij het id hoort of geen versie heeft", async () => {
    await terug(db, async () => {
      await expect(
        voegToe(
          "schema-test-0003",
          "2026-03-15T10:00:00Z",
          aanvraagRij("ander-id-00000").record,
        ),
      ).rejects.toThrow(/check constraint/);
    });
    await terug(db, async () => {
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

  it("begint zonder mislukte mail", async () => {
    const { rows } = await db.query<{ mail_mislukt: boolean }>(
      "select mail_mislukt from public.aanvragen where id = $1",
      [aanvraagId],
    );
    expect(rows).toEqual([{ mail_mislukt: false }]);
  });
});

describe("bijlagen", () => {
  it.each([
    ["een ander aanvraag-id", "ander-id-0000/bijlage-1.pdf"],
    ["geen bestandsnaam", `${aanvraagId}/`],
    ["geen map", "bijlage-1.pdf"],
    ["een stap terug", `${aanvraagId}/../ander-id-0000/x.pdf`],
  ])("weigert een opslagpad met %s", async (_, pad) => {
    await terug(db, async () => {
      await expect(
        db.query(
          `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
           values ($1, 'x.pdf', 'application/pdf', 1, $2)`,
          [aanvraagId, pad],
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  it("accepteert een bestand in de map van de aanvraag", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
         values ($1, 'x.pdf', 'application/pdf', 1, $2)`,
        [aanvraagId, `${aanvraagId}/bijlage-2.pdf`],
      );
    });
  });
});

describe("logboek", () => {
  /** Een logregel met een gekozen tijd; de trigger die de tijd vastzet staat even uit. */
  async function regelOp(tijd: string, actie: string) {
    await db.query(
      "alter table public.logboek disable trigger logboek_herkomst",
    );
    await db.query(
      "insert into public.logboek (actie, aanvraag_id, tijd) values ($1, $2, $3)",
      [actie, aanvraagId, tijd],
    );
    await db.query(
      "alter table public.logboek enable trigger logboek_herkomst",
    );
  }

  it("zet wie en tijd zelf, ook als de schrijver iets anders meegeeft", async () => {
    await als(db, "service_role", gebruikers.medewerker, async () => {
      const { rows } = await db.query<{ wie: string | null; oud: boolean }>(
        `insert into public.logboek (actie, wie, tijd)
         values ('test', $1, '2000-01-01')
         returning wie, tijd < now() - interval '1 day' as oud`,
        [gebruikers.eigenaar],
      );
      expect(rows).toEqual([{ wie: gebruikers.medewerker, oud: false }]);
    });
  });

  it("ruimt via ruim_logboek_op alleen regels na 24 maanden op", async () => {
    await terug(db, async () => {
      await regelOp(
        new Date(Date.now() - 25 * 31 * 24 * 3600 * 1000).toISOString(),
        "heel_oud",
      );
      await regelOp(
        new Date(Date.now() - 23 * 30 * 24 * 3600 * 1000).toISOString(),
        "bijna_oud",
      );
      // Als de server; niet via als(), want dat draait de opruiming terug.
      await db.query("set local role service_role");
      const { rows } = await db.query<{ aantal: number }>(
        "select public.ruim_logboek_op() as aantal",
      );
      await db.query("reset role");
      expect(rows[0]?.aantal).toBe(1);
      const over = await db.query<{ actie: string }>(
        "select actie from public.logboek where actie in ('heel_oud', 'bijna_oud')",
      );
      expect(over.rows).toEqual([{ actie: "bijna_oud" }]);
    });
  });

  it("blijft ook voor de eigenaar van de database staan", async () => {
    await terug(db, async () => {
      await db.query(
        "insert into public.logboek (actie, aanvraag_id) values ('test', $1)",
        [aanvraagId],
      );
    });
    for (const sql of [
      "update public.logboek set actie = 'nep'",
      "delete from public.logboek",
      "truncate public.logboek",
    ]) {
      await terug(db, async () => {
        await expect(db.query(sql)).rejects.toThrow(/alleen worden aangevuld/);
      });
    }
  });

  it("laat ook oude regels niet wijzigen", async () => {
    await terug(db, async () => {
      await regelOp("2000-01-01T00:00:00Z", "heel_oud");
      await expect(
        db.query(
          "update public.logboek set actie = 'nep' where actie = 'heel_oud'",
        ),
      ).rejects.toThrow(/alleen worden aangevuld/);
    });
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
      "categorieen",
      "diensten",
      "klik_tellingen",
      "logboek",
      "maandcijfers",
      "mislukte_codes",
      "notities",
      "verwijderde_aanvragen",
      "verwijderde_bijdragen",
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

  it("laat authenticated alleen de bedoelde functies aanroepen", async () => {
    const { rows } = await db.query<{ naam: string }>(
      `select p.proname as naam
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and has_function_privilege('authenticated', p.oid, 'execute')
       order by 1`,
    );
    expect(rows.map((rij) => rij.naam)).toEqual([
      "aantal_mislukte_codes",
      "is_beheerder",
      "is_eigenaar",
      "mag_bijlagen_wissen",
      "markeer_klant_gecontacteerd",
      "markeer_mail_afgehandeld",
      "registreer_mislukte_code",
      "verwijder_aanvraag_avg",
      "wis_mislukte_codes",
    ]);
  });

  it("draait de security-definer-functies met een vaste search_path", async () => {
    const { rows } = await db.query<{ naam: string; instellingen: string[] }>(
      `select p.proname as naam, p.proconfig as instellingen
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef
       order by 1`,
    );
    expect(rows.map((rij) => rij.naam)).toEqual([
      "aantal_mislukte_codes",
      "bewaak_laatste_eigenaar",
      "is_beheerder",
      "is_eigenaar",
      "log_aanvraagwijziging",
      "log_beheerderwijziging",
      "log_notitie",
      "mag_bijlagen_wissen",
      "markeer_klant_gecontacteerd",
      "markeer_maand_met_bijdragen",
      "markeer_mail_afgehandeld",
      "registreer_mislukte_code",
      "ruim_hulptabellen_op",
      "ruim_logboek_op",
      "ruim_maand_op",
      "tel_klik",
      "verwijder_aanvraag",
      "verwijder_aanvraag_avg",
      "verwijder_aanvraag_via",
      "wis_mislukte_codes",
      "zoek_account",
    ]);
    for (const rij of rows) {
      expect(rij.instellingen).toContain('search_path=""');
    }
  });

  it("maakt een privé bucket voor bijlagen, met grens en typen", async () => {
    const { rows } = await db.query(
      `select public, file_size_limit::bigint::text as grens, allowed_mime_types as typen
       from storage.buckets where id = 'bijlagen'`,
    );
    expect(rows).toEqual([
      {
        public: false,
        grens: String(20 * 1024 * 1024),
        typen: [
          "application/pdf",
          "application/postscript",
          "image/jpeg",
          "image/png",
        ],
      },
    ]);
  });
});
