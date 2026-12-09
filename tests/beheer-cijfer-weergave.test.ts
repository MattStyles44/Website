/**
 * De weergave van cijfers (src/lib/beheer/cijfer-weergave.ts): één
 * Nederlandse notatie voor getallen, procenten en uren.
 */
import { describe, expect, it } from "vitest";

import {
  dienstNaam,
  duurTekst,
  getalTekst,
  procentTekst,
  urenTekst,
} from "@/lib/beheer/cijfer-weergave";

const uur = 60 * 60 * 1000;

describe("getallen in het Nederlands", () => {
  it("zet een punt bij duizendtallen en een komma bij decimalen", () => {
    expect(getalTekst(0)).toBe("0");
    expect(getalTekst(21)).toBe("21");
    expect(getalTekst(1234)).toBe("1.234");
    expect(getalTekst(3.5)).toBe("3,5");
    expect(getalTekst(3.46)).toBe("3,5");
  });

  it("toont procenten afgerond, zonder waarde een streepje", () => {
    expect(procentTekst(0.425)).toBe("43%");
    expect(procentTekst(1)).toBe("100%");
    expect(procentTekst(0)).toBe("0%");
    expect(procentTekst(null)).toBe("–");
  });

  it("toont een duur in uren en minuten", () => {
    expect(duurTekst(null)).toBe("–");
    expect(duurTekst(45 * 60_000)).toBe("45 min");
    expect(duurTekst(30 * uur)).toBe("30 uur");
    expect(duurTekst(3 * uur + 25 * 60_000)).toBe("3 uur 25 min");
    expect(duurTekst(1500 * uur)).toBe("1.500 uur");
  });

  it("rondt werkuren voor de CSV af op hele uren, zonder punt", () => {
    expect(urenTekst(0)).toBe("0");
    expect(urenTekst(3.4 * uur)).toBe("3");
    expect(urenTekst(3.5 * uur)).toBe("4");
    expect(urenTekst(25 * uur)).toBe("25");
    expect(urenTekst(1234 * uur)).toBe("1234");
  });

  it("noemt diensten bij naam, een onbekende slug blijft zichtbaar", () => {
    expect(dienstNaam("gevelreclame", null)).toBe(
      "Gevelreclame & lichtreclame",
    );
    expect(dienstNaam("gevelreclame", "lichtbakken")).toBe(
      "Lichtbakken & uitsteekbakken",
    );
    expect(dienstNaam("weg", "ook-weg")).toBe("ook-weg");
  });
});
