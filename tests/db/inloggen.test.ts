/**
 * De migratie van fase 3 (inloggen): sessieduur in is_beheerder() en
 * is_eigenaar(), de teller van mislukte codes en zoek_account(). Draait met
 * `npm run test:db`, in een transactie die wordt teruggedraaid.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { maximaleSessieDuurSeconden } from "@/lib/beheer/toegang";

import {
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

async function aantalAanvragen(): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "select count(*)::int as n from public.aanvragen",
  );
  return rows[0]?.n ?? -1;
}

async function functie<T>(sql: string, ...waarden: unknown[]): Promise<T> {
  const { rows } = await db.query<{ w: T }>(`select ${sql} as w`, waarden);
  return rows[0]?.w as T;
}

describe("sessieduur in de database", () => {
  it("is dezelfde 12 uur als in de site", async () => {
    await terug(db, async () => {
      expect(
        Number(
          await functie<string>(
            "extract(epoch from public.sessie_maximale_duur())",
          ),
        ),
      ).toBe(maximaleSessieDuurSeconden);
    });
  });

  it("geeft een beheerder met een verse sessie toegang", async () => {
    await als(db, "authenticated", gebruikers.eigenaar, async () => {
      expect(await functie<boolean>("public.is_beheerder()")).toBe(true);
      expect(await functie<boolean>("public.is_eigenaar()")).toBe(true);
      expect(await aantalAanvragen()).toBeGreaterThan(0);
    });
  });

  it("geeft een sessie van meer dan 12 uur oud niets, ook met aal2", async () => {
    await als(
      db,
      "authenticated",
      gebruikers.eigenaar,
      async () => {
        expect(await functie<boolean>("public.is_beheerder()")).toBe(false);
        expect(await functie<boolean>("public.is_eigenaar()")).toBe(false);
        expect(await aantalAanvragen()).toBe(0);
        const { rows } = await db.query("select * from public.beheerders");
        expect(rows).toEqual([]);
      },
      { ingelogdSecondenGeleden: maximaleSessieDuurSeconden + 60 },
    );
  });

  it("geeft een JWT zonder bruikbare amr niets", async () => {
    for (const amr of [undefined, [], "otp", [{ method: "otp" }]]) {
      await terug(db, async () => {
        await db.query("set local role authenticated");
        await db.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({
            sub: gebruikers.eigenaar,
            role: "authenticated",
            aal: "aal2",
            ...(amr === undefined ? {} : { amr }),
          }),
        ]);
        expect(await functie<boolean>("public.is_beheerder()")).toBe(false);
        expect(await aantalAanvragen()).toBe(0);
      });
    }
  });
});

describe("mislukte codes", () => {
  it("telt per gebruiker, ook met alleen een wachtwoord (aal1)", async () => {
    await terug(db, async () => {
      await als(
        db,
        "authenticated",
        gebruikers.medewerker,
        async () => {
          expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(
            0,
          );
          expect(
            await functie<number>("public.registreer_mislukte_code()"),
          ).toBe(1);
          expect(
            await functie<number>("public.registreer_mislukte_code()"),
          ).toBe(2);
          expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(
            2,
          );
        },
        { aal: "aal1" },
      );
      await als(
        db,
        "authenticated",
        gebruikers.eigenaar,
        async () => {
          expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(
            0,
          );
        },
        { aal: "aal1" },
      );
    });
  });

  it("laat de teller alleen met aal2 leegmaken", async () => {
    await terug(db, async () => {
      await db.query(
        "insert into public.mislukte_codes (user_id) values ($1), ($1)",
        [gebruikers.medewerker],
      );
      await als(
        db,
        "authenticated",
        gebruikers.medewerker,
        async () => {
          await expect(
            db.query("select public.wis_mislukte_codes()"),
          ).rejects.toMatchObject({ code: "42501" });
        },
        { aal: "aal1" },
      );
      await als(db, "authenticated", gebruikers.medewerker, async () => {
        await db.query("select public.wis_mislukte_codes()");
        expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(0);
      });
    });
  });

  it("voegt boven het plafond van 50 in het uur niets meer toe", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into public.mislukte_codes (user_id)
         select $1 from generate_series(1, 50)`,
        [gebruikers.medewerker],
      );
      await als(
        db,
        "authenticated",
        gebruikers.medewerker,
        async () => {
          expect(
            await functie<number>("public.registreer_mislukte_code()"),
          ).toBe(50);
          expect(
            await functie<number>("public.registreer_mislukte_code()"),
          ).toBe(50);
          expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(
            50,
          );
        },
        { aal: "aal1" },
      );
    });
  });

  it("telt alleen het laatste uur", async () => {
    await terug(db, async () => {
      await db.query(
        `insert into public.mislukte_codes (user_id, tijd)
         values ($1, now() - interval '2 hours'), ($1, now() - interval '10 minutes')`,
        [gebruikers.medewerker],
      );
      await als(db, "authenticated", gebruikers.medewerker, async () => {
        expect(await functie<number>("public.aantal_mislukte_codes()")).toBe(1);
      });
    });
  });

  it("is niet rechtstreeks te lezen of te wijzigen, en niet voor anon", async () => {
    for (const rol of ["anon", "authenticated", "service_role"] as const) {
      for (const sql of [
        "select * from public.mislukte_codes",
        "delete from public.mislukte_codes",
        "insert into public.mislukte_codes (user_id) values (gen_random_uuid())",
      ]) {
        await als(
          db,
          rol,
          rol === "anon" ? undefined : gebruikers.eigenaar,
          async () => {
            await expect(db.query(sql)).rejects.toMatchObject({
              code: "42501",
            });
          },
        );
      }
    }
    await als(db, "anon", undefined, async () => {
      await expect(
        db.query("select public.registreer_mislukte_code()"),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });
});

describe("zoek_account", () => {
  it("vindt een account op e-mailadres, alleen voor de server", async () => {
    await terug(db, async () => {
      await db.query(
        "update auth.users set email_confirmed_at = now() where id = $1",
        [gebruikers.eigenaar],
      );
      await als(db, "service_role", undefined, async () => {
        const { rows } = await db.query(
          "select * from public.zoek_account($1)",
          [" EIGENAAR@example.com "],
        );
        expect(rows).toEqual([{ id: gebruikers.eigenaar, bevestigd: true }]);
        const { rows: medewerker } = await db.query(
          "select * from public.zoek_account($1)",
          ["medewerker@example.com"],
        );
        expect(medewerker).toEqual([
          { id: gebruikers.medewerker, bevestigd: false },
        ]);
        const { rows: geen } = await db.query(
          "select * from public.zoek_account($1)",
          ["onbekend@example.com"],
        );
        expect(geen).toEqual([]);
      });
      for (const rol of ["anon", "authenticated"] as const) {
        await als(
          db,
          rol,
          rol === "anon" ? undefined : gebruikers.eigenaar,
          async () => {
            await expect(
              db.query(
                "select * from public.zoek_account('eigenaar@example.com')",
              ),
            ).rejects.toMatchObject({ code: "42501" });
          },
        );
      }
    });
  });
});
