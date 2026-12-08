import { describe, expect, it } from "vitest";

import {
  dagBeginAmsterdam,
  dienstGroepen,
  dienstKeuze,
  escapeLike,
  filterStappen,
  filterZoekParams,
  heeftFilters,
  leesFilters,
  lijstAdres,
  standaardFilters,
  zoekWoorden,
} from "@/lib/beheer/filters";

describe("leesFilters", () => {
  it("geeft de standaard zonder zoekparameters: spam verborgen, pagina 1", () => {
    expect(leesFilters({})).toEqual(standaardFilters);
    expect(heeftFilters(leesFilters({}))).toBe(false);
  });

  it("leest alle filters uit een GET-formulier", () => {
    expect(
      leesFilters({
        q: "  Visser  ",
        status: "in_behandeling",
        dienst: "gevelreclame/lichtbakken",
        groot: "ja",
        mail: "mislukt",
        spam: "alleen",
        van: "2026-12-01",
        tot: "2026-12-08",
        pagina: "3",
      }),
    ).toEqual({
      q: "Visser",
      status: "in_behandeling",
      categorie: "gevelreclame",
      dienst: "lichtbakken",
      groot: true,
      mail: true,
      spam: "alleen",
      van: "2026-12-01",
      tot: "2026-12-08",
      pagina: 3,
    });
  });

  it("telt lege velden uit het formulier als niet ingevuld", () => {
    expect(
      leesFilters({
        q: "",
        status: "",
        dienst: "",
        van: "",
        tot: "",
        spam: "zonder",
      }),
    ).toEqual(standaardFilters);
  });

  it("valt per veld terug op de standaard bij een onbekende of kapotte waarde", () => {
    expect(
      leesFilters({
        status: "verwijderd",
        dienst: "gevelreclame/bestaat-niet",
        groot: "true",
        mail: "ja",
        spam: "alles",
        van: "2026-02-30",
        tot: "morgen",
        pagina: "-1",
      }),
    ).toEqual(standaardFilters);
    expect(leesFilters({ pagina: "1.5" }).pagina).toBe(1);
    expect(leesFilters({ pagina: "abc" }).pagina).toBe(1);
    expect(leesFilters({ dienst: "onbekend" }).categorie).toBeUndefined();
    expect(
      leesFilters({ dienst: "gevelreclame/a/b" }).categorie,
    ).toBeUndefined();
  });

  it("neemt bij een dubbele parameter de eerste, en kort een lange zoekterm in", () => {
    expect(leesFilters({ status: ["nieuw", "gewonnen"] }).status).toBe("nieuw");
    expect(leesFilters({ q: "x".repeat(500) }).q).toHaveLength(100);
  });

  it("wisselt een omgedraaide periode om", () => {
    const filters = leesFilters({ van: "2026-12-08", tot: "2026-12-01" });
    expect(filters.van).toBe("2026-12-01");
    expect(filters.tot).toBe("2026-12-08");
    expect(leesFilters({ van: "2026-12-01", tot: "2026-12-01" })).toMatchObject(
      { van: "2026-12-01", tot: "2026-12-01" },
    );
  });

  it("accepteert alleen een categorie, zonder dienst", () => {
    const filters = leesFilters({ dienst: "voertuigreclame" });
    expect(filters.categorie).toBe("voertuigreclame");
    expect(filters.dienst).toBeUndefined();
    expect(dienstKeuze(filters)).toBe("voertuigreclame");
  });
});

describe("filterZoekParams en lijstAdres", () => {
  it("laten standaardwaarden weg", () => {
    expect(lijstAdres("/beheer/aanvragen", {})).toBe("/beheer/aanvragen");
    expect(filterZoekParams(standaardFilters).toString()).toBe("");
  });

  it("zijn het omgekeerde van leesFilters", () => {
    const filters = leesFilters({
      q: "de Boer & zn, (Winsum)",
      status: "nieuw",
      dienst: "voertuigreclame/autobelettering",
      groot: "ja",
      spam: "alle",
      van: "2026-01-31",
      pagina: "2",
    });
    const terug = leesFilters(
      Object.fromEntries(filterZoekParams(filters).entries()),
    );
    expect(terug).toEqual(filters);
    expect(lijstAdres("/beheer/aanvragen", { status: "nieuw" })).toBe(
      "/beheer/aanvragen?status=nieuw",
    );
  });
});

