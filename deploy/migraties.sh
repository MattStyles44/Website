#!/usr/bin/env bash
# De databasemigraties (supabase/migrations) toepassen op het Supabase-project
# in de cloud, en daarna controleren dat het schema bij de code past.
#
# Gebruik: op je eigen computer, in een checkout van precies de versie die je
# daarna uitrolt, na `npm ci` (de controle achteraf gebruikt tsx):
#   git checkout <volledige SHA> && npm ci
#   SUPABASE_PROJECT_REF=<ref> deploy/migraties.sh
#
# Bewust geen stap van deploy/deploy.sh: daarvoor zijn de Supabase-CLI, een
# login bij Supabase en het databasewachtwoord nodig, en die horen niet op
# de webserver. Volgorde: eerst dit, dan de deploy (die weigert te wisselen
# zolang de database ouder is dan de code).
#
# Nodig:
# - De Supabase-CLI (https://supabase.com/docs/guides/cli), dezelfde versie
#   als in CI (.github/workflows/ci.yml), en `supabase login` gedaan.
# - SUPABASE_PROJECT_REF: de referentie van het project (het stuk vóór
#   .supabase.co in SUPABASE_URL). Geen geheim.
# - Het databasewachtwoord van het project: de CLI vraagt erom, of lees het
#   uit SUPABASE_DB_PASSWORD. Nooit in de repository zetten.
# - Voor de controle achteraf: SUPABASE_URL en SUPABASE_SECRET_KEY, in de
#   omgeving of in .env.local (zoals npm run supabase:sync).
#
# Stappen: koppelen, laten zien wat er nog moet, na bevestiging toepassen,
# en dan npm run supabase:schema -- --gelijk (schemaversie precies gelijk aan
# verwachteSchemaVersie in src/lib/beheer/migratie.ts).
#
# Nooit `supabase db reset` of `npm run test:db` tegen het echte project:
# dat wist gegevens of laat testgegevens achter (README).
set -euo pipefail

stop() {
  printf 'FOUT: %s\n' "$*" >&2
  exit 1
}

cd "$(dirname "$0")/.."
[[ -d supabase/migrations ]] || stop "Draai dit vanuit de repository."
command -v supabase >/dev/null || stop "De Supabase-CLI ontbreekt (supabase)."
[[ -f node_modules/.package-lock.json ]] || stop "Draai eerst npm ci in deze checkout."
git rev-parse --verify --quiet HEAD >/dev/null ||
  stop "Dit is geen git-checkout; gebruik een checkout van de versie die je uitrolt."
if [[ -n "$(git status --porcelain -- supabase src/lib/beheer/migratie.ts)" ]]; then
  stop "Er zijn lokale wijzigingen in supabase/ of migratie.ts; gebruik een schone checkout."
fi
echo "Versie van de code: $(git rev-parse HEAD)"
[[ -n "${SUPABASE_PROJECT_REF:-}" ]] || stop "Zet SUPABASE_PROJECT_REF (de referentie van het project)."
[[ "$SUPABASE_PROJECT_REF" =~ ^[a-z0-9]+$ ]] ||
  stop "SUPABASE_PROJECT_REF lijkt geen projectreferentie (alleen kleine letters en cijfers)."

echo "==> Koppelen met project $SUPABASE_PROJECT_REF"
supabase link --project-ref "$SUPABASE_PROJECT_REF"

echo
echo "==> Migraties: lokaal (deze code) en in het project"
supabase migration list

echo
echo "==> Wat er toegepast zou worden (droog)"
supabase db push --dry-run

echo
read -r -p "Deze migraties nu toepassen op $SUPABASE_PROJECT_REF? Typ ja: " antwoord
[[ "$antwoord" == "ja" ]] || stop "Afgebroken; er is niets veranderd."

echo "==> Toepassen"
supabase db push

echo
echo "==> Controle achteraf"
npm run --silent supabase:schema -- --gelijk
