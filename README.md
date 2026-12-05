# Verbindungsmanager (Rust + Tauri)

SSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen verwalten – Neubau der
bisherigen Python/GTK-Version in Rust. Läuft unter **Linux, Windows und macOS**.

## Aufbau

| Teil | Technik |
|---|---|
| Kern (`src/`) | Rust: SSH/SFTP mit [russh](https://crates.io/crates/russh), guacd-Brücke, Tresor, Export |
| Oberfläche (`ui/`) | HTML/CSS/JS in Tauri 2 (System-Webansicht), Terminal: xterm.js |
| RDP/VNC im Tab | guacd (Apache Guacamole) + guacamole-common-js |
| Web-Oberflächen | eingebettete Webansicht je Tab (Tauri Multi-Webview) |
| Zugangsdaten | Systemspeicher (GNOME-Schlüsselbund / Windows-Anmeldeinformationen / macOS-Schlüsselbund) oder eigener Tresor |

Dateiformate sind **kompatibel** mit der bisherigen Version: `connections.json`,
`settings.json`, eigene Themes, Symbole, Tresor (`tresor.vmvault`) und Export (`.vmexport`).

## Oberfläche

Angelehnt an Royal TSX unter macOS: keine eigene Titelleiste (Kopfleiste zum Verschieben,
Doppelklick maximiert, unter Linux/Windows Fensterknöpfe rechts wie in einer GTK-Kopfleiste, unter macOS die Ampel des Systems), Quellliste mit
farbigen Symbolkacheln, Fenstertabs, schlanke Linien-Symbole.

Der SFTP-Dateibereich neben dem SSH-Terminal wird unter *Einstellungen › Verbindungen*
als Standard ein- und ausgeschaltet; je Verbindung lässt sich im Bearbeiten-Dialog „Immer öffnen“ oder „Nie öffnen“ festlegen (Feld `sftpPanel`). Änderungen wirken sofort auch auf offene SSH-Tabs.

## Passworttresor

Der Schlüssel-Button in der Kopfleiste (oder **Strg+Umschalt+P**, Menü › *Passworttresor*)
öffnet die Tresorverwaltung: alle Verbindungen mit gespeichertem Passwort bzw. SSH-Schlüssel,
Suche, Passwort anzeigen (30 s), kopieren (Zwischenablage wird nach 45 s geleert), ändern,
hinterlegen und entfernen, dazu Einträge gelöschter Verbindungen aufräumen. Ist der eigene
Tresor gesperrt, wird zuerst das Masterpasswort abgefragt. Mit dem System-Schlüsselbund
funktioniert die Verwaltung ebenso; der Dialog bietet dann an, den eigenen Tresor einzurichten.

### Zugänge (Passwortmanager) und Vererbung

Im Passworttresor lassen sich unter *Zugänge* eigene Anmeldedaten anlegen (Name, Benutzer,
Domäne, Passwort, optional SSH-Schlüssel, Notiz). Ein Zugang wird ausgewählt

* **in einer Verbindung** (*Bearbeiten › Anmeldung › Zugangsdaten*) – oder
* **in einem Ordner** (*Zugangsdaten für enthaltene Verbindungen*): alle Verbindungen darunter,
  die „Vom Ordner erben“ eingestellt haben (Standard), melden sich damit an – auch in
  Unterordnern. Ein Unterordner kann „Keiner – Vererbung hier unterbrechen“ wählen, eine
  Verbindung „Eigene Angaben (nicht erben)“.

Ohne geerbten Zugang gelten wie bisher Benutzer und Passwort der Verbindung. Die Zugänge
stehen in `connections.json` (Feld `credentials`, ohne Geheimnisse) und werden mit der
Sync-Datei geteilt; Passwort und Schlüssel liegen unter `cred:<id>` im Speicher für Zugangsdaten.

### Ende einer SSH-Verbindung

Endet eine SSH-Sitzung (Abmeldung, Abbruch, Fehler), fragt der Tab nach: **Neu verbinden**
(Enter) oder **Tab schließen** (Esc).

## Synchronisation zwischen Rechnern

Unter *Einstellungen › Synchronisation* wird eine **Sync-Datei** (`.vmsync`) festgelegt, z. B.
in einem Nextcloud-, Dropbox-, OneDrive- oder Syncthing-Ordner:

1. Erster Rechner: *Neue Sync-Datei anlegen …* – der aktuelle Stand wird hineingeschrieben.
2. Weitere Rechner (Linux, Windows, macOS): *Vorhandene Sync-Datei laden …* – der bisherige
   lokale Stand wird vorher unter `sync-konflikte/` im Konfigurationsordner gesichert.

Danach wird die Datei **beim Start geladen** und **bei jeder Änderung automatisch
gespeichert** (Abgleich alle 3 Sekunden und beim Beenden). Änderungen anderer Rechner
erscheinen im laufenden Programm nach wenigen Sekunden. Ändern zwei Rechner gleichzeitig,
gewinnt die Sync-Datei; der lokale Stand landet als Kopie in `sync-konflikte/`.

Synchronisiert werden Verbindungen und Ordner, der eigene Tresor (weiterhin mit dem
Masterpasswort verschlüsselt), Themes, eigene Symbole und gemeinsame Einstellungen.
Rechnerspezifisch bleiben Terminal-Schriftart, guacd-Adresse, SSH-Agent, Breite der
Seitenleiste und RDP/VNC-Startwerte. Passwörter im System-Schlüsselbund werden **nicht**
synchronisiert – dafür den eigenen Tresor verwenden.

Die Sync-Datei lässt sich auch beim Start übergeben:
`verbindungsmanager --sync /pfad/verbindungsmanager.vmsync` (oder einfach den Pfad einer
`.vmsync`-Datei als Argument); sie wird dann für die folgenden Starts gemerkt.

## Bauen

Voraussetzungen: Rust (https://rustup.rs) und die Tauri-Systempakete
(https://tauri.app/start/prerequisites/). Unter Linux z. B. `webkit2gtk-4.1`.

```sh
./install.sh              # Linux: bauen und für den Benutzer installieren
cargo build --release     # nur bauen → target/release/verbindungsmanager
cargo test                # Unit-Tests (u. a. Kompatibilität zur Python-Version)
```

Installationspakete (.deb, .rpm, AppImage, .msi, .dmg) erzeugt die Tauri-CLI auf dem
jeweiligen Betriebssystem: `cargo install tauri-cli && cargo tauri build`.

## Unterschiede je Betriebssystem

* **Zertifikate von Web-Oberflächen** (selbst signiert): Unter Linux fragt die App mit
  Fingerabdruck nach und merkt sich das Zertifikat je Verbindung. Unter Windows/macOS
  entscheidet die System-Webansicht.
* **RDP im eigenen Fenster:** Linux FreeRDP, Windows `mstsc`, macOS Microsoft Remote Desktop.
* **SSH-Agent:** Linux/macOS `$SSH_AUTH_SOCK` bzw. Bitwarden-Socket, Windows OpenSSH-Agent-Pipe.
* **SSH-Konfiguration:** SSH ist in Rust eingebaut; Einträge aus `~/.ssh/config`
  (z. B. ProxyJump) werden nicht ausgewertet. `~/.ssh/known_hosts` wird genutzt.
