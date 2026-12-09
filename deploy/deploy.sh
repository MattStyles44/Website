#!/usr/bin/env bash
# Een nieuwe versie van de website uitrollen op de VPS.
#
# Gebruik (als gebruiker signup, op de server):
#   /srv/signup/repo/deploy/deploy.sh                   # de nieuwste versie van main
#   /srv/signup/repo/deploy/deploy.sh origin/<branch>   # een branch van GitHub
#   /srv/signup/repo/deploy/deploy.sh <volledige SHA>   # een bepaalde versie (ook terugrollen)
#
# Twee delen, in één proces:
# A. Vanuit de checkout /srv/signup/repo (die nooit wordt bijgewerkt): de
#    gevraagde versie ophalen en uitpakken in releases/<tijd>-<commit>, en dan
#    het deployscript ván die versie uitvoeren (exec). Zo draait altijd het
#    script dat bij de code hoort, ook als het script zelf veranderd is.
# B. Vanuit de release:
#    1. npm ci, nog zónder de instellingen van de server: install-scripts van
#       pakketten krijgen geen geheimen te zien. Met --ignore-scripts, net als
#       in CI (.github/workflows/ci.yml), waar build en tests zo slagen.
#    2. De instellingen lezen (deploy/env-lezen.sh: dezelfde uitkomst als
#       systemd, geen `source`) en bouwen, met de juiste APP_URL. Een
#       productiebuild zonder verplichte variabelen weigert de build zelf.
#    3. npm run supabase:schema: heeft de database minstens de schemaversie van
#       deze code? Anders stopt de deploy (eerst deploy/migraties.sh draaien).
#    4. Wisselen: de symlink current naar de nieuwe versie en de dienst
#       herstarten. Next.js rondt bij het stoppen lopende verzoeken en
#       after()-werk af; Caddy houdt nieuwe verzoeken zolang vast
#       (lb_try_duration), dus bezoekers zien hooguit een paar seconden
#       vertraging, geen foutpagina.
#    5. Wachten tot /api/health 200 geeft. Gaat er na het wisselen iets mis,
#       dan zet het script de vorige versie terug en wacht het ook daarop.
#    6. De release krijgt een markering .deploy-ok; alleen zulke releases
#       tellen bij "de laatste 3", mislukte worden opgeruimd. Dan de rooktest.
#
# Tot en met stap 3 draait de vorige versie gewoon door: gaat daar iets mis,
# dan merken bezoekers niets, en de halve release wordt weer verwijderd.
#
# Mappen en namen zijn aan te passen met SIGNUP_BASIS, SIGNUP_ENV,
# SIGNUP_DIENST en SIGNUP_POORT (standaard zoals in deploy/signup.service), en
# het adres voor de rooktest met SIGNUP_ROOKTEST_URL (standaard APP_URL).
set -euo pipefail

BASIS="${SIGNUP_BASIS:-/srv/signup}"
ENV_BESTAND="${SIGNUP_ENV:-/etc/signup/signup.env}"
DIENST="${SIGNUP_DIENST:-signup.service}"
POORT="${SIGNUP_POORT:-3000}"
BEWAREN=3
PRODUCTIE_URL="https://www.sign-up.nl"
OK_MARKERING=".deploy-ok"

stap() { printf '\n==> %s\n' "$*"; }
stop() {
  printf 'FOUT: %s\n' "$*" >&2
  exit 1
}

# --- Deel A: ophalen en het script van de release starten -------------------

