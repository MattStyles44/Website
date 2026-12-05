import { describe, expect, it } from "vitest";

import {
  beoordeelBeheerder,
  besluitVoorPad,
  magBeheerdersBeheren,
  magCodeAppKoppelen,
  maximaleSessieDuurSeconden,
  sessieUitClaims,
  type BeheerderRij,
  type Sessie,
} from "@/lib/beheer/toegang";

const id = "6f1c1d4e-0000-4000-8000-000000000001";

function sessie(deel: Partial<Sessie> = {}): Sessie {
  return {
    gebruikerId: id,
    email: "jan@voorbeeld.nl",
    aal: "aal2",
    heeftCodeApp: true,
    viaMailLink: false,
    ...deel,
  };
}

const aal1ZonderApp = sessie({ aal: "aal1", heeftCodeApp: false });
const aal1MetApp = sessie({ aal: "aal1", heeftCodeApp: true });
const aal2 = sessie();

describe("besluitVoorPad (proxy en pagina's)", () => {
  it("stuurt zonder sessie naar inloggen, met het doel erbij", () => {
    expect(besluitVoorPad("/beheer", null)).toEqual({
      soort: "naar",
      pad: "/beheer/inloggen",
    });
    expect(besluitVoorPad("/beheer/beheerders", null)).toEqual({
      soort: "naar",
      pad: "/beheer/inloggen?volgende=%2Fbeheer%2Fbeheerders",
    });
    expect(besluitVoorPad("/beheer/mfa", null)).toEqual({
      soort: "naar",
      pad: "/beheer/inloggen",
    });
    expect(besluitVoorPad("/beheer/wachtwoord", null)).toEqual({
      soort: "naar",
      pad: "/beheer/inloggen?volgende=%2Fbeheer%2Fwachtwoord",
    });
  });

  it("laat de open pagina's altijd door", () => {
    for (const pad of [
      "/beheer/inloggen",
      "/beheer/wachtwoord-vergeten",
      "/beheer/bevestigen",
      "/beheer/bevestigen/controle",
    ]) {
      for (const s of [null, aal1ZonderApp, aal1MetApp]) {
        expect(besluitVoorPad(pad, s), pad).toEqual({ soort: "door" });
      }
    }
  });

  it("stuurt wie al volledig is ingelogd van de inlogpagina naar de start", () => {
    expect(besluitVoorPad("/beheer/inloggen", aal2)).toEqual({
      soort: "naar",
      pad: "/beheer",
    });
  });

  it("stuurt aal1 (met of zonder code-app) naar de code-app", () => {
    for (const s of [aal1ZonderApp, aal1MetApp]) {
      expect(besluitVoorPad("/beheer", s)).toEqual({
        soort: "naar",
        pad: "/beheer/mfa",
      });
      expect(besluitVoorPad("/beheer/beheerders/", s)).toEqual({
        soort: "naar",
        pad: "/beheer/mfa?volgende=%2Fbeheer%2Fbeheerders",
      });
      expect(besluitVoorPad("/beheer/mfa", s)).toEqual({ soort: "door" });
    }
  });

  it("laat aal2 door, behalve naar de code-app (die is klaar)", () => {
    expect(besluitVoorPad("/beheer", aal2)).toEqual({ soort: "door" });
    expect(besluitVoorPad("/beheer/beheerders", aal2)).toEqual({
      soort: "door",
    });
    expect(besluitVoorPad("/beheer/wachtwoord", aal2)).toEqual({
      soort: "door",
    });
    expect(besluitVoorPad("/beheer/mfa", aal2)).toEqual({
      soort: "naar",
      pad: "/beheer",
    });
  });

  it("laat het wachtwoord alleen met aal1 instellen zolang er geen code-app is", () => {
    expect(besluitVoorPad("/beheer/wachtwoord", aal1ZonderApp)).toEqual({
      soort: "door",
    });
    // Een herstel-link alleen is niet genoeg: eerst de code.
    expect(besluitVoorPad("/beheer/wachtwoord", aal1MetApp)).toEqual({
      soort: "naar",
      pad: "/beheer/mfa?volgende=%2Fbeheer%2Fwachtwoord",
    });
  });
});

