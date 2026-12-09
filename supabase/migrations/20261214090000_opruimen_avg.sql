-- Beheeromgeving, fase 6: opruimen na de bewaartermijn en verwijderen op
-- verzoek van de klant (AVG).
--
-- 1. Eén route om te verwijderen: verwijder_aanvraag_via(aanvraag, actie,
--    bijdrage) (security definer, voor niemand rechtstreeks aan te roepen).
--    Hij neemt het slot per nummer, vergrendelt de rij (select … for
--    update), bewaart de anonieme bijdrage van de aanvraag aan de
--    maandcijfers (verwijderde_bijdragen), markeert de maand als bevroren,
--    schrijft de tombstone, verwijdert de aanvraag en logt, alles in één
--    transactie. verwijder_aanvraag (de server, voor scripts en tests),
--    ruim_maand_op (opruimen) en verwijder_aanvraag_avg (de eigenaar) lopen
--    er allemaal doorheen.
-- 2. Maandcijfers blijven exact. De bijdrage (maand, categorie, dienst,
--    status, spam, grote klus, de uitkomst van de reactietermijn en de
--    reactietijd in hele minuten werktijd; geen nummer, geen tijdstip, geen
--    persoonsgegevens) berekent de site in TypeScript met dezelfde
--    rekenregels als de pagina (berekenBijdrage in src/lib/beheer/
--    cijfers.ts) en geeft hem mee. De database controleert alleen de vorm
--    en dat hij past bij de vergrendelde rij (maand, categorie, dienst,
--    status, spam, grote klus); zo is er één bron voor de rekenregels.
--    De vastlegging (src/lib/beheer/maandcijfers.ts) leest aanvragen,
--    reacties en bijdragen in één statement (cijfer_gegevens(), één
--    momentopname) en telt ze op. bevroren is alleen een vlag (er is in
--    deze maand verwijderd); hij blokkeert niets. Een bijdrage gaat weg
--    zodra zijn maand verlopen en definitief vastgelegd is (daarna rekent
--    niemand die maand opnieuw uit).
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

-- Een opgeruimde maand (verlopen, definitief en bevroren) ligt vast: zijn aanvragen
-- zijn weg en ruim_maand_op bewaart geen bijdragen (de maand was al
-- definitief), dus opnieuw uitrekenen zou hem verlagen. De dagelijkse
-- vastlegging raakt zulke maanden nooit; deze trigger dwingt dat af.
create function public.bewaak_opgeruimde_maand()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.bevroren is not null
    and public.maand_verlopen(old.maand)
    and public.maand_definitief(old.maand)
    and (
      old.aanvragen, old.grote_klussen, old.spam, old.gewonnen, old.verloren,
      old.open, old.reactie_op_tijd, old.reactie_beoordeeld,
      old.per_categorie, old.klikken
    ) is distinct from (
      new.aanvragen, new.grote_klussen, new.spam, new.gewonnen, new.verloren,
      new.open, new.reactie_op_tijd, new.reactie_beoordeeld,
      new.per_categorie, new.klikken
    )
  then
    raise exception 'maandcijfers: % is opgeruimd en ligt vast.', old.maand
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- De anonieme bijdrage van elke verwijderde aanvraag aan de maandcijfers.
-- Alleen de server leest (de vastlegging, via cijfer_gegevens); niemand
-- schrijft rechtstreeks: alleen verwijder_aanvraag_via. Geen nummer en geen
-- tijdstip van de aanvraag. Opgeruimd door ruim_hulptabellen_op zodra de
-- maand verlopen en definitief vastgelegd is.
create table public.verwijderde_bijdragen (
  -- Willekeurig, zonder volgorde: niets af te leiden over wanneer.
  id uuid primary key default gen_random_uuid(),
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
  -- De reactietijd in werktijd, afgerond op hele minuten; alleen met een
  -- reactie.
  reactie_werktijd_minuten integer check (
    (reactie_werktijd_minuten is null)
      = (reactie in ('te-laat-zonder', 'binnen-termijn'))
    and (reactie_werktijd_minuten is null or reactie_werktijd_minuten >= 0)
  )
);

