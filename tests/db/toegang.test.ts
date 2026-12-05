/**
 * De toegangsregels van de beheeromgeving (supabase/migrations), per rol,
 * tegen een echte Postgres. Draait met `npm run test:db`.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aantal,
  aanvraagId,
  aanvraagRij,
  als,
  gebruikers,
  tweedeAanvraagId,
  verbind,
  voegAanvraagToe,
  zetTestgegevensKlaar,
} from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await verbind();
  await zetTestgegevensKlaar(db);
});

afterAll(async () => {
  await db.end();
});

const tabellen = [
  "beheerders",
  "aanvragen",
  "bijlagen",
  "notities",
  "logboek",
] as const;

const geweigerd = /permission denied/;
const rlsGeweigerd = /row-level security/;

describe("anon (niet ingelogd)", () => {
  it.each(tabellen)("mag %s niet lezen", async (tabel) => {
    await als(db, "anon", undefined, async () => {
      await expect(db.query(`select * from public.${tabel}`)).rejects.toThrow(
        geweigerd,
      );
    });
  });

  it("mag geen aanvraag invoegen", async () => {
    const rij = aanvraagRij("anon-aanvraag-01");
    await als(db, "anon", undefined, async () => {
      await expect(
        db.query(
          `insert into public.aanvragen
             (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
           values ($1, $2, 'x', 'x', 'x', 'x', 'x', $3)`,
          [rij.id, rij.ontvangen, rij.record],
        ),
      ).rejects.toThrow(geweigerd);
    });
  });

  it("ziet geen bestanden in de opslag", async () => {
    await als(db, "anon", undefined, async () => {
      expect(await aantal(db, "select * from storage.objects")).toBe(0);
    });
  });

  it("mag is_beheerder() niet aanroepen", async () => {
    await als(db, "anon", undefined, async () => {
      await expect(db.query("select public.is_beheerder()")).rejects.toThrow(
        geweigerd,
      );
    });
  });
});

describe("ingelogd zonder beheerder te zijn", () => {
  const wie = gebruikers.buitenstaander;

  it.each(tabellen)("ziet niets in %s", async (tabel) => {
    await als(db, "authenticated", wie, async () => {
      expect(await aantal(db, `select * from public.${tabel}`)).toBe(0);
    });
  });

  it("kan geen status wijzigen", async () => {
    await als(db, "authenticated", wie, async () => {
      expect(
        await aantal(
          db,
          "update public.aanvragen set status = 'gewonnen' where id = $1",
          [aanvraagId],
        ),
      ).toBe(0);
    });
  });

  it("kan geen notitie toevoegen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          "insert into public.notities (aanvraag_id, tekst) values ($1, 'hallo')",
          [aanvraagId],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
  });

  it("ziet geen bijlagen in de opslag en is geen beheerder", async () => {
    await als(db, "authenticated", wie, async () => {
      expect(await aantal(db, "select * from storage.objects")).toBe(0);
      const { rows } = await db.query<{ ok: boolean }>(
        "select public.is_beheerder() as ok",
      );
      expect(rows[0]?.ok).toBe(false);
    });
  });
});

describe("inactieve beheerder", () => {
  const wie = gebruikers.inactief;

  it.each(tabellen)("ziet niets in %s", async (tabel) => {
    await als(db, "authenticated", wie, async () => {
      expect(await aantal(db, `select * from public.${tabel}`)).toBe(0);
    });
  });

  it("ziet geen bijlagen in de opslag en kan niets wijzigen", async () => {
    await als(db, "authenticated", wie, async () => {
      expect(await aantal(db, "select * from storage.objects")).toBe(0);
      expect(
        await aantal(
          db,
          "update public.aanvragen set status = 'gewonnen' where id = $1",
          [aanvraagId],
        ),
      ).toBe(0);
      await expect(
        db.query(
          "insert into public.notities (aanvraag_id, tekst) values ($1, 'hallo')",
          [aanvraagId],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
  });
});

describe("actieve beheerder (medewerker)", () => {
  const wie = gebruikers.medewerker;

  // Het logboek is nog leeg; zie de statuswijziging hieronder.
  it.each(tabellen.filter((tabel) => tabel !== "logboek"))(
    "leest %s",
    async (tabel) => {
      await als(db, "authenticated", wie, async () => {
        expect(
          await aantal(db, `select * from public.${tabel}`),
        ).toBeGreaterThan(0);
      });
    },
  );

  it("wijzigt de status: bijgewerkt en het logboek volgen vanzelf", async () => {
    await als(db, "authenticated", wie, async () => {
      // Zet bijgewerkt eerst (buiten RLS om) op een oude datum.
      await db.query("reset role");
      await db.query(
        "update public.aanvragen set bijgewerkt = '2000-01-01' where id = $1",
        [aanvraagId],
      );
      await db.query("set local role authenticated");

      expect(
        await aantal(
          db,
          "update public.aanvragen set status = 'in_behandeling' where id = $1",
          [aanvraagId],
        ),
      ).toBe(1);

      const na = await db.query<{ status: string; bijgewerkt: Date }>(
        "select status, bijgewerkt from public.aanvragen where id = $1",
        [aanvraagId],
      );
      expect(na.rows[0]?.status).toBe("in_behandeling");
      expect(na.rows[0]?.bijgewerkt.getUTCFullYear()).not.toBe(2000);

      const log = await db.query<{
        wie: string;
        actie: string;
        details: { van: string; naar: string };
      }>(
        "select wie, actie, details from public.logboek where aanvraag_id = $1",
        [aanvraagId],
      );
      expect(log.rows).toEqual([
        {
          wie,
          actie: "status_gewijzigd",
          details: { van: "nieuw", naar: "in_behandeling" },
        },
      ]);
    });
  });

  it("schrijft geen logregel als de status gelijk blijft", async () => {
    await als(db, "authenticated", wie, async () => {
      await db.query(
        "update public.aanvragen set status = 'nieuw' where id = $1",
        [aanvraagId],
      );
      expect(await aantal(db, "select * from public.logboek")).toBe(0);
    });
  });

  it.each(["naam", "email", "verdacht", "grote_klus", "record", "bijgewerkt"])(
    "kan kolom %s niet wijzigen",
    async (kolom) => {
      await als(db, "authenticated", wie, async () => {
        await expect(
          db.query(
            `update public.aanvragen set ${kolom} = ${kolom} where id = $1`,
            [aanvraagId],
          ),
        ).rejects.toThrow(geweigerd);
      });
    },
  );

  it("kan geen aanvraag invoegen of verwijderen", async () => {
    const rij = aanvraagRij("nieuwe-aanvraag-01");
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          `insert into public.aanvragen
             (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
           values ($1, $2, 'x', 'x', 'x', 'x', 'x', $3)`,
          [rij.id, rij.ontvangen, rij.record],
        ),
      ).rejects.toThrow(geweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query("delete from public.aanvragen where id = $1", [aanvraagId]),
      ).rejects.toThrow(geweigerd);
    });
  });

  it("kan geen bijlagen invoegen, wijzigen of verwijderen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
           values ($1, 'x.pdf', 'application/pdf', 1, 'x/x.pdf')`,
          [aanvraagId],
        ),
      ).rejects.toThrow(geweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query("update public.bijlagen set naam = 'y'"),
      ).rejects.toThrow(geweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      await expect(db.query("delete from public.bijlagen")).rejects.toThrow(
        geweigerd,
      );
    });
  });

  it("voegt een notitie toe met zichzelf als auteur", async () => {
    await als(db, "authenticated", wie, async () => {
      const { rows } = await db.query<{ auteur: string }>(
        `insert into public.notities (aanvraag_id, tekst)
         values ($1, 'Klant teruggebeld') returning auteur`,
        [aanvraagId],
      );
      expect(rows[0]?.auteur).toBe(wie);
    });
  });

  it("kan geen notitie toevoegen namens een ander", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          `insert into public.notities (aanvraag_id, auteur, tekst)
           values ($1, $2, 'Namens de eigenaar')`,
          [aanvraagId, gebruikers.eigenaar],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
  });

  it("kan geen lege notitie toevoegen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          "insert into public.notities (aanvraag_id, tekst) values ($1, '   ')",
          [aanvraagId],
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  it("kan notities niet wijzigen of verwijderen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query("update public.notities set tekst = 'anders'"),
      ).rejects.toThrow(geweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      await expect(db.query("delete from public.notities")).rejects.toThrow(
        geweigerd,
      );
    });
  });

  it("kan het logboek niet aanvullen, wijzigen of verwijderen", async () => {
    for (const sql of [
      "insert into public.logboek (actie) values ('nep')",
      "update public.logboek set actie = 'nep'",
      "delete from public.logboek",
      "truncate public.logboek",
    ]) {
      await als(db, "authenticated", wie, async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });

  it("leest alleen bijlagen uit de bucket bijlagen", async () => {
    await als(db, "authenticated", wie, async () => {
      const { rows } = await db.query<{ bucket_id: string }>(
        "select bucket_id from storage.objects",
      );
      expect(rows).toEqual([{ bucket_id: "bijlagen" }]);
    });
  });

  it("kan geen bestanden in de opslag zetten, wijzigen of verwijderen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          "insert into storage.objects (bucket_id, name) values ('bijlagen', 'nieuw.pdf')",
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      expect(await aantal(db, "update storage.objects set name = 'x'")).toBe(0);
      expect(await aantal(db, "delete from storage.objects")).toBe(0);
    });
  });

  it("kan geen beheerders toevoegen, wijzigen of verwijderen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          "insert into public.beheerders (user_id, naam) values ($1, 'Nieuw')",
          [gebruikers.buitenstaander],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
    await als(db, "authenticated", wie, async () => {
      expect(
        await aantal(
          db,
          "update public.beheerders set rol = 'eigenaar' where user_id = $1",
          [wie],
        ),
      ).toBe(0);
      expect(
        await aantal(db, "delete from public.beheerders where user_id = $1", [
          gebruikers.eigenaar,
        ]),
      ).toBe(0);
    });
  });
});

describe("eigenaar", () => {
  const wie = gebruikers.eigenaar;

  it("voegt een beheerder toe, wijzigt en verwijdert er een", async () => {
    await als(db, "authenticated", wie, async () => {
      expect(
        await aantal(
          db,
          "insert into public.beheerders (user_id, naam) values ($1, 'Nieuw')",
          [gebruikers.buitenstaander],
        ),
      ).toBe(1);
      expect(
        await aantal(
          db,
          "update public.beheerders set actief = false where user_id = $1",
          [gebruikers.medewerker],
        ),
      ).toBe(1);
      expect(
        await aantal(db, "delete from public.beheerders where user_id = $1", [
          gebruikers.inactief,
        ]),
      ).toBe(1);
    });
  });

  it("kan user_id van een beheerder niet wijzigen", async () => {
    await als(db, "authenticated", wie, async () => {
      await expect(
        db.query(
          "update public.beheerders set user_id = $1 where user_id = $2",
          [gebruikers.buitenstaander, gebruikers.medewerker],
        ),
      ).rejects.toThrow(geweigerd);
    });
  });

  it("kan de laatste actieve eigenaar niet weghalen of degraderen", async () => {
    for (const sql of [
      "update public.beheerders set rol = 'medewerker' where user_id = $1",
      "update public.beheerders set actief = false where user_id = $1",
      "delete from public.beheerders where user_id = $1",
    ]) {
      await als(db, "authenticated", wie, async () => {
        await expect(db.query(sql, [wie])).rejects.toThrow(
          /minstens één actieve eigenaar/,
        );
      });
    }
  });

  it("kan zichzelf degraderen als er een andere eigenaar is", async () => {
    await als(db, "authenticated", wie, async () => {
      await db.query(
        "update public.beheerders set rol = 'eigenaar' where user_id = $1",
        [gebruikers.medewerker],
      );
      expect(
        await aantal(
          db,
          "update public.beheerders set rol = 'medewerker' where user_id = $1",
          [wie],
        ),
      ).toBe(1);
    });
  });
});

describe("service_role (de server)", () => {
  it("voegt een aanvraag met bijlage toe en verwijdert die weer", async () => {
    await als(db, "service_role", undefined, async () => {
      await voegAanvraagToe(db, tweedeAanvraagId);
      await db.query(
        `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
         values ($1, 'plan.pdf', 'application/pdf', 10, $2)`,
        [tweedeAanvraagId, `${tweedeAanvraagId}/bijlage-1.pdf`],
      );
      expect(
        await aantal(db, "delete from public.aanvragen where id = $1", [
          tweedeAanvraagId,
        ]),
      ).toBe(1);
      // De bijlage gaat mee (on delete cascade).
      expect(
        await aantal(
          db,
          "select * from public.bijlagen where aanvraag_id = $1",
          [tweedeAanvraagId],
        ),
      ).toBe(0);
    });
  });

  it("vult het logboek aan, maar kan het niet wijzigen of leegmaken", async () => {
    await als(db, "service_role", undefined, async () => {
      expect(
        await aantal(
          db,
          "insert into public.logboek (actie, aanvraag_id) values ('aanvraag_ontvangen', $1)",
          [aanvraagId],
        ),
      ).toBe(1);
    });
    for (const sql of [
      "update public.logboek set actie = 'nep'",
      "delete from public.logboek",
      "truncate public.logboek",
    ]) {
      await als(db, "service_role", undefined, async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });
});

describe("het logboek blijft ook voor de eigenaar van de database staan", () => {
  it("weigert wijzigen, verwijderen en leegmaken via de triggers", async () => {
    await db.query("begin");
    try {
      await db.query(
        "insert into public.logboek (actie, aanvraag_id) values ('test', $1)",
        [aanvraagId],
      );
      await db.query("savepoint s");
      for (const sql of [
        "update public.logboek set actie = 'nep'",
        "delete from public.logboek",
        "truncate public.logboek",
      ]) {
        await expect(db.query(sql)).rejects.toThrow(/alleen worden aangevuld/);
        await db.query("rollback to savepoint s");
      }
    } finally {
      await db.query("rollback");
    }
  });
});
