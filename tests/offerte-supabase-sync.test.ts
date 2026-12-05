import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gezondheid } from "@/lib/gezondheid";
import { geheugenTransport, MailFout } from "@/lib/mail";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import {
  kiesKopie,
  kiesOpslag,
  metSupabaseStatus,
  supabaseKopie,
  type AanvraagKopie,
} from "@/lib/offerte/kies-opslag";
import { schijfOpslag, type TeBewarenAanvraag } from "@/lib/offerte/opslag";
import { maakRateLimiter } from "@/lib/offerte/spam";
import type {
  AanvraagVoorSupabase,
  BekendeAanvraag,
  SupabaseOpslag,
  ZetUitkomst,
} from "@/lib/offerte/supabase-opslag";
import {
  aanvragenOpSchijf,
  beoordeelSyncStatus,
  gezondheidsGrenzen,
  leesSyncStatus,
  procesGestart,
  schrijfSyncStatus,
  synchroniseer,
  synchroniseerMetStatus,
  synchroniseerNu,
  type SyncStatus,
} from "@/lib/offerte/supabase-sync";
import { verwerkAanvraag } from "@/lib/offerte/verwerk";

const NU = new Date("2026-06-01T08:00:00Z");
const ID = "0b7c6f2e-5d0a-4c1e-9a43-2f3b8e1d9c11";
const ID2 = "1c8d7f3f-6e1b-4d2f-8b54-3f4c9f2e0d22";
const ID3 = "2d9e8a4a-7f2c-4e3a-9c65-4a5d0a3f1e33";

const aanvraag: Aanvraag = {
  naam: "Sara Mulder",
  email: "sara@mulder.nl",
  telefoon: "0612345678",
  plaats: "Emmen",
  categorie: "interieur",
  details: { breedteCm: 450 },
};

function invoer(
  id: string,
  extra: Partial<TeBewarenAanvraag> = {},
): TeBewarenAanvraag {
  return {
    id,
    ontvangen: NU,
    aanvraag,
    bijlagen: [
      {
        naam: "muur.pdf",
        type: "application/pdf",
        inhoud: new Uint8Array([1, 2, 3]),
      },
    ],
    ...extra,
  };
}

/**
 * Een nep-Supabase in het geheugen, met de regels van de database: geen
 * dubbele aanvragen, verwijderde komen niet terug, en een afgehandelde mail
 * gaat niet opnieuw aan.
 */
function nepSupabase(gedrag: { zet?: () => Promise<void> } = {}) {
  const aanvragen = new Map<
    string,
    { aanvraag: AanvraagVoorSupabase; mailMislukt: boolean }
  >();
  const afgehandeld = new Set<string>();
  const verwijderd = new Set<string>();
  const markeringen: string[] = [];
  let onbereikbaar: Error | undefined;
  const opslag: SupabaseOpslag = {
    async zet(invoer): Promise<ZetUitkomst> {
      await gedrag.zet?.();
      const id = invoer.record.id;
      if (verwijderd.has(id)) return "verwijderd";
      const nieuw = !aanvragen.has(id);
      if (nieuw) aanvragen.set(id, { aanvraag: invoer, mailMislukt: false });
      if (invoer.mailMislukt) await this.markeerMailMislukt(id);
      return nieuw ? "nieuw" : "bestond";
    },
    async markeerMailMislukt(id) {
      markeringen.push(id);
      const rij = aanvragen.get(id);
      if (rij && !afgehandeld.has(id)) rij.mailMislukt = true;
    },
    async bekend(ids) {
      const uitkomst = new Map<string, BekendeAanvraag>();
      for (const id of ids) {
        const rij = aanvragen.get(id);
        if (rij || verwijderd.has(id)) {
          uitkomst.set(id, {
            verwijderd: !rij,
            mailMislukt: rij?.mailMislukt ?? false,
            mailAfgehandeld: afgehandeld.has(id),
          });
        }
      }
      return uitkomst;
    },
    async telMailMislukt(behalve) {
      return [...aanvragen].filter(
        ([id, rij]) => rij.mailMislukt && !behalve.includes(id),
      ).length;
    },
    async controleerBereikbaar() {
      if (onbereikbaar) throw onbereikbaar;
    },
  };
  return {
    opslag,
    aanvragen,
    afgehandeld,
    verwijderd,
    markeringen,
    zetOnbereikbaar(fout: Error | undefined) {
      onbereikbaar = fout;
    },
  };
}

