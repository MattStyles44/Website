import { describe, expect, it } from "vitest";

import { leesMelding, meldingen, metMelding } from "@/lib/beheer/meldingen";

describe("meldingen na een formulier", () => {
  it("toont alleen bekende codes", () => {
    expect(leesMelding("uitgelogd")).toEqual({
      soort: "gelukt",
      tekst: "Je bent uitgelogd.",
    });
    expect(leesMelding("onbekend")).toBeUndefined();
    expect(leesMelding("toString")).toBeUndefined();
    expect(leesMelding("__proto__")).toBeUndefined();
    expect(leesMelding(["uitgelogd"])).toBeUndefined();
    expect(leesMelding(undefined)).toBeUndefined();
  });

  it("zet de code (en een doel) in de URL, nooit ingevulde gegevens", () => {
    expect(metMelding("/beheer/inloggen", "te-vaak")).toBe(
      "/beheer/inloggen?melding=te-vaak",
    );
    expect(
      metMelding("/beheer/mfa", "code-onjuist", "/beheer/beheerders"),
    ).toBe("/beheer/mfa?melding=code-onjuist&volgende=%2Fbeheer%2Fbeheerders");
  });

  it("geeft dezelfde melding voor een onbekend adres en een fout wachtwoord", () => {
    // Er is maar één code voor een mislukte inlog; de actie kiest hem voor beide.
    const inlog = Object.keys(meldingen).filter((code) =>
      code.startsWith("inloggen"),
    );
    expect(inlog).toEqual(["inloggen-mislukt"]);
  });
});
