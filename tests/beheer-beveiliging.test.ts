import { describe, expect, it } from "vitest";

import {
  isZelfdeHerkomst,
  sessieCookieOpties,
  sessieDuurSeconden,
  veiligeCookie,
} from "@/lib/beheer/beveiliging";
import {
  codeLimieten,
  herstelLimieten,
  inlogLimieten,
  maakPogingLimiet,
} from "@/lib/beheer/limieten";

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

describe("limieten op pogingen", () => {
  const limiet = () =>
    maakPogingLimiet({
      siteBreed: { max: 100, vensterMs: 1000 },
      perIp: { max: 4, vensterMs: 1000 },
      perIpEnSleutel: { max: 2, vensterMs: 1000 },
      perSleutel: { max: 6, vensterMs: 1000 },
    });
  const mislukt = (
    l: ReturnType<typeof limiet>,
    ip: string | undefined,
    sleutel: string,
    nu: number,
  ) => {
    if (l.weiger({ ip, sleutel }, nu)) return false;
    l.poging(nu);
    l.mislukt({ ip, sleutel }, nu);
    return true;
  };

  it("telt alleen mislukte pogingen", () => {
    const l = limiet();
    for (let i = 0; i < 10; i += 1) {
      expect(l.weiger({ ip: "192.0.2.1", sleutel: "a@x.nl" }, i)).toBe(false);
      l.poging(i); // geslaagd: niets mislukt
    }
  });

  it("weigert na te veel mislukte pogingen vanaf één IP voor één adres", () => {
    const l = limiet();
    expect(mislukt(l, "192.0.2.1", "a@x.nl", 0)).toBe(true);
    expect(mislukt(l, "192.0.2.1", "A@X.nl", 1)).toBe(true);
    expect(l.weiger({ ip: "192.0.2.1", sleutel: "a@x.nl" }, 2)).toBe(true);
    // Na het venster weer door.
    expect(l.weiger({ ip: "192.0.2.1", sleutel: "a@x.nl" }, 1500)).toBe(false);
  });

  it("sluit de echte beheerder niet buiten: die logt vanaf een ander IP in", () => {
    const l = limiet();
    mislukt(l, "192.0.2.66", "eigenaar@x.nl", 0);
    mislukt(l, "192.0.2.66", "eigenaar@x.nl", 1);
    // De aanvaller blijft proberen; dat telt nergens meer mee.
    for (let i = 2; i < 50; i += 1) {
      expect(mislukt(l, "192.0.2.66", "eigenaar@x.nl", i)).toBe(false);
    }
    expect(l.weiger({ ip: "198.51.100.7", sleutel: "eigenaar@x.nl" }, 60)).toBe(
      false,
    );
  });

  it("begrenst per IP, ook bij steeds een ander adres", () => {
    const l = limiet();
    for (let i = 0; i < 4; i += 1) {
      expect(mislukt(l, "192.0.2.1", `${i}@x.nl`, i)).toBe(true);
    }
    expect(l.weiger({ ip: "192.0.2.1", sleutel: "nieuw@x.nl" }, 5)).toBe(true);
  });

  it("telt een IPv6-aansluiting als één /64", () => {
    const l = limiet();
    for (let i = 0; i < 4; i += 1) {
      mislukt(l, `2001:db8::${i + 1}`, `${i}@x.nl`, i);
    }
    expect(l.weiger({ ip: "2001:db8::99", sleutel: "z@x.nl" }, 5)).toBe(true);
  });

  it("begrenst per adres vanaf veel IP's met de ruimere limiet", () => {
    const l = limiet();
    for (let i = 0; i < 6; i += 1) {
      expect(mislukt(l, `192.0.2.${i + 1}`, "a@x.nl", i)).toBe(true);
    }
    expect(l.weiger({ ip: "198.51.100.1", sleutel: "a@x.nl" }, 7)).toBe(true);
  });

  it("weigert sitebreed na het maximum aan pogingen, geslaagd of niet", () => {
    const l = maakPogingLimiet({
      siteBreed: { max: 3, vensterMs: 1000 },
      perIp: { max: 100, vensterMs: 1000 },
      perIpEnSleutel: { max: 100, vensterMs: 1000 },
      perSleutel: { max: 100, vensterMs: 1000 },
    });
    for (let i = 0; i < 3; i += 1) l.poging(i);
    expect(l.weiger({ ip: "203.0.113.9", sleutel: "wie@x.nl" }, 4)).toBe(true);
    expect(l.weiger({ ip: "203.0.113.9", sleutel: "wie@x.nl" }, 1500)).toBe(
      false,
    );
  });

  it("telt zonder bekend IP alleen per adres (ruim)", () => {
    const l = limiet();
    for (let i = 0; i < 6; i += 1)
      expect(mislukt(l, undefined, "a@x.nl", i)).toBe(true);
    expect(l.weiger({ ip: undefined, sleutel: "a@x.nl" }, 7)).toBe(true);
    expect(l.weiger({ ip: undefined, sleutel: "b@x.nl" }, 7)).toBe(false);
  });

  it("houdt de sitebrede limieten onder de standaard van Supabase", () => {
    // Supabase: 30 inlogpogingen en 30 codecontroles per 5 minuten per IP
    // (hier: de server); de README noemt de instellingen voor Cloud.
    expect(inlogLimieten.siteBreed.max).toBeLessThan(30);
    expect(inlogLimieten.siteBreed.vensterMs).toBe(5 * 60_000);
    expect(codeLimieten.siteBreed.max).toBeLessThan(30);
    expect(herstelLimieten.siteBreed.max).toBeLessThan(30);
    expect(herstelLimieten.siteBreed.vensterMs).toBe(60 * 60_000);
  });
});
