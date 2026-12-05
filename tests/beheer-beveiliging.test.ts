import { readFileSync } from "node:fs";
import path from "node:path";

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
  maximaleMislukteCodes,
  meldNaMislukteCodes,
  supabaseMinimaleLimieten,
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
  /** Een mislukte poging: reserveren en niet als geslaagd afronden. */
  const mislukt = (
    l: ReturnType<typeof limiet>,
    ip: string | undefined,
    sleutel: string,
    nu: number,
  ) => l.reserveer({ ip, sleutel }, nu) !== undefined;

  it("trekt geslaagde pogingen weer af", () => {
    const l = limiet();
    for (let i = 0; i < 10; i += 1) {
      const r = l.reserveer({ ip: "192.0.2.1", sleutel: "a@x.nl" }, i);
      expect(r).toBeDefined();
      r?.geslaagd();
      r?.geslaagd(); // twee keer afronden telt één keer
    }
  });

  it("telt synchroon: gelijktijdige pogingen komen niet samen langs de limiet", () => {
    const l = limiet();
    // Tien reserveringen achter elkaar, zonder await ertussen (zoals bij
    // Promise.all vóór de eerste await): hooguit het maximum gaat door.
    const doorgelaten = Array.from({ length: 10 }, () =>
      l.reserveer({ ip: "192.0.2.1", sleutel: "a@x.nl" }, 0),
    ).filter((r) => r !== undefined);
    expect(doorgelaten).toHaveLength(2);
  });

  it("weigert na te veel mislukte pogingen vanaf één IP voor één adres", () => {
    const l = limiet();
    expect(mislukt(l, "192.0.2.1", "a@x.nl", 0)).toBe(true);
    expect(mislukt(l, "192.0.2.1", "A@X.nl", 1)).toBe(true);
    expect(mislukt(l, "192.0.2.1", "a@x.nl", 2)).toBe(false);
    // Na het venster weer door.
    expect(mislukt(l, "192.0.2.1", "a@x.nl", 1500)).toBe(true);
  });

  it("sluit de echte beheerder niet buiten: die logt vanaf een ander IP in", () => {
    const l = limiet();
    mislukt(l, "192.0.2.66", "eigenaar@x.nl", 0);
    mislukt(l, "192.0.2.66", "eigenaar@x.nl", 1);
    // De aanvaller blijft proberen; dat telt nergens meer mee.
    for (let i = 2; i < 50; i += 1) {
      expect(mislukt(l, "192.0.2.66", "eigenaar@x.nl", i)).toBe(false);
    }
    expect(mislukt(l, "198.51.100.7", "eigenaar@x.nl", 60)).toBe(true);
  });

  it("begrenst per IP, ook bij steeds een ander adres", () => {
    const l = limiet();
    for (let i = 0; i < 4; i += 1) {
      expect(mislukt(l, "192.0.2.1", `${i}@x.nl`, i)).toBe(true);
    }
    expect(mislukt(l, "192.0.2.1", "nieuw@x.nl", 5)).toBe(false);
  });

  it("telt een IPv6-aansluiting als één /64", () => {
    const l = limiet();
    for (let i = 0; i < 4; i += 1) {
      mislukt(l, `2001:db8::${i + 1}`, `${i}@x.nl`, i);
    }
    expect(mislukt(l, "2001:db8::99", "z@x.nl", 5)).toBe(false);
  });

  it("begrenst per adres vanaf veel IP's met de ruimere limiet", () => {
    const l = limiet();
    for (let i = 0; i < 6; i += 1) {
      expect(mislukt(l, `192.0.2.${i + 1}`, "a@x.nl", i)).toBe(true);
    }
    expect(mislukt(l, "198.51.100.1", "a@x.nl", 7)).toBe(false);
  });

  it("weigert sitebreed na het maximum aan pogingen, ook geslaagde", () => {
    const l = maakPogingLimiet({
      siteBreed: { max: 3, vensterMs: 1000 },
      perIp: { max: 100, vensterMs: 1000 },
      perIpEnSleutel: { max: 100, vensterMs: 1000 },
      perSleutel: { max: 100, vensterMs: 1000 },
    });
    for (let i = 0; i < 3; i += 1) {
      l.reserveer(
        { ip: `203.0.113.${i}`, sleutel: `${i}@x.nl` },
        i,
      )?.geslaagd();
    }
    expect(
      l.reserveer({ ip: "203.0.113.9", sleutel: "wie@x.nl" }, 4),
    ).toBeUndefined();
    expect(
      l.reserveer({ ip: "203.0.113.9", sleutel: "wie@x.nl" }, 1500),
    ).toBeDefined();
  });

  it("telt zonder bekend IP alleen per adres (ruim)", () => {
    const l = limiet();
    for (let i = 0; i < 6; i += 1)
      expect(mislukt(l, undefined, "a@x.nl", i)).toBe(true);
    expect(mislukt(l, undefined, "a@x.nl", 7)).toBe(false);
    expect(mislukt(l, undefined, "b@x.nl", 7)).toBe(true);
  });
});

describe("waarden van de limieten", () => {
  const alle = { inlogLimieten, codeLimieten, herstelLimieten };

  it("houden per IP krap: sitebreed minstens tien keer zo ruim, in hetzelfde venster", () => {
    for (const [naam, l] of Object.entries(alle)) {
      expect(l.siteBreed.vensterMs, naam).toBe(l.perIp.vensterMs);
      expect(l.siteBreed.max, naam).toBeGreaterThanOrEqual(10 * l.perIp.max);
    }
  });

  it("blijven sitebreed onder de minimale limieten van Supabase Cloud", () => {
    const paren = [
      [inlogLimieten.siteBreed, supabaseMinimaleLimieten.inloggen],
      [codeLimieten.siteBreed, supabaseMinimaleLimieten.codes],
      [herstelLimieten.siteBreed, supabaseMinimaleLimieten.mails],
    ] as const;
    for (const [site, supabase] of paren) {
      expect(site.vensterMs).toBe(supabase.vensterMs);
      expect(site.max).toBeLessThan(supabase.max);
    }
  });

  it("noemt in de README dezelfde minimale limieten voor Supabase Cloud", () => {
    const readme = readFileSync(
      path.join(import.meta.dirname, "..", "README.md"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(readme).toContain(
      `sign-ins and sign-ups ${supabaseMinimaleLimieten.inloggen.max} per 5 minutes`,
    );
    expect(readme).toContain(
      `token verifications ${supabaseMinimaleLimieten.codes.max} per 5 minutes`,
    );
    expect(readme).toContain(
      `e-mails sent ${supabaseMinimaleLimieten.mails.max} per hour`,
    );
  });

  it("geeft per gebruiker hooguit 10 mislukte codes per uur", () => {
    expect(codeLimieten.perSleutel).toEqual({
      max: 10,
      vensterMs: 60 * 60_000,
    });
    expect(maximaleMislukteCodes).toBe(10);
    expect(meldNaMislukteCodes).toBeLessThan(maximaleMislukteCodes);
  });
});
