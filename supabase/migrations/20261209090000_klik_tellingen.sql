-- Beheeromgeving, fase 5: klikken op WhatsApp en telefoon tellen.
--
-- Een eigen teller, zonder cookies en zonder persoonsgegevens: per dag (in
-- Nederlandse tijd), per soort (whatsapp of telefoon) en per plek op de site
-- alleen een aantal. Geen IP-adres, geen user agent, geen tijdstip fijner
-- dan de dag, geen pagina-adres. Daarom ook geen bewaartermijn: er staat
-- niets in dat naar een persoon te herleiden is.
--
-- Ophogen kan alleen via tel_klik() (security definer), en alleen de server
-- (service_role) mag die aanroepen. Niemand anders kan de tabel schrijven,
-- ook de server niet rechtstreeks. Beheerders (actief, met MFA) lezen.
--
-- De plekken staan vast; houd de lijst gelijk aan klikPlekken in
-- src/lib/klikken.ts (tests/klikken.test.ts controleert dat).

create type public.klik_soort as enum ('whatsapp', 'telefoon');

create table public.klik_tellingen (
  dag date not null,
  soort public.klik_soort not null,
  plek text not null check (plek in (
    'kop',
    'menu',
    'snelle-acties',
    'footer',
    'contactpagina',
    'dienstpagina',
    'offerte-blok',
    'offertepagina',
    'formulier',
    'foutpagina',
    'onbekend'
  )),
  aantal integer not null default 0 check (aantal >= 0),
  primary key (dag, soort, plek)
);

alter table public.klik_tellingen enable row level security;

revoke all on table public.klik_tellingen
from public, anon, authenticated, service_role;

-- Beheerders lezen de tellingen (pagina /beheer/cijfers); de server leest ze
-- voor de maandcijfers.
grant select on table public.klik_tellingen to authenticated, service_role;

create policy "beheerders lezen klik_tellingen"
  on public.klik_tellingen for select to authenticated
  using ((select public.is_beheerder()));

-- Telt één klik op de dag van vandaag (Nederlandse tijd): atomair, ook bij
-- gelijktijdige klikken (insert ... on conflict). Geeft het nieuwe aantal.
create function public.tel_klik(soort public.klik_soort, plek text)
returns integer
language sql
security definer
set search_path = ''
as $$
  insert into public.klik_tellingen as t (dag, soort, plek, aantal)
  values (
    (now() at time zone 'Europe/Amsterdam')::date,
    tel_klik.soort,
    tel_klik.plek,
    1
  )
  on conflict (dag, soort, plek)
  do update set aantal = t.aantal + 1
  returning t.aantal;
$$;

revoke all on function public.tel_klik(public.klik_soort, text)
from public, anon, authenticated, service_role;
grant execute on function public.tel_klik(public.klik_soort, text)
to service_role;
