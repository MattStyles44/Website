import * as OTPAuth from "otpauth";
import { describe, expect, it } from "vitest";

import { codeAppNaam, otpauthUri, qrDataUrl } from "@/lib/beheer/qr";

describe("QR-code voor de code-app", () => {
  const geheim = "DKDSCNAZA5FDHITQ3LOACL7NTEIAMKIR";

  it("maakt een otpauth-URI die een code-app begrijpt", () => {
    const uri = otpauthUri("jan@voorbeeld.nl", geheim);
    const totp = OTPAuth.URI.parse(uri);
    expect(totp).toBeInstanceOf(OTPAuth.TOTP);
    expect(totp.issuer).toBe(codeAppNaam);
    expect(totp.label).toBe("jan@voorbeeld.nl");
    expect(totp.secret.base32).toBe(geheim);
    expect((totp as OTPAuth.TOTP).period).toBe(30);
    expect(totp.digits).toBe(6);
  });

  it("geeft een kleine SVG als data-URL, zonder iets van buiten", async () => {
    const url = await qrDataUrl(otpauthUri("jan@voorbeeld.nl", geheim));
    expect(url).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(url.length).toBeLessThan(20_000);
    const svg = Buffer.from(url.split(",")[1] ?? "", "base64").toString();
    expect(svg).toMatch(/^<svg /);
    expect(svg).not.toMatch(/<script|href=/);
  });
});
