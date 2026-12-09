/**
 * Contact met de klant vastleggen: markeer_klant_gecontacteerd()
 * (supabase/migrations/20261212090000_…). Alleen een actieve beheerder met
 * MFA en een verse sessie; één logregel met het kanaal, op naam van wie het
 * deed (de trigger zet wie), vaker mag; de aanvraag moet bestaan.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { maximaleSessieDuurSeconden } from "@/lib/beheer/toegang";

import {
  aanvraagId,
  als,
  gebruikers,
  openTestbestand,
  sluitTestbestand,
} from "./hulp";

let db: Client;

beforeAll(async () => {
  db = await openTestbestand();
});

afterAll(async () => {
  await sluitTestbestand(db);
});

const markeer = (aanvraag: string, kanaal: string | null) =>
  db.query<{ moment: Date }>(
    "select public.markeer_klant_gecontacteerd($1, $2) as moment",
    [aanvraag, kanaal],
  );

async function contactRegels() {
  const { rows } = await db.query<{
    wie: string | null;
    details: { kanaal?: string };
  }>(
    `select wie, details from public.logboek
     where aanvraag_id = $1 and actie = 'klant_gecontacteerd'
     order by id`,
    [aanvraagId],
  );
  return rows;
}

describe("markeer_klant_gecontacteerd", () => {
  it("schrijft een logregel met het kanaal, op naam van de beheerder; vaker mag", async () => {
    await als(db, "authenticated", gebruikers.medewerker, async () => {
      const eerste = await markeer(aanvraagId, "telefoon");
      expect(eerste.rows[0]?.moment).toBeInstanceOf(Date);
      await markeer(aanvraagId, "e-mail");
      expect(await contactRegels()).toEqual([
        { wie: gebruikers.medewerker, details: { kanaal: "telefoon" } },
        { wie: gebruikers.medewerker, details: { kanaal: "e-mail" } },
      ]);
    });
  });

  it.each(["telefoon", "e-mail", "whatsapp", "op-locatie"])(
    "kent het kanaal %s",
    async (kanaal) => {
      await als(db, "authenticated", gebruikers.eigenaar, async () => {
        await markeer(aanvraagId, kanaal);
      });
    },
  );

  it("weigert een onbekend kanaal en een onbekende aanvraag", async () => {
    for (const kanaal of ["fax", "", null, "Telefoon"]) {
      await als(db, "authenticated", gebruikers.eigenaar, async () => {
        await expect(markeer(aanvraagId, kanaal)).rejects.toMatchObject({
          code: "22023",
        });
      });
    }
    await als(db, "authenticated", gebruikers.eigenaar, async () => {
      await expect(
        markeer("bestaat-niet-0001", "telefoon"),
      ).rejects.toMatchObject({ code: "P0002" });
    });
  });

  it.each([
    ["zonder MFA (aal1)", gebruikers.medewerker, { aal: "aal1" as const }],
    ["inactieve beheerder", gebruikers.inactief, {}],
    ["geen beheerder", gebruikers.buitenstaander, {}],
    [
      "sessie ouder dan 12 uur",
      gebruikers.eigenaar,
      { ingelogdSecondenGeleden: maximaleSessieDuurSeconden + 60 },
    ],
  ])("weigert %s", async (_naam, wie, opties) => {
    await als(
      db,
      "authenticated",
      wie,
      async () => {
        await expect(markeer(aanvraagId, "telefoon")).rejects.toThrow(
          /Alleen voor beheerders/,
        );
      },
      opties,
    );
  });

  it("is niet aan te roepen door anon of de server", async () => {
    for (const rol of ["anon", "service_role"] as const) {
      await als(db, rol, undefined, async () => {
        await expect(markeer(aanvraagId, "telefoon")).rejects.toThrow(
          /permission denied/,
        );
      });
    }
  });
});
