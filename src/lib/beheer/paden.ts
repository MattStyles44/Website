/**
 * De adressen van de beheeromgeving, en welke daarvan veilig zijn om na het
 * inloggen naartoe te sturen. Zonder afhankelijkheden: de proxy, de pagina's
 * en de tests gebruiken dit allemaal.
 */

export const beheerPaden = {
  start: "/beheer",
  inloggen: "/beheer/inloggen",
  mfa: "/beheer/mfa",
  wachtwoord: "/beheer/wachtwoord",
  wachtwoordVergeten: "/beheer/wachtwoord-vergeten",
  bevestigen: "/beheer/bevestigen",
  bevestigenControle: "/beheer/bevestigen/controle",
  beheerders: "/beheer/beheerders",
  aanvragen: "/beheer/aanvragen",
  cijfers: "/beheer/cijfers",
  cijfersExport: "/beheer/cijfers/export",
  hulp: "/beheer/hulp",
} as const;

/**
 * De vorm van een aanvraagnummer, zoals in de database, op schijf (mapNaam)
 * en in het formulier. Eén definitie voor de proxy, de pagina's en de
 * acties (aanvraagIdSchema in schemas.ts).
 */
export const aanvraagIdVorm = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Of het pad een aanvraag (of iets daaronder, zoals een bijlage) aanwijst
 * met een nummer dat niet de vorm van een aanvraagnummer heeft. Zo'n
 * aanvraag kan niet bestaan; de proxy antwoordt dan meteen met 404.
 */
export function isOngeldigAanvraagPad(pad: string): boolean {
  const deel = /^\/beheer\/aanvragen\/([^/]+)(?:\/.*)?$/.exec(
    normaliseerPad(pad),
  )?.[1];
  if (deel === undefined) return false;
  try {
    return !aanvraagIdVorm.test(decodeURIComponent(deel));
  } catch {
    return true;
  }
}

/** De detailpagina van een aanvraag. */
export function aanvraagPad(id: string): string {
  return `${beheerPaden.aanvragen}/${encodeURIComponent(id)}`;
}

/**
 * De bevestigingsstap van verwijderen op verzoek (AVG): dezelfde
 * detailpagina met `?verwijderen=bevestigen`, zodat het zonder JavaScript in
 * twee stappen gaat.
 */
export function verwijderBevestigPad(id: string): string {
  return `${aanvraagPad(id)}?verwijderen=bevestigen`;
}

/** Downloaden van een bijlage (route handler: maakt dan pas de link). */
export function downloadPad(id: string, bijlage: string): string {
  return `${aanvraagPad(id)}/bijlagen/${encodeURIComponent(bijlage)}`;
}

/** Bereikbaar zonder sessie: inloggen, wachtwoord vergeten en de mail-links. */
const openPaden = new Set<string>([
  beheerPaden.inloggen,
  beheerPaden.wachtwoordVergeten,
  beheerPaden.bevestigen,
  beheerPaden.bevestigenControle,
]);

/**
 * Stappen van het inloggen zelf. Daar sturen we na het inloggen nooit naartoe
 * (dat zou een kringetje geven).
 */
const inlogStappen = new Set<string>([...openPaden, beheerPaden.mfa]);

/** Het pad zonder slash aan het eind (behalve de root). */
export function normaliseerPad(pad: string): string {
  return pad.length > 1 ? pad.replace(/\/+$/, "") : pad;
}

/** Of het pad onder /beheer valt. */
export function isBeheerPad(pad: string): boolean {
  const schoon = normaliseerPad(pad);
  return schoon === beheerPaden.start || schoon.startsWith("/beheer/");
}

export function isOpenPad(pad: string): boolean {
  return openPaden.has(normaliseerPad(pad));
}

/**
 * Een veilig doel voor na het inloggen, of `undefined`. Alleen een pad binnen
 * /beheer van kleine letters, cijfers en streepjes, zonder query, host,
 * protocol, `//`, backslash of `..`. Zo is een open redirect (bijvoorbeeld
 * `?volgende=//kwaadaardig.nl`) onmogelijk.
 */
export function veiligVolgende(waarde: unknown): string | undefined {
  if (typeof waarde !== "string" || waarde.length > 200) return undefined;
  if (!/^\/beheer(\/[a-z0-9-]+)*$/.test(waarde)) return undefined;
  return inlogStappen.has(waarde) ? undefined : waarde;
}

/** Een pad met `?volgende=…`, als het doel veilig is en niet de start. */
export function metVolgende(pad: string, volgende: string | undefined): string {
  const doel = veiligVolgende(volgende);
  if (doel === undefined || doel === beheerPaden.start) return pad;
  return `${pad}?${new URLSearchParams({ volgende: doel }).toString()}`;
}

/** De props van een pagina met zoekparameters (zoals `?volgende=`). */
export interface MetZoekParams {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}
