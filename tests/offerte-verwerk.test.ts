import { afterEach, describe, expect, it, vi } from "vitest";

import { site } from "@/content/site";
import {
  geheugenTransport,
  MailFout,
  type Mail,
  type MailTransport,
} from "@/lib/mail";
import type { Velden } from "@/lib/offerte/aanvraag";
import { geheugenOpslag, type AanvraagOpslag } from "@/lib/offerte/opslag";
import { maakRateLimiter } from "@/lib/offerte/spam";
import type { Bestand } from "@/lib/offerte/uploads";
import {
  mailWachttijden,
  verstuurMetHerhaling,
  verwerkAanvraag,
} from "@/lib/offerte/verwerk";

const NU = new Date("2026-06-01T08:00:00Z");

const velden: Velden = {
  naam: "Sara Mulder",
  email: "sara@mulder.nl",
  telefoon: "+31 6 1234 5678",
  plaats: "Emmen",
  categorie: "interieur",
  dienst: "fotobehang",
  breedteCm: "450",
  hoogteCm: "270",
};

const pdf: Bestand = {
  naam: "wand.pdf",
  type: "application/pdf",
  inhoud: new Uint8Array([1]),
};

function opzet(max = 5) {
  const transport = geheugenTransport();
  const limiter = maakRateLimiter({ max, vensterMs: 60_000 });
  const magDoor = vi.spyOn(limiter, "magDoor");
  const opslag = geheugenOpslag();
  const wacht = vi.fn<(ms: number) => Promise<void>>(async () => {});
  return {
    transport,
    limiter,
    magDoor,
    opslag,
    wacht,
    nu: NU,
    maakId: () => "aanvraag-0001",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verwerkAanvraag", () => {
  it("verstuurt de interne mail met bijlagen en dan de bevestiging", async () => {
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      {
        velden,
        bestanden: [pdf, { naam: "", type: "", inhoud: new Uint8Array() }],
        ip: "1.1.1.1",
      },
      deps,
    );
    expect(resultaat.status).toBe("ok");
    expect(resultaat.bericht).toContain(site.reactiebelofte);
    const [intern, bevestiging] = deps.transport.verstuurd as [Mail, Mail];
    expect(intern.aan).toBe(site.email);
    expect(intern.antwoordAan).toBe("sara@mulder.nl");
    expect(intern.bijlagen).toEqual([pdf]);
    expect(bevestiging.aan).toBe("sara@mulder.nl");
    expect(deps.magDoor).toHaveBeenCalledWith("ip:1.1.1.1", NU.getTime());
    expect(deps.magDoor).toHaveBeenCalledWith(
      "email:sara@mulder.nl",
      NU.getTime(),
    );
  });

  it("geeft een bestand zonder type een standaardtype mee", async () => {
    const deps = opzet();
    await verwerkAanvraag(
      {
        velden,
        bestanden: [{ naam: "logo.eps", type: "", inhoud: new Uint8Array(2) }],
        ip: "1",
      },
      deps,
    );
    expect(deps.transport.verstuurd[0]?.bijlagen[0]?.type).toBe(
      "application/octet-stream",
    );
  });

  it("raakt bij spam de limiter niet aan", async () => {
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      {
        velden: { ...velden, website: "spam.example" },
        bestanden: [],
        ip: "1",
      },
      deps,
    );
    expect(resultaat.status).toBe("ok");
    expect(deps.magDoor).not.toHaveBeenCalled();
    expect(deps.transport.verstuurd).toEqual([]);
  });

  it("bewaart en mailt niets meer als de limiet is bereikt", async () => {
    const deps = opzet(0);
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      deps,
    );
    expect(resultaat.status).toBe("te-vaak");
    expect(resultaat).not.toHaveProperty("fouten");
    expect(resultaat.bericht).toContain(site.telefoon.weergave);
    expect(deps.opslag.bewaard).toEqual([]);
    expect(deps.transport.verstuurd).toEqual([]);
  });

  it("telt een aanvraag met fouten niet mee voor de limiet", async () => {
    const deps = opzet(1);
    const fout = await verwerkAanvraag(
      { velden: { ...velden, email: "" }, bestanden: [], ip: "1" },
      deps,
    );
    expect(fout.status).toBe("ongeldig");
    expect(deps.magDoor).not.toHaveBeenCalled();
    const goed = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      deps,
    );
    expect(goed.status).toBe("ok");
  });

  it("limiteert ook per e-mailadres, ongeacht hoofdletters of IP-adres", async () => {
    const deps = opzet(1);
    const eerste = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1.1.1.1" },
      deps,
    );
    const tweede = await verwerkAanvraag(
      {
        velden: { ...velden, email: "Sara@Mulder.nl" },
        bestanden: [],
        ip: "2.2.2.2",
      },
      deps,
    );
    expect(eerste.status).toBe("ok");
    expect(tweede.status).toBe("te-vaak");
  });

  it("gebruikt zonder IP-adres alleen de limiet per e-mailadres", async () => {
    const deps = opzet(1);
    const sara = await verwerkAanvraag(
      { velden, bestanden: [], ip: undefined },
      deps,
    );
    const kees = await verwerkAanvraag(
      {
        velden: { ...velden, email: "kees@smit.nl" },
        bestanden: [],
        ip: undefined,
      },
      deps,
    );
    expect(sara.status).toBe("ok");
    expect(kees.status).toBe("ok");
    expect(deps.magDoor.mock.calls.map(([sleutel]) => sleutel)).toEqual([
      "email:sara@mulder.nl",
      "email:kees@smit.nl",
    ]);
  });

  it("meldt veld- en bestandsfouten in één keer", async () => {
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      {
        velden: { ...velden, hoogteCm: "hoog" },
        bestanden: [{ ...pdf, naam: "wand.tiff" }],
        ip: "1",
      },
      deps,
    );
    expect(resultaat.status).toBe("ongeldig");
    if (resultaat.status !== "ongeldig") return;
    expect(Object.keys(resultaat.fouten).sort()).toEqual([
      "bestanden",
      "hoogteCm",
    ]);
    expect(resultaat.bericht.trim()).not.toBe("");
    expect(deps.transport.verstuurd).toEqual([]);
  });

  it("meldt 'ontvangen en bewaard' als alleen de interne mail mislukt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const transport: MailTransport = {
      verstuur: vi.fn().mockRejectedValue(new Error("verbinding weg")),
    };
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      { ...opzet(), transport },
    );
    // Bewaard en gemarkeerd voor het alarm: de klant hoeft niets opnieuw te doen.
    expect(resultaat.status).toBe("ok-zonder-bevestiging");
    expect(resultaat.bericht).toMatch(/bewaard/);
    expect(resultaat.bericht).toMatch(/niet opnieuw te versturen/);
    // Eerste poging plus een nieuwe poging na elke wachttijd.
    expect(transport.verstuur).toHaveBeenCalledTimes(
      mailWachttijden.length + 1,
    );
  });

  it("meldt ontvangen, zonder fout, als alleen de bevestiging mislukt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const verstuurd: Mail[] = [];
    const transport: MailTransport = {
      async verstuur(mail) {
        if (mail.aan !== site.email) throw new Error("adres bestaat niet");
        verstuurd.push(mail);
      },
    };
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      { ...opzet(), transport },
    );
    expect(resultaat.status).toBe("ok-zonder-bevestiging");
    expect(resultaat.bericht).toMatch(/ontvangen/);
    expect(resultaat.bericht).toMatch(/niet opnieuw te versturen/);
    expect(resultaat.bericht).toContain(site.reactiebelofte);
    expect(verstuurd).toHaveLength(1);
  });

  it("bewaart de aanvraag met bijlagen vóór het mailen", async () => {
    const deps = opzet();
    const volgorde: string[] = [];
    const opslag: AanvraagOpslag = {
      ...deps.opslag,
      async bewaar(aanvraag) {
        volgorde.push("bewaar");
        return deps.opslag.bewaar(aanvraag);
      },
    };
    const transport: MailTransport = {
      async verstuur(mail) {
        volgorde.push(mail.aan === site.email ? "intern" : "bevestiging");
      },
    };
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [pdf], ip: "1" },
      { ...deps, opslag, transport },
    );
    expect(resultaat.status).toBe("ok");
    expect(volgorde).toEqual(["bewaar", "intern", "bevestiging"]);
    const [record] = deps.opslag.bewaard;
    expect(record?.id).toBe("aanvraag-0001");
    expect(record?.ontvangen).toBe(NU.toISOString());
    expect(record?.aanvraag.email).toBe("sara@mulder.nl");
    expect(record?.bijlagen).toEqual([
      {
        naam: "wand.pdf",
        type: "application/pdf",
        bytes: 1,
        bestand: "bijlage-1.pdf",
      },
    ]);
  });

  it("noemt het nummer in de interne mail en geeft elke mail een vaste sleutel", async () => {
    const deps = opzet();
    await verwerkAanvraag({ velden, bestanden: [], ip: "1" }, deps);
    const [intern, bevestiging] = deps.transport.verstuurd as [Mail, Mail];
    expect(intern.tekst).toContain("aanvraag-0001");
    expect(intern.html).toContain("aanvraag-0001");
    expect(bevestiging.tekst).not.toContain("aanvraag-0001");
    expect(intern.sleutel).toBe("offerte-aanvraag-0001-intern");
    expect(bevestiging.sleutel).toBe("offerte-aanvraag-0001-bevestiging");
  });

  it("mailt toch als bewaren mislukt, met de waarschuwing dat het het enige exemplaar is", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      {
        ...deps,
        opslag: {
          ...deps.opslag,
          bewaar: async () => {
            throw new Error("schijf vol");
          },
        },
      },
    );
    expect(resultaat.status).toBe("ok");
    const [intern] = deps.transport.verstuurd as [Mail];
    expect(intern.tekst).toContain("NIET op de server bewaard");
    expect(String(fout.mock.calls[0]?.[0])).toContain("aanvraag-0001");
  });

  it("geeft een fout als bewaren en mailen allebei mislukken", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      {
        ...deps,
        opslag: {
          ...deps.opslag,
          bewaar: async () => {
            throw new Error("schijf vol");
          },
        },
        transport: {
          verstuur: async () => {
            throw new MailFout("niet ingesteld", false);
          },
        },
      },
    );
    expect(resultaat.status).toBe("fout");
    expect(resultaat.bericht).toContain(site.telefoon.weergave);
    expect(
      fout.mock.calls.some((aanroep) =>
        String(aanroep[0]).includes("De aanvraag is verloren"),
      ),
    ).toBe(true);
  });

  it("houdt de aanvraag bewaard als de mail blijft mislukken, en logt waar", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = opzet();
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      {
        ...deps,
        transport: {
          verstuur: async () => {
            throw new Error("Resend plat");
          },
        },
      },
    );
    expect(resultaat.status).toBe("ok-zonder-bevestiging");
    expect(deps.opslag.bewaard).toHaveLength(1);
    expect(String(fout.mock.calls[0]?.[0])).toContain(
      "geheugen:2026-06-01-aanvraag-0001",
    );
    // Gemarkeerd, zodat /api/health het meldt.
    expect(deps.opslag.mailMislukt).toEqual([
      "geheugen:2026-06-01-aanvraag-0001",
    ]);
  });

  it("slaagt als de mail bij een nieuwe poging lukt", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = opzet();
    let pogingen = 0;
    const resultaat = await verwerkAanvraag(
      { velden, bestanden: [], ip: "1" },
      {
        ...deps,
        transport: {
          async verstuur() {
            pogingen += 1;
            if (pogingen === 1) throw new Error("time-out");
          },
        },
      },
    );
    expect(resultaat.status).toBe("ok");
    expect(pogingen).toBe(3); // intern 2x, bevestiging 1x
    expect(deps.wacht).toHaveBeenCalledWith(mailWachttijden[0]);
  });
});

