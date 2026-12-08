/**
 * Maandcijfers langer bewaren (src/lib/beheer/maandcijfers.ts en
 * overzicht.ts): welke maanden worden vastgelegd, de rij heen en terug, het
 * samenvoegen met live cijfers, en het vastleggen met dezelfde berekening.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { MaandCijfer } from "@/lib/beheer/cijfers";
import {
  eersteLiveMaand,
  klikRijenUit,
  legMaandcijfersVast,
  naarMaandcijferRij,
  splitsPeriode,
  uitMaandcijferRij,
  vastTeLeggen,
  type MaandcijferRij,
} from "@/lib/beheer/maandcijfers";
import { startMaandcijfers } from "@/lib/beheer/maandcijfers-taak";
import { combineerOverzicht } from "@/lib/beheer/overzicht";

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
    expect(uitMaandcijferRij(rij)).toEqual({
      maand,
      klikken: { maand: "2026-11", whatsapp: 3, telefoon: 4 },
    });
    expect(klikRijenUit([rij])).toEqual([
      { dag: "2026-11-01", soort: "whatsapp", plek: "kop", aantal: 3 },
      { dag: "2026-11-01", soort: "telefoon", plek: "footer", aantal: 4 },
    ]);
  });

  it("maakt van een onbekende plek 'onbekend'", () => {
    const rij = {
      ...naarMaandcijferRij(maand, []),
      klikken: { whatsapp: { verdwenen: 2 } },
    } satisfies MaandcijferRij;
    expect(klikRijenUit([rij])[0]?.plek).toBe("onbekend");
  });
});

describe("combineerOverzicht", () => {
  const opgeslagen = [
    naarMaandcijferRij({ ...maand, maand: "2025-11" }, [
      { dag: "2025-11-02", soort: "whatsapp", plek: "kop", aantal: 5 },
    ]),
  ];

  it("toont oude maanden uit maandcijfers, nieuwe live, en wat ontbreekt", () => {
    const overzicht = combineerOverzicht({
      periode: { van: "2025-11", tot: "2026-01" },
      nu,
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
        klikken: [
          { dag: "2026-01-05", soort: "telefoon", plek: "kop", aantal: 2 },
        ],
      },
      opgeslagen,
    });
    expect(overzicht.maanden.map((regel) => [regel.maand, regel.bron])).toEqual(
      [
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
    expect(overzicht.klikken.maanden).toEqual([
      { maand: "2025-11", whatsapp: 5, telefoon: 0 },
      { maand: "2025-12", whatsapp: 0, telefoon: 0 },
      { maand: "2026-01", whatsapp: 0, telefoon: 2 },
    ]);
  });

  it("telt een maand die live is niet ook nog uit maandcijfers", () => {
    const overzicht = combineerOverzicht({
      periode: { van: "2025-11", tot: "2025-11" },
      nu,
      live: {
        periode: { van: "2025-11", tot: "2025-11" },
        aanvragen: [],
        reacties: [],
        klikken: [],
      },
      opgeslagen,
    });
    expect(overzicht.maanden[0]?.bron).toBe("live");
    expect(overzicht.klikken.totaal).toEqual({ whatsapp: 0, telefoon: 0 });
  });
});

describe("legMaandcijfersVast", () => {
  function nepClient(upsertFout: { message: string } | null = null) {
    const upsert = vi.fn(async () => ({ error: upsertFout }));
    const bouwer = (tabel: string): unknown =>
      new Proxy(
        {},
        {
          get(_doel, naam) {
            if (naam === "upsert") return upsert;
            if (naam === "then") {
              const data =
                tabel === "aanvragen"
                  ? [
                      {
                        id: "a",
                        ontvangen: "2026-11-10T10:00:00Z",
                        status: "nieuw",
                        verdacht: false,
                        grote_klus: false,
                        categorie: "raamfolie",
                        dienst: null,
                      },
                    ]
                  : [];
              return (klaar: (waarde: unknown) => void) =>
                klaar({ data, error: null });
            }
            return () => bouwer(tabel);
          },
        },
      );
    return { client: { from: vi.fn(bouwer) }, upsert };
  }

  it("legt de maanden vast met dezelfde berekening, als upsert op de maand", async () => {
    const { client, upsert } = nepClient();
    const uitkomst = await legMaandcijfersVast(
      client as unknown as SupabaseClient,
      nu,
    );
    expect(uitkomst).toEqual({
      soort: "gelukt",
      maanden: [
        "2026-01",
        "2026-02",
        "2026-03",
        "2026-04",
        "2026-05",
        "2026-06",
        "2026-07",
        "2026-08",
        "2026-09",
        "2026-10",
        "2026-11",
      ],
    });
    const [rijen, opties] = upsert.mock.calls[0] as unknown as [
      MaandcijferRij[],
      unknown,
    ];
    expect(opties).toEqual({ onConflict: "maand" });
    expect(rijen).toHaveLength(11);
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

  it("meldt een fout bij het schrijven, zonder te gooien", async () => {
    const { client } = nepClient({ message: "geen recht" });
    expect(
      await legMaandcijfersVast(client as unknown as SupabaseClient, nu),
    ).toEqual({
      soort: "mislukt",
      fout: "geen recht",
    });
  });
});

describe("de dagelijkse taak", () => {
  it("start niets zonder Supabase", () => {
    expect(startMaandcijfers({})).toBe(false);
  });
});
