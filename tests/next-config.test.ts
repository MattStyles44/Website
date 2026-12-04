import { describe, expect, it } from "vitest";

import config, { nextConfig } from "../next.config";

describe("next.config", () => {
  it("geeft in elke fase dezelfde config terug (test-omgeving is geen productie)", () => {
    expect(config("phase-production-build")).toBe(nextConfig);
    expect(config("phase-development-server")).toBe(nextConfig);
  });
});
