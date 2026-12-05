import { describe, expect, it } from "vitest";

import {
  hostVan,
  isGehosteSupabase,
  isLokaal,
  kiesLokaleSupabase,
  kiesModus,
  leesCliStatus,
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

describe("test:supabase gebruikt alleen de lokale stack van de CLI", () => {
  // Geen echte sleutels: alleen de vorm doet ertoe.
  const status = leesCliStatus(
    [
      'API_URL="http://127.0.0.1:54321"',
      'SECRET_KEY="lokale-sleutel-van-de-cli"',
      'DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"',
    ].join("\n"),
  );

  it("leest de uitvoer van supabase status", () => {
    expect(status.API_URL).toBe("http://127.0.0.1:54321");
    expect(status.SECRET_KEY).toBe("lokale-sleutel-van-de-cli");
  });

  it("neemt adres en sleutel van de CLI over", () => {
    expect(
      kiesLokaleSupabase({
        status,
        url: undefined,
        sleutel: undefined,
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({
      url: "http://127.0.0.1:54321",
      sleutel: "lokale-sleutel-van-de-cli",
    });
    expect(
      kiesLokaleSupabase({
        status,
        url: "http://127.0.0.1:54321/",
        sleutel: "lokale-sleutel-van-de-cli",
        lokaalSupabaseGekozen: true,
      }),
    ).not.toHaveProperty("reden");
  });

  it("weigert een andere sleutel (bijv. een port-forward naar een gehost project)", () => {
    expect(
      kiesLokaleSupabase({
        status,
        url: "http://127.0.0.1:54321",
        sleutel: "sleutel-van-een-ander-project",
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({ reden: expect.stringMatching(/niet de sleutel/) });
  });

  it("weigert een ander adres, zonder CLI-status, of zonder keuze", () => {
    expect(
      kiesLokaleSupabase({
        status,
        url: "http://127.0.0.1:9999",
        sleutel: undefined,
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({ reden: expect.stringMatching(/niet de lokale stack/) });
    expect(
      kiesLokaleSupabase({
        status: undefined,
        url: undefined,
        sleutel: undefined,
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({ reden: expect.stringMatching(/supabase status/) });
    expect(
      kiesLokaleSupabase({
        status,
        url: undefined,
        sleutel: undefined,
        lokaalSupabaseGekozen: false,
      }),
    ).toEqual({ reden: expect.stringMatching(/TEST_SUPABASE_LOKAAL=1/) });
    expect(
      kiesLokaleSupabase({
        status: { ...status, API_URL: "https://abcdefgh.supabase.co" },
        url: undefined,
        sleutel: undefined,
        lokaalSupabaseGekozen: true,
      }),
    ).toEqual({ reden: expect.stringMatching(/gehost Supabase/) });
  });
});
