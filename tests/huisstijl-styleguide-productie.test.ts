import { describe, expect, it, vi } from "vitest";

// De omgeving van de productiesite: dan bestaat de stijlgids niet.
vi.mock("@/env", async (origineel) => {
  const echt = await origineel<typeof import("@/env")>();
  return {
    ...echt,
    env: echt.parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://www.sign-up.nl",
    }),
  };
});

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
vi.mock("next/navigation", () => ({ notFound }));

import Styleguide from "@/app/(site)/styleguide/page";

describe("stijlgids op de productiesite", () => {
  it("geeft een 404", () => {
    expect(() => Styleguide()).toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });
});
