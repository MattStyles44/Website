import { describe, expect, it } from "vitest";

import {
  actiefWijzigSchema,
  bevestigSchema,
  codeSchema,
  emailSchema,
  inlogSchema,
  koppelingSchema,
  leesKoppeling,
  leesVelden,
  rolWijzigSchema,
  uitnodigSchema,
  wachtwoordProblemen,
  wachtwoordSchema,
} from "@/lib/beheer/schemas";

const uuid = "6f1c1d4e-0000-4000-8000-000000000001";

describe("e-mailadres", () => {
  it("maakt het adres schoon en klein", () => {
    expect(emailSchema.parse("  Jan@Voorbeeld.NL ")).toBe("jan@voorbeeld.nl");
  });

  it.each(["", "jan", "jan@", "@voorbeeld.nl", `${"a".repeat(250)}@x.nl`])(
    "weigert %j",
    (waarde) => {
      expect(emailSchema.safeParse(waarde).success).toBe(false);
    },
  );
});

describe("inloggen", () => {
  it("vraagt e-mail en wachtwoord, zonder sterkte-eisen", () => {
    expect(
      inlogSchema.parse({ email: "jan@voorbeeld.nl", wachtwoord: "kort" }),
    ).toEqual({ email: "jan@voorbeeld.nl", wachtwoord: "kort" });
    expect(
      inlogSchema.safeParse({ email: "jan@voorbeeld.nl", wachtwoord: "" })
        .success,
    ).toBe(false);
    expect(inlogSchema.safeParse({ email: "jan@voorbeeld.nl" }).success).toBe(
      false,
    );
    expect(
      inlogSchema.safeParse({
        email: "jan@voorbeeld.nl",
        wachtwoord: "x".repeat(201),
      }).success,
    ).toBe(false);
  });
});

describe("code uit de code-app", () => {
  it("neemt zes cijfers, ook met spaties", () => {
    expect(codeSchema.parse("123456")).toBe("123456");
    expect(codeSchema.parse(" 123 456 ")).toBe("123456");
  });

  it.each(["12345", "1234567", "12345a", "", "١٢٣٤٥٦"])(
    "weigert %j",
    (code) => {
      expect(codeSchema.safeParse(code).success).toBe(false);
    },
  );
});

describe("wachtwoord", () => {
  const goed = "Fietsband en 42 tegels";

  it("accepteert een lang wachtwoord met letters en cijfers", () => {
    expect(wachtwoordProblemen(goed, "jan@voorbeeld.nl")).toEqual([]);
    expect(
      wachtwoordSchema("jan@voorbeeld.nl").parse({
        wachtwoord: goed,
        herhaling: goed,
      }),
    ).toEqual({ wachtwoord: goed, herhaling: goed });
  });

  it("eist minstens 12 tekens", () => {
    expect(wachtwoordProblemen("Kort12345ab", undefined)).toHaveLength(1);
    expect(wachtwoordProblemen("Kort12345abc", undefined)).toEqual([]);
  });

  it("eist letters én cijfers", () => {
    expect(wachtwoordProblemen("alleenletterszonder", undefined)).toContain(
      "Gebruik letters én cijfers.",
    );
    expect(wachtwoordProblemen("123456789012345", undefined)).toContain(
      "Gebruik letters én cijfers.",
    );
  });

  it("weigert steeds hetzelfde teken", () => {
    expect(wachtwoordProblemen("aaaaaaaa1111", undefined)).toContain(
      "Gebruik meer verschillende tekens.",
    );
  });

  it("weigert meer dan 72 bytes (de grens van Supabase)", () => {
    expect(
      wachtwoordProblemen(`a1${"bcdefghij".repeat(7)}x`, undefined),
    ).toEqual([]);
    expect(wachtwoordProblemen(`a1${"bcdef".repeat(15)}`, undefined)).toContain(
      "Gebruik niet meer dan 72 tekens.",
    );
    // Letters met accent tellen als twee bytes.
    expect(wachtwoordProblemen(`a1${"é".repeat(36)}`, undefined)).toContain(
      "Gebruik niet meer dan 72 tekens.",
    );
  });

  it("weigert het e-mailadres in het wachtwoord", () => {
    expect(
      wachtwoordProblemen("mattijn2026wachtwoord", "mattijn@voorbeeld.nl"),
    ).toContain("Gebruik je e-mailadres niet in je wachtwoord.");
  });

  it("weigert spaties aan begin of eind", () => {
    expect(wachtwoordProblemen(` ${goed}`, undefined)).toContain(
      "Begin of eindig niet met een spatie.",
    );
  });

  it("meldt een verschil tussen de twee velden bij de herhaling", () => {
    const uitkomst = wachtwoordSchema(undefined).safeParse({
      wachtwoord: goed,
      herhaling: `${goed}!`,
    });
    expect(uitkomst.success).toBe(false);
    if (!uitkomst.success) {
      expect(uitkomst.error.issues).toHaveLength(1);
      expect(uitkomst.error.issues[0]?.path).toEqual(["herhaling"]);
    }
  });
});

