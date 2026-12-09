/**
 * `npm run supabase:sync`: zet alle aanvragen uit DATA_DIR die nog niet in
 * Supabase staan erin (ook voor de eenmalige overzetting van bestaande
 * aanvragen). Veilig om vaker te draaien: wat er al staat, blijft zoals het
 * is. Draait de server ook net een synchronisatie, dan wacht dit niet maar
 * meldt het dat (en probeer je het later opnieuw).
 *
 * Leest dezelfde instellingen als de site (src/env.ts), ook uit .env.local.
 * Draai het op de server zelf, met DATA_DIR, SUPABASE_URL en
 * SUPABASE_SECRET_KEY. Exitcode 0 als alles in Supabase staat.
 *
 * Daarna legt het ook de maandcijfers vast (src/lib/beheer/maandcijfers.ts):
 * de totalen van de afgesloten maanden, zonder persoonsgegevens. Dat doet de
 * server ook elke dag zelf; hier kan het met de hand, bijvoorbeeld vlak voor
 * het opruimen van oude aanvragen.
 *
 * Tot slot ruimt het op na de bewaartermijn (src/lib/beheer/opruimen.ts):
 * hele verlopen maanden in Supabase, losse bestanden in de bucket, oude
 * tombstones, mislukte codes en logregels, en verlopen aanvragen op schijf.
 * Ook dat doet de server elke dag zelf.
 */
import { env } from "@/env";
import { legMaandcijfersVastNu } from "@/lib/beheer/maandcijfers-taak";
import { ruimOpNu } from "@/lib/beheer/opruim-taak";
import { supabaseOpslag } from "@/lib/offerte/supabase-opslag";
import { synchroniseerMetStatus } from "@/lib/offerte/supabase-sync";
import { heeftSupabase, supabaseKoppeling } from "@/lib/supabase/server";

async function synchroniseer(): Promise<number> {
  if (env.DATA_DIR === undefined) {
    console.error("DATA_DIR is niet ingesteld: er is niets te synchroniseren.");
    return 1;
  }
  if (!heeftSupabase(env)) {
    console.error("Stel SUPABASE_URL en SUPABASE_SECRET_KEY in.");
    return 1;
  }
  const uitkomst = await synchroniseerMetStatus(
    env.DATA_DIR,
    supabaseOpslag(supabaseKoppeling(env)),
  );
  switch (uitkomst.soort) {
    case "bezet":
      console.error(
        "Er loopt al een synchronisatie (bijv. van de server). Probeer het zo opnieuw.",
      );
      return 1;
    case "mislukt":
      console.error(`Synchronisatie mislukt: ${uitkomst.fout}`);
      return 1;
    case "klaar": {
      const { aantal, toegevoegd, overgeslagen, mislukt } = uitkomst.resultaat;
      console.info(
        `${aantal} aanvragen op schijf: ${toegevoegd} toegevoegd aan Supabase, ${overgeslagen} overgeslagen (verwijderd of verlopen), ${mislukt.length} mislukt.`,
      );
      for (const item of mislukt) console.error(`  niet gelukt: ${item.id}`);
      return mislukt.length === 0 ? 0 : 1;
    }
  }
}

async function vastleggen(): Promise<number> {
  if (!heeftSupabase(env)) return 0;
  const maandcijfers = await legMaandcijfersVastNu(env);
  if (maandcijfers.soort !== "gelukt") return 1;
  console.info(
    `Maandcijfers vastgelegd: ${maandcijfers.maanden[0] ?? "-"} tot en met ${maandcijfers.maanden.at(-1) ?? "-"}.`,
  );
  return 0;
}

async function opruimen(): Promise<number> {
  const run = await ruimOpNu(env);
  switch (run.soort) {
    case "niets":
      return 0;
    case "bezet":
      console.error(
        "Opruimen: er loopt al een synchronisatie of opruimronde. Probeer het zo opnieuw.",
      );
      return 1;
    case "mislukt":
      return 1;
    case "klaar": {
      const { supabase, schijf, gelukt } = run.uitkomst;
      console.info(
        `Opgeruimd: ${supabase?.maanden.reduce((som, m) => som + m.aanvragen, 0) ?? 0} aanvragen in Supabase, ${supabase?.bestanden ?? 0} bestanden, ${(schijf?.verlopen ?? 0) + (schijf?.verwijderd ?? 0)} mappen op schijf.`,
      );
      return gelukt ? 0 : 1;
    }
  }
}

async function main(): Promise<number> {
  const sync = await synchroniseer();
  const maandcijfers = await vastleggen();
  // Na de maandcijfers: een maand gaat pas weg als hij definitief vastligt.
  const opgeruimd = await opruimen();
  return Math.max(sync, maandcijfers, opgeruimd);
}

process.exitCode = await main();
