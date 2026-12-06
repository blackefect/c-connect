#!/usr/bin/env bash
# Erzeugt ein selbstsigniertes Code-Signing-Zertifikat für die Windows-Pakete.
# Schlüssel und Zertifikat liegen außerhalb des Repos (Standard: ~/.config/verbindungsmanager-signing)
# und werden NICHT eingecheckt. Die .cer-Datei ist öffentlich und wird auf den Windows-Rechnern
# als vertrauenswürdig eingespielt (siehe README › Signatur unter Windows).
set -euo pipefail
DIR="${VM_SIGN_DIR:-$HOME/.config/verbindungsmanager-signing}"
NAME="${1:-Verbindungsmanager}"
mkdir -p "$DIR"; chmod 700 "$DIR"
if [[ -e "$DIR/codesign.key" ]]; then echo "Zertifikat existiert bereits: $DIR" >&2; exit 1; fi
umask 077
openssl req -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes \
  -keyout "$DIR/codesign.key" -out "$DIR/codesign.crt" -subj "/CN=$NAME/O=$NAME" \
  -addext "basicConstraints=critical,CA:FALSE" -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=critical,codeSigning" -addext "subjectKeyIdentifier=hash" 2>/dev/null
openssl x509 -in "$DIR/codesign.crt" -outform der -out "$DIR/Verbindungsmanager-Codesigning.cer"
chmod 644 "$DIR/codesign.crt" "$DIR/Verbindungsmanager-Codesigning.cer"
echo "Angelegt in $DIR:"
openssl x509 -in "$DIR/codesign.crt" -noout -subject -enddate -fingerprint -sha256
