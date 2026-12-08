-- Beheeromgeving, fase 5 (vervolg): alleen bekende categorieën en diensten
-- in aanvragen.
--
-- De categorie en dienst van een aanvraag komen uit het formulier, dat ze
-- met zod tegen src/content/diensten.ts controleert. Deze check doet
-- hetzelfde in de database, zodat ook een andere schrijver (de import van
-- de server, een handmatige insert) geen onbekende waarde kan wegschrijven:
-- in de cijfers, de filters en de CSV-export staat zo nooit iets anders dan
-- de vaste lijst. Een dienst is optioneel (null: alleen een categorie
-- gekozen), maar moet bij zijn categorie horen.
--
-- Houd de lijst gelijk aan categorieen in src/content/diensten.ts:
-- tests/aanvragen-diensten.test.ts vergelijkt de nieuwste migratie met de
-- constraint aanvragen_dienst_bekend met die lijst. Een dienst toevoegen:
-- een nieuwe migratie die de constraint vervangt (drop en add). Een dienst
-- weghalen kan pas als er geen aanvragen met die dienst meer zijn, ook niet
-- op schijf (12 maanden): anders weigert de database ze en mislukt de
-- import (importeer_aanvraag) voor die aanvragen.
--
-- Bestaande rijen worden bij het toevoegen gecontroleerd (geen not valid):
-- er staan nog geen echte aanvragen in Supabase, en een onbekende waarde
-- moet hier meteen opvallen in plaats van stil te blijven staan.

alter table public.aanvragen
  add constraint aanvragen_dienst_bekend check (
    case categorie
    when 'voertuigreclame' then dienst is null or dienst in (
      'autobelettering',
      'carwrapping',
      'partial-wrapping',
      'chrome-delete',
      'magneetplaten'
    )
    when 'gevelreclame' then dienst is null or dienst in (
      '3d-freesletters',
      '3d-doosletters',
      'lichtbakken',
      'gevelborden'
    )
    when 'buitenreclame' then dienst is null or dienst in (
      'reclameborden',
      'reclamezuilen',
      'bewegwijzering',
      'vlaggen'
    )
    when 'interieur' then dienst is null or dienst in (
      'fotobehang',
      'muurteksten',
      'interieurwrapping',
      'wandpanelen'
    )
    when 'raamfolie' then dienst is null or dienst in (
      'zandstraalfolie',
      'raambelettering',
      'zonwerende-folie'
    )
    when 'ontwerp' then dienst is null or dienst in (
      'ontwerp-en-visualisatie',
      'dtp',
      'beurssigning',
      'demontage'
    )
    else false
    end
  );
