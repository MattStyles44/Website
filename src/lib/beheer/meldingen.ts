/**
 * Meldingen in /beheer na een formulier. De Server Actions sturen na het
 * verwerken altijd door (Post/Redirect/Get) met een vaste code in de URL
 * (`?melding=…`); de pagina toont de bijbehorende tekst. Zo werken alle
 * formulieren ook zonder JavaScript: met Cache Components komt het antwoord
 * van een actie (useActionState) zonder JavaScript niet in de HTML, omdat de
 * pagina dan vanuit de voorgerenderde shell wordt hervat.
 *
 * In de URL staan alleen deze codes, nooit ingevulde gegevens.
 */

export interface Melding {
  soort: "gelukt" | "fout";
  tekst: string;
  /** Het formulierveld waar de fout bij hoort (aria-invalid en -describedby). */
  veld?: string;
}

const fout = (tekst: string, veld?: string): Melding =>
  veld === undefined
    ? { soort: "fout", tekst }
    : { soort: "fout", tekst, veld };
const gelukt = (tekst: string): Melding => ({ soort: "gelukt", tekst });

export const meldingen = {
  // Inloggen en code
  "inloggen-mislukt": fout(
    "Inloggen lukte niet. Controleer je e-mailadres en wachtwoord en probeer het opnieuw.",
  ),
  "te-vaak": fout(
    "Te veel pogingen achter elkaar. Wacht een kwartier en probeer het dan opnieuw.",
  ),
  "code-onjuist": fout(
    "Deze code klopt niet of is verlopen. Vul de code in die nu in je code-app staat.",
    "code",
  ),
  "code-vorm": fout(
    "De code bestaat uit zes cijfers. Kijk in je code-app.",
    "code",
  ),
  "code-geblokkeerd": fout(
    "Te veel verkeerde codes. Je bent op al je apparaten uitgelogd en krijgt een mail. Probeer het later opnieuw.",
  ),
  "koppelen-mislukt": fout(
    "Het koppelen lukte niet of duurde te lang. Begin opnieuw.",
  ),
  "niet-ingesteld": fout("Het beheer is op deze server niet ingesteld."),
  uitgelogd: gelukt("Je bent uitgelogd."),
  "overal-uitgelogd": gelukt("Je bent op al je apparaten uitgelogd."),
  "link-ongeldig": fout(
    "Deze link werkt niet (meer). Een link werkt één keer en is een uur geldig. Vraag een nieuwe aan via 'Wachtwoord vergeten', of vraag een eigenaar om een nieuwe uitnodiging.",
  ),
  // Wachtwoord
  "wachtwoord-eisen": fout(
    "Dit wachtwoord voldoet niet aan de eisen. Gebruik minstens 12 tekens met letters en cijfers, niet steeds hetzelfde teken, zonder je e-mailadres en zonder spatie aan begin of eind.",
    "wachtwoord",
  ),
  "wachtwoord-ongelijk": fout(
    "De twee wachtwoorden zijn niet gelijk.",
    "herhaling",
  ),
  "wachtwoord-zelfde": fout(
    "Kies een ander wachtwoord dan je huidige.",
    "wachtwoord",
  ),
  "wachtwoord-mislukt": fout(
    "Het wachtwoord kon niet worden opgeslagen. Probeer het opnieuw.",
  ),
  "wachtwoord-gewijzigd": gelukt("Je nieuwe wachtwoord is opgeslagen."),
  // Wachtwoord vergeten
  "email-ongeldig": fout("Vul een geldig e-mailadres in.", "email"),
  "herstel-verstuurd": gelukt(
    "Hoort dit e-mailadres bij een beheerder? Dan krijg je binnen een paar minuten een mail met een link. Kijk ook in je map met ongewenste mail.",
  ),
  "herstel-te-vaak": fout(
    "Te veel aanvragen achter elkaar. Probeer het over een uur opnieuw.",
  ),
  // Beheerders
  "geen-eigenaar": fout("Alleen een eigenaar kan beheerders beheren."),
  "uitnodigen-naam": fout("Vul een naam in van hooguit 200 tekens.", "naam"),
  "uitnodigen-email": fout("Vul een geldig e-mailadres in.", "email"),
  "uitnodigen-rol": fout("Kies een rol.", "rol"),
  "uitnodigen-bestaat": fout(
    "Er is al een account met dit e-mailadres. Staat de persoon niet in de lijst? Neem dan contact op met de ontwikkelaar.",
  ),
  "uitnodigen-mislukt": fout("De uitnodiging kon niet worden verstuurd."),
  "uitnodigen-geen-sleutel": fout(
    "Uitnodigen kan pas als SUPABASE_SECRET_KEY op de server is ingesteld.",
  ),
  "uitnodigen-mail-mislukt": fout(
    "De beheerder is toegevoegd, maar de uitnodigingsmail kon niet worden verstuurd. Nodig dezelfde persoon opnieuw uit om de mail nog eens te sturen.",
  ),
  uitgenodigd: gelukt(
    "De uitnodiging is verstuurd. De link in de mail is een uur geldig.",
  ),
  "opnieuw-verstuurd": gelukt("De uitnodiging is opnieuw verstuurd."),
  "rol-gewijzigd": gelukt("De rol is gewijzigd."),
  geactiveerd: gelukt("De beheerder is weer actief."),
  gedeactiveerd: gelukt(
    "De beheerder is gedeactiveerd en heeft geen toegang meer.",
  ),
  "laatste-eigenaar": fout("Er moet minstens één actieve eigenaar blijven."),
  "bevestig-eigen-wijziging": fout(
    "Je wijzigt je eigen account. Vink aan dat je weet dat je dan geen eigenaar meer bent of geen toegang meer hebt, en probeer het opnieuw.",
  ),
  "wijzigen-mislukt": fout("Dat lukte niet. Probeer het opnieuw."),
  // Aanvragen
  "geen-toegang": fout(
    "Je hebt geen toegang (meer). Log opnieuw in met je code-app.",
  ),
  "aanvraag-onbekend": fout("Deze aanvraag bestaat niet (meer)."),
  "status-gewijzigd": gelukt("De status is gewijzigd."),
  "status-ongewijzigd": gelukt("De status was al zo. Er is niets gewijzigd."),
  "status-ongeldig": fout("Kies een status uit de lijst.", "status"),
  "status-conflict": fout(
    "Iemand anders heeft de status net gewijzigd. Bekijk de nieuwe status en de tijdlijn, en kies dan opnieuw.",
  ),
  "spam-gemarkeerd": gelukt("De aanvraag is gemarkeerd als spam."),
  "spam-vrijgegeven": gelukt(
    "De aanvraag is vrijgegeven en staat weer tussen de gewone aanvragen.",
  ),
  "spam-al-gemarkeerd": gelukt(
    "De aanvraag stond al als spam. Er is niets gewijzigd.",
  ),
  "spam-al-vrijgegeven": gelukt(
    "De aanvraag stond al niet als spam. Er is niets gewijzigd.",
  ),
  "spam-conflict": fout(
    "Iemand anders heeft dit net gewijzigd. Bekijk de aanvraag en probeer het opnieuw.",
  ),
  "notitie-toegevoegd": gelukt("Je notitie is toegevoegd."),
  "notitie-leeg": fout("Schrijf een notitie.", "tekst"),
  "notitie-te-lang": fout(
    "Een notitie mag hooguit 10.000 tekens hebben.",
    "tekst",
  ),
  "contact-vastgelegd": gelukt(
    "Het contact met de klant is vastgelegd. Het eerste contact telt voor de reactietijd.",
  ),
  "contact-kanaal": fout("Kies hoe je contact had met de klant.", "kanaal"),
  "mail-afgehandeld": gelukt("De mislukte mail is afgehandeld."),
  "mail-al-afgehandeld": gelukt(
    "Deze mail was al afgehandeld, bijvoorbeeld door een collega.",
  ),
  "mail-schijf-mislukt": fout(
    "De mail staat als afgehandeld, maar de markering op de server kon niet worden weggehaald. Probeer het opnieuw; lukt het niet, neem dan contact op met de ontwikkelaar.",
  ),
  "aanvraag-mislukt": fout(
    "Dat lukte niet. Probeer het opnieuw; lukt het niet, neem dan contact op met de ontwikkelaar.",
  ),
  "avg-alleen-eigenaar": fout(
    "Alleen een eigenaar kan een aanvraag verwijderen.",
  ),
  "avg-bevestig": fout(
    "Vink aan dat de klant om verwijdering heeft gevraagd en dat je weet dat het niet terug te draaien is.",
    "bevestig",
  ),
  "avg-gewijzigd": fout(
    "De aanvraag is net gewijzigd, bijvoorbeeld door een collega. Er is niets verwijderd. Bekijk hem en probeer het opnieuw.",
  ),
  "aanvraag-verwijderd": gelukt(
    "De aanvraag is verwijderd, met de bijlagen, de notities en de kopie op de server. De maandtotalen blijven staan.",
  ),
  "aanvraag-verwijderd-deels": gelukt(
    "De aanvraag is verwijderd. Niet alle bestanden in de opslag of op de server konden meteen worden weggehaald; de rest verdwijnt vanzelf bij de dagelijkse opruimronde.",
  ),
  "download-mislukt": fout(
    "Het bestand kon niet worden opgehaald. Probeer het opnieuw.",
  ),
  // Cijfers
  "export-mislukt": fout(
    "De export kon niet worden gemaakt. Probeer het opnieuw.",
  ),
} as const satisfies Record<string, Melding>;

