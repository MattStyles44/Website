/**
 * Bij het opstarten: staan de databasefuncties van het inloggen (migratie
 * 20261207090000_beheer_inloggen.sql) in Supabase? Ontbreekt de migratie,
 * dan weigert het beheer elke code (de teller van mislukte codes faalt
 * gesloten) en kan uitnodigen geen bestaand account vinden. Eén goedkope
 * aanroep van zoek_account (alleen voor de server) is genoeg om dat te zien.
 *
 * Bewust bij het opstarten (instrumentation-node.ts) en niet in
 * /api/health: die endpoints gaan over de aanvragen en worden elke minuut
 * opgevraagd; een ontbrekende migratie verandert niet terwijl de server
 * draait. Het beheer zelf maakt het probleem ook zichtbaar (fail-closed).
 */
import type { SupabaseKoppeling } from "@/lib/supabase/server";

/** Melding voor het log, of undefined als alles er is. */
export async function controleerBeheerMigratie(
  koppeling: Pick<SupabaseKoppeling, "rpc">,
): Promise<string | undefined> {
  let uitkomst;
  try {
    uitkomst = await koppeling.rpc("zoek_account", {
      adres: "controle@voorbeeld.invalid",
    });
  } catch (fout) {
    return `Supabase is niet bereikbaar om de beheerfuncties te controleren (${fout instanceof Error ? fout.message : "onbekend"}).`;
  }
  if (uitkomst.error === null) return undefined;
  const ontbreekt = /PGRST202|could not find the function|does not exist/i.test(
    uitkomst.error.message,
  );
  return ontbreekt
    ? "Supabase mist de migratie 20261207090000_beheer_inloggen.sql (functie zoek_account ontbreekt). Het beheer weigert dan elke code; pas de migraties toe (supabase db push)."
    : `De beheerfuncties in Supabase konden niet worden gecontroleerd (${uitkomst.error.message}).`;
}
