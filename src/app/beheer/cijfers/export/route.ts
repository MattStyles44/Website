/**
 * De cijfers als CSV downloaden (/beheer/cijfers/export?van=…&tot=…).
 *
 * Zelfde toegang als de pagina: alleen een actieve beheerder met code-app
 * (actieBeheerder), en de gegevens alleen met diens JWT, zodat de
 * toegangsregels van de database gelden. Nooit met de geheime sleutel.
 * Per aanvraag alleen maand, dienst, grote klus, status en reactietijd:
 * geen persoonsgegevens (zie src/lib/beheer/csv.ts).
 */
import { connection, NextResponse } from "next/server";

import {
  berekenCijfers,
  kiesbareMaanden,
  leesPeriode,
  maandenTussen,
} from "@/lib/beheer/cijfers";
import { haalCijferGegevens } from "@/lib/beheer/cijfers-ophalen";
import { exportBestandsnaam, exportCsv } from "@/lib/beheer/csv";
import { metMelding } from "@/lib/beheer/meldingen";
import { beheerPaden } from "@/lib/beheer/paden";
import { actieBeheerder } from "@/lib/beheer/sessie";

const geenCache = { "Cache-Control": "private, no-store" };

/** Een redirect met 303 (altijd GET), zonder cache. */
function naar(adres: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: { ...geenCache, Location: adres },
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  // Altijd per verzoek: nooit vooraf gerenderd, ook niet als het beheer bij
  // het bouwen (nog) niet is ingesteld.
  await connection();
  const toegang = await actieBeheerder();
  if (toegang === undefined) {
    return naar(metMelding(beheerPaden.start, "geen-toegang"));
  }
  const nu = new Date();
  const periode = leesPeriode(
    Object.fromEntries(new URL(request.url).searchParams),
    kiesbareMaanden(nu),
  );
  const gegevens = await haalCijferGegevens(toegang.client, periode);
  if (gegevens.soort === "mislukt") {
    return naar(metMelding(beheerPaden.cijfers, "export-mislukt"));
  }
  const cijfers = berekenCijfers({
    aanvragen: gegevens.aanvragen,
    reacties: gegevens.reacties,
    maanden: maandenTussen(periode.van, periode.tot),
    nu,
  });
  return new NextResponse(exportCsv(cijfers.regels), {
    status: 200,
    headers: {
      ...geenCache,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportBestandsnaam(periode.van, periode.tot)}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
