import { describe, expect, it } from "vitest";

import {
  isZelfdeHerkomst,
  sessieCookieOpties,
  sessieDuurSeconden,
  veiligeCookie,
} from "@/lib/beheer/beveiliging";
import { maakDubbeleLimiet } from "@/lib/beheer/limieten";

describe("cookies van de sessie", () => {
  it("zijn httpOnly, sameSite lax, alleen voor /beheer, en secure in productie", () => {
    expect(sessieCookieOpties(true)).toEqual({
      name: "beheer-sessie",
      path: "/beheer",
      sameSite: "lax",
      httpOnly: true,
      secure: true,
      maxAge: sessieDuurSeconden,
    });
    expect(sessieCookieOpties(false).secure).toBe(false);
  });

  it("overschrijven wat Supabase vraagt, behalve verwijderen", () => {
    expect(
      veiligeCookie(
        {
          path: "/",
          httpOnly: false,
          sameSite: "none" as const,
          maxAge: 34_560_000,
        },
        true,
      ),
    ).toEqual({
      path: "/beheer",
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      maxAge: sessieDuurSeconden,
    });
    expect(veiligeCookie({ maxAge: 0 }, true).maxAge).toBe(0);
    expect(veiligeCookie({}, false).maxAge).toBe(sessieDuurSeconden);
  });
});

describe("herkomst van een POST naar een route handler", () => {
  const koppen = (waarden: Record<string, string>) => new Headers(waarden);

  it("accepteert dezelfde host", () => {
    expect(
      isZelfdeHerkomst(
        koppen({ origin: "https://www.sign-up.nl", host: "www.sign-up.nl" }),
      ),
    ).toBe(true);
    expect(
      isZelfdeHerkomst(
        koppen({ origin: "http://localhost:3000", host: "localhost:3000" }),
      ),
    ).toBe(true);
  });

  it("volgt X-Forwarded-Host van de reverse proxy", () => {
    expect(
      isZelfdeHerkomst(
        koppen({
          origin: "https://www.sign-up.nl",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "www.sign-up.nl",
        }),
      ),
    ).toBe(true);
  });

  it("weigert een andere site, een ontbrekende of ongeldige Origin", () => {
    expect(
      isZelfdeHerkomst(
        koppen({ origin: "https://kwaadaardig.nl", host: "www.sign-up.nl" }),
      ),
    ).toBe(false);
    expect(
      isZelfdeHerkomst(
        koppen({
          origin: "https://www.sign-up.nl.kwaadaardig.nl",
          host: "www.sign-up.nl",
        }),
      ),
    ).toBe(false);
    expect(isZelfdeHerkomst(koppen({ host: "www.sign-up.nl" }))).toBe(false);
    expect(
      isZelfdeHerkomst(koppen({ origin: "null", host: "www.sign-up.nl" })),
    ).toBe(false);
    expect(
      isZelfdeHerkomst(koppen({ origin: "geen url", host: "www.sign-up.nl" })),
    ).toBe(false);
  });
});

describe("limiet per IP en per e-mailadres", () => {
  const limiet = () =>
    maakDubbeleLimiet({
      perIp: { max: 3, vensterMs: 1000 },
      perSleutel: { max: 2, vensterMs: 1000 },
    });

  it("begrenst per e-mailadres, ongeacht hoofdletters", () => {
    const l = limiet();
    expect(l.magDoor({ ip: "192.0.2.1", sleutel: "a@x.nl" }, 0)).toBe(true);
    expect(l.magDoor({ ip: "192.0.2.2", sleutel: "A@X.nl" }, 1)).toBe(true);
    expect(l.magDoor({ ip: "192.0.2.3", sleutel: "a@x.nl" }, 2)).toBe(false);
    // Na het venster weer door.
    expect(l.magDoor({ ip: "192.0.2.4", sleutel: "a@x.nl" }, 1500)).toBe(true);
  });

  it("begrenst per IP, ook bij steeds een ander e-mailadres", () => {
    const l = limiet();
    expect(l.magDoor({ ip: "192.0.2.1", sleutel: "a@x.nl" }, 0)).toBe(true);
    expect(l.magDoor({ ip: "192.0.2.1", sleutel: "b@x.nl" }, 1)).toBe(true);
    expect(l.magDoor({ ip: "192.0.2.1", sleutel: "c@x.nl" }, 2)).toBe(true);
    expect(l.magDoor({ ip: "192.0.2.1", sleutel: "d@x.nl" }, 3)).toBe(false);
  });

  it("telt een IPv6-aansluiting als één /64", () => {
    const l = limiet();
    expect(l.magDoor({ ip: "2001:db8::1", sleutel: "a@x.nl" }, 0)).toBe(true);
    expect(l.magDoor({ ip: "2001:db8::2", sleutel: "b@x.nl" }, 1)).toBe(true);
    expect(l.magDoor({ ip: "2001:db8::3", sleutel: "c@x.nl" }, 2)).toBe(true);
    expect(l.magDoor({ ip: "2001:db8::4", sleutel: "d@x.nl" }, 3)).toBe(false);
  });

  it("telt zonder bekend IP alleen per e-mailadres", () => {
    const l = limiet();
    for (let i = 0; i < 10; i += 1) {
      expect(l.magDoor({ ip: undefined, sleutel: `${i}@x.nl` }, i)).toBe(true);
    }
  });
});
