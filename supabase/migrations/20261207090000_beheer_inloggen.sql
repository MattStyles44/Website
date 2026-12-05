-- Beheeromgeving, fase 3: inloggen.
--
-- 1. Sessieduur: een sessie geeft hooguit 12 uur na het inloggen toegang,
--    ook rechtstreeks in de database (niet alleen in de site). is_beheerder()
--    en is_eigenaar() eisen nu ook dat de vroegste stap in de claim amr niet
--    ouder is dan sessie_maximale_duur(). Gelijk aan maximaleSessieDuurSeconden
--    in src/lib/beheer/toegang.ts (test:db controleert dat).
-- 2. Mislukte codes uit de code-app, per gebruiker en duurzaam (een herstart
--    van de site leegt de teller niet). Alleen via de functies hieronder.
-- 3. zoek_account(): een bestaand account op e-mailadres vinden, voor het
--    uitnodigen. Alleen voor de server (service_role); maakt niets aan en
--    verandert niets aan een eerdere uitnodiging.

-- Sessieduur ------------------------------------------------------------------

create function public.sessie_maximale_duur()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '12 hours';
$$;

-- Of de sessie in de JWT niet te oud is: de vroegste tijdstempel in amr (het
-- inloggen) ligt binnen sessie_maximale_duur(). Zonder bruikbare amr: nee.
create function public.sessie_niet_verlopen()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (
      select min((regel ->> 'timestamp')::double precision)
      from jsonb_array_elements(
        case
          when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
            then (select auth.jwt()) -> 'amr'
          else '[]'::jsonb
        end
      ) as regel
      where jsonb_typeof(regel -> 'timestamp') = 'number'
    ) >= extract(epoch from now() - public.sessie_maximale_duur()),
    false
  );
$$;

create or replace function public.is_beheerder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and public.sessie_niet_verlopen()
    and exists (
      select 1
      from public.beheerders
      where user_id = auth.uid()
        and actief
    );
$$;

create or replace function public.is_eigenaar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and public.sessie_niet_verlopen()
    and exists (
      select 1
      from public.beheerders
      where user_id = auth.uid()
        and actief
        and rol = 'eigenaar'
    );
$$;

-- Mislukte codes --------------------------------------------------------------

-- Eén rij per mislukte code. Geen rechten voor wie dan ook: alleen de
-- functies hieronder (security definer) lezen en schrijven, en altijd alleen
-- voor de ingelogde gebruiker zelf.
create table public.mislukte_codes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  tijd timestamptz not null default now()
);

create index mislukte_codes_gebruiker_idx
  on public.mislukte_codes (user_id, tijd desc);

alter table public.mislukte_codes enable row level security;

-- Het venster waarin mislukte codes meetellen.
create function public.mislukte_codes_venster()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '1 hour';
$$;

-- Meer rijen per gebruiker in het venster worden niet vastgelegd.
create function public.mislukte_codes_plafond()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 50;
$$;

-- Het aantal mislukte codes van de ingelogde gebruiker in het venster.
create function public.aantal_mislukte_codes()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.mislukte_codes
  where user_id = auth.uid()
    and tijd >= now() - public.mislukte_codes_venster();
$$;

-- Legt een mislukte code vast voor de ingelogde gebruiker (ook met alleen een
-- wachtwoord, aal1) en geeft het aantal in het venster. Ruimt oude regels op;
-- boven het plafond voegt het niets meer toe.
create function public.registreer_mislukte_code()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  aantal integer;
begin
  if auth.uid() is null then
    raise exception 'Alleen voor een ingelogde gebruiker.'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.mislukte_codes
  where user_id = auth.uid()
    and tijd < now() - interval '24 hours';
  select count(*)::integer into aantal
  from public.mislukte_codes
  where user_id = auth.uid()
    and tijd >= now() - public.mislukte_codes_venster();
  -- Een plafond: wie rechtstreeks (buiten de site om) blijft registreren,
  -- laat de tabel niet onbeperkt groeien. De site weigert al bij 10.
  if aantal >= public.mislukte_codes_plafond() then
    return aantal;
  end if;
  insert into public.mislukte_codes (user_id) values (auth.uid());
  return aantal + 1;
end;
$$;

-- Wist de mislukte codes van de ingelogde gebruiker na een goede code. Alleen
-- met aal2: wie alleen het wachtwoord heeft, kan de teller niet leegmaken.
create function public.wis_mislukte_codes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'aal'), '') <> 'aal2' then
    raise exception 'Alleen na een goede code (aal2).'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.mislukte_codes where user_id = auth.uid();
end;
$$;

-- Account opzoeken ------------------------------------------------------------

-- Het account met dit e-mailadres, en of het al in gebruik is (bevestigd of
-- ooit ingelogd). Alleen voor de server.
create function public.zoek_account(adres text)
returns table (id uuid, bevestigd boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, (u.email_confirmed_at is not null or u.last_sign_in_at is not null)
  from auth.users u
  where lower(u.email) = lower(btrim(adres))
  limit 1;
$$;

-- Rechten ---------------------------------------------------------------------

revoke all on table public.mislukte_codes
  from public, anon, authenticated, service_role;
revoke all on sequence public.mislukte_codes_id_seq
  from public, anon, authenticated, service_role;

revoke all on function
  public.sessie_maximale_duur(),
  public.sessie_niet_verlopen(),
  public.mislukte_codes_venster(),
  public.mislukte_codes_plafond(),
  public.aantal_mislukte_codes(),
  public.registreer_mislukte_code(),
  public.wis_mislukte_codes(),
  public.zoek_account(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.aantal_mislukte_codes(),
  public.registreer_mislukte_code(),
  public.wis_mislukte_codes()
to authenticated;
grant execute on function public.zoek_account(text) to service_role;
