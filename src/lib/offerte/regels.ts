/**
 * Een offerteaanvraag als leesbare regels (label en waarde): de vakvragen per
 * dienst met hun labels en eenheden, het afspraakverzoek en de grootte van
 * een bestand. Eén bron voor de e-mails (emails.ts) en de beheeromgeving
 * (/beheer/aanvragen), zodat de labels nergens dubbel staan.
 */
import { getCategorie, getDienst } from "@/content/diensten";
import { detailVelden, type Aanvraag } from "@/lib/offerte/aanvraag";

export interface Regel {
  label: string;
  waarde: string;
}

export const detailLabels: Record<string, { label: string; eenheid?: string }> =
  {
    merk: { label: "Merk" },
    model: { label: "Model" },
    bouwjaar: { label: "Bouwjaar" },
    lengteHoogte: { label: "Lengte/hoogte-variant" },
    aantalVoertuigen: { label: "Aantal voertuigen" },
    lakkleur: { label: "Lakkleur" },
    breedteCm: { label: "Breedte", eenheid: "cm" },
    hoogteCm: { label: "Hoogte", eenheid: "cm" },
    uitvoering: { label: "Gewenste uitvoering" },
    ondergrond: { label: "Ondergrond" },
    montagehoogteM: { label: "Montagehoogte", eenheid: "m" },
    aantalRamen: { label: "Aantal ramen" },
    zijde: { label: "Binnen- of buitenkant" },
  };

/** Getallen met een komma als decimaalteken, zoals de klant ze invult. */
export function formatGetal(getal: number): string {
  return String(getal).replace(".", ",");
}

export function formatDatum(datum: string): string {
  const leesbaar = new Intl.DateTimeFormat("nl-NL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${datum}T00:00:00Z`));
  return `${leesbaar} (${datum})`;
}

export function categorieNaam(aanvraag: Aanvraag): string {
  return getCategorie(aanvraag.categorie)?.naam ?? aanvraag.categorie;
}

export function dienstNaam(aanvraag: Aanvraag): string | undefined {
  if (aanvraag.dienst === undefined) return undefined;
  return (
    getDienst(aanvraag.categorie, aanvraag.dienst)?.naam ?? aanvraag.dienst
  );
}

/** Laat regels zonder waarde weg. */
export function regels(...lijst: Array<[string, string | undefined]>): Regel[] {
  return lijst.flatMap(([label, waarde]) =>
    waarde === undefined ? [] : [{ label, waarde }],
  );
}

/**
 * De projectgegevens. Met `ontbrekend` (de interne mail) staat elk leeg
 * projectveld erbij als "niet ingevuld", zodat SignUp ziet wat er na te
 * vragen is; de bevestiging aan de klant toont alleen wat is ingevuld.
 */
export function projectRegels(
  aanvraag: Aanvraag,
  opties: { ontbrekend?: boolean } = {},
): Regel[] {
  const formulier = getCategorie(aanvraag.categorie)?.formulier;
  const velden =
    opties.ontbrekend && formulier !== undefined
      ? detailVelden(formulier)
      : Object.keys(aanvraag.details);
  const details = velden.map((veld) => {
    const info = detailLabels[veld] ?? { label: veld };
    const waarde = aanvraag.details[veld];
    if (waarde === undefined)
      return { label: info.label, waarde: "niet ingevuld" };
    const tekst = typeof waarde === "number" ? formatGetal(waarde) : waarde;
    return {
      label: info.label,
      waarde: info.eenheid ? `${tekst} ${info.eenheid}` : tekst,
    };
  });
  return [
    ...regels(
      ["Categorie", categorieNaam(aanvraag)],
      ["Dienst", dienstNaam(aanvraag)],
    ),
    ...details,
  ];
}

export function afspraakRegels(aanvraag: Aanvraag): Regel[] {
  const afspraak = aanvraag.afspraak;
  if (afspraak === undefined) {
    return [{ label: "Afspraakverzoek", waarde: "geen" }];
  }
  return regels(
    [
      "Waar",
      afspraak.locatie === "locatie" ? "op locatie" : "in de werkplaats",
    ],
    ["Voorkeursdatum", formatDatum(afspraak.datum)],
    ["Dagdeel", afspraak.dagdeel],
    ["Adres", afspraak.adres],
  );
}

export function grootte(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${formatGetal(Math.round(bytes / 1024))} kB`;
  return `${formatGetal(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`;
}
