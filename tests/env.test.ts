import { describe, expect, it } from "vitest";

import {
  controleerOpstart,
  env,
  isProductie,
  ontbrekendVoorProductie,
  parseEnv,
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
  });

  it("noemt de ontbrekende variabelen voor mail en opslag", () => {
    expect(ontbrekendVoorProductie(productie)).toEqual([
      "RESEND_API_KEY",
      "MAIL_FROM",
      "DATA_DIR",
    ]);
    expect(
      ontbrekendVoorProductie({
        ...productie,
        RESEND_API_KEY: "re_abc",
        MAIL_FROM: "offerte@sign-up.nl",
        DATA_DIR: "/var/lib/signup",
      }),
    ).toEqual([]);
  });
});

describe("controleerOpstart", () => {
  const productie = parseEnv({
    NODE_ENV: "production",
    APP_URL: "https://www.sign-up.nl",
  });

  it("stopt de productieserver als de mail niet is ingesteld", () => {
    expect(() =>
      controleerOpstart(productie, "phase-production-server"),
    ).toThrow(/RESEND_API_KEY, MAIL_FROM, DATA_DIR/);
  });

  it("laat de productieserver starten als alles is ingesteld", () => {
    expect(() =>
      controleerOpstart(
        {
          ...productie,
          RESEND_API_KEY: "re_abc",
          MAIL_FROM: "a@sign-up.nl",
          DATA_DIR: "/var/lib/signup",
        },
        "phase-production-server",
      ),
    ).not.toThrow();
  });

  it("controleert niets tijdens de build, op previews of in ontwikkeling", () => {
    expect(() =>
      controleerOpstart(productie, "phase-production-build"),
    ).not.toThrow();
    expect(() =>
      controleerOpstart(
        { ...productie, APP_URL: "https://signup-reclame.vercel.app" },
        "phase-production-server",
      ),
    ).not.toThrow();
    expect(() =>
      controleerOpstart(parseEnv({}), "phase-development-server"),
    ).not.toThrow();
  });
});