describe("beoordeelBeheerder", () => {
  const rij = (deel: Partial<BeheerderRij> = {}): BeheerderRij => ({
    user_id: id,
    naam: "Jan",
    rol: "medewerker",
    actief: true,
    ...deel,
  });

  it("laat een actieve beheerder met aal2 toe, met rol en naam", () => {
    expect(beoordeelBeheerder(aal2, rij())).toEqual({
      soort: "beheerder",
      rol: "medewerker",
      naam: "Jan",
    });
    expect(
      beoordeelBeheerder(aal2, rij({ rol: "eigenaar" }), "eigenaar"),
    ).toEqual({ soort: "beheerder", rol: "eigenaar", naam: "Jan" });
  });

  it("weigert zonder rij (geen beheerder, of inactief en dus onzichtbaar)", () => {
    expect(beoordeelBeheerder(aal2, null)).toEqual({ soort: "geweigerd" });
  });

  it("weigert een inactieve beheerder", () => {
    expect(beoordeelBeheerder(aal2, rij({ actief: false }))).toEqual({
      soort: "geweigerd",
    });
    expect(
      beoordeelBeheerder(
        aal2,
        rij({ actief: false, rol: "eigenaar" }),
        "eigenaar",
      ),
    ).toEqual({ soort: "geweigerd" });
  });

  it("weigert zonder aal2, ook met een rij", () => {
    expect(beoordeelBeheerder(aal1MetApp, rij({ rol: "eigenaar" }))).toEqual({
      soort: "geweigerd",
    });
  });

  it("weigert de rij van een ander", () => {
    expect(
      beoordeelBeheerder(
        aal2,
        rij({ user_id: "6f1c1d4e-0000-4000-8000-000000000002" }),
      ),
    ).toEqual({ soort: "geweigerd" });
  });

  it("houdt een medewerker weg van pagina's voor eigenaren", () => {
    expect(beoordeelBeheerder(aal2, rij(), "eigenaar")).toEqual({
      soort: "alleen-eigenaar",
      rol: "medewerker",
      naam: "Jan",
    });
  });
});

describe("rollen", () => {
  it("laat alleen een eigenaar de beheerders beheren", () => {
    expect(magBeheerdersBeheren("eigenaar")).toBe(true);
    expect(magBeheerdersBeheren("medewerker")).toBe(false);
  });
});

describe("sessieUitClaims", () => {
  const nu = 1_800_000_000;
  const basis = {
    gebruikerId: id,
    email: "jan@voorbeeld.nl",
    aal: "aal1",
    factoren: [] as { factor_type: string; status: string }[],
  };

  it("herkent een sessie uit een mail-link (amr otp) en een met wachtwoord", () => {
    expect(
      sessieUitClaims(
        { ...basis, amr: [{ method: "otp", timestamp: nu - 60 }] },
        nu,
      ),
    ).toEqual({
      sessie: {
        gebruikerId: id,
        email: "jan@voorbeeld.nl",
        aal: "aal1",
        heeftCodeApp: false,
        viaMailLink: true,
      },
    });
    const metWachtwoord = sessieUitClaims(
      { ...basis, amr: [{ method: "password", timestamp: nu - 60 }] },
      nu,
    );
    expect("sessie" in metWachtwoord && metWachtwoord.sessie.viaMailLink).toBe(
      false,
    );
  });

  it("leest aal2 en een bevestigde code-app", () => {
    const uitkomst = sessieUitClaims(
      {
        ...basis,
        aal: "aal2",
        amr: [
          { method: "password", timestamp: nu - 100 },
          { method: "totp", timestamp: nu - 50 },
        ],
        factoren: [
          { factor_type: "totp", status: "unverified" },
          { factor_type: "totp", status: "verified" },
        ],
      },
      nu,
    );
    expect(uitkomst).toMatchObject({
      sessie: { aal: "aal2", heeftCodeApp: true, viaMailLink: false },
    });
  });

  it("laat een sessie na 12 uur verlopen, gerekend vanaf het inloggen", () => {
    const amr = [
      { method: "password", timestamp: nu - maximaleSessieDuurSeconden - 1 },
      // Een latere code verlengt de sessie niet.
      { method: "totp", timestamp: nu - 10 },
    ];
    expect(sessieUitClaims({ ...basis, amr }, nu)).toEqual({ verlopen: true });
    expect(
      sessieUitClaims(
        {
          ...basis,
          amr: [
            { method: "password", timestamp: nu - maximaleSessieDuurSeconden },
          ],
        },
        nu,
      ),
    ).toHaveProperty("sessie");
  });

  it("telt een sessie zonder bruikbare amr als verlopen", () => {
    for (const amr of [undefined, [], "otp", [{ method: "otp" }], [null]]) {
      expect(sessieUitClaims({ ...basis, amr }, nu)).toEqual({
        verlopen: true,
      });
    }
  });
});

describe("eerste code-app koppelen", () => {
  it("mag alleen na een mail-link en zonder code-app", () => {
    expect(
      magCodeAppKoppelen(
        sessie({ aal: "aal1", heeftCodeApp: false, viaMailLink: true }),
      ),
    ).toBe(true);
    expect(
      magCodeAppKoppelen(
        sessie({ aal: "aal1", heeftCodeApp: false, viaMailLink: false }),
      ),
    ).toBe(false);
    expect(
      magCodeAppKoppelen(
        sessie({ aal: "aal1", heeftCodeApp: true, viaMailLink: true }),
      ),
    ).toBe(false);
  });
});
