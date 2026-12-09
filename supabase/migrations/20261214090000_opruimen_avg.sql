-- Beheeromgeving, fase 6: opruimen na de bewaartermijn en verwijderen op
-- verzoek van de klant (AVG).
--
-- 1. Eén route om te verwijderen: verwijder_aanvraag_via(aanvraag, actie)
--    (security definer, voor niemand rechtstreeks aan te roepen). Hij neemt
--    het slot per nummer, vergrendelt de rij (select … for update), legt de
--    anonieme bijdrage van de aanvraag aan de maandcijfers vast
--    (verwijderde_bijdragen), markeert de maand als bevroren, schrijft de
--    tombstone, verwijdert de aanvraag en logt, alles in één transactie.
--    verwijder_aanvraag (de server), ruim_maand_op (opruimen) en
--    verwijder_aanvraag_avg (de eigenaar) lopen er allemaal doorheen.
-- 2. Maandcijfers blijven exact. De bijdrage bevat alleen maand, categorie,
--    dienst, status, spam, grote klus, de uitkomst van de reactietermijn en
--    de reactietijd in werktijd: geen nummer, geen tijdstip, geen
--    persoonsgegevens. De vastlegging in TypeScript (src/lib/beheer/
--    maandcijfers.ts, dezelfde rekenregels als /beheer/cijfers) telt de
--    resterende aanvragen plus de bijdragen op. Zo gaan vastgelegde totalen
--    niet omlaag door een verwijdering, en blijven latere statuswijzigingen
--    van de overige aanvragen gewoon meetellen. De reactie wordt bij het
--    verwijderen berekend met werktijd() en termijn_einde(), gelijk aan
--    werktijdMs() en termijnEinde() in src/lib/beheer/cijfers.ts (test:db
--    vergelijkt ze). bevroren is alleen een vlag (er is in deze maand
--    verwijderd); hij blokkeert niets.
-- 3. ruim_maand_op(maand): ruimt één hele maand op (Nederlandse kalender),
--    alleen als de bewaartermijn van de laatst mogelijke aanvraag van die
--    maand voorbij is (dezelfde rekenregel als bewaren_tot) EN de maand
--    definitief is vastgelegd (maandcijfers.vastgelegd na het einde van de
--    maand). Anders weigert hij. Bewust weigeren en niet zelf vastleggen: de
--    berekening staat in TypeScript; de server legt een ontbrekende maand
--    eerst vast (src/lib/beheer/opruimen.ts) en roept dan deze functie aan.
--    De garantie zit zo in de database: zonder definitieve cijfers geen
--    opruiming.
-- 4. verwijder_aanvraag_avg(aanvraag): verwijderen op verzoek van de klant,
--    alleen door een actieve eigenaar met MFA (is_eigenaar(), met de JWT van
--    de eigenaar). Logregel aanvraag_verwijderd_avg (wie = de eigenaar).
-- 5. Bestanden: een policy laat een eigenaar de bestanden van een
--    verwijderde aanvraag uit de bucket halen (met zijn eigen JWT, na
--    verwijder_aanvraag_avg). op_te_ruimen_bestanden() geeft de server de
--    bestanden in de bucket zonder aanvraag: van verwijderde aanvragen
--    meteen, van halve uploads na een veilige marge. De server verwijdert
--    ze daarna via de Storage API (rijen verwijderen haalt geen bestanden
--    weg).
-- 6. ruim_hulptabellen_op(): tombstones die niet meer nodig zijn, en oude
--    mislukte codes.

-- Maandcijfers -----------------------------------------------------------------

-- Gezet bij de eerste verwijdering in een vastgelegde maand. Alleen een
-- vlag; de server kan hem niet schrijven (geen kolomrecht).
alter table public.maandcijfers add column bevroren timestamptz;

revoke insert, update on table public.maandcijfers from service_role;
grant insert (
  maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
  reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken, vastgelegd
) on table public.maandcijfers to service_role;
-- maand staat erbij omdat een upsert van PostgREST elke meegestuurde kolom
-- in de update zet, ook de sleutel.
grant update (
  maand, aanvragen, grote_klussen, spam, gewonnen, verloren, open,
  reactie_op_tijd, reactie_beoordeeld, per_categorie, klikken, vastgelegd
) on table public.maandcijfers to service_role;

