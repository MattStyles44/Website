/**
 * De QR-code om een code-app te koppelen, op de server gemaakt als SVG
 * (data-URL). Niet de QR-code van Supabase zelf: die is ruim 400 kB en zou
 * na een foute code opnieuw mee moeten. Deze is een paar kB en volgt alleen
 * uit de sleutel en het e-mailadres, dus de server kan hem altijd opnieuw
 * maken. De browser laadt niets van buiten (CSP: img-src data:).
 */
import "server-only";

import QRCode from "qrcode";

export const codeAppNaam = "SignUp Reclame beheer";

/** De otpauth-URI die een code-app begrijpt (TOTP, 6 cijfers, 30 seconden). */
export function otpauthUri(account: string, geheim: string): string {
  const label = `${encodeURIComponent(codeAppNaam)}:${encodeURIComponent(account)}`;
  // encodeURIComponent, niet URLSearchParams: die maakt van een spatie een
  // "+", en sommige code-apps tonen die letterlijk.
  const parameters = Object.entries({
    secret: geheim,
    issuer: codeAppNaam,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  })
    .map(([naam, waarde]) => `${naam}=${encodeURIComponent(waarde)}`)
    .join("&");
  return `otpauth://totp/${label}?${parameters}`;
}

/** De QR-code van de URI als data-URL met SVG. */
export async function qrDataUrl(uri: string): Promise<string> {
  const svg = await QRCode.toString(uri, {
    type: "svg",
    margin: 2,
    errorCorrectionLevel: "M",
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
