/**
 * Zet offerteaanvragen in Supabase, voor de beheeromgeving. De eigen schijf
 * (`DATA_DIR`, opslag.ts) blijft de primaire opslag; dit is een kopie.
 *
 * Volgorde per aanvraag:
 *
 *   1. de bestanden in de bucket `bijlagen`, onder `<id>/<bestand>`;
 *   2. de aanvraag en zijn bijlage-rijen in één transactie
 *      (importeer_aanvraag in supabase/migrations).
 *
 * Zo staat een aanvraag pas in de tabel als al zijn bestanden er zijn, en
 * nooit zonder zijn bijlage-rijen. Misgaat het halverwege, dan zijn er
 * hooguit bestanden zonder aanvraag; de volgende poging overschrijft ze.
 * Alles is idempotent: dezelfde aanvraag opnieuw zetten geeft geen dubbele
 * rijen of bestanden, en geen fout.
 */
import { z } from "zod";

import type { AanvraagRecord } from "@/lib/offerte/opslag";
import { extensie, opslagTypen } from "@/lib/offerte/uploads";
import type { SupabaseFout, SupabaseKoppeling } from "@/lib/supabase/server";

/** De bucket voor bijlagen (supabase/migrations). */
export const bijlagenBucket = "bijlagen";

/** Een aanvraag zoals hij naar Supabase gaat. */
export interface AanvraagVoorSupabase {
  record: AanvraagRecord;
  /** Verdacht als spam (bewaard in `verdacht/`). */
  verdacht: boolean;
  /** De interne mail is niet aangekomen (markering op schijf). */
  mailMislukt: boolean;
  /** De inhoud van elke bijlage, in de volgorde van `record.bijlagen`. */
  inhoud: Uint8Array[];
}

export interface SupabaseOpslag {
  /** Zet de aanvraag met bijlagen in Supabase; `nieuw` als hij er nog niet stond. */
  zet(aanvraag: AanvraagVoorSupabase): Promise<{ nieuw: boolean }>;
  /** Zet mail_mislukt van de aanvraag aan (als hij al in Supabase staat). */
  markeerMailMislukt(id: string): Promise<void>;
  /** Welke van deze aanvragen al in Supabase staan, met hun mail_mislukt. */
  bekend(ids: string[]): Promise<Map<string, { mailMislukt: boolean }>>;
}

/** Een fout van Supabase, met het nummer van de aanvraag erbij. */
export class SupabaseOpslagFout extends Error {
  constructor(bericht: string, fout?: SupabaseFout | unknown) {
    const reden =
      typeof fout === "object" && fout !== null && "message" in fout
        ? `: ${String(fout.message)}`
        : "";
    super(`${bericht}${reden}`, { cause: fout });
    this.name = "SupabaseOpslagFout";
  }
}

/**
 * Het type waarmee een bijlage in de bucket komt: uit de gecontroleerde
 * extensie van het bestand op schijf (opslagTypen), niet het type van de
 * browser. Een onbekende extensie zou de bucket toch weigeren.
 */
export function opslagType(bestand: string): string {
  const ext = extensie(bestand);
  if (ext !== undefined && Object.hasOwn(opslagTypen, ext)) {
    return opslagTypen[ext as keyof typeof opslagTypen];
  }
  throw new SupabaseOpslagFout(`Bijlage ${bestand}: onbekend bestandstype.`);
}

/** De rij voor public.aanvragen (zonder status: die begint als nieuw). */
export function aanvraagRij(
  record: AanvraagRecord,
  { verdacht, mailMislukt }: { verdacht: boolean; mailMislukt: boolean },
) {
  const { aanvraag } = record;
  return {
    id: record.id,
    ontvangen: record.ontvangen,
    verdacht,
    mail_mislukt: mailMislukt,
    grote_klus: record.groteKlus,
    categorie: aanvraag.categorie,
    dienst: aanvraag.dienst ?? null,
    naam: aanvraag.naam,
    bedrijf: aanvraag.bedrijfsnaam ?? null,
    email: aanvraag.email,
    telefoon: aanvraag.telefoon,
    plaats: aanvraag.plaats,
    toelichting: aanvraag.toelichting ?? null,
    details: aanvraag.details,
    record,
  };
}