export type MeldingCode = keyof typeof meldingen;

/** De melding bij een code uit de URL; onbekende codes tonen niets. */
export function leesMelding(waarde: unknown): Melding | undefined {
  return typeof waarde === "string" && Object.hasOwn(meldingen, waarde)
    ? meldingen[waarde as MeldingCode]
    : undefined;
}

/** Een pad met `?melding=code`, met behoud van een `volgende` als die er is. */
export function metMelding(
  pad: string,
  code: MeldingCode,
  volgende?: string,
): string {
  const query = new URLSearchParams({ melding: code });
  if (volgende !== undefined) query.set("volgende", volgende);
  return `${pad}${pad.includes("?") ? "&" : "?"}${query.toString()}`;
}

/** De fouttekst voor een veld, als de melding bij dat veld hoort. */
export function veldFout(code: unknown, veld: string): string | undefined {
  const melding = leesMelding(code);
  return melding?.soort === "fout" && melding.veld === veld
    ? melding.tekst
    : undefined;
}

/**
 * De paginatitel, met "Fout: " ervoor als er een foutmelding is: na het
 * versturen leest een schermlezer eerst de titel van de nieuwe pagina.
 */
export function titelMetMelding(titel: string, code: unknown): string {
  return leesMelding(code)?.soort === "fout" ? `Fout: ${titel}` : titel;
}
