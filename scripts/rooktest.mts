/**
 * `npm run rooktest -- https://www.sign-up.nl`: controleert na een uitrol of
 * de site werkt (src/lib/rooktest.ts). Alleen GET en HEAD: verstuurt geen
 * formulier en logt niet in.
 *
 * Bij https://www.sign-up.nl verwacht de test de productiesite (indexeren
 * toegestaan, sitemap met www.sign-up.nl). Bij een ander adres verwacht hij
 * een preview of testserver (alles noindex), tenzij je `--productie` meegeeft:
 * bijvoorbeeld op de server zelf vóór de DNS-wijziging,
 * `npm run rooktest -- http://127.0.0.1:3000 --productie`.
 *
 * Exitcode 0 als niets fout is (waarschuwingen tellen niet), anders 1.
 */
import { isProductieAdres, rapport, rooktest } from "@/lib/rooktest";

const argumenten = process.argv.slice(2);
const basis = argumenten.find((argument) => !argument.startsWith("--"));

if (basis === undefined || !URL.canParse(basis)) {
  console.error(
    "Gebruik: npm run rooktest -- <adres van de site> [--productie]\nBijvoorbeeld: npm run rooktest -- https://www.sign-up.nl",
  );
  process.exitCode = 2;
} else {
  const productie =
    argumenten.includes("--productie") || isProductieAdres(basis);
  const controles = await rooktest({ basis, productie, fetch });
  const { tekst, geslaagd } = rapport(basis, productie, controles);
  console.info(tekst);
  process.exitCode = geslaagd ? 0 : 1;
}
