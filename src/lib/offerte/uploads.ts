/**
 * Controle van de bestanden bij een offerteaanvraag (docs/processen.md:
 * upload van EPS, AI, PDF, JPG en PNG).
 */

import { site } from "@/content/site";

export interface Bestand {
  naam: string;
  type: string;
  inhoud: Uint8Array;
}

export const toegestaneExtensies = [
  "eps",
  "ai",
  "pdf",
  "jpg",
  "jpeg",
  "png",
] as const;

/**
 * Het type waarmee de server een bestand bewaart (o.a. in de storage-bucket
 * bijlagen), per extensie. De server bepaalt het zelf uit de gecontroleerde
 * extensie: het type dat de browser meestuurt verschilt per systeem (EPS en
 * AI komen vaak als application/octet-stream). Verkleinde foto's zijn JPG.
 * De bucket in supabase/migrations staat precies deze typen toe.
 */
export const opslagTypen = {
  eps: "application/postscript",
  ai: "application/postscript",
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
} as const satisfies Record<(typeof toegestaneExtensies)[number], string>;

export const maxBestanden = 10;

/**
 * Samen maximaal 20 MiB. De site draait op een eigen server, dus de grens van
 * 4,5 MB per verzoek van Vercel geldt niet meer. 20 MiB past ruim in een mail
 * van Resend (maximaal 40 MB, bijlagen tellen na base64 ongeveer 4/3 mee).
 * Grote foto's verkleint het formulier eerst (src/components/offerte/verkleinen.ts).
 */
export const maxTotaleGrootte = 20 * 1024 * 1024;

/**
 * Een leeg bestandsveld: de browser stuurt dan een naamloos bestand van 0
 * bytes mee. Op de server heet dat bestand "undefined": de multipart-parser
 * van Next.js (busboy) slaat een lege bestandsnaam over, en React maakt er
 * dan `new File(inhoud, undefined)` van. Beide vormen tellen als leeg.
 */
export function isLeegBestandsveld(bestand: Bestand): boolean {
  return (
    bestand.inhoud.byteLength === 0 &&
    (bestand.naam === "" || bestand.naam === "undefined")
  );
}

/** De bestanden die echt zijn gekozen, zonder lege bestandsvelden. */
export function gekozenBestanden(bestanden: Bestand[]): Bestand[] {
  return bestanden.filter((bestand) => !isLeegBestandsveld(bestand));
}

export function extensie(naam: string): string | undefined {
  const punt = naam.lastIndexOf(".");
  return punt === -1 ? undefined : naam.slice(punt + 1).toLowerCase();
}

function isToegestaan(naam: string): boolean {
  const ext = extensie(naam);
  return (
    ext !== undefined &&
    (toegestaneExtensies as readonly string[]).includes(ext)
  );
}

export function valideerUploads(
  bestanden: Bestand[],
): { ok: true } | { ok: false; fout: string } {
  const gekozen = gekozenBestanden(bestanden);

  if (gekozen.length > maxBestanden) {
    return {
      ok: false,
      fout: `Je kunt maximaal ${maxBestanden} bestanden meesturen.`,
    };
  }

  const verkeerd = gekozen.find((bestand) => !isToegestaan(bestand.naam));
  if (verkeerd) {
    const naam = verkeerd.naam === "" ? "Een bestand" : `"${verkeerd.naam}"`;
    return {
      ok: false,
      fout: `${naam} heeft een bestandstype dat we niet accepteren. Stuur een EPS-, AI-, PDF-, JPG- of PNG-bestand.`,
    };
  }

  const totaal = gekozen.reduce(
    (som, bestand) => som + bestand.inhoud.byteLength,
    0,
  );
  if (totaal > maxTotaleGrootte) {
    return {
      ok: false,
      fout: `Je bestanden zijn samen groter dan ${maxTotaleGrootte / (1024 * 1024)} MB. Stuur minder of kleinere bestanden, of mail grote bestanden na je aanvraag naar ${site.email}.`,
    };
  }

  return { ok: true };
}
