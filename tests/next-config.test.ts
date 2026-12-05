import { describe, expect, it } from "vitest";

import config, { nextConfig } from "../next.config";

describe("next.config", () => {
  it("geeft in elke fase dezelfde config terug (test-omgeving is geen productie)", () => {
    expect(config("phase-production-build")).toBe(nextConfig);
    expect(config("phase-development-server")).toBe(nextConfig);
  });
});

describe("headers voor de beheeromgeving", () => {
  it("geeft /beheer en alles daaronder X-Robots-Tag: noindex", async () => {
    const regels = (await nextConfig.headers?.()) ?? [];
    const beheer = regels.find((regel) => regel.source === "/beheer/:path*");
    expect(beheer?.headers).toContainEqual({
      key: "X-Robots-Tag",
      value: "noindex, nofollow",
    });
  });
});
