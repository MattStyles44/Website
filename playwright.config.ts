/**
 * End-to-end-tests van de beheeromgeving (`npm run test:e2e`): een echte
 * browser tegen `next start` (de productiebuild: eerst `npm run build`) en
 * een lokale Supabase (`supabase start`, met Mailpit). Zie e2e/doel.ts voor
 * de veiligheidsregels: nooit tegen een echt Supabase-project.
 */
import { defineConfig, devices } from "@playwright/test";

import { e2eDataDir } from "./e2e/data";
import { lokaleSupabase } from "./e2e/doel";

const poort = 3100;
const supabase = lokaleSupabase();

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/voorbereiding.ts",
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
      DATA_DIR: e2eDataDir,
    },
  },
});
