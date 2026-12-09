import { describe, expect, it } from "vitest";

import {
  appUrlAfwijking,
  controleerBuild,
  env,
  isProductie,
  isSupabaseSleutel,
  ontbrekendVoorProductie,
  parseEnv,
  productieProbleem,
} from "@/env";

describe("parseEnv", () => {
  it("applies defaults when variables are missing", () => {
    expect(parseEnv({})).toEqual({
      NODE_ENV: "development",
      APP_NAME: "SignUp Reclame",
      APP_URL: "http://localhost:3000",
      SANITY_DATASET: "production",
    });
  });

  it("treats empty strings as missing", () => {
    expect(parseEnv({ APP_NAME: "  ", APP_URL: "" }).APP_NAME).toBe(
      "SignUp Reclame",
    );
  });

  it("accepts valid values", () => {
    expect(
      parseEnv({
        NODE_ENV: "production",
        APP_NAME: "My App",
        APP_URL: "https://example.com",
      }),
    ).toEqual({
      NODE_ENV: "production",
      APP_NAME: "My App",
      APP_URL: "https://example.com",
      SANITY_DATASET: "production",
    });
  });

  it("accepts the Sanity settings", () => {
    expect(
      parseEnv({
        SANITY_PROJECT_ID: "abc123",
        SANITY_DATASET: "staging",
        SANITY_WEBHOOK_SECRET: "een-lang-geheim-van-32-tekens!!",
      }),
    ).toMatchObject({
      SANITY_PROJECT_ID: "abc123",
      SANITY_DATASET: "staging",
      SANITY_WEBHOOK_SECRET: "een-lang-geheim-van-32-tekens!!",
    });
  });

  it("rejects an invalid Sanity project ID and a short webhook secret", () => {
    expect(() => parseEnv({ SANITY_PROJECT_ID: "ABC 123" })).toThrow(
      /SANITY_PROJECT_ID/,
    );
    expect(() => parseEnv({ SANITY_WEBHOOK_SECRET: "kort" })).toThrow(
      /SANITY_WEBHOOK_SECRET/,
    );
  });

  it("rejects an invalid NODE_ENV", () => {
    expect(() => parseEnv({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("accepts an absolute DATA_DIR and rejects a relative one", () => {
    expect(parseEnv({ DATA_DIR: " /var/lib/signup " }).DATA_DIR).toBe(
      "/var/lib/signup",
    );
    expect(() => parseEnv({ DATA_DIR: "data" })).toThrow(/DATA_DIR/);
  });

  it("accepts the name of an IP header, in lowercase", () => {
    expect(parseEnv({ IP_HEADER: " X-Real-IP " }).IP_HEADER).toBe("x-real-ip");
    expect(() => parseEnv({ IP_HEADER: "x real ip" })).toThrow(/IP_HEADER/);
  });

  it("rejects an invalid APP_URL", () => {
    expect(() => parseEnv({ APP_URL: "not a url" })).toThrow(/APP_URL/);
  });

  it("exports a validated env object", () => {
    expect(env.NODE_ENV).toBe("test");
    expect(typeof env.APP_NAME).toBe("string");
  });
});

describe("productie herkennen", () => {
  const productie = parseEnv({
    NODE_ENV: "production",
    APP_URL: "https://www.sign-up.nl",
  });

  it("alleen een productiebuild op het eigen domein is productie", () => {
    expect(isProductie(productie)).toBe(true);
    expect(
      isProductie({ ...productie, APP_URL: "https://www.sign-up.nl/" }),
    ).toBe(true);
    expect(
      isProductie({
        ...productie,
        APP_URL: "https://signup-reclame.vercel.app",
      }),
    ).toBe(false);
    expect(
      isProductie({ ...productie, APP_URL: "http://www.sign-up.nl" }),
    ).toBe(false);
    expect(isProductie({ ...productie, NODE_ENV: "development" })).toBe(false);
    // Vercel is alleen voor previews, ook met de productie-URL als APP_URL.
    expect(isProductie({ ...productie, VERCEL: "1" })).toBe(false);
  });

  it("noemt de ontbrekende variabelen voor mail, opslag en beheer", () => {
    expect(ontbrekendVoorProductie(productie)).toEqual([
      "RESEND_API_KEY",
      "MAIL_FROM",
      "DATA_DIR",
      "IP_HEADER",
      "SUPABASE_URL",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY",
    ]);
    expect(
      ontbrekendVoorProductie({
        ...productie,
        RESEND_API_KEY: "re_abc",
        MAIL_FROM: "offerte@sign-up.nl",
        DATA_DIR: "/var/lib/signup",
        IP_HEADER: "x-real-ip",
        SUPABASE_URL: "https://abcdefgh.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abcdefghijklmnop",
        SUPABASE_SECRET_KEY: "sb_secret_abcdefghijklmnopqrst",
      }),
    ).toEqual([]);
  });

  it("vraagt elke Supabase-variabele apart", () => {
    const zonderGeheim = ontbrekendVoorProductie({
      ...productie,
      SUPABASE_URL: "https://abcdefgh.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abcdefghijklmnop",
    });
    expect(zonderGeheim).toContain("SUPABASE_SECRET_KEY");
    expect(zonderGeheim).not.toContain("SUPABASE_URL");
    expect(zonderGeheim).not.toContain("SUPABASE_PUBLISHABLE_KEY");
  });

  it("Sanity is niet verplicht (vaste teksten als terugval)", () => {
    const namen = ontbrekendVoorProductie(productie);
    expect(namen.some((naam) => naam.startsWith("SANITY_"))).toBe(false);
  });
});

describe("controle op de productiesite", () => {
  const productie = parseEnv({
    NODE_ENV: "production",
    APP_URL: "https://www.sign-up.nl",
  });
  const compleet = {
    ...productie,
    RESEND_API_KEY: "re_abc",
    MAIL_FROM: "a@sign-up.nl",
    DATA_DIR: "/var/lib/signup",
    IP_HEADER: "x-real-ip",
    SUPABASE_URL: "https://abcdefgh.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abcdefghijklmnop",
    SUPABASE_SECRET_KEY: "sb_secret_abcdefghijklmnopqrst",
  };

  it("weigert een productiebuild zonder mailinstellingen", () => {
    expect(() => controleerBuild(productie, "phase-production-build")).toThrow(
      /Build geweigerd.*RESEND_API_KEY, MAIL_FROM, DATA_DIR, IP_HEADER, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY/,
    );
  });

  it("weigert een productiebuild zonder Supabase", () => {
    expect(() =>
      controleerBuild(
        {
          ...compleet,
          SUPABASE_URL: undefined,
          SUPABASE_PUBLISHABLE_KEY: undefined,
          SUPABASE_SECRET_KEY: undefined,
        },
        "phase-production-build",
      ),
    ).toThrow(/SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY/);
  });

  it("laat een complete productiebuild door", () => {
    expect(() =>
      controleerBuild(compleet, "phase-production-build"),
    ).not.toThrow();
  });

  it("weigert geen build op Vercel (previews), ook met de productie-URL", () => {
    expect(() =>
      controleerBuild({ ...productie, VERCEL: "1" }, "phase-production-build"),
    ).not.toThrow();
  });

  it("controleert niet bij starten of ontwikkelen, en niet voor previews", () => {
    expect(() =>
      controleerBuild(productie, "phase-production-server"),
    ).not.toThrow();
    expect(() =>
      controleerBuild(productie, "phase-development-server"),
    ).not.toThrow();
    expect(() =>
      controleerBuild(
        { ...productie, APP_URL: "https://signup-reclame.vercel.app" },
        "phase-production-build",
      ),
    ).not.toThrow();
  });

  it("noemt het probleem alleen voor de productiesite", () => {
    expect(productieProbleem(productie)).toMatch(/RESEND_API_KEY/);
    expect(productieProbleem(compleet)).toBeUndefined();
    expect(productieProbleem(parseEnv({}))).toBeUndefined();
  });
});

describe("appUrlAfwijking", () => {
  it("meldt niets als APP_URL bij het starten ontbreekt of gelijk is", () => {
    expect(
      appUrlAfwijking("https://www.sign-up.nl", undefined),
    ).toBeUndefined();
    expect(appUrlAfwijking("https://www.sign-up.nl", " ")).toBeUndefined();
    expect(
      appUrlAfwijking("https://www.sign-up.nl", "https://www.sign-up.nl/"),
    ).toBeUndefined();
  });

  it("meldt een andere of ongeldige APP_URL bij het starten", () => {
    expect(
      appUrlAfwijking("http://localhost:3000", "https://www.sign-up.nl"),
    ).toMatch(/wijkt af van de build \(http:\/\/localhost:3000\)/);
    expect(appUrlAfwijking("https://www.sign-up.nl", "geen url")).toMatch(
      /geen geldige URL/,
    );
  });
});

/** Een niet-ondertekende JWT met deze inhoud, zoals de oude Supabase-sleutels. */
function jwt(inhoud: Record<string, unknown>): string {
  const deel = (waarde: unknown) =>
    Buffer.from(JSON.stringify(waarde)).toString("base64url");
  return `${deel({ alg: "HS256", typ: "JWT" })}.${deel(inhoud)}.handtekening`;
}

describe("Supabase-instellingen", () => {
  const publishable = "sb_publishable_AbCdEf0123456789_xyz";
  const secret = "sb_secret_AbCdEf0123456789-xyz_q1";

  it("zijn optioneel en ontbreken standaard", () => {
    const leeg = parseEnv({
      SUPABASE_URL: "",
      SUPABASE_PUBLISHABLE_KEY: " ",
      SUPABASE_SECRET_KEY: "",
    });
    expect(leeg.SUPABASE_URL).toBeUndefined();
    expect(leeg.SUPABASE_PUBLISHABLE_KEY).toBeUndefined();
    expect(leeg.SUPABASE_SECRET_KEY).toBeUndefined();
  });

  it("accepteert een project-URL met de nieuwe sleutels", () => {
    expect(
      parseEnv({
        SUPABASE_URL: "https://abcdefgh.supabase.co/",
        SUPABASE_PUBLISHABLE_KEY: publishable,
        SUPABASE_SECRET_KEY: ` ${secret} `,
      }),
    ).toMatchObject({
      SUPABASE_URL: "https://abcdefgh.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: publishable,
      SUPABASE_SECRET_KEY: secret,
    });
  });

  it("weigert een URL zonder https, met pad of met inloggegevens", () => {
    for (const adres of [
      "http://abcdefgh.supabase.co",
      "https://abcdefgh.supabase.co/rest/v1",
      "https://abcdefgh.supabase.co?x=1",
      "https://gebruiker:wachtwoord@abcdefgh.supabase.co",
      "geen url",
    ]) {
      expect(() => parseEnv({ SUPABASE_URL: adres })).toThrow(/SUPABASE_URL/);
    }
  });

  it("staat http alleen toe voor een lokaal project", () => {
    expect(
      parseEnv({ SUPABASE_URL: "http://127.0.0.1:54321" }).SUPABASE_URL,
    ).toBe("http://127.0.0.1:54321");
    expect(
      parseEnv({ SUPABASE_URL: "http://localhost:54321" }).SUPABASE_URL,
    ).toBe("http://localhost:54321");
  });

  it("weigert een geheime sleutel als openbare sleutel, en andersom", () => {
    const url = { SUPABASE_URL: "https://abcdefgh.supabase.co" };
    expect(() =>
      parseEnv({ ...url, SUPABASE_PUBLISHABLE_KEY: secret }),
    ).toThrow(/SUPABASE_PUBLISHABLE_KEY/);
    expect(() =>
      parseEnv({ ...url, SUPABASE_SECRET_KEY: publishable }),
    ).toThrow(/SUPABASE_SECRET_KEY/);
    expect(() =>
      parseEnv({ ...url, SUPABASE_SECRET_KEY: "sb_secret_kort" }),
    ).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it("herkent de oude JWT-sleutels aan hun rol", () => {
    const anon = jwt({ iss: "supabase", role: "anon" });
    const service = jwt({ iss: "supabase", role: "service_role" });
    expect(isSupabaseSleutel(anon, "publishable")).toBe(true);
    expect(isSupabaseSleutel(service, "secret")).toBe(true);
    expect(isSupabaseSleutel(service, "publishable")).toBe(false);
    expect(isSupabaseSleutel(anon, "secret")).toBe(false);
    expect(isSupabaseSleutel(jwt({ iss: "supabase" }), "secret")).toBe(false);
    expect(isSupabaseSleutel("a.b.c", "secret")).toBe(false);
    expect(isSupabaseSleutel("willekeurige-tekst", "publishable")).toBe(false);
  });

  it("vraagt om SUPABASE_URL als er een sleutel is", () => {
    expect(() => parseEnv({ SUPABASE_PUBLISHABLE_KEY: publishable })).toThrow(
      /SUPABASE_URL/,
    );
  });

  it("zijn verplicht op de productiesite, niet daarbuiten", () => {
    const productie = parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://www.sign-up.nl",
    });
    expect(ontbrekendVoorProductie(productie)).toEqual(
      expect.arrayContaining([
        "SUPABASE_URL",
        "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY",
      ]),
    );
    const preview = parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://signup-reclame.vercel.app",
    });
    expect(productieProbleem(preview)).toBeUndefined();
  });
});
