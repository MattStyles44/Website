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
  bestaat,
  gebruikers,
  openTestbestand,
  sluitTestbestand,
  terug,
  tweedeAanvraagId,
  voegAanvraagToe,
} from "./hulp";

let db: Client;
/**
 * De eerste logregel van dit testbestand (die uit de vaste testgegevens).
 * Andere testbestanden kunnen regels hebben vastgelegd; die tellen niet mee.
 */
let logboekVanaf = 0;

beforeAll(async () => {
  db = await openTestbestand();
  const { rows } = await db.query<{ id: string }>(
    "select min(id) as id from public.logboek where actie = 'test_regel'",
  );
  logboekVanaf = Number(rows[0]?.id);
});

afterAll(async () => {
  await sluitTestbestand(db);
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
const bijlagePad = `${aanvraagId}/bijlage-1.jpg`;

/** Logregels van één soort voor de testaanvraag (gezien als de testverbinding). */
async function logregels(actie: string) {
  const { rows } = await db.query<{
    wie: string | null;
    details: Record<string, unknown>;
  }>(
    `select wie, details from public.logboek
     where actie = $1 and id >= $3
       and (aanvraag_id = $2 or aanvraag_id is null)
     order by id`,
    [actie, aanvraagId, logboekVanaf],
  );
  return rows;
}

describe("vaste testgegevens", () => {
  it("staan klaar, zodat 'ziet niets' ook echt iets bewijst", async () => {
    for (const tabel of tabellen) {
      expect(await aantal(db, `select * from public.${tabel}`)).toBeGreaterThan(
        0,
      );
    }
    expect(await aantal(db, "select * from storage.objects")).toBeGreaterThan(
      1,
    );
  });
});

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
           values ($1, $2, 'interieur', 'x', 'x', 'x', 'x', $3)`,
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

  it("mag de functies niet aanroepen", async () => {
    for (const sql of [
      "select public.is_beheerder()",
      "select public.markeer_mail_afgehandeld('x')",
      "select public.ruim_logboek_op()",
    ]) {
      await als(db, "anon", undefined, async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });
});

describe.each([
  ["ingelogd zonder beheerder te zijn", gebruikers.buitenstaander, "aal2"],
  ["inactieve beheerder", gebruikers.inactief, "aal2"],
  ["inactieve eigenaar", gebruikers.inactieveEigenaar, "aal2"],
  ["actieve beheerder zonder MFA (aal1)", gebruikers.medewerker, "aal1"],
  ["actieve eigenaar zonder MFA (aal1)", gebruikers.eigenaar, "aal1"],
] as const)("%s", (_, wie, aal) => {
  const alsDeze = <T>(werk: () => Promise<T>) =>
    als(db, "authenticated", wie, werk, { aal });

  it.each(tabellen)("ziet niets in %s", async (tabel) => {
    await alsDeze(async () => {
      expect(await aantal(db, `select * from public.${tabel}`)).toBe(0);
    });
  });

  it("ziet geen bestanden in de opslag en is geen beheerder", async () => {
    await alsDeze(async () => {
      expect(await aantal(db, "select * from storage.objects")).toBe(0);
      const { rows } = await db.query<{ ok: boolean }>(
        "select public.is_beheerder() as ok, public.is_eigenaar() as eigenaar",
      );
      expect(rows[0]).toEqual({ ok: false, eigenaar: false });
    });
  });

  it("kan status en verdacht niet wijzigen", async () => {
    await alsDeze(async () => {
      expect(
        await aantal(
          db,
          "update public.aanvragen set status = 'gewonnen', verdacht = true where id = $1",
          [aanvraagId],
        ),
      ).toBe(0);
    });
  });

  it("kan geen notitie toevoegen", async () => {
    await alsDeze(async () => {
      await expect(
        db.query(
          "insert into public.notities (aanvraag_id, tekst) values ($1, 'hallo')",
          [aanvraagId],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
  });

  it("kan een mislukte mail niet afhandelen", async () => {
    await alsDeze(async () => {
      await expect(
        db.query("select public.markeer_mail_afgehandeld($1)", [aanvraagId]),
      ).rejects.toThrow(/Alleen voor beheerders/);
    });
  });

  it("kan geen beheerders toevoegen, wijzigen of verwijderen (ook niet zichzelf heractiveren)", async () => {
    await alsDeze(async () => {
      await expect(
        db.query(
          "insert into public.beheerders (user_id, naam) values ($1, 'Nieuw')",
          [gebruikers.buitenstaander],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
    await alsDeze(async () => {
      expect(
        await aantal(
          db,
          "update public.beheerders set actief = true, rol = 'eigenaar' where user_id = $1",
          [wie],
        ),
      ).toBe(0);
      expect(
        await aantal(db, "delete from public.beheerders where user_id = $1", [
          gebruikers.medewerker,
        ]),
      ).toBe(0);
    });
  });
});

describe("actieve beheerder (medewerker, met MFA)", () => {
  const wie = gebruikers.medewerker;
  const alsMedewerker = <T>(werk: () => Promise<T>) =>
    als(db, "authenticated", wie, werk);

  it.each(tabellen)("leest %s", async (tabel) => {
    await alsMedewerker(async () => {
      expect(await aantal(db, `select * from public.${tabel}`)).toBeGreaterThan(
        0,
      );
    });
  });

  it("wijzigt de status: bijgewerkt en het logboek volgen vanzelf", async () => {
    await alsMedewerker(async () => {
      // Zet bijgewerkt eerst (als eigenaar van de tabel) op een oude datum.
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
      const { rows } = await db.query<{ status: string; bijgewerkt: Date }>(
        "select status, bijgewerkt from public.aanvragen where id = $1",
        [aanvraagId],
      );
      expect(rows[0]?.status).toBe("in_behandeling");
      expect(rows[0]?.bijgewerkt.getUTCFullYear()).not.toBe(2000);
      expect(await logregels("status_gewijzigd")).toEqual([
        { wie, details: { van: "nieuw", naar: "in_behandeling" } },
      ]);
    });
  });

  it("schrijft geen logregel als de status gelijk blijft", async () => {
    await alsMedewerker(async () => {
      await db.query(
        "update public.aanvragen set status = 'nieuw' where id = $1",
        [aanvraagId],
      );
      expect(await logregels("status_gewijzigd")).toEqual([]);
    });
  });

  it("markeert een aanvraag als verdacht en terug, met logregels", async () => {
    await alsMedewerker(async () => {
      await db.query(
        "update public.aanvragen set verdacht = true where id = $1",
        [aanvraagId],
      );
      await db.query(
        "update public.aanvragen set verdacht = false where id = $1",
        [aanvraagId],
      );
      expect(await logregels("verdacht_gewijzigd")).toEqual([
        { wie, details: { van: false, naar: true } },
        { wie, details: { van: true, naar: false } },
      ]);
    });
  });

  it.each([
    "naam",
    "email",
    "grote_klus",
    "mail_mislukt",
    "record",
    "bijgewerkt",
  ])("kan kolom %s niet wijzigen", async (kolom) => {
    await alsMedewerker(async () => {
      await expect(
        db.query(
          `update public.aanvragen set ${kolom} = ${kolom} where id = $1`,
          [aanvraagId],
        ),
      ).rejects.toThrow(geweigerd);
    });
  });

  it("handelt een mislukte mail af (alleen opheffen), met logregels", async () => {
    await terug(db, async () => {
      // De server markeert de mail als mislukt.
      await db.query("set local role service_role");
      await db.query(
        "update public.aanvragen set mail_mislukt = true where id = $1",
        [aanvraagId],
      );
      await db.query("reset role");
      await alsMedewerker(async () => {
        const eerste = await db.query<{ gewijzigd: boolean }>(
          "select public.markeer_mail_afgehandeld($1) as gewijzigd",
          [aanvraagId],
        );
        expect(eerste.rows[0]?.gewijzigd).toBe(true);
        const tweede = await db.query<{ gewijzigd: boolean }>(
          "select public.markeer_mail_afgehandeld($1) as gewijzigd",
          [aanvraagId],
        );
        expect(tweede.rows[0]?.gewijzigd).toBe(false);
        const { rows } = await db.query<{ mail_mislukt: boolean }>(
          "select mail_mislukt from public.aanvragen where id = $1",
          [aanvraagId],
        );
        expect(rows[0]?.mail_mislukt).toBe(false);
        expect(await logregels("mail_mislukt")).toEqual([
          { wie: null, details: {} },
        ]);
        expect(await logregels("mail_afgehandeld")).toEqual([
          { wie, details: {} },
        ]);
      });
    });
  });

  it("kan geen aanvraag invoegen of verwijderen", async () => {
    const rij = aanvraagRij("nieuwe-aanvraag-01");
    await alsMedewerker(async () => {
      await expect(
        db.query(
          `insert into public.aanvragen
             (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
           values ($1, $2, 'interieur', 'x', 'x', 'x', 'x', $3)`,
          [rij.id, rij.ontvangen, rij.record],
        ),
      ).rejects.toThrow(geweigerd);
    });
    await alsMedewerker(async () => {
      await expect(
        db.query("delete from public.aanvragen where id = $1", [aanvraagId]),
      ).rejects.toThrow(geweigerd);
    });
  });

  it("kan geen bijlagen invoegen, wijzigen of verwijderen", async () => {
    for (const sql of [
      `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
       values ('${aanvraagId}', 'x.pdf', 'application/pdf', 1, '${aanvraagId}/x.pdf')`,
      "update public.bijlagen set naam = 'y'",
      "delete from public.bijlagen",
    ]) {
      await alsMedewerker(async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });

  it("voegt een notitie toe met zichzelf als auteur, met logregel", async () => {
    await alsMedewerker(async () => {
      const { rows } = await db.query<{ id: string; auteur: string }>(
        `insert into public.notities (aanvraag_id, tekst)
         values ($1, 'Klant teruggebeld') returning id, auteur`,
        [aanvraagId],
      );
      expect(rows[0]?.auteur).toBe(wie);
      // De notitie uit de vaste testgegevens staat er al (zonder wie).
      const eigen = (await logregels("notitie_toegevoegd")).filter(
        (regel) => regel.wie === wie,
      );
      expect(eigen).toEqual([{ wie, details: { notitie: rows[0]?.id } }]);
    });
  });

  it("kan geen notitie toevoegen namens een ander", async () => {
    await alsMedewerker(async () => {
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
    await alsMedewerker(async () => {
      await expect(
        db.query(
          "insert into public.notities (aanvraag_id, tekst) values ($1, '   ')",
          [aanvraagId],
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  it("kan notities niet wijzigen of verwijderen", async () => {
    for (const sql of [
      "update public.notities set tekst = 'anders'",
      "delete from public.notities",
    ]) {
      await alsMedewerker(async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });

  it("kan het logboek niet aanvullen, wijzigen, verwijderen of opruimen", async () => {
    for (const sql of [
      "insert into public.logboek (actie) values ('nep')",
      "update public.logboek set actie = 'nep'",
      "delete from public.logboek",
      "truncate public.logboek",
      "select public.ruim_logboek_op()",
    ]) {
      await alsMedewerker(async () => {
        await expect(db.query(sql)).rejects.toThrow(geweigerd);
      });
    }
  });

  it("leest alleen bijlagen uit de bucket bijlagen", async () => {
    await alsMedewerker(async () => {
      const { rows } = await db.query<{ bucket_id: string; name: string }>(
        "select bucket_id, name from storage.objects",
      );
      expect(rows).toEqual([{ bucket_id: "bijlagen", name: bijlagePad }]);
    });
  });

  it("kan geen bestanden in de opslag zetten, wijzigen of verwijderen", async () => {
    await alsMedewerker(async () => {
      await expect(
        db.query(
          "insert into storage.objects (bucket_id, name) values ('bijlagen', $1)",
          [`${aanvraagId}/nieuw.pdf`],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
    // Supabase kan direct wijzigen in storage-tabellen ook zelf weigeren
    // (met een fout); hier telt alleen dat het bestand blijft staan.
    for (const sql of [
      "update storage.objects set name = 'weg.jpg'",
      "delete from storage.objects",
    ]) {
      await alsMedewerker(async () => {
        await db.query("savepoint poging");
        try {
          await db.query(sql);
        } catch {
          // Geweigerd met een fout: ook goed.
        }
        await db.query("rollback to savepoint poging");
      });
    }
    expect(
      await bestaat(db, "select 1 from storage.objects where name = $1", [
        bijlagePad,
      ]),
    ).toBe(true);
  });

  it("kan geen beheerders toevoegen, wijzigen of verwijderen", async () => {
    await alsMedewerker(async () => {
      await expect(
        db.query(
          "insert into public.beheerders (user_id, naam) values ($1, 'Nieuw')",
          [gebruikers.buitenstaander],
        ),
      ).rejects.toThrow(rlsGeweigerd);
    });
    await alsMedewerker(async () => {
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

describe("eigenaar (met MFA)", () => {
  const wie = gebruikers.eigenaar;
  const alsEigenaar = <T>(werk: () => Promise<T>) =>
    als(db, "authenticated", wie, werk);

  it("voegt een beheerder toe, wijzigt en verwijdert er een, met logregels", async () => {
    await alsEigenaar(async () => {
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
      // Alleen de naam wijzigen geeft geen logregel.
      await db.query(
        "update public.beheerders set naam = 'Andere naam' where user_id = $1",
        [gebruikers.eigenaar],
      );
      expect(
        await aantal(db, "delete from public.beheerders where user_id = $1", [
          gebruikers.inactief,
        ]),
      ).toBe(1);

      expect(await logregels("beheerder_toegevoegd")).toContainEqual({
        wie,
        details: {
          beheerder: gebruikers.buitenstaander,
          rol: "medewerker",
          actief: true,
        },
      });
      expect(await logregels("beheerder_gewijzigd")).toEqual([
        {
          wie,
          details: {
            beheerder: gebruikers.medewerker,
            van: { rol: "medewerker", actief: true },
            naar: { rol: "medewerker", actief: false },
          },
        },
      ]);
      expect(await logregels("beheerder_verwijderd")).toEqual([
        {
          wie,
          details: {
            beheerder: gebruikers.inactief,
            rol: "medewerker",
            actief: false,
          },
        },
      ]);
    });
  });

  it("heractiveert een inactieve eigenaar", async () => {
    await alsEigenaar(async () => {
      expect(
        await aantal(
          db,
          "update public.beheerders set actief = true where user_id = $1",
          [gebruikers.inactieveEigenaar],
        ),
      ).toBe(1);
    });
  });

  it("kan user_id van een beheerder niet wijzigen", async () => {
    await alsEigenaar(async () => {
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
      await alsEigenaar(async () => {
        await expect(db.query(sql, [wie])).rejects.toThrow(
          /minstens één actieve eigenaar/,
        );
      });
    }
  });

  it("kan zichzelf degraderen als er een andere actieve eigenaar is", async () => {
    await alsEigenaar(async () => {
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
