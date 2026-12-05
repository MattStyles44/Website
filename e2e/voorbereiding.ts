/**
 * Voorbereiding van test:e2e (globalSetup van Playwright): wacht tot de
 * lokale Supabase de eigen mailsjablonen gebruikt (zie
 * tests/supabase/mailpit.ts).
 */
import { createClient } from "@supabase/supabase-js";

import { wachtOpSjablonen } from "../tests/supabase/mailpit";
import { lokaleSupabase } from "./doel";

export default async function voorbereiding() {
  const supabase = lokaleSupabase();
  await wachtOpSjablonen(
    createClient(supabase.url, supabase.geheim, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    supabase.mailpit,
  );
}