if [[ -z "${SIGNUP_DEPLOY_RELEASE:-}" ]]; then
  REF="${1:-origin/main}"
  # Alleen een branch van GitHub of een volledige commit: geen lokale
  # branches of tags van de checkout, en geen afgekorte SHA die dubbelzinnig
  # kan worden.
  if [[ ! "$REF" =~ ^origin/[A-Za-z0-9._/-]+$ && ! "$REF" =~ ^[0-9a-f]{40}$ ]]; then
    stop "Gebruik origin/<branch> of een volledige commit (40 tekens), niet: $REF"
  fi
  [[ -d "$BASIS/repo/.git" ]] || stop "Geen git-checkout in $BASIS/repo."
  [[ -r "$ENV_BESTAND" ]] || stop "Instellingen niet leesbaar: $ENV_BESTAND."
  mkdir -p "$BASIS/releases"

  # Nooit twee deploys tegelijk. Het slot (fd 9) blijft open over de exec
  # hieronder en geldt dus voor de hele deploy.
  exec 9>"$BASIS/deploy.lock"
  flock -n 9 || stop "Er loopt al een deploy."

  stap "Code ophalen ($REF)"
  git -C "$BASIS/repo" fetch --prune --quiet origin
  COMMIT="$(git -C "$BASIS/repo" rev-parse --verify --quiet "$REF^{commit}")" ||
    stop "Onbekende versie: $REF"
  RELEASE="$BASIS/releases/$(date -u +%Y%m%d%H%M%S)-${COMMIT:0:12}"
  mkdir "$RELEASE"
  if ! git -C "$BASIS/repo" archive "$COMMIT" | tar -x -C "$RELEASE"; then
    rm -rf -- "$RELEASE"
    stop "Uitpakken van $COMMIT mislukt."
  fi
  if [[ ! -x "$RELEASE/deploy/deploy.sh" ]]; then
    rm -rf -- "$RELEASE"
    stop "Versie $COMMIT heeft geen deploy/deploy.sh; zo'n oude versie kan dit script niet uitrollen."
  fi
  echo "Versie $COMMIT in $RELEASE"
  export SIGNUP_DEPLOY_RELEASE="$RELEASE" SIGNUP_DEPLOY_COMMIT="$COMMIT"
  exec "$RELEASE/deploy/deploy.sh"
fi

# --- Deel B: in de release ---------------------------------------------------

RELEASE="$SIGNUP_DEPLOY_RELEASE"
COMMIT="${SIGNUP_DEPLOY_COMMIT:?}"
# Alleen gestart door deel A: een release onder releases/, met het slot.
[[ "$RELEASE" == "$BASIS/releases/"* && -d "$RELEASE" ]] ||
  stop "Start de deploy met $BASIS/repo/deploy/deploy.sh, niet met dit script uit een release."
[[ "$(cd "$(dirname "$0")/.." && pwd)" == "$RELEASE" ]] ||
  stop "Dit script hoort bij een andere release dan $RELEASE."
# fd 9 moet echt deploy.lock zijn (geopend door deel A) en wij houden het slot.
if ! [[ /proc/self/fd/9 -ef "$BASIS/deploy.lock" ]] || ! flock -n 9 2>/dev/null; then
  stop "Het slot van de deploy ontbreekt; start via $BASIS/repo/deploy/deploy.sh."
fi
# Nooit de actieve release opnieuw gebruiken: de trap hieronder verwijdert de
# release bij een fout.
if [[ -L "$BASIS/current" && "$(readlink -f "$BASIS/current")" == "$RELEASE" ]]; then
  stop "$RELEASE is de actieve versie; start een nieuwe deploy via $BASIS/repo/deploy/deploy.sh."
fi

gewisseld=false
herstart_mislukt=false
VORIGE=""

