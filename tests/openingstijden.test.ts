import { describe, expect, it } from "vitest";

import { openingstijdenRegels, vestiging } from "@/content/site";

describe("openingstijdenRegels", () => {
  it("toont werkdagen en de gesloten dagen leesbaar", () => {
    expect(openingstijdenRegels()).toEqual([
      "Maandag t/m vrijdag: 09:00–16:00",
      "Zaterdag en zondag: gesloten",
    ]);
  });
});

describe("vestiging", () => {
  it("ligt in Groningen", () => {
    const { breedte = 0, lengte = 0 } = vestiging?.coordinaten ?? {};
    expect(breedte).toBeGreaterThan(53.1);
    expect(breedte).toBeLessThan(53.3);
    expect(lengte).toBeGreaterThan(6.5);
    expect(lengte).toBeLessThan(6.7);
  });
});
