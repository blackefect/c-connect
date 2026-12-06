#!/usr/bin/env bash
# Baut die Linux-Installer nach dist/:
#   .deb (Debian/Ubuntu/Mint), .rpm (Fedora/openSUSE), .AppImage (alle),
#   .pkg.tar.zst (Arch/Manjaro/EndeavourOS) und .flatpak (alle mit Flatpak)
# Aufruf: packaging/build-linux.sh [deb rpm appimage arch flatpak]   (ohne Angabe: alles)
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"; DIST="$ROOT/dist"; mkdir -p "$DIST"
export PATH="$HOME/.cargo/bin:$PATH"
VER=$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)
WANT="${*:-deb rpm appimage arch flatpak}"
has() { [[ " $WANT " == *" $1 "* ]]; }

# RDP/VNC-Modul (eigenes Teilprojekt, wird neben dem Programm installiert)
(cd remote && cargo build --release --locked)
TRIPLE=$(rustc -vV | sed -n 's/^host: //p')
mkdir -p binaries && cp remote/target/release/vm-remote "binaries/vm-remote-$TRIPLE"
EXTBIN='{"bundle":{"externalBin":["binaries/vm-remote"]}}'

bundles=()
for b in deb rpm appimage; do has $b && bundles+=("$b"); done
if ((${#bundles[@]})); then
  cargo tauri build --bundles "$(IFS=,; echo "${bundles[*]}")" --config "$EXTBIN"
  cp -v target/release/bundle/deb/*.deb target/release/bundle/rpm/*.rpm target/release/bundle/appimage/*.AppImage "$DIST"/ 2>/dev/null || true
elif has arch; then
  cargo build --release
fi

if has arch; then
  (cd packaging/arch && PKGDEST="$DIST" makepkg -f --noconfirm --nodeps && rm -rf pkg src)
fi

if has flatpak; then
  BUILDER="flatpak-builder"
  command -v flatpak-builder >/dev/null || BUILDER="flatpak run org.flatpak.Builder"
  cd packaging/flatpak
  $BUILDER --user --install-deps-from=flathub --force-clean --repo=repo build de.local.verbindungsmanager.yml
  flatpak build-bundle repo "$DIST/Verbindungsmanager_${VER}_x86_64.flatpak" de.local.verbindungsmanager
  rm -rf build
fi
ls -lh "$DIST"