let map: string;

beforeEach(async () => {
  map = await mkdtemp(path.join(tmpdir(), "signup-sync-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(map, { recursive: true, force: true });
});

function stil() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
}

const velden = {
  naam: "Sara Mulder",
  email: "sara@mulder.nl",
  telefoon: "+31 6 1234 5678",
  plaats: "Emmen",
  categorie: "interieur",
  dienst: "fotobehang",
  breedteCm: "450",
  hoogteCm: "270",
};

/** verwerkAanvraag met een kopie; `naAntwoord` verzamelt het werk voor na het antwoord. */
async function verwerk({
  opslag = schijfOpslag(map),
  kopie,
  mailFaalt = false,
  kopieWachttijdMs,
}: {
  opslag?: ReturnType<typeof schijfOpslag>;
  kopie: AanvraagKopie;
  mailFaalt?: boolean;
  kopieWachttijdMs?: number;
}) {
  const transport = geheugenTransport();
  if (mailFaalt) {
    transport.verstuur = async () => {
      throw new MailFout("geweigerd", false);
    };
  }
  const naAntwoord: (() => Promise<void>)[] = [];
  const resultaat = await verwerkAanvraag(
    { velden, bestanden: [], ip: undefined },
    {
      opslag,
      transport,
      limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
      nu: NU,
      maakId: () => ID,
      wacht: async () => {},
      kopieWachttijdMs,
      kopie,
      naAntwoord: (werk) => {
        naAntwoord.push(werk);
      },
    },
  );
  return { resultaat, transport, naAntwoord };
}

describe("het formulier en de kopie in Supabase", () => {
  it("antwoordt eerst, en zet de aanvraag daarna in Supabase", async () => {
    const nep = nepSupabase();
    const { resultaat, transport, naAntwoord } = await verwerk({
      kopie: supabaseKopie(nep.opslag),
    });
    expect(resultaat.status).toBe("ok");
    expect(transport.verstuurd).toHaveLength(2);
    // Nog niets in Supabase: dat gebeurt pas na het antwoord.
    expect(nep.aanvragen.size).toBe(0);
    expect(naAntwoord).toHaveLength(1);
    await Promise.all(naAntwoord.map((werk) => werk()));
    expect(nep.aanvragen.get(ID)).toMatchObject({
      mailMislukt: false,
      aanvraag: { verdacht: false, record: { id: ID } },
    });
  });

  it("geeft een mislukte interne mail mee, zonder aparte markering", async () => {
    stil();
    const nep = nepSupabase();
    const { resultaat, naAntwoord } = await verwerk({
      kopie: supabaseKopie(nep.opslag),
      mailFaalt: true,
    });
    expect(resultaat.status).toBe("ok-zonder-bevestiging");
    await Promise.all(naAntwoord.map((werk) => werk()));
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(true);
    // Op schijf staat de markering ook.
    expect(await schijfOpslag(map).telMailMislukt()).toBe(1);
  });

  it("laat het formulier slagen als Supabase faalt, en plant een synchronisatie", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => {});
    const naFout = vi.fn();
    const { resultaat, naAntwoord } = await verwerk({
      kopie: supabaseKopie(
        nepSupabase({
          zet: async () => {
            throw new Error("Supabase onbereikbaar");
          },
        }).opslag,
        naFout,
      ),
    });
    expect(resultaat.status).toBe("ok");
    await Promise.all(naAntwoord.map((werk) => werk()));
    expect(naFout).toHaveBeenCalledOnce();
    expect(String(fout.mock.calls.at(-1)?.[0])).toContain(
      `Offerteaanvraag ${ID}: niet in Supabase gezet (wel op schijf)`,
    );
    expect(await aanvragenOpSchijf(map, NU)).toMatchObject([{ id: ID }]);
  });

  it("probeert Supabase met hetzelfde nummer als de schijf faalt (na de mail)", async () => {
    stil();
    const nep = nepSupabase();
    const kapot = schijfOpslag(map);
    kapot.bewaar = async () => {
      throw new Error("schijf vol");
    };
    const { resultaat, transport, naAntwoord } = await verwerk({
      opslag: kapot,
      kopie: supabaseKopie(nep.opslag),
    });
    expect(resultaat.status).toBe("ok");
    expect(transport.verstuurd).toHaveLength(2);
    await Promise.all(naAntwoord.map((werk) => werk()));
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(false);
  });

  describe("noodgeval: schijf én mail mislukt", () => {
    function kapotteSchijf() {
      const kapot = schijfOpslag(map);
      kapot.bewaar = async () => {
        throw new Error("schijf vol");
      };
      return kapot;
    }

    it("wacht op de kopie; gelukt telt als bewaard, zodat niemand opnieuw verstuurt", async () => {
      const fout = vi.spyOn(console, "error").mockImplementation(() => {});
      const nep = nepSupabase();
      const naFout = vi.fn();
      const naAlleenInSupabase = vi.fn();
      const { resultaat, naAntwoord } = await verwerk({
        opslag: kapotteSchijf(),
        kopie: supabaseKopie(nep.opslag, naFout, naAlleenInSupabase),
        mailFaalt: true,
      });
      // Al vóór het antwoord in Supabase, niet pas erna.
      expect(naAntwoord).toEqual([]);
      expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(true);
      expect(resultaat.status).toBe("ok-zonder-bevestiging");
      expect(resultaat.bericht).toContain("niet opnieuw te versturen");
      expect(
        fout.mock.calls.some(([bericht]) =>
          String(bericht).includes("staat alleen in Supabase"),
        ),
      ).toBe(true);
      // Niet op schijf: een synchronisatie kan niets inhalen, maar moet
      // wel meteen het alarm zetten.
      expect(naFout).not.toHaveBeenCalled();
      expect(naAlleenInSupabase).toHaveBeenCalledOnce();
    });

    it("telt een aanvraag alleen in Supabase met mislukte mail, niet die op schijf", async () => {
      stil();
      const nep = nepSupabase();
      // Op schijf, met markering: heeft zijn eigen signaal.
      const schijf = schijfOpslag(map);
      const plek = await schijf.bewaar(invoer(ID2));
      await schijf.markeerMailMislukt(plek);
      // Alleen in Supabase, mail mislukt (het noodgeval).
      await supabaseKopie(nep.opslag).zet(invoer(ID), {
        mailMislukt: true,
        opSchijf: false,
      });
      const resultaat = await synchroniseer(map, nep.opslag, NU);
      expect(resultaat.mailMisluktAlleenInSupabase).toBe(1);
      expect(nep.aanvragen.get(ID2)?.mailMislukt).toBe(true);
      await synchroniseerMetStatus(map, nep.opslag, { nu: () => NU });
      const opslag = metSupabaseStatus(schijf, map, () => NU);
      // Afgehandeld (mail_mislukt uit): geen aantal meer.
      const rij = nep.aanvragen.get(ID);
      if (rij) rij.mailMislukt = false;
      await synchroniseerMetStatus(map, nep.opslag, { nu: () => NU });
      expect(await opslag.supabaseProbleem?.(NU)).toBeUndefined();
    });

    it("geeft de foutmelding als ook Supabase faalt", async () => {
      stil();
      const { resultaat } = await verwerk({
        opslag: kapotteSchijf(),
        kopie: supabaseKopie(
          nepSupabase({
            zet: async () => {
              throw new Error("weg");
            },
          }).opslag,
        ),
        mailFaalt: true,
      });
      expect(resultaat.status).toBe("fout");
    });

    it("geeft de foutmelding als Supabase te lang duurt", async () => {
      stil();
      const { resultaat } = await verwerk({
        opslag: kapotteSchijf(),
        kopie: supabaseKopie(
          nepSupabase({ zet: () => new Promise(() => {}) }).opslag,
        ),
        mailFaalt: true,
        kopieWachttijdMs: 20,
      });
      expect(resultaat.status).toBe("fout");
    });
  });

  it("zet een verdachte aanvraag na het antwoord als verdacht in Supabase", async () => {
    const nep = nepSupabase();
    const naAntwoord: (() => Promise<void>)[] = [];
    vi.spyOn(console, "info").mockImplementation(() => {});
    const resultaat = await verwerkAanvraag(
      // In een halve seconde ingevuld: te snel, dus verdacht.
      {
        velden: { ...velden, invulduur: "500" },
        bestanden: [],
        ip: undefined,
      },
      {
        opslag: schijfOpslag(map),
        transport: geheugenTransport(),
        limiter: maakRateLimiter({ max: 5, vensterMs: 60_000 }),
        nu: NU,
        maakId: () => ID,
        kopie: supabaseKopie(nep.opslag),
        naAntwoord: (werk) => {
          naAntwoord.push(werk);
        },
      },
    );
    expect(resultaat.status).toBe("ok");
    await Promise.all(naAntwoord.map((werk) => werk()));
    expect(nep.aanvragen.get(ID)?.aanvraag.verdacht).toBe(true);
  });
});

