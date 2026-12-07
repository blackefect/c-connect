#!/usr/bin/env bash
# Lädt Pakete in die GitLab-Paketablage und hängt sie an das Release v<Version>.
# Läuft unter Linux und macOS (nur Bash-3.2-Mittel, curl, python3).
#
# Aufruf:
#   packaging/upload-release.sh [Version] [Dateien …]
#     ohne Version: die aus Cargo.toml
#     ohne Dateien: alle Pakete aus dist/ mit dieser Version (plus Zertifikat, falls eine .exe dabei ist)
#   packaging/upload-release.sh --notes notizen.md <Version> [Dateien …]
#     legt das Release an, falls es noch nicht existiert (Text aus notizen.md)
#
# Token (Rechte: api): Umgebungsvariable GITLAB_TOKEN oder Datei ~/.config/gitlab-token.
# Das Tag v<Version> muss bereits auf GitLab liegen (git push origin v<Version>).
# Ein vorhandener Download-Link mit gleichem Namen wird ersetzt.
set -euo pipefail
cd "$(dirname "$0")/.."

GITLAB="${GITLAB_URL:-http://172.20.40.20}"
PROJECT="${GITLAB_PROJECT:-1}"     # root/verbindungsmanager (Repo-Name bleibt)
API="$GITLAB/api/v4/projects/$PROJECT"

NOTES=""
if [[ "${1:-}" == --notes ]]; then NOTES="$2"; shift 2; fi
# Version angegeben (z. B. 2.5.3 oder v2.5.3)? Sonst die aus Cargo.toml
if [[ "${1:-}" =~ ^v?[0-9]+(\.[0-9]+)+$ ]]; then VER="$1"; shift
else VER=$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2); echo "Version aus Cargo.toml: $VER"; fi
VER="${VER#v}"; TAG="v$VER"

TOKEN="${GITLAB_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
  [[ -r "$HOME/.config/gitlab-token" ]] || { echo "Kein Token: GITLAB_TOKEN setzen oder ~/.config/gitlab-token anlegen." >&2; exit 1; }
  TOKEN=$(tr -d '[:space:]' < "$HOME/.config/gitlab-token")
fi
HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT
printf 'PRIVATE-TOKEN: %s\n' "$TOKEN" > "$HDR"; chmod 600 "$HDR"

if (($#)); then FILES=("$@"); else
  FILES=()
  for f in dist/*"$VER"*; do [[ -f "$f" ]] && FILES+=("$f"); done
  for f in "${FILES[@]:-}"; do
    if [[ "$f" == *.exe && -f dist/C-Connect-Codesigning.cer ]]; then
      FILES+=(dist/C-Connect-Codesigning.cer); break
    fi
  done
fi
((${#FILES[@]})) || { echo "Keine Dateien für $VER gefunden." >&2; exit 1; }

label() {
  case "$1" in
    *-setup.exe)    echo "Windows-Installer (signiert)" ;;
    *.cer)          echo "Signaturzertifikat für Windows (.cer)" ;;
    *.deb)          echo "Debian / Ubuntu / Mint (.deb)" ;;
    *.rpm)          echo "Fedora / openSUSE (.rpm)" ;;
    *.pkg.tar.zst)  echo "Arch / Manjaro (.pkg.tar.zst)" ;;
    *.flatpak)      echo "Flatpak" ;;
    *.AppImage)     echo "AppImage (alle Linux)" ;;
    *_universal.dmg) echo "macOS (Apple Silicon + Intel, .dmg)" ;;
    *_aarch64.dmg)  echo "macOS Apple Silicon (.dmg)" ;;
    *_x86_64.dmg)   echo "macOS Intel (.dmg)" ;;
    *)              basename "$1" ;;
  esac
}

# Release vorhanden?
code=$(curl -s -o /dev/null -w '%{http_code}' -H @"$HDR" "$API/releases/$TAG")
if [[ "$code" == 404 ]]; then
  [[ -n "$NOTES" ]] || { echo "Release $TAG existiert nicht – mit --notes datei anlegen." >&2; exit 1; }
  curl -sf -H @"$HDR" -X POST "$API/releases" --data-urlencode "tag_name=$TAG" \
    --data-urlencode "name=C-Connect $VER" --data-urlencode "description@$NOTES" >/dev/null
  echo "Release $TAG angelegt."
elif [[ "$code" != 200 ]]; then
  echo "GitLab antwortet mit $code auf $API/releases/$TAG" >&2; exit 1
fi

LINKS=$(curl -sf -H @"$HDR" "$API/releases/$TAG/assets/links")
for f in "${FILES[@]}"; do
  name=$(basename "$f"); title=$(label "$f")
  printf '%s: hochladen … ' "$name"
  code=$(curl -s -o /dev/null -w '%{http_code}' -H @"$HDR" --upload-file "$f" \
    "$API/packages/generic/c-connect/$VER/$name")
  [[ "$code" == 201 ]] || { echo "Fehler $code"; exit 1; }
  # alten Link gleichen Namens entfernen, dann neu anlegen
  old=$(printf '%s' "$LINKS" | python3 -c 'import sys,json
t=sys.argv[1]
print(" ".join(str(l["id"]) for l in json.load(sys.stdin) if l["name"]==t))' "$title")
  for id in $old; do curl -sf -H @"$HDR" -X DELETE "$API/releases/$TAG/assets/links/$id" >/dev/null; done
  type=package; [[ "$name" == *.cer ]] && type=other
  curl -sf -H @"$HDR" -X POST "$API/releases/$TAG/assets/links" \
    --data-urlencode "name=$title" \
    --data-urlencode "url=$API/packages/generic/c-connect/$VER/$name" \
    --data-urlencode "direct_asset_path=/$name" --data-urlencode "link_type=$type" >/dev/null
  echo "verknüpft als „${title}“"
done
echo "Release: $GITLAB/root/verbindungsmanager/-/releases/$TAG"
echo "Downloads: $GITLAB/root/verbindungsmanager/-/releases/$TAG/downloads/<Dateiname>"
