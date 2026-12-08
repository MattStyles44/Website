import type { MetadataRoute } from "next";

import { isProductie } from "@/env";
import { telefoonRoute, whatsappRoute } from "@/lib/klikken";

/** Alleen de productiesite mag geïndexeerd worden; previews en testservers niet. */
export function maakRobots(
  instellingen: Parameters<typeof isProductie>[0],
): MetadataRoute.Robots {
  if (!isProductie(instellingen)) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    // De beheeromgeving nooit; die heeft ook noindex (metadata en header).
    // De klikteller ook niet: een zoekmachine die de WhatsApp-link volgt,
    // zou anders als klik tellen (src/lib/klikken.ts).
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/beheer", whatsappRoute, telefoonRoute],
    },
    sitemap: new URL("/sitemap.xml", instellingen.APP_URL).toString(),
  };
}
