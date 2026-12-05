import { describe, expect, it } from "vitest";

import {
  gekozenBestanden,
  maxTotaleGrootte,
  opslagTypen,
  toegestaneExtensies,
  valideerUploads,
  type Bestand,
} from "@/lib/offerte/uploads";
import { site } from "@/content/site";

const bestand = (naam: string, bytes = 1): Bestand => ({
  naam,
  type: "application/octet-stream",
  inhoud: new Uint8Array(bytes),
});

const leegVeld = bestand("", 0);

describe("valideerUploads", () => {
  it("kijkt naar de extensie, niet naar de rest van de naam", () => {
    expect(valideerUploads([bestand("logo.def.PNG")]).ok).toBe(true);
    expect(valideerUploads([bestand("pdf")]).ok).toBe(false);
    expect(valideerUploads([bestand("logo.pdf.exe")]).ok).toBe(false);
    expect(valideerUploads([bestand("logo.svg")]).ok).toBe(false);
    expect(valideerUploads([bestand("logo.")]).ok).toBe(false);
  });

  it("weigert een naamloos bestand met inhoud", () => {
    expect(valideerUploads([bestand("", 5)]).ok).toBe(false);
  });

  it("telt lege bestandsvelden niet mee voor het maximum", () => {
    const tien = Array.from({ length: 10 }, (_, i) => bestand(`f${i}.jpg`));
    expect(valideerUploads([...tien, leegVeld, leegVeld]).ok).toBe(true);
  });

  it("staat precies de maximale totale grootte toe, en geen byte meer", () => {
    expect(valideerUploads([bestand("a.pdf", maxTotaleGrootte)]).ok).toBe(true);
    expect(valideerUploads([bestand("a.pdf", maxTotaleGrootte + 1)]).ok).toBe(
      false,
    );
  });

  it("wijst bij te grote bestanden de weg naar e-mail", () => {
    const resultaat = valideerUploads([bestand("a.pdf", maxTotaleGrootte + 1)]);
    expect(resultaat.ok).toBe(false);
    if (!resultaat.ok) {
      expect(resultaat.fout).toContain(
        `${maxTotaleGrootte / (1024 * 1024)} MB`,
      );
      expect(resultaat.fout).toContain(site.email);
    }
  });

  it("geeft een Nederlandse melding die de klant met je aanspreekt", () => {
    const teVeel = Array.from({ length: 11 }, (_, i) => bestand(`f${i}.pdf`));
    const resultaat = valideerUploads(teVeel);
    expect(resultaat.ok).toBe(false);
    if (!resultaat.ok) expect(resultaat.fout).toMatch(/\bje\b/i);

    const verkeerd = valideerUploads([bestand("offerte.docx")]);
    expect(verkeerd.ok).toBe(false);
    if (!verkeerd.ok) expect(verkeerd.fout).toContain("offerte.docx");
  });
});

describe("gekozenBestanden", () => {
  it("laat alleen lege bestandsvelden weg", () => {
    const logo = bestand("logo.ai", 3);
    const leegMaarBenoemd = bestand("leeg.pdf", 0);
    expect(gekozenBestanden([leegVeld, logo, leegMaarBenoemd])).toEqual([
      logo,
      leegMaarBenoemd,
    ]);
  });

  it("herkent het lege bestandsveld zoals Next.js het op de server aflevert", () => {
    // Busboy slaat een lege bestandsnaam over; React maakt er dan "undefined" van.
    const vanServer = bestand("undefined", 0);
    expect(gekozenBestanden([vanServer])).toEqual([]);
    expect(valideerUploads([vanServer])).toEqual({ ok: true });
    // Met inhoud is het wel een echt bestand.
    expect(gekozenBestanden([bestand("undefined", 1)])).toHaveLength(1);
  });
});

describe("opslagTypen", () => {
  it("geeft elke toegestane extensie een type, en niets anders", () => {
    expect(Object.keys(opslagTypen).sort()).toEqual(
      [...toegestaneExtensies].sort(),
    );
  });
});
