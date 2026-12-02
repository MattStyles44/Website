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
  rename,
  rm,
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
}

/** Zo lang blijft een aanvraag bewaard (vermelden in de privacyverklaring). */
export const bewaarMaanden = 12;

/** Naam van het bestand dat een mislukte interne mail markeert. */
export const mailMisluktBestand = "MAIL-NIET-VERSTUURD.txt";

/** De datum (JJJJ-MM-DD) waarvoor een aanvraag te oud is. */
export function opruimGrens(nu: Date): string {
  const grens = new Date(nu);
  grens.setUTCMonth(grens.getUTCMonth() - bewaarMaanden);
  return grens.toISOString().slice(0, 10);
}

/** Of een map van een aanvraag (`JJJJ-MM-DD-<id>`) ouder is dan de grens. */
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
      const grens = opruimGrens(nu);
      // Een tijdelijke map blijft alleen na een crash achter; een van voor
      // vandaag is zeker verlaten en bevat persoonsgegevens.
      const vandaag = nu.toISOString().slice(0, 10);
      let aantal = 0;
      // Echte en verdachte aanvragen vallen onder dezelfde bewaartermijn.
      for (const soort of Object.values(opslagMappen)) {
        const basis = path.join(map, soort);
        const oud = (await aanvraagMappen(basis)).filter((item) =>
          isTeOud(item, grens),
        );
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
async function aanvraagMappen(basis: string): Promise<string[]> {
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

/** Kiest de opslag bij de instellingen, net als `kiesTransport` voor mail. */
export function kiesOpslag(instellingen: {
  DATA_DIR?: string;
  NODE_ENV?: string;
}): AanvraagOpslag {
  if (instellingen.DATA_DIR !== undefined) {
    return schijfOpslag(instellingen.DATA_DIR);
  }
  return instellingen.NODE_ENV === "production"
    ? nietIngesteldeOpslag()
    : logOpslag();
}
