-- Beheeromgeving, fase 1: tabellen, toegangsregels en opslag voor
-- offerteaanvragen.
--
-- Toegang in het kort:
--   anon            niets.
--   authenticated   alleen als actieve beheerder (tabel beheerders) die met
--                   MFA is ingelogd (aal2 in de JWT): aanvragen en bijlagen
--                   lezen, status en verdacht van een aanvraag wijzigen, een
--                   mislukte mail als afgehandeld markeren, notities lezen en
--                   toevoegen, het logboek lezen. Alleen een eigenaar beheert
--                   de beheerders.
--   service_role    de server (geheime sleutel): omzeilt RLS en voegt
--                   aanvragen en bijlagen toe. Ook die kan het logboek niet
--                   wijzigen of leegmaken; alleen regels na de bewaartermijn
--                   opruimen (ruim_logboek_op).
--
-- Elke wijziging die ertoe doet (status, verdacht, mislukte mail, notities,
-- beheerders) komt via triggers vanzelf in het logboek.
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
  -- De interne mail van deze aanvraag is niet aangekomen (markeerMailMislukt
  -- in opslag.ts). De server zet hem; een beheerder heft hem op met
  -- markeer_mail_afgehandeld() nadat de aanvraag is opgepakt.
  mail_mislukt boolean not null default false,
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
-- Voor de gezondheidscontrole (telMailMislukt) en het dashboard.
create index aanvragen_mail_mislukt_idx on public.aanvragen (ontvangen desc)
  where mail_mislukt;
create index aanvragen_bewaren_tot_idx on public.aanvragen (bewaren_tot);

-- Bestanden bij een aanvraag. Het bestand zelf staat in de storage-bucket
-- bijlagen, op opslagpad: altijd in de map van de aanvraag
-- (<aanvraag_id>/<bestand>), zodat alle bestanden van een aanvraag samen op
-- te ruimen zijn.
--
-- Let op bij het opruimen na de bewaartermijn: deze rij verwijderen (ook via
-- on delete cascade) verwijdert het bestand in de opslag NIET. Verwijder dus
-- eerst de bestanden in <aanvraag_id>/ via de Storage API en daarna de
-- aanvraag.
create table public.bijlagen (
  id uuid primary key default gen_random_uuid(),
  aanvraag_id text not null references public.aanvragen (id) on delete cascade,
  naam text not null,
  type text not null,
  bytes bigint not null check (bytes >= 0),
  opslagpad text not null unique check (
    starts_with(opslagpad, aanvraag_id || '/')
    and char_length(opslagpad) > char_length(aanvraag_id) + 1
    and opslagpad !~ '(^|/)\.{1,2}(/|$)'
  ),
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

-- Wie wat deed. Alleen toevoegen: wijzigen en leegmaken zijn voor iedereen
-- geblokkeerd (rechten en triggers); verwijderen kan alleen voor regels die
-- ouder zijn dan de bewaartermijn (logboek_bewaartermijn), en alleen via
-- ruim_logboek_op(). wie en tijd zet de database zelf. aanvraag_id is bewust
-- geen foreign key: de regels blijven staan als een aanvraag na zijn eigen
-- bewaartermijn wordt verwijderd. Zet hier dus geen persoonsgegevens in
-- details (alleen id's, statussen en rollen).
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

-- Of de ingelogde gebruiker een actieve beheerder is, ingelogd met MFA
-- (aal2: wachtwoord plus tweede factor). Zonder tweede factor ziet ook een
-- beheerder niets. Security definer, zodat de policies de tabel beheerders
-- kunnen lezen zonder zelf op RLS te stuiten.
create function public.is_beheerder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1
      from public.beheerders
      where user_id = auth.uid()
        and actief
    );
$$;

-- Of de ingelogde gebruiker een actieve eigenaar is, ingelogd met MFA.
create function public.is_eigenaar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1
      from public.beheerders
      where user_id = auth.uid()
        and actief
        and rol = 'eigenaar'
    );
$$;

-- Hoe lang een regel in het logboek blijft staan.
create function public.logboek_bewaartermijn()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '24 months';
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

-- Schrijft wijzigingen van status, verdacht en mail_mislukt in het logboek.
create function public.log_aanvraagwijziging()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from new.status then
    insert into public.logboek (actie, aanvraag_id, details)
    values ('status_gewijzigd', new.id,
      jsonb_build_object('van', old.status, 'naar', new.status));
  end if;
  if old.verdacht is distinct from new.verdacht then
    insert into public.logboek (actie, aanvraag_id, details)
    values ('verdacht_gewijzigd', new.id,
      jsonb_build_object('van', old.verdacht, 'naar', new.verdacht));
  end if;
  if old.mail_mislukt is distinct from new.mail_mislukt then
    insert into public.logboek (actie, aanvraag_id)
    values (
      case when new.mail_mislukt then 'mail_mislukt' else 'mail_afgehandeld' end,
      new.id
    );
  end if;
  return null;
end;
$$;

create trigger aanvragen_log_wijziging
  after update of status, verdacht, mail_mislukt on public.aanvragen
  for each row execute function public.log_aanvraagwijziging();

-- Schrijft elke nieuwe notitie in het logboek (zonder de tekst).
create function public.log_notitie()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.logboek (actie, aanvraag_id, details)
  values ('notitie_toegevoegd', new.aanvraag_id,
    jsonb_build_object('notitie', new.id));
  return null;
