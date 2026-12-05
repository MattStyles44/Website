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
-- komt nooit terug: wie verwijdert, schrijft het nummer in
-- verwijderde_aanvragen, en importeer_aanvraag weigert die nummers. Ook een
-- aanvraag na de bewaartermijn (bewaren_tot) weigert hij.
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
--   'nieuw'      de aanvraag is toegevoegd;
--   'bestond'    hij stond er al: die blijft zoals hij is; ontbrekende
--                bijlage-rijen komen erbij en mail_mislukt gaat zo nodig aan
--                (zie markeer_mail_mislukt);
--   'verwijderd' het nummer staat in verwijderde_aanvragen: niets gedaan;
--   'verlopen'   de bewaartermijn is voorbij: niets gedaan.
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

  if exists (select 1 from public.verwijderde_aanvragen as v where v.id = nummer) then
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
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb),
  public.bekende_aanvragen(text[])
from public, anon, authenticated, service_role;

grant execute on function
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb),
  public.bekende_aanvragen(text[])
to service_role;
