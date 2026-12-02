import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET } from "@/app/api/health/route";
import { gezondheid } from "@/lib/gezondheid";

describe("GET /api/health", () => {
  it("geeft 200 met status ok, zonder cache", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });
});

describe("gezondheid", () => {
  it("vraagt aandacht (503) als er een interne mail niet is verstuurd", async () => {
    expect(await gezondheid({ telMailMislukt: async () => 2 })).toEqual({
      http: 503,
      body: { status: "aandacht", mailNietVerstuurd: 2 },
    });
    expect(await gezondheid({ telMailMislukt: async () => 0 })).toEqual({
      http: 200,
      body: { status: "ok" },
    });
  });
});
