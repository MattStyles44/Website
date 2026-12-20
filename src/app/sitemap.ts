import type { MetadataRoute } from "next";

import { projectPad } from "@/content/paginas";
import { env } from "@/env";
import { haalProjecten } from "@/lib/cms";
import { isIndexeerbaar } from "@/lib/projecten";
import { maakSitemap } from "@/lib/seo/sitemap";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const projecten = (await haalProjecten()).filter(isIndexeerbaar);
  return maakSitemap(
    env.APP_URL,
    projecten.map((project) => projectPad(project.slug)),
  );
}
