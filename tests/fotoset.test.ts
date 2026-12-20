import { describe, expect, it } from "vitest";

import {
  kanBladeren,
  tellerTekst,
  veegDrempel,
  veegRichting,
  volgendeIndex,
} from "@/lib/fotoset";

describe("volgendeIndex", () => {
  it("bladert een stap vooruit en achteruit", () => {
    expect(volgendeIndex(1, "volgende", 4)).toBe(2);
    expect(volgendeIndex(1, "vorige", 4)).toBe(0);
  });

  it("stopt bij de eerste en de laatste foto", () => {
    expect(volgendeIndex(0, "vorige", 4)).toBe(0);
    expect(volgendeIndex(3, "volgende", 4)).toBe(3);
  });

  it("blijft staan bij één foto", () => {
    expect(volgendeIndex(0, "vorige", 1)).toBe(0);
    expect(volgendeIndex(0, "volgende", 1)).toBe(0);
  });
});

describe("kanBladeren", () => {
  it("zet de knoppen aan de rand uit", () => {
    expect(kanBladeren(0, "vorige", 3)).toBe(false);
    expect(kanBladeren(0, "volgende", 3)).toBe(true);
    expect(kanBladeren(2, "volgende", 3)).toBe(false);
    expect(kanBladeren(2, "vorige", 3)).toBe(true);
  });
});

describe("tellerTekst", () => {
  it("telt vanaf 1", () => {
    expect(tellerTekst(0, 5)).toBe("Foto 1 van 5");
    expect(tellerTekst(4, 5)).toBe("Foto 5 van 5");
  });
});

describe("veegRichting", () => {
  it("negeert een te korte veeg", () => {
    expect(veegRichting(veegDrempel - 1)).toBeUndefined();
    expect(veegRichting(-(veegDrempel - 1))).toBeUndefined();
  });

  it("naar links vegen geeft de volgende foto, naar rechts de vorige", () => {
    expect(veegRichting(-veegDrempel)).toBe("volgende");
    expect(veegRichting(veegDrempel)).toBe("vorige");
  });
});
