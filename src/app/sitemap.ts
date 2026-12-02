import type { MetadataRoute } from "next";
import { cacheLife, cacheTag } from "next/cache";

import { env } from "@/env";
import { cmsTag } from "@/lib/cms/tag";
import { maakSitemap } from "@/lib/seo/sitemap";

/**
 * Het moment van de laatste wijziging: de build, of de laatste keer dat
 * Sanity via de webhook nieuwe inhoud meldde (zelfde tag als de teksten).
 * Gecachet, zodat de sitemap statisch blijft en niet bij elk verzoek "nu" zegt.
 */
async function laatstGewijzigd(): Promise<string> {
  "use cache";
  cacheTag(cmsTag);
  cacheLife("max");
  return new Date().toISOString();
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return maakSitemap(env.APP_URL, new Date(await laatstGewijzigd()));
}
