-- Beheeromgeving, fase 2: het formulier zet elke aanvraag ook in Supabase.
--
-- De server (service_role) schrijft een aanvraag niet met losse inserts, maar
-- met importeer_aanvraag(): de aanvraag en al zijn bijlage-rijen in één
-- transactie. Zo staat er nooit een aanvraag zonder bijlage-rijen, ook niet
-- als het halverwege misgaat. De bestanden zelf zet de server vóór deze
-- aanroep in de bucket bijlagen (src/lib/offerte/supabase-opslag.ts): een
-- aanvraag in de tabel heeft dus altijd zijn bestanden. Misgaat het daarna,
-- dan blijven er hooguit bestanden zonder aanvraag over in <aanvraag_id>/;
-- de volgende poging overschrijft ze.
--
-- De functies zijn idempotent: dezelfde aanvraag opnieuw importeren geeft
-- geen dubbele rijen en geen fout, en verandert niets aan wat een beheerder
-- intussen heeft gewijzigd (status, verdacht, een afgehandelde mail).
--
-- Een aanvraag die is verwijderd (na de bewaartermijn, of eerder op verzoek)
-- komt nooit terug: verwijderen gaat alleen via verwijder_aanvraag(), die
-- het nummer in verwijderde_aanvragen schrijft, en importeer_aanvraag weigert
-- die nummers. Beide nemen per nummer hetzelfde slot (aanvraag_slot), zodat
-- een gelijktijdige import en verwijdering na elkaar gebeuren: een import
-- kan een verwijdering die nog niet is vastgelegd niet inhalen. Ook een
-- aanvraag na de bewaartermijn (bewaren_tot) zet importeer_aanvraag niet neer.
--
-- Security invoker: de functies draaien met de rechten van de aanroeper.
-- Alleen service_role mag ze aanroepen; die heeft de nodige tabelrechten al.

-- Tabellen --------------------------------------------------------------------

-- Nummers van verwijderde aanvragen, zodat de synchronisatie vanaf schijf ze
-- niet terugzet. Bewust zonder persoonsgegevens: alleen het nummer en
-- wanneer. Een rij is nodig zolang de aanvraag nog op schijf kan staan; na
-- de bewaartermijn plus een marge mag hij weg (fase 6).
create table public.verwijderde_aanvragen (
  id text primary key check (id ~ '^[A-Za-z0-9-]{8,64}$'),
  verwijderd timestamptz not null default now()
);

alter table public.verwijderde_aanvragen enable row level security;

-- Alleen de server: geen policies, en geen rechten voor anon of authenticated.
revoke all on table public.verwijderde_aanvragen
from public, anon, authenticated;

-- Functies --------------------------------------------------------------------

-- Neemt het slot op één aanvraagnummer tot het eind van de transactie.
create function public.aanvraag_slot(aanvraag text)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext('signup.aanvraag'), hashtext(aanvraag));
$$;