describe("synchroniseer", () => {
  it("zet gemiste aanvragen (ook verdachte, met mislukte mail) alsnog in Supabase", async () => {
    stil();
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(ID));
    await schijf.markeerMailMislukt(plek);
    await schijf.bewaar(invoer(ID2, { verdacht: true, bijlagen: [] }));
    const nep = nepSupabase();

    expect(await synchroniseer(map, nep.opslag, NU)).toEqual({
      aantal: 2,
      toegevoegd: 2,
      overgeslagen: 0,
      mislukt: [],
      mailMisluktAlleenInSupabase: 0,
    });
    expect(nep.aanvragen.get(ID)).toMatchObject({
      mailMislukt: true,
      aanvraag: { verdacht: false, inhoud: [new Uint8Array([1, 2, 3])] },
    });
    expect(nep.aanvragen.get(ID2)?.aanvraag.verdacht).toBe(true);

    // Nog een keer: niets nieuws, en geen zinloze markering.
    nep.markeringen.length = 0;
    expect(await synchroniseer(map, nep.opslag, NU)).toEqual({
      aantal: 2,
      toegevoegd: 0,
      overgeslagen: 0,
      mislukt: [],
      mailMisluktAlleenInSupabase: 0,
    });
    expect(nep.markeringen).toEqual([]);
  });

  it("zet een later mislukte mail ook bij een aanvraag die er al staat", async () => {
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(ID));
    const nep = nepSupabase();
    await synchroniseer(map, nep.opslag, NU);
    await schijf.markeerMailMislukt(plek);
    await synchroniseer(map, nep.opslag, NU);
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(true);
  });

  it("markeert niet opnieuw als een beheerder de mail al afhandelde", async () => {
    const schijf = schijfOpslag(map);
    const plek = await schijf.bewaar(invoer(ID));
    await schijf.markeerMailMislukt(plek);
    const nep = nepSupabase();
    await synchroniseer(map, nep.opslag, NU);
    // Afgehandeld in het dashboard; de markering op schijf staat er nog.
    nep.afgehandeld.add(ID);
    const rij = nep.aanvragen.get(ID);
    if (rij) rij.mailMislukt = false;
    nep.markeringen.length = 0;
    await synchroniseer(map, nep.opslag, NU);
    expect(nep.markeringen).toEqual([]);
    expect(nep.aanvragen.get(ID)?.mailMislukt).toBe(false);
  });

  it("zet een in Supabase verwijderde aanvraag niet terug", async () => {
    await schijfOpslag(map).bewaar(invoer(ID));
    const nep = nepSupabase();
    nep.verwijderd.add(ID);
    expect(await synchroniseer(map, nep.opslag, NU)).toEqual({
      aantal: 1,
      toegevoegd: 0,
      overgeslagen: 1,
      mislukt: [],
      mailMisluktAlleenInSupabase: 0,
    });
    expect(nep.aanvragen.size).toBe(0);
  });

  it("laat een fout bij één aanvraag de rest niet tegenhouden", async () => {
    stil();
    const schijf = schijfOpslag(map);
    await schijf.bewaar(invoer(ID));
    const kapot = await schijf.bewaar(invoer(ID2));
    await writeFile(path.join(kapot, "aanvraag.json"), "{ kapot");
    const ander = await schijf.bewaar(invoer(ID3));
    // Een record dat bij een ander nummer hoort.
    const record = JSON.parse(
      await readFile(path.join(ander, "aanvraag.json"), "utf8"),
    );
    await writeFile(
      path.join(ander, "aanvraag.json"),
      JSON.stringify({ ...record, id: ID }),
    );
    const nep = nepSupabase();
    const resultaat = await synchroniseer(map, nep.opslag, NU);
    expect(resultaat.toegevoegd).toBe(1);
    expect(resultaat.mislukt.map((item) => item.id).sort()).toEqual(
      [ID2, ID3].sort(),
    );
    expect([...nep.aanvragen.keys()]).toEqual([ID]);
  });

  it("slaat aanvragen na de exacte bewaartermijn en tijdelijke mappen over", async () => {
    const schijf = schijfOpslag(map);
    // Ontvangen op 1 juni 2025 om 09:00: verlopen op 1 juni 2026 om 09:00.
    await schijf.bewaar(
      invoer(ID, { ontvangen: new Date("2025-06-01T09:00:00Z") }),
    );
    await mkdir(path.join(map, "aanvragen", `.tmp-2026-06-01-${ID2}`));
    expect(
      (await aanvragenOpSchijf(map, new Date("2026-06-01T08:59:59Z"))).map(
        (item) => item.id,
      ),
    ).toEqual([ID]);
    expect(
      await aanvragenOpSchijf(map, new Date("2026-06-01T09:00:00Z")),
    ).toEqual([]);
  });

  it("controleert de bereikbaarheid, ook zonder aanvragen", async () => {
    const nep = nepSupabase();
    nep.zetOnbereikbaar(new Error("fetch failed"));
    await expect(synchroniseer(map, nep.opslag, NU)).rejects.toThrow(
      /fetch failed/,
    );
  });
});

