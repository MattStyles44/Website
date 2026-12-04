import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Logo, type LogoProps } from "@/components/ui";

const img = (props: LogoProps = {}) =>
  renderToStaticMarkup(createElement(Logo, props));

describe("het logo", () => {
  it("laadt het logo in kleur (de kop, boven de vouw) meteen", () => {
    const markup = img();
    expect(markup).toContain('loading="eager"');
    expect(markup).toContain('src="/brand/signup-logo.svg"');
  });

  it("laadt het witte logo (de footer) pas als het in beeld komt", () => {
    expect(img({ toon: "licht" })).toContain('loading="lazy"');
  });

  it("volgt een opgegeven laadmoment", () => {
    expect(img({ toon: "donker", laden: "lazy" })).toContain('loading="lazy"');
    expect(img({ toon: "licht", laden: "eager" })).toContain('loading="eager"');
  });

  it("heeft een beschrijvende alt-tekst", () => {
    expect(img()).toContain('alt="SignUp Reclame"');
  });
});
