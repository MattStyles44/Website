/**
 * Maandcijfers langer bewaren (src/lib/beheer/maandcijfers.ts en
 * overzicht.ts): welke maanden worden vastgelegd (pas vanaf de eerste
 * aanvraag of klik), de rij heen en terug, het samenvoegen met live cijfers
 * en klikken, "geen gegevens" vóór de start, en het vastleggen met dezelfde
 * berekening.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { maandReeksNaam, type MaandCijfer } from "@/lib/beheer/cijfers";
import {
  eersteLiveMaand,
  haalStartMaand,
  legMaandcijfersVast,
  maandenVanaf,
  naarMaandcijferRij,
  splitsPeriode,
  uitMaandcijferRij,
  vastTeLeggen,
  vroegsteMaand,
  type MaandcijferRij,
} from "@/lib/beheer/maandcijfers";
import { startMaandcijfers } from "@/lib/beheer/maandcijfers-taak";
import {
  combineerOverzicht,
  groepeerMaanden,
  voorStart,
} from "@/lib/beheer/overzicht";

const nu = new Date("2026-12-08T12:00:00Z");

const maand: MaandCijfer = {
  maand: "2026-11",
  lopend: false,
  aanvragen: 18,
  groteKlussen: 4,
  spam: 2,
  gewonnen: 3,
  verloren: 1,
  open: 14,
  reactieOpTijd: 15,
  reactieBeoordeeld: 17,
  perCategorie: { voertuigreclame: 10, gevelreclame: 8 },
};

describe("welke maanden", () => {
  it("legt de afgesloten maanden vast waarvan alle aanvragen er nog zijn", () => {
    expect(eersteLiveMaand(nu)).toBe("2026-01");
    expect(vastTeLeggen(nu)).toEqual({ van: "2026-01", tot: "2026-11" });
    // Begin januari, Nederlandse tijd: december is net afgesloten.
    expect(vastTeLeggen(new Date("2026-12-31T23:30:00Z"))).toEqual({
      van: "2026-02",
      tot: "2026-12",
    });
  });

  it("splitst een periode in vastgelegd (oud) en live", () => {
    expect(splitsPeriode({ van: "2025-06", tot: "2026-12" }, nu)).toEqual({
      oud: { van: "2025-06", tot: "2025-12" },
      live: { van: "2026-01", tot: "2026-12" },
    });
    expect(splitsPeriode({ van: "2026-03", tot: "2026-05" }, nu)).toEqual({
      live: { van: "2026-03", tot: "2026-05" },
    });
    expect(splitsPeriode({ van: "2025-01", tot: "2025-04" }, nu)).toEqual({
      oud: { van: "2025-01", tot: "2025-04" },
    });
  });
});

describe("de rij", () => {
  const klikken = [
    { dag: "2026-11-03", soort: "whatsapp", plek: "kop", aantal: 2 },
    { dag: "2026-11-20", soort: "whatsapp", plek: "kop", aantal: 1 },
    { dag: "2026-11-20", soort: "telefoon", plek: "footer", aantal: 4 },
    { dag: "2026-10-31", soort: "telefoon", plek: "footer", aantal: 9 },
  ] as const;

  it("zet een maand om naar een rij zonder persoonsgegevens, en terug", () => {
    const rij = naarMaandcijferRij(maand, klikken);
    expect(rij).toEqual({
      maand: "2026-11-01",
      aanvragen: 18,
      grote_klussen: 4,
      spam: 2,
      gewonnen: 3,
      verloren: 1,
      open: 14,
      reactie_op_tijd: 15,
      reactie_beoordeeld: 17,
      per_categorie: { voertuigreclame: 10, gevelreclame: 8 },
      klikken: { whatsapp: { kop: 3 }, telefoon: { footer: 4 } },
    });
    expect(uitMaandcijferRij(rij)).toEqual(maand);
  });
});

describe("het begin van de cijfers", () => {
  it("is de vroegste maand van eerste aanvraag, klik of vastgelegde maand", () => {
    expect(vroegsteMaand({})).toBeUndefined();
    expect(
      vroegsteMaand({
        // 1 februari 0:30 in Nederland is nog 31 januari in UTC.
        ontvangen: "2026-01-31T23:30:00Z",
        dag: "2026-03-04",
      }),
    ).toBe("2026-02");
    expect(
      vroegsteMaand({
        ontvangen: "2026-05-01T10:00:00Z",
        dag: "2026-03-04",
        maand: "2025-11-01",
      }),
    ).toBe("2025-11");
  });

  it("legt alleen maanden vanaf het begin vast, zonder begin geen", () => {
    expect(maandenVanaf(["2026-01", "2026-02", "2026-03"], "2026-02")).toEqual([
      "2026-02",
      "2026-03",
    ]);
    expect(maandenVanaf(["2026-01"], undefined)).toEqual([]);
    expect(voorStart("2026-01", "2026-02")).toBe(true);
    expect(voorStart("2026-02", "2026-02")).toBe(false);
    expect(voorStart("2026-02", undefined)).toBe(true);
  });
});

describe("combineerOverzicht", () => {
  const opgeslagen = [
    naarMaandcijferRij({ ...maand, maand: "2025-11" }, [
      { dag: "2025-11-02", soort: "whatsapp", plek: "kop", aantal: 5 },
    ]),
  ];

  it("toont een afgesloten maand met een verwijdering uit maandcijfers, ook binnen de termijn", () => {
    const live = {
      periode: { van: "2026-10", tot: "2026-12" },
      aanvragen: [
        {
          id: "b",
          ontvangen: "2026-11-10T10:00:00Z",
          status: "nieuw" as const,
          verdacht: false,
          grote_klus: false,
          categorie: "voertuigreclame",
          dienst: null,
        },
      ],
      reacties: [],
    };
    const rijen = [
      // November: er is op verzoek verwijderd (bevroren).
      {
        ...naarMaandcijferRij({ ...maand, maand: "2026-11" }, []),
        bevroren: "2026-12-01T10:00:00Z",
      },
      // Oktober: vastgelegd, niets verwijderd: blijft live.
      naarMaandcijferRij({ ...maand, maand: "2026-10", aanvragen: 99 }, []),
      // December loopt nog: altijd live, ook als bevroren.
      {
        ...naarMaandcijferRij({ ...maand, maand: "2026-12" }, []),
        bevroren: "2026-12-05T10:00:00Z",
      },
    ];
    const overzicht = combineerOverzicht({
      periode: { van: "2026-10", tot: "2026-12" },
      nu,
      start: "2026-01",
      live,
      opgeslagen: rijen,
      klikken: [],
    });
    expect(
      overzicht.maanden.map((regel) => [
        regel.maand,
        regel.bron,
        regel.cijfer?.aanvragen,
      ]),
    ).toEqual([
      ["2026-10", "live", 0],
      ["2026-11", "vastgelegd", 18],
      ["2026-12", "live", 0],
    ]);
    expect(overzicht.totaal.aanvragen).toBe(18);
  });

  it("toont oude maanden uit maandcijfers, nieuwe live, en wat ontbreekt", () => {
    const overzicht = combineerOverzicht({
      periode: { van: "2025-10", tot: "2026-01" },
      nu,
      start: "2025-11",
      live: {
        periode: { van: "2026-01", tot: "2026-01" },
        aanvragen: [
          {
            id: "a",
            ontvangen: "2026-01-10T10:00:00Z",
            status: "gewonnen",
            verdacht: false,
            grote_klus: true,
            categorie: "voertuigreclame",
            dienst: "autobelettering",
          },
        ],
        reacties: [],
      },
      opgeslagen,
      // Klikken voor alle maanden live uit klik_tellingen, niet uit de
      // kolom klikken van maandcijfers.
      klikken: [
        { dag: "2025-11-03", soort: "whatsapp", plek: "kop", aantal: 7 },
        { dag: "2026-01-05", soort: "telefoon", plek: "kop", aantal: 2 },
      ],
    });
    expect(overzicht.maanden.map((regel) => [regel.maand, regel.bron])).toEqual(
      [
        ["2025-10", "geen-gegevens"],
        ["2025-11", "vastgelegd"],
        ["2025-12", "ontbreekt"],
        ["2026-01", "live"],
      ],
    );
    expect(overzicht.totaal).toEqual({
      aanvragen: 19,
      groteKlussen: 5,
      spam: 2,
    });
    expect(overzicht.live?.cijfers.totaal.aanvragen).toBe(1);
    expect(overzicht.maanden[0]?.cijfer).toBeUndefined();
    expect(overzicht.start).toBe("2025-11");
    expect(overzicht.klikken.maanden).toEqual([
      { maand: "2025-10", whatsapp: 0, telefoon: 0 },
      { maand: "2025-11", whatsapp: 7, telefoon: 0 },
      { maand: "2025-12", whatsapp: 0, telefoon: 0 },
      { maand: "2026-01", whatsapp: 0, telefoon: 2 },
    ]);
  });

  it("telt een maand die live is niet ook nog uit maandcijfers", () => {
    const overzicht = combineerOverzicht({
      periode: { van: "2025-11", tot: "2025-11" },
      nu,
      start: "2025-11",
      live: {
        periode: { van: "2025-11", tot: "2025-11" },
        aanvragen: [],
        reacties: [],
      },
      opgeslagen,
      klikken: [],
    });
    expect(overzicht.maanden[0]?.bron).toBe("live");
    expect(overzicht.totaal.aanvragen).toBe(0);
    expect(overzicht.klikken.totaal).toEqual({ whatsapp: 0, telefoon: 0 });
  });

  it("toont maanden vóór de livegang als geen gegevens, niet als 0 onder het doel", () => {
    const overzicht = combineerOverzicht({
      periode: { van: "2026-09", tot: "2026-12" },
      nu,
      start: "2026-11",
      live: {
        periode: { van: "2026-09", tot: "2026-12" },
        aanvragen: [],
        reacties: [],
      },
      opgeslagen: [],
      klikken: [],
    });
    expect(overzicht.maanden.map((regel) => [regel.maand, regel.bron])).toEqual(
      [
        ["2026-09", "geen-gegevens"],
        ["2026-10", "geen-gegevens"],
        ["2026-11", "live"],
        ["2026-12", "live"],
      ],
    );
    // Zonder enige aanvraag of klik: alles zonder gegevens.
    const leeg = combineerOverzicht({
      periode: { van: "2026-12", tot: "2026-12" },
      nu,
      start: undefined,
      opgeslagen: [],
      klikken: [],
    });
    expect(leeg.maanden[0]?.bron).toBe("geen-gegevens");
  });
});

describe("maanden zonder gegevens samenvoegen", () => {
  it("voegt opeenvolgende maanden zonder gegevens samen, nieuwste eerst", () => {
    const maanden = [
      "2026-07",
      "2026-06",
      "2026-05",
      "2026-04",
      "2026-03",
      "2026-02",
      "2026-01",
    ];
    const start = "2026-06";
    expect(
      groepeerMaanden(
        maanden,
        (maand) => maand,
        (maand) => voorStart(maand, start),
      ),
    ).toEqual([
      { soort: "maand", item: "2026-07" },
      { soort: "maand", item: "2026-06" },
      { soort: "geen-gegevens", van: "2026-05", tot: "2026-01" },
    ]);
    // Een losse lege maand tussen gevulde maanden blijft een eigen groep.
    expect(
      groepeerMaanden(
        ["a", "", "b", "", ""],
        (item) => item,
        (item) => item === "",
      ).map((groep) => groep.soort),
    ).toEqual(["maand", "geen-gegevens", "maand", "geen-gegevens"]);
  });

  it("noemt een reeks maanden kort", () => {
    expect(maandReeksNaam("2026-05", "2026-01")).toBe("januari t/m mei 2026");
    expect(maandReeksNaam("2026-03", "2026-03")).toBe("maart 2026");
    expect(maandReeksNaam("2025-11", "2026-02")).toBe(
      "november 2025 t/m februari 2026",
    );
  });
});

describe("legMaandcijfersVast", () => {
  const aanvraag = {
    id: "a",
    ontvangen: "2026-11-10T10:00:00Z",
    status: "nieuw",
    verdacht: false,
    grote_klus: false,
    categorie: "raamfolie",
    dienst: null,
  };

  /** Een nep-client: per tabel vaste rijen, en een upsert om te bekijken. */
  function nepClient(
    tabellen: Record<string, unknown[]>,
    upsertFout: { message: string } | null = null,
  ) {
    const upsert = vi.fn(async () => ({ error: upsertFout }));
    const bouwer = (tabel: string): unknown =>
      new Proxy(
        {},
        {
          get(_doel, naam) {
            if (naam === "upsert") return upsert;
            if (naam === "then") {
              return (klaar: (waarde: unknown) => void) =>
                klaar({ data: tabellen[tabel] ?? [], error: null });
            }
            return () => bouwer(tabel);
          },
        },
      );
    // De vastlegging leest alles in één RPC (cijfer_gegevens).
    const rpc = vi.fn(async (functie: string) =>
      functie === "cijfer_gegevens"
        ? {
            data: {
              aanvragen: tabellen.aanvragen ?? [],
              reacties: tabellen.logboek ?? [],
              bijdragen: tabellen.verwijderde_bijdragen ?? [],
              klikken: tabellen.klik_tellingen ?? [],
            },
            error: null,
          }
        : { data: null, error: { message: "onbekend" } },
    );
    return { client: { from: vi.fn(bouwer), rpc }, upsert, rpc };
  }

  it("telt de bijdragen van verwijderde aanvragen mee, uit dezelfde momentopname", async () => {
    const { client, upsert, rpc } = nepClient({
      aanvragen: [aanvraag],
      verwijderde_bijdragen: [
        {
          maand: "2026-11-01",
          categorie: "raamfolie",
          dienst: null,
          status: "gewonnen",
          verdacht: false,
          grote_klus: true,
          reactie: "op-tijd",
          reactie_werktijd_minuten: 30,
        },
      ],
    });
    await legMaandcijfersVast(client as unknown as SupabaseClient, nu);
    expect(rpc).toHaveBeenCalledWith("cijfer_gegevens", {
      van: expect.stringMatching(/^\d{4}-\d{2}-01$/),
      tot: "2026-11-01",
      acties: ["klant_gecontacteerd"],
    });
    const [rijen] = upsert.mock.calls[0] as unknown as [MaandcijferRij[]];
    expect(rijen.at(-1)).toMatchObject({
      maand: "2026-11-01",
      aanvragen: 2,
      gewonnen: 1,
      grote_klussen: 1,
      reactie_op_tijd: 1,
      per_categorie: { raamfolie: 2 },
    });
  });

  it("meldt een onverwacht antwoord van de RPC als fout", async () => {
    const { client, upsert } = nepClient({
      aanvragen: [
        { id: "x", ontvangen: "2026-11-10T09:00:00Z", status: "kwijt" },
      ],
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await legMaandcijfersVast(client as unknown as SupabaseClient, nu),
    ).toMatchObject({ soort: "mislukt" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("legt de maanden vanaf de eerste klik vast, met dezelfde berekening, als upsert", async () => {
    const { client, upsert } = nepClient({
      aanvragen: [aanvraag],
      klik_tellingen: [
        { dag: "2026-09-14", soort: "whatsapp", plek: "kop", aantal: 1 },
      ],
    });
    const uitkomst = await legMaandcijfersVast(
      client as unknown as SupabaseClient,
      nu,
    );
    expect(uitkomst).toEqual({
      soort: "gelukt",
      maanden: ["2026-09", "2026-10", "2026-11"],
    });
    const [rijen, opties] = upsert.mock.calls[0] as unknown as [
      MaandcijferRij[],
      unknown,
    ];
    expect(opties).toEqual({ onConflict: "maand" });
    expect(rijen.map((rij) => rij.maand)).toEqual([
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
    ]);
    expect(rijen.at(-1)).toMatchObject({
      maand: "2026-11-01",
      aanvragen: 1,
      open: 1,
      per_categorie: { raamfolie: 1 },
      // Ontvangen op dinsdag 10 november, nooit gereageerd: te laat.
      reactie_op_tijd: 0,
      reactie_beoordeeld: 1,
    });
  });

  it("legt niets vast vóór de eerste aanvraag of klik (geen nullen)", async () => {
    const { client, upsert } = nepClient({});
    expect(
      await legMaandcijfersVast(client as unknown as SupabaseClient, nu),
    ).toEqual({ soort: "gelukt", maanden: [] });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("meldt een fout bij het schrijven, zonder te gooien", async () => {
    const { client } = nepClient(
      { aanvragen: [aanvraag] },
      {
        message: "geen recht",
      },
    );
    expect(
      await legMaandcijfersVast(client as unknown as SupabaseClient, nu),
    ).toEqual({
      soort: "mislukt",
      fout: "geen recht",
    });
  });

  it("vindt het begin van de cijfers in de drie tabellen", async () => {
    const { client } = nepClient({
      aanvragen: [{ ontvangen: "2026-04-02T08:00:00Z" }],
      klik_tellingen: [{ dag: "2026-05-01" }],
      maandcijfers: [{ maand: "2025-12-01" }],
    });
    expect(await haalStartMaand(client as unknown as SupabaseClient)).toEqual({
      soort: "gelukt",
      maand: "2025-12",
    });
  });
});

describe("de dagelijkse taak", () => {
  it("start niets zonder Supabase", () => {
    expect(startMaandcijfers({})).toBe(false);
  });
});