-- De anonieme bijdrage van elke verwijderde aanvraag aan de maandcijfers.
-- Alleen de server leest (de vastlegging); niemand schrijft rechtstreeks:
-- alleen verwijder_aanvraag_via. Geen nummer en geen tijdstip van de
-- aanvraag, dus geen bewaartermijn.
create table public.verwijderde_bijdragen (
  id bigint generated always as identity primary key,
  maand date not null check (extract(day from maand) = 1),
  categorie text not null,
  dienst text,
  status public.aanvraag_status not null,
  verdacht boolean not null,
  grote_klus boolean not null,
  -- Zoals ReactieSoort in src/lib/beheer/cijfers.ts, op het moment van
  -- verwijderen.
  reactie text not null check (
    reactie in ('op-tijd', 'te-laat', 'te-laat-zonder', 'binnen-termijn')
  ),
  -- De reactietijd in werktijd (ms), alleen met een reactie.
  reactie_werktijd_ms bigint check (reactie_werktijd_ms >= 0)
);

create index verwijderde_bijdragen_maand_idx
  on public.verwijderde_bijdragen (maand);

alter table public.verwijderde_bijdragen enable row level security;

revoke all on table public.verwijderde_bijdragen
from public, anon, authenticated, service_role;
revoke all on sequence public.verwijderde_bijdragen_id_seq
from public, anon, authenticated, service_role;
grant select on table public.verwijderde_bijdragen to service_role;

-- Maanden (Nederlandse kalender) --------------------------------------------

