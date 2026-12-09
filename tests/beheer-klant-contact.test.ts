/**
 * Contact met de klant vastleggen: de kanalen in de code en in de migratie
 * (markeer_klant_gecontacteerd) zijn gelijk, het eerste contact uit het
 * logboek en de tekst in de tijdlijn.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  contactKanaalNamen,
  contactKanalen,
  kanaalNaam,
} from "@/lib/beheer/contact";
import { klantContactSchema } from "@/lib/beheer/schemas";
import {
  eersteContact,
  logregelTekst,
  type Logregel,
} from "@/lib/beheer/weergave";

describe("kanalen", () => {
  it("zijn dezelfde als in de migratie", () => {
    const sql = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../supabase/migrations/20261212090000_klant_gecontacteerd.sql",
      ),
      "utf8",
    );
    const lijst = /kanaal not in \(([^)]*)\)/.exec(sql)?.[1] ?? "";
    expect([...lijst.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])).toEqual([
      ...contactKanalen,
    ]);
  });

  it("hebben een naam, en een onbekende waarde blijft zichtbaar", () => {
    expect(contactKanalen.map((kanaal) => contactKanaalNamen[kanaal])).toEqual([
      "Telefoon",
      "E-mail",
      "WhatsApp",
      "Op locatie of in de werkplaats",
    ]);
    expect(kanaalNaam("e-mail")).toBe("E-mail");
    expect(kanaalNaam("fax")).toBe("fax");
    expect(kanaalNaam(undefined)).toBe("onbekend kanaal");
  });

  it("worden met zod gecontroleerd", () => {
    const aanvraag = "7d1f0c3a-1111-4222-8333-444455556666";
    expect(
      klantContactSchema.safeParse({ aanvraag, kanaal: "op-locatie" }).success,
    ).toBe(true);
    for (const kanaal of ["", "fax", undefined, "WhatsApp"]) {
      expect(klantContactSchema.safeParse({ aanvraag, kanaal }).success).toBe(
        false,
      );
    }
  });
});

describe("eerste contact", () => {
  const regel = (
    id: number,
    actie: string,
    tijd: string,
    details: Record<string, unknown> = {},
  ): Logregel => ({ id, wie: "u1", actie, details, tijd });

  it("is de vroegste regel klant_gecontacteerd, geen notitie of status", () => {
    const logboek = [
      regel(1, "notitie_toegevoegd", "2026-12-08T09:00:00Z"),
      regel(2, "status_gewijzigd", "2026-12-08T09:30:00Z"),
      regel(4, "klant_gecontacteerd", "2026-12-09T09:00:00Z", {
        kanaal: "e-mail",
      }),
      regel(3, "klant_gecontacteerd", "2026-12-08T10:00:00Z", {
        kanaal: "telefoon",
      }),
    ];
    expect(eersteContact(logboek)?.id).toBe(3);
    expect(eersteContact(logboek.slice(0, 2))).toBeUndefined();
  });

  it("staat in de tijdlijn met het kanaal", () => {
    expect(
      logregelTekst(
        regel(1, "klant_gecontacteerd", "2026-12-08T10:00:00Z", {
          kanaal: "whatsapp",
        }),
      ),
    ).toBe("Klant gecontacteerd: WhatsApp");
  });
});
