import { describe, expect, it } from "vitest";

import {
  formatKortMoment,
  formatMoment,
  logregelTekst,
  wieNaam,
  type Logregel,
} from "@/lib/beheer/weergave";

function regel(actie: string, details: Record<string, unknown> = {}): Logregel {
  return { id: 1, wie: null, actie, details, tijd: "2026-12-08T10:00:00Z" };
}

describe("tijden", () => {
  it("toont tijden in Nederlandse tijd (winter en zomer)", () => {
    expect(formatMoment("2026-12-08T13:05:00Z")).toBe(
      "8 december 2026 om 14:05",
    );
    expect(formatMoment("2026-07-01T22:30:00Z")).toBe("2 juli 2026 om 00:30");
    expect(formatKortMoment("2026-12-08T13:05:00Z")).toMatch(
      /^8 dec\.? 2026,? 14:05$/,
    );
  });
});

describe("logregelTekst", () => {
  it("beschrijft elke actie zonder klantgegevens", () => {
    expect(
      logregelTekst(
        regel("status_gewijzigd", { van: "nieuw", naar: "offerte_verstuurd" }),
      ),
    ).toBe("Status van Nieuw naar Offerte verstuurd");
    expect(logregelTekst(regel("verdacht_gewijzigd", { naar: true }))).toBe(
      "Gemarkeerd als spam",
    );
    expect(logregelTekst(regel("verdacht_gewijzigd", { naar: false }))).toBe(
      "Vrijgegeven: geen spam",
    );
    expect(logregelTekst(regel("notitie_toegevoegd"))).toBe(
      "Notitie toegevoegd",
    );
    expect(logregelTekst(regel("mail_mislukt"))).toBe(
      "Interne mail niet aangekomen",
    );
    expect(logregelTekst(regel("mail_afgehandeld"))).toBe(
      "Mislukte mail afgehandeld",
    );
    expect(logregelTekst(regel("iets_nieuws"))).toBe("iets nieuws");
    expect(
      logregelTekst(regel("status_gewijzigd", { van: 1, naar: "<b>" })),
    ).toBe("Status van onbekend naar onbekend");
  });
});

describe("wieNaam", () => {
  const namen = new Map([["u1", "Eva Eigenaar"]]);
  it("geeft de naam van de beheerder, of zegt wie het anders was", () => {
    expect(wieNaam("u1", namen)).toBe("Eva Eigenaar");
    expect(wieNaam(null, namen)).toBe("de website");
    expect(wieNaam("weg", namen)).toBe("een verwijderde beheerder");
  });
});
