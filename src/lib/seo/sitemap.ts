import type { MetadataRoute } from "next";

import { allePaden } from "@/content/paginas";

/**
 * De sitemap: elke pagina als absolute URL, met de datum van de laatste
 * wijziging. Sanity geeft (nog) geen wijzigingsdatum per pagina door; de
 * route geeft daarom het moment van de build mee.
 */
export function maakSitemap(
  basis: string,
  laatstGewijzigd: Date,
): MetadataRoute.Sitemap {
  return allePaden().map((pad) => ({
    url: new URL(pad, basis).toString(),
    lastModified: laatstGewijzigd,
  }));
}
