import { describe, expect, it } from "vitest";

import {
  categorieMetadata,
  dienstMetadata,
  paginaMetadata,
  vastePaginas,
} from "@/content/paginas";
import { site } from "@/content/site";

describe("deelafbeelding op vaste pagina's", () => {
  it("verwijst elke vaste pagina, ook de homepage, naar de algemene deelafbeelding", () => {
    // De homepage staat in (site)/, dieper dan app/opengraph-image.tsx; haar
    // eigen `openGraph` zou die afbeelding anders wissen.
    expect(vastePaginas.some((pagina) => pagina.pad === "/")).toBe(true);
    for (const pagina of vastePaginas) {
      expect(paginaMetadata(pagina).openGraph?.images, pagina.pad).toEqual([
        {
          url: "/opengraph-image",
          alt: `${site.naam}: ${site.slogan}`,
          type: "image/png",
          width: 1200,
          height: 630,
        },
      ]);
    }
  });

  it("laat de afbeelding uit de eigen map staan bij categorieën en diensten", () => {
    // Een eigen `images` zou de afbeelding van opengraph-image.tsx in die map overschrijven.
    expect(categorieMetadata("gevelreclame").openGraph).not.toHaveProperty(
      "images",
    );
    expect(
      dienstMetadata("raamfolie", "zandstraalfolie").openGraph,
    ).not.toHaveProperty("images");
  });
});
