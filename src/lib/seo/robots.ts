import type { MetadataRoute } from "next";

import { isProductie } from "@/env";

/** Alleen de productiesite mag geïndexeerd worden; previews en testservers niet. */
export function maakRobots(
  instellingen: Parameters<typeof isProductie>[0],
): MetadataRoute.Robots {
  if (!isProductie(instellingen)) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: new URL("/sitemap.xml", instellingen.APP_URL).toString(),
  };
}
