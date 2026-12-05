-- Beheeromgeving, fase 1: tabellen, toegangsregels en opslag voor
-- offerteaanvragen.
--
-- Toegang in het kort:
--   anon            niets.
--   authenticated   alleen als actieve beheerder (tabel beheerders):
--                   aanvragen en bijlagen lezen, de status van een aanvraag
--                   wijzigen, notities lezen en toevoegen, het logboek lezen.
--                   Alleen een eigenaar beheert de beheerders.
--   service_role    de server (geheime sleutel): omzeilt RLS en voegt
--                   aanvragen en bijlagen toe. Ook die kan het logboek niet
--                   wijzigen of leegmaken.
--
-- Supabase geeft anon en authenticated standaard alle rechten op nieuwe
-- tabellen en functies in public. Daarom trekt deze migratie die eerst in en
-- geeft ze daarna alleen wat nodig is. RLS staat op elke tabel aan.

-- Typen -----------------------------------------------------------------------

create type public.aanvraag_status as enum (
  'nieuw',
  'in_behandeling',
  'offerte_verstuurd',
  'gewonnen',
  'verloren'
);

create type public.beheerder_rol as enum ('eigenaar', 'medewerker');

-- Tabellen --------------------------------------------------------------------

-- Wie het dashboard mag gebruiken. Een account in auth.users zonder rij hier
-- (of met actief = false) ziet niets.
create table public.beheerders (
  user_id uuid primary key references auth.users (id) on delete cascade,
  naam text not null check (btrim(naam) <> '' and char_length(naam) <= 200),
  rol public.beheerder_rol not null default 'medewerker',
  actief boolean not null default true,
  aangemaakt timestamptz not null default now()
);

-- Eén offerteaanvraag. De kolommen zijn er om te filteren en te zoeken; het
-- volledige AanvraagRecord (src/lib/offerte/opslag.ts) staat in record.
create table public.aanvragen (
  -- Hetzelfde id als in het formulier en op schijf (mapNaam in opslag.ts).
  id text primary key check (id ~ '^[A-Za-z0-9-]{8,64}$'),
  ontvangen timestamptz not null,
  status public.aanvraag_status not null default 'nieuw',
  -- Verdacht als spam (te snel ingevuld); apart van de status.
  verdacht boolean not null default false,
  grote_klus boolean not null default false,
  categorie text not null,
  dienst text,
  naam text not null,
  bedrijf text,
  email text not null,
  telefoon text not null,
  plaats text not null,
  toelichting text,
  -- De vakvelden van het formulier (Aanvraag.details).
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  -- Het volledige AanvraagRecord, met versie, zoals de site het bewaart.
  record jsonb not null check (
    jsonb_typeof(record) = 'object'
    and record ->> 'versie' is not null
    and record ->> 'id' = id
  ),
  -- Bewaartermijn: 12 maanden na ontvangst (bewaarMaanden in opslag.ts),
  -- gerekend in UTC zoals opruimGrens.
  bewaren_tot timestamptz generated always as (
    ((ontvangen at time zone 'UTC') + interval '12 months') at time zone 'UTC'
  ) stored,
  bijgewerkt timestamptz not null default now()
);

create index aanvragen_ontvangen_idx on public.aanvragen (ontvangen desc);
create index aanvragen_status_idx on public.aanvragen (status, ontvangen desc);
create index aanvragen_grote_klus_idx on public.aanvragen (ontvangen desc)
  where grote_klus;
create index aanvragen_verdacht_idx on public.aanvragen (ontvangen desc)
  where verdacht;
create index aanvragen_bewaren_tot_idx on public.aanvragen (bewaren_tot);

-- Bestanden bij een aanvraag. Het bestand zelf staat in de storage-bucket
-- bijlagen, op opslagpad.
create table public.bijlagen (
  id uuid primary key default gen_random_uuid(),
  aanvraag_id text not null references public.aanvragen (id) on delete cascade,
  naam text not null,
  type text not null,
  bytes bigint not null check (bytes >= 0),
  opslagpad text not null unique check (btrim(opslagpad) <> ''),
  aangemaakt timestamptz not null default now()
);

create index bijlagen_aanvraag_idx on public.bijlagen (aanvraag_id);

-- Interne notities bij een aanvraag. Niet te wijzigen of te verwijderen.
create table public.notities (
  id uuid primary key default gen_random_uuid(),
  aanvraag_id text not null references public.aanvragen (id) on delete cascade,
  -- Leeg (null) als het account van de auteur later is verwijderd.
  auteur uuid default auth.uid() references auth.users (id) on delete set null,
  tekst text not null check (btrim(tekst) <> '' and char_length(tekst) <= 10000),
  aangemaakt timestamptz not null default now()
);

create index notities_aanvraag_idx on public.notities (aanvraag_id, aangemaakt);

-- Wie wat deed. Alleen toevoegen: wijzigen, verwijderen en leegmaken zijn
-- voor iedereen geblokkeerd (rechten en triggers). aanvraag_id is bewust geen
-- foreign key: de regels blijven staan als een aanvraag na de bewaartermijn
-- wordt verwijderd. Zet hier dus geen persoonsgegevens in details.
create table public.logboek (
  id bigint generated always as identity primary key,
  wie uuid default auth.uid(),
  actie text not null check (btrim(actie) <> ''),
  aanvraag_id text,
  details jsonb not null default '{}'::jsonb,
  tijd timestamptz not null default now()
);

create index logboek_aanvraag_idx on public.logboek (aanvraag_id, tijd desc);
create index logboek_tijd_idx on public.logboek (tijd desc);

-- Hulpfuncties ----------------------------------------------------------------

