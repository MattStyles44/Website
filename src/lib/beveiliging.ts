/**
 * De beveiligingsheaders van de site (next.config.ts).
 *
 * Content-Security-Policy zonder nonce: een nonce maakt elke pagina dynamisch
 * en past niet bij Partial Prerendering (zie de CSP-gids van Next.js). Inline
 * scripts van Next.js zelf blijven dus toegestaan; al het andere is dicht. De
 * site laadt niets van andere domeinen: lettertypen zijn zelf gehost en foto's
 * van Sanity lopen via de eigen beeldoptimalisatie (/_next/image).
 */

export interface Header {
  key: string;
  value: string;
}

export function contentSecurityPolicy(opties: { ontwikkeling: boolean }) {
  const regels: Record<string, string[]> = {
    "default-src": ["'self'"],
    // React heeft in ontwikkeling eval nodig voor foutmeldingen.
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      ...(opties.ontwikkeling ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://cdn.sanity.io"],
    "font-src": ["'self'"],
    // Ontwikkeling: de dev-server ververst de pagina via een websocket.
    "connect-src": ["'self'", ...(opties.ontwikkeling ? ["ws:"] : [])],
    "frame-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
  };
  const tekst = Object.entries(regels)
    .map(([naam, bronnen]) => `${naam} ${bronnen.join(" ")}`)
    .join("; ");
  return opties.ontwikkeling ? tekst : `${tekst}; upgrade-insecure-requests`;
}

export function beveiligingsHeaders(opties: {
  ontwikkeling: boolean;
}): Header[] {
  return [
    {
      key: "Content-Security-Policy",
      value: contentSecurityPolicy(opties),
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Voor oude browsers die frame-ancestors niet kennen.
    { key: "X-Frame-Options", value: "DENY" },
    // Alleen via HTTPS, twee jaar lang; browsers negeren dit over http.
    // Zonder includeSubDomains: de header komt van www.sign-up.nl, en
    // subdomeinen daarvan gebruikt de site niet. Geen preload: dat is
    // moeilijk terug te draaien.
    { key: "Strict-Transport-Security", value: "max-age=63072000" },
    {
      key: "Permissions-Policy",
      value:
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
