import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const verzoek = vi.hoisted(() => ({ headers: new Headers() }));

vi.mock("next/headers", () => ({
  headers: async () => verzoek.headers,
}));

// De proxy zet X-Real-IP (IP_HEADER); zonder die instelling telt geen IP-limiet.
vi.mock("@/env", async (origineel) => {
  const echt = await origineel<typeof import("@/env")>();
  return { ...echt, env: { ...echt.env, IP_HEADER: "x-real-ip" } };
});

import { verstuurOfferte } from "@/app/(site)/offerte/actions";

let volgnummer = 0;

function formulier(extra: Record<string, string> = {}): FormData {
  const data = new FormData();
  volgnummer += 1;
  const velden = {
    naam: "Kees Smit",
    email: `kees${volgnummer}@smit.nl`,
    telefoon: "0612345678",
    plaats: "Zwolle",
    categorie: "ontwerp",
    ...extra,
  };
  for (const [naam, waarde] of Object.entries(velden)) {
    data.append(naam, waarde);
  }
  return data;
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verstuurOfferte", () => {
  it("verwerkt het formulier en verstuurt via het standaardtransport", async () => {
    verzoek.headers = new Headers({ "x-real-ip": "10.0.0.1" });
    const data = formulier();
    data.append(
      "bestanden",
      new File([new Uint8Array([1, 2, 3])], "logo.png", { type: "image/png" }),
    );
    data.append("bestanden", new File([], ""));
    data.append("andere", new File([new Uint8Array([1])], "virus.exe"));

    const resultaat = await verstuurOfferte(null, data);
    expect(resultaat.status).toBe("ok");
    // Zonder DATA_DIR wordt niets bewaard (één logregel), daarna twee mails:
    // de aanvraag (met één bijlage) en de bevestiging.
    const regels = info.mock.calls.map((aanroep: unknown[]) =>
      String(aanroep[0]),
    );
    expect(regels).toHaveLength(3);
    expect(regels[0]).toContain("[aanvraag niet bewaard]");
    expect(regels[1]).toContain("1 bijlage");
  });

  it("geeft veldfouten terug in de vorm van useActionState", async () => {
    verzoek.headers = new Headers({ "x-real-ip": "10.0.0.2" });
    const resultaat = await verstuurOfferte(
      { status: "ok", bericht: "vorige keer" },
      formulier({ email: "geen-adres" }),
    );
    expect(resultaat.status).toBe("ongeldig");
    if (resultaat.status === "ongeldig") {
      expect(resultaat.fouten.email).toBeDefined();
    }
  });

  it("weigert bestanden met een verkeerd type", async () => {
    verzoek.headers = new Headers({ "x-real-ip": "10.0.0.3" });
    const data = formulier();
    data.append("bestanden", new File([new Uint8Array([1])], "virus.exe"));
    const resultaat = await verstuurOfferte(null, data);
    expect(resultaat.status).toBe("ongeldig");
    if (resultaat.status === "ongeldig") {
      expect(resultaat.fouten.bestanden).toBeDefined();
    }
  });

  it("limiteert op X-Real-IP: 5 geldige aanvragen per uur", async () => {
    for (let i = 0; i < 5; i += 1) {
      verzoek.headers = new Headers({ "x-real-ip": "203.0.113.7" });
      expect((await verstuurOfferte(null, formulier())).status).toBe("ok");
    }
    verzoek.headers = new Headers({ "x-real-ip": " 203.0.113.7 " });
    expect((await verstuurOfferte(null, formulier())).status).toBe("te-vaak");

    verzoek.headers = new Headers({ "x-real-ip": "2001:db8::1" });
    expect((await verstuurOfferte(null, formulier())).status).toBe("ok");
  });

  it("negeert X-Forwarded-For, dat de bezoeker zelf kan invullen", async () => {
    for (let i = 0; i < 6; i += 1) {
      verzoek.headers = new Headers({
        "x-real-ip": "203.0.113.50",
        "x-forwarded-for": `198.51.100.${i}`,
      });
      const status = (await verstuurOfferte(null, formulier())).status;
      expect(status).toBe(i < 5 ? "ok" : "te-vaak");
    }
  });

  it("deelt zonder geldig IP-adres geen limiet tussen bezoekers", async () => {
    for (const koppen of [
      new Headers(),
      new Headers({ "x-real-ip": "geen-ip" }),
      new Headers({ "x-forwarded-for": "10.0.0.9" }),
    ]) {
      for (let i = 0; i < 3; i += 1) {
        verzoek.headers = koppen;
        expect((await verstuurOfferte(null, formulier())).status).toBe("ok");
      }
    }
  });

  it("laat spam door zonder te mailen", async () => {
    verzoek.headers = new Headers({ "x-real-ip": "10.9.9.9" });
    const resultaat = await verstuurOfferte(
      null,
      formulier({ website: "https://spam.example" }),
    );
    expect(resultaat.status).toBe("ok");
    expect(info).not.toHaveBeenCalled();
  });

  it("accepteert een aanvraag zonder bijlage, met het lege veld zoals Next.js het aflevert", async () => {
    verzoek.headers = new Headers({ "x-real-ip": "10.0.0.77" });
    const data = formulier();
    data.append("bestanden", new File([], "undefined"));
    const resultaat = await verstuurOfferte(null, data);
    expect(resultaat.status).toBe("ok");
    const regels = info.mock.calls.map((aanroep: unknown[]) =>
      String(aanroep[0]),
    );
    expect(
      regels.find((regel: string) => regel.includes("[mail niet verstuurd]")),
    ).toContain("0 bijlagen");
  });
});
