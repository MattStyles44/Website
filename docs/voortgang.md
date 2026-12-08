# Voortgang en volgende stap

Laatst bijgewerkt: 8 december 2026. Lees dit na `brief.md`, `merk.md` en `processen.md`.

## Gedaan in de laatste sessie (2 tot en met 8 december 2026)

De site is kritisch beoordeeld door vier reviewers. Daaruit kwam een stappenplan in fases (fase 1, de inhoud, volgt later). Elke fase is gebouwd door een worker, nagekeken door een judge en pas gemerged als de checks slaagden.

### Website (PR #18 tot en met #26)

- **Omgeving (#18):** alleen `https://www.sign-up.nl` op de eigen server geldt als productie. Alles anders (ook Vercel) krijgt `noindex`. Een productiebuild zonder `RESEND_API_KEY`, `MAIL_FROM`, `DATA_DIR` of `IP_HEADER` wordt geweigerd.
- **Aanvragen (#19, #20, #21):**
  - Elke aanvraag wordt eerst op de server bewaard in `DATA_DIR`, met de bijlagen. Daarna wordt gemaild, met nieuwe pogingen als dat mislukt. Aanvragen blijven 12 maanden bewaard.
  - Mislukt alleen de bevestigingsmail, dan krijgt de bezoeker geen foutmelding.
  - Een aanvraag zonder bijlage wordt niet meer geweigerd.
- **Misbruik (#22):** honeypot, minimale invulduur en een limiet per IP (via `IP_HEADER` van de eigen reverse proxy) en per e-mailadres.
- **Formulier (#23):** de vakvragen zijn optioneel, er mag tot 20 MB worden meegestuurd en grote foto's worden verkleind.
- **Veiligheid (#24):** CSP en beveiligingsheaders, `/api/health/aanvragen` voor mislukte mails, en opruimen na 12 maanden.
- **SEO en snelheid (#26):** zoektitels, werkgebied in de omschrijvingen, één formulier op `/offerte` en een lichtere pagina. Openingstijden (ma–vr 9:00–16:00) en coördinaten staan in de structured data en op de contactpagina.
- **Merk en UX (#25):** compacte logo-bol, WhatsApp in de kop, een rustigere homepage en footer.
- Daarmee zijn open punten 3 tot en met 7 van 28 november opgelost: waarschuwing bij te grote bestanden, de juiste melding bij bestanden, `noindex` op previews, canonical per pagina en mobiele snelheid.

### Beheeromgeving (PR #27 tot en met #29)

Besluit 5 december 2026: een eigen beheeromgeving op `/beheer` met Supabase Cloud in Frankfurt (zie `processen.md`). Stappenplan in 7 fases; fase 1 tot en met 3 zijn klaar.

- **Fase 1, database (#27):**
  - Tabellen voor aanvragen, bijlagen, notities, beheerders en een logboek dat niet te wijzigen is. Er is een afgeschermde opslag voor bijlagen.
  - Toegang alleen voor actieve beheerders met een tweede inlogstap (aal2) en een sessie van hooguit 12 uur. Dat wordt in de database zelf afgedwongen.
  - Het logboek bewaart 24 maanden, aanvragen 12 maanden.
- **Fase 2, formulier koppelen (#28):**
  - Elke aanvraag gaat eerst naar de eigen server, dan de mail, dan het antwoord. Daarna volgt een kopie naar Supabase.
  - Een synchronisatie bij het starten en elke 10 minuten haalt gemiste aanvragen in. Verwijderde aanvragen komen niet terug.
  - `/api/health/aanvragen` meldt problemen met Supabase.
- **Fase 3, inloggen (#29):**
  - Inloggen alleen op uitnodiging, met wachtwoord plus een code uit een code-app (TOTP). Daarnaast wachtwoord instellen en vergeten.
  - De eigenaar beheert beheerders op `/beheer/beheerders`.
  - Limieten op inlogpogingen en codes. Na 5 foute codes wordt de beheerder gewaarschuwd en worden alle sessies afgemeld.
- **Tests:** in CI draaien de databasetests, tests tegen een echte lokale Supabase en inlogtests in de browser (Playwright).
- **Projectregel:** `process.env.NEXT_RUNTIME` mag direct gelezen worden in `src/instrumentation.ts` (zie AGENTS.md).

## Nog open

1. **Mail instellen** (blokkeert de eerste echte aanvraag):
   - Domein `sign-up.nl` verifiëren in Resend (SPF en DKIM bij TransIP). De MX-records van MXroute en het bestaande SPF-record niet vervangen: Resend toevoegen aan het SPF-record, geen tweede record maken.
   - `RESEND_API_KEY` en `MAIL_FROM` instellen (bijvoorbeeld `SignUp Reclame <offerte@sign-up.nl>`).
2. **Eigen server inrichten:** `DATA_DIR` (met backup), `IP_HEADER` van de reverse proxy en `APP_URL` op `https://www.sign-up.nl`. Bouw per omgeving, met `APP_URL` al gezet tijdens de build. Stappen staan in de README.
3. **Supabase Cloud** (Frankfurt), volgens de README:
   - project aanmaken en de migraties toepassen;
   - signups uit en MFA aan;
   - Site URL en redirect-URL's instellen;
   - Nederlandse mailsjablonen en eigen SMTP via Resend;
   - Rate Limits verhogen;
   - de eerste eigenaar aanmaken.
   - Daarna `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` en `SUPABASE_SECRET_KEY` op de server zetten.
4. **Afzender voor de inlogmails** op sign-up.nl kiezen.
5. **Privacy:**
   - verwerkersovereenkomst met Supabase;
   - privacyverklaring met Resend, hosting en Supabase als verwerkers, plus de bewaartermijnen (aanvragen 12 maanden, logboek 24 maanden);
   - het KvK-nummer is nog nodig.
6. **Zonder JavaScript:** het offerteformulier toont na verzenden waarschijnlijk geen foutmeldingen en geen bevestiging. Met Cache Components komt het antwoord van een actie niet in de HTML. Het beheer lost dit op met Post/Redirect/Get; het formulier nog niet.
7. **Oude URL's:** de 301-redirects voor de oude pagina's (signing, groot formaat) controleren tegen de huidige site.
8. **PR #14** (rustige animaties) staat nog open en is niet beoordeeld.

## Volgende stap

**Fase 4 van de beheeromgeving: het dashboard op `/beheer`.**

- Een lijst van aanvragen met filters op status, dienst, grote klus en datum, en een zoekfunctie.
- Per aanvraag een detailpagina met bijlagen (tijdelijke, beveiligde links), statussen (nieuw, in behandeling, offerte verstuurd, gewonnen, verloren), notities, het vrijgeven van spam en het afhandelen van mislukte mails.
- Zie "Notes for later phases" in de README. Functies die `is_beheerder()` controleren, roep je aan met de JWT van de beheerder, nooit met de geheime sleutel. Het afhandelen van een mislukte mail geeft ook de markering op schijf vrij.

Daarna volgen fase 5 (cijfers en KPI's), fase 6 (opruimen, beveiliging en privacy) en fase 7 (livegang). Los daarvan kan de overstap naar de eigen server (open punten 1 tot en met 3) al eerder.
