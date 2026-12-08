import { describe, expect, it } from "vitest";

import {
  beheerPaden,
  isBeheerPad,
  isOngeldigAanvraagPad,
  isOpenPad,
  metVolgende,
  normaliseerPad,
  veiligVolgende,
} from "@/lib/beheer/paden";

describe("veiligVolgende: geen open redirect", () => {
  it("laat paden binnen /beheer door", () => {
    expect(veiligVolgende("/beheer")).toBe("/beheer");
    expect(veiligVolgende("/beheer/beheerders")).toBe("/beheer/beheerders");
    expect(veiligVolgende("/beheer/wachtwoord")).toBe("/beheer/wachtwoord");
    expect(veiligVolgende("/beheer/aanvragen/abc-123")).toBe(
      "/beheer/aanvragen/abc-123",
    );
  });

  it.each([
    "//kwaadaardig.nl",
    "//kwaadaardig.nl/beheer",
    "https://kwaadaardig.nl/beheer",
    "/\\kwaadaardig.nl",
    "/beheer/../offerte",
    "/beheer//kwaadaardig.nl",
    "/beheer/%2F%2Fkwaadaardig.nl",
    "/beheer?x=1",
    "/beheer#x",
    "/beheerders",
    "/offerte",
    "/",
    "",
    "beheer",
    "/beheer/",
    "/BEHEER",
    " /beheer",
    `/beheer/${"a".repeat(300)}`,
  ])("weigert %j", (waarde) => {
    expect(veiligVolgende(waarde)).toBeUndefined();
  });

  it("weigert alles wat geen tekst is", () => {
    expect(veiligVolgende(undefined)).toBeUndefined();
    expect(veiligVolgende(null)).toBeUndefined();
    expect(veiligVolgende(["/beheer"])).toBeUndefined();
    expect(veiligVolgende(new File([], "x"))).toBeUndefined();
  });

  it("stuurt nooit terug naar een stap van het inloggen (geen kringetje)", () => {
    for (const pad of [
      beheerPaden.inloggen,
      beheerPaden.mfa,
      beheerPaden.wachtwoordVergeten,
      beheerPaden.bevestigen,
      beheerPaden.bevestigenControle,
    ]) {
      expect(veiligVolgende(pad), pad).toBeUndefined();
    }
  });
});

describe("metVolgende", () => {
  it("voegt een veilig doel toe als query", () => {
    expect(metVolgende(beheerPaden.inloggen, "/beheer/beheerders")).toBe(
      "/beheer/inloggen?volgende=%2Fbeheer%2Fbeheerders",
    );
  });

  it("laat de start en onveilige doelen weg", () => {
    expect(metVolgende(beheerPaden.mfa, "/beheer")).toBe("/beheer/mfa");
    expect(metVolgende(beheerPaden.mfa, "//kwaadaardig.nl")).toBe(
      "/beheer/mfa",
    );
    expect(metVolgende(beheerPaden.mfa, undefined)).toBe("/beheer/mfa");
  });
});

describe("paden", () => {
  it("haalt een slash aan het eind weg", () => {
    expect(normaliseerPad("/beheer/")).toBe("/beheer");
    expect(normaliseerPad("/beheer/mfa//")).toBe("/beheer/mfa");
    expect(normaliseerPad("/")).toBe("/");
  });

  it("weet wat onder /beheer valt", () => {
    expect(isBeheerPad("/beheer")).toBe(true);
    expect(isBeheerPad("/beheer/mfa")).toBe(true);
    expect(isBeheerPad("/beheerders")).toBe(false);
    expect(isBeheerPad("/offerte")).toBe(false);
  });

  it("houdt alleen inloggen, wachtwoord vergeten en de mail-links open", () => {
    expect(isOpenPad("/beheer/inloggen")).toBe(true);
    expect(isOpenPad("/beheer/inloggen/")).toBe(true);
    expect(isOpenPad("/beheer/wachtwoord-vergeten")).toBe(true);
    expect(isOpenPad("/beheer/bevestigen")).toBe(true);
    expect(isOpenPad("/beheer/bevestigen/controle")).toBe(true);
    expect(isOpenPad("/beheer")).toBe(false);
    expect(isOpenPad("/beheer/mfa")).toBe(false);
    expect(isOpenPad("/beheer/wachtwoord")).toBe(false);
    expect(isOpenPad("/beheer/beheerders")).toBe(false);
  });
});

describe("isOngeldigAanvraagPad", () => {
  it("herkent een aanvraagnummer dat niet kan bestaan", () => {
    for (const pad of [
      "/beheer/aanvragen/kort",
      "/beheer/aanvragen/bestaat_niet_123",
      "/beheer/aanvragen/%E2%80%AE12345678",
      "/beheer/aanvragen/%zz",
      `/beheer/aanvragen/${"a".repeat(65)}`,
      "/beheer/aanvragen/a.b.c.d.e.f/bijlagen/x",
    ]) {
      expect(isOngeldigAanvraagPad(pad), pad).toBe(true);
    }
  });

  it("laat geldige nummers en andere paden door", () => {
    for (const pad of [
      "/beheer/aanvragen",
      "/beheer/aanvragen/",
      "/beheer/aanvragen/7d1f0c3a-1111-4222-8333-444455556666",
      "/beheer/aanvragen/7d1f0c3a-1111-4222-8333-444455556666/",
      "/beheer/aanvragen/7d1f0c3a-1111-4222-8333-444455556666/bijlagen/x",
      "/beheer/beheerders",
      "/beheer",
    ]) {
      expect(isOngeldigAanvraagPad(pad), pad).toBe(false);
    }
  });
});
