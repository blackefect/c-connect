#!/usr/bin/env bash
# Richtet die selbstsignierte Code-Signatur für die macOS-App ein.
#
# Nutzt dasselbe Zertifikat wie die Windows-Pakete (~/.config/verbindungsmanager-signing,
# codesign.key/codesign.crt): Liegt es dort schon (z. B. vom Linux-Rechner kopiert), wird es
# übernommen, sonst über packaging/windows/make-cert.sh neu erzeugt. Schlüssel und Zertifikat
# werden NICHT eingecheckt.
#
# Daraus entsteht ein eigener Schlüsselbund (macos-signing.keychain-db, Passwort in
# macos-keychain.pass), den packaging/build-macos.sh automatisch verwendet – ohne Rückfragen,
# auch über SSH.
#
# Was die Signatur bringt: gleichbleibender Herausgeber statt Ad-hoc-Signatur. Der Schlüsselbund
# merkt sich „Immer erlauben“ dadurch über Updates hinweg. Gatekeeper warnt beim ersten Start
# trotzdem (nur Apple-Zertifikate mit Notarisierung vermeiden das).
#
# Aufruf: packaging/macos/make-cert.sh [Name]     (Name nur beim Neuerzeugen, Standard: Verbindungsmanager)
# Hinweis: bewusst nur Bash-3.2-Mittel (Standard-Bash von macOS).
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$(uname -s)" == Darwin ]] || { echo "Dieses Skript läuft nur unter macOS." >&2; exit 1; }

DIR="${VM_SIGN_DIR:-$HOME/.config/verbindungsmanager-signing}"
KC="$DIR/macos-signing.keychain-db"
if [[ -e "$KC" ]]; then echo "Schlüsselbund existiert bereits: $KC" >&2; exit 1; fi

if [[ -r "$DIR/codesign.key" && -r "$DIR/codesign.crt" ]]; then
  echo "Vorhandenes Zertifikat wird übernommen: $DIR/codesign.crt"
else
  packaging/windows/make-cert.sh "${1:-Verbindungsmanager}"
fi
CN=$(openssl x509 -in "$DIR/codesign.crt" -noout -subject | sed -n 's/.*CN *= *\([^,/]*\).*/\1/p')

umask 077
KCPASS=$(openssl rand -hex 24)
P12PASS=$(openssl rand -hex 24)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
openssl pkcs12 -export -inkey "$DIR/codesign.key" -in "$DIR/codesign.crt" -name "$CN" \
  -out "$TMP/codesign.p12" -passout "pass:$P12PASS"

printf '%s' "$KCPASS" > "$DIR/macos-keychain.pass"
security create-keychain -p "$KCPASS" "$KC"
security set-keychain-settings "$KC"            # nicht automatisch sperren
security unlock-keychain -p "$KCPASS" "$KC"
security import "$TMP/codesign.p12" -k "$KC" -P "$P12PASS" -T /usr/bin/codesign >/dev/null
# codesign darf den Schlüssel ohne Rückfrage nutzen
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KCPASS" "$KC" >/dev/null

echo "Angelegt: $KC"
echo "Signaturidentität: $CN ($(openssl x509 -in "$DIR/codesign.crt" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :))"
openssl x509 -in "$DIR/codesign.crt" -noout -enddate
