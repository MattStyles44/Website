/**
 * Een bijlage downloaden. De link op de pagina wijst hierheen; pas bij de
 * klik maakt de server, met de sessie van de beheerder, een tijdelijke link
 * bij Supabase (60 seconden geldig) en stuurt de browser daarheen. Die link
 * dwingt een download af met de oorspronkelijke bestandsnaam: een bestand
 * van een klant wordt nooit in de browser geopend.
 *
 * Alleen voor een actieve beheerder met code-app (actieBeheerder), en alleen
 * met diens JWT, zodat ook de toegangsregel op de opslag geldt. Geen
 * aanvraaggegevens in het antwoord of in het log.
 */
import { NextResponse } from "next/server";

import { maakDownloadLink } from "@/lib/beheer/aanvragen";
import { metMelding } from "@/lib/beheer/meldingen";
import { aanvraagPad, beheerPaden } from "@/lib/beheer/paden";
import { downloadSchema } from "@/lib/beheer/schemas";
import { actieBeheerder } from "@/lib/beheer/sessie";

const koppen = {
  "Cache-Control": "private, no-store",
  // De tijdelijke link (met token) niet als Referer meesturen.
  "Referrer-Policy": "no-referrer",
};

/** Een redirect met 303 (altijd GET), zonder cache. */
function naar(adres: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: { ...koppen, Location: adres },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; bijlage: string }> },
): Promise<NextResponse> {
  const toegang = await actieBeheerder();
  if (toegang === undefined) {
    return naar(metMelding(beheerPaden.start, "geen-toegang"));
  }
  const adres = downloadSchema.safeParse(await params);
  if (!adres.success) {
    return naar(metMelding(beheerPaden.aanvragen, "aanvraag-onbekend"));
  }
  const link = await maakDownloadLink(
    toegang.client,
    adres.data.id,
    adres.data.bijlage,
  );
  if ("fout" in link) {
    return naar(
      link.fout === "niet-gevonden"
        ? metMelding(beheerPaden.aanvragen, "aanvraag-onbekend")
        : link.fout === "geen-toegang"
          ? metMelding(beheerPaden.start, "geen-toegang")
          : metMelding(aanvraagPad(adres.data.id), "download-mislukt"),
    );
  }
  return naar(link.url);
}
