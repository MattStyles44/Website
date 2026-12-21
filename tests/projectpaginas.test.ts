import { describe, expect, it } from "vitest";

import { categorieen } from "@/content/diensten";
import { projectMetadata, projectPad } from "@/content/paginas";
import type { Blok, Foto, ProjectKaart } from "@/lib/cms";
import { maakContentBron, projectenQuery } from "@/lib/cms/bron";
import {
  andereProjecten,
  isIndexeerbaar,
  minWoordenVoorIndex,
  offerteVoorProject,
  woordenInTekst,
} from "@/lib/projecten";
import { maakSitemap } from "@/lib/seo/sitemap";

const foto: Foto = {
  url: "https://cdn.sanity.io/images/abc123/production/bus-1200x800.jpg",
  alt: "Witte bus met logo",
  breedte: 1200,
  hoogte: 800,
};

/** Een blok rijke tekst met één span. */
function alinea(tekst: string): Blok {
  return {
    _type: "block",
    _key: tekst.slice(0, 8),
    children: [{ _type: "span", text: tekst }],
  };
}

/** Tekst van precies `aantal` woorden, als één alinea. */
function woorden(aantal: number): Blok[] {
  return [alinea(Array.from({ length: aantal }, () => "woord").join(" "))];
}

type Dienst = ProjectKaart["diensten"][number];
const dienst = (categorie: string, slug: string): Dienst => ({
  categorie,
  slug,
  naam: slug,
});

function project(
  slug: string,
  extra: Partial<ProjectKaart> = {},
): ProjectKaart {
  return {
    titel: `Project ${slug}`,
    slug,
    samenvatting: `Samenvatting van ${slug}.`,
    tekst: [],
    uitgelicht: false,
    diensten: [],
    fotos: [],
    ...extra,
  };
}

describe("woordenInTekst", () => {
  it("telt woorden over alinea's en spans heen", () => {
    const blokken: Blok[] = [
      alinea("De vraag van de klant."),
      {
        _type: "block",
        children: [
          { _type: "span", text: "Twee " },
          { _type: "span", text: "spans  hier" },
        ],
      },
    ];
    expect(woordenInTekst(blokken)).toBe(8);
  });

  it("negeert foto's en andere blokken zonder tekst", () => {
    expect(
      woordenInTekst([
        { _type: "image", _key: "f" },
        alinea("drie woorden hier"),
      ]),
    ).toBe(3);
  });

  it("geeft 0 bij lege tekst", () => {
    expect(woordenInTekst([])).toBe(0);
  });
});

describe("isIndexeerbaar", () => {
  it("vraagt genoeg eigen woorden én een foto", () => {
    const tekst = woorden(minWoordenVoorIndex);
    expect(isIndexeerbaar(project("a", { tekst, fotos: [foto] }))).toBe(true);
    expect(isIndexeerbaar(project("b", { tekst }))).toBe(false);
    expect(
      isIndexeerbaar(
        project("c", {
          tekst: woorden(minWoordenVoorIndex - 1),
          fotos: [foto],
        }),
      ),
    ).toBe(false);
  });

  it("telt de samenvatting niet mee", () => {
    const lang = Array.from({ length: 200 }, () => "woord").join(" ");
    expect(
      isIndexeerbaar(project("d", { samenvatting: lang, fotos: [foto] })),
    ).toBe(false);
  });
});

describe("andereProjecten", () => {
  const bus = dienst("voertuigreclame", "autobelettering");
  const gevel = dienst("gevelreclame", "lichtbakken");
  const huidig = project("huidig", { diensten: [bus] });
  const lijst = [
    project("gevel-1", { diensten: [gevel] }),
    huidig,
    project("bus-1", { diensten: [bus] }),
    project("gevel-2", { diensten: [gevel] }),
    project("bus-2", { diensten: [bus] }),
  ];

  it("zet projecten met dezelfde dienst eerst, zonder het huidige", () => {
    expect(
      andereProjecten(lijst, huidig).map((kandidaat) => kandidaat.slug),
    ).toEqual(["bus-1", "bus-2", "gevel-1"]);
  });

  it("houdt zich aan het maximum", () => {
    expect(andereProjecten(lijst, huidig, 1)).toHaveLength(1);
  });
});

describe("offerteVoorProject", () => {
  it("vraagt naar de categorie van de eerste dienst en vult het formulier vooraf in", () => {
    const bus = project("bus", {
      diensten: [
        dienst("voertuigreclame", "autobelettering"),
        dienst("gevelreclame", "3d-freesletters"),
      ],
    });
    expect(offerteVoorProject(bus)).toEqual({
      titel: "Ook je bus of auto laten beletteren?",
      categorie: "voertuigreclame",
      dienst: "autobelettering",
    });
  });

  it("valt terug op de algemene oproep zonder (bekende) dienst", () => {
    expect(offerteVoorProject(project("leeg"))).toEqual({});
    expect(
      offerteVoorProject(
        project("onbekend", { diensten: [dienst("bestaat-niet", "x")] }),
      ),
    ).toEqual({});
  });

  it("heeft voor elke categorie een vraag in je-vorm", () => {
    for (const categorie of categorieen) {
      expect(categorie.offerteVraag).toMatch(/^Ook .+\?$/);
      expect(categorie.offerteVraag).not.toMatch(/\b(u|uw)\b/i);
    }
  });
});

describe("projectMetadata", () => {
  it("geeft titel met plaats, canonical en de eerste foto als deelafbeelding", () => {
    const metadata = projectMetadata(
      project("tesla", {
        titel: "Dechromen Tesla",
        plaats: "Groningen",
        fotos: [foto],
        tekst: woorden(minWoordenVoorIndex),
      }),
    );
    expect(metadata.title).toEqual({
      absolute: "Dechromen Tesla in Groningen | SignUp Reclame",
    });
    expect(metadata.alternates).toEqual({ canonical: "/projecten/tesla" });
    expect(metadata.openGraph?.images).toEqual([
      { url: foto.url, alt: foto.alt, width: 1200, height: 800 },
    ]);
    expect(metadata).not.toHaveProperty("robots");
  });

  it("zet noindex op een project met te weinig inhoud, maar volgt de links", () => {
    expect(projectMetadata(project("dun", { fotos: [foto] })).robots).toEqual({
      index: false,
      follow: true,
    });
  });

  it("valt terug op de algemene deelafbeelding zonder foto", () => {
    expect(projectMetadata(project("kaal")).openGraph?.images).toEqual([
      expect.objectContaining({ url: "/opengraph-image" }),
    ]);
  });
});

describe("sitemap met projecten", () => {
  it("voegt extra paden toe achter de vaste pagina's", () => {
    const urls = maakSitemap("https://www.sign-up.nl", [
      projectPad("tesla"),
    ]).map((item) => item.url);
    expect(urls).toContain("https://www.sign-up.nl/projecten/tesla");
    expect(urls).toContain("https://www.sign-up.nl/projecten");
  });
});

describe("tekst van projecten uit Sanity", () => {
  it("haalt de tekst op en geeft die door", async () => {
    expect(projectenQuery).toMatch(/\btekst\b/);
    const tekst = woorden(3);
    const bron = maakContentBron(async (query) =>
      query === projectenQuery
        ? [{ titel: "Bus", slug: "bus", samenvatting: "Kort.", tekst }]
        : null,
    );
    const [eerste] = await bron.projecten();
    expect(eerste?.tekst).toEqual(tekst);
  });
});