describe("zoeken", () => {
  it("ontsnapt de jokertekens van LIKE", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("c:\\map")).toBe("c:\\\\map");
    expect(escapeLike("gewoon")).toBe("gewoon");
  });

  it("splitst in hooguit vijf woorden, in kleine letters, zonder sterretjes", () => {
    expect(zoekWoorden("  Fleur   VISSER ")).toEqual(["fleur", "visser"]);
    expect(zoekWoorden("a*b")).toEqual(["a", "b"]);
    expect(zoekWoorden("***")).toEqual([]);
    expect(zoekWoorden("1 2 3 4 5 6 7")).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("maakt per woord een losse ilike-filter, ook met tekens die in een or-filter iets betekenen", () => {
    const stappen = filterStappen({
      ...standaardFilters,
      q: "o'brien,(test).nl 50%",
    }).filter((stap) => stap.soort === "ilike");
    expect(stappen).toEqual([
      { soort: "ilike", kolom: "zoektekst", waarde: "%o'brien,(test).nl%" },
      { soort: "ilike", kolom: "zoektekst", waarde: "%50\\%%" },
    ]);
  });
});

describe("filterStappen", () => {
  it("verbergt standaard alleen de verdachte aanvragen", () => {
    expect(filterStappen(standaardFilters)).toEqual([
      { soort: "eq", kolom: "verdacht", waarde: false },
    ]);
    expect(filterStappen({ ...standaardFilters, spam: "alle" })).toEqual([]);
    expect(filterStappen({ ...standaardFilters, spam: "alleen" })).toEqual([
      { soort: "eq", kolom: "verdacht", waarde: true },
    ]);
  });

  it("zet status, dienst, grote klus en mislukte mail om in gelijkheden", () => {
    expect(
      filterStappen({
        ...standaardFilters,
        spam: "alle",
        status: "gewonnen",
        categorie: "gevelreclame",
        dienst: "lichtbakken",
        groot: true,
        mail: true,
      }),
    ).toEqual([
      { soort: "eq", kolom: "status", waarde: "gewonnen" },
      { soort: "eq", kolom: "categorie", waarde: "gevelreclame" },
      { soort: "eq", kolom: "dienst", waarde: "lichtbakken" },
      { soort: "eq", kolom: "grote_klus", waarde: true },
      { soort: "eq", kolom: "mail_mislukt", waarde: true },
    ]);
  });

  it("rekent de periode in Nederlandse tijd, tot en met de laatste dag", () => {
    expect(
      filterStappen({
        ...standaardFilters,
        spam: "alle",
        van: "2026-07-01",
        tot: "2026-12-08",
      }),
    ).toEqual([
      { soort: "gte", kolom: "ontvangen", waarde: "2026-06-30T22:00:00.000Z" },
      { soort: "lt", kolom: "ontvangen", waarde: "2026-12-08T23:00:00.000Z" },
    ]);
  });
});

describe("dagBeginAmsterdam", () => {
  it("houdt rekening met zomer- en wintertijd", () => {
    expect(dagBeginAmsterdam("2026-01-15").toISOString()).toBe(
      "2026-01-14T23:00:00.000Z",
    );
    expect(dagBeginAmsterdam("2026-07-15").toISOString()).toBe(
      "2026-07-14T22:00:00.000Z",
    );
    // De dagen van de omschakeling (29 maart en 25 oktober 2026).
    expect(dagBeginAmsterdam("2026-03-29").toISOString()).toBe(
      "2026-03-28T23:00:00.000Z",
    );
    expect(dagBeginAmsterdam("2026-03-30").toISOString()).toBe(
      "2026-03-29T22:00:00.000Z",
    );
    expect(dagBeginAmsterdam("2026-10-25").toISOString()).toBe(
      "2026-10-24T22:00:00.000Z",
    );
    expect(dagBeginAmsterdam("2026-10-26").toISOString()).toBe(
      "2026-10-25T23:00:00.000Z",
    );
  });
});

describe("dienstGroepen", () => {
  it("geeft per categorie een korte keuze voor alles daarin", () => {
    const labels = dienstGroepen().map((groep) => groep.opties[0]?.label);
    expect(labels).toEqual([
      "Alle voertuigreclame",
      "Alle gevelreclame",
      "Alle buitenreclame",
      "Alle interieurdecoratie",
      "Alle raamfolies",
      "Alle ontwerp",
    ]);
    for (const label of labels) expect(label!.length).toBeLessThanOrEqual(25);
  });
});
