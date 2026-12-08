/**
 * End-to-end-tests van de beheeromgeving (`npm run test:e2e`): een echte
 * browser tegen `next start` (de productiebuild: eerst `npm run build`) en
 * een lokale Supabase (`supabase start`, met Mailpit). Zie e2e/doel.ts voor
 * de veiligheidsregels: nooit tegen een echt Supabase-project.
 */
import { defineConfig, devices } from "@playwright/test";

import { maakDataDir } from "./e2e/data";
import { lokaleSupabase } from "./e2e/doel";

const poort = 3100;
const supabase = lokaleSupabase();
// Een eigen DATA_DIR per run (e2e/data.ts), ook voor de workers.
const dataDir = maakDataDir();

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/voorbereiding.ts",
  globalTeardown: "./e2e/opruimen.ts",
  // Eén server met limieten in het geheugen: na elkaar.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: process.env.CI !== undefined,
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${poort}`,
    trace: "off",
    // Nederlandse browser, zoals bij SignUp: taal en tijdzone, en datumvelden
    // als dd-mm-jjjj (die volgen de taal van het browserproces, LANG).
    locale: "nl-NL",
    timezoneId: "Europe/Amsterdam",
    launchOptions: {
      env: { ...process.env, LANG: "nl_NL.UTF-8", LANGUAGE: "nl_NL" },
    },
    screenshot: "off",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next start -p ${poort}`,
    url: `http://localhost:${poort}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: "pipe",
    env: {
      SUPABASE_URL: supabase.url,
      SUPABASE_PUBLISHABLE_KEY: supabase.publishable,
      SUPABASE_SECRET_KEY: supabase.geheim,
      // Aanvragen op schijf, voor het afhandelen van een mislukte mail.
      DATA_DIR: dataDir,
    },
  },
});
