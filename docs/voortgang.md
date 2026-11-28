# Voortgang website SignUp Reclame

Stand van zaken op 28 november 2026.

## Afgeronde fases

| Fase | Inhoud | Status |
| --- | --- | --- |
| 0 | Businessbrief (`brief.md`, `merk.md`, `processen.md`) | Klaar |
| 1 | Projectregels, format-hook en CI | Klaar |
| 3 | Sitestructuur en offerte-backend | Klaar |
| 4 | Sanity CMS | Klaar |
| 5 | SEO (JSON-LD met vestiging) | Klaar |
| 6–7 | Huisstijl, pagina-interface en offerteformulier | Klaar |
| 8 (voorbereiding) | Site live op Vercel, domeinen toegevoegd | Klaar |
| 8 (go-live) | DNS, geheimen, Vercel Pro, privacy, webhook | Nog te doen |

## Klaar

- **Mail:** Resend-transport, met een .ics-bestand in de interne mail bij afspraakverzoeken. Uploads mogen samen maximaal 4 MiB zijn; grotere bestanden gaan per mail naar info@sign-up.nl.
- **Huisstijl en interface:** design-tokens, Barlow-fonts, componenten in `src/components/ui`, `/styleguide`, de pagina-interface en het offerteformulier.
- **Mobiel:** verfijningen en een contactbalk. De homepage heeft een teamfoto en een SEO-tekst.
- **Projecten:** 15 projecten en een parkeerbordproject staan in Sanity, met Voor/Na-foto's op `/projecten`. Kentekens zijn geblurd, EXIF-gegevens verwijderd en er staan geen klantnamen bij.
- **Online:** de site staat op Vercel op https://signup-reclame.vercel.app, met automatische deploy vanaf `main`.
- **Gemerged:** PR #1 t/m #13 staan op `main`.

## Wacht op beoordeling

- **PR #14 (job 10, beweging):** branch `beweging`. Onthullen bij scrollen, zachte paginawissels, kaarten die iets omhoog komen bij hover en respect voor "minder beweging". Nog niet gemerged.
- **Job 12 ("Recent werk" op dienst- en categoriepagina's):** branch `recent-werk-diensten` is gepusht. De PR moet nog worden geopend via https://github.com/MattStyles44/Website/compare/main...recent-werk-diensten?expand=1
- **Dit overzicht:** branch `docs-voortgang` is gepusht, maar de PR is nog niet geopend. GitHub meldde mogelijk een conflict met `main`; dat moet bij het openen worden bekeken. Link: https://github.com/MattStyles44/Website/compare/main...docs-voortgang?expand=1

## Vervolgstappen

### 1. PR's openen en beoordelen (eigenaar)

1. Open de PR voor `recent-werk-diensten` en voor `docs-voortgang`. Dit lukt alleen in de browser op de pc, of met het browservenster zichtbaar.
2. Bekijk PR #14 en de PR van job 12 op de preview van Vercel.
3. Zeg expliciet "merge" als ze goed zijn; zonder dat wordt er niets gemerged.

### 2. Bouwen

1. **Job 11 (logo als lichtreclame):** twee keer mislukt doordat de sessie te grote bestanden las en vastliep op het samenvatten van de context. De escrow is ongebruikt verlopen. Herstart met:
   - een nieuwe escrow;
   - een eigen worktree;
   - alleen kleine, gerichte leesacties (stukjes van bestanden, geen hele specs of logs).
2. **Job 13:** één 3D-blikvanger op de homepage, als eigen job met eigen spec en check.

### 3. Go-live (fase 8)

1. **Vercel-geheimen:** zet `RESEND_API_KEY`, `MAIL_FROM` en `SANITY_WEBHOOK_SECRET` in Vercel. Dit doet de eigenaar zelf.
2. **Vercel Pro:** upgrade naar Vercel Pro. Hobby is alleen voor niet-commercieel gebruik.
3. **Hostingpartij:** die zet de DNS-records:
   - `A @ 216.198.79.1`
   - `CNAME www 251d404b4a28d4a8.vercel-dns-017.com`
   - de Resend-records: `TXT resend._domainkey`, `CNAME rsend` en `CNAME send`
4. **Privacyverklaring:** schrijf de tekst.
5. **Sanity-teksten:** lees de 30 conceptteksten en de tekst van het parkeerbordproject na.
6. **Sanity-webhook:** stel de webhook naar `/api/revalidate` in, na de go-live.

### 4. Opruimen

- **Huur terughalen:** na 18 december 2026 kan de huur van de opleverboeken van jobs 1 en 2 worden teruggehaald.
- **Worktrees:** verwijder na het mergen `C:\signup\wt-beweging` en `C:\signup\wt-recent-werk`.
