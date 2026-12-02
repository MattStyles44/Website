import { describe, expect, it, vi } from "vitest";

import { laadInBeeld, type MaakWaarnemer } from "@/lib/laad-in-beeld";

/** Een nep-waarnemer waarmee de test zelf bepaalt wanneer iets in beeld komt. */
function nepWaarnemer() {
  let melding: ((zichtbaar: boolean) => void) | undefined;
  const waarnemer = { observe: vi.fn(), disconnect: vi.fn() };
  const maak: MaakWaarnemer = (nieuw, opties) => {
    melding = nieuw;
    expect(opties.rootMargin).toBe("200px");
    return waarnemer;
  };
  return { maak, waarnemer, inBeeld: (ja = true) => melding?.(ja) };
}

const element = {} as Element;
const wacht = () => new Promise((klaar) => setTimeout(klaar, 0));

describe("laadInBeeld", () => {
  it("start pas als het element in beeld komt, en maar één keer", async () => {
    const nep = nepWaarnemer();
    const stop = vi.fn();
    const start = vi.fn(async () => ({ stop }));
    laadInBeeld({ element, marge: "200px", start, maakWaarnemer: nep.maak });

    expect(nep.waarnemer.observe).toHaveBeenCalledWith(element);
    nep.inBeeld(false);
    expect(start).not.toHaveBeenCalled();

    nep.inBeeld();
    await wacht();
    expect(start).toHaveBeenCalledOnce();
    expect(nep.waarnemer.disconnect).toHaveBeenCalledOnce();
  });

  it("stopt wat gestart is bij het opruimen", async () => {
    const nep = nepWaarnemer();
    const stop = vi.fn();
    const ruimOp = laadInBeeld({
      element,
      marge: "200px",
      start: async () => ({ stop }),
      maakWaarnemer: nep.maak,
    });
    nep.inBeeld();
    await wacht();
    ruimOp();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("stopt iets dat pas na het opruimen klaar is met starten", async () => {
    const nep = nepWaarnemer();
    const stop = vi.fn();
    let klaar: (waarde: { stop: () => void }) => void = () => {};
    const ruimOp = laadInBeeld({
      element,
      marge: "200px",
      start: () => new Promise<{ stop: () => void }>((los) => (klaar = los)),
      maakWaarnemer: nep.maak,
    });
    nep.inBeeld();
    ruimOp();
    klaar({ stop });
    await wacht();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("start niets als er wordt opgeruimd voordat het in beeld kwam", () => {
    const nep = nepWaarnemer();
    const start = vi.fn(async () => ({ stop: () => {} }));
    const ruimOp = laadInBeeld({
      element,
      marge: "200px",
      start,
      maakWaarnemer: nep.maak,
    });
    ruimOp();
    expect(nep.waarnemer.disconnect).toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});