create index verwijderde_bijdragen_maand_idx
  on public.verwijderde_bijdragen (maand);

alter table public.verwijderde_bijdragen enable row level security;

revoke all on table public.verwijderde_bijdragen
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

-- Verwijderen ------------------------------------------------------------------

-- De ene route om een aanvraag te verwijderen. Onder het slot per nummer en
-- met de rij vergrendeld: de bijdrage aan de maandcijfers bewaren, de maand
-- als bevroren markeren, de tombstone, het verwijderen (met bijlage-rijen
-- en notities, via cascade) en een logregel (actie) zonder
-- persoonsgegevens, in één transactie. De tombstone komt er ook als de
-- aanvraag er niet (meer) is.
--
-- bijdrage: zoals bijdrageVoorVerwijderen() in src/lib/beheer/cijfers.ts,
-- met eerste_reactie (het eerste vastgelegde contact dat de site zag, of
-- null; alleen ter controle, niet bewaard). Verplicht bij
-- aanvraag_verwijderd_avg. Bij aanvraag_verwijderd (de server) mag hij
-- alleen ontbreken in de lopende maand (die is nog niet vastgelegd). Bij aanvraag_opgeruimd is hij
-- niet nodig: die maand is definitief vastgelegd en wordt niet meer
-- opnieuw berekend. Past hij niet bij de rij (bijv. de status is net
-- gewijzigd), dan weigert de functie (check_violation).
--
-- Security definer zonder rechten voor wie dan ook: alleen de functies
-- hieronder roepen hem aan.
create function public.verwijder_aanvraag_via(
  aanvraag text,
  actie text,
  bijdrage jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  rij record;
  de_maand date;
  eerste timestamptz;
  gezien timestamptz;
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
  de_maand := public.maand_van(rij.ontvangen);

  if bijdrage is null then
    if actie = 'aanvraag_verwijderd_avg' then
      raise exception 'verwijder_aanvraag_via: de bijdrage ontbreekt.'
        using errcode = 'invalid_parameter_value';
    end if;
    -- Zonder bijdrage alleen in de lopende maand: die is nog nooit
    -- vastgelegd (dat gebeurt pas na het einde van de maand).
    if actie = 'aanvraag_verwijderd'
      and public.maand_einde(de_maand) <= now() then
      raise exception 'verwijder_aanvraag: de maand % is voorbij; geef de bijdrage mee.', de_maand
        using errcode = 'check_violation';
    end if;
  else
    if jsonb_typeof(bijdrage) is distinct from 'object'
      or bijdrage ->> 'maand' is distinct from to_char(de_maand, 'YYYY-MM-DD')
      or bijdrage ->> 'categorie' is distinct from rij.categorie
      or bijdrage ->> 'dienst' is distinct from rij.dienst
      or bijdrage ->> 'status' is distinct from rij.status::text
      or bijdrage -> 'verdacht' is distinct from to_jsonb(rij.verdacht)
      or bijdrage -> 'grote_klus' is distinct from to_jsonb(rij.grote_klus)
      or coalesce(bijdrage ->> 'reactie', '') not in (
        'op-tijd', 'te-laat', 'te-laat-zonder', 'binnen-termijn'
      )
      or (
        jsonb_typeof(bijdrage -> 'reactie_werktijd_minuten') = 'number'
      ) is distinct from (bijdrage ->> 'reactie' in ('op-tijd', 'te-laat'))
      or coalesce(bijdrage ->> 'reactie_werktijd_minuten', '0') !~ '^[0-9]{1,9}$'
      or not (bijdrage ? 'eerste_reactie')
      or jsonb_typeof(bijdrage -> 'eerste_reactie') not in ('null', 'string')
    then
      raise exception 'De bijdrage past niet bij de aanvraag; is hij net gewijzigd?'
        using errcode = 'check_violation';
    end if;
    -- Het eerste contact zoals de site het zag (alleen ter controle, niet
    -- bewaard). markeer_klant_gecontacteerd neemt hetzelfde slot, dus onder
    -- dit slot kan er geen contact meer bij komen: een verschil betekent dat
    -- er tussen lezen en verwijderen contact is vastgelegd.
    select date_trunc('milliseconds', min(l.tijd)) into eerste
    from public.logboek as l
    where l.aanvraag_id = aanvraag
      and l.actie = 'klant_gecontacteerd'
      and l.wie is not null
      and l.tijd >= rij.ontvangen;
    begin
      gezien := (bijdrage ->> 'eerste_reactie')::timestamptz;
    exception when others then
      raise exception 'De bijdrage past niet bij de aanvraag; is hij net gewijzigd?'
        using errcode = 'check_violation';
    end;
    if gezien is distinct from eerste then
      raise exception 'De bijdrage past niet bij de aanvraag; is hij net gewijzigd?'
        using errcode = 'check_violation';
    end if;
    insert into public.verwijderde_bijdragen (
      maand, categorie, dienst, status, verdacht, grote_klus, reactie,
      reactie_werktijd_minuten
    ) values (
      de_maand,
      rij.categorie,
      rij.dienst,
      rij.status,
      rij.verdacht,
      rij.grote_klus,
      bijdrage ->> 'reactie',
      (bijdrage ->> 'reactie_werktijd_minuten')::integer
    );
  end if;

  update public.maandcijfers as m
  set bevroren = coalesce(m.bevroren, now())
  where m.maand = de_maand;

  delete from public.aanvragen as a where a.id = aanvraag;
  insert into public.logboek (actie, aanvraag_id) values (actie, aanvraag);
  return true;
end;
$$;

-- Zoals in fase 2, nu via dezelfde route en met een bijdrage (zie
-- hierboven). Voor scripts en tests; de site zelf verwijdert alleen via
-- ruim_maand_op en verwijder_aanvraag_avg. Security definer, omdat
-- verwijder_aanvraag_via voor niemand rechtstreeks aan te roepen is.
drop function public.verwijder_aanvraag(text);
create function public.verwijder_aanvraag(
  aanvraag text,
  bijdrage jsonb default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.verwijder_aanvraag_via(
    aanvraag, 'aanvraag_verwijderd', bijdrage
  );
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
    if public.verwijder_aanvraag_via(nummer, 'aanvraag_opgeruimd', null) then
      aantal := aantal + 1;
    end if;
  end loop;
  return aantal;
end;
$$;

-- Verwijderen op verzoek van de klant (AVG). Alleen een actieve eigenaar met
-- MFA en een sessie van hooguit 12 uur; altijd met de JWT van de eigenaar
-- aanroepen (wie in het logboek). bijdrage: zie verwijder_aanvraag_via
-- (verplicht als de aanvraag bestaat). Geeft true als er een aanvraag was;
-- de tombstone komt er ook als hij er niet (meer) was, zodat een kopie die
-- alleen op schijf staat niet alsnog binnenkomt.
create function public.verwijder_aanvraag_avg(aanvraag text, bijdrage jsonb)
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
  return public.verwijder_aanvraag_via(
    aanvraag, 'aanvraag_verwijderd_avg', bijdrage
  );
end;
$$;

-- Wat de vastlegging van de maandcijfers nodig heeft, in één statement (één
-- momentopname): de aanvragen die in de maanden van `van` tot en met `tot`
-- (Nederlandse kalender) zijn ontvangen, de reacties (logregels met een
-- actie uit `acties` en een wie) vanaf het begin, de bijdragen van
-- verwijderde aanvragen en de klikken. Zo kan een gelijktijdige
-- verwijdering een aanvraag niet in beide (of in geen van beide) laten
-- meetellen. Alleen kolommen zonder persoonsgegevens. Alleen voor de
-- server.
create function public.cijfer_gegevens(van date, tot date, acties text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'aanvragen', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'ontvangen', a.ontvangen, 'status', a.status,
        'verdacht', a.verdacht, 'grote_klus', a.grote_klus,
        'categorie', a.categorie, 'dienst', a.dienst
      ) order by a.ontvangen, a.id)
      from public.aanvragen as a
      where a.ontvangen >= public.maand_begin(van)
        and a.ontvangen < public.maand_einde(tot)
    ), '[]'::jsonb),
    'reacties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'aanvraag_id', l.aanvraag_id, 'tijd', l.tijd, 'actie', l.actie
      ) order by l.id)
      from public.logboek as l
      where l.actie = any (acties)
        and l.wie is not null
        and l.aanvraag_id is not null
        and l.tijd >= public.maand_begin(van)
    ), '[]'::jsonb),
    'bijdragen', coalesce((
      select jsonb_agg(jsonb_build_object(
        'maand', to_char(b.maand, 'YYYY-MM-DD'), 'categorie', b.categorie,
        'dienst', b.dienst, 'status', b.status, 'verdacht', b.verdacht,
        'grote_klus', b.grote_klus, 'reactie', b.reactie,
        'reactie_werktijd_minuten', b.reactie_werktijd_minuten
      ) order by b.maand, b.categorie, b.status)
      from public.verwijderde_bijdragen as b
      where b.maand >= date_trunc('month', van::timestamp)::date
        and b.maand <= date_trunc('month', tot::timestamp)::date
    ), '[]'::jsonb),
    'klikken', coalesce((
      select jsonb_agg(jsonb_build_object(
        'dag', to_char(k.dag, 'YYYY-MM-DD'), 'soort', k.soort,
        'plek', k.plek, 'aantal', k.aantal
      ) order by k.dag, k.soort, k.plek)
      from public.klik_tellingen as k
      where k.dag >= date_trunc('month', van::timestamp)::date
        and k.dag < (date_trunc('month', tot::timestamp) + interval '1 month')::date
    ), '[]'::jsonb)
  );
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

