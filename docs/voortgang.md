# Voortgang en volgende stap

Laatst bijgewerkt: 21 december 2026. Lees dit na `brief.md`, `merk.md` en `processen.md`.

## Stand van zaken

De website en de beheeromgeving zijn klaar en gemerged (fase 1 tot en met 7, PR #27 tot en met #36), en daarna verbeterd met klikbare foto's, losse projectpagina's en een nieuwe kop (PR #38 tot en met #40). De beheeromgeving werkt op de testomgeving `https://signup-reclame.vercel.app/beheer`, gekoppeld aan het echte Supabase-project. Wat nog ontbreekt is de eigen server: de site draait nog niet op `https://www.sign-up.nl`.

## Gedaan (9 tot en met 20 december 2026)

### Nieuwe kop, fase 4 van de websiteverbeteringen (PR #40, 20 december 2026)

- **Diensten-menu op desktop:** een mega-menu met de 6 categorieën en hun diensten, een blok "Weet je nog niet precies wat je nodig hebt?" met de offerteknop, en "Alle diensten bekijken". Te bedienen met het toetsenbord: Enter of pijl omlaag opent, pijltjes, Home en End verplaatsen, Esc sluit en zet de focus terug. Sluit ook bij een klik erbuiten.
- **Compacte kop:** na 16 pixels scrollen wordt de kop compacter, met een doorschijnende achtergrond en een schaduw. Alleen met `transform`, dus zonder verspringen (CLS 0).
- **Mobiel:** de kop verdwijnt bij omlaag scrollen en komt terug bij omhoog scrollen. Nooit als het menu open is of de focus in de kop staat.
- **Mobiel menu op volledig scherm:** een modale `<dialog>` met focus-val, Esc, scroll-lock, de knoppen offerte, bellen en WhatsApp bovenaan, en Diensten als uitklapbare lijst.
- **Bereikbaarheid:** "Nu bereikbaar, tot 16:00" of "Weer bereikbaar maandag om 09:00", berekend uit de openingstijden in `src/content/site.ts` (tijdzone Europe/Amsterdam). De browser vult de tekst in, zodat de gecachete pagina altijd klopt.
- **Toegankelijkheid:** skip-link "Naar de inhoud", zichtbare focusranden en `prefers-reduced-motion`.
- **Code:** `src/lib/bereikbaarheid.ts` en `src/lib/kop-stand.ts` als losse functies met tests; nieuwe client-componenten `diensten-menu.tsx`, `kop-gedrag.tsx` en `bereikbaar-status.tsx`.
- **Getest** op de preview en op `signup-reclame.vercel.app`, op 1280 en 375 pixels breed. Niet getest: Safari en echte touch-apparaten.

### Losse projectpagina's, fase 3 van de websiteverbeteringen (PR #39, 20 december 2026)

- **Pagina per project:** `/projecten/[slug]` met kruimelpad (Home › Projecten › titel), de projectgegevens, de samenvatting, alle foto's (voor-foto eerst), de tekst uit Sanity, links naar de uitgevoerde diensten, "Meer projecten" (eerst projecten met dezelfde dienst) en de offerte-oproep. JSON-LD voor het kruimelpad.
- **Projecttekst in Sanity:** projecten hebben een veld `tekst` (Portable Text), opgehaald in `projectenQuery`.
- **Pas indexeren als er genoeg is:** een projectpagina krijgt `noindex, follow` en staat niet in de sitemap tot het project minstens 1 foto én 80 woorden `tekst` heeft (`isIndexeerbaar` en `minWoordenVoorIndex` in `src/lib/projecten.ts`). Zo komen er geen dunne pagina's in Google.
- **Titel en deelafbeelding:** de titel is "projecttitel in plaats" als er een plaats is; de eerste projectfoto is de og:image.
- **Links:** de projecttitels op `/projecten`, op de dienstpagina's en bij uitgelichte projecten linken naar de projectpagina.
- **Bij de start:** geen van de 15 projecten heeft al `tekst`, en maar 1 heeft een plaats. Alle projectpagina's staan dus nog op noindex (zie "Nog open").

### Klikbare foto's en deelafbeelding homepage, fase 1 en 2 van de websiteverbeteringen (PR #38, 20 december 2026)

- **Fotovergroter:** projectfoto's en fotogalerijen zijn klikbaar en openen in een native `<dialog>` (`src/components/fotoset.tsx`, logica in `src/lib/fotoset.ts`). Met teller "Foto N van M", vorige/volgende-knoppen en pijltoetsen, vegen op touch, Esc of klik op de achtergrond sluit en de focus gaat terug naar de foto. Bladeren stopt bij de eerste en laatste foto.
- **Deelafbeelding:** de homepage had geen og:image (hij staat in `(site)/`, onder `app/opengraph-image.tsx`, en een eigen `openGraph` vervangt die van de layout). Alle vaste pagina's krijgen nu de standaard-deelafbeelding.

### Beheeromgeving, fase 5 tot en met 7 (PR #33 tot en met #36)

- **Fase 5, cijfers (#33, #34):**
  - `/beheer/cijfers`: aanvragen per periode en per dienst, het aandeel grote klussen, gewonnen tegenover verloren, en een export naar CSV.
  - Reactietijd: de knop "Klant gecontacteerd" bepaalt of de belofte "reactie binnen 24 uur op werkdagen" gehaald is.
  - Eigen klikteller voor WhatsApp en telefoon, zonder cookies en zonder persoonsgegevens.
  - Maandcijfers blijven ook na het opruimen van aanvragen bewaard, zonder persoonsgegevens.
- **Fase 6, opruimen en AVG (#35):**
  - Dagelijkse opruimtaak: aanvragen en bijlagen na 12 maanden weg uit Supabase, de opslag en `DATA_DIR`.
  - Een aanvraag verwijderen op verzoek van de klant (AVG), met een vastgelegde, anonieme bijdrage aan de maandcijfers.
  - Privacyverklaring op `/privacy`, met KvK-nummer 42173927 en de bewaartermijnen.
- **Fase 7, livegang klaarzetten (#36):**
  - Uitrol op een eigen server: systemd-dienst, Caddy (HTTPS, doorverwijzing naar `www`), deployscript met schemacontrole, gezondheidscontrole en automatisch terugzetten, en een script voor migraties.
  - Rooktest na de uitrol: `npm run rooktest -- <adres>`.
  - Handleiding voor beheerders op `/beheer/hulp`.
  - Go-live checklist in de README.
  - CI controleert de deploybestanden (shellcheck, systemd en Caddy).

### Supabase en testomgeving ingericht (10 tot en met 19 december 2026)

- **Supabase-project** `signup-beheer` (referentie `obdqjfhvriiwsristrnf`) in Frankfurt, in een eigen organisatie "SignUp admin". Alle 10 migraties staan erop (schemaversie `20261214090000`), met migratiehistorie.
- **Eerste eigenaar:** Mattijn is eigenaar, met een gekoppelde code-app.
- **Auth-instellingen:**
  - aanmelden uit, TOTP aan;
  - Site URL en redirect-URL op de testomgeving;
  - de Nederlandse mail voor "wachtwoord vergeten";
  - mail via de eigen mailserver (`mail.sign-up.nl`, afzender `info@sign-up.nl`).
- **Vercel:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` en `SUPABASE_SECRET_KEY` staan bij Production en Preview. Inloggen op de testomgeving werkt.
- **Oude Supabase-project** `supabase-coffee-fence` (Zürich, via Vercel aangemaakt) is leeg en wordt niet gebruikt.
- **Oude site:**
  - WordPress op een AWS EC2-server in Frankfurt (`3.77.231.230`);
  - DNS bij TransIP;
  - mail bij MXroute.
  - De beheerder van de oude site zet de nieuwe site over. Daarvoor is een overdrachtsnotitie gemaakt.

## Nog open

1. **Eigen server en livegang** (door de beheerder van de oude site): server inrichten, uitrollen, DNS omzetten. Volg de "Go-live checklist" in de README.
2. **Mail van de site via Resend:**
   - het domein `sign-up.nl` verifiëren in Resend (records op `send.sign-up.nl` en `resend._domainkey.sign-up.nl`);
   - daarna `RESEND_API_KEY` en `MAIL_FROM` instellen. Zonder deze twee weigert de productiebuild.
3. **Extra MX-record `10 sign-up.nl`** vóór de DNS-wissel weghalen, in overleg met de DNS-beheerder.
4. **Supabase bij de livegang:**
   - Site URL en redirect-URL omzetten naar `https://www.sign-up.nl`.
   - De minimale wachtwoordlengte staat nog op 6; zet hem op 12, met letters en cijfers.
   - Ook nog te doen:
     - de afzendernaam in "SignUp Reclame";
     - het uitnodigingssjabloon;
     - de Rate Limits verhogen;
     - de sessieduur instellen (Pro-plan).
   - **Het plan:** de organisatie staat op Free. Pro wordt aangeraden voor dagelijkse backups en om pauzeren te voorkomen.
5. **Opruimen na de overstap:**
   - het lege Supabase-project in Zürich en de bijbehorende koppeling in Vercel weghalen;
   - de Supabase-tokens intrekken die voor de inrichting zijn gebruikt.
6. **Privacy:**
   - verwerkersovereenkomsten met Supabase, Resend, MXroute en de hostingpartij, vóór de eerste echte aanvraag;
   - de naam van de hostingpartij en de bewaartermijn van mail en backups invullen in `src/content/privacy.ts`;
   - nagaan waar Resend en MXroute gegevens verwerken.
7. **Monitoring:** een uptime-monitor op `/api/health` en `/api/health/aanvragen`, en afspreken wie de meldingen krijgt.
8. **Uit eerdere fases:**
   - afspraakverzoeken worden nog niet gemeten;
   - feestdagen tellen niet als vrije dag in de reactietijd;
   - zoeken in het beheer negeert geen accenten en zoekt niet op telefoonnummer;
   - het offerteformulier toont zonder JavaScript waarschijnlijk geen melding na verzenden;
   - de redirects van de oude URL's moeten nog gecontroleerd worden tegen de huidige site.
9. **PR #14** (rustige animaties) staat nog open en is niet beoordeeld.
10. **Nieuwe kop:** nog controleren in Safari (desktop en iOS) en op een echte telefoon.
11. **Projectteksten in Sanity:** per project minstens 80 woorden `tekst`, een plaats en een datum (maand en jaar) invullen. Pas met de tekst wordt de projectpagina geïndexeerd en opgenomen in de sitemap; de plaats komt ook in de paginatitel, en plaats en datum staan in de regel onder de titel.

## Volgende stap

**De livegang op de eigen server**, uitgevoerd door de beheerder van de oude site, met de overdrachtsnotitie en de "Go-live checklist" in de README. Begin met het verifiëren van `sign-up.nl` in Resend, want zonder dat kan de productiebuild niet slagen.