describe("beheerders", () => {
  it("uitnodigen: naam, e-mail en een bekende rol", () => {
    expect(
      uitnodigSchema.parse({
        naam: " Piet ",
        email: "Piet@Voorbeeld.nl",
        rol: "medewerker",
      }),
    ).toEqual({ naam: "Piet", email: "piet@voorbeeld.nl", rol: "medewerker" });
    for (const fout of [
      { naam: "", email: "piet@voorbeeld.nl", rol: "medewerker" },
      { naam: "Piet", email: "piet", rol: "medewerker" },
      { naam: "Piet", email: "piet@voorbeeld.nl", rol: "admin" },
      { naam: "x".repeat(201), email: "piet@voorbeeld.nl", rol: "eigenaar" },
    ]) {
      expect(uitnodigSchema.safeParse(fout).success).toBe(false);
    }
  });

  it("rol wijzigen: een uuid en een bekende rol", () => {
    expect(rolWijzigSchema.parse({ gebruiker: uuid, rol: "eigenaar" })).toEqual(
      { gebruiker: uuid, rol: "eigenaar" },
    );
    expect(
      rolWijzigSchema.safeParse({ gebruiker: "1 or 1=1", rol: "eigenaar" })
        .success,
    ).toBe(false);
    expect(
      rolWijzigSchema.safeParse({ gebruiker: uuid, rol: "service_role" })
        .success,
    ).toBe(false);
  });

  it("(de)activeren: ja of nee", () => {
    expect(actiefWijzigSchema.parse({ gebruiker: uuid, actief: "ja" })).toEqual(
      { gebruiker: uuid, actief: true },
    );
    expect(
      actiefWijzigSchema.parse({ gebruiker: uuid, actief: "nee" }).actief,
    ).toBe(false);
    expect(
      actiefWijzigSchema.safeParse({ gebruiker: uuid, actief: "true" }).success,
    ).toBe(false);
  });
});

describe("link uit de mail", () => {
  it("neemt alleen invite en recovery, met een token_hash en het adres", () => {
    const token = "d3d3c282a20364d6b4d1d09335f6a40f694b607a3c6a26778f548332";
    const email = "jan@voorbeeld.nl";
    expect(
      bevestigSchema.parse({ token_hash: token, type: "invite", email }),
    ).toEqual({ token_hash: token, type: "invite", email });
    expect(
      bevestigSchema.safeParse({
        token_hash: `pkce_${token}`,
        type: "recovery",
        email,
      }).success,
    ).toBe(true);
    for (const fout of [
      { token_hash: token, type: "magiclink", email },
      { token_hash: token, type: "signup", email },
      { token_hash: "kort", type: "invite", email },
      { token_hash: `${token}<script>`, type: "invite", email },
      { type: "invite", email },
      // Zonder (geldig) adres: geen link uit onze mails.
      { token_hash: token, type: "invite" },
      { token_hash: token, type: "invite", email: "geen-adres" },
    ]) {
      expect(bevestigSchema.safeParse(fout).success).toBe(false);
    }
  });
});

describe("code-app koppelen (cookie)", () => {
  const geldig = { factor: uuid, geheim: "DKDSCNAZA5FDHITQ3LOACL7NTEIAMKIR" };

  it("neemt de vorm die Supabase geeft", () => {
    expect(koppelingSchema.parse(geldig)).toEqual(geldig);
    expect(leesKoppeling(JSON.stringify(geldig))).toEqual(geldig);
  });

  it("negeert een ongeldige of gemanipuleerde cookie", () => {
    expect(leesKoppeling(undefined)).toBeUndefined();
    expect(leesKoppeling("geen json")).toBeUndefined();
    for (const fout of [
      { ...geldig, geheim: "geen-base32" },
      { ...geldig, geheim: "dkdscnaza5fdhitq3loacl7nteiamkir" },
      { ...geldig, factor: "abc" },
      { factor: uuid },
    ]) {
      expect(leesKoppeling(JSON.stringify(fout))).toBeUndefined();
    }
  });
});

describe("leesVelden", () => {
  it("leest tekst en laat bestanden en ontbrekende velden weg", () => {
    const formData = new FormData();
    formData.set("email", "jan@voorbeeld.nl");
    formData.set("wachtwoord", new File(["x"], "x.txt"));
    expect(leesVelden(formData, ["email", "wachtwoord", "naam"])).toEqual({
      email: "jan@voorbeeld.nl",
      wachtwoord: undefined,
      naam: undefined,
    });
  });
});