-- Ruimt tombstones na hun termijn op, bijdragen van verwijderde aanvragen
-- die niet meer nodig zijn, en mislukte codes ouder dan een dag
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
  bijdragen integer;
begin
  delete from public.verwijderde_aanvragen as v
  where v.verwijderd < now() - public.tombstone_bewaartermijn();
  get diagnostics tombstones = row_count;
  delete from public.mislukte_codes as c
  where c.tijd < now() - interval '24 hours';
  get diagnostics codes = row_count;
  -- Bijdragen zijn alleen nodig zolang hun maand nog opnieuw kan worden
  -- vastgelegd: weg zodra de maand verlopen en definitief is.
  delete from public.verwijderde_bijdragen as b
  where public.maand_verlopen(b.maand)
    and public.maand_definitief(b.maand);
  get diagnostics bijdragen = row_count;
  return jsonb_build_object(
    'verwijderde_aanvragen', tombstones,
    'mislukte_codes', codes,
    'verwijderde_bijdragen', bijdragen
  );
end;
$$;

create trigger maandcijfers_opgeruimd
  before update on public.maandcijfers
  for each row execute function public.bewaak_opgeruimde_maand();

-- Wordt een maand voor het eerst vastgelegd terwijl er al bijdragen van
-- verwijderde aanvragen voor zijn (bijv. een verwijdering op verzoek in de
-- lopende maand), dan is hij meteen bevroren. De server heeft geen
-- kolomrecht op bevroren; deze trigger zet hem.
create function public.markeer_maand_met_bijdragen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.verwijderde_bijdragen as b where b.maand = new.maand
  ) then
    new.bevroren := coalesce(new.bevroren, now());
  end if;
  return new;
