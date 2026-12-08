import { describe, expect, it } from "vitest";

import { merkKleuren } from "@/content/merk";
import { nietGevondenHtml } from "@/lib/beheer/niet-gevonden";

describe("nietGevondenHtml", () => {
  const html = nietGevondenHtml();

  it("is een Nederlandse pagina zonder index, met een weg terug", () => {
    expect(html).toMatch(/^<!doctype html><html lang="nl">/);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain("<h1>Aanvraag niet gevonden</h1>");
    expect(html).toContain('href="/beheer/aanvragen"');
  });

  it("gebruikt alleen de merkkleuren, en geen scripts", () => {
    const kleuren = html.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? [];
    const toegestaan: string[] = Object.values(merkKleuren);
    expect(kleuren.length).toBeGreaterThan(0);
    for (const kleur of kleuren) expect(toegestaan).toContain(kleur);
    expect(html).not.toMatch(/<script/i);
  });
});
