import { describe, expect, it } from "vitest";

import {
  appUrlAfwijking,
  controleerBuild,
  env,
  isProductie,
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

  it("noemt de ontbrekende variabelen voor mail en opslag", () => {
    expect(ontbrekendVoorProductie(productie)).toEqual([
      "RESEND_API_KEY",
      "MAIL_FROM",
      "DATA_DIR",
      "IP_HEADER",
    ]);
    expect(
      ontbrekendVoorProductie({
        ...productie,
        RESEND_API_KEY: "re_abc",
        MAIL_FROM: "offerte@sign-up.nl",
        DATA_DIR: "/var/lib/signup",
        IP_HEADER: "x-real-ip",
      }),
    ).toEqual([]);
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
  };

  it("weigert een productiebuild zonder mailinstellingen", () => {
    expect(() => controleerBuild(productie, "phase-production-build")).toThrow(
      /Build geweigerd.*RESEND_API_KEY, MAIL_FROM, DATA_DIR, IP_HEADER/,
    );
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
