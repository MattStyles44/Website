import { describe, expect, it } from "vitest";

import robots from "@/app/robots";
import { maakRobots } from "@/lib/seo/robots";
import { maakSitemap } from "@/lib/seo/sitemap";
import { alleDiensten, categorieen } from "@/content/diensten";
import {
  allePaden,
  categorieMetadata,
  dienstMetadata,
  maxTitelLengte,
  paginaMetadata,
  paginas,
  vastePaginas,
  zoekTitel,
} from "@/content/paginas";
import { env } from "@/env";

describe("sitemap", () => {
  const sitemap = maakSitemap(env.APP_URL);
  const urls = sitemap.map((entry) => entry.url);

  it("bevat elke vaste pagina, categorie en dienst als absolute URL", () => {
    expect(urls).toHaveLength(
      vastePaginas.length + categorieen.length + alleDiensten().length,
    );
    for (const pad of allePaden()) {
      expect(urls).toContain(new URL(pad, env.APP_URL).toString());
    }
  });

  it("bevat de geneste dienst-URL's", () => {
    expect(urls).toContain(
      new URL(
        "/diensten/voertuigreclame/autobelettering",
        env.APP_URL,
      ).toString(),
    );
  });

  it("geeft geen datum die voor alle pagina's gelijk zou zijn", () => {
    for (const entry of sitemap)
      expect(entry).not.toHaveProperty("lastModified");
  });

  it("heeft geen dubbele URL's", () => {
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("robots", () => {
  it("staat de productiesite toe en wijst naar de sitemap", () => {
    const result = maakRobots({
      NODE_ENV: "production",
      APP_URL: "https://www.sign-up.nl",
    });
    expect(result.sitemap).toBe("https://www.sign-up.nl/sitemap.xml");
    expect(result.rules).toMatchObject({ userAgent: "*", allow: "/" });
  });

  it("sluit de beheeromgeving en de API ook op de productiesite uit", () => {
    const result = maakRobots({
      NODE_ENV: "production",
      APP_URL: "https://www.sign-up.nl",
    });
    expect(result.rules).toMatchObject({
      disallow: ["/api/", "/beheer", "/contact/whatsapp", "/contact/telefoon"],
    });
  });

  it("weert zoekmachines van previews en testservers, zonder sitemap", () => {
    for (const instellingen of [
      { NODE_ENV: "production", APP_URL: "https://signup-reclame.vercel.app" },
      { NODE_ENV: "production", APP_URL: "https://sign-up.nl" },
      { NODE_ENV: "development", APP_URL: "https://www.sign-up.nl" },
      {
        NODE_ENV: "production",
        APP_URL: "https://www.sign-up.nl",
        VERCEL: "1",
      },
    ] as const) {
      const result = maakRobots(instellingen);
      expect(result.sitemap, instellingen.APP_URL).toBeUndefined();
      expect(result.rules).toEqual({ userAgent: "*", disallow: "/" });
    }
  });

  it("de route gebruikt de huidige omgeving", () => {
    expect(robots()).toEqual(maakRobots(env));
  });
});

describe("metadata", () => {
  it("geeft elke vaste pagina een titel, omschrijving en canonical", () => {
    for (const pagina of vastePaginas) {
      const meta = paginaMetadata(pagina);
      expect(meta.title, pagina.pad).toBeTruthy();
      expect(meta.description, pagina.pad).toBeTruthy();
      expect(meta.alternates?.canonical).toBe(pagina.pad);
    }
  });

  it("geeft de homepage een absolute titel zonder sjabloon", () => {
    expect(paginaMetadata(paginas.home).title).toEqual({
      absolute: paginas.home.titel,
    });
  });

  it("geeft de vaste pagina's een titel met zoekintentie", () => {
    expect(paginaMetadata(paginas.diensten).title).toEqual({
      absolute: "Autobelettering, gevelreclame en raamfolie in Groningen",
    });
    expect(paginaMetadata(paginas.contact).title).toEqual({
      absolute: "Contact: bel, mail of WhatsApp | SignUp Reclame",
    });
    // Zonder zoektitel geldt de naam van de pagina.
    expect(paginaMetadata(paginas.privacy).title).toEqual({
      absolute: "Privacyverklaring | SignUp Reclame",
    });
    // De kop in beeld blijft kort.
    expect(paginas.diensten.titel).toBe("Diensten");
  });

  it("houdt elke titel binnen 60 tekens, ook voor categorieën en diensten", () => {
    const titels = [
      ...vastePaginas.map((pagina) => paginaMetadata(pagina).title),
      ...categorieen.map((c) => categorieMetadata(c.slug).title),
      ...alleDiensten().map(
        ({ categorie, dienst }) =>
          dienstMetadata(categorie.slug, dienst.slug).title,
      ),
    ];
    for (const titel of titels) {
      expect(titel).toMatchObject({ absolute: expect.any(String) });
      const tekst = (titel as { absolute: string }).absolute;
      expect(tekst.length, tekst).toBeLessThanOrEqual(maxTitelLengte);
      expect(tekst).not.toMatch(/Groningen.*Groningen/);
    }
  });

  it("zet de naam alleen achter de titel als die dan binnen 60 tekens blijft", () => {
    expect(zoekTitel("Kort")).toBe("Kort | SignUp Reclame");
    const lang = "x".repeat(50);
    expect(zoekTitel(lang)).toBe(lang);
  });

  it("vat een categorie samen met haar diensten", () => {
    const meta = categorieMetadata("ontwerp");
    expect(meta.title).toEqual({
      absolute: "Ontwerp, DTP & maatwerk in Groningen | SignUp Reclame",
    });
    expect(meta.description).toContain("DTP & bestandsvoorbereiding");
    expect(meta.description).toContain("demontage & verwijdering");
    // Het werkgebied vooraan, binnen de ~160 tekens die zoekmachines tonen.
    expect(String(meta.description).slice(0, 160)).toContain(
      "in Groningen, Friesland en Drenthe",
    );
    expect(meta.alternates?.canonical).toBe("/diensten/ontwerp");
  });

  it("noemt de dienst in de metadata van een dienstpagina", () => {
    const meta = dienstMetadata("raamfolie", "zandstraalfolie");
    expect(meta.title).toEqual({
      absolute: "Zandstraalfolie in Groningen | SignUp Reclame",
    });
    expect(meta.description).toContain("Privacyfolie");
    expect(meta.alternates?.canonical).toBe(
      "/diensten/raamfolie/zandstraalfolie",
    );
  });

  it("geeft elke pagina eigen Open Graph-gegevens met de vaste velden", () => {
    const voorbeelden = [
      [paginaMetadata(paginas.contact), paginas.contact.pad],
      [categorieMetadata("gevelreclame"), "/diensten/gevelreclame"],
      [
        dienstMetadata("voertuigreclame", "carwrapping"),
        "/diensten/voertuigreclame/carwrapping",
      ],
    ] as const;
    for (const [meta, pad] of voorbeelden) {
      expect(meta.openGraph, pad).toMatchObject({
        locale: "nl_NL",
        siteName: "SignUp Reclame",
        type: "website",
        url: pad,
        description: meta.description,
      });
      expect(meta.openGraph?.title, pad).toBeTruthy();
    }
  });

  it("geeft lege metadata voor onbekende of verkeerd gecombineerde slugs", () => {
    expect(categorieMetadata("bestaat-niet")).toEqual({});
    expect(dienstMetadata("interieur", "autobelettering")).toEqual({});
  });

  it("houdt omschrijvingen van vaste pagina's onder 160 tekens", () => {
    for (const pagina of vastePaginas) {
      expect(pagina.omschrijving.length, pagina.pad).toBeLessThanOrEqual(160);
    }
  });
});
