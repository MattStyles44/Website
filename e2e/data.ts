/**
 * De DATA_DIR van de testserver in test:e2e: per run een nieuwe, eigen map
 * (mkdtemp), geen vast pad in /tmp. playwright.config.ts maakt hem één keer
 * aan in het hoofdproces en zet hem in E2E_DATA_DIR; de server (webServer)
 * en de workers (die de omgeving van het hoofdproces erven) lezen hem daar.
 * opruimen.ts haalt hem na de run weg.
 *
 * Testgereedschap, geen code van de site; daarom leest het zelf process.env.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** De omgevingsvariabele met de map van deze run. */
const naam = "E2E_DATA_DIR";

/** De markering van een mislukte interne mail (src/lib/offerte/opslag.ts). */
export const markering = "MAIL-NIET-VERSTUURD.txt";

/** Maakt de map voor deze run (alleen in playwright.config.ts), of geeft de bestaande. */
export function maakDataDir(): string {
  const bestaand = process.env[naam];
  if (bestaand) return bestaand;
  const map = mkdtempSync(path.join(tmpdir(), "signup-e2e-"));
  mkdirSync(path.join(map, "aanvragen"), { mode: 0o700 });
  process.env[naam] = map;
  return map;
}

/** De map van deze run, in de tests. */
export function e2eDataDir(): string {
  const map = process.env[naam];
  if (!map)
    throw new Error(`${naam} ontbreekt: start via playwright.config.ts.`);
  return map;
}