describe("synchroniseerMetStatus", () => {
  it("laat een status achter, en bewaart bij een fout wanneer het laatst lukte", async () => {
    stil();
    await schijfOpslag(map).bewaar(invoer(ID));
    const nep = nepSupabase();
    expect(
      await synchroniseerMetStatus(map, nep.opslag, { nu: () => NU }),
    ).toEqual({
      soort: "klaar",
      resultaat: {
        aantal: 1,
        toegevoegd: 1,
        overgeslagen: 0,
        mislukt: [],
        mailMisluktAlleenInSupabase: 0,
      },
    });
    expect(await leesSyncStatus(map)).toEqual({
      versie: 1,
      tijd: NU.toISOString(),
      gelukt: true,
      laatstGelukt: NU.toISOString(),
      aantal: 1,
      toegevoegd: 1,
      overgeslagen: 0,
      mislukt: [],
      mailMisluktAlleenInSupabase: 0,
    });

    const later = new Date(NU.getTime() + 10 * 60 * 1000);
    nep.zetOnbereikbaar(new Error("fetch failed"));
    expect(
      await synchroniseerMetStatus(map, nep.opslag, { nu: () => later }),
    ).toEqual({ soort: "mislukt", fout: "fetch failed" });
    expect(await leesSyncStatus(map)).toMatchObject({
      tijd: later.toISOString(),
      gelukt: false,
      fout: "fetch failed",
      laatstGelukt: NU.toISOString(),
    });
  });

  it("loopt niet als een ander bezig is", async () => {
    stil();
    await writeFile(
      path.join(map, ".supabase-sync.lock"),
      JSON.stringify({
        token: "ander",
        host: "andere-host",
        pid: 1,
        sinds: new Date().toISOString(),
      }),
    );
    expect(await synchroniseerMetStatus(map, nepSupabase().opslag)).toEqual({
      soort: "bezet",
    });
  });

  it("deelt binnen het proces één lopende synchronisatie", async () => {
    stil();
    const nep = nepSupabase();
    const bekend = vi.spyOn(nep.opslag, "bekend");
    const [een, twee] = [
      synchroniseerNu(map, nep.opslag),
      synchroniseerNu(map, nep.opslag),
    ];
    expect(een).toBe(twee);
    await een;
    expect(bekend).toHaveBeenCalledOnce();
  });

  it("houdt de starttijd van het proces op één plek bij", () => {
    expect(procesGestart()).toBe(procesGestart());
    expect(procesGestart().getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe("beoordeelSyncStatus", () => {
  const opgestart = new Date(NU.getTime() - 60 * 60 * 1000);
  const vijfMinutenGeleden = new Date(
    NU.getTime() - 5 * 60 * 1000,
  ).toISOString();
  const goed: SyncStatus = {
    versie: 1,
    tijd: vijfMinutenGeleden,
    gelukt: true,
    laatstGelukt: vijfMinutenGeleden,
    aantal: 3,
    toegevoegd: 0,
    overgeslagen: 0,
    mislukt: [],
    mailMisluktAlleenInSupabase: 0,
  };

  it("is tevreden met een verse, gelukte synchronisatie", () => {
    expect(beoordeelSyncStatus(goed, { nu: NU, opgestart })).toBeUndefined();
  });

  it("vraagt aandacht voor een mislukte mail die alleen in Supabase staat, ook net na het starten", () => {
    expect(
      beoordeelSyncStatus(
        { ...goed, mailMisluktAlleenInSupabase: 1 },
        { nu: NU, opgestart: NU },
      ),
    ).toMatch(/alleen in Supabase.*markeer_mail_afgehandeld/);
  });

  it("geeft geen alarm bij één mislukte run, wel als het al 30 minuten niet lukt", () => {
    const mislukt = { ...goed, gelukt: false, fout: "fetch failed" };
    expect(beoordeelSyncStatus(mislukt, { nu: NU, opgestart })).toBeUndefined();
    const lang = {
      ...mislukt,
      laatstGelukt: new Date(
        NU.getTime() - gezondheidsGrenzen.geenSuccesMs - 1000,
      ).toISOString(),
    };
    expect(beoordeelSyncStatus(lang, { nu: NU, opgestart })).toMatch(
      /laatste gelukte synchronisatie.*fetch failed/,
    );
  });

  it("vraagt aandacht als een aanvraag na een tijd nog niet in Supabase staat", () => {
    const oud = new Date(
      NU.getTime() - gezondheidsGrenzen.achterstandMs - 1000,
    ).toISOString();
    const vers = new Date(NU.getTime() - 60 * 1000).toISOString();
    expect(
      beoordeelSyncStatus(
        { ...goed, mislukt: [{ id: ID, ontvangen: vers }] },
        { nu: NU, opgestart },
      ),
    ).toBeUndefined();
    expect(
      beoordeelSyncStatus(
        { ...goed, mislukt: [{ id: ID, ontvangen: oud }] },
        { nu: NU, opgestart },
      ),
    ).toContain(ID);
  });

  it("geeft net na het starten nog geen alarm", () => {
    const oud = {
      ...goed,
      laatstGelukt: new Date(NU.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    };
    expect(beoordeelSyncStatus(oud, { nu: NU, opgestart })).toMatch(
      /laatste gelukte/,
    );
    expect(beoordeelSyncStatus(undefined, { nu: NU, opgestart })).toMatch(
      /nog geen synchronisatie gelukt/,
    );
    expect(beoordeelSyncStatus(oud, { nu: NU, opgestart: NU })).toBeUndefined();
    expect(
      beoordeelSyncStatus(undefined, { nu: NU, opgestart: NU }),
    ).toBeUndefined();
  });
});

describe("gezondheid met Supabase", () => {
  it("vraagt aandacht bij een probleem met Supabase, zonder details te tonen", async () => {
    const waarschuwing = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => "Supabase: onbereikbaar",
      }),
    ).toEqual({ http: 503, body: { status: "aandacht" } });
    expect(waarschuwing).toHaveBeenCalledWith(
      "Gezondheid: Supabase: onbereikbaar",
    );
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => undefined,
      }),
    ).toEqual({ http: 200, body: { status: "ok" } });
  });

  it("vraagt aandacht als de status niet te lezen is", async () => {
    stil();
    expect(
      await gezondheid({
        telMailMislukt: async () => 0,
        supabaseProbleem: async () => {
          throw new Error("kapot");
        },
      }),
    ).toEqual({ http: 503, body: { status: "aandacht" } });
  });

  it("leest de status uit DATA_DIR", async () => {
    stil();
    const opslag = metSupabaseStatus(
      schijfOpslag(map),
      map,
      () => new Date(NU.getTime() - 60 * 60 * 1000),
    );
    // Nog geen status, lang na het starten: aandacht.
    expect((await gezondheid(opslag, NU)).http).toBe(503);
    await schrijfSyncStatus(map, {
      versie: 1,
      tijd: NU.toISOString(),
      gelukt: true,
      laatstGelukt: NU.toISOString(),
      aantal: 0,
      toegevoegd: 0,
      overgeslagen: 0,
      mislukt: [],
      mailMisluktAlleenInSupabase: 0,
    });
    expect((await gezondheid(opslag, NU)).http).toBe(200);
    await writeFile(path.join(map, "supabase-sync.json"), "{ kapot");
    expect((await gezondheid(opslag, NU)).http).toBe(503);
  });
});

