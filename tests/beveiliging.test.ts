import { describe, expect, it } from "vitest";

import { beveiligingsHeaders, contentSecurityPolicy } from "@/lib/beveiliging";

import nextConfig from "../next.config";

function regel(csp: string, naam: string): string | undefined {
  return csp
    .split(";")
    .map((deel) => deel.trim())
    .find((deel) => deel.startsWith(`${naam} `));
}

describe("contentSecurityPolicy", () => {
  const productie = contentSecurityPolicy({ ontwikkeling: false });

  it("laat in productie niets van andere domeinen toe, behalve foto's van Sanity", () => {
    expect(regel(productie, "default-src")).toBe("default-src 'self'");
    expect(regel(productie, "script-src")).toBe(
      "script-src 'self' 'unsafe-inline'",
    );
    expect(regel(productie, "connect-src")).toBe("connect-src 'self'");
    expect(regel(productie, "img-src")).toContain("https://cdn.sanity.io");
    expect(productie).not.toMatch(/https:\/\/(?!cdn\.sanity\.io)/);
  });

  it("verbiedt inbedden, plug-ins, andere formulierdoelen en een andere basis", () => {
    expect(regel(productie, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(regel(productie, "object-src")).toBe("object-src 'none'");
    expect(regel(productie, "form-action")).toBe("form-action 'self'");
    expect(regel(productie, "base-uri")).toBe("base-uri 'self'");
    expect(productie).toContain("upgrade-insecure-requests");
  });

  it("staat eval en websockets alleen in ontwikkeling toe", () => {
    expect(productie).not.toContain("unsafe-eval");
    expect(productie).not.toContain("ws:");
    const ontwikkeling = contentSecurityPolicy({ ontwikkeling: true });
    expect(regel(ontwikkeling, "script-src")).toContain("'unsafe-eval'");
    expect(regel(ontwikkeling, "connect-src")).toContain("ws:");
    expect(ontwikkeling).not.toContain("upgrade-insecure-requests");
  });
});

describe("beveiligingsHeaders", () => {
  it("zet HSTS zonder subdomeinen, zodat de mail van sign-up.nl erbuiten blijft", () => {
    const hsts = beveiligingsHeaders({ ontwikkeling: false }).find(
      (header) => header.key === "Strict-Transport-Security",
    );
    expect(hsts?.value).toBe("max-age=63072000");
  });

  it("schakelt camera, microfoon en locatie uit", () => {
    const beleid = beveiligingsHeaders({ ontwikkeling: false }).find(
      (header) => header.key === "Permissions-Policy",
    );
    for (const functie of ["camera=()", "microphone=()", "geolocation=()"]) {
      expect(beleid?.value).toContain(functie);
    }
  });

  it("geeft elke pagina deze headers via next.config", async () => {
    const regels = (await nextConfig.headers?.()) ?? [];
    const alles = regels.find((item) => item.source === "/:path*");
    const namen = alles?.headers.map((header) => header.key) ?? [];
    expect(namen).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "Strict-Transport-Security",
        "Permissions-Policy",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
      ]),
    );
  });
});
