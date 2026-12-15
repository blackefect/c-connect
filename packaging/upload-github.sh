#!/usr/bin/env bash
# Hängt Dateien an das GitHub-Release v<Version> – gedacht für die .dmg, die der Mac selbst baut
# (die Pipeline baut macOS nicht mehr). Fehlt das Release noch, legt das Skript es an (Text aus
# packaging/release-notes/v<Version>.md); die Pipeline hängt ihre Pakete später an dasselbe Release.
# Eine Datei gleichen Namens am Release wird ersetzt.
#
# Aufruf: packaging/upload-github.sh [<Version> [Dateien …]]
#   ohne Version: die aus Cargo.toml; ohne Dateien: dist/<Produkt>_<Version>_aarch64.dmg
# Token: GITHUB_TOKEN oder ~/.config/github-token (fein granuliert, nur dieses Repo bzw. diese Repos,
#   Recht „Contents: Read and write“) – nie ins Repo.
set -euo pipefail
cd "$(dirname "$0")/.."

VER=${1:-$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)}
[[ $# -gt 0 ]] && shift
TAG="v$VER"
PRODUCT=$(sed -n 's/.*"productName": *"\([^"]*\)".*/\1/p' tauri.conf.json | head -1)
FILES=("$@")
[[ ${#FILES[@]} -gt 0 ]] || FILES=("dist/${PRODUCT// /-}_${VER}_aarch64.dmg")
for f in "${FILES[@]}"; do [[ -f "$f" ]] || { echo "Datei fehlt: $f" >&2; exit 1; }; done

# GitHub-Repo aus den Remotes (git@github.com:konto/repo.git oder https://github.com/konto/repo.git)
REPO=${GITHUB_REPO:-$(git remote -v | sed -n 's#.*github\.com[:/]\([^ ]*\)\.git (push)#\1#p' | head -1)}
[[ -n "$REPO" ]] || { echo "Kein GitHub-Remote gefunden (oder GITHUB_REPO=konto/repo setzen)." >&2; exit 1; }

TOKEN=${GITHUB_TOKEN:-}
[[ -n "$TOKEN" || ! -s "$HOME/.config/github-token" ]] || TOKEN=$(tr -d '[:space:]' < "$HOME/.config/github-token")
[[ -n "$TOKEN" ]] || { echo "Kein Token: GITHUB_TOKEN setzen oder ~/.config/github-token anlegen (chmod 600)." >&2; exit 1; }
# Token nur über eine Kopfzeilen-Datei an curl geben, nicht auf der Befehlszeile (sonst in ps sichtbar)
HDR=$(mktemp); chmod 600 "$HDR"; trap 'rm -f "$HDR"' EXIT
printf 'Authorization: Bearer %s\nAccept: application/vnd.github+json\nX-GitHub-Api-Version: 2022-11-28\n' "$TOKEN" > "$HDR"
unset TOKEN
API="https://api.github.com/repos/$REPO"
api() { curl -sS -H @"$HDR" "$@"; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

# Das Tag muss auf GitHub liegen – sonst würde GitHub es beim Anlegen des Releases selbst setzen
CODE=$(api -o /dev/null -w '%{http_code}' "$API/git/ref/tags/$TAG")
[[ "$CODE" == 200 ]] || { echo "Tag $TAG gibt es auf GitHub nicht ($CODE) – erst Tag pushen." >&2; exit 1; }

REL=$(api -w '\n%{http_code}' "$API/releases/tags/$TAG")
CODE=${REL##*$'\n'}; REL=${REL%$'\n'*}
if [[ "$CODE" == 404 ]]; then
  NOTES="packaging/release-notes/$TAG.md"
  BODY=$(python3 - "$TAG" "$PRODUCT $VER" "$NOTES" <<'PY'
import json, os, sys
tag, name, notes = sys.argv[1:]
d = {"tag_name": tag, "name": name, "make_latest": "true"}
if os.path.exists(notes): d["body"] = open(notes, encoding="utf-8").read()
else: d["generate_release_notes"] = True
print(json.dumps(d))
PY
)
  REL=$(api -w '\n%{http_code}' -X POST -d "$BODY" "$API/releases")
  CODE=${REL##*$'\n'}; REL=${REL%$'\n'*}
  [[ "$CODE" == 201 ]] || { echo "Release $TAG anlegen fehlgeschlagen ($CODE): $REL" >&2; exit 1; }
  echo "Release $TAG angelegt."
elif [[ "$CODE" != 200 ]]; then
  echo "Release $TAG abfragen fehlgeschlagen ($CODE): $REL" >&2; exit 1
fi
ID=$(echo "$REL" | json 'd["id"]')

for f in "${FILES[@]}"; do
  NAME=$(basename "$f")
  OLD=$(echo "$REL" | json "next((a['id'] for a in d['assets'] if a['name'] == '$NAME'), '')")
  if [[ -n "$OLD" ]]; then
    api -o /dev/null -X DELETE "$API/releases/assets/$OLD" && echo "Alte $NAME entfernt."
  fi
  ENC=$(python3 -c "import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))" "$NAME")
  CODE=$(api -o /dev/null -w '%{http_code}' -H "Content-Type: application/octet-stream" --data-binary @"$f" \
    "https://uploads.github.com/repos/$REPO/releases/$ID/assets?name=$ENC")
  [[ "$CODE" == 201 ]] || { echo "Hochladen von $NAME fehlgeschlagen ($CODE)" >&2; exit 1; }
  URL="https://github.com/$REPO/releases/download/$TAG/$ENC"
  CODE=$(curl -sSL -o /dev/null -r 0-0 -w '%{http_code}' "$URL")
  echo "$NAME hochgeladen – $URL ($CODE)"
done
