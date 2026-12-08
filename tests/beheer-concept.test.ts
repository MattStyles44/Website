import { describe, expect, it } from "vitest";

import {
  bewaarConcept,
  conceptBijLaden,
  conceptSleutel,
  leesConcept,
  markeerVerzonden,
  wisAlleConcepten,
  type ConceptOpslag,
} from "@/lib/beheer/concept";

function opslag(): ConceptOpslag &
  Pick<Storage, "length" | "key"> & { inhoud: Map<string, string> } {
  const inhoud = new Map<string, string>();
  return {
    inhoud,
    get length() {
      return inhoud.size;
    },
    key: (index) => [...inhoud.keys()][index] ?? null,
    getItem: (sleutel) => inhoud.get(sleutel) ?? null,
    setItem: (sleutel, waarde) => void inhoud.set(sleutel, waarde),
    removeItem: (sleutel) => void inhoud.delete(sleutel),
  };
}

const sleutel = conceptSleutel("gebruiker-a", "aanvraag-1");

describe("notitieconcept", () => {
  it("bewaart per aanvraag en zet terug na herladen", () => {
    const o = opslag();
    bewaarConcept(o, sleutel, "Halve notitie");
    expect(conceptSleutel("gebruiker-a", "aanvraag-2")).not.toBe(sleutel);
    // Een andere beheerder in hetzelfde tabblad ziet het niet.
    expect(
      conceptBijLaden(o, conceptSleutel("gebruiker-b", "aanvraag-1"), false),
    ).toBeUndefined();
    expect(conceptBijLaden(o, sleutel, false)).toBe("Halve notitie");
    // Ook na een andere melding (bijv. status gewijzigd) blijft hij staan.
    expect(conceptBijLaden(o, sleutel, false)).toBe("Halve notitie");
  });

  it("wist het concept alleen na een geslaagde notitie uit dit tabblad", () => {
    const o = opslag();
    bewaarConcept(o, sleutel, "Gebeld");
    markeerVerzonden(o, sleutel);
    expect(conceptBijLaden(o, sleutel, true)).toBeUndefined();
    expect(leesConcept(o, sleutel)).toBeUndefined();
    expect(o.inhoud.size).toBe(0);
  });

  it("houdt een nieuw concept na herladen van een oude succesmelding", () => {
    const o = opslag();
    bewaarConcept(o, sleutel, "Nieuw concept");
    // Niet net verstuurd: de melding in de URL is van eerder.
    expect(conceptBijLaden(o, sleutel, true)).toBe("Nieuw concept");
  });

  it("houdt het concept als het versturen mislukte", () => {
    const o = opslag();
    bewaarConcept(o, sleutel, "Te lange notitie");
    markeerVerzonden(o, sleutel);
    expect(conceptBijLaden(o, sleutel, false)).toBe("Te lange notitie");
  });

  it("wist een leeg concept, en gooit nooit als de opslag weigert", () => {
    const o = opslag();
    bewaarConcept(o, sleutel, "x");
    bewaarConcept(o, sleutel, "   ");
    expect(leesConcept(o, sleutel)).toBeUndefined();
    const kapot: ConceptOpslag = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(() => bewaarConcept(kapot, sleutel, "x")).not.toThrow();
    expect(() => markeerVerzonden(kapot, sleutel)).not.toThrow();
    expect(conceptBijLaden(kapot, sleutel, true)).toBeUndefined();
  });
});

describe("wisAlleConcepten", () => {
  it("wist bij uitloggen alle concepten, van iedereen, en verder niets", () => {
    const o = opslag();
    bewaarConcept(o, conceptSleutel("a", "aanvraag-1"), "een");
    bewaarConcept(o, conceptSleutel("b", "aanvraag-2"), "twee");
    markeerVerzonden(o, conceptSleutel("a", "aanvraag-1"));
    o.setItem("iets-anders", "blijft");
    wisAlleConcepten(o);
    expect([...o.inhoud.keys()]).toEqual(["iets-anders"]);
  });

  it("gooit niet als de opslag weigert", () => {
    expect(() =>
      wisAlleConcepten({
        get length(): number {
          throw new Error("SecurityError");
        },
        key: () => null,
        removeItem: () => undefined,
      }),
    ).not.toThrow();
  });
});
