import { describe, expect, it } from "vitest";

import { openingstijden } from "@/content/site";
import {
  bereikbaarheid,
  bereikbaarheidTekst,
  type Openingsblok,
} from "@/lib/bereikbaarheid";

/** Tijden in UTC; december is wintertijd (Amsterdam = UTC+1). */
const op = (iso: string) => bereikbaarheid(new Date(iso), openingstijden);

describe("bereikbaarheid (ma t/m vr 09:00–16:00, Europe/Amsterdam)", () => {
  it("is net voor openen nog dicht, en weer bereikbaar vandaag", () => {
    // maandag 21 december 2026, 08:59 in Amsterdam
    expect(op("2026-12-21T07:59:00Z")).toEqual({
      open: false,
      wanneer: "vandaag",
      om: "09:00",
    });
  });

  it("is precies om 09:00 bereikbaar", () => {
    expect(op("2026-12-21T08:00:00Z")).toEqual({ open: true, tot: "16:00" });
  });

  it("is om 15:59 nog bereikbaar en om 16:00 dicht tot morgen", () => {
    expect(op("2026-12-21T14:59:00Z")).toEqual({ open: true, tot: "16:00" });
    expect(op("2026-12-21T15:00:00Z")).toEqual({
      open: false,
      wanneer: "morgen",
      om: "09:00",
    });
  });

  it("is 's nachts dicht en weer bereikbaar diezelfde ochtend", () => {
    // dinsdag 22 december, 03:00 in Amsterdam
    expect(op("2026-12-22T02:00:00Z")).toEqual({
      open: false,
      wanneer: "vandaag",
      om: "09:00",
    });
  });

  it("noemt de dag na vrijdagmiddag en in het weekend", () => {
    const maandag = { open: false, wanneer: "maandag", om: "09:00" };
    // vrijdag 25 december, 17:00
    expect(op("2026-12-25T16:00:00Z")).toEqual(maandag);
    // zaterdag 26 december, 12:00
    expect(op("2026-12-26T11:00:00Z")).toEqual(maandag);
  });

  it("zegt op zondag 'morgen' voor maandag", () => {
    // zondag 27 december, 23:30
    expect(op("2026-12-27T22:30:00Z")).toEqual({
      open: false,
      wanneer: "morgen",
      om: "09:00",
    });
  });

  it("rekent in Amsterdamse tijd, ook bij een bezoeker elders en in de zomertijd", () => {
    // maandag 6 juli 2026: zomertijd, 09:00 in Amsterdam = 07:00 UTC
    expect(op("2026-07-06T06:59:00Z")).toMatchObject({ open: false });
    expect(op("2026-07-06T07:00:00Z")).toEqual({ open: true, tot: "16:00" });
    // maandag 30 maart 2026, de eerste werkdag na de overgang naar zomertijd
    expect(op("2026-03-30T07:00:00Z")).toEqual({ open: true, tot: "16:00" });
  });

  it("vindt het eerstvolgende blok als er meer blokken op een dag zijn", () => {
    const blokken: Openingsblok[] = [
      { dagen: ["maandag"], open: "13:00", dicht: "17:00" },
      { dagen: ["maandag"], open: "08:00", dicht: "12:00" },
    ];
    // maandag 21 december, 12:30
    expect(bereikbaarheid(new Date("2026-12-21T11:30:00Z"), blokken)).toEqual({
      open: false,
      wanneer: "vandaag",
      om: "13:00",
    });
    // maandag 21 december, 18:00: pas volgende week maandag weer
    expect(bereikbaarheid(new Date("2026-12-21T17:00:00Z"), blokken)).toEqual({
      open: false,
      wanneer: "maandag",
      om: "08:00",
    });
  });

  it("geeft niets als er geen openingstijden zijn", () => {
    expect(
      bereikbaarheid(new Date("2026-12-21T10:00:00Z"), []),
    ).toBeUndefined();
  });
});

describe("bereikbaarheidTekst", () => {
  it("schrijft de status uit voor in de kop", () => {
    expect(bereikbaarheidTekst({ open: true, tot: "16:00" })).toBe(
      "Nu bereikbaar, tot 16:00",
    );
    expect(
      bereikbaarheidTekst({ open: false, wanneer: "maandag", om: "09:00" }),
    ).toBe("Weer bereikbaar maandag om 09:00");
    expect(
      bereikbaarheidTekst({ open: false, wanneer: "morgen", om: "09:00" }),
    ).toBe("Weer bereikbaar morgen om 09:00");
  });
});
