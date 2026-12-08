-- Beheeromgeving, fase 5: maandtotalen langer bewaren dan de aanvragen.
--
-- Aanvragen worden na 12 maanden verwijderd (bewaartermijn). Om de cijfers
-- per maand daarna nog te kunnen zien, legt de server per afgesloten maand
-- alleen totalen vast: aantallen, zonder persoonsgegevens, zonder
-- aanvraagnummers. Daarom geen bewaartermijn voor deze tabel.
--
-- De server (service_role) schrijft, met dezelfde rekenregels als de pagina
-- /beheer/cijfers (src/lib/beheer/cijfers.ts en maandcijfers.ts): een
-- maand wordt vastgelegd zodra hij voorbij is, en bijgewerkt zolang al zijn
-- aanvragen er nog zijn (de laatste 11 afgesloten maanden). Daarna blijft
-- hij staan zoals hij was. Beheerders (actief, met MFA) lezen.
--
-- per_categorie: {"<categorie>": aantal}; klikken: {"whatsapp": {"<plek>":
-- aantal}, "telefoon": {...}}. Zo kan er later iets bij zonder nieuwe
-- kolommen.

create table public.maandcijfers (
  -- De eerste dag van de maand (Nederlandse kalender).
  maand date primary key check (extract(day from maand) = 1),
  aanvragen integer not null check (aanvragen >= 0),
  grote_klussen integer not null check (grote_klussen >= 0),
  spam integer not null check (spam >= 0),
  gewonnen integer not null check (gewonnen >= 0),
  verloren integer not null check (verloren >= 0),
  open integer not null check (open >= 0),
  reactie_op_tijd integer not null check (reactie_op_tijd >= 0),
  reactie_beoordeeld integer not null check (
    reactie_beoordeeld >= reactie_op_tijd
  ),
  per_categorie jsonb not null default '{}'::jsonb
    check (jsonb_typeof(per_categorie) = 'object'),
  klikken jsonb not null default '{}'::jsonb
    check (jsonb_typeof(klikken) = 'object'),
  vastgelegd timestamptz not null default now()
);

alter table public.maandcijfers enable row level security;

revoke all on table public.maandcijfers
from public, anon, authenticated, service_role;

grant select on table public.maandcijfers to authenticated;
-- Alleen vastleggen en bijwerken (upsert); niet verwijderen of leegmaken.
grant select, insert, update on table public.maandcijfers to service_role;

create policy "beheerders lezen maandcijfers"
  on public.maandcijfers for select to authenticated
  using ((select public.is_beheerder()));
