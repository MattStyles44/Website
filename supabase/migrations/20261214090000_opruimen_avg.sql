-- Beheeromgeving, fase 6: opruimen na de bewaartermijn en verwijderen op
-- verzoek van de klant (AVG).
--
-- 1. Maandcijfers bevriezen. Een vastgelegde maand waarin aanvragen zijn
--    verwijderd (opgeruimd, of eerder op verzoek), krijgt bevroren gezet.
--    Daarna kan geen enkel getal van die maand nog omlaag: een trigger
--    neemt bij elke wijziging per kolom (en per sleutel in de jsonb-kolommen)
--    het maximum van oud en nieuw. Gekozen boven weigeren, omdat de server
--    elke dag de laatste 11 maanden in één upsert vastlegt: een geweigerde
--    rij zou die hele upsert laten mislukken. Gekozen boven herberekenen met
--    een correctie, omdat de rekenregels (werkdagen, eerste reactie) in
--    TypeScript staan (src/lib/beheer/cijfers.ts) en niet in SQL horen te
--    worden nagebouwd. Gevolg: in een bevroren maand gaan getallen nog wel
--    omhoog (bijv. gewonnen als een overgebleven aanvraag wordt gewonnen),
--    maar nooit omlaag; open kan daardoor iets te hoog blijven.
--    bevroren is niet terug te zetten en niet rechtstreeks te schrijven (geen
--    kolomrecht); alleen de functies hieronder zetten hem.
-- 2. ruim_maand_op(maand): ruimt één hele maand op (Nederlandse kalender),
--    alleen als de bewaartermijn van de laatst mogelijke aanvraag van die
--    maand voorbij is (dezelfde rekenregel als bewaren_tot) EN de maand
--    definitief is vastgelegd (maandcijfers.vastgelegd na het einde van de
--    maand). Anders weigert hij. Bewust weigeren en niet zelf vastleggen: de
--    berekening staat in TypeScript; de server legt een ontbrekende maand
--    eerst vast (src/lib/beheer/opruimen.ts) en roept dan deze functie aan.
--    De garantie zit zo in de database: zonder definitieve cijfers geen
--    opruiming. Elke aanvraag gaat via dezelfde route als
--    verwijder_aanvraag (slot per nummer, tombstone en verwijderen in één
--    transactie).
-- 3. verwijder_aanvraag_avg(aanvraag): verwijderen op verzoek van de klant,
--    alleen door een actieve eigenaar met MFA (is_eigenaar(), met de JWT van
--    de eigenaar). Zelfde route, logregel aanvraag_verwijderd_avg (zonder
--    persoonsgegevens; wie = de eigenaar), en bevriest de maand als die al
--    is vastgelegd.
-- 4. Bestanden: een policy laat een eigenaar de bestanden van een
--    verwijderde aanvraag uit de bucket halen (met zijn eigen JWT, na
--    verwijder_aanvraag_avg). op_te_ruimen_bestanden() geeft de server de
--    bestanden in de bucket zonder aanvraag: van verwijderde aanvragen
--    meteen, van halve uploads na een veilige marge. De server verwijdert
--    ze daarna via de Storage API (rijen verwijderen haalt geen bestanden
--    weg).
-- 5. ruim_hulptabellen_op(): tombstones die niet meer nodig zijn, en oude
--    mislukte codes.

-- 1. Maandcijfers bevriezen ----------------------------------------------------

alter table public.maandcijfers add column bevroren timestamptz;

-- Per sleutel het maximum van twee jsonb-objecten met getallen; een object
-- als waarde (klikken: soort -> plek -> aantal) gaat een niveau dieper.
create function public.jsonb_maximum(oud jsonb, nieuw jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(
    sleutel,
    case
      when jsonb_typeof(o.waarde) = 'object' or jsonb_typeof(n.waarde) = 'object'
        then public.jsonb_maximum(
          case when jsonb_typeof(o.waarde) = 'object' then o.waarde else '{}'::jsonb end,
          case when jsonb_typeof(n.waarde) = 'object' then n.waarde else '{}'::jsonb end
        )
      when jsonb_typeof(o.waarde) = 'number' and jsonb_typeof(n.waarde) = 'number'
        then to_jsonb(greatest((o.waarde)::numeric, (n.waarde)::numeric))
      else coalesce(n.waarde, o.waarde)
    end
  ), '{}'::jsonb)
  from jsonb_each(coalesce(oud, '{}'::jsonb)) as o (sleutel, waarde)
  full join jsonb_each(coalesce(nieuw, '{}'::jsonb)) as n (sleutel, waarde)
    using (sleutel);
$$;

