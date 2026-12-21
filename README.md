# C-Connect

[![Download](https://img.shields.io/badge/Download-neueste_Version-2ea44f?style=for-the-badge&logo=github)](https://github.com/blackefect/c-connect/releases/latest)

[![Pipeline](https://img.shields.io/github/actions/workflow/status/blackefect/c-connect/build.yml?branch=main&label=Pipeline)](https://github.com/blackefect/c-connect/actions/workflows/build.yml)
[![Version](https://img.shields.io/github/v/release/blackefect/c-connect?label=Version)](https://github.com/blackefect/c-connect/releases/latest)
[![Lizenz: MIT](https://img.shields.io/github/license/blackefect/c-connect?label=Lizenz)](LICENSE)

Verbindungsmanager für Admins: SSH mit SFTP, RDP und VNC im Tab, Web-Oberflächen, TeamViewer und lokale Shells in einem Fenster – mit Passworttresor und Sync-Datei. Für Linux, Windows und macOS (Apple Silicon), dazu Android-Tablets, gebaut mit Rust und Tauri 2. Bis Version 2.5 hieß das Programm „Verbindungsmanager“.

## Funktionen

- **SSH-Terminal** mit SFTP-Dateibereich daneben, Schlüssel erzeugen und auf den Server übertragen,
  SSH-Algorithmen je Verbindung, Befehlsgruppen und „System aktualisieren“, Eingabe in mehrere Tabs
- **RDP und VNC im Tab** ohne guacd oder Docker, mit Prüfung des Server-Zertifikats und
  Zwischenablage; alternativ im eigenen Fenster (mstsc, FreeRDP, Microsoft Remote Desktop)
- **Web-Oberflächen** (Proxmox, Router, NAS …) als Tab, Zugang auf Knopfdruck eintragen
- **Lokale Shell**, **TeamViewer** und **Schnellverbindung** ohne vorheriges Anlegen
- **Passworttresor** (eigener, verschlüsselter Tresor oder System-Schlüsselbund), Zugänge mit
  Vererbung über Ordner
- **[Bitwarden](docs/bitwarden.md)** als Desktop-Plugin für persönliche Logins und Passwortübernahme
- **Synchronisation** zwischen Rechnern über eine Datei in Nextcloud, Dropbox, OneDrive oder Syncthing
- **Mehrfacheingabe** in mehreren Terminal-Tabs zugleich, Suchfeld über Verbindungen, Tabs und Aktionen
- **Plugins** nach Bedarf: Passwortmanager, Befehle, Befehlspalette (Suchfeld), IPAM
  (Netze, VLANs, IP-Adressen, Netzscan) und SSH-Schlüssel (Schlüsselbibliothek, auf Server übertragen,
  bekannte Hosts) – installierte stehen als Symbol in der Kopfleiste
- Tabs in eigene Fenster ziehen, Terminal-Farbschema je Verbindung, Oberfläche im Stil des Systems

## Installation

Alle Pakete hängen am [neuesten Release](https://github.com/blackefect/c-connect/releases/latest):

| System | Datei | Installation |
|---|---|---|
| macOS (Apple Silicon) | `…_aarch64.dmg` | App in „Programme“ ziehen; beim ersten Start Rechtsklick › *Öffnen* (nicht notarisiert) |
| Windows 10/11 | `…_x64-setup.exe` | Installer starten; warnt SmartScreen, *Weitere Informationen › Trotzdem ausführen* |
| Debian, Ubuntu | `…_amd64.deb` | `sudo apt install ./<Datei>` |
| Fedora, openSUSE | `….x86_64.rpm` | `sudo dnf install ./<Datei>` bzw. `sudo zypper install ./<Datei>` |
| Arch, Manjaro | `….pkg.tar.zst` | `sudo pacman -U <Datei>` |
| Flatpak | `…_x86_64.flatpak` | `flatpak install --user ./<Datei>` |
| andere Linux | `…_amd64.AppImage` | `chmod +x <Datei>` und starten |
| Android (Tablets) | `…_android-arm64.apk` | Datei auf dem Tablet öffnen und *Installieren* erlauben (nicht aus dem Play Store) |

Den neuesten, noch nicht freigegebenen Stand gibt es als Vorabversion
[Entwicklungsstand](https://github.com/blackefect/c-connect/releases/tag/entwicklungsstand).

**Update vom „Verbindungsmanager“:** Verbindungen, Einstellungen und Passwörter bleiben erhalten. Die Linux-Pakete ersetzen das alte Paket; unter Windows und macOS das alte Programm nach dem Update von Hand entfernen.

## Verwendung

1. Mit **+** oben in der Seitenleiste eine Verbindung oder einen Ordner anlegen; Doppelklick verbindet.
2. **Strg+Umschalt+A** (macOS: Cmd+Umschalt+A) öffnet eine Schnellverbindung, z. B. `benutzer@host:22`.
3. Passwörter im **Passworttresor** (Strg+Umschalt+P) ablegen; ein Zugang am Ordner gilt für alle
   Verbindungen darin.
4. Mehrere Rechner: unter *Einstellungen › Synchronisation* eine Sync-Datei anlegen bzw. laden.

Mehr dazu:

- [Bedienung](docs/bedienung.md) – alle Funktionen im Detail
- [Aufbau, Daten und Sicherheit](docs/technik.md)
- [Bauen und veröffentlichen](docs/bauen.md) – Entwicklung, Pakete, Pipeline, Signatur

## Lizenz

MIT – siehe [LICENSE](LICENSE). Mitgelieferte Fremdkomponenten und ihre Lizenzen:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
