#!/usr/bin/env bash
# Signiert eine Windows-Datei (Authenticode) – wird von cargo tauri als signCommand aufgerufen
# (Programm, Deinstallationsprogramm und Setup). Zeitstempel, falls ein Zeitstempeldienst erreichbar ist.
set -euo pipefail
f="$(readlink -f "$1")"
DIR="${VM_SIGN_DIR:-$HOME/.config/verbindungsmanager-signing}"
here="$(dirname "$(readlink -f "$0")")"
args=(sign -certs "$DIR/codesign.crt" -key "$DIR/codesign.key" -h sha256
      -n "Verbindungsmanager" -i "http://172.20.40.20/root/verbindungsmanager" -in "$f" -out "$f.signed")
rm -f "$f.signed"
if ! "$here/in-docker.sh" osslsigncode "${args[@]}" -ts http://timestamp.digicert.com >/dev/null 2>&1; then
  echo "Zeitstempeldienst nicht erreichbar – signiere ohne Zeitstempel" >&2
  rm -f "$f.signed"; "$here/in-docker.sh" osslsigncode "${args[@]}" >/dev/null
fi
mv -f "$f.signed" "$f"
echo "signiert: $(basename "$f")"