-- Of de ingelogde gebruiker een actieve beheerder is. Security definer, zodat
-- de policies de tabel beheerders kunnen lezen zonder zelf op RLS te stuiten.
create function public.is_beheerder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.beheerders
    where user_id = auth.uid()
      and actief
  );
$$;

-- Of de ingelogde gebruiker een actieve eigenaar is.
create function public.is_eigenaar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.beheerders
    where user_id = auth.uid()
      and actief
      and rol = 'eigenaar'
  );
$$;

-- Triggers --------------------------------------------------------------------

-- Houdt bijgewerkt bij bij elke wijziging van een aanvraag.
create function public.zet_bijgewerkt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.bijgewerkt := now();
  return new;
end;
$$;

create trigger aanvragen_bijgewerkt
  before update on public.aanvragen
  for each row execute function public.zet_bijgewerkt();

-- Schrijft elke statuswijziging in het logboek.
create function public.log_statuswijziging()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.logboek (wie, actie, aanvraag_id, details)
  values (
    auth.uid(),
    'status_gewijzigd',
    new.id,
    jsonb_build_object('van', old.status, 'naar', new.status)
  );
  return null;
end;
$$;

create trigger aanvragen_log_status
  after update of status on public.aanvragen
  for each row
  when (old.status is distinct from new.status)
  execute function public.log_statuswijziging();

-- Het logboek is alleen aan te vullen.
create function public.weiger_logboek_wijziging()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Het logboek kan alleen worden aangevuld.'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger logboek_alleen_toevoegen
  before update or delete on public.logboek
  for each row execute function public.weiger_logboek_wijziging();

create trigger logboek_niet_leegmaken
  before truncate on public.logboek
  for each statement execute function public.weiger_logboek_wijziging();

-- Er blijft altijd minstens één actieve eigenaar, zodat niemand zichzelf of
-- de laatste eigenaar buitensluit.
create function public.bewaak_laatste_eigenaar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.beheerders where rol = 'eigenaar' and actief
  ) then
    raise exception 'Er moet minstens één actieve eigenaar blijven.'
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create trigger beheerders_laatste_eigenaar
  after update or delete on public.beheerders
  for each statement execute function public.bewaak_laatste_eigenaar();

-- Rechten ---------------------------------------------------------------------

revoke all on table
  public.beheerders,
  public.aanvragen,
  public.bijlagen,
  public.notities,
  public.logboek
from public, anon, authenticated;

revoke all on sequence public.logboek_id_seq from public, anon, authenticated;

revoke update, delete, truncate on table public.logboek from service_role;

revoke all on function
  public.is_beheerder(),
  public.is_eigenaar(),
  public.zet_bijgewerkt(),
  public.log_statuswijziging(),
  public.weiger_logboek_wijziging(),
  public.bewaak_laatste_eigenaar()
from public, anon, authenticated;

-- De policies roepen deze twee aan als de ingelogde gebruiker.
grant execute on function public.is_beheerder(), public.is_eigenaar()
  to authenticated;

grant select on table public.aanvragen to authenticated;
-- Alleen de status; bijgewerkt zet de trigger zelf.
grant update (status) on table public.aanvragen to authenticated;
grant select on table public.bijlagen to authenticated;
grant select on table public.notities to authenticated;
grant insert (aanvraag_id, tekst, auteur) on table public.notities to authenticated;
grant select on table public.logboek to authenticated;
grant select on table public.beheerders to authenticated;
grant insert (user_id, naam, rol, actief) on table public.beheerders to authenticated;
-- user_id is niet te wijzigen: verwijder en voeg opnieuw toe.
grant update (naam, rol, actief) on table public.beheerders to authenticated;
grant delete on table public.beheerders to authenticated;

-- Row Level Security ----------------------------------------------------------

alter table public.beheerders enable row level security;
alter table public.aanvragen enable row level security;
alter table public.bijlagen enable row level security;
alter table public.notities enable row level security;
alter table public.logboek enable row level security;

create policy "beheerders lezen beheerders"
  on public.beheerders for select to authenticated
  using ((select public.is_beheerder()));

create policy "eigenaar voegt beheerders toe"
  on public.beheerders for insert to authenticated
  with check ((select public.is_eigenaar()));

create policy "eigenaar wijzigt beheerders"
  on public.beheerders for update to authenticated
  using ((select public.is_eigenaar()))
  with check ((select public.is_eigenaar()));

create policy "eigenaar verwijdert beheerders"
  on public.beheerders for delete to authenticated
  using ((select public.is_eigenaar()));

create policy "beheerders lezen aanvragen"
  on public.aanvragen for select to authenticated
  using ((select public.is_beheerder()));

create policy "beheerders wijzigen de status"
  on public.aanvragen for update to authenticated
  using ((select public.is_beheerder()))
  with check ((select public.is_beheerder()));

create policy "beheerders lezen bijlagen"
  on public.bijlagen for select to authenticated
  using ((select public.is_beheerder()));

create policy "beheerders lezen notities"
  on public.notities for select to authenticated
  using ((select public.is_beheerder()));

create policy "beheerders schrijven eigen notities"
  on public.notities for insert to authenticated
  with check ((select public.is_beheerder()) and auteur = (select auth.uid()));

create policy "beheerders lezen het logboek"
  on public.logboek for select to authenticated
  using ((select public.is_beheerder()));

-- Opslag van bijlagen ---------------------------------------------------------

-- Privé bucket: geen openbare links. Alleen de server (service_role) zet er
-- bestanden in; actieve beheerders kunnen ze lezen (en zo een tijdelijke
-- download-URL krijgen).
insert into storage.buckets (id, name, public)
values ('bijlagen', 'bijlagen', false)
on conflict (id) do update set public = false;

create policy "beheerders lezen bijlagen in opslag"
  on storage.objects for select to authenticated
  using (bucket_id = 'bijlagen' and (select public.is_beheerder()));
