# Verbindungsmanager (Rust/Tauri 2) – Hinweise für Claude Code

Der Nutzer schreibt Deutsch; Antworten, Oberflächentexte, Kommentare und Commit-Nachrichten
ebenfalls auf Deutsch.

## Worum es geht
Verbindungsmanager im Stil von Royal TSX: SSH-Terminal mit SFTP-Bereich, RDP und VNC im Tab,
TeamViewer, Web-Oberflächen, Tresor oder System-Schlüsselbund, Sync-Datei. Neubau einer älteren
Python/GTK-Version; beide teilen die Konfiguration (`~/.config/verbindungsmanager` unter Linux).
Funktionsumfang und Bedienung: README.md.

## Aufbau
- `src/` – Rust-Kern (Tauri-Befehle in `main.rs`; `ssh.rs`, `sftp.rs`, `guac.rs` = RDP/VNC-Anbindung,
  `secrets.rs` = Schlüsselbund/Tresor, `store.rs` = Konfiguration, `sync.rs`, `external.rs`, `web.rs`)
- `ui/` – Oberfläche in reinem HTML/JS (kein Bundler), wird **in das Programm eingebettet** –
  nach UI-Änderungen neu bauen.
- `remote/` – Hilfsprogramm `vm-remote` (RDP über IronRDP, VNC), eigener Cargo-Workspace,
  spricht das Guacamole-Protokoll über stdin/stdout bzw. einen lokalen WebSocket (127.0.0.1,
  Einmal-Token). Muss neben dem Hauptprogramm liegen; im Bundle über Tauris `externalBin`
  (`binaries/vm-remote-<Zieltriple>`), unter macOS in `Contents/MacOS`.
  Getrennter Workspace, weil IronRDP Vorabversionen von picky/pkcs1 pinnt, die mit russh kollidieren.
- `packaging/` – Build- und Upload-Skripte (siehe unten). `.github/workflows/installer.yml` ist
  veraltet (kennt `vm-remote` nicht) und läuft auf dem GitLab nicht.

## Git und Releases
- Remote: selbst gehostetes GitLab `http://172.20.40.20/root/verbindungsmanager` (Projekt-ID 1),
  Push per SSH `git@172.20.40.20:root/verbindungsmanager.git`.
- Aktiver Branch: **`sync-und-tresor`** (noch nicht in `main` gemergt). Releases werden von dort getaggt (`v2.4.0` …).
- Version steht in `Cargo.toml`, `remote/Cargo.toml`, `tauri.conf.json`, `packaging/arch/PKGBUILD`
  und `packaging/flatpak/de.local.verbindungsmanager.metainfo.xml` – beim Erhöhen alle anpassen.
- Commits enden mit `Co-Authored-By: Claude …`; nur committen/pushen, wenn der Nutzer es will.
- Pakete hochladen und ans Release hängen: `packaging/upload-release.sh <Version> [Dateien]`
  (Token aus `GITLAB_TOKEN` oder `~/.config/gitlab-token`, nie ins Repo). Ein Link gleichen
  Namens wird ersetzt.

## Bauen
| Plattform | Skript | Ergebnis in `dist/` |
|---|---|---|
| Linux (auf dem Linux-Rechner) | `packaging/build-linux.sh` | deb, rpm, AppImage, Arch, Flatpak |
| Windows (unter Linux per Docker) | `packaging/build-windows.sh` | signierter NSIS-Installer + `.cer` |
| macOS (nur auf einem Mac) | `packaging/build-macos.sh [universal\|aarch64\|x86_64]` | `Verbindungsmanager_<Ver>_universal.dmg` |

Entwicklung: `cargo build`, `cargo test`, `cd remote && cargo build` (das Hauptprogramm findet
`vm-remote` im Debug-Build unter `remote/target/`).

## macOS – Stand und offene Punkte
Die macOS-Version wurde bisher **nie gebaut oder gestartet**; der Code hat aber macOS-Zweige
(Ampelknöpfe per `TitleBarStyle::Overlay`, Schlüsselbund über `keyring` mit
`apple-native-keyring-store`, RDP extern über Microsoft Remote Desktop bzw. FreeRDP).

Erste Sitzung auf dem Mac:
1. Voraussetzungen: `xcode-select --install`, Rust über rustup,
   `cargo install tauri-cli --version "^2" --locked`. SSH-Schlüssel für das GitLab und Token in
   `~/.config/gitlab-token` richtet der Nutzer ein.
2. `cargo build` und `cargo test`, Kompilierfehler unter macOS beheben.
3. `packaging/build-macos.sh` (ohne Bildschirmsitzung, z. B. über SSH: `CI=true` setzen).
4. App starten und prüfen: Fenster/Ampel und Kopfleiste (Ziehen, Doppelklick), SSH-Terminal,
   SFTP, RDP/VNC im Tab (`vm-remote` im Bundle gefunden?), Passwort im Schlüsselbund speichern
   und wieder lesen, Tresor, Sync-Datei. Log von vm-remote: `~/.cache/verbindungsmanager/vm-remote.log`
   bzw. dem macOS-Cache-Verzeichnis, Konfiguration unter `~/Library/Application Support/`
   (über `dirs`) – tatsächliche Pfade prüfen und im README nachtragen.
5. Hochladen: `packaging/upload-release.sh 2.4.0 dist/Verbindungsmanager_2.4.0_universal.dmg`.
   Die Release-Beschreibung von v2.4.0 sagt noch „macOS-Pakete … nicht enthalten“ – dann
   anpassen (GitLab-API `PUT /projects/1/releases/v2.4.0`, Feld `description`) und eine
   Installationszeile für macOS ergänzen.
6. Erkenntnisse (Pfade, Eigenheiten, Fehlerbehebungen) hier in CLAUDE.md festhalten.

Signatur: ohne Apple-Entwicklerkonto nur ad-hoc, nicht notarisiert. Nutzer müssen die App beim
ersten Start per Rechtsklick › Öffnen starten oder
`xattr -dr com.apple.quarantine /Applications/Verbindungsmanager.app` ausführen. Ad-hoc-Signaturen
ändern sich bei jedem Build; macOS fragt daher nach Updates ggf. erneut nach dem Schlüsselbund-Zugriff.

## Design-Vorgaben des Nutzers
- Look wie Royal TSX unter macOS: keine Fenster-Titelleiste, die Kopfleiste zieht das Fenster.
  Unter macOS echte Ampelknöpfe; unter Linux **keine** Ampel, sondern Fensterknöpfe rechts im
  GTK-Stil; unter Windows Fluent-Stil (`:root.look-windows`, Test mit `VM_LOOK=windows`).
- Schlanke geometrische Icons, farbige Symbolkacheln im Baum.
- SFTP-Bereich neben SSH: Standard in den Einstellungen, je Verbindung überschreibbar.

## Testumgebung
Auf dem Linux-Rechner laufen Docker-Testserver (nur an 127.0.0.1 gebunden, von außen nicht
erreichbar): SSH 2222 (test/test), RDP 3390 (test/test), VNC 5901 (Passwort test1234).
Auf dem Mac eigene Testziele nutzen oder den Nutzer fragen.
