# Bauen und veröffentlichen

## Voraussetzungen

Rust (https://rustup.rs), die Tauri-CLI (`cargo install tauri-cli --version "^2" --locked`) und die
Tauri-Systempakete (https://tauri.app/start/prerequisites/), unter Linux z. B. `webkit2gtk-4.1`,
unter macOS `xcode-select --install`.

## Entwickeln

```sh
cargo build                # Programm (Debug) → target/debug/c-connect
cargo test                 # Unit-Tests (u. a. Kompatibilität der Dateiformate)
cd remote && cargo build   # RDP/VNC-Modul vm-remote; der Debug-Build findet es unter remote/target/
./install.sh               # Linux: bauen und für den Benutzer installieren
```

Die Oberfläche (`ui/`) ist reines HTML/CSS/JS ohne Bundler und wird ins Programm eingebettet –
nach Änderungen neu bauen.

## Pakete bauen

| System | Skript | Ergebnis in `dist/` |
|---|---|---|
| Linux | `packaging/build-linux.sh [deb rpm appimage arch flatpak]` | deb, rpm, AppImage, Arch, Flatpak |
| Windows | `packaging/build-windows.sh` (unter Linux per Docker) oder `packaging/windows/ci-build.ps1` (unter Windows) | NSIS-Installer |
| macOS | `packaging/build-macos.sh` (nur auf einem Mac) | `.dmg` für Apple Silicon |
| Android | `packaging/build-android.sh [--upload]` (auf dem Mac oder Linux, Android-SDK und -NDK) | signierte `.apk` für arm64 (Tablets) |

Alle Skripte bauen `vm-remote` mit und legen es ins Paket (neben das Hauptprogramm, unter macOS
nach `Contents/MacOS`). Unter Android ist `vm-remote` eine Bibliothek (`libvm_remote.so`), die das
Hauptprogramm lädt – Apps dürfen dort keine eigenen Programme starten.

Android braucht ein JDK ab 17, das Android-SDK (Plattform 36+, Build-Tools, NDK) und die
Rust-Ziele `aarch64-linux-android` (`rustup target add …`). Das Android-Projekt liegt in
`gen/android` (erzeugt mit `cargo tauri android init`, danach angepasst: Manifest, MainActivity,
Vordergrunddienst `SessionService`). Signiert wird mit einem eigenen Schlüssel außerhalb des
Repos (`~/.config/verbindungsmanager-signing/android/keystore.properties`, anderer Ort über
`CC_ANDROID_KEYSTORE_PROPS`); ohne ihn bricht das Skript ab. Für Updates muss es immer derselbe
Schlüssel sein, sonst lässt Android die neue Version nicht über die alte installieren.

## Pipeline und Releases (GitHub Actions)

`.github/workflows/build.yml` läuft bei jedem Push auf `main`, bei Tags `v*`, bei Pull Requests
und von Hand (*Actions › Pakete bauen › Run workflow*):

| Stufe | Jobs |
|---|---|
| Build | Pakete auf den GitHub-Runnern: Linux (deb, rpm, AppImage), Arch, Flatpak, Windows. Das macOS-Paket baut der Mac selbst (siehe unten) |
| Test | `cargo test` für Programm und `vm-remote`, Syntaxprüfung der Oberfläche |
| Security | `cargo audit` (bekannte Lücken in Abhängigkeiten), Gitleaks (Geheimnisse in Code und Historie), CodeQL (statische Analyse für Rust, JavaScript und die Workflows; Ergebnisse unter *Security › Code scanning*) |
| Release | nur wenn Build, Test und Security grün sind (Arch und Flatpak dürfen scheitern) |

Build, Test und Security laufen parallel, um Zeit zu sparen; veröffentlicht wird erst, wenn alle
fertig und grün sind. Bei Pull Requests laufen nur Test und Security.

* **Push auf `main`:** alle Pakete an die Vorabversion
  [`entwicklungsstand`](https://github.com/blackefect/c-connect/releases/tag/entwicklungsstand) (wird bei jedem Lauf ersetzt).
* **Tag `v<Version>`:** Release `v<Version>` mit allen Paketen, als „Latest“ markiert. Der Text kommt
  aus `packaging/release-notes/v<Version>.md`, sonst automatisch aus den Commits. Das Tag muss zur
  Version in `Cargo.toml` passen.

Ablauf für ein Release:

1. Version erhöhen in `Cargo.toml`, `remote/Cargo.toml`, `tauri.conf.json`, `packaging/arch/PKGBUILD`
   und im Flatpak-`metainfo.xml` (neue `<release>`-Zeile), danach `cd remote && cargo update --offline -w`
   (sonst bricht der Build mit `--locked` ab). Beide `Cargo.lock` mitcommitten.
2. Release-Notizen in `packaging/release-notes/v<Version>.md` schreiben.
3. Committen, `git tag v<Version>` und Zweig samt Tag nach GitHub pushen.
4. Auf dem Mac: `git fetch --tags && git checkout v<Version>`, dann `CI=true packaging/build-macos.sh --upload`.
   Das hängt die `.dmg` an das Release (und legt es an, falls die Pipeline noch nicht fertig ist).
   Token dafür in `~/.config/github-token` (fein granuliert, Recht *Contents: Read and write*, `chmod 600`).
   Einzelne Dateien nachreichen: `packaging/upload-github.sh <Version> <Datei> …`.

## Signatur

Die Zertifikate liegen nie im Repo, sondern als Secrets unter *Settings › Secrets and variables ›
Actions*:

| Secret | Inhalt |
|---|---|
| `WIN_SIGN_PFX_B64`, `WIN_SIGN_PFX_PASS` | Windows-Zertifikat als PFX (Base64) und sein Passwort |

Fehlen sie, bleibt der Windows-Installer unsigniert. Die Mac-App signiert der Mac beim Bauen mit dem
Zertifikat aus seinem Schlüsselbund (siehe unten).

### Windows

`packaging/windows/make-cert.sh` legt einmalig ein selbstsigniertes Code-Signing-Zertifikat an
(`~/.config/verbindungsmanager-signing`, nicht im Repo). Damit signieren `build-windows.sh` bzw.
`ci-build.ps1` Programm, `vm-remote.exe`, Deinstallationsprogramm und Setup (Authenticode, SHA-256,
mit Zeitstempel).

Damit Windows den Herausgeber als vertrauenswürdig anzeigt, das Zertifikat auf den Rechnern
einspielen – per Gruppenrichtlinie oder als Administrator:

```powershell
certutil -addstore -f Root C-Connect-Codesigning.cer
certutil -addstore -f TrustedPublisher C-Connect-Codesigning.cer
```

Ohne eingespieltes Zertifikat bleibt die Signatur gültig, gilt aber als „unbekannter Herausgeber“.
SmartScreen kann bei aus dem Internet geladenen Dateien trotzdem warnen, bis die Datei Reputation
hat – das gilt auch für gekaufte (OV/EV-)Zertifikate.

### macOS

`packaging/macos/make-cert.sh` richtet einmalig die selbstsignierte Signatur ein: Es übernimmt ein
vorhandenes Zertifikat aus `~/.config/verbindungsmanager-signing` oder erzeugt ein neues und legt
dort einen eigenen Schlüsselbund an (`macos-signing.keychain-db`). `build-macos.sh` signiert dann
App und `vm-remote` damit (Hardened Runtime), auch ohne Bildschirmsitzung (`CI=true`). Ohne
Zertifikat wird ad hoc signiert, mit `VM_MAC_SIGN_ID` eine andere Identität (z. B. Apple
„Developer ID“ samt Notarisierung).

Die selbstsignierte Signatur bleibt über Updates gleich, daher merkt sich der Schlüsselbund
„Immer erlauben“. Gatekeeper warnt beim ersten Start trotzdem – das verhindert nur ein
Apple-Zertifikat mit Notarisierung.

## Lizenzhinweise

`THIRD-PARTY-NOTICES.md` nach Abhängigkeits-Updates neu erzeugen:
`python3 packaging/third-party-notices.py`.

### Android über GitHub Actions

Bei Versions-Tags kompiliert der Workflow **Android** die arm64-APK mit
`packaging/build-android.sh --unsigned`. Das Artefakt `android-unsigned` ist
kein installierbares Release. Vor der Veröffentlichung den Commit und die
SHA-256-Prüfsumme des Artefakts kontrollieren, die APK mit dem bisherigen
Android-Keystore lokal über `apksigner sign` signieren, mit
`apksigner verify --print-certs` prüfen und die signierte Datei mit
`packaging/upload-github.sh <Version> <APK>` anhängen.
