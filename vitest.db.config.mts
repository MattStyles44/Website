import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// `npm run test:db`: de toegangsregels van de database (supabase/migrations)
// tegen een echte Postgres. Apart van `npm test`, dat geen database nodig heeft.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globalSetup: ["tests/db/database.setup.ts"],
    // Eén database voor alle bestanden: na elkaar, niet tegelijk.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
