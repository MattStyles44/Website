#!/usr/bin/env bash
# Een nieuwe versie van de website uitrollen op de VPS.
#
# Gebruik (als gebruiker signup, op de server):
#   /srv/signup/repo/deploy/deploy.sh            # de nieuwste versie van main
#   /srv/signup/repo/deploy/deploy.sh <commit>   # een bepaalde versie (ook terugrollen)
#
# Stappen:
#   1. De code van de gevraagde versie in een nieuwe map releases/<tijd>-<commit>.
#   2. npm ci en npm run build met de instellingen van de server
#      (/etc/signup/signup.env), dus met de juiste APP_URL. Een productiebuild
#      zonder verplichte variabelen wordt door de build zelf geweigerd.
#   3. npm run supabase:schema: heeft de database minstens de schemaversie van
#      deze code? Anders stopt de deploy (eerst deploy/migraties.sh draaien).
#   4. Wisselen: de symlink current naar de nieuwe versie, en de dienst
#      herstarten. Next.js rondt bij het stoppen lopende verzoeken en after()-werk
#      af; Caddy houdt nieuwe verzoeken zolang vast (lb_try_duration), dus
#      bezoekers zien hooguit een paar seconden vertraging, geen foutpagina.
#   5. Wachten tot /api/health 200 geeft. Lukt dat niet binnen 60 seconden,
#      dan gaat de vorige versie terug.
#   6. Oude versies opruimen (de laatste 3 blijven staan) en de rooktest.
#
# Tot en met stap 3 draait de vorige versie gewoon door: gaat daar iets mis,
# dan merken bezoekers niets.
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
REF="${1:-origin/main}"
PRODUCTIE_URL="https://www.sign-up.nl"

stap() { printf '\n==> %s\n' "$*"; }
stop() {
  printf 'FOUT: %s\n' "$*" >&2
  exit 1
}

[[ -d "$BASIS/repo/.git" ]] || stop "Geen git-checkout in $BASIS/repo."
[[ -r "$ENV_BESTAND" ]] || stop "Instellingen niet leesbaar: $ENV_BESTAND."
mkdir -p "$BASIS/releases"

# Nooit twee deploys tegelijk.
exec 9>"$BASIS/deploy.lock"
flock -n 9 || stop "Er loopt al een deploy."

stap "Code ophalen ($REF)"
git -C "$BASIS/repo" fetch --prune --quiet origin
COMMIT="$(git -C "$BASIS/repo" rev-parse --verify "$REF^{commit}")"
RELEASE="$BASIS/releases/$(date -u +%Y%m%d%H%M%S)-${COMMIT:0:12}"
mkdir "$RELEASE"
git -C "$BASIS/repo" archive "$COMMIT" | tar -x -C "$RELEASE"
echo "Versie $COMMIT in $RELEASE"

stap "Instellingen laden"
# Dezelfde instellingen als de dienst. Waarden met spaties tussen dubbele
# aanhalingstekens, bijv. MAIL_FROM="SignUp Reclame <offerte@sign-up.nl>".
set -a
# shellcheck source=/dev/null
. "$ENV_BESTAND"
set +a
export NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
[[ -n "${APP_URL:-}" ]] || stop "APP_URL ontbreekt in $ENV_BESTAND."
echo "APP_URL: $APP_URL"
if [[ "${APP_URL%/}" != "$PRODUCTIE_URL" ]]; then
  echo "Let op: dit is niet $PRODUCTIE_URL. De site krijgt noindex (geen productie)."
fi

cd "$RELEASE"

stap "Installeren en bouwen"
# --include=dev: met NODE_ENV=production zou npm de ontwikkelpakketten
# overslaan, maar de build (Tailwind, TypeScript) en de scripts (tsx) hebben
# ze nodig.
npm ci --include=dev --no-audit --no-fund
npm run build

stap "Databaseschema controleren"
npm run --silent supabase:schema ||
  stop "Het databaseschema past niet bij deze versie, of Supabase is niet bereikbaar (zie hierboven). Ontbreken er migraties, pas ze dan eerst toe (deploy/migraties.sh). De vorige versie draait door."

stap "Wisselen naar de nieuwe versie"
VORIGE="$(readlink -f "$BASIS/current" || true)"
ln -sfn "$RELEASE" "$BASIS/current.nieuw"
mv -Tf "$BASIS/current.nieuw" "$BASIS/current"
# 9>&-: het slot van de deploy niet doorgeven aan wat er start.
sudo systemctl restart "$DIENST" 9>&-

stap "Wachten op /api/health"
gezond=false
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$POORT/api/health" >/dev/null 2>&1; then
    gezond=true
    break
  fi
  sleep 1
done
if [[ "$gezond" != true ]]; then
  if [[ -n "$VORIGE" && -d "$VORIGE" ]]; then
    echo "De nieuwe versie reageert niet. Terug naar $VORIGE." >&2
    ln -sfn "$VORIGE" "$BASIS/current.nieuw"
    mv -Tf "$BASIS/current.nieuw" "$BASIS/current"
    # 9>&-: het slot van de deploy niet doorgeven aan wat er start.
    sudo systemctl restart "$DIENST" 9>&-
  fi
  stop "De nieuwe versie startte niet goed. Kijk in: journalctl -u $DIENST -n 100"
fi
echo "De nieuwe versie draait."

stap "Oude versies opruimen (de laatste $BEWAREN blijven)"
HUIDIG="$(readlink -f "$BASIS/current")"
find "$BASIS/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' |
  sort -r | tail -n +"$((BEWAREN + 1))" | while read -r naam; do
  [[ "$BASIS/releases/$naam" == "$HUIDIG" ]] && continue
  rm -rf -- "${BASIS:?}/releases/$naam"
done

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
  echo "Terugrollen: $0 <vorige commit>" >&2
  exit 2
fi