wacht_op_health() {
  local _
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$POORT/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

wissel_naar() {
  ln -sfn "$1" "$BASIS/current.nieuw"
  mv -Tf "$BASIS/current.nieuw" "$BASIS/current"
}

# Bij elke fout (ook een onverwachte, door set -e): opruimen of terugrollen.
bij_afloop() {
  local status=$?
  trap - EXIT
  if [[ $status -eq 0 ]]; then
    return 0
  fi
  if [[ "$gewisseld" != true ]]; then
    rm -rf -- "$RELEASE"
    printf 'De deploy stopte vóór het wisselen; de vorige versie draait door. De halve release is verwijderd.\n' >&2
    exit "$status"
  fi
  if [[ "$herstart_mislukt" == true ]]; then
    # Herstarten lukte niet (sudo of systemctl weigerde): het draaiende
    # proces is in de regel niet gestopt en draait nog met de vorige versie.
    # Alleen de symlink terugzetten; niet nog eens herstarten.
    if [[ -n "$VORIGE" ]]; then
      wissel_naar "$VORIGE"
    else
      rm -f -- "$BASIS/current"
    fi
    rm -rf -- "$RELEASE"
    printf 'FOUT: sudo systemctl restart %s mislukte (rechten in /etc/sudoers.d/signup, of de dienst bestaat niet). Het draaiende proces is niet herstart en draait nog met de vorige versie; current is teruggezet. Controleer: systemctl status %s\n' "$DIENST" "$DIENST" >&2
    exit "$status"
  fi
  if [[ -z "$VORIGE" ]]; then
    printf '\n!!! De eerste versie start niet goed en er is geen vorige om naar terug te gaan.\n!!! Kijk in: journalctl -u %s -n 100 (de release blijft staan: %s)\n' "$DIENST" "$RELEASE" >&2
    exit "$status"
  fi
  printf '\nTerug naar de vorige versie: %s\n' "$VORIGE" >&2
  wissel_naar "$VORIGE"
  if ! sudo systemctl restart "$DIENST"; then
    printf '\nFOUT: sudo systemctl restart %s mislukte bij het terugzetten. current wijst naar de vorige versie, maar die is niet gestart. Controleer: systemctl status %s\n' "$DIENST" "$DIENST" >&2
  elif wacht_op_health; then
    rm -rf -- "$RELEASE"
    printf 'De vorige versie draait weer. Kijk waarom de nieuwe niet startte: journalctl -u %s -n 100\n' "$DIENST" >&2
  else
    printf '\n!!! OOK DE VORIGE VERSIE REAGEERT NIET. DE SITE IS MOGELIJK OFFLINE.\n!!! Kijk meteen in: journalctl -u %s -n 100\n' "$DIENST" >&2
  fi
  exit "$status"
}
trap bij_afloop EXIT

cd "$RELEASE"

stap "Installeren (zonder de instellingen van de server)"
# --include=dev: de build (Tailwind, TypeScript) en de scripts (tsx) hebben
# de ontwikkelpakketten nodig, ook als de omgeving NODE_ENV=production heeft.
env -u NODE_ENV npm ci --include=dev --ignore-scripts --no-audit --no-fund

stap "Instellingen lezen"
# shellcheck source=deploy/env-lezen.sh
. "$RELEASE/deploy/env-lezen.sh"
lees_env_bestand "$ENV_BESTAND" "$RELEASE/deploy/signup.env.example"
export NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
[[ -n "${APP_URL:-}" ]] || stop "APP_URL ontbreekt in $ENV_BESTAND."
echo "APP_URL: $APP_URL"
if [[ "${APP_URL%/}" != "$PRODUCTIE_URL" ]]; then
  echo "Let op: dit is niet $PRODUCTIE_URL. De site krijgt noindex (geen productie)."
fi

stap "Bouwen"
npm run build

stap "Databaseschema controleren"
npm run --silent supabase:schema ||
  stop "Het databaseschema past niet bij deze versie, of Supabase is niet bereikbaar (zie hierboven). Ontbreken er migraties, pas ze dan eerst toe (deploy/migraties.sh). De vorige versie draait door."

stap "Wisselen naar de nieuwe versie"
if [[ -L "$BASIS/current" ]]; then
  VORIGE="$(readlink -f "$BASIS/current")"
fi
wissel_naar "$RELEASE"
gewisseld=true
# De dienst start via systemd zelf en erft dus niets van dit script (ook het
# slot niet).
if ! sudo systemctl restart "$DIENST"; then
  herstart_mislukt=true
  stop "Herstarten van $DIENST mislukte."
fi

stap "Wachten op /api/health"
wacht_op_health || stop "De nieuwe versie reageert niet binnen 60 seconden."
touch "$RELEASE/$OK_MARKERING"
trap - EXIT
echo "De nieuwe versie draait."

stap "Oude versies opruimen (de laatste $BEWAREN gezonde blijven)"
HUIDIG="$(readlink -f "$BASIS/current")"
gezond=0
while read -r naam; do
  map="$BASIS/releases/$naam"
  [[ "$map" == "$HUIDIG" ]] && {
    gezond=$((gezond + 1))
    continue
  }
  if [[ -f "$map/$OK_MARKERING" && $gezond -lt $BEWAREN ]]; then
    gezond=$((gezond + 1))
    continue
  fi
  # Ouder dan de laatste gezonde, of nooit gezond geweest (afgebroken).
  rm -rf -- "${BASIS:?}/releases/$naam"
done < <(find "$BASIS/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)

stap "Rooktest"
# Standaard tegen APP_URL (via DNS en Caddy). Vóór de DNS-wijziging wijst
# dat adres nog naar de oude site: zet dan SIGNUP_ROOKTEST_URL=http://127.0.0.1:3000.
ROOKTEST_URL="${SIGNUP_ROOKTEST_URL:-$APP_URL}"
ROOKTEST_OPTIES=()
if [[ "${APP_URL%/}" == "$PRODUCTIE_URL" ]]; then
  ROOKTEST_OPTIES+=(--productie)
fi
if npm run --silent rooktest -- "$ROOKTEST_URL" "${ROOKTEST_OPTIES[@]}"; then
  echo "Klaar: versie $COMMIT staat online."
else
  echo "De nieuwe versie draait, maar de rooktest vond problemen (zie hierboven)." >&2
  echo "Terugrollen: $BASIS/repo/deploy/deploy.sh <volledige SHA van de vorige versie>" >&2
  exit 2
fi
