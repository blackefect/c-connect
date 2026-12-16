# Aufbau, Daten und Sicherheit

## Aufbau

| Teil | Technik |
|---|---|
| Kern (`src/`) | Rust: SSH/SFTP mit [russh](https://crates.io/crates/russh), Tresor, Sync, Export |
| Oberfläche (`ui/`) | HTML/CSS/JS in Tauri 2 (System-Webansicht), Terminal: xterm.js |
| RDP/VNC im Tab | eingebautes Modul `vm-remote` (`remote/`: [IronRDP](https://github.com/Devolutions/IronRDP), [vnc-rs](https://crates.io/crates/vnc-rs)) + guacamole-common-js |
| Web-Oberflächen | eingebettete Webansicht je Tab (Tauri Multi-Webview) |
| Zugangsdaten | Systemspeicher (GNOME-Schlüsselbund / Windows-Anmeldeinformationen / macOS-Schlüsselbund) oder eigener Tresor |

`vm-remote` ist ein eigenes Cargo-Projekt unter `remote/`, weil IronRDP Vorabversionen von
Krypto-Bibliotheken festlegt, die sich nicht mit russh im Hauptprogramm vertragen.

Dateiformate sind **kompatibel** mit der bisherigen Version: `connections.json`,
`settings.json`, eigene Themes, Symbole, Tresor (`tresor.vmvault`) und Export (`.vmexport`).

**Plugins** (`ui/plugins.js`) sind eingebaute Module, die sich ein- und ausschalten lassen; es wird
kein Code nachgeladen. Welche installiert sind, steht in `settings.json` unter `plugins`
(`{"ipam": true, …}`; fehlt ein Eintrag, gilt die Vorgabe des Plugins). Ihre Daten liegen
unabhängig davon in `connections.json` (`cmdGroups`, `ipam`) bzw. im Tresor. Das IPAM stammt aus
C-Connect Homelab (`src/ipam.rs`, `ui/ipam.js`); der Netzscan nutzt TCP-Verbindungsversuche und
das `ping` des Systems, braucht also keine Administratorrechte.

**Neuer Name ab 2.6.0:** Programm `c-connect`, App `C-Connect.app`, Pakete `c-connect` bzw.
`C-Connect_<Version>_…`. Bewusst unverändert bleiben alles, woran gespeicherte Daten hängen:
Konfigurationsordner (`~/.config/verbindungsmanager`, unter macOS
`~/Library/Application Support/verbindungsmanager`, unter Windows `%APPDATA%\verbindungsmanager`),
Cache-Ordner, App-Kennung `de.local.verbindungsmanager`, Schlüsselbund-Einträge
(`de.local.Verbindungsmanager`), Dateiformate und -endungen (`.vmsync`, `.vmvault`, `.vmexport`)
sowie der Signaturordner `~/.config/verbindungsmanager-signing`. Verbindungen und Passwörter
bleiben also nach dem Update erhalten. Die Linux-Pakete ersetzen das alte Paket
`verbindungsmanager`; unter Windows und macOS das alte Programm „Verbindungsmanager“ nach dem
Update von Hand deinstallieren bzw. löschen.

## Sicherheit

* **SSH:** Host-Schlüssel werden gegen `~/.ssh/known_hosts` geprüft; neue Server fragt die App
  mit Fingerabdruck nach, geänderte Schlüssel lehnt sie mit Warnung ab.
* **RDP im Tab:** Das Server-Zertifikat wird vor der Anmeldung (NLA) per SHA-256-Fingerabdruck
  geprüft. Beim ersten Verbinden fragt die App nach und merkt sich den Fingerabdruck in der
  Verbindung (Feld `rdpCert`); ändert er sich, warnt sie deutlich, bevor Zugangsdaten gesendet werden.
* **Web-Oberflächen:** selbst signierte Zertifikate werden ebenso per Fingerabdruck bestätigt
  (Linux, macOS). Zugänge trägt die App nur auf der Adresse der Verbindung ein; leitet die Seite
  auf einen anderen Host um, fragt sie vorher nach.
* **Oberfläche:** strenge Content-Security-Policy (nur eigene Skripte, keine fremden Quellen,
  kein `eval`) – deshalb sind Plugins fest eingebaut statt nachladbar; Web-Oberflächen laufen in getrennten Webansichten ohne Zugriff auf die Befehle der App.
* **RDP/VNC-Modul:** spricht nur über 127.0.0.1 mit der Oberfläche, mit Einmal-Token je Tab.
* **Passwörter:** im System-Schlüsselbund oder im eigenen Tresor (mit Masterpasswort
  verschlüsselt, automatische Sperre); in `connections.json` stehen keine Geheimnisse.
