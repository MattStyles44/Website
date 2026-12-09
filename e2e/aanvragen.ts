/**
 * Testaanvragen voor de end-to-end-tests van het dashboard. Ze komen in de
 * lokale Supabase (doel.ts) zoals de server ze neerzet: eerst de bestanden in
 * de bucket, dan importeer_aanvraag() met de geheime sleutel van de lokale
 * stack (alleen in tests). Met `opSchijf` staat de aanvraag ook in de
 * DATA_DIR van de testserver, met de markering van een mislukte mail.
 *
 * Alle gegevens zijn verzonnen.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { verwijderAanvragenLokaal } from "../tests/supabase/opruimen";
import { e2eDataDir, markering } from "./data";
import { lokaleSupabase } from "./doel";
import { service } from "./hulp";

export interface TestAanvraag {
  id: string;
  naam: string;
  bijlage: string;
  /** De map op schijf (alleen met `opSchijf`). */
  map?: string;
}

const gezet: string[] = [];

/** Een PDF-bestandje als bijlage. */
const pdf = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);

export async function zetAanvraag(opties: {
  naam: string;
  bedrijf?: string;
  plaats: string;
  categorie?: string;
  dienst?: string;
  details?: Record<string, string | number>;
  groteKlus?: boolean;
  verdacht?: boolean;
  mailMislukt?: boolean;
  opSchijf?: boolean;
  ontvangen?: Date;
}): Promise<TestAanvraag> {
  const id = randomUUID();
  gezet.push(id);
  const ontvangen = (opties.ontvangen ?? new Date()).toISOString();
  const bijlage = "Logo ontwerp (definitief).pdf";
  const aanvraag = {
    naam: opties.naam,
    ...(opties.bedrijf ? { bedrijfsnaam: opties.bedrijf } : {}),
    email: `${opties.naam.split(" ")[0]?.toLowerCase()}@voorbeeld.test`,
    telefoon: "06 12 34 56 78",
    plaats: opties.plaats,
    toelichting: "Graag een offerte.\nBel gerust tussen 9 en 5.",
    categorie: opties.categorie ?? "voertuigreclame",
    ...(opties.dienst === undefined ? {} : { dienst: opties.dienst }),
    details: opties.details ?? { merk: "Volkswagen", aantalVoertuigen: 2 },
  };
  const record = {
    versie: 1,
    id,
    ontvangen,
    groteKlus: opties.groteKlus ?? false,
    aanvraag,
    bijlagen: [
      {
        naam: bijlage,
        type: "application/pdf",
        bytes: pdf.byteLength,
        bestand: "bijlage-1.pdf",
      },
    ],
  };

  const opslagpad = `${id}/bijlage-1.pdf`;
  const upload = await service.storage
    .from("bijlagen")
    .upload(opslagpad, pdf, { contentType: "application/pdf", upsert: true });
  if (upload.error) throw upload.error;
  const { error } = await service.rpc("importeer_aanvraag", {
    rij: {
      id,
      ontvangen,
      verdacht: opties.verdacht ?? false,
      mail_mislukt: opties.mailMislukt ?? false,
      grote_klus: record.groteKlus,
      categorie: aanvraag.categorie,
      dienst: opties.dienst ?? null,
      naam: aanvraag.naam,
      bedrijf: opties.bedrijf ?? null,
      email: aanvraag.email,
      telefoon: aanvraag.telefoon,
      plaats: aanvraag.plaats,
      toelichting: aanvraag.toelichting,
      details: aanvraag.details,
      record,
    },
    bijlagen: [
      {
        naam: bijlage,
        type: "application/pdf",
        bytes: pdf.byteLength,
        opslagpad,
      },
    ],
  });
  if (error) throw error;

  let map: string | undefined;
  if (opties.opSchijf) {
    map = path.join(
      e2eDataDir(),
      "aanvragen",
      `${ontvangen.slice(0, 10)}-${id}`,
    );
    mkdirSync(map, { recursive: true, mode: 0o700 });
    writeFileSync(
      path.join(map, "aanvraag.json"),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    writeFileSync(path.join(map, "bijlage-1.pdf"), pdf);
    if (opties.mailMislukt) {
      writeFileSync(path.join(map, markering), "Test.\n");
    }
  }
  return { id, naam: opties.naam, bijlage, ...(map ? { map } : {}) };
}

/**
 * Verwijdert de testaanvragen van deze run (rijen rechtstreeks in de lokale
 * database, zodat ze ook niet als bijdrage in de maandcijfers komen, en de
 * bestanden via de Storage API).
 */
export async function ruimAanvragenOp(): Promise<void> {
  const ids = gezet.splice(0);
  await verwijderAanvragenLokaal(lokaleSupabase().db, ids);
  for (const id of ids) {
    await service.storage.from("bijlagen").remove([`${id}/bijlage-1.pdf`]);
  }
}
