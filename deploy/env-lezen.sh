# shellcheck shell=bash
# Het instellingenbestand van de server (/etc/signup/signup.env) lezen voor
# de build, met precies dezelfde uitkomst als systemd (EnvironmentFile= in
# deploy/signup.service). Wordt geladen door deploy/deploy.sh.
#
# Waarom een eigen lezer en geen `source`: bash zou het bestand uitvoeren
# (een waarde met een spatie wordt een commando, $(…) en `…` draaien echt),
# en systemd leest aanhalingstekens, backslashes en $ anders dan bash. Daarom
# staan alleen regels toe die systemd en deze lezer letterlijk hetzelfde
# lezen; al het andere wordt geweigerd, met het regelnummer (nooit de inhoud:
# daar kan een geheim in staan).
#
# Toegestaan per regel:
# - leeg of alleen witruimte, of commentaar dat (na eventuele witruimte)
#   begint met # of ;
# - NAAM=waarde zonder spaties, aanhalingstekens, \, $, ` of #
# - NAAM="waarde" met spaties, zonder ", \, $ of ` erin
# NAAM moet in de lijst met toegestane namen staan (deploy/signup.env.example):
# zo kan het bestand geen PATH, NODE_OPTIONS of iets anders onverwachts zetten.
# NODE_ENV mag alleen production zijn (de dienst zet die zelf al).

# lees_env_bestand <bestand> <voorbeeldbestand met de toegestane namen>
# Exporteert de waarden; geeft 1 bij een fout (met een melding op stderr).
lees_env_bestand() {
  local bestand=$1 voorbeeld=$2
  local regel naam waarde nr=0
  local zonder_aanhalingstekens=$'^([A-Z][A-Z0-9_]*)=([^[:space:]"\'\\\\$`#]*)$'
  local met_aanhalingstekens=$'^([A-Z][A-Z0-9_]*)="([^"\\\\$`]*)"$'
  local -A toegestaan=([NODE_ENV]=1)

  if [[ ! -r $bestand ]]; then
    printf 'FOUT: instellingen niet leesbaar: %s\n' "$bestand" >&2
    return 1
  fi
  if [[ ! -r $voorbeeld ]]; then
    printf 'FOUT: lijst met toegestane namen ontbreekt: %s\n' "$voorbeeld" >&2
    return 1
  fi
  while IFS= read -r regel || [[ -n $regel ]]; do
    if [[ $regel =~ ^([A-Z][A-Z0-9_]*)= ]]; then
      toegestaan[${BASH_REMATCH[1]}]=1
    fi
  done <"$voorbeeld"

  while IFS= read -r regel || [[ -n $regel ]]; do
    nr=$((nr + 1))
    # Leeg, alleen witruimte, of commentaar (ook ingesprongen), zoals systemd.
    if [[ $regel =~ ^[[:space:]]*$ || $regel =~ ^[[:space:]]*[#\;] ]]; then
      continue
    fi
    if [[ $regel =~ $zonder_aanhalingstekens || $regel =~ $met_aanhalingstekens ]]; then
      naam=${BASH_REMATCH[1]}
      waarde=${BASH_REMATCH[2]}
    else
      printf 'FOUT: %s, regel %d: geen NAAM=waarde die systemd en de deploy hetzelfde lezen. Zet een waarde met spaties tussen dubbele aanhalingstekens; gebruik geen \\, $ of ` en geen spaties rond =.\n' "$bestand" "$nr" >&2
      return 1
    fi
    if [[ -z ${toegestaan[$naam]:-} ]]; then
      printf 'FOUT: %s, regel %d: %s is geen instelling van de site (zie %s).\n' "$bestand" "$nr" "$naam" "$voorbeeld" >&2
      return 1
    fi
    if [[ $naam == NODE_ENV && $waarde != production ]]; then
      printf 'FOUT: %s, regel %d: NODE_ENV moet production zijn, of weg (de dienst zet hem zelf).\n' "$bestand" "$nr" >&2
      return 1
    fi
    export "$naam=$waarde"
  done <"$bestand"
}
