#!/usr/bin/env bash
# Führt einen Befehl im Werkzeug-Container aus (gleiche Pfade wie auf dem Host).
exec docker run --rm -i --user "$(id -u):$(id -g)" -e HOME="$HOME" -e XWIN_ACCEPT_LICENSE=1 \
  -e CARGO_TARGET_DIR -e PATH="$HOME/.cache/vm-xwin/bin:$HOME/.cargo/bin:/usr/lib/llvm-19/bin:/usr/local/bin:/usr/bin:/bin" \
  $(env | grep -E '^(TAURI_|CARGO_|RUSTFLAGS)' | cut -d= -f1 | sed 's/^/-e /') \
  -v "$HOME:$HOME" -v /data:/data -w "$PWD" vm-win-builder "$@"
