import { describe, expect, it } from "vitest";

import {
  belLink,
  internationaalNummer,
  mailLink,
  whatsappLink,
} from "@/lib/beheer/contact";

describe("internationaalNummer", () => {
  it.each([
    ["06 12 34 56 78", "31612345678"],
    ["0612345678", "31612345678"],
    ["06-12345678", "31612345678"],
    ["(050) 123 45 67", "31501234567"],
    ["050-1234567", "31501234567"],
    ["+31 6 12345678", "31612345678"],
    ["+31 (0)6 12345678", "31612345678"],
    ["+31 06 12345678", "31612345678"],
    ["0031 6 12345678", "31612345678"],
    ["31612345678", "31612345678"],
    ["+49 170 1234567", "491701234567"],
    ["0049 170 1234567", "491701234567"],
    ["+32 470 12 34 56", "32470123456"],
  ])("%s wordt %s", (invoer, verwacht) => {
    expect(internationaalNummer(invoer)).toBe(verwacht);
  });

  it.each([
    "",
    "06 1234",
    "06 12 34 56 78 9",
    "+31 6 1234567",
    "+31 6 123456789",
    "612345678",
    "+0 123456789",
    "06 12 34 56 78 bel na 5",
    "javascript:alert(1)",
  ])("weigert %j", (invoer) => {
    expect(internationaalNummer(invoer)).toBeUndefined();
  });
});

describe("links", () => {
  it("maakt WhatsApp- en bellinks met het internationale nummer", () => {
    expect(whatsappLink("31612345678")).toBe("https://wa.me/31612345678");
    expect(belLink("31612345678")).toBe("tel:+31612345678");
  });

  it("gebruikt dezelfde controle als het offerteformulier", () => {
    expect(mailLink("o'brien+offerte@sub.voorbeeld.nl", "x")).toBe(
      "mailto:o'brien+offerte@sub.voorbeeld.nl?subject=x",
    );
  });

  it("maakt een mailto-link met een gecodeerd onderwerp", () => {
    expect(mailLink("fleur@voorbeeld.nl", "Je aanvraag (abc)")).toBe(
      "mailto:fleur@voorbeeld.nl?subject=Je%20aanvraag%20(abc)",
    );
  });

  it("geeft geen mailto-link bij een vreemd adres", () => {
    for (const adres of [
      "a@b.nl?bcc=iemand@ander.nl",
      "a@b.nl,c@d.nl",
      "a b@c.nl",
      "geen-adres",
      "a@b",
      "a%40b@c.nl",
      "a#x@b.nl",
      "a@b.nl#x",
      "a@b.nl\r\nBcc: x@y.nl",
      "a@b.nl\n",
      `${"a".repeat(250)}@b.nl`,
    ]) {
      expect(mailLink(adres, "x"), adres).toBeUndefined();
    }
  });
});
