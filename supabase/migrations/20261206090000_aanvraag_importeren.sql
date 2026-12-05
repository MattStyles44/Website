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
-- Beide functies zijn idempotent: dezelfde aanvraag opnieuw importeren geeft
-- geen dubbele rijen en geen fout, en verandert niets aan wat een beheerder
-- intussen heeft gewijzigd (status, verdacht, een afgehandelde mail).
--
-- Security invoker: ze draaien met de rechten van de aanroeper. Alleen
-- service_role mag ze aanroepen; die heeft de nodige tabelrechten al.

-- Zet mail_mislukt van een aanvraag aan (de trigger schrijft de logregel
-- mail_mislukt). Niet als een beheerder de mislukte mail van deze aanvraag
-- al eens heeft afgehandeld: een aanvraag heeft maar één interne mail, en de
-- markering op schijf (MAIL-NIET-VERSTUURD.txt) blijft staan tot iemand hem
-- daar weghaalt. Zo zet de synchronisatie hem niet steeds opnieuw aan. Geeft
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
-- Bestaat de aanvraag al, dan blijft die zoals hij is; ontbrekende
-- bijlage-rijen komen erbij en mail_mislukt gaat zo nodig aan (zie
-- markeer_mail_mislukt). Geeft true als de aanvraag nieuw is.
create function public.importeer_aanvraag(rij jsonb, bijlagen jsonb)
returns boolean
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

  return nieuw;
end;
$$;

revoke all on function
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.markeer_mail_mislukt(text),
  public.importeer_aanvraag(jsonb, jsonb)
to service_role;
