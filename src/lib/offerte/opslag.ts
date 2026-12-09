/**
 * Bewaart elke geldige offerteaanvraag op de server, vóórdat er gemaild wordt.
 * Zo is een aanvraag nooit weg als de mail mislukt.
 *
 * Indeling op schijf (`DATA_DIR`):
 *
 *   aanvragen/<datum>-<id>/aanvraag.json
 *   aanvragen/<datum>-<id>/bijlage-1.pdf
 *
 * Een aanvraag wordt eerst in een tijdelijke map geschreven en daarna in één
 * keer hernoemd, zodat er nooit een halve aanvraag staat. Bijlagen krijgen een
 * vaste, veilige bestandsnaam; de oorspronkelijke naam staat in de JSON.
 */
import {
  access,
  constants,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import type { Bijlage } from "@/lib/mail";
import type { Aanvraag } from "@/lib/offerte/aanvraag";
import { isGroteKlus } from "@/lib/offerte/kwalificatie";
import { extensie } from "@/lib/offerte/uploads";

export interface TeBewarenAanvraag {
  id: string;
  ontvangen: Date;
  aanvraag: Aanvraag;
  bijlagen: Bijlage[];
  /**
   * Verdacht als spam (te snel ingevuld): bewaard in `verdacht/` in plaats
   * van `aanvragen/`, en niet gemaild. Zo gaat een echte klant die heel snel
   * was niet stil verloren.
   */
  verdacht?: boolean;
}

/** Wat er in `aanvraag.json` staat. */
export interface AanvraagRecord {
  versie: 1;
  id: string;
  ontvangen: string;
  groteKlus: boolean;
  aanvraag: Aanvraag;
  bijlagen: { naam: string; type: string; bytes: number; bestand: string }[];
}

export interface AanvraagOpslag {
  /** Bewaart de aanvraag en geeft terug waar die staat (voor het log en de mail). */
  bewaar(aanvraag: TeBewarenAanvraag): Promise<string>;
  /** Markeert dat de interne mail van de aanvraag op `plek` niet is aangekomen. */
  markeerMailMislukt(plek: string): Promise<void>;
  /** Het aantal aanvragen waarvan de interne mail niet is aangekomen. */
  telMailMislukt(): Promise<number>;
  /** Verwijdert aanvragen die langer dan de bewaartermijn bewaard zijn; geeft het aantal. */
  ruimOp(nu: Date): Promise<number>;
  /**
   * Alleen als er ook naar Supabase wordt geschreven: wat er mis is met die
   * kopie (onbereikbaar, aanvragen die er na een tijd nog niet in staan), of
   * `undefined` als alles goed is. Voor /api/health/aanvragen.
   */
  supabaseProbleem?(nu: Date): Promise<string | undefined>;
  /**
   * Alleen met DATA_DIR: of het dagelijkse opruimen (src/lib/beheer/
   * opruimen.ts) achterloopt, of `undefined` als het goed is.
   */
  opruimProbleem?(nu: Date): Promise<string | undefined>;
}

/** Zo lang blijft een aanvraag bewaard (vermelden in de privacyverklaring). */
export const bewaarMaanden = 12;

/** Naam van het bestand dat een mislukte interne mail markeert. */
export const mailMisluktBestand = "MAIL-NIET-VERSTUURD.txt";

/**
 * Tot wanneer een aanvraag bewaard blijft: ontvangen plus 12 maanden, in UTC.
 * Dezelfde rekenregel als Postgres (kolom bewaren_tot en importeer_aanvraag
 * in supabase/migrations): bestaat de dag niet in die maand (29 februari),
 * dan wordt het de laatste dag van de maand. Schijf, synchronisatie en
 * database gebruiken zo precies dezelfde grens.
 */
export function bewaarGrens(ontvangen: Date): Date {
  const maand = ontvangen.getUTCMonth() + bewaarMaanden;
  const jaar = ontvangen.getUTCFullYear() + Math.floor(maand / 12);
  const doelMaand = maand % 12;
  const laatsteDag = new Date(Date.UTC(jaar, doelMaand + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      jaar,
      doelMaand,
      Math.min(ontvangen.getUTCDate(), laatsteDag),
      ontvangen.getUTCHours(),
      ontvangen.getUTCMinutes(),
      ontvangen.getUTCSeconds(),
      ontvangen.getUTCMilliseconds(),
    ),
  );
}

/** Of de bewaartermijn van een aanvraag die op `ontvangen` binnenkwam voorbij is. */
export function isVerlopen(ontvangen: Date, nu: Date): boolean {
  return bewaarGrens(ontvangen).getTime() <= nu.getTime();
}

/** Wanneer de aanvraag in `map` binnenkwam, uit aanvraag.json; `undefined` als dat niet te lezen is. */
async function leesOntvangen(map: string): Promise<Date | undefined> {
  try {
    const json: unknown = JSON.parse(
      await readFile(path.join(map, "aanvraag.json"), "utf8"),
    );
    const tekst =
      typeof json === "object" && json !== null && "ontvangen" in json
        ? json.ontvangen
        : undefined;
    const tijd = typeof tekst === "string" ? new Date(tekst) : undefined;
    return tijd !== undefined && !Number.isNaN(tijd.getTime())
      ? tijd
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Of de aanvraag in `<basis>/<naam>` (`JJJJ-MM-DD-<id>`) na de bewaartermijn
 * is (isVerlopen). De datum in de mapnaam is de UTC-dag van ontvangst, dus
 * meestal beslist die al; alleen op de grensdag wordt aanvraag.json gelezen.
 * Een map zonder datum in de naam is geen aanvraag: niet verlopen.
 */
export async function isMapVerlopen(
  basis: string,
  naam: string,
  nu: Date,
): Promise<boolean> {
  const datum = /^(\d{4}-\d{2}-\d{2})-/.exec(naam)?.[1];
  const begin = new Date(`${datum ?? ""}T00:00:00.000Z`);
  if (datum === undefined || Number.isNaN(begin.getTime())) return false;
  if (!isVerlopen(begin, nu)) return false;
  const eind = new Date(begin.getTime() + 24 * 60 * 60 * 1000);
  if (isVerlopen(eind, nu)) return true;
  // Niet te lezen: dan geldt het begin van de dag (het vroegst mogelijke).
  return isVerlopen((await leesOntvangen(path.join(basis, naam))) ?? begin, nu);
}

/** Of een map (`JJJJ-MM-DD-…`) van vóór de datum `grens` (JJJJ-MM-DD) is. */
export function isTeOud(map: string, grens: string): boolean {
  const datum = /^(\d{4}-\d{2}-\d{2})-/.exec(map)?.[1];
  return datum !== undefined && datum < grens;
}

/** De mapnaam van een aanvraag: datum vooraan, zodat de mappen op volgorde staan. */
export function mapNaam(id: string, ontvangen: Date): string {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    throw new Error("Opslag: ongeldig aanvraag-id.");
  }
  return `${ontvangen.toISOString().slice(0, 10)}-${id}`;
}

/** Veilige bestandsnaam op schijf: volgnummer plus de (gecontroleerde) extensie. */
function bestandsnaam(bijlage: Bijlage, index: number): string {
  const ext = extensie(bijlage.naam);
  const veilig = ext !== undefined && /^[a-z0-9]{1,8}$/.test(ext) ? ext : "bin";
  return `bijlage-${index + 1}.${veilig}`;
}

export function maakRecord(invoer: TeBewarenAanvraag): AanvraagRecord {
  return {
    versie: 1,
    id: invoer.id,
    ontvangen: invoer.ontvangen.toISOString(),
    groteKlus: isGroteKlus(invoer.aanvraag),
    aanvraag: invoer.aanvraag,
    bijlagen: invoer.bijlagen.map((bijlage, index) => ({
      naam: bijlage.naam,
      type: bijlage.type,
      bytes: bijlage.inhoud.byteLength,
      bestand: bestandsnaam(bijlage, index),
    })),
  };
}

/** De submappen van DATA_DIR. */
export const opslagMappen = {
  aanvragen: "aanvragen",
  verdacht: "verdacht",
} as const;

/**
 * Bewaart aanvragen in `<map>/aanvragen` (verdachte in `<map>/verdacht`).
 * Alleen leesbaar voor de server zelf.
 */
export function schijfOpslag(map: string): AanvraagOpslag {
  const aanvragenMap = path.join(map, opslagMappen.aanvragen);
  return {
    async bewaar(invoer) {
      const basis = path.join(
        map,
        invoer.verdacht ? opslagMappen.verdacht : opslagMappen.aanvragen,
      );
      const naam = mapNaam(invoer.id, invoer.ontvangen);
      const doel = path.join(basis, naam);
      const tijdelijk = path.join(basis, `.tmp-${naam}`);
      const record = maakRecord(invoer);

      await mkdir(basis, { recursive: true, mode: 0o700 });
      await rm(tijdelijk, { recursive: true, force: true });
      try {
        await mkdir(tijdelijk, { mode: 0o700 });
        await schrijfVast(
          path.join(tijdelijk, "aanvraag.json"),
          `${JSON.stringify(record, null, 2)}\n`,
        );
        for (const [index, bijlage] of invoer.bijlagen.entries()) {
          const bestand = record.bijlagen[index]?.bestand;
          if (bestand === undefined) continue;
          await schrijfVast(path.join(tijdelijk, bestand), bijlage.inhoud);
        }
        await synchroniseerMap(tijdelijk);
        await rename(tijdelijk, doel);
        // Ook de hernoeming vastleggen, zodat de map een stroomstoring overleeft.
        await synchroniseerMap(basis);
      } catch (fout) {
        await rm(tijdelijk, { recursive: true, force: true });
        throw new Error(`Opslag: aanvraag ${invoer.id} niet bewaard.`, {
          cause: fout,
        });
      }
      return doel;
    },

    async markeerMailMislukt(plek) {
      // Alleen een map die echt een aanvraag van deze opslag is.
      if (path.dirname(plek) !== aanvragenMap) return;
      await writeFile(
        path.join(plek, mailMisluktBestand),
        "De interne mail van deze aanvraag is niet verstuurd. Lees aanvraag.json en neem contact op. Verwijder dit bestand daarna.\n",
        { mode: 0o600 },
      );
    },

    async telMailMislukt() {
      let aantal = 0;
      for (const item of await aanvraagMappen(aanvragenMap)) {
        try {
          await access(path.join(aanvragenMap, item, mailMisluktBestand));
          aantal += 1;
        } catch {
          // Geen markering: de mail is aangekomen.
        }
      }
      return aantal;
    },

    async ruimOp(nu) {
      // Een tijdelijke map blijft alleen na een crash achter; een van voor
      // vandaag is zeker verlaten en bevat persoonsgegevens.
      const vandaag = nu.toISOString().slice(0, 10);
      let aantal = 0;
      // Echte en verdachte aanvragen vallen onder dezelfde bewaartermijn.
      for (const soort of Object.values(opslagMappen)) {
        const basis = path.join(map, soort);
        const oud: string[] = [];
        for (const item of await aanvraagMappen(basis)) {
          if (await isMapVerlopen(basis, item, nu)) oud.push(item);
        }
        const verlaten = (await tijdelijkeMappen(basis)).filter((item) =>
          isTeOud(item.slice(".tmp-".length), vandaag),
        );
        for (const item of [...oud, ...verlaten]) {
          await rm(path.join(basis, item), { recursive: true, force: true });
        }
        aantal += oud.length;
      }
      return aantal;
    },
  };
}

/**
 * Haalt de markering van een mislukte interne mail (`mailMisluktBestand`)
 * weg bij de aanvraag met dit nummer en deze ontvangsttijd, in
 * `<map>/aanvragen`. Voor het dashboard, als een beheerder de mislukte mail
 * heeft afgehandeld: zo stopt ook het alarm van /api/health/aanvragen.
 * Geeft `geen` als er geen markering (of geen map) was; gooit bij een
 * andere fout. Een ongeldig nummer gooit (mapNaam), dus geen pad buiten de
 * opslag.
 */
export async function wisMailMisluktMarkering(
  map: string,
  id: string,
  ontvangen: Date,
): Promise<"verwijderd" | "geen"> {
  const bestand = path.join(
    map,
    opslagMappen.aanvragen,
    mapNaam(id, ontvangen),
    mailMisluktBestand,
  );
  try {
    await unlink(bestand);
    return "verwijderd";
  } catch (fout) {
    if ((fout as NodeJS.ErrnoException).code === "ENOENT") return "geen";
    throw fout;
  }
}

/**
 * Verwijdert de kopie van één aanvraag op schijf: de map `<datum>-<id>` in
 * `aanvragen/` en `verdacht/` (met alle bijlagen), en een achtergebleven
 * tijdelijke map. Voor een verwijdering op verzoek van de klant (AVG) en
 * voor aanvragen die in Supabase zijn verwijderd. Geeft het aantal
 * verwijderde mappen (0 als er niets was).
 *
 * Padveilig: het nummer moet de vorm van een aanvraagnummer hebben (anders
 * gooit het), en alleen mappen die de opslag zelf in die twee submappen
 * vindt en waarvan de naam precies `JJJJ-MM-DD-<id>` is, worden geraakt. Er
 * wordt nooit een pad uit het nummer samengesteld.
 */
export async function verwijderSchijfkopie(
  map: string,
  id: string,
): Promise<number> {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    throw new Error("Opslag: ongeldig aanvraag-id.");
  }
  const isVanDezeAanvraag = (naam: string) => {
    const zonderTmp = naam.startsWith(".tmp-")
      ? naam.slice(".tmp-".length)
      : naam;
    return /^\d{4}-\d{2}-\d{2}-/.test(zonderTmp) && zonderTmp.slice(11) === id;
  };
  let aantal = 0;
  for (const soort of Object.values(opslagMappen)) {
    const basis = path.join(map, soort);
    for (const naam of await mappen(basis)) {
      if (!isVanDezeAanvraag(naam)) continue;
      await rm(path.join(basis, naam), { recursive: true, force: true });
      aantal += 1;
    }
  }
  return aantal;
}

/** De mappen in de opslag; leeg als er nog niets is. */
async function mappen(basis: string): Promise<string[]> {
  try {
    const items = await readdir(basis, { withFileTypes: true });
    return items.filter((item) => item.isDirectory()).map((item) => item.name);
  } catch (fout) {
    if ((fout as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw fout;
  }
}

/** De mappen van bewaarde aanvragen, zonder tijdelijke mappen. */
export async function aanvraagMappen(basis: string): Promise<string[]> {
  return (await mappen(basis)).filter((map) => !map.startsWith("."));
}

/** Tijdelijke mappen (`.tmp-<datum>-<id>`) van een aanvraag die nog werd geschreven. */
async function tijdelijkeMappen(basis: string): Promise<string[]> {
  return (await mappen(basis)).filter((map) => map.startsWith(".tmp-"));
}

/** Schrijft een nieuw bestand (alleen voor de server leesbaar) en zet het vast op schijf. */
async function schrijfVast(
  bestand: string,
  inhoud: string | Uint8Array,
): Promise<void> {
  const handvat = await open(bestand, "wx", 0o600);
  try {
    await handvat.writeFile(inhoud);
    await handvat.sync();
  } finally {
    await handvat.close();
  }
}

/** Zet de inhoud van een map (nieuwe of hernoemde items) vast op schijf. */
async function synchroniseerMap(map: string): Promise<void> {
  const handvat = await open(map, "r");
  try {
    await handvat.sync();
  } finally {
    await handvat.close();
  }
}

/**
 * Of de opslag bruikbaar is: de map bestaat of kan worden gemaakt, en is
 * beschrijfbaar. Geeft een melding voor het log, of `undefined` als het goed is.
 */
export async function controleerOpslagMap(
  map: string,
): Promise<string | undefined> {
  try {
    const basis = path.join(map, "aanvragen");
    await mkdir(basis, { recursive: true, mode: 0o700 });
    await access(basis, constants.W_OK);
    return undefined;
  } catch (fout) {
    const reden = fout instanceof Error ? fout.message : String(fout);
    return `DATA_DIR (${map}) is niet beschrijfbaar: ${reden}. Aanvragen worden niet bewaard, alleen gemaild.`;
  }
}

/** Bewaart aanvragen in het geheugen, voor tests. */
export function geheugenOpslag(): AanvraagOpslag & {
  bewaard: AanvraagRecord[];
  mailMislukt: string[];
} {
  const bewaard: AanvraagRecord[] = [];
  const mailMislukt: string[] = [];
  return {
    bewaard,
    mailMislukt,
    async bewaar(invoer) {
      bewaard.push(maakRecord(invoer));
      return `geheugen:${mapNaam(invoer.id, invoer.ontvangen)}`;
    },
    async markeerMailMislukt(plek) {
      mailMislukt.push(plek);
    },
    async telMailMislukt() {
      return mailMislukt.length;
    },
    async ruimOp() {
      return 0;
    },
  };
}

/** Voor opslag die niets bewaart: er is niets te markeren, tellen of op te ruimen. */
const nietsBewaard = {
  async markeerMailMislukt() {},
  async telMailMislukt() {
    return 0;
  },
  async ruimOp() {
    return 0;
  },
} satisfies Omit<AanvraagOpslag, "bewaar">;

/** Voor ontwikkeling zonder `DATA_DIR`: bewaart niets en zegt dat in het log. */
export function logOpslag(): AanvraagOpslag {
  return {
    ...nietsBewaard,
    async bewaar(invoer) {
      console.info(
        `[aanvraag niet bewaard] ${invoer.id}: DATA_DIR is niet ingesteld.`,
      );
      return "niet bewaard";
    },
  };
}

/** Voor productie zonder `DATA_DIR`: weigert, zodat het formulier geen succes meldt. */
export function nietIngesteldeOpslag(): AanvraagOpslag {
  return {
    ...nietsBewaard,
    async bewaar() {
      throw new Error("Opslag niet ingesteld: DATA_DIR ontbreekt.");
    },
  };
}
