# Voortgang en volgende stap

Laatst bijgewerkt: 28 november 2026. Lees dit na `brief.md`, `merk.md` en `processen.md`.

## Gedaan in de laatste sessie (controle van de preview-site en de offerte-mail)

- **Site gecontroleerd** op `signup-reclame.vercel.app`: alle 18 pagina's geven 200, een onbekende pagina geeft 404, `robots.txt` en `sitemap.xml` bestaan, en structured data (LocalBusiness) staat erin.
- **Lighthouse:** desktop 100 op alles; mobiel prestaties 90 (home) en 93 (`/offerte`), de rest 100. Enige zwakte: Total Blocking Time op mobiel (310–410 ms), door één groot JavaScript-chunk.
- **Offerteformulier getest:** validatie en foutmeldingen werken (leeg, ongeldig e-mailadres en telefoonnummer, extra verplichte velden per categorie). Een testaanvraag met een bijlage van 3 MB werd door de server geaccepteerd en toonde de bedankmelding.
- **Oorzaak van de ontbrekende mail gevonden:** zonder `RESEND_API_KEY` en `MAIL_FROM` logde de site de mail alleen, terwijl het formulier "verstuurd" meldde. Er is dus nooit een mail naar `info@sign-up.nl` gegaan.
- **Fix gemerged** (PR #15): in productie geeft het mailtransport nu een duidelijke fout als die twee variabelen ontbreken. De bezoeker ziet dan de melding met WhatsApp en telefoon, en de fout staat in het Vercel-log. In ontwikkeling en test blijft het loggen.

## Nog open

1. **Mail instellen** (blokkeert de eerste echte aanvraag):
   - Domein `sign-up.nl` verifiëren in Resend (SPF en DKIM bij TransIP). MX-records van MXroute en het bestaande SPF-record niet vervangen: Resend toevoegen aan het SPF-record, geen tweede record maken.
   - In de nieuwe host `RESEND_API_KEY` en `MAIL_FROM` zetten (bijvoorbeeld `SignUp Reclame <offerte@sign-up.nl>`), voor productie en preview, en opnieuw uitrollen.
2. **Testaanvraag** doen na de overstap naar de andere host: één aanvraag met bijlage, controleren dat de interne mail bij `info@sign-up.nl` en de bevestiging bij de klant aankomt. Bij de eerste test zijn de testgegevens "TEST Negeren" gebruikt; die aanvraag is nooit aangekomen.
3. **Bestanden boven de limiet:** de pagina toont geen waarschuwing als je een bestand kiest dat samen boven 4 MB uitkomt (de server wijst het wel af). Waarschuwing vóór het versturen toevoegen.
4. **Foutmelding bij bestanden:** "Had je bestanden gekozen? Kies ze dan opnieuw" verschijnt ook als er geen bestand was gekozen. Alleen tonen als er echt een bestand was.
5. **Indexering van previews:** niet-productie-omgevingen op `noindex` zetten, zodat de preview-URL niet naast `www.sign-up.nl` in Google komt.
6. **Canonical op subpagina's** controleren: elke pagina moet naar zichzelf wijzen, niet naar de homepage.
7. **Mobiele snelheid** (optioneel): zware client-componenten (formulier, menu) met `next/dynamic` later laden.

## Volgende stap

**Overzetten van de website naar de andere host.** Daarbij: alleen het A- en `www`-record wijzigen, de MX-records van MXroute laten staan, alle oude URL's doorsturen (301), `APP_URL` op `https://www.sign-up.nl` zetten (canonical, sitemap en robots), de mailvariabelen opnieuw instellen, en daarna de testaanvraag uit punt 2 doen.
