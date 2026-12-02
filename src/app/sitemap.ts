import type { MetadataRoute } from "next";

import { env } from "@/env";
import { maakSitemap } from "@/lib/seo/sitemap";

export default function sitemap(): MetadataRoute.Sitemap {
  return maakSitemap(env.APP_URL);
}
