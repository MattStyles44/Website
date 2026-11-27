# Voortgang website SignUp Reclame

Stand van zaken op 27 november 2026.

## Klaar

- **Fase 0–1:** businessbrief (`brief.md`, `merk.md`, `processen.md`), projectregels, format-hook en CI.
- **Fase 3–5:** sitestructuur, offerte-backend, Sanity CMS en SEO (JSON-LD met vestiging).
- **Mail:** Resend-transport, met een .ics-bestand in de interne mail bij afspraakverzoeken. Uploads mogen samen maximaal 4 MiB zijn; grotere bestanden gaan per mail naar info@sign-up.nl.
- **Huisstijl en interface:** design-tokens, Barlow-fonts, componenten in `src/components/ui`, `/styleguide`, de pagina-interface en het offerteformulier.
- **Mobiel:** verfijningen en een contactbalk. De homepage heeft een teamfoto en een SEO-tekst.
- **Projecten:** 15 projecten en een parkeerbordproject staan in Sanity, met Voor/Na-foto's op `/projecten`. Kentekens zijn geblurd, EXIF-gegevens verwijderd en er staan geen klantnamen bij.
- **Online:** de site staat op Vercel op https://signup-reclame.vercel.app, met automatische deploy vanaf `main`.
- **Gemerged:** PR #1 t/m #13 staan op `main`.

## Wacht op beoordeling

- **PR #14 (job 10, beweging):** dit is branch `beweging`. Het gaat om:
  - onthullen bij scrollen;
  - zachte paginawissels;
  - kaarten die iets omhoog komen bij hover;
  - respect voor "minder beweging".
- **Job 12 ("Recent werk" op dienst- en categoriepagina's):** dit staat op branch `recent-werk-diensten`. De PR moet nog worden geopend.

## Nog te doen

### Bouwen

1. **Job 11:** het logo als lichtreclame. De vorige poging is mislukt en de escrow is ongebruikt verlopen, dus deze job moet opnieuw worden gestart.
2. **Job 13:** één 3D-blikvanger op de homepage.

### Go-live (fase 8)

1. **Vercel:** zet `RESEND_API_KEY`, `MAIL_FROM` en `SANITY_WEBHOOK_SECRET` in Vercel. Dit doet de eigenaar zelf, omdat het geheimen zijn.
2. **Vercel Pro:** upgrade naar Vercel Pro. Hobby is alleen voor niet-commercieel gebruik.
3. **Hostingpartij:** die zet de DNS-records:
   - `A @ 216.198.79.1`
   - `CNAME www 251d404b4a28d4a8.vercel-dns-017.com`
   - de Resend-records: `TXT resend._domainkey`, `CNAME rsend` en `CNAME send`
4. **Privacyverklaring:** schrijf de tekst.
5. **Sanity-teksten:** lees de 30 conceptteksten en de tekst van het parkeerbordproject na.
6. **Sanity-webhook:** stel de webhook naar `/api/revalidate` in, na de go-live.

### Opruimen

- **Huur terughalen:** na 18 december 2026 kan de huur van de opleverboeken van jobs 1 en 2 worden teruggehaald.
- **Worktrees:** verwijder na het mergen `C:\signup\wt-beweging` en `C:\signup\wt-recent-werk`.