describe("kiesOpslag en kiesKopie", () => {
  const supabase = {
    SUPABASE_URL: "http://127.0.0.1:54321",
    // Geen echte sleutel: de client maakt pas bij een verzoek verbinding.
    SUPABASE_SECRET_KEY: "nep-geheime-sleutel",
  };

  it("kiest schijf met Supabase-status, en een kopie, als beide zijn ingesteld", () => {
    expect(
      kiesOpslag({ DATA_DIR: map, ...supabase }).supabaseProbleem,
    ).toBeTypeOf("function");
    expect(kiesKopie({ DATA_DIR: map, ...supabase })).toBeDefined();
  });

  it("kiest alleen de schijf zonder Supabase, en zegt dat één keer", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const opslag = kiesOpslag({ DATA_DIR: map });
    kiesOpslag({ DATA_DIR: map });
    expect(opslag.supabaseProbleem).toBeUndefined();
    expect(kiesKopie({ DATA_DIR: map })).toBeUndefined();
    expect(
      info.mock.calls.filter(([bericht]) =>
        String(bericht).includes("Supabase is niet ingesteld"),
      ),
    ).toHaveLength(1);
    expect(await opslag.bewaar(invoer(ID))).toContain(ID);
    // Zonder Supabase geen aandacht om die reden.
    expect(await gezondheid(opslag, NU)).toEqual({
      http: 200,
      body: { status: "ok" },
    });
  });

  it("houdt het gedrag zonder DATA_DIR, ook met Supabase (en dan geen kopie)", async () => {
    stil();
    await expect(
      kiesOpslag({ NODE_ENV: "production", ...supabase }).bewaar(invoer(ID)),
    ).rejects.toThrow(/DATA_DIR ontbreekt/);
    expect(await kiesOpslag({ NODE_ENV: "test" }).bewaar(invoer(ID))).toBe(
      "niet bewaard",
    );
    expect(kiesKopie({ ...supabase })).toBeUndefined();
  });
});
