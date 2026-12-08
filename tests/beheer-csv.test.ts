/**
 * De CSV-export (src/lib/beheer/csv.ts): aanhalen, formule-injectie, BOM,
 * puntkomma's en de inhoud zonder persoonsgegevens.
 */
import { describe, expect, it } from "vitest";

import type { AanvraagCijfer } from "@/lib/beheer/cijfers";
import {
  bom,
  csvCel,
  exportBestandsnaam,
  exportCsv,
  maakCsv,
  urenTekst,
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
      "2026-11;Voertuigreclame & carwrapping;Autobelettering & vlootbelettering;ja;Gewonnen;binnen 24 uur;3,5",
      "2026-12;Gevelreclame & lichtreclame;;nee;Nieuw;nog binnen de termijn;",
      "",
    ]);
  });

  it("formatteert uren met een komma", () => {
    expect(urenTekst(0)).toBe("0,0");
    expect(urenTekst(25 * 60 * 60 * 1000)).toBe("25,0");
  });

  it("noemt het bestand naar de periode", () => {
    expect(exportBestandsnaam("2026-01", "2026-12")).toBe(
      "aanvragen-2026-01-tot-2026-12.csv",
    );
  });
});
