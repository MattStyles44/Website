-- Een kleine nabootsing van wat Supabase al in elke database heeft, zodat de
-- migraties in supabase/migrations tegen een kale Postgres te testen zijn
-- (npm run test:db). Alleen voor tests; nooit op een echt project draaien.
--
-- Nagebootst:
--   - de rollen anon, authenticated en service_role (die laatste omzeilt RLS);
--   - de standaardrechten die Supabase op nieuwe tabellen, sequences en
--     functies in public geeft (alles, aan alle drie de rollen), zodat de tests
--     laten zien dat de migratie die zelf intrekt;
--   - auth.users, auth.uid() (het sub-claim van de JWT) en auth.jwt() (alle
--     claims, o.a. aal voor MFA);
--   - storage.buckets en storage.objects, met RLS aan.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end;
$$;

grant usage on schema public to anon, authenticated, service_role;

alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on functions to anon, authenticated, service_role;

-- auth ------------------------------------------------------------------------

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now()
);

grant select on auth.users to service_role;

-- Zoals in Supabase: het sub-claim, uit request.jwt.claim.sub (oud) of uit
-- request.jwt.claims (JSON). Leeg (null) zonder ingelogde gebruiker.
create function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid;
$$;

-- Zoals in Supabase: alle claims van de JWT, als jsonb.
create function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb;
$$;

grant execute on function auth.uid(), auth.jwt()
  to anon, authenticated, service_role;

-- storage ---------------------------------------------------------------------

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;

create table storage.buckets (
  id text primary key,
  name text not null unique,
  owner uuid,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now()
);

create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, name)
);

alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