describe("verstuurMetHerhaling", () => {
  const mail: Mail = {
    aan: "a@b.nl",
    onderwerp: "Test",
    tekst: "",
    html: "",
    bijlagen: [],
  };

  it("wacht volgens de wachttijden en geeft de laatste fout door", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const wacht = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const verstuur = vi
      .fn()
      .mockRejectedValueOnce(new Error("1"))
      .mockRejectedValueOnce(new Error("2"))
      .mockRejectedValueOnce(new Error("3"));
    await expect(
      verstuurMetHerhaling({ verstuur }, mail, wacht, [10, 20]),
    ).rejects.toThrow("3");
    expect(wacht.mock.calls).toEqual([[10], [20]]);
    expect(verstuur).toHaveBeenCalledTimes(3);
  });

  it("probeert niet opnieuw als de eerste poging lukt", async () => {
    const wacht = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const verstuur = vi.fn(async () => {});
    await verstuurMetHerhaling({ verstuur }, mail, wacht);
    expect(verstuur).toHaveBeenCalledTimes(1);
    expect(wacht).not.toHaveBeenCalled();
  });

  it("probeert niet opnieuw bij een fout die niet vanzelf overgaat", async () => {
    const wacht = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const verstuur = vi.fn(async () => {
      throw new MailFout("afgewezen", false);
    });
    await expect(
      verstuurMetHerhaling({ verstuur }, mail, wacht),
    ).rejects.toThrow("afgewezen");
    expect(verstuur).toHaveBeenCalledOnce();
    expect(wacht).not.toHaveBeenCalled();
  });
});

