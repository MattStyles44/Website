/**
 * Na test:e2e (globalTeardown van Playwright): de DATA_DIR van deze run
 * weghalen (data.ts).
 */
import { rmSync } from "node:fs";

import { e2eDataDir } from "./data";

export default function opruimen() {
  rmSync(e2eDataDir(), { recursive: true, force: true });
}
