/**
 * De CSV-export (src/lib/beheer/csv.ts): aanhalen, formule-injectie (ook
 * na witruimte), BOM, puntkomma's, de inhoud zonder persoonsgegevens, hele
 * werkuren en een volgorde die niets over de ontvangst zegt.
 */
import { describe, expect, it } from "vitest";

import type { AanvraagCijfer } from "@/lib/beheer/cijfers";
import {
  bom,
  csvCel,
  exportBestandsnaam,
  exportCsv,
  maakCsv,
  sorteerExportRegels,
} from "@/lib/beheer/csv";

describe("csvCel", () => {
  it("laat gewone tekst en getallen staan", () => {
    expect(csvCel("Gevelreclame & lichtreclame")).toBe(
      "Gevelreclame & lichtreclame",
    );
    expect(csvCel(12)).toBe("12");
    expect(csvCel(null)).toBe("");
    expect(csvCel("3,5")).toBe("3,5");
  });

  it("haalt aan bij puntkomma, aanhalingsteken en regeleinde", () => {
    expect(csvCel("a;b")).toBe('"a;b"');
    expect(csvCel('zeg "hoi"')).toBe('"zeg ""hoi"""');
    expect(csvCel("regel\nregel")).toBe('"regel\nregel"');
  });

  it.each([
    ["=1+1", "'=1+1"],
    ["+31 6 1234", "'+31 6 1234"],
    ["-2", "'-2"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=1", "'\t=1"],
  ])("neutraliseert een formule: %j", (invoer, uitvoer) => {
    expect(csvCel(invoer)).toBe(uitvoer);
  });

  it.each([
    [" =1+1", "' =1+1"],
    ["   -2", "'   -2"],
    ["\u00a0=HYPERLINK(1)", "'\u00a0=HYPERLINK(1)"],
    ["\u2007+1", "'\u2007+1"],
    ["\u3000@SUM(A1)", "'\u3000@SUM(A1)"],
    ["\u200b=1", "'\u200b=1"],
    ["\ufeff=1", "'\ufeff=1"],
    ["＝1+1", "'＝1+1"],
  ])("neutraliseert een formule na witruimte: %j", (invoer, uitvoer) => {
    expect(csvCel(invoer)).toBe(uitvoer);
  });

  it("laat tekst met witruimte maar zonder formule staan", () => {
    expect(csvCel(" tekst")).toBe(" tekst");
    expect(csvCel("\u00a0a=b")).toBe("\u00a0a=b");
    expect(csvCel("a-b")).toBe("a-b");
  });

  it("neutraliseert eerst en haalt daarna aan", () => {
    expect(csvCel('=HYPERLINK("x";"y")')).toBe(`"'=HYPERLINK(""x"";""y"")"`);
    expect(csvCel("\r=1")).toBe(`"'\r=1"`);
  });
});

describe("maakCsv", () => {
  it("begint met een BOM, scheidt met puntkomma en eindigt met CRLF", () => {
    const tekst = maakCsv([
      ["a", "b"],
      ["=c", "d;e"],
    ]);
    expect(tekst.startsWith(bom)).toBe(true);
    expect(tekst).toBe(`${bom}a;b\r\n'=c;"d;e"\r\n`);
  });
});

describe("exportCsv", () => {
  const regels: AanvraagCijfer[] = [
    {
      maand: "2026-11",
      categorie: "voertuigreclame",
      dienst: "autobelettering",
      groteKlus: true,
      status: "gewonnen",
      reactie: { soort: "op-tijd", werktijdMs: 3.5 * 60 * 60 * 1000 },
    },
    {
      maand: "2026-12",
      categorie: "gevelreclame",
      dienst: null,
      groteKlus: false,
      status: "nieuw",
      reactie: { soort: "binnen-termijn", werktijdMs: null },
    },
  ];

  it("geeft per aanvraag maand, dienst, grote klus, status en reactietijd", () => {
    const regelsTekst = exportCsv(regels).slice(1).split("\r\n");
    expect(regelsTekst).toEqual([
      "Maand;Categorie;Dienst;Grote klus;Status;Reactie;Reactietijd (werkuren)",
      "2026-11;Voertuigreclame & carwrapping;Autobelettering & vlootbelettering;ja;Gewonnen;binnen 24 uur;4",
      "2026-12;Gevelreclame & lichtreclame;;nee;Nieuw;nog binnen de termijn;",
      "",
    ]);
  });

  it("sorteert op maand, categorie en dienst, niet op ontvangst", () => {
    const uur = 60 * 60 * 1000;
    const regel = (
      maand: string,
      categorie: string,
      dienst: string | null,
      werkuren: number | null = null,
    ): AanvraagCijfer => ({
      maand,
      categorie,
      dienst,
      groteKlus: false,
      status: "nieuw",
      reactie:
        werkuren === null
          ? { soort: "binnen-termijn", werktijdMs: null }
          : { soort: "op-tijd", werktijdMs: werkuren * uur },
    });
    // In volgorde van ontvangst.
    const ontvangen = [
      regel("2026-12", "gevelreclame", "lichtbakken"),
      regel("2026-11", "interieur", "fotobehang", 5),
      regel("2026-11", "voertuigreclame", "carwrapping", 2),
      regel("2026-11", "voertuigreclame", "autobelettering", 9),
      regel("2026-11", "voertuigreclame", "autobelettering", 1),
      regel("2026-11", "voertuigreclame", null),
    ];
    const volgorde = sorteerExportRegels(ontvangen).map(
      (r) =>
        `${r.maand} ${r.categorie}/${r.dienst ?? "-"} ${r.reactie.werktijdMs ?? ""}`,
    );
    expect(volgorde).toEqual([
      "2026-11 voertuigreclame/- ",
      `2026-11 voertuigreclame/autobelettering ${1 * uur}`,
      `2026-11 voertuigreclame/autobelettering ${9 * uur}`,
      `2026-11 voertuigreclame/carwrapping ${2 * uur}`,
      `2026-11 interieur/fotobehang ${5 * uur}`,
      "2026-12 gevelreclame/lichtbakken ",
    ]);
    // Een andere volgorde van ontvangst geeft hetzelfde bestand.
    expect(exportCsv([...ontvangen].reverse())).toBe(exportCsv(ontvangen));
  });

  it("noemt het bestand naar de periode", () => {
    expect(exportBestandsnaam("2026-01", "2026-12")).toBe(
      "aanvragen-2026-01-tot-2026-12.csv",
    );
  });
});
