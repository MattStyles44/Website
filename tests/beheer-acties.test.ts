/**
 * De Server Actions van /beheer zelf, rechtstreeks aangeroepen (zoals een
 * aanvaller een actie opnieuw kan versturen): als medewerker, met alleen een
 * wachtwoord (aal1), of met de factor van een ander. Ze moeten weigeren
 * vóórdat er iets bij Supabase gebeurt, en zeker zonder de geheime sleutel.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Sessie } from "@/lib/beheer/toegang";

class Doorsturen extends Error {
  constructor(readonly pad: string) {
    super(`redirect ${pad}`);
  }
}

const staat = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
}));

vi.mock("next/navigation", () => ({
  redirect: (pad: string) => {
    throw new Doorsturen(pad);
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (naam: string) =>
      staat.cookies.has(naam) ? { value: staat.cookies.get(naam) } : undefined,
    set: vi.fn(),
    delete: vi.fn(),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (origineel) => ({
  ...(await origineel<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/beheer/sessie", () => ({
  actieSessie: vi.fn(),
  actieBeheerder: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  heeftSupabase: () => true,
  maakServiceClient: vi.fn(),
}));
vi.mock("@/lib/beheer/supabase", () => ({
  authInstellingen: () => ({ url: "http://127.0.0.1:1", publishableKey: "x" }),
  maakSessieClient: vi.fn(),
  maakLosseAuthClient: vi.fn(),
}));

import {
  bevestigKoppeling,
  controleerCode,
  startKoppeling,
  stelWachtwoordIn,
} from "@/app/beheer/acties";
import {
  nodigUit,
  wijzigBeheerderActief,
  wijzigBeheerderRol,
} from "@/app/beheer/beheerders/acties";
import { actieBeheerder, actieSessie } from "@/lib/beheer/sessie";
import { maakServiceClient } from "@/lib/supabase/server";

const ik = "6f1c1d4e-0000-4000-8000-000000000001";
const ander = "6f1c1d4e-0000-4000-8000-000000000002";
const factorAnder = "6f1c1d4e-0000-4000-8000-0000000000f2";

function nepClient() {
  const bijwerken = {
    eq: vi.fn(() => ({
      select: vi.fn(async () => ({ data: [{}], error: null })),
    })),
  };
  return {
    from: vi.fn(() => ({ update: vi.fn(() => bijwerken) })),
    auth: {
      updateUser: vi.fn(),
      mfa: {
        listFactors: vi.fn(async () => ({
          data: {
            all: [
              { id: factorAnder, factor_type: "totp", status: "unverified" },
            ],
            totp: [],
          },
          error: null,
        })),
        enroll: vi.fn(),
        unenroll: vi.fn(),
        challengeAndVerify: vi.fn(),
      },
    },
  };
}

let client: ReturnType<typeof nepClient>;

function sessie(deel: Partial<Sessie>): Sessie {
  return {
    gebruikerId: ik,
    email: "ik@voorbeeld.nl",
    aal: "aal1",
    heeftCodeApp: false,
    viaMailLink: true,
    ...deel,
  };
}

function metSessie(waarde: Sessie | null) {
  vi.mocked(actieSessie).mockResolvedValue({
    instellingen: { url: "http://127.0.0.1:1", publishableKey: "x" },
    client: client as never,
    sessie: waarde,
  });
}

function formulier(velden: Record<string, string>): FormData {
  const data = new FormData();
  for (const [naam, waarde] of Object.entries(velden)) data.set(naam, waarde);
  return data;
}

async function doorgestuurdNaar(belofte: Promise<unknown>): Promise<string> {
  try {
    await belofte;
  } catch (fout) {
    if (fout instanceof Doorsturen) return fout.pad;
    throw fout;
  }
  throw new Error("geen redirect");
}

beforeEach(() => {
  vi.clearAllMocks();
  staat.cookies.clear();
  client = nepClient();
});

describe("beheerders-acties als medewerker of zonder toegang", () => {
  beforeEach(() => {
    // actieBeheerder("eigenaar") geeft niets terug voor een medewerker, een
    // inactieve beheerder of een sessie zonder aal2.
    vi.mocked(actieBeheerder).mockResolvedValue(undefined);
  });

  it.each([
    [
      "uitnodigen",
      () =>
        nodigUit(
          formulier({ naam: "X", email: "x@voorbeeld.nl", rol: "eigenaar" }),
        ),
    ],
    [
      "rol wijzigen",
      () =>
        wijzigBeheerderRol(formulier({ gebruiker: ander, rol: "eigenaar" })),
    ],
    [
      "(de)activeren",
      () =>
        wijzigBeheerderActief(formulier({ gebruiker: ander, actief: "nee" })),
    ],
  ])(
    "%s: weigert zonder Supabase-aanroep of geheime sleutel",
    async (_naam, actie) => {
      expect(await doorgestuurdNaar(actie())).toBe(
        "/beheer/beheerders?melding=geen-eigenaar",
      );
      expect(actieBeheerder).toHaveBeenCalledWith("eigenaar");
      expect(maakServiceClient).not.toHaveBeenCalled();
      expect(client.from).not.toHaveBeenCalled();
    },
  );
});

describe("beheerders-acties als eigenaar", () => {
  beforeEach(() => {
    vi.mocked(actieBeheerder).mockResolvedValue({
      client: client as never,
      beheerder: {
        gebruikerId: ik,
        email: "ik@voorbeeld.nl",
        naam: "Ik",
        rol: "eigenaar",
      },
    });
  });

  it("controleert de invoer vóór de geheime sleutel wordt gebruikt", async () => {
    expect(
      await doorgestuurdNaar(
        nodigUit(formulier({ naam: "X", email: "geen", rol: "eigenaar" })),
      ),
    ).toBe("/beheer/beheerders?melding=uitnodigen-email");
    expect(maakServiceClient).not.toHaveBeenCalled();
  });

  it("vraagt bevestiging als een eigenaar zichzelf degradeert of deactiveert", async () => {
    expect(
      await doorgestuurdNaar(
        wijzigBeheerderRol(formulier({ gebruiker: ik, rol: "medewerker" })),
      ),
    ).toBe("/beheer/beheerders?melding=bevestig-eigen-wijziging");
    expect(
      await doorgestuurdNaar(
        wijzigBeheerderActief(formulier({ gebruiker: ik, actief: "nee" })),
      ),
    ).toBe("/beheer/beheerders?melding=bevestig-eigen-wijziging");
    expect(client.from).not.toHaveBeenCalled();

    expect(
      await doorgestuurdNaar(
        wijzigBeheerderActief(
          formulier({ gebruiker: ik, actief: "nee", bevestig: "ja" }),
        ),
      ),
    ).toBe("/beheer/beheerders?melding=gedeactiveerd");
    expect(client.from).toHaveBeenCalledWith("beheerders");
  });

  it("vraagt geen bevestiging voor een ander", async () => {
    expect(
      await doorgestuurdNaar(
        wijzigBeheerderRol(formulier({ gebruiker: ander, rol: "medewerker" })),
      ),
    ).toBe("/beheer/beheerders?melding=rol-gewijzigd");
  });
});

describe("inlog-acties", () => {
  it("code controleren zonder sessie: naar inloggen, zonder MFA-aanroep", async () => {
    metSessie(null);
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/inloggen");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("wachtwoord wijzigen met alleen een wachtwoord terwijl er een code-app is: eerst de code", async () => {
    metSessie(sessie({ heeftCodeApp: true, viaMailLink: false }));
    expect(
      await doorgestuurdNaar(
        stelWachtwoordIn(
          formulier({
            wachtwoord: "Fiets met 42 tegels",
            herhaling: "Fiets met 42 tegels",
          }),
        ),
      ),
    ).toBe("/beheer/mfa?volgende=%2Fbeheer%2Fwachtwoord");
    expect(client.auth.updateUser).not.toHaveBeenCalled();
  });

  it("code-app koppelen met alleen een wachtwoord: geweigerd, geen enroll", async () => {
    metSessie(sessie({ viaMailLink: false }));
    expect(await doorgestuurdNaar(startKoppeling(formulier({})))).toBe(
      "/beheer/mfa",
    );
    expect(client.auth.mfa.enroll).not.toHaveBeenCalled();
    expect(
      await doorgestuurdNaar(bevestigKoppeling(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("koppeling bevestigen met de factor van een ander: geweigerd", async () => {
    metSessie(sessie({}));
    // De cookie wijst naar een factor die niet bij deze gebruiker hoort.
    staat.cookies.set(
      "beheer-koppeling",
      JSON.stringify({
        factor: "6f1c1d4e-0000-4000-8000-0000000000aa",
        geheim: "DKDSCNAZA5FDHITQ3LOACL7NTEIAMKIR",
      }),
    );
    expect(
      await doorgestuurdNaar(bevestigKoppeling(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=koppelen-mislukt");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("koppeling bevestigen zonder cookie: geweigerd", async () => {
    metSessie(sessie({}));
    expect(
      await doorgestuurdNaar(bevestigKoppeling(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=koppelen-mislukt");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("code-app koppelen terwijl er al een is: geweigerd", async () => {
    metSessie(sessie({ heeftCodeApp: true }));
    expect(await doorgestuurdNaar(startKoppeling(formulier({})))).toBe(
      "/beheer/mfa",
    );
    expect(client.auth.mfa.enroll).not.toHaveBeenCalled();
  });
});