end;
$$;

create trigger maandcijfers_met_bijdragen
  before insert on public.maandcijfers
  for each row execute function public.markeer_maand_met_bijdragen();

-- Contact vastleggen neemt nu hetzelfde slot als verwijderen, zodat het
-- eerste contact niet kan veranderen terwijl een aanvraag wordt verwijderd
-- (verwijder_aanvraag_via controleert het onder dat slot).
create or replace function public.markeer_klant_gecontacteerd(
  aanvraag_id text,
  kanaal text
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  moment timestamptz;
begin
  if not public.is_beheerder() then
    raise exception 'Alleen voor beheerders.'
      using errcode = 'insufficient_privilege';
  end if;
  if markeer_klant_gecontacteerd.kanaal is null
    or markeer_klant_gecontacteerd.kanaal not in (
      'telefoon',
      'e-mail',
      'whatsapp',
      'op-locatie'
    ) then
    raise exception 'Onbekend kanaal.'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.aanvraag_slot(markeer_klant_gecontacteerd.aanvraag_id);
  if not exists (
    select 1
    from public.aanvragen as a
    where a.id = markeer_klant_gecontacteerd.aanvraag_id
  ) then
    raise exception 'Aanvraag bestaat niet.'
      using errcode = 'no_data_found';
  end if;

  insert into public.logboek (actie, aanvraag_id, details)
  values (
    'klant_gecontacteerd',
    markeer_klant_gecontacteerd.aanvraag_id,
    jsonb_build_object('kanaal', markeer_klant_gecontacteerd.kanaal)
  )
  returning tijd into moment;
  return moment;
end;
$$;

-- Rechten ---------------------------------------------------------------------

revoke all on function
  public.markeer_maand_met_bijdragen(),
  public.bewaak_opgeruimde_maand(),
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date, timestamptz),
  public.maand_definitief(date),
  public.verwijder_aanvraag_via(text, text, jsonb),
  public.cijfer_gegevens(date, date, text[]),
  public.op_te_ruimen_maanden(),
  public.ruim_maand_op(date),
  public.verwijder_aanvraag_avg(text, jsonb),
  public.mag_bijlagen_wissen(text),
  public.bijlagen_marge(),
  public.op_te_ruimen_bestanden(integer),
  public.tombstone_bewaartermijn(),
  public.ruim_hulptabellen_op()
