/**
 * De 404-pagina voor een aanvraagnummer dat niet kan bestaan, als vaste
 * HTML voor de proxy (src/proxy.ts). Waarom niet een gewone pagina: een
 * rewrite in de proxy naar een eigen pagina houdt de status 404 niet vast
 * (Next.js antwoordt dan 200), en notFound() in de pagina kan het ook niet
 * (met Cache Components is de status dan al 200). De opmaak volgt de
 * huisstijl van /beheer met de merkkleuren uit src/content/merk.ts (de
 * Tailwind-tokens werken hier niet) en het lettertype van de site als het
 * er is, anders het systeemlettertype. Geen scripts, geen gegevens.
 */
import { merkKleuren } from "@/content/merk";

import { beheerPaden } from "@/lib/beheer/paden";

export function nietGevondenHtml(): string {
  const k = merkKleuren;
  const stijl = [
    `*{box-sizing:border-box}`,
    `body{margin:0;background:${k.wit};color:${k.navy};font-family:Barlow,ui-sans-serif,system-ui,"Segoe UI",Arial,sans-serif;font-size:1.0625rem;line-height:1.6}`,
    `header{border-bottom:2px solid ${k.vlak}}`,
    `.kop,main{max-width:48rem;margin:0 auto;padding:0.75rem 1rem}`,
    `.kop{font-weight:700;font-size:1.25rem}`,
    `main{padding-top:2.5rem;padding-bottom:3.5rem}`,
    `h1{font-size:2.25rem;line-height:1.1;margin:0 0 0.75rem}`,
    `p{font-size:1.25rem;margin:0 0 2rem;max-width:60ch}`,
    `a.knop{display:inline-flex;align-items:center;min-height:2.75rem;padding:0.5rem 1.5rem;border:2px solid ${k.blauw};border-radius:9999px;color:${k.blauw};font-weight:600;text-decoration:none}`,
    `a.knop:hover{background:${k.blauw};color:${k.wit}}`,
    `a:focus-visible{outline:3px solid ${k.blauw};outline-offset:3px}`,
    `@media (min-width:40rem){.kop,main{padding-left:1.5rem;padding-right:1.5rem}h1{font-size:3rem}main{padding-top:3.5rem}}`,
  ].join("");
  return [
    `<!doctype html><html lang="nl"><head><meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta name="robots" content="noindex, nofollow">`,
    `<title>Aanvraag niet gevonden | Beheer SignUp Reclame</title>`,
    `<style>${stijl}</style></head><body>`,
    `<header><div class="kop">SignUp Reclame · Beheer</div></header>`,
    `<main id="inhoud"><h1>Aanvraag niet gevonden</h1>`,
    `<p>Dit is geen geldig aanvraagnummer. Controleer de link, of zoek de aanvraag op in de lijst.</p>`,
    `<a class="knop" href="${beheerPaden.aanvragen}">Naar de aanvragen</a>`,
    `</main></body></html>`,
  ].join("");
}
