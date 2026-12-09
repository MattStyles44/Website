/**
 * Hoe aanvragen in het dashboard worden getoond: tijden in Nederlandse tijd,
 * en de regels van het logboek als zin. Pure functies, zonder Supabase.
 */
import { kanaalNaam } from "@/lib/beheer/contact";
import { statusNamen, type AanvraagStatus } from "@/lib/beheer/filters";

const tijdZone = "Europe/Amsterdam";

/** "8 december 2026 om 14:05", in Nederlandse tijd. */
export function formatMoment(iso: string): string {
  return new Intl.DateTimeFormat("nl-NL", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: tijdZone,
  }).format(new Date(iso));
}

/** "8 dec 2026, 14:05", in Nederlandse tijd (voor de lijst). */
export function formatKortMoment(iso: string): string {
  return new Intl.DateTimeFormat("nl-NL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tijdZone,
  }).format(new Date(iso));
}

/** Een regel uit `logboek` bij een aanvraag. */
export interface Logregel {
  id: number;
  wie: string | null;
  actie: string;
  details: Record<string, unknown>;
  tijd: string;
}

function statusNaam(waarde: unknown): string {
  return typeof waarde === "string" && Object.hasOwn(statusNamen, waarde)
    ? statusNamen[waarde as AanvraagStatus]
    : "onbekend";
}

/** Wat er gebeurde, als korte zin. Het logboek bevat geen klantgegevens. */
export function logregelTekst(regel: Logregel): string {
  switch (regel.actie) {
    case "status_gewijzigd":
      return `Status van ${statusNaam(regel.details.van)} naar ${statusNaam(regel.details.naar)}`;
    case "verdacht_gewijzigd":
      return regel.details.naar === true
        ? "Gemarkeerd als spam"
        : "Vrijgegeven: geen spam";
    case "notitie_toegevoegd":
      return "Notitie toegevoegd";
    case "klant_gecontacteerd":
      return `Klant gecontacteerd: ${kanaalNaam(regel.details.kanaal)}`;
    case "mail_mislukt":
      return "Interne mail niet aangekomen";
    case "mail_afgehandeld":
      return "Mislukte mail afgehandeld";
    case "aanvraag_verwijderd":
      return "Aanvraag verwijderd";
    case "aanvraag_verwijderd_avg":
      return "Aanvraag verwijderd op verzoek van de klant";
    case "aanvraag_opgeruimd":
      return "Aanvraag opgeruimd na de bewaartermijn";
    default:
      return regel.actie.replace(/_/g, " ");
  }
}

/**
 * Het eerste vastgelegde contact met de klant (logregel
 * klant_gecontacteerd), of `undefined`. Het logboek staat op tijd.
 */
export function eersteContact(
  logboek: readonly Logregel[],
): Logregel | undefined {
  return [...logboek]
    .sort((a, b) => a.tijd.localeCompare(b.tijd) || a.id - b.id)
    .find((regel) => regel.actie === "klant_gecontacteerd");
}

/**
 * Wie het deed: de naam van de beheerder, "de website" als de server het
 * deed (geen gebruiker), of "een verwijderde beheerder".
 */
export function wieNaam(
  wie: string | null,
  namen: ReadonlyMap<string, string>,
): string {
  if (wie === null) return "de website";
  return namen.get(wie) ?? "een verwijderde beheerder";
}
