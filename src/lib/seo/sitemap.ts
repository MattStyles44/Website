import type { MetadataRoute } from "next";

import { allePaden } from "@/content/paginas";

/**
 * De sitemap: elke pagina als absolute URL. Bewust zonder lastModified: er is
 * (nog) geen wijzigingsdatum per pagina, en één datum voor alle pagina's (de
 * build) negeren zoekmachines. Zodra Sanity per document `_updatedAt`
 * doorgeeft, kan die hier per pagina bij. `extraPaden` zijn pagina's uit het
 * CMS, zoals projecten met genoeg inhoud (zie isIndexeerbaar).
 */
export function maakSitemap(
  basis: string,
  extraPaden: readonly string[] = [],
): MetadataRoute.Sitemap {
  return [...allePaden(), ...extraPaden].map((pad) => ({
    url: new URL(pad, basis).toString(),
  }));
}
