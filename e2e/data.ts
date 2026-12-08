/**
 * De DATA_DIR van de testserver in test:e2e: een vast pad, zodat
 * playwright.config.ts (de server) en de tests (aanvragen op schijf) dezelfde
 * map gebruiken. Wordt bij elke run leeggemaakt (voorbereiding.ts).
 */
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const e2eDataDir = path.join(tmpdir(), "signup-e2e-data");

/** De markering van een mislukte interne mail (src/lib/offerte/opslag.ts). */
export const markering = "MAIL-NIET-VERSTUURD.txt";

/** Maakt de DATA_DIR van de testserver leeg. */
export function leegDataDir(): void {
  rmSync(e2eDataDir, { recursive: true, force: true });
  mkdirSync(path.join(e2eDataDir, "aanvragen"), {
    recursive: true,
    mode: 0o700,
  });
}
