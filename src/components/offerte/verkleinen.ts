/**
 * Verkleint grote foto's in de browser voordat ze worden verstuurd. Een
 * telefoonfoto is vaak 3 tot 8 MB; voor een offerte is een foto van 2560
 * pixels breed ruim genoeg. Alleen JPG-foto's: logo's (EPS, AI, PDF, PNG)
 * blijven zoals ze zijn, want daar telt elk detail.
 *
 * Lukt het verkleinen niet (oude browser, kapotte foto), dan gaat het
 * origineel mee. De bezoeker merkt er niets van.
 */

/** De langste zijde van een verkleinde foto, in pixels. */
export const maxZijde = 2560;

/** Kleinere foto's laten we met rust. */
export const verkleinVanafBytes = 1.5 * 1024 * 1024;

/** JPG-kwaliteit van de verkleinde foto (0 tot 1). */
const kwaliteit = 0.85;

function isJpg(bestand: Pick<File, "name" | "type">): boolean {
  return bestand.type === "image/jpeg" || /\.jpe?g$/i.test(bestand.name.trim());
}

/** Of een gekozen bestand een foto is die we verkleinen. */
export function moetVerkleinen(bestand: Pick<File, "name" | "type" | "size">) {
  return isJpg(bestand) && bestand.size > verkleinVanafBytes;
}

/** De nieuwe afmetingen: de langste zijde hooguit `max`, verhouding gelijk. */
export function doelMaat(
  breedte: number,
  hoogte: number,
  max: number = maxZijde,
): { breedte: number; hoogte: number } {
  const langste = Math.max(breedte, hoogte);
  if (langste <= max) return { breedte, hoogte };
  const schaal = max / langste;
  return {
    breedte: Math.max(1, Math.round(breedte * schaal)),
    hoogte: Math.max(1, Math.round(hoogte * schaal)),
  };
}

async function verkleinFoto(bestand: File): Promise<File> {
  // De draaiing uit de foto (EXIF) wordt toegepast, zodat staande foto's staan.
  const beeld = await createImageBitmap(bestand, {
    imageOrientation: "from-image",
  });
  try {
    const maat = doelMaat(beeld.width, beeld.height);
    const doek = document.createElement("canvas");
    doek.width = maat.breedte;
    doek.height = maat.hoogte;
    const context = doek.getContext("2d");
    if (context === null) return bestand;
    context.drawImage(beeld, 0, 0, maat.breedte, maat.hoogte);
    const blob = await new Promise<Blob | null>((klaar) =>
      doek.toBlob(klaar, "image/jpeg", kwaliteit),
    );
    if (blob === null || blob.size >= bestand.size) return bestand;
    return new File([blob], bestand.name, {
      type: "image/jpeg",
      lastModified: bestand.lastModified,
    });
  } finally {
    beeld.close();
  }
}

/**
 * Verkleint de grote foto's in een lijst; de rest blijft zoals het is, in
 * dezelfde volgorde. Een foto die niet lukt, gaat als origineel mee.
 */
export async function verkleinFotos(bestanden: readonly File[]) {
  // Eén voor één: een volle foto kost honderden MB geheugen, en meerdere
  // tegelijk kan een telefoon niet aan.
  const uit: File[] = [];
  for (const bestand of bestanden) {
    if (!moetVerkleinen(bestand)) {
      uit.push(bestand);
      continue;
    }
    try {
      uit.push(await verkleinFoto(bestand));
    } catch {
      uit.push(bestand);
    }
  }
  return uit;
}