end;
$$;

create trigger notities_log
  after insert on public.notities
  for each row execute function public.log_notitie();

-- Schrijft het toevoegen, wijzigen (rol of actief) en verwijderen van
-- beheerders in het logboek. Zonder naam: alleen id, rol en actief.
create function public.log_beheerderwijziging()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.logboek (actie, details)
    values ('beheerder_toegevoegd', jsonb_build_object(
      'beheerder', new.user_id, 'rol', new.rol, 'actief', new.actief));
  elsif tg_op = 'UPDATE' then
    if (old.rol, old.actief) is distinct from (new.rol, new.actief) then
      insert into public.logboek (actie, details)
      values ('beheerder_gewijzigd', jsonb_build_object(
        'beheerder', new.user_id,
        'van', jsonb_build_object('rol', old.rol, 'actief', old.actief),
        'naar', jsonb_build_object('rol', new.rol, 'actief', new.actief)));
    end if;
  else
    insert into public.logboek (actie, details)
    values ('beheerder_verwijderd', jsonb_build_object(
      'beheerder', old.user_id, 'rol', old.rol, 'actief', old.actief));
  end if;
  return null;
end;
$$;

create trigger beheerders_log
  after insert or update or delete on public.beheerders
  for each row execute function public.log_beheerderwijziging();

-- wie en tijd van een logregel zet de database, niet degene die schrijft.
-- Zo is een regel niet te antidateren (en daarna op te ruimen).
create function public.zet_logboek_herkomst()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.wie := auth.uid();
  new.tijd := now();
  return new;
end;
$$;

create trigger logboek_herkomst
  before insert on public.logboek
  for each row execute function public.zet_logboek_herkomst();

-- Het logboek is alleen aan te vullen. Verwijderen kan alleen voor regels na
-- de bewaartermijn (en alleen wie het recht delete heeft: niemand behalve de
-- eigenaar van de tabel, via ruim_logboek_op).
create function public.weiger_logboek_wijziging()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and old.tijd < now() - public.logboek_bewaartermijn() then
    return old;
  end if;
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

-- Ruimt logregels na de bewaartermijn op; geeft het aantal. Alleen voor de
-- server (service_role), bijv. vanuit een geplande taak.
create function public.ruim_logboek_op()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  aantal integer;
begin
  delete from public.logboek
  where tijd < now() - public.logboek_bewaartermijn();
  get diagnostics aantal = row_count;
  return aantal;
end;
$$;

-- Markeert de mislukte interne mail van een aanvraag als afgehandeld (het
-- bestand MAIL-NIET-VERSTUURD.txt verwijderen, op de schijfopslag). Een
-- beheerder mag hem alleen opheffen, niet zetten: dat doet alleen de server.
-- Daarom geen kolomrecht, maar deze functie. Geeft true als er iets wijzigde.
create function public.markeer_mail_afgehandeld(aanvraag text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_beheerder() then
    raise exception 'Alleen voor beheerders.'
      using errcode = 'insufficient_privilege';
  end if;
  update public.aanvragen
  set mail_mislukt = false
  where id = aanvraag and mail_mislukt;
  return found;
end;
$$;

-- Er blijft altijd minstens één actieve eigenaar, zodat niemand zichzelf of
-- de laatste eigenaar buitensluit. Het slot zorgt dat twee gelijktijdige
-- wijzigingen na elkaar worden gecontroleerd: anders zien twee eigenaren die
-- tegelijk degraderen elk de ander nog als eigenaar.
create function public.bewaak_laatste_eigenaar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('public.beheerders.eigenaar'));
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

-- Het logboek vult de server alleen aan; opruimen gaat via ruim_logboek_op.
revoke update, delete, truncate on table public.logboek from service_role;

revoke all on function
  public.is_beheerder(),
  public.is_eigenaar(),
  public.logboek_bewaartermijn(),
  public.zet_bijgewerkt(),
  public.log_aanvraagwijziging(),
  public.log_notitie(),
  public.log_beheerderwijziging(),
  public.zet_logboek_herkomst(),
  public.weiger_logboek_wijziging(),
  public.ruim_logboek_op(),
  public.markeer_mail_afgehandeld(text),
  public.bewaak_laatste_eigenaar()
from public, anon, authenticated, service_role;

-- De policies roepen deze twee aan als de ingelogde gebruiker.
grant execute on function public.is_beheerder(), public.is_eigenaar()
  to authenticated;
grant execute on function public.markeer_mail_afgehandeld(text) to authenticated;
grant execute on function public.ruim_logboek_op() to service_role;

grant select on table public.aanvragen to authenticated;
-- Alleen status en verdacht; bijgewerkt zet de trigger zelf en mail_mislukt
-- gaat via markeer_mail_afgehandeld().
grant update (status, verdacht) on table public.aanvragen to authenticated;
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

create policy "beheerders wijzigen status en verdacht"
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
-- download-URL krijgen). Grootte en typen volgen de uploadcontrole van het
-- formulier (src/lib/offerte/uploads.ts: maxTotaleGrootte en opslagTypen);
-- tests/supabase-migraties.test.ts bewaakt dat ze gelijk blijven.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bijlagen',
  'bijlagen',
  false,
  20971520,
  array['application/pdf', 'application/postscript', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "beheerders lezen bijlagen in opslag"
  on storage.objects for select to authenticated
  using (bucket_id = 'bijlagen' and (select public.is_beheerder()));
