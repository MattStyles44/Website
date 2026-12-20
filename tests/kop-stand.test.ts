import { describe, expect, it } from "vitest";

import {
  beginStand,
  volgendeKopStand,
  type KopMeting,
  type KopStand,
} from "@/lib/kop-stand";

const mobiel: Omit<KopMeting, "y"> = {
  smal: true,
  menuOpen: false,
  focusInKop: false,
  kopHoogte: 68,
};

/** Scrolt in stappen langs de posities en geeft de laatste stand. */
function scroll(
  posities: number[],
  meting: Omit<KopMeting, "y"> = mobiel,
  start: KopStand = beginStand,
): KopStand {
  return posities.reduce(
    (stand, y) => volgendeKopStand(stand, { ...meting, y }),
    start,
  );
}

describe("volgendeKopStand", () => {
  it("wordt compact pas na 16px", () => {
    expect(scroll([16]).compact).toBe(false);
    expect(scroll([17]).compact).toBe(true);
    expect(scroll([17, 0]).compact).toBe(false);
  });

  it("verbergt de kop op mobiel bij omlaag scrollen, ook in kleine stapjes", () => {
    const stapjes = Array.from({ length: 100 }, (_, i) => 100 + i * 2);
    expect(scroll(stapjes).verborgen).toBe(true);
  });

  it("toont de kop weer bij omhoog scrollen", () => {
    expect(scroll([100, 400, 380]).verborgen).toBe(false);
  });

  it("negeert kleine schokjes onder de drempel", () => {
    expect(scroll([100, 400, 395]).verborgen).toBe(true);
    expect(scroll([100, 400, 380, 385]).verborgen).toBe(false);
  });

  it("verbergt nooit zolang de pagina bijna bovenaan staat", () => {
    expect(scroll([10, 40, 68]).verborgen).toBe(false);
  });

  it("verbergt nooit op brede schermen", () => {
    expect(scroll([100, 400, 900], { ...mobiel, smal: false })).toMatchObject({
      compact: true,
      verborgen: false,
    });
  });

  it("verbergt nooit als een menu open is of de focus in de kop staat", () => {
    expect(scroll([100, 900], { ...mobiel, menuOpen: true }).verborgen).toBe(
      false,
    );
    expect(scroll([100, 900], { ...mobiel, focusInKop: true }).verborgen).toBe(
      false,
    );
  });

  it("haalt een verborgen kop terug zodra de focus erin komt", () => {
    const verborgen = scroll([100, 900]);
    expect(verborgen.verborgen).toBe(true);
    expect(
      volgendeKopStand(verborgen, { ...mobiel, y: 900, focusInKop: true })
        .verborgen,
    ).toBe(false);
  });
});
