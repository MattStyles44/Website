-- Beheeromgeving, fase 5 (vervolg): contact met de klant vastleggen.
--
-- Besluit van de eigenaar: een aparte knop "Klant gecontacteerd" op de
-- aanvraag bepaalt de reactietijd ("reactie binnen 24 uur op werkdagen",
-- docs/processen.md). Een statuswijziging of notitie telt niet meer: die
-- zeggen niet dat de klant iets heeft gehoord.
--
-- markeer_klant_gecontacteerd() schrijft één logregel klant_gecontacteerd
-- met alleen het kanaal in details (geen klantgegevens, geen tekst). wie en
-- tijd zet de bestaande trigger logboek_herkomst (auth.uid() en now()), dus
-- een regel is niet te antidateren of op naam van een ander te zetten. Het
-- mag vaker: elk contact wordt gelogd; voor de reactietijd telt het eerste
-- na ontvangst (src/lib/beheer/cijfers.ts).
--
-- Alleen een actieve beheerder met MFA en een sessie van hooguit 12 uur
-- (is_beheerder()), dus altijd met de JWT van de beheerder aanroepen, nooit
-- met de geheime sleutel (dan is er geen auth.uid() en weigert de functie).
-- De aanvraag moet bestaan.
--
-- De kanalen staan vast; houd ze gelijk aan contactKanalen in
-- src/lib/beheer/contact.ts (tests/beheer-klant-contact.test.ts controleert
-- dat). Vier, omdat SignUp de klant op die manieren spreekt: bellen,
-- mailen, WhatsApp, of persoonlijk op locatie of in de werkplaats.

create function public.markeer_klant_gecontacteerd(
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

revoke all on function public.markeer_klant_gecontacteerd(text, text)
from public, anon, authenticated, service_role;
grant execute on function public.markeer_klant_gecontacteerd(text, text)
to authenticated;
