/**
 * De privacyverklaring (src/content/privacy.ts en /privacy): de feiten uit
 * de code en docs/ staan erin, en de pagina toont ze met een datum.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "@/app/(site)/privacy/page";
import { privacyVerklaring } from "@/content/privacy";
import { site, vestiging } from "@/content/site";

const tekst = [
  privacyVerklaring.intro,
  ...privacyVerklaring.blokken.flatMap((blok) => [
    blok.titel,
    ...(blok.alineas ?? []),
    ...(blok.lijst ?? []),
    ...(blok.slot ?? []),
  ]),
].join("\n");

describe("privacyverklaring", () => {
  it("noemt wie verantwoordelijk is, met KvK-nummer en contact", () => {
    expect(tekst).toContain(site.naam);
    expect(tekst).toContain("KvK-nummer: 42173927");
    expect(tekst).toContain(site.email);
    expect(tekst).toContain(site.telefoon.weergave);
    if (vestiging !== undefined) expect(tekst).toContain(vestiging.straat);
  });

  it("noemt de gegevens van het formulier en de bijlagen", () => {
    for (const woord of [
      "naam, e-mailadres, telefoonnummer en plaats",
      "bedrijf",
      "toelichting",
      "afspraakverzoek",
      "EPS, AI, PDF, JPG of PNG",
    ]) {
      expect(tekst).toContain(woord);
    }
  });

  it("noemt de verwerkers, zonder de naam van de hostingpartij te verzinnen", () => {
    expect(tekst).toContain("onze hostingpartij (servers in de EU)");
    expect(tekst).toContain("Resend");
    expect(tekst).toContain("MXroute");
    expect(tekst).toContain("Supabase (servers in Frankfurt, Duitsland)");
    expect(tekst).toContain("Sanity");
  });

  it("noemt de bewaartermijnen, de klikteller en geen tracking-cookies", () => {
    expect(tekst).toContain(
      "op de website en in de beheeromgeving: 12 maanden na ontvangst",
    );
    // Eerlijk over de kopieën buiten de website.
    expect(tekst).toContain("mailbox");
    expect(tekst).toContain("back-ups");
    expect(tekst).toContain("24 maanden");
    expect(tekst).toMatch(/alleen aantallen/);
    expect(tekst).toContain("geen cookies om je te volgen");
    expect(tekst).toMatch(/WhatsApp en bellen[^]*zonder cookies/);
  });

  it("noemt de rechten en de Autoriteit Persoonsgegevens", () => {
    for (const woord of [
      "in te zien",
      "te verbeteren",
      "te verwijderen",
      "Autoriteit Persoonsgegevens",
    ]) {
      expect(tekst).toContain(woord);
    }
  });

  it("spreekt de lezer aan met je, niet met u", () => {
    expect(tekst).not.toMatch(/\b(u|uw)\b/i);
  });

  it("heeft een geldige datum van bijwerken", () => {
    expect(privacyVerklaring.bijgewerkt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(privacyVerklaring.bijgewerkt))).toBe(false);
  });

  it("toont de verklaring op /privacy, met datum en een kop per onderdeel", () => {
    const html = renderToStaticMarkup(PrivacyPage());
    expect(html).toContain("Laatst bijgewerkt op");
    expect(html).toContain(`<time dateTime="${privacyVerklaring.bijgewerkt}"`);
    expect(html).toContain("9 december 2026");
    for (const blok of privacyVerklaring.blokken) {
      expect(html).toContain(`id="${blok.id}-kop"`);
    }
    expect(html).not.toContain("volgt binnenkort");
  });
});
