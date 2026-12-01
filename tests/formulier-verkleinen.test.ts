import { describe, expect, it } from "vitest";

import {
  doelMaat,
  maxZijde,
  moetVerkleinen,
  verkleinFotos,
  verkleinVanafBytes,
} from "@/components/offerte/verkleinen";

const groot = verkleinVanafBytes + 1;

describe("moetVerkleinen", () => {
  it("verkleint alleen grote JPG-foto's", () => {
    expect(
      moetVerkleinen({ name: "gevel.jpg", type: "image/jpeg", size: groot }),
    ).toBe(true);
    expect(moetVerkleinen({ name: "IMG_01.JPEG", type: "", size: groot })).toBe(
      true,
    );
    expect(
      moetVerkleinen({
        name: "gevel.jpg",
        type: "image/jpeg",
        size: verkleinVanafBytes,
      }),
    ).toBe(false);
  });

  it("laat logo's en documenten met rust, hoe groot ook", () => {
    for (const [name, type] of [
      ["logo.png", "image/png"],
      ["logo.eps", "application/postscript"],
      ["logo.ai", ""],
      ["schets.pdf", "application/pdf"],
    ]) {
      expect(moetVerkleinen({ name, type, size: groot * 10 }), name).toBe(
        false,
      );
    }
  });
});

describe("doelMaat", () => {
  it("brengt de langste zijde terug naar het maximum, met dezelfde verhouding", () => {
    expect(doelMaat(4032, 3024)).toEqual({ breedte: maxZijde, hoogte: 1920 });
    expect(doelMaat(3024, 4032)).toEqual({ breedte: 1920, hoogte: maxZijde });
  });

  it("vergroot nooit", () => {
    expect(doelMaat(1200, 800)).toEqual({ breedte: 1200, hoogte: 800 });
    expect(doelMaat(maxZijde, 10)).toEqual({ breedte: maxZijde, hoogte: 10 });
  });

  it("houdt een zeer smalle foto minstens 1 pixel hoog", () => {
    expect(doelMaat(100_000, 1, 2560).hoogte).toBe(1);
  });
});

describe("verkleinFotos", () => {
  it("geeft de originelen terug als verkleinen niet lukt, in dezelfde volgorde", async () => {
    // In de testomgeving bestaat createImageBitmap niet: dat is de terugvaloptie.
    const foto = new File([new Uint8Array(groot)], "gevel.jpg", {
      type: "image/jpeg",
    });
    const logo = new File([new Uint8Array(10)], "logo.pdf", {
      type: "application/pdf",
    });
    const uit = await verkleinFotos([logo, foto]);
    expect(uit[0]).toBe(logo);
    expect(uit[1]).toBe(foto);
  });
});