-- Zet mail_mislukt van een aanvraag aan (de trigger schrijft de logregel
-- mail_mislukt). Niet als een beheerder de mislukte mail van deze aanvraag
-- al eens heeft afgehandeld: een aanvraag heeft maar één interne mail. Geeft
-- true als er iets wijzigde; false ook als de aanvraag (nog) niet bestaat.
create function public.markeer_mail_mislukt(aanvraag text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.aanvragen as a
  set mail_mislukt = true
  where a.id = aanvraag
    and not a.mail_mislukt
    and not exists (
      select 1
      from public.logboek as l
      where l.aanvraag_id = aanvraag
        and l.actie = 'mail_afgehandeld'
    );
  return found;
end;
$$;

-- Zet een aanvraag met zijn bijlage-rijen in de database, in één transactie.
--   rij       de kolommen van public.aanvragen (zonder status, bewaren_tot en
--             bijgewerkt), plus mail_mislukt;
--   bijlagen  een array van {naam, type, bytes, opslagpad}.
-- Geeft terug:
--   'bestond'    hij stond er al: die blijft zoals hij is; ontbrekende
--                bijlage-rijen komen erbij en mail_mislukt gaat zo nodig aan
--                (zie markeer_mail_mislukt). Dit gaat vóór de controles
--                hieronder: een bestaande aanvraag is nooit "verwijderd" of
--                "verlopen" (zijn bestanden blijven dus staan);
--   'verwijderd' het nummer staat in verwijderde_aanvragen: niets gedaan;
--   'verlopen'   de bewaartermijn is voorbij: niets gedaan;
--   'nieuw'      de aanvraag is toegevoegd.
create function public.importeer_aanvraag(rij jsonb, bijlagen jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  nummer text := rij ->> 'id';
  nieuw boolean;
begin
  if jsonb_typeof(rij) is distinct from 'object'
    or jsonb_typeof(bijlagen) is distinct from 'array' then
    raise exception 'importeer_aanvraag: rij moet een object zijn en bijlagen een array.'
      using errcode = 'invalid_parameter_value';
  end if;

  perform public.aanvraag_slot(nummer);

  if exists (select 1 from public.aanvragen as a where a.id = nummer) then
    nieuw := false;
  else
    if exists (
      select 1 from public.verwijderde_aanvragen as v where v.id = nummer
    ) then
      return 'verwijderd';
    end if;
    -- Dezelfde rekenregel als de kolom bewaren_tot.
    if (((rij ->> 'ontvangen')::timestamptz at time zone 'UTC') + interval '12 months')
        at time zone 'UTC' <= now() then
      return 'verlopen';
    end if;

    -- Altijd zonder mislukte mail invoegen: aanzetten gaat hieronder via een
    -- update, zodat de trigger de logregel schrijft.
    insert into public.aanvragen (
      id, ontvangen, verdacht, grote_klus, categorie, dienst, naam, bedrijf,
      email, telefoon, plaats, toelichting, details, record
    )
    select
      r.id, r.ontvangen, r.verdacht, r.grote_klus, r.categorie, r.dienst,
      r.naam, r.bedrijf, r.email, r.telefoon, r.plaats, r.toelichting,
      r.details, r.record
    from jsonb_populate_record(null::public.aanvragen, rij) as r
    on conflict (id) do nothing;
    nieuw := found;
  end if;

  insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
  select nummer, b.naam, b.type, b.bytes, b.opslagpad
  from jsonb_to_recordset(bijlagen)
    as b (naam text, type text, bytes bigint, opslagpad text)
  on conflict (opslagpad) do nothing;

  if coalesce((rij ->> 'mail_mislukt')::boolean, false) then
    perform public.markeer_mail_mislukt(nummer);
  end if;

  return case when nieuw then 'nieuw' else 'bestond' end;
end;
$$;

-- Verwijdert een aanvraag (met bijlage-rijen en notities, via cascade) en
-- schrijft het nummer in verwijderde_aanvragen, in één transactie en onder
-- het slot van het nummer. De enige manier om een aanvraag te verwijderen
-- (fase 6: na de bewaartermijn, of eerder op verzoek). De bestanden in de
-- bucket haalt de server daarna weg via de Storage API; een latere upload
-- van hetzelfde nummer ruimt importeer_aanvraag ('verwijderd') op. Logt
-- aanvraag_verwijderd (zonder persoonsgegevens). Geeft true als er een
-- aanvraag was.
create function public.verwijder_aanvraag(aanvraag text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  was_er boolean;
begin
  perform public.aanvraag_slot(aanvraag);
  insert into public.verwijderde_aanvragen (id) values (aanvraag)
  on conflict (id) do nothing;
  delete from public.aanvragen as a where a.id = aanvraag;
  was_er := found;
  if was_er then
    insert into public.logboek (actie, aanvraag_id)
    values ('aanvraag_verwijderd', aanvraag);
  end if;
  return was_er;
end;
$$;

-- Het aantal aanvragen met een mislukte (nog niet afgehandelde) interne
-- mail, zonder de nummers in `behalve`. De synchronisatie geeft daar de
-- aanvragen op schijf in mee: die hebben hun eigen markering op schijf
-- (MAIL-NIET-VERSTUURD.txt). Wat overblijft, staat alleen in Supabase (het
-- noodgeval waarin schijf en mail allebei mislukten). Aanvragen na de
-- bewaartermijn tellen niet mee: die worden opgeruimd, niet meer gemaild.
-- Alleen een aantal.
create function public.aantal_mail_mislukt(behalve text[])
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.aanvragen as a
  where a.mail_mislukt
    and a.bewaren_tot > now()
    and not exists (
      select 1 from unnest(behalve) as b (id) where b.id = a.id
    );
$$;

-- Wat de synchronisatie per aanvraag moet weten, in één keer voor een lijst
-- nummers: staat hij erin, is hij verwijderd, en hoe staat het met de
-- mislukte mail (al gemarkeerd, of al eens afgehandeld). Nummers die nergens
-- voorkomen, ontbreken in het resultaat.
create function public.bekende_aanvragen(nummers text[])
returns table (
  id text,
  verwijderd boolean,
  mail_mislukt boolean,
  mail_afgehandeld boolean
)
language sql
stable
set search_path = ''
as $$
  select
    a.id,
    false,
    a.mail_mislukt,
    exists (
      select 1
      from public.logboek as l
      where l.aanvraag_id = a.id
        and l.actie = 'mail_afgehandeld'
    )
  from public.aanvragen as a
  where a.id = any (nummers)
  union all
  select v.id, true, false, false
  from public.verwijderde_aanvragen as v
  where v.id = any (nummers)
    and not exists (select 1 from public.aanvragen as a where a.id = v.id);
$$;

revoke all on function
  public.aanvraag_slot(text),
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb),
  public.verwijder_aanvraag(text),
  public.bekende_aanvragen(text[]),
  public.aantal_mail_mislukt(text[])
from public, anon, authenticated, service_role;

grant execute on function
  public.aanvraag_slot(text),
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb),
  public.verwijder_aanvraag(text),
  public.bekende_aanvragen(text[]),
  public.aantal_mail_mislukt(text[])
to service_role;
