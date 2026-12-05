import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// `npm run test:supabase`: het formulier en de synchronisatie tegen een
// echte, lokale Supabase (`supabase start`: database, API en opslag). Apart
// van `npm test`; zie tests/supabase/doel.setup.ts voor de veiligheidsregels.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Zoals Next.js op de server: `server-only` is daar een leeg bestand.
      "server-only": fileURLToPath(
        new URL("./node_modules/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["tests/supabase/**/*.test.ts"],
    globalSetup: ["tests/supabase/doel.setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
