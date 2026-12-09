-- Beheeromgeving, fase 5 (vervolg): alleen bekende categorieën en diensten
-- in aanvragen.
--
-- De categorie en dienst van een aanvraag komen uit het formulier, dat ze
-- met zod tegen src/content/diensten.ts controleert. De database dwingt
-- hetzelfde af, zodat ook een andere schrijver (de import van de server,
-- een handmatige insert) geen onbekende waarde kan wegschrijven: in de
-- cijfers, de filters en de CSV-export staat zo nooit iets anders dan de
-- vaste lijst.
--
-- Waarom tabellen (categorieen en diensten) met foreign keys, en geen
-- check-constraint met een lijst:
-- - de lijst staat op één plek in de database en is op te vragen
--   (toegestane_diensten(), voor de controle bij het opstarten in
--   src/lib/beheer/migratie.ts), zonder een constraint te ontleden;
-- - een dienst toevoegen is één insert in een nieuwe migratie;
-- - een dienst weghalen kan alleen als geen aanvraag hem nog gebruikt (de
--   foreign key weigert de delete). Zo kan de lijst nooit krimpen onder
--   bestaande aanvragen.
-- Een dienst is optioneel (null: alleen een categorie gekozen); de foreign
-- key op (categorie, dienst) slaat een rij zonder dienst over (match
-- simple), de foreign key op categorie controleert die altijd.
--
-- Houd de rijen gelijk aan src/content/diensten.ts: tests/db/diensten.test.ts
-- vergelijkt ze na alle migraties, en de server meldt bij het opstarten een
-- dienst die de database niet toestaat. Een aanvraag op schijf met een
-- dienst die hier ontbreekt, weigert de import (importeer_aanvraag).

create table public.categorieen (
  slug text primary key check (slug ~ '^[a-z0-9-]+$')
);

create table public.diensten (
  categorie text not null references public.categorieen (slug),
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  primary key (categorie, slug)
);

alter table public.categorieen enable row level security;
alter table public.diensten enable row level security;

revoke all on table public.categorieen, public.diensten
from public, anon, authenticated, service_role;
-- Alleen de server leest de lijst (de controle bij het opstarten). Niemand
-- schrijft hem buiten de migraties om.
grant select on table public.categorieen, public.diensten to service_role;

insert into public.categorieen (slug) values
  ('voertuigreclame'),
  ('gevelreclame'),
  ('buitenreclame'),
  ('interieur'),
  ('raamfolie'),
  ('ontwerp');

insert into public.diensten (categorie, slug) values
  ('voertuigreclame', 'autobelettering'),
  ('voertuigreclame', 'carwrapping'),
  ('voertuigreclame', 'partial-wrapping'),
  ('voertuigreclame', 'chrome-delete'),
  ('voertuigreclame', 'magneetplaten'),
  ('gevelreclame', '3d-freesletters'),
  ('gevelreclame', '3d-doosletters'),
  ('gevelreclame', 'lichtbakken'),
  ('gevelreclame', 'gevelborden'),
  ('buitenreclame', 'reclameborden'),
  ('buitenreclame', 'reclamezuilen'),
  ('buitenreclame', 'bewegwijzering'),
  ('buitenreclame', 'vlaggen'),
  ('interieur', 'fotobehang'),
  ('interieur', 'muurteksten'),
  ('interieur', 'interieurwrapping'),
  ('interieur', 'wandpanelen'),
  ('raamfolie', 'zandstraalfolie'),
  ('raamfolie', 'raambelettering'),
  ('raamfolie', 'zonwerende-folie'),
  ('ontwerp', 'ontwerp-en-visualisatie'),
  ('ontwerp', 'dtp'),
  ('ontwerp', 'beurssigning'),
  ('ontwerp', 'demontage');

-- Bestaande rijen worden bij het toevoegen gecontroleerd (geen not valid):
-- er staan nog geen echte aanvragen in Supabase, en een onbekende waarde
-- moet hier meteen opvallen.
alter table public.aanvragen
  add constraint aanvragen_categorie_bekend
    foreign key (categorie) references public.categorieen (slug),
  add constraint aanvragen_dienst_bekend
    foreign key (categorie, dienst) references public.diensten (categorie, slug);

-- De toegestane combinaties: per categorie een rij zonder dienst (alleen een
-- categorie gekozen) en een rij per dienst. Voor de server.
create function public.toegestane_diensten()
returns table (categorie text, dienst text)
language sql
stable
set search_path = ''
as $$
  select c.slug, null::text from public.categorieen as c
  union all
  select d.categorie, d.slug from public.diensten as d
  order by 1, 2 nulls first;
$$;

revoke all on function public.toegestane_diensten()
from public, anon, authenticated, service_role;
grant execute on function public.toegestane_diensten() to service_role;
