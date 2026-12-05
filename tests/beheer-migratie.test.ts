import { describe, expect, it } from "vitest";

import { controleerBeheerMigratie } from "@/lib/beheer/migratie";

describe("controle op de migratie van het beheer", () => {
  it("is stil als zoek_account bestaat", async () => {
    const rpc = async (functie: string) => {
      expect(functie).toBe("zoek_account");
      return { data: [], error: null };
    };
    expect(await controleerBeheerMigratie({ rpc })).toBeUndefined();
  });

  it("meldt een ontbrekende migratie duidelijk", async () => {
    const rpc = async () => ({
      data: null,
      error: {
        message:
          "PGRST202: Could not find the function public.zoek_account(adres) in the schema cache",
      },
    });
    expect(await controleerBeheerMigratie({ rpc })).toContain(
      "mist de migratie 20261207090000_beheer_inloggen.sql",
    );
  });

  it("meldt andere fouten en onbereikbaarheid apart", async () => {
    expect(
      await controleerBeheerMigratie({
        rpc: async () => ({
          data: null,
          error: { message: "permission denied" },
        }),
      }),
    ).toContain("konden niet worden gecontroleerd");
    expect(
      await controleerBeheerMigratie({
        rpc: async () => {
          throw new Error("fetch failed");
        },
      }),
    ).toContain("niet bereikbaar");
  });
});
