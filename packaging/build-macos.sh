#!/usr/bin/env bash
# Baut die macOS-Version auf einem Mac nach dist/:
#   C-Connect_<Version>_aarch64.dmg  – nur Apple Silicon (arm64); Intel-Macs werden nicht mehr unterstützt
# Aufruf: packaging/build-macos.sh [--upload]
#   --upload: die fertige .dmg danach per packaging/upload-release.sh an das GitLab-Release
#             v<Version> hängen (Token: GITLAB_TOKEN oder ~/.config/gitlab-token; das Release
#             muss existieren, sonst zusätzlich --notes <datei> angeben, dann wird es angelegt)
#
# Voraussetzungen: Xcode Command Line Tools (xcode-select --install), Rust (https://rustup.rs),
# Tauri-CLI (cargo install tauri-cli --version "^2" --locked).
#
# Signatur (in dieser Reihenfolge):
#   1. VM_MAC_SIGN_ID gesetzt (z. B. "Developer ID Application: …"): diese Identität; Notarisierung
#      über die Tauri-Variablen APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID bzw. APPLE_API_KEY …
#   2. Selbstsigniertes Zertifikat aus packaging/macos/make-cert.sh (dasselbe wie für Windows):
#      gleichbleibender Herausgeber, der Schlüsselbund merkt sich Freigaben über Updates hinweg.
#   3. Sonst ad-hoc („-“).
# Ohne Apple-Notarisierung warnt Gatekeeper beim ersten Start; dann Rechtsklick › Öffnen oder:
#   xattr -dr com.apple.quarantine /Applications/C-Connect.app
# Läuft das Skript ohne Bildschirmsitzung (SSH), CI=true setzen: dann überspringt Tauri die
# Finder-Gestaltung der .dmg, die dort sonst hängen bleibt.
# Hinweis: bewusst nur Bash-3.2-Mittel (Standard-Bash von macOS).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"; DIST="$ROOT/dist"; mkdir -p "$DIST"
export PATH="$HOME/.cargo/bin:$PATH"

[[ "$(uname -s)" == Darwin ]] || { echo "Dieses Skript läuft nur unter macOS." >&2; exit 1; }
xcode-select -p >/dev/null 2>&1 || { echo "Xcode Command Line Tools fehlen: xcode-select --install" >&2; exit 1; }
command -v cargo >/dev/null || { echo "Rust fehlt: https://rustup.rs" >&2; exit 1; }
cargo tauri --version >/dev/null 2>&1 || { echo "Tauri-CLI fehlt: cargo install tauri-cli --version \"^2\" --locked" >&2; exit 1; }

VER=$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)
ARCH=aarch64; UPLOAD=0; NOTES=""
while (($#)); do
  case "$1" in
    --upload) UPLOAD=1 ;;
    --notes) UPLOAD=1; NOTES="${2:?--notes braucht eine Datei}"; shift ;;
    aarch64) ;;   # früher wählbar; es gibt nur noch Apple Silicon
    *) echo "Unbekannte Option: $1 (--upload, --notes <datei>)" >&2; exit 1 ;;
  esac
  shift
done
if ((UPLOAD)); then
  # vor dem langen Build prüfen, ob das Hochladen klappen kann
  [[ -n "${GITLAB_TOKEN:-}" || -s "$HOME/.config/gitlab-token" ]] || {
    echo "Kein GitLab-Token: GITLAB_TOKEN setzen oder in ~/.config/gitlab-token ablegen (chmod 600)." >&2; exit 1; }
  [[ -z "$NOTES" || -f "$NOTES" ]] || { echo "Notizdatei fehlt: $NOTES" >&2; exit 1; }
fi
TARGET=aarch64-apple-darwin
rustup target add "$TARGET" >/dev/null

# RDP/VNC-Modul bauen. Tauri erwartet es als binaries/vm-remote-<Ziel>.
mkdir -p binaries
(cd remote && cargo build --release --locked --target "$TARGET")
cp "remote/target/$TARGET/release/vm-remote" "binaries/vm-remote-$TARGET"

SIGN_ID="${VM_MAC_SIGN_ID:-}"
SIGN_DIR="${VM_SIGN_DIR:-$HOME/.config/verbindungsmanager-signing}"
SIGN_KC="$SIGN_DIR/macos-signing.keychain-db"
if [[ -z "$SIGN_ID" && -e "$SIGN_KC" ]]; then
  # eigenen Schlüsselbund entsperren und für die Dauer des Builds in die Suchliste aufnehmen
  # (Tauri ruft codesign ohne --keychain auf); danach die alte Liste wiederherstellen
  security unlock-keychain -p "$(cat "$SIGN_DIR/macos-keychain.pass")" "$SIGN_KC"
  OLD_KCS=$(security list-keychains -d user | sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//')
  restore_kcs() { local IFS=$'\n'; security list-keychains -d user -s $OLD_KCS; }
  trap restore_kcs EXIT
  IFS=$'\n'; security list-keychains -d user -s $OLD_KCS "$SIGN_KC"; unset IFS
  SIGN_ID=$(openssl x509 -in "$SIGN_DIR/codesign.crt" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :)
  echo "Signiere mit dem selbstsignierten Zertifikat ($SIGN_ID)"
fi
SIGN_ID="${SIGN_ID:--}"
CONFIG=$(printf '{"bundle":{"externalBin":["binaries/vm-remote"],"macOS":{"signingIdentity":"%s"}}}' "$SIGN_ID")
rm -rf "target/$TARGET/release/bundle/dmg" "target/$TARGET/release/bundle/macos"
cargo tauri build --target "$TARGET" --bundles app,dmg --config "$CONFIG"

APP="target/$TARGET/release/bundle/macos/C-Connect.app"
DMG=$(ls "target/$TARGET/release/bundle/dmg/"*.dmg | head -1)
OUT="$DIST/C-Connect_${VER}_${ARCH}.dmg"
cp -v "$DMG" "$OUT"

# Kurzprüfung: nur arm64, Signatur, Modul im Bundle
echo "--- Prüfung"
for f in "$APP/Contents/MacOS/"*; do
  A=$(lipo -archs "$f"); printf '%s: %s\n' "$(basename "$f")" "$A"
  [[ "$A" == arm64 ]] || { echo "FEHLER: $(basename "$f") ist nicht reines arm64" >&2; exit 1; }
done
AUTH=$(codesign -dvv "$APP" 2>&1 | sed -n 's/^Authority=//p' | head -1)
codesign --verify --deep --strict "$APP" && echo "Signatur: in Ordnung (${AUTH:-ad-hoc})"
[[ -x "$APP/Contents/MacOS/vm-remote" ]] || { echo "FEHLER: vm-remote fehlt im Bundle" >&2; exit 1; }
ls -lh "$OUT"

if ((UPLOAD)); then
  echo "--- Hochladen"
  if [[ -n "$NOTES" ]]; then packaging/upload-release.sh --notes "$NOTES" "$VER" "$OUT"
  else packaging/upload-release.sh "$VER" "$OUT"; fi
fi