create function public.bewaak_bevroren_maand()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.bevroren is null then
    return new;
  end if;
  new.bevroren := old.bevroren;
  new.aanvragen := greatest(old.aanvragen, new.aanvragen);
  new.grote_klussen := greatest(old.grote_klussen, new.grote_klussen);
  new.spam := greatest(old.spam, new.spam);
  new.gewonnen := greatest(old.gewonnen, new.gewonnen);
  new.verloren := greatest(old.verloren, new.verloren);
  new.open := greatest(old.open, new.open);
  new.reactie_op_tijd := greatest(old.reactie_op_tijd, new.reactie_op_tijd);
  new.reactie_beoordeeld :=
    greatest(old.reactie_beoordeeld, new.reactie_beoordeeld);
  new.per_categorie := public.jsonb_maximum(old.per_categorie, new.per_categorie);
  new.klikken := public.jsonb_maximum(old.klikken, new.klikken);
  return new;
end;
$$;

create trigger maandcijfers_bevroren
  before update on public.maandcijfers
  for each row execute function public.bewaak_bevroren_maand();

-- De server schrijft alle kolommen behalve bevroren (zie hierboven).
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

-- Of de bewaartermijn van elke aanvraag uit deze maand voorbij is: die van
-- een aanvraag op het laatste moment van de maand, met de rekenregel van
-- bewaren_tot (ontvangen plus 12 maanden in UTC). Die regel stijgt mee met
-- ontvangen, dus dan is hij voor de hele maand voorbij.
create function public.maand_verlopen(maand date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select ((public.maand_einde(maand) at time zone 'UTC') + interval '12 months')
    at time zone 'UTC' <= now();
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

-- Verwijderen ------------------------------------------------------------------

-- De ene route om een aanvraag te verwijderen: slot per nummer, tombstone en
-- verwijderen (met bijlage-rijen en notities, via cascade) in één
-- transactie, met een logregel (actie) zonder persoonsgegevens als er een
-- aanvraag was. Alleen voor de functies hieronder (geen rechten).
create function public.verwijder_aanvraag_via(aanvraag text, actie text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  was_er boolean;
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
  delete from public.aanvragen as a where a.id = aanvraag;
  was_er := found;
  if was_er then
    insert into public.logboek (actie, aanvraag_id) values (actie, aanvraag);
  end if;
  return was_er;
end;
$$;

-- Zoals in fase 2, nu via dezelfde route.
create or replace function public.verwijder_aanvraag(aanvraag text)
returns boolean
language plpgsql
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
-- vastgelegd. Bevriest de maandcijfers vóór de eerste aanvraag weggaat.
-- Geeft het aantal verwijderde aanvragen. Alleen voor de server. Security
-- definer: bevroren heeft geen kolomrecht, ook niet voor de server.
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
  -- Het slot op de rij houdt een gelijktijdige upsert tegen tot het einde
  -- van de transactie; daarna bewaakt de trigger de bevroren maand.
  perform 1 from public.maandcijfers as m
  where m.maand = eerste
  for update;
  if not public.maand_definitief(eerste) then
    raise exception 'ruim_maand_op: de maandcijfers van % zijn niet definitief vastgelegd.', eerste
      using errcode = 'check_violation';
  end if;
  update public.maandcijfers as m
  set bevroren = coalesce(m.bevroren, now())
  where m.maand = eerste;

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
-- aanroepen (wie in het logboek). Bevriest de maand als die al is
-- vastgelegd, zodat de totalen niet omlaag gaan. Geeft true als er een
-- aanvraag was; de tombstone komt er ook als hij er niet (meer) was, zodat
-- een kopie die alleen op schijf staat niet alsnog binnenkomt.
create function public.verwijder_aanvraag_avg(aanvraag text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ontvangen timestamptz;
begin
  if not public.is_eigenaar() then
    raise exception 'Alleen voor een eigenaar.'
      using errcode = 'insufficient_privilege';
  end if;
  if aanvraag is null or aanvraag !~ '^[A-Za-z0-9-]{8,64}$' then
    raise exception 'Ongeldig aanvraagnummer.'
      using errcode = 'invalid_parameter_value';
  end if;
  select a.ontvangen into ontvangen
  from public.aanvragen as a
  where a.id = aanvraag;
  if ontvangen is not null then
    update public.maandcijfers as m
    set bevroren = coalesce(m.bevroren, now())
    where m.maand = public.maand_van(ontvangen);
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
  public.jsonb_maximum(jsonb, jsonb),
  public.bewaak_bevroren_maand(),
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date),
  public.maand_definitief(date),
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

-- verwijder_aanvraag is vervangen; de rechten blijven, maar zeker is zeker.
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
grant execute on function
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date),
  public.maand_definitief(date),
  public.verwijder_aanvraag_via(text, text),
  public.bijlagen_marge(),
  public.tombstone_bewaartermijn(),
  public.jsonb_maximum(jsonb, jsonb),
  public.bewaak_bevroren_maand()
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
