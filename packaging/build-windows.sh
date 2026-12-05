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
cargo tauri build --runner cargo-xwin-docker --target x86_64-pc-windows-msvc --bundles nsis
mkdir -p dist && cp -v target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe dist/
