import { describe, expect, it, vi } from "vitest";

import {
  codeWaarschuwingsMail,
  stuurCodeWaarschuwing,
} from "@/lib/beheer/waarschuwing";
import { geheugenTransport, type MailTransport } from "@/lib/mail";

describe("waarschuwing na verkeerde codes", () => {
  it("legt uit wat er gebeurde en linkt naar wachtwoord vergeten", () => {
    const mail = codeWaarschuwingsMail(
      "jan@voorbeeld.nl",
      "https://www.sign-up.nl",
    );
    expect(mail.aan).toBe("jan@voorbeeld.nl");
    expect(mail.onderwerp).toBe(
      "Verkeerde codes bij het inloggen op het beheer",
    );
    expect(mail.tekst).toContain("op al je apparaten uitgelogd");
    expect(mail.tekst).toContain(
      "https://www.sign-up.nl/beheer/wachtwoord-vergeten",
    );
    expect(mail.html).toContain(
      'href="https://www.sign-up.nl/beheer/wachtwoord-vergeten"',
    );
    expect(mail.bijlagen).toEqual([]);
  });

  it("verstuurt via het transport", async () => {
    const transport = geheugenTransport();
    await stuurCodeWaarschuwing("jan@voorbeeld.nl", transport);
    expect(transport.verstuurd.map((m) => m.aan)).toEqual(["jan@voorbeeld.nl"]);
  });

  it("logt een fout zonder het adres en gooit niet", async () => {
    const fout = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const kapot: MailTransport = {
      verstuur: async () => {
        throw new Error("Resend onbereikbaar");
      },
    };
    await expect(
      stuurCodeWaarschuwing("jan@voorbeeld.nl", kapot),
    ).resolves.toBeUndefined();
    expect(fout.mock.calls.flat().join(" ")).not.toContain("jan@voorbeeld.nl");
  });
});
