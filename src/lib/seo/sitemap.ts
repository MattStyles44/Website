import type { MetadataRoute } from "next";

import { allePaden } from "@/content/paginas";

/**
 * De sitemap: elke pagina als absolute URL. Bewust zonder lastModified: er is
 * (nog) geen wijzigingsdatum per pagina, en één datum voor alle pagina's (de
 * build) negeren zoekmachines. Zodra Sanity per document `_updatedAt`
 * doorgeeft, kan die hier per pagina bij.
 */
export function maakSitemap(basis: string): MetadataRoute.Sitemap {
  return allePaden().map((pad) => ({ url: new URL(pad, basis).toString() }));
}
