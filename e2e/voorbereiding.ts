/**
 * Voorbereiding van test:e2e (globalSetup van Playwright): maakt de
 * DATA_DIR van de testserver leeg (data.ts) en wacht tot de lokale Supabase
 * de eigen mailsjablonen gebruikt (zie tests/supabase/mailpit.ts).
 */
import { createClient } from "@supabase/supabase-js";

import { wachtOpSjablonen } from "../tests/supabase/mailpit";
import { leegDataDir } from "./data";
import { lokaleSupabase } from "./doel";

export default async function voorbereiding() {
  leegDataDir();
  const supabase = lokaleSupabase();
  await wachtOpSjablonen(
    createClient(supabase.url, supabase.geheim, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    supabase.mailpit,
  );
}
