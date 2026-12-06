#!/usr/bin/env bash
# Installiert den Verbindungsmanager (Rust/Tauri) für den aktuellen Benutzer – Linux.
# Läuft neben der bisherigen Python-Version und nutzt dieselben Daten
# (~/.config/verbindungsmanager: Verbindungen, Einstellungen, Themes, Tresor).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"

if ! command -v cargo >/dev/null; then
    if [ -x "$HOME/.cargo/bin/cargo" ]; then export PATH="$HOME/.cargo/bin:$PATH"
    else echo "Rust fehlt: https://rustup.rs (oder Manjaro: sudo pacman -S rustup && rustup default stable)"; exit 1; fi
fi

echo "==> Bauen (Release)"
cargo build --release
(cd remote && cargo build --release)

echo "==> Installieren"
install -Dm755 target/release/verbindungsmanager "$HOME/.local/bin/verbindungsmanager-rs"
# RDP/VNC-Modul: wird neben dem Programm gesucht
install -Dm755 remote/target/release/vm-remote "$HOME/.local/bin/vm-remote"
install -Dm644 icons/icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/verbindungsmanager-rs.png"
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/de.local.verbindungsmanager-rs.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Verbindungsmanager (Rust)
Comment=SSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen verwalten
Exec=$HOME/.local/bin/verbindungsmanager-rs
Icon=verbindungsmanager-rs
Terminal=false
Categories=Network;RemoteAccess;
Keywords=ssh;sftp;rdp;vnc;teamviewer;remote;terminal;
StartupNotify=true
EOF
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo
echo "Fertig. Start über das Anwendungsmenü („Verbindungsmanager (Rust)“) oder: verbindungsmanager-rs"
