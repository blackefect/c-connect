# Verbindungsmanager (Rust + Tauri)

SSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen verwalten – Neubau der
bisherigen Python/GTK-Version in Rust. Läuft unter **Linux, Windows und macOS**.

## Aufbau

| Teil | Technik |
|---|---|
| Kern (`src/`) | Rust: SSH/SFTP mit [russh](https://crates.io/crates/russh), Tresor, Sync, Export |
| Oberfläche (`ui/`) | HTML/CSS/JS in Tauri 2 (System-Webansicht), Terminal: xterm.js |
| RDP/VNC im Tab | eingebautes Modul `vm-remote` (`remote/`: [IronRDP](https://github.com/Devolutions/IronRDP), [vnc-rs](https://crates.io/crates/vnc-rs)) + guacamole-common-js |
| Web-Oberflächen | eingebettete Webansicht je Tab (Tauri Multi-Webview) |
| Zugangsdaten | Systemspeicher (GNOME-Schlüsselbund / Windows-Anmeldeinformationen / macOS-Schlüsselbund) oder eigener Tresor |

Dateiformate sind **kompatibel** mit der bisherigen Version: `connections.json`,
`settings.json`, eigene Themes, Symbole, Tresor (`tresor.vmvault`) und Export (`.vmexport`).

## Oberfläche

Angelehnt an Royal TSX unter macOS: keine eigene Titelleiste (Kopfleiste zum Verschieben,
Doppelklick maximiert, unter Linux Fensterknöpfe rechts wie in einer GTK-Kopfleiste, unter macOS die Ampel des Systems), Quellliste mit
farbigen Symbolkacheln, Fenstertabs, schlanke Linien-Symbole.

Unter **Windows** folgt die Oberfläche dem Fluent-Design von Windows 11: Segoe UI, eckige
Fensterknöpfe (Schließen rot), kleinere Rundungen, Eingabefelder mit Akzent-Unterstrich,
Auswahl im Baum mit Akzentstrich, Dialoge mit Titel links und abgesetzter Knopfleiste.
Zum Ansehen unter Linux: `VM_LOOK=windows verbindungsmanager`.

## Web-Oberflächen

Management-Oberflächen (Proxmox, Router, NAS …) öffnen sich als eigene Webansicht im Tab.
Anmeldedaten kommen ausschließlich aus dem **Passworttresor** (Zugänge), nicht aus der Verbindung:

* Im geöffneten Tab trägt das Schlüsselsymbol oben rechts einen beliebigen Zugang ins
  Anmeldeformular ein (auch bei zweistufiger Anmeldung: erst Benutzer, dann Passwort).
* Im Verbindungsdialog lässt sich ein Zugang für *Beim Öffnen automatisch ausfüllen* wählen
  (Feld `webCred`). Automatisch ausgefüllt wird nur auf der eingestellten Adresse, nie auf fremden Seiten.
* Zugänge von Ordnern werden für Web-Oberflächen nicht vererbt.

## RDP und VNC im Tab

RDP und VNC laufen ohne guacd, Docker oder sonstige Dienste: Der Installer bringt das kleine
Hilfsprogramm `vm-remote` mit (neben dem Hauptprogramm, z. B. `/usr/bin/vm-remote` bzw. im
Programmordner unter Windows). Es wird je Tab gestartet und beendet sich mit dem Tab.

* **RDP** über IronRDP: TLS und NLA (CredSSP/NTLM), Auflösung passt sich der Tab-Größe an
  (auf Retina-/HiDPI-Bildschirmen in echten Pixeln mit passender Windows-Skalierung, z. B. 200 %;
  das Bild wird immer ganz in den Tab eingepasst), Mauszeiger des Servers, Zwischenablage (Text) in beide Richtungen. Ohne hinterlegtes
  Passwort erscheint der Anmeldebildschirm des Servers (sofern er ohne NLA erlaubt ist).
* **VNC** über vnc-rs: VNC-Passwort, Tight/ZRLE/CopyRect, Zeiger und Zwischenablage.
* Text wird als Unicode übertragen und kommt damit unabhängig vom Tastaturlayout an;
  Tastenkürzel (Strg/Alt/Win + Taste) gehen als Scancode (Layout: deutsch, sonst je Verbindung).
* **Geschwindigkeit:** Die Oberfläche holt das Bild direkt per WebSocket vom Modul (nur
  127.0.0.1, Einmal-Token). Bildbereiche werden parallel kodiert, sich schnell ändernde Flächen
  als JPEG und nach kurzer Ruhe verlustfrei nachgeschärft. *Einstellungen › RDP-Darstellung*
  „Schnell“ (Standard) lässt Hintergrundbild, Animationen und Fensterinhalt beim Ziehen weg.
  Messwerte (Bilder/s, Datenrate, Verzögerung) stehen in `~/.cache/verbindungsmanager/vm-remote.log`.
* Nicht enthalten (dafür „In eigenem Fenster öffnen“): Ton, Laufwerke, Drucker, Smartcards,
  RD-Gateway.

`vm-remote` ist ein eigenes Cargo-Projekt unter `remote/`, weil IronRDP Vorabversionen von
Krypto-Bibliotheken festlegt, die sich nicht mit russh im Hauptprogramm vertragen.

Der SFTP-Dateibereich neben dem SSH-Terminal wird unter *Einstellungen › Verbindungen*
als Standard ein- und ausgeschaltet; je Verbindung lässt sich im Bearbeiten-Dialog „Immer öffnen“ oder „Nie öffnen“ festlegen (Feld `sftpPanel`). Änderungen wirken sofort auch auf offene SSH-Tabs.

Kopieren und Links im SSH-Terminal:

* **Kopieren:** Text markieren, dann Strg+C. Ohne Markierung bleibt Strg+C der Abbruch.
  Alternativ Strg+Umschalt+C, Strg+Einfg oder Rechtsklick › Kopieren. Unter
  *Einstellungen › Darstellung › Terminal* lässt sich „Markierten Text sofort kopieren“
  einschalten, wie in PuTTY.
* **Einfügen:** Strg+Umschalt+V oder Umschalt+Einfg. Unter Windows geht auch Strg+V, wie im
  Windows-Terminal. macOS nutzt Cmd+C und Cmd+V.
* **Links:** Web-Adressen (`http://`, `https://`, `www.`) werden erkannt, auch über
  Zeilenumbrüche hinweg, ebenso Links nach OSC 8. Strg+Klick (macOS: Cmd+Klick) öffnet sie im
  Standardbrowser. Per Rechtsklick lassen sie sich auch öffnen oder kopieren.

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

Ohne geerbten Zugang gelten wie bisher Benutzer und Passwort der Verbindung. Hat eine Verbindung ein eigenes
Passwort gespeichert, zeigt der Baum ein Schlüssel-Symbol und die Übersicht „Eigenes Passwort in
dieser Verbindung gespeichert“; bei geerbten Zugängen steht dort, welcher Zugang aus welchem Ordner greift. Die Zugänge
stehen in `connections.json` (Feld `credentials`, ohne Geheimnisse) und werden mit der
Sync-Datei geteilt; Passwort und Schlüssel liegen unter `cred:<id>` im Speicher für Zugangsdaten.

### Ende einer SSH-Verbindung

Endet eine SSH-Sitzung (Abmeldung, Abbruch, Fehler), zeigt der Tab den Grund und erklärt die
beiden Knöpfe: **Neu verbinden** (Enter) baut die Sitzung mit denselben Zugangsdaten wieder
auf – samt Dateibereich –, **Tab schließen** (Esc) schließt den Tab. RDP-, VNC- und externe
Tabs zeigen am Ende ebenso „Tab schließen“ und „Neu verbinden“.

### Automatische Sperre

Der eigene Tresor sperrt sich nach einer einstellbaren Zeit ohne Zugriff (Standard 15 Minuten,
„nie“ möglich). Einstellbar unter *Einstellungen › Zugangsdaten* oder direkt in der
Tresorverwaltung; dort steht auch, wann er sich voraussichtlich sperrt.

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
Rechnerspezifisch bleiben Terminal-Schriftart, SSH-Agent, Breite der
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

Für RDP/VNC im Tab zusätzlich das Hilfsprogramm bauen: `cd remote && cargo build`
(das Hauptprogramm findet es im Entwicklungsbetrieb unter `remote/target/`).

Installationspakete: `packaging/build-linux.sh` (deb, rpm, AppImage, Arch, Flatpak),
`packaging/build-windows.sh` (NSIS-Installer, unter Linux per Docker gebaut) und
`packaging/build-macos.sh` (universelle `.dmg` für Apple Silicon und Intel, nur auf einem Mac,
siehe *Signatur unter macOS*). Alle bauen `vm-remote` mit und legen es ins Paket.

Hochladen ins GitLab-Release: `packaging/upload-release.sh <Version> [Dateien]` – ohne
Dateiangabe alle Pakete dieser Version aus `dist/`. Token in `GITLAB_TOKEN` oder
`~/.config/gitlab-token`.

### Signatur unter Windows

`packaging/windows/make-cert.sh` legt einmalig ein selbstsigniertes Code-Signing-Zertifikat an
(`~/.config/verbindungsmanager-signing`, nicht im Repo). Ist es vorhanden, signiert
`build-windows.sh` Programm, `vm-remote.exe`, Deinstallationsprogramm und Setup (Authenticode,
SHA-256, mit Zeitstempel) und legt `Verbindungsmanager-Codesigning.cer` nach `dist/`.

Damit Windows den Herausgeber „Verbindungsmanager“ als vertrauenswürdig anzeigt, das
Zertifikat auf den Rechnern einspielen – per Gruppenrichtlinie oder als Administrator:

```powershell
certutil -addstore -f Root Verbindungsmanager-Codesigning.cer
certutil -addstore -f TrustedPublisher Verbindungsmanager-Codesigning.cer
```

Ohne eingespieltes Zertifikat bleibt die Signatur gültig, gilt aber als „unbekannter
Herausgeber“. SmartScreen kann bei aus dem Internet geladenen Dateien trotzdem warnen, bis
die Datei Reputation hat – das gilt seit 2024 auch für gekaufte (OV/EV-)Zertifikate.

### Signatur unter macOS

`packaging/macos/make-cert.sh` richtet einmalig die selbstsignierte Signatur ein: Es übernimmt
ein vorhandenes Zertifikat aus `~/.config/verbindungsmanager-signing` (z. B. das für Windows)
oder erzeugt ein neues und legt dort einen eigenen Schlüsselbund an (`macos-signing.keychain-db`).
`build-macos.sh` signiert dann App und `vm-remote` damit (Herausgeber „Verbindungsmanager“,
Hardened Runtime), auch ohne Bildschirmsitzung. Ohne Zertifikat wird ad-hoc signiert, mit
`VM_MAC_SIGN_ID` eine andere Identität (z. B. Apple „Developer ID“ samt Notarisierung).

Die selbstsignierte Signatur bleibt über Updates gleich: Der Schlüsselbund merkt sich „Immer
erlauben“, statt nach jedem Update erneut zu fragen. Gatekeeper warnt beim ersten Start
trotzdem, das verhindert nur ein Apple-Zertifikat mit Notarisierung. Einmalig Rechtsklick ›
Öffnen (bzw. *Systemeinstellungen › Datenschutz & Sicherheit › Trotzdem öffnen*) oder:

```sh
xattr -dr com.apple.quarantine /Applications/Verbindungsmanager.app
```

## Unterschiede je Betriebssystem

* **Zertifikate von Web-Oberflächen** (selbst signiert): Unter Linux fragt die App mit
  Fingerabdruck nach und merkt sich das Zertifikat je Verbindung. Unter Windows/macOS
  entscheidet die System-Webansicht.
* **RDP im eigenen Fenster:** Linux FreeRDP, Windows `mstsc`, macOS Microsoft Remote Desktop.
* **Optik:** Windows im Fluent-Stil, Linux im GTK-Stil, macOS mit Ampelknöpfen.
* **SSH-Agent:** Linux/macOS `$SSH_AUTH_SOCK` bzw. Bitwarden-Socket, Windows OpenSSH-Agent-Pipe.
* **SSH-Konfiguration:** SSH ist in Rust eingebaut; Einträge aus `~/.ssh/config`
  (z. B. ProxyJump) werden nicht ausgewertet. `~/.ssh/known_hosts` wird genutzt.
