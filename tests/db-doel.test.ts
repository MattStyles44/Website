import { describe, expect, it } from "vitest";

import {
  hostVan,
  isGehosteSupabase,
  isLokaal,
  kiesModus,
  weigerSupabaseApi,
  weigerVooraf,
} from "./db/doel";

const lokaal = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

describe("welke database test:db gebruikt", () => {
  it("leest de host, ook een socketmap", () => {
    expect(hostVan(lokaal)).toBe("127.0.0.1");
    expect(
      hostVan("postgresql://postgres@localhost/postgres?host=%2Ftmp%2Fx"),
    ).toBe("/tmp/x");
    expect(hostVan("geen url")).toBeUndefined();
  });

  it("herkent adressen op deze machine", () => {
    expect(isLokaal(lokaal)).toBe(true);
    expect(isLokaal("postgresql://postgres@localhost:5432/postgres")).toBe(
      true,
    );
    expect(isLokaal("postgresql://postgres@[::1]:5432/postgres")).toBe(true);
    expect(isLokaal("postgresql://postgres@x/postgres?host=/tmp/socket")).toBe(
      true,
    );
    expect(isLokaal("postgresql://postgres@db.example.com/postgres")).toBe(
      false,
    );
    expect(isLokaal("postgresql://postgres@10.0.0.5/postgres")).toBe(false);
  });

  it("herkent gehost Supabase, ook de pooler", () => {
    for (const host of [
      "db.abcdefgh.supabase.co",
      "aws-0-eu-central-1.pooler.supabase.com",
    ]) {
      const url = `postgresql://postgres:x@${host}:5432/postgres`;
      expect(isGehosteSupabase(url)).toBe(true);
      expect(weigerVooraf(url)).toMatch(/gehost Supabase/);
    }
    expect(isGehosteSupabase("postgresql://p@nietsupabase.co/postgres")).toBe(
      false,
    );
    expect(weigerVooraf(lokaal)).toBeUndefined();
  });

  it("weigert gehost Supabase altijd, ook met de keuze voor lokaal", () => {
    expect(
      kiesModus({
        url: "postgresql://postgres:x@db.abcdefgh.supabase.co:5432/postgres",
        heeftSupabaseSchemas: true,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatchObject({ modus: "geweigerd" });
  });

  it("gebruikt een lokale Supabase alleen met de expliciete keuze", () => {
    expect(
      kiesModus({
        url: lokaal,
        heeftSupabaseSchemas: true,
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({ modus: "supabase" });
    expect(
      kiesModus({
        url: lokaal,
        heeftSupabaseSchemas: true,
        lokaalSupabaseGekozen: false,
      }),
    ).toMatchObject({
      modus: "geweigerd",
      reden: expect.stringMatching(/TEST_SUPABASE_LOKAAL=1/),
    });
  });

  it("weigert een Supabase-database op een ander adres", () => {
    expect(
      kiesModus({
        url: "postgresql://postgres:x@db.intern.example:5432/postgres",
        heeftSupabaseSchemas: true,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatchObject({
      modus: "geweigerd",
      reden: expect.stringMatching(/alleen getest op deze machine/),
    });
  });

  it("geeft een kale Postgres een eigen database, en meldt een verkeerde keuze", () => {
    expect(
      kiesModus({
        url: "postgresql://postgres:x@db.intern.example:5432/postgres",
        heeftSupabaseSchemas: false,
        lokaalSupabaseGekozen: false,
      }),
    ).toEqual({ modus: "kaal" });
    expect(
      kiesModus({
        url: lokaal,
        heeftSupabaseSchemas: false,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatchObject({ modus: "geweigerd" });
  });
});

describe("welke Supabase test:supabase gebruikt", () => {
  const sleutel = "nep-geheime-sleutel";

  it("gebruikt alleen een lokale Supabase, met expliciete keuze", () => {
    for (const url of [
      "http://127.0.0.1:54321",
      "http://localhost:54321",
      "http://[::1]:54321",
    ]) {
      expect(
        weigerSupabaseApi({ url, sleutel, lokaalSupabaseGekozen: true }),
      ).toBeUndefined();
    }
  });

  it("weigert zonder keuze, zonder adres of sleutel, of op een ander adres", () => {
    expect(
      weigerSupabaseApi({
        url: "http://127.0.0.1:54321",
        sleutel,
        lokaalSupabaseGekozen: false,
      }),
    ).toMatch(/TEST_SUPABASE_LOKAAL=1/);
    expect(
      weigerSupabaseApi({
        url: undefined,
        sleutel,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatch(/TEST_SUPABASE_URL/);
    expect(
      weigerSupabaseApi({
        url: "http://127.0.0.1:54321",
        sleutel: undefined,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatch(/TEST_SUPABASE_SECRET_KEY/);
    expect(
      weigerSupabaseApi({
        url: "http://10.0.0.5:54321",
        sleutel,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatch(/deze machine/);
    expect(
      weigerSupabaseApi({
        url: "geen url",
        sleutel,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatch(/geen geldige URL/);
  });

  it("weigert gehost Supabase altijd, ook met de keuze", () => {
    expect(
      weigerSupabaseApi({
        url: "https://abcdefgh.supabase.co",
        sleutel,
        lokaalSupabaseGekozen: true,
      }),
    ).toMatch(/gehost Supabase/);
  });
});
