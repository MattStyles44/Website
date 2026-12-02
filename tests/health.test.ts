import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET as aanvragen } from "@/app/api/health/aanvragen/route";
import { GET } from "@/app/api/health/route";
import { gezondheid } from "@/lib/gezondheid";

describe("GET /api/health", () => {
  it("geeft altijd 200 zolang de app draait", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ status: "ok" });
  });
});

describe("GET /api/health/aanvragen", () => {
  it("geeft 200 zonder cache als er niets aandacht vraagt", async () => {
    const response = await aanvragen();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });
});

describe("gezondheid", () => {
  it("vraagt aandacht (503) bij een mislukte mail, zonder aantallen te tonen", async () => {
    expect(await gezondheid({ telMailMislukt: async () => 2 })).toEqual({
      http: 503,
      body: { status: "aandacht" },
    });
    expect(await gezondheid({ telMailMislukt: async () => 0 })).toEqual({
      http: 200,
      body: { status: "ok" },
    });
  });

  it("vraagt ook aandacht als de opslag niet te lezen is", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await gezondheid({
        telMailMislukt: async () => {
          throw new Error("ENOTDIR");
        },
      }),
    ).toEqual({ http: 503, body: { status: "aandacht" } });
  });
});
