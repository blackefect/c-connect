#!/usr/bin/env bash
# Baut die macOS-Version auf einem Mac nach dist/:
#   Verbindungsmanager_<Version>_universal.dmg  – eine App für Apple Silicon und Intel
# Aufruf: packaging/build-macos.sh [universal|aarch64|x86_64]   (Standard: universal)
#
# Voraussetzungen: Xcode Command Line Tools (xcode-select --install), Rust (https://rustup.rs),
# Tauri-CLI (cargo install tauri-cli --version "^2" --locked).
#
# Signatur: ohne Apple-Entwicklerkonto ad-hoc („-“). Die App ist dann nicht notarisiert;
# beim ersten Start Rechtsklick › Öffnen oder:  xattr -dr com.apple.quarantine /Applications/Verbindungsmanager.app
# Mit Entwicklerkonto: VM_MAC_SIGN_ID="Developer ID Application: …" setzen (Notarisierung über
# die Tauri-Variablen APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID).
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
ARCH="${1:-universal}"
case "$ARCH" in
  universal) ARCHS="aarch64 x86_64"; TARGET=universal-apple-darwin ;;
  aarch64|x86_64) ARCHS="$ARCH"; TARGET=$ARCH-apple-darwin ;;
  *) echo "Unbekannte Architektur: $ARCH (universal, aarch64 oder x86_64)" >&2; exit 1 ;;
esac
for a in $ARCHS; do rustup target add "$a-apple-darwin" >/dev/null; done

# RDP/VNC-Modul je Architektur bauen. Tauri erwartet es als binaries/vm-remote-<Ziel> –
# beim Universal-Build sowohl je Architektur (für build.rs) als auch zusammengefügt.
mkdir -p binaries
for a in $ARCHS; do
  (cd remote && cargo build --release --locked --target "$a-apple-darwin")
  cp "remote/target/$a-apple-darwin/release/vm-remote" "binaries/vm-remote-$a-apple-darwin"
done
if [[ "$ARCH" == universal ]]; then
  lipo -create -output binaries/vm-remote-universal-apple-darwin \
    binaries/vm-remote-aarch64-apple-darwin binaries/vm-remote-x86_64-apple-darwin
fi

SIGN_ID="${VM_MAC_SIGN_ID:--}"
CONFIG=$(printf '{"bundle":{"externalBin":["binaries/vm-remote"],"macOS":{"signingIdentity":"%s"}}}' "$SIGN_ID")
rm -rf "target/$TARGET/release/bundle/dmg" "target/$TARGET/release/bundle/macos"
cargo tauri build --target "$TARGET" --bundles app,dmg --config "$CONFIG"

APP="target/$TARGET/release/bundle/macos/Verbindungsmanager.app"
DMG=$(ls "target/$TARGET/release/bundle/dmg/"*.dmg | head -1)
OUT="$DIST/Verbindungsmanager_${VER}_${ARCH}.dmg"
cp -v "$DMG" "$OUT"

# Kurzprüfung: Architekturen, Signatur, Modul im Bundle
echo "--- Prüfung"
for f in "$APP/Contents/MacOS/"*; do printf '%s: ' "$(basename "$f")"; lipo -archs "$f"; done
codesign --verify --deep --strict "$APP" && echo "Signatur: in Ordnung ($SIGN_ID)"
[[ -x "$APP/Contents/MacOS/vm-remote" ]] || { echo "FEHLER: vm-remote fehlt im Bundle" >&2; exit 1; }
ls -lh "$OUT"
