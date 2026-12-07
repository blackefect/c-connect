#!/usr/bin/env bash
# Baut den Windows-Installer (NSIS-.exe) unter Linux: cargo tauri läuft auf dem Host,
# Compiler (clang/lld, cargo-xwin) und makensis laufen im Docker-Container.
set -euo pipefail
cd "$(dirname "$0")/.."
# wenig RAM (unter 12 GB): weniger parallele Jobs, „thin“-LTO statt vollem LTO
if (( $(awk '/MemTotal/ {print int($2/1048576)}' /proc/meminfo) < 12 )); then
  export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" CARGO_PROFILE_RELEASE_LTO="${CARGO_PROFILE_RELEASE_LTO:-thin}"
fi
export PATH="$PWD/packaging/windows/bin:$HOME/.cargo/bin:$PATH"
rustup target add x86_64-pc-windows-msvc >/dev/null
docker build -q -t vm-win-builder packaging/windows >/dev/null
packaging/windows/in-docker.sh sh -c 'command -v cargo-xwin >/dev/null || cargo install cargo-xwin --locked --root "$HOME/.cache/vm-xwin"'
# Signieren (Authenticode), sobald ein Zertifikat da ist – anlegen mit packaging/windows/make-cert.sh.
# Signiert wird selbst (Programm, vm-remote, Setup): Tauris signCommand will unter Linux die
# NSIS-Plugins aus /usr/share/nsis signieren, NSIS liegt hier aber nur im Docker-Container.
SIGN_DIR="${VM_SIGN_DIR:-$HOME/.config/verbindungsmanager-signing}"
SIGN=0
if [[ -r "$SIGN_DIR/codesign.key" ]]; then SIGN=1; else
  echo "Hinweis: kein Signaturzertifikat in $SIGN_DIR – der Installer bleibt unsigniert." >&2
fi
sign() { (( SIGN )) && packaging/windows/sign.sh "$1" || true; }
T=x86_64-pc-windows-msvc
EXTBIN='{"bundle":{"externalBin":["binaries/vm-remote"]}}'

# RDP/VNC-Modul für Windows bauen und signieren; Tauri installiert es neben das Programm
packaging/windows/in-docker.sh cargo-xwin build --release --locked --target $T --manifest-path remote/Cargo.toml
mkdir -p binaries && cp remote/target/$T/release/vm-remote.exe binaries/vm-remote-$T.exe
sign binaries/vm-remote-$T.exe

# Programm bauen und signieren, dann bündeln (ohne nachträgliches Patchen, sonst bricht die Signatur)
cargo tauri build --runner cargo-xwin-docker --target $T --no-bundle --config "$EXTBIN"
sign target/$T/release/c-connect.exe
rm -f target/$T/release/bundle/nsis/*.exe
cargo tauri bundle --target $T --bundles nsis --no-binary-patching --config "$EXTBIN"
for f in target/$T/release/bundle/nsis/*.exe; do sign "$f"; done

mkdir -p dist && cp -v target/$T/release/bundle/nsis/*.exe dist/
if (( SIGN )); then
  # Datei im Signaturordner behält ihren bisherigen Namen (Zertifikat unverändert)
  cp -v "$SIGN_DIR/Verbindungsmanager-Codesigning.cer" dist/C-Connect-Codesigning.cer
  for f in target/$T/release/bundle/nsis/*.exe target/$T/release/c-connect.exe binaries/vm-remote-$T.exe; do
    printf '%s: ' "$(basename "$f")"
    packaging/windows/in-docker.sh osslsigncode verify -CAfile "$SIGN_DIR/codesign.crt" -in "$f" 2>&1 | grep -E "^Signature verification" || echo "NICHT signiert"
  done
fi
