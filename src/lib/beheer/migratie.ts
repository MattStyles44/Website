/**
 * Bij het opstarten: past het databaseschema in Supabase bij deze code?
 *
 * 1. De schemaversie (schema_versie(), de tijdstempel van de nieuwste
 *    migratie) moet minstens `verwachteSchemaVersie` zijn. Ontbreekt een
 *    migratie (een vergeten `supabase db push`), dan weigert het beheer
 *    bijvoorbeeld elke code of kan het geen contact vastleggen.
 * 2. Elke categorie en dienst uit src/content/diensten.ts moet door de
 *    database zijn toegestaan (toegestane_diensten()). Anders weigert de
 *    database aanvragen voor die dienst, en blijven ze alleen op schijf.
 *
 * Elke nieuwe migratie verhoogt `verwachteSchemaVersie` tot haar eigen
 * tijdstempel en vervangt schema_versie() (zie README en
 * tests/beheer-migratie.test.ts).
 *
 * Bewust bij het opstarten (instrumentation-node.ts, op de achtergrond, niet
 * blokkerend) en niet in /api/health: die endpoints gaan over de aanvragen
 * en worden elke minuut opgevraagd; een ontbrekende migratie verandert niet
 * terwijl de server draait.
 */
import { z } from "zod";

import { categorieen } from "@/content/diensten";
import type { SupabaseKoppeling } from "@/lib/supabase/server";

/** De tijdstempel van de nieuwste migratie in supabase/migrations. */
export const verwachteSchemaVersie = 20261214090000;

const versieSchema = z.coerce.number().int().positive();
const dienstenSchema = z.array(
  z.object({ categorie: z.string(), dienst: z.string().nullable() }),
);

/** Of een fout zegt dat de functie (en dus de migratie) ontbreekt. */
function ontbreekt(melding: string): boolean {
  return /PGRST202|could not find the function|does not exist/i.test(melding);
}

/** De combinaties uit diensten.ts die de database niet toestaat. */
export function ontbrekendeDiensten(
  toegestaan: readonly { categorie: string; dienst: string | null }[],
): string[] {
  const sleutels = new Set(
    toegestaan.map((rij) => `${rij.categorie}/${rij.dienst ?? ""}`),
  );
  return categorieen.flatMap((categorie) =>
    [
      `${categorie.slug}/`,
      ...categorie.diensten.map((dienst) => `${categorie.slug}/${dienst.slug}`),
    ].filter((sleutel) => !sleutels.has(sleutel)),
  );
}

const pasToe = "Pas de migraties toe (supabase db push).";

/** De gelezen schemaversie (als die te lezen was) en wat er niet klopt. */
export interface SchemaStand {
  versie: number | undefined;
  meldingen: string[];
}

/** Meldingen voor het log (zonder "LET OP:"); leeg als alles klopt. */
export async function controleerBeheerMigratie(
  koppeling: Pick<SupabaseKoppeling, "rpc">,
): Promise<string[]> {
  return (await leesSchemaStand(koppeling)).meldingen;
}

/**
 * Na `supabase db push` vanuit deze code moet de database precies de versie
 * van de code hebben. Een nieuwere database is bij het opstarten goed (de
 * migraties mogen voorlopen), maar direct na het toepassen betekent het dat
 * er migraties van een andere versie van de code in staan.
 */
export function eisGelijkeVersie(stand: SchemaStand): string[] {
  if (stand.versie === undefined || stand.versie <= verwachteSchemaVersie) {
    return stand.meldingen;
  }
  return [
    ...stand.meldingen,
    `Supabase heeft schemaversie ${stand.versie}, nieuwer dan deze code (${verwachteSchemaVersie}). Controleer of je de juiste versie van de code hebt uitgecheckt.`,
  ];
}

/** Leest schemaversie en toegestane diensten en beoordeelt ze. */
export async function leesSchemaStand(
  koppeling: Pick<SupabaseKoppeling, "rpc">,
): Promise<SchemaStand> {
  let versie;
  let diensten;
  try {
    [versie, diensten] = await Promise.all([
      koppeling.rpc("schema_versie", {}),
      koppeling.rpc("toegestane_diensten", {}),
    ]);
  } catch (fout) {
    return {
      versie: undefined,
      meldingen: [
        `Supabase is niet bereikbaar om het databaseschema te controleren (${fout instanceof Error ? fout.message : "onbekend"}).`,
      ],
    };
  }

  const meldingen: string[] = [];
  let gelezenVersie: number | undefined;
  if (versie.error !== null) {
    meldingen.push(
      ontbreekt(versie.error.message)
        ? `Supabase heeft geen schemaversie (functie schema_versie ontbreekt); de code verwacht minstens ${verwachteSchemaVersie}. ${pasToe}`
        : `De schemaversie in Supabase kon niet worden gelezen (${versie.error.message}).`,
    );
  } else {
    const gelezen = versieSchema.safeParse(versie.data);
    if (gelezen.success) gelezenVersie = gelezen.data;
    if (!gelezen.success) {
      meldingen.push("De schemaversie in Supabase is geen geldig getal.");
    } else if (gelezen.data < verwachteSchemaVersie) {
      meldingen.push(
        `Supabase heeft schemaversie ${gelezen.data}, de code verwacht minstens ${verwachteSchemaVersie}: er ontbreken migraties. ${pasToe}`,
      );
    }
  }

  if (diensten.error !== null) {
    meldingen.push(
      ontbreekt(diensten.error.message)
        ? `Supabase kan de toegestane diensten niet geven (functie toegestane_diensten ontbreekt). ${pasToe}`
        : `De toegestane diensten in Supabase konden niet worden gelezen (${diensten.error.message}).`,
    );
  } else {
    const rijen = dienstenSchema.safeParse(diensten.data);
    if (!rijen.success) {
      meldingen.push("De toegestane diensten uit Supabase zijn onleesbaar.");
    } else {
      const missend = ontbrekendeDiensten(rijen.data);
      if (missend.length > 0) {
        meldingen.push(
          `Supabase staat deze categorieën of diensten uit src/content/diensten.ts niet toe: ${missend.join(", ")}. Aanvragen daarvoor komen niet in het beheer. Voeg ze toe met een migratie (tabellen categorieen en diensten). ${pasToe}`,
        );
      }
    }
  }
  return { versie: gelezenVersie, meldingen };
}
