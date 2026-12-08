-- Beheeromgeving, fase 4: zoeken in aanvragen.
--
-- Het dashboard zoekt op naam, bedrijf, e-mail, plaats en aanvraagnummer.
-- Over meerdere kolommen tegelijk zoeken kan in PostgREST alleen met een
-- or-filter, en dat is een tekst waarin de zoekterm zelf komt te staan
-- (komma's, punten en haakjes hebben daarin een betekenis). Die tekst zelf
-- samenstellen uit wat iemand intypt, is foutgevoelig.
--
-- Daarom één kolom met al die velden samen, in kleine letters. De site
-- filtert daarop per zoekwoord met een gewone ilike-filter: de zoekterm is
-- dan een losse waarde (een parameter van de query), geen deel van een
-- filtertekst. Alleen de jokertekens van LIKE (%, _ en \) moeten nog worden
-- ontsnapt; dat doet src/lib/beheer/filters.ts.
--
-- Een gegenereerde kolom: de database houdt hem zelf bij, niemand kan hem
-- schrijven (ook de server niet). Beheerders lezen hem via het bestaande
-- leesrecht op de tabel; het updaterecht blijft beperkt tot status en
-- verdacht. Geen index: binnen de bewaartermijn van 12 maanden gaat het om
-- hooguit een paar honderd aanvragen, en zoeken op een deel van een woord
-- (ilike '%…%') gebruikt een gewone index toch niet.

alter table public.aanvragen
  add column zoektekst text generated always as (
    lower(
      id || ' ' || naam || ' ' || coalesce(bedrijf, '') || ' ' || email
        || ' ' || plaats
    )
  ) stored;
