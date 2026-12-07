#!/bin/zsh
# Send one coin (front + back photo) to Majors Mint and save the result.
#
#   scripts/analyze.sh test-photos/coin1-front.jpg test-photos/coin1-back.jpg [site-url]
#
# Site URL defaults to the local dev server (npx wrangler dev, port 8787).
# Signs in with an approved account: asks for email and password (password hidden), or uses
# MAJORS_MINT_TOKEN if it holds a session token. Photos are resized to 1500 px on the long edge and
# converted to JPEG (HEIC works) in a temp folder; the originals are not changed.
# Each run is one paid Opus 5.5 call.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "usage: $0 FRONT BACK [SITE_URL]" >&2
  exit 2
fi
here=${0:A:h}
url=${3:-http://localhost:8787}

if [[ -z "${MAJORS_MINT_TOKEN:-}" ]]; then
  read "email?Email: "
  read -s "password?Password: "; echo
  MAJORS_MINT_TOKEN=$(jq -n --arg e "$email" --arg p "$password" '{email: $e, password: $p}' |
    curl -sS -X POST "$url/api/login" -H 'content-type: application/json' --data-binary @- | jq -r '.token // empty')
  unset password
  [[ -n "$MAJORS_MINT_TOKEN" ]] || { echo "Sign-in failed (wrong password, or account not approved)." >&2; exit 1; }
  export MAJORS_MINT_TOKEN
fi

front=$1
back=$2
outdir="${RESULTS_DIR:-$here/../test-results}"
mkdir -p "$outdir"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

sips -Z 1500 -s format jpeg -s formatOptions 85 "$front" --out "$tmp/front.jpg" >/dev/null
sips -Z 1500 -s format jpeg -s formatOptions 85 "$back" --out "$tmp/back.jpg" >/dev/null

jq -n \
  --rawfile f <(base64 -i "$tmp/front.jpg" | tr -d '\n') \
  --rawfile b <(base64 -i "$tmp/back.jpg" | tr -d '\n') \
  '{front: {media_type: "image/jpeg", data: $f}, back: {media_type: "image/jpeg", data: $b}}' > "$tmp/body.json"

name=$(basename "${front%.*}")
name=${name%-front}
result="$outdir/$name-$(date +%Y%m%d-%H%M%S).json"

http_status=$(curl -sS -o "$result" -w '%{http_code}' -X POST "$url/api/analyze" \
  -H "authorization: Bearer $MAJORS_MINT_TOKEN" \
  -H 'content-type: application/json' \
  --data-binary @"$tmp/body.json")

echo "HTTP $http_status -> $result"
jq '{error, model, usage, cost_usd_estimate, scans_today,
     coin: (.analysis | if . then {country, denomination, series, year, mint_mark, confidence, estimated_grade} else null end)}' "$result"