/** Het pad van een bijlage in de bucket: altijd in de map van de aanvraag. */
export function opslagPad(id: string, bestand: string): string {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id) || !/^[a-z0-9.-]+$/.test(bestand)) {
    throw new SupabaseOpslagFout(
      `Aanvraag ${id}: ongeldig pad voor ${bestand}.`,
    );
  }
  return `${id}/${bestand}`;
}

/** De rijen voor public.bijlagen. */
export function bijlageRijen(record: AanvraagRecord) {
  return record.bijlagen.map((bijlage) => ({
    naam: bijlage.naam,
    type: opslagType(bijlage.bestand),
    bytes: bijlage.bytes,
    opslagpad: opslagPad(record.id, bijlage.bestand),
  }));
}

const bekendSchema = z.array(
  z.object({ id: z.string(), mail_mislukt: z.boolean() }),
);

/** Zoveel id's per verzoek bij `bekend`, zodat de URL niet te lang wordt. */
const idsPerVerzoek = 100;

export function supabaseOpslag(koppeling: SupabaseKoppeling): SupabaseOpslag {
  return {
    async zet({ record, verdacht, mailMislukt, inhoud }) {
      const bijlagen = bijlageRijen(record);
      if (inhoud.length !== bijlagen.length) {
        throw new SupabaseOpslagFout(
          `Aanvraag ${record.id}: ${inhoud.length} bestanden voor ${bijlagen.length} bijlagen.`,
        );
      }

      // 1. Eerst de bestanden.
      for (const [index, bijlage] of bijlagen.entries()) {
        const bestand = inhoud[index] ?? new Uint8Array();
        if (bestand.byteLength !== bijlage.bytes) {
          throw new SupabaseOpslagFout(
            `Aanvraag ${record.id}: ${bijlage.opslagpad} heeft ${bestand.byteLength} bytes, verwacht ${bijlage.bytes}.`,
          );
        }
        const { error } = await koppeling.upload(
          bijlagenBucket,
          bijlage.opslagpad,
          bestand,
          bijlage.type,
        );
        if (error) {
          throw new SupabaseOpslagFout(
            `Aanvraag ${record.id}: ${bijlage.opslagpad} niet in de opslag gezet`,
            error,
          );
        }
      }

      // 2. Dan de aanvraag en de bijlage-rijen, in één transactie.
      const { data, error } = await koppeling.rpc("importeer_aanvraag", {
        rij: aanvraagRij(record, { verdacht, mailMislukt }),
        bijlagen,
      });
      if (error) {
        throw new SupabaseOpslagFout(
          `Aanvraag ${record.id}: niet in de database gezet`,
          error,
        );
      }
      const nieuw = z.boolean().safeParse(data);
      if (!nieuw.success) {
        throw new SupabaseOpslagFout(
          `Aanvraag ${record.id}: onverwacht antwoord van importeer_aanvraag.`,
        );
      }
      return { nieuw: nieuw.data };
    },

    async markeerMailMislukt(id) {
      const { error } = await koppeling.rpc("markeer_mail_mislukt", {
        aanvraag: id,
      });
      if (error) {
        throw new SupabaseOpslagFout(
          `Aanvraag ${id}: mislukte mail niet gemarkeerd`,
          error,
        );
      }
    },

    async bekend(ids) {
      const uitkomst = new Map<string, { mailMislukt: boolean }>();
      for (let start = 0; start < ids.length; start += idsPerVerzoek) {
        const deel = ids.slice(start, start + idsPerVerzoek);
        const { data, error } = await koppeling.selecteer(
          "aanvragen",
          "id, mail_mislukt",
          deel,
        );
        if (error) {
          throw new SupabaseOpslagFout("Aanvragen niet gelezen", error);
        }
        const rijen = bekendSchema.safeParse(data);
        if (!rijen.success) {
          throw new SupabaseOpslagFout(
            "Aanvragen: onverwacht antwoord van Supabase.",
          );
        }
        for (const rij of rijen.data) {
          uitkomst.set(rij.id, { mailMislukt: rij.mail_mislukt });
        }
      }
      return uitkomst;
    },
  };
}