-- Het begin van een maand (de eerste, 00:00 in Nederland).
create function public.maand_begin(maand date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', maand::timestamp) at time zone 'Europe/Amsterdam';
$$;

-- Het einde van een maand: het begin van de volgende.
create function public.maand_einde(maand date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (date_trunc('month', maand::timestamp) + interval '1 month')
    at time zone 'Europe/Amsterdam';
$$;

-- De maand (de eerste, Nederlandse kalender) van een tijdstip.
create function public.maand_van(tijd timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', tijd at time zone 'Europe/Amsterdam')::date;
$$;

-- Of de bewaartermijn van elke aanvraag uit deze maand op `op` voorbij is:
-- die van een aanvraag op het laatste moment van de maand, met de
-- rekenregel van bewaren_tot (ontvangen plus 12 maanden in UTC). Die regel
-- stijgt mee met ontvangen, dus dan is hij voor de hele maand voorbij.
create function public.maand_verlopen(maand date, op timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select ((public.maand_einde(maand) at time zone 'UTC') + interval '12 months')
    at time zone 'UTC' <= op;
$$;

-- Of de maand definitief is vastgelegd: vastgelegd na het einde van de maand.
create function public.maand_definitief(maand date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.maandcijfers as m
    where m.maand = date_trunc('month', maand_definitief.maand::timestamp)::date
      and m.vastgelegd >= public.maand_einde(maand_definitief.maand)
  );
$$;

-- Werktijd (gelijk aan src/lib/beheer/cijfers.ts) -----------------------------

-- De tijd tussen twee momenten waarin zaterdag en zondag (in Nederland) niet
-- meetellen. Gelijk aan werktijdMs().
create function public.werktijd(van timestamptz, tot timestamptz)
returns interval
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(
    greatest(
      interval '0',
      least(d.eind, werktijd.tot) - greatest(d.begin, werktijd.van)
    )
  ), interval '0')
  from (
    select
      dag::date::timestamp at time zone 'Europe/Amsterdam' as begin,
      (dag::date + 1)::timestamp at time zone 'Europe/Amsterdam' as eind
    from generate_series(
      (werktijd.van at time zone 'Europe/Amsterdam')::date::timestamp,
      (werktijd.tot at time zone 'Europe/Amsterdam')::date::timestamp,
      interval '1 day'
    ) as dag
    where extract(isodow from dag) < 6
  ) as d
  where werktijd.tot > werktijd.van;
$$;

-- Het moment waarop 24 uur op werkdagen na ontvangst verstrijkt. Gelijk aan
-- termijnEinde().
create function public.termijn_einde(ontvangen timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  rest interval := interval '24 hours';
  dag date := (ontvangen at time zone 'Europe/Amsterdam')::date;
  start timestamptz;
  beschikbaar interval;
begin
  loop
    if extract(isodow from dag) < 6 then
      start := greatest(
        dag::timestamp at time zone 'Europe/Amsterdam',
        ontvangen
      );
      beschikbaar := (dag + 1)::timestamp at time zone 'Europe/Amsterdam'
        - start;
      if beschikbaar >= rest then
        return start + rest;
      end if;
      rest := rest - greatest(beschikbaar, interval '0');
    end if;
    dag := dag + 1;
  end loop;
end;
$$;

-- Verwijderen ------------------------------------------------------------------

-- De ene route om een aanvraag te verwijderen. Onder het slot per nummer en
-- met de rij vergrendeld: de bijdrage aan de maandcijfers, de maand als
-- bevroren markeren, de tombstone, het verwijderen (met bijlage-rijen en
-- notities, via cascade) en een logregel (actie) zonder persoonsgegevens,
-- in één transactie. De tombstone komt er ook als de aanvraag er niet
-- (meer) is. Security definer zonder rechten voor wie dan ook: alleen de
-- functies hieronder roepen hem aan.
create function public.verwijder_aanvraag_via(aanvraag text, actie text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  rij record;
  eerste timestamptz;
  einde timestamptz;
begin
  if actie is null or actie not in (
    'aanvraag_verwijderd', 'aanvraag_opgeruimd', 'aanvraag_verwijderd_avg'
  ) then
    raise exception 'verwijder_aanvraag_via: onbekende actie.'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.aanvraag_slot(aanvraag);
  insert into public.verwijderde_aanvragen (id) values (aanvraag)
  on conflict (id) do nothing;

  select a.ontvangen, a.categorie, a.dienst, a.status, a.verdacht,
    a.grote_klus
  into rij
  from public.aanvragen as a
  where a.id = aanvraag
  for update;
  if not found then
    return false;
  end if;

  -- De eerste reactie: het eerste vastgelegde contact na ontvangst (zoals
  -- eersteReacties() en reactieActies in cijfers.ts).
  select min(l.tijd) into eerste
  from public.logboek as l
  where l.aanvraag_id = aanvraag
    and l.actie = 'klant_gecontacteerd'
    and l.tijd >= rij.ontvangen;
  einde := public.termijn_einde(rij.ontvangen);

  insert into public.verwijderde_bijdragen (
    maand, categorie, dienst, status, verdacht, grote_klus, reactie,
    reactie_werktijd_ms
  ) values (
    public.maand_van(rij.ontvangen),
    rij.categorie,
    rij.dienst,
    rij.status,
    rij.verdacht,
    rij.grote_klus,
    case
      when eerste is null and now() > einde then 'te-laat-zonder'
      when eerste is null then 'binnen-termijn'
      when eerste <= einde then 'op-tijd'
      else 'te-laat'
    end,
    case
      when eerste is null then null
      else round(
        extract(epoch from public.werktijd(rij.ontvangen, eerste)) * 1000
      )::bigint
    end
  );

  update public.maandcijfers as m
  set bevroren = coalesce(m.bevroren, now())
  where m.maand = public.maand_van(rij.ontvangen);

  delete from public.aanvragen as a where a.id = aanvraag;
  insert into public.logboek (actie, aanvraag_id) values (actie, aanvraag);
  return true;
end;
$$;

-- Zoals in fase 2, nu via dezelfde route. Security definer, omdat
-- verwijder_aanvraag_via voor niemand rechtstreeks aan te roepen is.
create or replace function public.verwijder_aanvraag(aanvraag text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.verwijder_aanvraag_via(aanvraag, 'aanvraag_verwijderd');
end;
$$;

-- De maanden met aanvragen die volledig voorbij de bewaartermijn zijn, en of
-- ze al definitief zijn vastgelegd. Voor de server: eerst ontbrekende
-- maanden vastleggen, dan ruim_maand_op per maand.
create function public.op_te_ruimen_maanden()
returns table (maand date, definitief boolean)
language sql
stable
set search_path = ''
as $$
  select m.maand, public.maand_definitief(m.maand)
  from (
    select distinct public.maand_van(a.ontvangen) as maand
    from public.aanvragen as a
    where a.bewaren_tot <= now()
  ) as m
  where public.maand_verlopen(m.maand)
  order by m.maand;
$$;

-- Ruimt één hele maand op. Weigert een maand die nog niet volledig voorbij
-- de bewaartermijn is, of waarvan de maandcijfers niet definitief zijn
-- vastgelegd. Geeft het aantal verwijderde aanvragen. Alleen voor de
-- server.
create function public.ruim_maand_op(maand date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  eerste date := date_trunc('month', ruim_maand_op.maand::timestamp)::date;
  nummer text;
  aantal integer := 0;
begin
  if ruim_maand_op.maand is null or ruim_maand_op.maand <> eerste then
    raise exception 'ruim_maand_op: geef de eerste dag van een maand.'
      using errcode = 'invalid_parameter_value';
  end if;
  if not public.maand_verlopen(eerste) then
    raise exception 'ruim_maand_op: % is nog niet volledig voorbij de bewaartermijn.', eerste
      using errcode = 'check_violation';
  end if;
  -- Het slot op de rij houdt een gelijktijdige vastlegging tegen tot het
  -- einde van de transactie.
  perform 1 from public.maandcijfers as m
  where m.maand = eerste
  for update;
  if not public.maand_definitief(eerste) then
    raise exception 'ruim_maand_op: de maandcijfers van % zijn niet definitief vastgelegd.', eerste
      using errcode = 'check_violation';
  end if;

  for nummer in
    select a.id
    from public.aanvragen as a
    where a.ontvangen >= public.maand_begin(eerste)
      and a.ontvangen < public.maand_einde(eerste)
    order by a.ontvangen, a.id
  loop
    if public.verwijder_aanvraag_via(nummer, 'aanvraag_opgeruimd') then
      aantal := aantal + 1;
    end if;
  end loop;
  return aantal;
end;
$$;

-- Verwijderen op verzoek van de klant (AVG). Alleen een actieve eigenaar met
-- MFA en een sessie van hooguit 12 uur; altijd met de JWT van de eigenaar
-- aanroepen (wie in het logboek). Geeft true als er een aanvraag was; de
-- tombstone komt er ook als hij er niet (meer) was, zodat een kopie die
-- alleen op schijf staat niet alsnog binnenkomt.
create function public.verwijder_aanvraag_avg(aanvraag text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_eigenaar() then
    raise exception 'Alleen voor een eigenaar.'
      using errcode = 'insufficient_privilege';
  end if;
  if aanvraag is null or aanvraag !~ '^[A-Za-z0-9-]{8,64}$' then
    raise exception 'Ongeldig aanvraagnummer.'
      using errcode = 'invalid_parameter_value';
  end if;
  return public.verwijder_aanvraag_via(aanvraag, 'aanvraag_verwijderd_avg');
end;
$$;

-- Bestanden --------------------------------------------------------------------

-- Of de ingelogde gebruiker de bestanden in deze map mag verwijderen: een
-- actieve eigenaar met MFA, en de aanvraag is verwijderd (tombstone, geen
-- rij meer). Voor de policy hieronder.
create function public.mag_bijlagen_wissen(map text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_eigenaar()
    and exists (
      select 1 from public.verwijderde_aanvragen as v where v.id = map
    )
    and not exists (
      select 1 from public.aanvragen as a where a.id = map
    );
$$;

create policy "eigenaar verwijdert bijlagen van verwijderde aanvragen"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'bijlagen'
    and (select public.mag_bijlagen_wissen(split_part(name, '/', 1)))
  );

-- Zo lang blijft een map zonder aanvraag (een halve upload) staan voordat de
-- server hem opruimt. Een upload en de import erna duren seconden; de
-- synchronisatie probeert het elke 10 minuten opnieuw. Twee dagen is ruim.
create function public.bijlagen_marge()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '2 days';
$$;

-- De bestanden in de bucket bijlagen die weg mogen: in een map zonder
-- aanvraag, waarvan de aanvraag is verwijderd (tombstone) of waarvan het
-- nieuwste bestand ouder is dan bijlagen_marge(). Hooguit `maximaal` paden,
-- zodat de server in porties werkt. Security invoker: alleen de server
-- (service_role) mag hem aanroepen en leest storage.objects zelf.
create function public.op_te_ruimen_bestanden(maximaal integer)
returns setof text
language sql
stable
set search_path = ''
as $$
  with mappen as (
    select
      split_part(o.name, '/', 1) as map,
      max(greatest(o.created_at, o.updated_at)) as laatst
    from storage.objects as o
    where o.bucket_id = 'bijlagen'
    group by 1
  ),
  weg as (
    select m.map
    from mappen as m
    where not exists (select 1 from public.aanvragen as a where a.id = m.map)
      and (
        exists (
          select 1 from public.verwijderde_aanvragen as v where v.id = m.map
        )
        or m.laatst < now() - public.bijlagen_marge()
      )
  )
  select o.name
  from storage.objects as o
  join weg on weg.map = split_part(o.name, '/', 1)
  where o.bucket_id = 'bijlagen'
  order by o.name
  limit greatest(least(maximaal, 1000), 0);
$$;

-- Hulptabellen ----------------------------------------------------------------

-- Zo lang blijft een tombstone staan. Hij is nodig zolang de aanvraag nog
-- op schijf (DATA_DIR) kan staan en de synchronisatie hem zou terugzetten:
-- tot de bewaartermijn van de aanvraag voorbij is (daarna weigert
-- importeer_aanvraag hem als verlopen, en ruimt de schijf hem op). Een
-- aanvraag is ontvangen vóór hij werd verwijderd, dus is die termijn
-- uiterlijk 12 maanden na het verwijderen voorbij. Plus een maand marge
-- (het opruimen op schijf gebeurt dagelijks, en klokken kunnen verschillen).
-- Een tombstone bevat geen persoonsgegevens, dus de marge kost niets.
create function public.tombstone_bewaartermijn()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '13 months';
$$;

-- Ruimt tombstones na hun termijn op, en mislukte codes ouder dan een dag
-- (ze tellen maar een uur mee; registreer_mislukte_code ruimt alleen die
-- van de ingelogde gebruiker zelf op). Geeft de aantallen. Alleen voor de
-- server. Security definer: niemand heeft rechten op mislukte_codes.
create function public.ruim_hulptabellen_op()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  tombstones integer;
  codes integer;
begin
  delete from public.verwijderde_aanvragen as v
  where v.verwijderd < now() - public.tombstone_bewaartermijn();
  get diagnostics tombstones = row_count;
  delete from public.mislukte_codes as c
  where c.tijd < now() - interval '24 hours';
  get diagnostics codes = row_count;
  return jsonb_build_object(
    'verwijderde_aanvragen', tombstones,
    'mislukte_codes', codes
  );
end;
$$;

-- Rechten ---------------------------------------------------------------------

revoke all on function
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date, timestamptz),
  public.maand_definitief(date),
  public.werktijd(timestamptz, timestamptz),
  public.termijn_einde(timestamptz),
  public.verwijder_aanvraag_via(text, text),
  public.op_te_ruimen_maanden(),
  public.ruim_maand_op(date),
  public.verwijder_aanvraag_avg(text),
  public.mag_bijlagen_wissen(text),
  public.bijlagen_marge(),
  public.op_te_ruimen_bestanden(integer),
  public.tombstone_bewaartermijn(),
  public.ruim_hulptabellen_op()
from public, anon, authenticated, service_role;

-- verwijder_aanvraag is vervangen (nu security definer): alleen de server.
revoke all on function public.verwijder_aanvraag(text)
from public, anon, authenticated, service_role;
grant execute on function public.verwijder_aanvraag(text) to service_role;

grant execute on function
  public.op_te_ruimen_maanden(),
  public.ruim_maand_op(date),
  public.op_te_ruimen_bestanden(integer),
  public.ruim_hulptabellen_op()
to service_role;

-- Security invoker: wat de server aanroept, moet de server zelf mogen.
-- verwijder_aanvraag_via staat hier bewust niet bij.
grant execute on function
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date, timestamptz),
  public.maand_definitief(date),
  public.werktijd(timestamptz, timestamptz),
  public.termijn_einde(timestamptz),
  public.bijlagen_marge(),
  public.tombstone_bewaartermijn()
to service_role;

grant execute on function
  public.verwijder_aanvraag_avg(text),
  public.mag_bijlagen_wissen(text)
to authenticated;

-- Schemaversie -----------------------------------------------------------------

create or replace function public.schema_versie()
returns bigint
language sql
stable
set search_path = ''
as $$
  select 20261214090000::bigint;
$$;
