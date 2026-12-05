import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Next.js vervangt `server-only` op de server door een leeg bestand;
      // de tests draaien ook "op de server", dus hier net zo.
      "server-only": fileURLToPath(
        new URL("./node_modules/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Apart, met een echte database: npm run test:db (Postgres) en
    // npm run test:supabase (lokale Supabase).
    exclude: ["tests/db/**", "tests/supabase/**", "node_modules/**"],
    // `npm run test:coverage`: welke code de tests raken (rapport in coverage/).
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["text-summary", "html"],
    },
  },
});
