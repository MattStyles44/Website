-- Beheeromgeving: de versie van het databaseschema.
--
-- schema_versie() geeft de tijdstempel van de nieuwste migratie. Elke
-- nieuwe migratie vervangt deze functie (create or replace) met haar eigen
-- tijdstempel, en verhoogt verwachteSchemaVersie in
-- src/lib/beheer/migratie.ts. Bij het opstarten controleert de server dat
-- de database minstens die versie heeft; anders staat er een duidelijke
-- "LET OP:"-regel in het log (een vergeten supabase db push).
-- tests/beheer-migratie.test.ts controleert dat de nieuwste migratie, deze
-- functie en de constante in de code gelijk zijn. Zie README.

create or replace function public.schema_versie()
returns bigint
language sql
stable
set search_path = ''
as $$
  select 20261213090000::bigint;
$$;

revoke all on function public.schema_versie()
from public, anon, authenticated, service_role;
grant execute on function public.schema_versie() to service_role;