describe("verwerkAanvraag met te snel ingevuld formulier", () => {
  it("bewaart in verdacht/, mailt niet en toont de gewone bevestiging", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const transport = geheugenTransport();
    const opslag = geheugenOpslag();
    const bewaar = vi.spyOn(opslag, "bewaar");
    const resultaat = await verwerkAanvraag(
      { velden: { ...velden, invulduur: "400" }, bestanden: [], ip: "1" },
      {
        opslag,
        transport,
        limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
        nu: NU,
        maakId: () => "aanvraag-0002",
      },
    );
    expect(resultaat.status).toBe("ok");
    expect(transport.verstuurd).toEqual([]);
    expect(bewaar).toHaveBeenCalledWith(
      expect.objectContaining({ id: "aanvraag-0002", verdacht: true }),
    );
  });

  it("bewaart niets bij de honeypot", async () => {
    const opslag = geheugenOpslag();
    const resultaat = await verwerkAanvraag(
      { velden: { ...velden, website: "x" }, bestanden: [], ip: "1" },
      {
        opslag,
        transport: geheugenTransport(),
        limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
        nu: NU,
        maakId: () => "aanvraag-0003",
      },
    );
    expect(resultaat.status).toBe("ok");
    expect(opslag.bewaard).toEqual([]);
  });
});

describe("verwerkAanvraag: verdacht en niet te bewaren", () => {
  it("verwerkt de aanvraag dan gewoon, zodat hij niet stil verloren gaat", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = geheugenTransport();
    const resultaat = await verwerkAanvraag(
      { velden: { ...velden, invulduur: "400" }, bestanden: [], ip: "1" },
      {
        opslag: {
          ...geheugenOpslag(),
          bewaar: async () => {
            throw new Error("schijf vol");
          },
        },
        transport,
        limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
        nu: NU,
        maakId: () => "aanvraag-0004",
      },
    );
    expect(resultaat.status).toBe("ok");
    expect(transport.verstuurd[0]?.aan).toBe(site.email);
  });
});