from public, anon, authenticated, service_role;

-- verwijder_aanvraag is vervangen (nu security definer): alleen de server.
revoke all on function public.verwijder_aanvraag(text, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.verwijder_aanvraag(text, jsonb) to service_role;

grant execute on function
  public.op_te_ruimen_maanden(),
  public.ruim_maand_op(date),
  public.op_te_ruimen_bestanden(integer),
  public.ruim_hulptabellen_op(),
  public.cijfer_gegevens(date, date, text[])
to service_role;

-- Security invoker: wat de server aanroept, moet de server zelf mogen.
-- verwijder_aanvraag_via staat hier bewust niet bij.
grant execute on function
  public.bewaak_opgeruimde_maand(),
  public.maand_begin(date),
  public.maand_einde(date),
  public.maand_van(timestamptz),
  public.maand_verlopen(date, timestamptz),
  public.maand_definitief(date),
  public.bijlagen_marge(),
  public.tombstone_bewaartermijn()
to service_role;

grant execute on function
  public.verwijder_aanvraag_avg(text, jsonb),
  public.mag_bijlagen_wissen(text)
to authenticated;

-- markeer_klant_gecontacteerd is vervangen; de rechten blijven zoals ze waren.
revoke all on function public.markeer_klant_gecontacteerd(text, text)
from public, anon, authenticated, service_role;
grant execute on function public.markeer_klant_gecontacteerd(text, text)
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
