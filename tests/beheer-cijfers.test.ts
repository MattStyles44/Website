/**
 * De rekenregels van /beheer/cijfers (src/lib/beheer/cijfers.ts): maanden in
 * Nederlandse tijd (ook rond jaargrens en zomertijd), werkdagen en de termijn
 * van 24 uur, mediaan, conversie, de periode uit de URL en de berekening
 * over rijen.
 */
import { describe, expect, it } from "vitest";

import {
  aandeel,
  amsterdamDatum,
  beoordeelReactie,
  berekenBijdrage,
  berekenCijfers,
  bijdrageVoorVerwijderen,
  berekenKlikken,
  conversie,
  doelPerMaand,
  eersteReacties,
  isWerkdag,
  kiesbareMaanden,
  leesPeriode,
  maandBegin,
  maandEinde,
  maandenTussen,
  maandNaam,
  maandPlus,
  maandVan,
  mediaan,
  periodeZoekParams,
  termijnEinde,
  vergelijkMetDoel,
  werktijdMs,
  type CijferAanvraag,
} from "@/lib/beheer/cijfers";

const uur = 60 * 60 * 1000;
const d = (iso: string) => new Date(iso);

describe("maanden in Nederlandse tijd", () => {
  it("deelt in op de Nederlandse kalender, rond de jaargrens", () => {
    expect(maandVan("2026-12-31T22:59:59Z")).toBe("2026-12");
    expect(maandVan("2026-12-31T23:00:00Z")).toBe("2027-01");
  });

  it("let op de zomertijd bij de maandgrens", () => {
    // 1 april 00:30 zomertijd is 31 maart 22:30 UTC.
    expect(maandVan("2026-03-31T21:59:00Z")).toBe("2026-03");
    expect(maandVan("2026-03-31T22:30:00Z")).toBe("2026-04");
    // 1 november 00:30 wintertijd is 31 oktober 23:30 UTC.
    expect(maandVan("2026-10-31T22:30:00Z")).toBe("2026-10");
    expect(maandVan("2026-10-31T23:30:00Z")).toBe("2026-11");
  });

  it("geeft begin en einde van een maand als moment", () => {
    expect(maandBegin("2026-04").toISOString()).toBe(
      "2026-03-31T22:00:00.000Z",
    );
    expect(maandBegin("2026-11").toISOString()).toBe(
      "2026-10-31T23:00:00.000Z",
    );
    expect(maandEinde("2026-12").toISOString()).toBe(
      "2026-12-31T23:00:00.000Z",
    );
    expect(maandBegin("2027-01").getTime()).toBe(
      maandEinde("2026-12").getTime(),
    );
  });

  it("telt maanden op en af over jaargrenzen", () => {
    expect(maandPlus("2026-01", -1)).toBe("2025-12");
    expect(maandPlus("2026-12", 1)).toBe("2027-01");
    expect(maandPlus("2026-12", -11)).toBe("2026-01");
    expect(maandPlus("2026-03", -27)).toBe("2023-12");
    expect(maandenTussen("2026-11", "2027-02")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(maandenTussen("2027-02", "2026-11")).toEqual([]);
  });

  it("noemt een maand in het Nederlands", () => {
    expect(maandNaam("2026-03")).toBe("maart 2026");
  });

  it("weet welke dagen werkdagen zijn", () => {
    expect(isWerkdag("2026-12-04")).toBe(true); // vrijdag
    expect(isWerkdag("2026-12-05")).toBe(false); // zaterdag
    expect(isWerkdag("2026-12-06")).toBe(false); // zondag
    expect(isWerkdag("2026-12-07")).toBe(true); // maandag
    expect(amsterdamDatum(d("2026-12-05T23:30:00Z"))).toBe("2026-12-06");
  });
});

describe("24 uur op werkdagen", () => {
  it("vrijdagavond ontvangen: maandagavond verstrijkt de termijn", () => {
    // Vrijdag 4 december 20:00 (19:00 UTC): vrijdag telt nog 4 uur.
    const ontvangen = d("2026-12-04T19:00:00Z");
    expect(termijnEinde(ontvangen).toISOString()).toBe(
      "2026-12-07T19:00:00.000Z",
    );
    expect(werktijdMs(ontvangen, d("2026-12-07T19:00:00Z"))).toBe(24 * uur);
    expect(werktijdMs(ontvangen, d("2026-12-05T12:00:00Z"))).toBe(4 * uur);
  });

  it("in het weekend ontvangen: de termijn begint maandag", () => {
    // Zaterdag 5 december 10:00: termijn tot dinsdag 0:00.
    const ontvangen = d("2026-12-05T09:00:00Z");
    expect(termijnEinde(ontvangen).toISOString()).toBe(
      "2026-12-07T23:00:00.000Z",
    );
    // Reactie op zondag: geen werktijd verstreken.
    expect(werktijdMs(ontvangen, d("2026-12-06T15:00:00Z"))).toBe(0);
    expect(werktijdMs(ontvangen, d("2026-12-07T09:00:00Z"))).toBe(10 * uur);
  });

  it("doordeweeks: precies 24 uur later", () => {
    const ontvangen = d("2026-12-08T10:15:00Z"); // dinsdag
    expect(termijnEinde(ontvangen).toISOString()).toBe(
      "2026-12-09T10:15:00.000Z",
    );
  });

  it("zomertijd: het weekend van de wissel telt niet, de klok wel goed", () => {
    // Vrijdag 26 maart 2027 12:00 wintertijd (11:00 UTC); zondag 28 maart
    // gaat de klok vooruit. Maandag 12:00 zomertijd is 10:00 UTC.
    const lente = d("2027-03-26T11:00:00Z");
    expect(termijnEinde(lente).toISOString()).toBe("2027-03-29T10:00:00.000Z");
    expect(werktijdMs(lente, d("2027-03-29T10:00:00Z"))).toBe(24 * uur);
    // Wintertijd: vrijdag 23 oktober 2026 12:00 zomertijd (10:00 UTC),
    // maandag 12:00 wintertijd is 11:00 UTC.
    const herfst = d("2026-10-23T10:00:00Z");
    expect(termijnEinde(herfst).toISOString()).toBe("2026-10-26T11:00:00.000Z");
    expect(werktijdMs(herfst, d("2026-10-26T11:00:00Z"))).toBe(24 * uur);
  });

  it("de dag van de wissel zelf telt met zijn echte lengte", () => {
    // Zondag 25 oktober 2026 duurt 25 uur, maar is geen werkdag.
    expect(
      werktijdMs(d("2026-10-24T22:00:00Z"), d("2026-10-25T23:00:00Z")),
    ).toBe(0);
  });

  it("geeft 0 bij een reactie vóór ontvangst", () => {
    expect(
      werktijdMs(d("2026-12-08T10:00:00Z"), d("2026-12-08T09:00:00Z")),
    ).toBe(0);
  });

  it("beoordeelt een reactie op tijd, te laat, of nog binnen de termijn", () => {
    const ontvangen = d("2026-12-04T19:00:00Z"); // vrijdag 20:00
    expect(
      beoordeelReactie(
        ontvangen,
        d("2026-12-07T08:00:00Z"),
        d("2026-12-20T00:00:00Z"),
      ),
    ).toEqual({ soort: "op-tijd", werktijdMs: 13 * uur });
    expect(
      beoordeelReactie(
        ontvangen,
        d("2026-12-07T19:00:01Z"),
        d("2026-12-20T00:00:00Z"),
      ).soort,
    ).toBe("te-laat");
    expect(
      beoordeelReactie(ontvangen, undefined, d("2026-12-07T18:00:00Z")),
    ).toEqual({ soort: "binnen-termijn", werktijdMs: null });
    expect(
      beoordeelReactie(ontvangen, undefined, d("2026-12-07T20:00:00Z")),
    ).toEqual({ soort: "te-laat-zonder", werktijdMs: null });
  });
});

describe("hulpjes", () => {
  it("mediaan bij oneven, even en leeg", () => {
    expect(mediaan([5, 1, 3])).toBe(3);
    expect(mediaan([4, 1, 3, 2])).toBe(2.5);
    expect(mediaan([])).toBeNull();
  });

  it("conversie zonder afgeronde aanvragen deelt niet door 0", () => {
    expect(conversie(0, 0)).toEqual({
      gewonnen: 0,
      verloren: 0,
      n: 0,
      aandeel: null,
    });
    expect(conversie(3, 1)).toEqual({
      gewonnen: 3,
      verloren: 1,
      n: 4,
      aandeel: 0.75,
    });
    expect(aandeel(1, 0)).toBeNull();
  });

  it("vergelijkt met het doel uit de brief (15 tot 25)", () => {
    expect(doelPerMaand).toEqual({ min: 15, max: 25 });
    expect(vergelijkMetDoel(14)).toBe("onder");
    expect(vergelijkMetDoel(15)).toBe("binnen");
    expect(vergelijkMetDoel(25)).toBe("binnen");
    expect(vergelijkMetDoel(26)).toBe("boven");
  });
});

describe("periode uit de URL", () => {
  const nu = d("2026-12-08T12:00:00Z");
  const bereik = kiesbareMaanden(nu);

  it("standaard de laatste 12 maanden, tot en met deze maand", () => {
    expect(bereik).toEqual({ vroegste: "2026-01", laatste: "2026-12" });
    expect(leesPeriode({}, bereik)).toEqual({ van: "2026-01", tot: "2026-12" });
  });

  it("neemt een geldige keuze over", () => {
    expect(leesPeriode({ van: "2026-03", tot: "2026-05" }, bereik)).toEqual({
      van: "2026-03",
      tot: "2026-05",
    });
  });

  it("wisselt een omgedraaide periode om", () => {
    expect(leesPeriode({ van: "2026-09", tot: "2026-02" }, bereik)).toEqual({
      van: "2026-02",
      tot: "2026-09",
    });
  });

  it("houdt de periode binnen het bereik", () => {
    expect(leesPeriode({ van: "2024-01", tot: "2030-01" }, bereik)).toEqual({
      van: "2026-01",
      tot: "2026-12",
    });
  });

  it("valt bij kapotte waarden terug op de standaard", () => {
    for (const waarde of [
      "2026-13",
      "2026-1",
      "jan",
      "2026-00",
      "",
      "'; drop",
    ]) {
      expect(leesPeriode({ van: waarde, tot: waarde }, bereik)).toEqual({
        van: "2026-01",
        tot: "2026-12",
      });
    }
    expect(
      leesPeriode({ van: ["2026-04", "2026-01"], tot: ["2026-06"] }, bereik),
    ).toEqual({ van: "2026-04", tot: "2026-06" });
  });

  it("maakt zoekparameters voor links", () => {
    expect(periodeZoekParams({ van: "2026-01", tot: "2026-12" })).toBe(
      "van=2026-01&tot=2026-12",
    );
  });
});

describe("berekenCijfers", () => {
  const nu = d("2026-12-08T12:00:00Z"); // dinsdag
  let teller = 0;
  function rij(deel: Partial<CijferAanvraag> & { ontvangen: string }) {
    teller += 1;
    return {
      id: `aanvraag-${String(teller).padStart(4, "0")}`,
      status: "nieuw",
      verdacht: false,
      grote_klus: false,
      categorie: "voertuigreclame",
      dienst: "autobelettering",
      ...deel,
    } satisfies CijferAanvraag;
  }

  const a = rij({
    ontvangen: "2026-10-30T08:00:00Z",
    status: "gewonnen",
    grote_klus: true,
  });
  const b = rij({
    ontvangen: "2026-10-31T23:30:00Z", // 1 november in Nederland
    status: "verloren",
    categorie: "gevelreclame",
    dienst: "lichtbakken",
  });
  const c = rij({
    ontvangen: "2026-11-15T09:00:00Z",
    status: "offerte_verstuurd",
    categorie: "gevelreclame",
    dienst: null,
    grote_klus: true,
  });
  const spam = rij({ ontvangen: "2026-11-16T09:00:00Z", verdacht: true });
  const nieuw = rij({ ontvangen: "2026-12-08T11:00:00Z" });
  const buiten = rij({ ontvangen: "2026-08-01T09:00:00Z" });

  const cijfers = berekenCijfers({
    aanvragen: [nieuw, spam, c, b, a, buiten],
    reacties: [
      // a: vrijdag 30 oktober 9:00, reactie maandag 2 november 10:00 (te laat:
      // vrijdag 15 uur + maandag 10 uur = 25 uur).
      {
        aanvraag_id: a.id,
        tijd: "2026-11-02T09:00:00Z",
        actie: "klant_gecontacteerd",
      },
      {
        aanvraag_id: a.id,
        tijd: "2026-11-03T09:00:00Z",
        actie: "klant_gecontacteerd",
      },
      // b: reactie vóór ontvangst telt niet; daarna binnen een uur.
      {
        aanvraag_id: b.id,
        tijd: "2026-10-31T23:00:00Z",
        actie: "klant_gecontacteerd",
      },
      {
        aanvraag_id: b.id,
        tijd: "2026-11-02T00:00:00Z",
        actie: "klant_gecontacteerd",
      },
      // Spam en onbekende aanvragen tellen niet.
      {
        aanvraag_id: spam.id,
        tijd: "2026-11-16T10:00:00Z",
        actie: "klant_gecontacteerd",
      },
      {
        aanvraag_id: "onbekend",
        tijd: "2026-11-16T10:00:00Z",
        actie: "klant_gecontacteerd",
      },
    ],
    maanden: maandenTussen("2026-10", "2026-12"),
    nu,
  });

  it("telt per maand, met spam apart en de lopende maand gemarkeerd", () => {
    expect(
      cijfers.maanden.map((m) => [
        m.maand,
        m.aanvragen,
        m.groteKlussen,
        m.spam,
        m.lopend,
      ]),
    ).toEqual([
      ["2026-10", 1, 1, 0, false],
      ["2026-11", 2, 1, 1, false],
      ["2026-12", 1, 0, 0, true],
    ]);
    expect(cijfers.totaal).toEqual({ aanvragen: 4, groteKlussen: 2, spam: 1 });
    expect(cijfers.maanden[1]?.perCategorie).toEqual({ gevelreclame: 2 });
  });

  it("telt per dienst, in de volgorde van de site", () => {
    expect(cijfers.diensten).toEqual([
      {
        categorie: "voertuigreclame",
        dienst: "autobelettering",
        aanvragen: 2,
        groteKlussen: 1,
      },
      {
        categorie: "gevelreclame",
        dienst: null,
        aanvragen: 1,
        groteKlussen: 1,
      },
      {
        categorie: "gevelreclame",
        dienst: "lichtbakken",
        aanvragen: 1,
        groteKlussen: 0,
      },
    ]);
  });

  it("verdeelt over statussen, met conversie en open apart", () => {
    expect(cijfers.statussen).toEqual({
      nieuw: 1,
      in_behandeling: 0,
      offerte_verstuurd: 1,
      gewonnen: 1,
      verloren: 1,
    });
    expect(cijfers.conversie).toEqual({
      gewonnen: 1,
      verloren: 1,
      n: 2,
      aandeel: 0.5,
    });
    expect(cijfers.open).toBe(2);
  });

  it("beoordeelt de reactietijd, met de mediaan", () => {
    expect(cijfers.reactie).toEqual({
      opTijd: 1,
      teLaat: 1,
      teLaatZonder: 1,
      binnenTermijn: 1,
      beoordeeld: 3,
      aandeel: 1 / 3,
      // b: 1 uur (maandag 0:00 tot 1:00), a: 25 uur.
      mediaanMs: 13 * uur,
    });
    expect(
      cijfers.maanden.map((m) => [m.reactieOpTijd, m.reactieBeoordeeld]),
    ).toEqual([
      [0, 1],
      [1, 2],
      [0, 0],
    ]);
  });

  it("geeft per aanvraag een regel zonder persoonsgegevens, oudste eerst", () => {
    expect(cijfers.regels.map((regel) => Object.keys(regel).sort())).toEqual(
      Array(4).fill([
        "categorie",
        "dienst",
        "groteKlus",
        "maand",
        "reactie",
        "status",
      ]),
    );
    expect(cijfers.regels.map((regel) => regel.maand)).toEqual([
      "2026-10",
      "2026-11",
      "2026-11",
      "2026-12",
    ]);
  });

  it("telt de bijdragen van verwijderde aanvragen mee, met hun reactie", () => {
    const zonder = berekenCijfers({
      aanvragen: [c],
      reacties: [],
      maanden: ["2026-11"],
      nu,
    });
    const met = berekenCijfers({
      aanvragen: [c],
      reacties: [],
      bijdragen: [
        {
          maand: "2026-11-01",
          categorie: "voertuigreclame",
          dienst: "autobelettering",
          status: "gewonnen",
          verdacht: false,
          grote_klus: true,
          reactie: "op-tijd",
          reactie_werktijd_minuten: 60,
        },
        {
          maand: "2026-11-01",
          categorie: "voertuigreclame",
          dienst: null,
          status: "nieuw",
          verdacht: true,
          grote_klus: false,
          reactie: "te-laat-zonder",
          reactie_werktijd_minuten: null,
        },
        // Buiten de gevraagde maanden: telt niet.
        {
          maand: "2026-09-01",
          categorie: "voertuigreclame",
          dienst: null,
          status: "gewonnen",
          verdacht: false,
          grote_klus: false,
          reactie: "op-tijd",
          reactie_werktijd_minuten: 1,
        },
      ],
      maanden: ["2026-11"],
      nu,
    });
    const [voor] = zonder.maanden;
    const [na] = met.maanden;
    expect(na).toMatchObject({
      aanvragen: (voor?.aanvragen ?? 0) + 1,
      groteKlussen: (voor?.groteKlussen ?? 0) + 1,
      spam: (voor?.spam ?? 0) + 1,
      gewonnen: (voor?.gewonnen ?? 0) + 1,
      reactieOpTijd: (voor?.reactieOpTijd ?? 0) + 1,
      reactieBeoordeeld: (voor?.reactieBeoordeeld ?? 0) + 1,
    });
    expect(na?.perCategorie.voertuigreclame).toBe(1);
    expect(met.reactie.mediaanMs).toBe(3_600_000);
  });

  it("berekent de bijdrage van één aanvraag met dezelfde regels, op minuten", () => {
    // a: vrijdag 30 oktober 9:00, reactie maandag 2 november 10:00: te laat,
    // 25 uur werktijd.
    const reacties = [
      {
        aanvraag_id: a.id,
        tijd: "2026-11-02T09:00:30Z",
        actie: "klant_gecontacteerd",
      },
      // Van een andere aanvraag: telt niet.
      {
        aanvraag_id: b.id,
        tijd: "2026-10-30T09:00:00Z",
        actie: "klant_gecontacteerd",
      },
    ];
    expect(berekenBijdrage(a, reacties, nu)).toEqual({
      maand: "2026-10-01",
      categorie: "voertuigreclame",
      dienst: "autobelettering",
      status: "gewonnen",
      verdacht: false,
      grote_klus: true,
      reactie: "te-laat",
      reactie_werktijd_minuten: 25 * 60 + 1,
    });
    // Voor de verwijder-RPC: plus het eerste contact (ter controle).
    expect(bijdrageVoorVerwijderen(a, reacties, nu).eerste_reactie).toBe(
      "2026-11-02T09:00:30.000Z",
    );
    expect(bijdrageVoorVerwijderen(b, [], nu).eerste_reactie).toBeNull();
    expect(berekenBijdrage(b, [], nu)).not.toHaveProperty("eerste_reactie");
    expect(berekenBijdrage(b, [], nu)).toMatchObject({
      maand: "2026-11-01",
      reactie: "te-laat-zonder",
      reactie_werktijd_minuten: null,
    });
    expect(
      berekenBijdrage(rij({ ontvangen: "2026-12-08T11:00:00Z" }), [], nu),
    ).toMatchObject({
      reactie: "binnen-termijn",
      reactie_werktijd_minuten: null,
    });
  });

  it("is leeg zonder aanvragen", () => {
    const leeg = berekenCijfers({
      aanvragen: [],
      reacties: [],
      maanden: ["2026-12"],
      nu,
    });
    expect(leeg.totaal).toEqual({ aanvragen: 0, groteKlussen: 0, spam: 0 });
    expect(leeg.conversie.aandeel).toBeNull();
    expect(leeg.reactie.aandeel).toBeNull();
    expect(leeg.reactie.mediaanMs).toBeNull();
    expect(leeg.diensten).toEqual([]);
  });

  it("telt alleen vastgelegd contact, geen notitie of statuswijziging", () => {
    const eerste = eersteReacties(
      [a],
      [
        {
          aanvraag_id: a.id,
          tijd: "2026-10-30T09:00:00Z",
          actie: "notitie_toegevoegd",
        },
        {
          aanvraag_id: a.id,
          tijd: "2026-10-30T10:00:00Z",
          actie: "status_gewijzigd",
        },
        {
          aanvraag_id: a.id,
          tijd: "2026-11-04T09:00:00Z",
          actie: "klant_gecontacteerd",
        },
      ],
    );
    expect(eerste.get(a.id)?.toISOString()).toBe("2026-11-04T09:00:00.000Z");
    const zonder = berekenCijfers({
      aanvragen: [a],
      reacties: [
        {
          aanvraag_id: a.id,
          tijd: "2026-10-30T09:00:00Z",
          actie: "notitie_toegevoegd",
        },
      ],
      maanden: ["2026-10"],
      nu,
    });
    expect(zonder.reactie).toMatchObject({ opTijd: 0, teLaatZonder: 1 });
  });

  it("telt contact binnen 24 uur op werkdagen als op tijd", () => {
    const binnen = berekenCijfers({
      aanvragen: [a],
      // Vrijdag 30 oktober 9:00 (UTC 8:00) ontvangen, vrijdag 14:00 gebeld.
      reacties: [
        {
          aanvraag_id: a.id,
          tijd: "2026-10-30T13:00:00Z",
          actie: "klant_gecontacteerd",
        },
      ],
      maanden: ["2026-10"],
      nu,
    });
    expect(binnen.reactie).toMatchObject({ opTijd: 1, beoordeeld: 1 });
    expect(binnen.reactie.mediaanMs).toBe(5 * 60 * 60 * 1000);
  });

  it("neemt per aanvraag de vroegste reactie na ontvangst", () => {
    const eerste = eersteReacties(
      [a],
      [
        {
          aanvraag_id: a.id,
          tijd: "2026-11-03T09:00:00Z",
          actie: "klant_gecontacteerd",
        },
        {
          aanvraag_id: a.id,
          tijd: "2026-11-02T09:00:00Z",
          actie: "klant_gecontacteerd",
        },
        {
          aanvraag_id: a.id,
          tijd: "2026-10-29T09:00:00Z",
          actie: "klant_gecontacteerd",
        },
      ],
    );
    expect(eerste.get(a.id)?.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  });
});

describe("berekenKlikken", () => {
  it("telt per maand en per plek, binnen de periode", () => {
    const klikken = berekenKlikken(
      [
        { dag: "2026-10-31", soort: "whatsapp", plek: "kop", aantal: 2 },
        { dag: "2026-11-01", soort: "whatsapp", plek: "kop", aantal: 3 },
        { dag: "2026-11-15", soort: "telefoon", plek: "footer", aantal: 1 },
        {
          dag: "2026-11-20",
          soort: "whatsapp",
          plek: "contactpagina",
          aantal: 3,
        },
        { dag: "2027-01-01", soort: "whatsapp", plek: "kop", aantal: 9 },
      ],
      ["2026-11", "2026-12"],
    );
    expect(klikken.maanden).toEqual([
      { maand: "2026-11", whatsapp: 6, telefoon: 1 },
      { maand: "2026-12", whatsapp: 0, telefoon: 0 },
    ]);
    expect(klikken.totaal).toEqual({ whatsapp: 6, telefoon: 1 });
    expect(klikken.plekken).toEqual([
      { soort: "whatsapp", plek: "contactpagina", aantal: 3 },
      { soort: "whatsapp", plek: "kop", aantal: 3 },
      { soort: "telefoon", plek: "footer", aantal: 1 },
    ]);
  });
});
