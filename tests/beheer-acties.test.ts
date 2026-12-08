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
  ip: "192.0.2.1",
  naAntwoord: [] as (() => unknown)[],
}));

vi.mock("next/navigation", () => ({
  redirect: (pad: string) => {
    throw new Doorsturen(pad);
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-real-ip": staat.ip }),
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
  after: (werk: () => unknown) => {
    staat.naAntwoord.push(werk);
  },
}));
// De proxy zet X-Real-IP (IP_HEADER); zo telt ook de limiet per IP.
vi.mock("@/env", async (origineel) => {
  const echt = await origineel<typeof import("@/env")>();
  return { ...echt, env: { ...echt.env, IP_HEADER: "x-real-ip" } };
});
vi.mock("@/lib/beheer/waarschuwing", () => ({
  stuurCodeWaarschuwing: vi.fn(async () => undefined),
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
  maakSessieClient: vi.fn(async () => client),
  maakLosseAuthClient: vi.fn(),
}));

import {
  bevestigKoppeling,
  controleerCode,
  inloggen,
  startKoppeling,
  stelWachtwoordIn,
} from "@/app/beheer/acties";
import {
  nodigUit,
  wijzigBeheerderActief,
  wijzigBeheerderRol,
} from "@/app/beheer/beheerders/acties";
import { inlogLimieten } from "@/lib/beheer/limieten";
import { actieBeheerder, actieSessie } from "@/lib/beheer/sessie";
import { stuurCodeWaarschuwing } from "@/lib/beheer/waarschuwing";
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
    rpc: vi.fn<(naam: string) => Promise<{ data: unknown; error: null }>>(
      async () => ({ data: 0, error: null }),
    ),
    auth: {
      signInWithPassword: vi.fn(async () => {
        // Een trage Supabase: alle gelijktijdige verzoeken wachten hier.
        await new Promise((klaar) => setTimeout(klaar, 20));
        return { error: { status: 400, message: "Invalid login credentials" } };
      }),
      signOut: vi.fn(async () => ({ error: null })),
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
        challengeAndVerify: vi.fn(
          async (): Promise<{ error: { status: number } | null }> => ({
            error: { status: 422 },
          }),
        ),
      },
    },
  };
}

let client: ReturnType<typeof nepClient>;
let volgendIp = 10;

function sessie(deel: Partial<Sessie>): Sessie {
  return {
    // Per test een eigen gebruiker: de limieten in het geheugen blijven bestaan.
    gebruikerId: `6f1c1d4e-0000-4000-8000-${String(volgendIp).padStart(12, "0")}`,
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
  staat.naAntwoord = [];
  // Elke test een eigen IP: de limieten in het geheugen blijven bestaan.
  staat.ip = `192.0.2.${volgendIp++}`;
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

describe("limieten bij gelijktijdige verzoeken", () => {
  it("laat van 30 gelijktijdige inlogpogingen hooguit het maximum per IP door naar Supabase", async () => {
    const pogingen = Array.from({ length: 30 }, (_, i) =>
      doorgestuurdNaar(
        inloggen(
          formulier({ email: `aanval${i}@voorbeeld.nl`, wachtwoord: "fout" }),
        ),
      ),
    );
    const uitkomsten = await Promise.all(pogingen);
    expect(client.auth.signInWithPassword).toHaveBeenCalledTimes(
      inlogLimieten.perIp.max,
    );
    expect(uitkomsten.filter((pad) => pad.includes("te-vaak"))).toHaveLength(
      30 - inlogLimieten.perIp.max,
    );
  });

  it("laat van 30 gelijktijdige codes voor één gebruiker hooguit het maximum door", async () => {
    metSessie(sessie({ heeftCodeApp: true }));
    client.auth.mfa.listFactors.mockResolvedValue({
      data: {
        all: [],
        totp: [{ id: factorAnder, factor_type: "totp", status: "verified" }],
      },
      error: null,
    } as never);
    client.auth.mfa.challengeAndVerify.mockImplementation(async () => {
      await new Promise((klaar) => setTimeout(klaar, 20));
      return { error: { status: 422 } };
    });
    await Promise.all(
      Array.from({ length: 30 }, () =>
        doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
      ),
    );
    expect(
      client.auth.mfa.challengeAndVerify.mock.calls.length,
    ).toBeLessThanOrEqual(5);
  });
});

describe("mislukte codes, duurzaam geteld", () => {
  beforeEach(() => {
    metSessie(sessie({ heeftCodeApp: true, viaMailLink: false }));
    client.auth.mfa.listFactors.mockResolvedValue({
      data: {
        all: [],
        totp: [{ id: factorAnder, factor_type: "totp", status: "verified" }],
      },
      error: null,
    } as never);
  });

  function rpcGeeft(antwoorden: Record<string, unknown>) {
    client.rpc.mockImplementation(async (naam: string) => ({
      data: antwoorden[naam] ?? null,
      error: null,
    }));
  }

  it("weigert zonder Supabase-aanroep als de database al 10 mislukte codes telt", async () => {
    rpcGeeft({ aantal_mislukte_codes: 10 });
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=te-vaak");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("weigert (fail-closed) als de teller niet te lezen is, zonder Supabase-aanroep", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => undefined);
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: "function not found" },
    } as never);
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=te-vaak");
    expect(client.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
    expect(fout).toHaveBeenCalled();
  });

  it("weigert (fail-closed) als een foute code niet kan worden vastgelegd", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => undefined);
    client.rpc.mockImplementation(async (naam: string) =>
      naam === "aantal_mislukte_codes"
        ? { data: 0, error: null }
        : ({
            data: null,
            error: { message: "database onbereikbaar" },
          } as never),
    );
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=te-vaak");
    expect(fout).toHaveBeenCalled();
  });

  it("legt een foute code vast en meldt hem gewoon onder de grens", async () => {
    rpcGeeft({ aantal_mislukte_codes: 1, registreer_mislukte_code: 2 });
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/mfa?melding=code-onjuist");
    expect(client.rpc).toHaveBeenCalledWith("registreer_mislukte_code");
    expect(client.auth.signOut).not.toHaveBeenCalled();
  });

  it("meldt af op alle apparaten en mailt bij de vijfde foute code", async () => {
    rpcGeeft({ aantal_mislukte_codes: 4, registreer_mislukte_code: 5 });
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/inloggen?melding=code-geblokkeerd");
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(staat.naAntwoord).toHaveLength(1);
    await staat.naAntwoord[0]?.();
    expect(stuurCodeWaarschuwing).toHaveBeenCalledWith("ik@voorbeeld.nl");
  });

  it("meldt daarna steeds af, maar mailt niet opnieuw", async () => {
    rpcGeeft({ aantal_mislukte_codes: 6, registreer_mislukte_code: 7 });
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer/inloggen?melding=code-geblokkeerd");
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(staat.naAntwoord).toHaveLength(0);
  });

  it("wist de teller na een goede code", async () => {
    rpcGeeft({ aantal_mislukte_codes: 3 });
    client.auth.mfa.challengeAndVerify.mockResolvedValue({ error: null });
    expect(
      await doorgestuurdNaar(controleerCode(formulier({ code: "123456" }))),
    ).toBe("/beheer");
    expect(client.rpc).toHaveBeenCalledWith("wis_mislukte_codes");
    expect(client.rpc).not.toHaveBeenCalledWith("registreer_mislukte_code");
  });
});
