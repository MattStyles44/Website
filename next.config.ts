import type { NextConfig } from "next";

import { nextRedirects } from "./src/content/redirects";
// Validate environment variables at startup (dev, build and start).
import { controleerBuild, env } from "./src/env";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
];

export const nextConfig: NextConfig = {
  // De APP_URL van de build, in de code ingevuld (src/env.ts). Canonical,
  // sitemap en indexering liggen bij de build vast; zo zijn ze één geheel.
  env: { APP_URL: env.APP_URL },
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  images: {
    // Foto's van projecten en diensten komen van het CDN van Sanity
    // (src/lib/cms/bron.ts laat alleen die adressen door).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.sanity.io",
        port: "",
        pathname: "/images/**",
      },
    ],
  },
  experimental: {
    serverActions: {
      // Het offerteformulier mag samen 20 MiB aan bestanden meesturen
      // (src/lib/offerte/uploads.ts). De limiet geldt voor het hele verzoek,
      // dus met ruimte voor de velden en de multipart-overhead. De reverse
      // proxy op de server moet minstens zoveel doorlaten (nginx:
      // client_max_body_size 21m). Op Vercel-previews blijft 4,5 MB de grens.
      bodySizeLimit: "21mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Oude URL's van de WordPress-site naar de nieuwe pagina's (308 permanent).
  async redirects() {
    return nextRedirects();
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

/**
 * De config als functie, zodat de build weet in welke fase hij is: een
 * productiebuild zonder verplichte variabelen wordt geweigerd.
 */
export default function config(fase: string): NextConfig {
  controleerBuild(env, fase);
  return nextConfig;
}
