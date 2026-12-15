# C-Connect (Rust + Tauri)

C-Connect (bis Version 2.5 „Verbindungsmanager“): SSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen sowie lokale Shells verwalten – Neubau der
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

## Oberfläche

Angelehnt an Royal TSX unter macOS: keine eigene Titelleiste (Kopfleiste zum Verschieben,
Doppelklick maximiert, unter Linux Fensterknöpfe rechts wie in einer GTK-Kopfleiste, unter macOS die Ampel des Systems), Quellliste mit
farbigen Symbolkacheln, Fenstertabs, schlanke Linien-Symbole.

Unter **Windows** folgt die Oberfläche dem Fluent-Design von Windows 11: Segoe UI, eckige
Fensterknöpfe (Schließen rot), kleinere Rundungen, Eingabefelder mit Akzent-Unterstrich,
Auswahl im Baum mit Akzentstrich, Dialoge mit Titel links und abgesetzter Knopfleiste.
Zum Ansehen unter Linux: `VM_LOOK=windows c-connect`.

## Tabs ziehen und in eigene Fenster lösen

Tabs lassen sich in der Leiste mit der Maus **umsortieren** (eine Linie zeigt die Einfügestelle).
Wird ein Tab **aus der Leiste gezogen** (deutlich darüber oder darunter bzw. aus dem Fenster),
öffnet er sich in einem **neuen Fenster** an der Stelle, wo er losgelassen wird:

* **SSH und lokale Shell** ziehen samt laufender Sitzung um – Verlauf, Farben und Cursor bleiben,
  Ausgaben während des Umzugs gehen nicht verloren; der Dateibereich bleibt verbunden.
* **SFTP** und **Web-Oberflächen** ziehen ebenfalls ohne neue Anmeldung bzw. ohne Neuladen um.
* **RDP/VNC** verbinden sich im neuen Fenster neu (der Server übernimmt die Sitzung).
* Tabs externer Programme (TeamViewer, RDP im eigenen Fenster) bleiben, wo sie sind.

Jedes Fenster hat die volle Oberfläche (Seitenleiste, eigene Tabs). Gespeicherte Änderungen
erscheinen sofort in allen Fenstern. Ein Fenster zu schließen beendet nur die Sitzungen seiner
Tabs; das Programm endet mit dem letzten Fenster.

## Schnellverbindung (ad hoc)

**Strg+Umschalt+A** (macOS: Cmd+Umschalt+A), Menü **+ › Schnellverbindung** oder Rechtsklick
im Baum: Protokoll wählen, Adresse eintippen, verbinden – ohne vorher eine Verbindung anzulegen.
Adressen wie `benutzer@host:port`, `[fe80::1]:22`, `DOMÄNE\benutzer@host` (RDP),
`https://host:8006` (Web) oder eine TeamViewer-ID. Optional ein Zugang aus dem Tresor; mit
*In der Seitenleiste speichern* wird daraus eine normale Verbindung im gewählten Ordner.
Protokoll und letzte Adresse je Protokoll merkt sich der Dialog.

## System aktualisieren und Befehlsgruppen

Im SSH-Tab (und in der lokalen Shell unter macOS/Linux) öffnet der Knopf **Befehle** oben rechts
ein Menü: **System aktualisieren** gibt den Update-Befehl im Terminal ein, als hätte man ihn
getippt (`sudo` fragt dort nach dem Passwort). Ohne eigenen Befehl wird die Paketverwaltung
erkannt (apt, dnf, yum, pacman, zypper, apk, Homebrew). Darunter stehen alle Befehle der Gruppen,
die dem Host zugewiesen sind.

Verwaltet werden die **Befehlsgruppen** zentral unter **Einstellungen › Befehle**: Gruppen
anlegen oder aus einer Vorlage übernehmen (Debian/Ubuntu, Fedora/RHEL, Arch, openSUSE, Alpine,
Docker, Systemzustand), je Gruppe beliebig viele Befehle (*Befehl hinzufügen*), je Befehl
optional *Vor dem Ausführen nachfragen*, ein Befehl je Gruppe kann der Update-Befehl sein.
Änderungen gelten sofort. Zugewiesen wird dort (Liste der Ordner und Hosts) oder im Dialog der
Verbindung bzw. des Ordners. Ein Ordner gibt seine Gruppen an alle Verbindungen darin weiter,
auch in Unterordnern; sie gelten zusätzlich zu den eigenen der Verbindung. Ist die
Mehrfacheingabe an, laufen die Befehle nach einer Rückfrage in allen angehakten Tabs – beim
Update jeder Host mit seinem eigenen Befehl. Die Gruppen liegen bei den Verbindungen und
wandern mit Sync-Datei und Export.

Ist bei einer SSH-Verbindung kein Benutzer eingetragen, fragt C-Connect beim Verbinden
Benutzer und Passwort zusammen ab.

## Lokale Shell

Verbindungsart **Lokale Shell**: ein Terminal auf diesem Rechner im Tab, mit derselben
Terminal-Darstellung wie SSH (je Verbindung einstellbar) und Mehrfacheingabe.

* macOS/Linux: die Login-Shell des Benutzers (`$SHELL -l`), Windows: PowerShell 7 (`pwsh`),
  sonst Windows PowerShell, sonst `cmd.exe`.
* Im Flatpak startet die Shell über `flatpak-spawn --host` auf dem System, nicht in der Sandbox.
* Optional ein eigenes Programm mit Argumenten (z. B. `wsl.exe`, `fish`, `htop`) und ein
  Startordner (Standard: Benutzerordner).

## SSH-Schlüssel erzeugen und übertragen

Im Verbindungsdialog (SSH/SFTP, Abschnitt *SSH-Schlüssel*):

* Bei Anmeldung *Keiner*: **Erzeugen und übertragen …** erzeugt einen Ed25519-Schlüssel,
  stellt die Verbindung auf *Eingebettet* um und trägt den öffentlichen Schlüssel auf dem Server ein.
* Bei *Eingebettet*, *Schlüsseldatei* und *Bitwarden*: **Auf den Server übertragen …** – wie
  `ssh-copy-id`. Nach *Neu erzeugen* bietet auch das Fenster mit dem öffentlichen Schlüssel das Übertragen an.
* Angemeldet wird dafür einmal per Agent bzw. Passwort (gespeichert, im Dialog eingegeben oder
  abgefragt). Der Schlüssel landet in `~/.ssh/authorized_keys` (Rechte 700/600, SELinux-Kontext
  wird angepasst), nur wenn er dort noch fehlt. Der Server braucht eine POSIX-Shell; bei
  Windows-Servern den Schlüssel von Hand eintragen.

## SSH-Algorithmen je Verbindung

Im Verbindungsdialog (SSH/SFTP, Abschnitt *SSH-Algorithmen*) lässt sich für jede der vier
Kategorien – Schlüsselaustausch (KEX), Host-Schlüssel, Verschlüsselung, Integrität (MAC) –
statt *Standard* eine **eigene Auswahl** treffen. Die Liste zeigt alle unterstützten Verfahren,
die Vorgaben zuerst; zusätzliche (z. B. `diffie-hellman-group14-sha1`, `aes128-cbc`,
`hmac-sha1` für ältere Switches oder NAS) sind mit *nicht Standard* markiert. Weiter oben
stehende Verfahren haben Vorrang. Unverschlüsselte Verfahren (`none`) werden nicht angeboten.
Findet sich kein gemeinsames Verfahren, nennt die Fehlermeldung, was der Server anbietet.
Gespeichert wird im Feld `sshAlgos` der Verbindung (nur Kategorien mit eigener Auswahl).

## Web-Oberflächen

Management-Oberflächen (Proxmox, Router, NAS …) öffnen sich als eigene Webansicht im Tab.
Anmeldedaten kommen ausschließlich aus dem **Passworttresor** (Zugänge), nicht aus der Verbindung:

* Im geöffneten Tab trägt das Schlüsselsymbol oben rechts einen beliebigen Zugang ins
  Anmeldeformular ein (auch bei zweistufiger Anmeldung: erst Benutzer, dann Passwort).
* Im Verbindungsdialog lässt sich ein Zugang für *Beim Öffnen automatisch ausfüllen* wählen
  (Feld `webCred`). Automatisch ausgefüllt wird nur auf der eingestellten Adresse, nie auf fremden Seiten.
* Zugänge von Ordnern werden für Web-Oberflächen nicht vererbt.
* **Cookies werden gelöscht:** Beim Schließen eines Web-Tabs löscht C-Connect die Cookies der
  Sitzung (man ist danach abgemeldet). Cookies von Seiten, die in einem anderen Web-Tab noch offen
  sind, bleiben, bis auch dieser geschlossen wird. Beim Programmstart werden Reste früherer
  Sitzungen (z. B. nach Absturz) entfernt.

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
Im offenen SSH-Tab blendet der Ordner-Knopf in der Kopfleiste (oder **Strg+Umschalt+F**, macOS
Cmd+Umschalt+F, bzw. das Kontextmenü des Terminals) den Dateibereich jederzeit aus und wieder ein –
nur für diesen Tab, die Einstellung der Verbindung bleibt.

## Terminal-Darstellung je Verbindung

Schriftart, Schriftgröße, Zeilenhöhe, Cursor (Form, Blinken) und Verlauf gelten allgemein unter
*Einstellungen › Darstellung › Terminal*. Jede SSH-Verbindung kann unter *Bearbeiten › Terminal*
eigene Werte festlegen – samt **Farbschema** (jedes eingebaute oder eigene Theme, z. B. rot für
Produktivsysteme). Leere Felder übernehmen die allgemeinen Werte; eine Vorschau zeigt das Ergebnis.
Gespeichert wird in der Verbindung (Felder `termTheme`, `termFontFamily`, `termFontSize`,
`termLineHeight`, `termCursor`, `termBlink`, `termScrollback`), die Werte wandern also mit Export
und Sync-Datei. Fehlt eine Schrift auf einem Rechner, nimmt das Terminal `monospace`.
Änderungen wirken sofort auf offene Tabs.

## Seitenleiste automatisch ausblenden

Unter *Einstellungen › Darstellung › Seitenleiste* lässt sich die Leiste automatisch ausblenden;
sie erscheint, wenn die Maus an den linken Fensterrand fährt. Einstellbar sind dort außerdem
**Einblenden nach** (Verweildauer am Rand, Standard 0 ms = sofort), **Ausblenden nach**
(wie lange sie nach dem Verlassen sichtbar bleibt, Standard 300 ms) und die **Dauer der
Animation** (Standard 240 ms, 0 = ohne).

Über Web-Tabs füllt die Seite unter macOS das ganze Fenster; die ausgeklappte Seitenleiste legt
sich darüber (währenddessen zeigt der Tab ein Standbild der Seite). Unter Linux und Windows bleibt
links ein schmaler Streifen für den Rand-Auslöser frei, und die Seite rückt neben die Leiste.

## Kopieren und Links im SSH-Terminal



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
  Verbindung „Eigene Angaben (nicht erben)“ oder **„Keine Zugangsdaten“**: Dann erbt sie nichts
  und speichert kein Passwort (ein vorhandenes wird beim Speichern gelöscht) – gedacht für SSH
  mit Schlüssel oder Agent. Verlangt der Server doch ein Passwort, fragt C-Connect beim Verbinden.

Ohne geerbten Zugang gelten wie bisher Benutzer und Passwort der Verbindung. Hat eine Verbindung ein eigenes
Passwort gespeichert, zeigt der Baum ein Schlüssel-Symbol und die Übersicht „Eigenes Passwort in
dieser Verbindung gespeichert“; bei geerbten Zugängen steht dort, welcher Zugang aus welchem Ordner greift. Die Zugänge
stehen in `connections.json` (Feld `credentials`, ohne Geheimnisse) und werden mit der
Sync-Datei geteilt; Passwort und Schlüssel liegen unter `cred:<id>` im Speicher für Zugangsdaten.

### Ende einer SSH-Verbindung

Endet eine SSH-Sitzung (Abmeldung, Abbruch, Fehler), zeigt der Tab den Grund und erklärt die
beiden Knöpfe: **Neu verbinden** (Enter) baut die Sitzung mit denselben Zugangsdaten wieder
auf – samt Dateibereich –, **Tab schließen** (Esc) schließt den Tab. RDP-, VNC- und externe
Tabs zeigen am Ende ebenso „Tab schließen“ und „Neu verbinden“, lokale Shells „Neu starten“.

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
Rechnerspezifisch bleiben Terminal-Schriftart, SSH-Agent, Breite und Zeiten der
Seitenleiste und RDP/VNC-Startwerte. Passwörter im System-Schlüsselbund werden **nicht**
synchronisiert – dafür den eigenen Tresor verwenden.

Die Sync-Datei lässt sich auch beim Start übergeben:
`c-connect --sync /pfad/c-connect.vmsync` (oder einfach den Pfad einer
`.vmsync`-Datei als Argument); sie wird dann für die folgenden Starts gemerkt.

## Bauen

Voraussetzungen: Rust (https://rustup.rs) und die Tauri-Systempakete
(https://tauri.app/start/prerequisites/). Unter Linux z. B. `webkit2gtk-4.1`.

```sh
./install.sh              # Linux: bauen und für den Benutzer installieren
cargo build --release     # nur bauen → target/release/c-connect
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
`~/.config/gitlab-token`. Auf dem Mac geht Bauen und Hochladen in einem Schritt:
`CI=true packaging/build-macos.sh universal --upload` (siehe *macOS: bauen und hochladen*).

### macOS: bauen und hochladen

Einmalig auf dem Mac:

```sh
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install tauri-cli --version "^2" --locked
git clone https://github.com/blackefect/c-connect.git && cd c-connect
git checkout sync-und-tresor
# GitLab-Token (Rechte: api) ablegen – nie ins Repo
printf '%s' 'TOKEN' > ~/.config/gitlab-token && chmod 600 ~/.config/gitlab-token
```

Je Version (das Tag `v<Version>` und das Release müssen auf GitLab bereits existieren,
sonst `--notes notizen.md` angeben, dann legt das Skript das Release an):

```sh
git pull && git checkout v<Version>
CI=true packaging/build-macos.sh universal --upload
```

Das Skript prüft vor dem Bauen, ob ein Token da ist, baut die universelle `.dmg`, prüft
Architekturen und Signatur und hängt `dist/C-Connect_<Version>_universal.dmg` an das Release
(ein gleichnamiger Link wird ersetzt).

### Signatur unter Windows

`packaging/windows/make-cert.sh` legt einmalig ein selbstsigniertes Code-Signing-Zertifikat an
(`~/.config/verbindungsmanager-signing`, nicht im Repo). Ist es vorhanden, signiert
`build-windows.sh` Programm, `vm-remote.exe`, Deinstallationsprogramm und Setup (Authenticode,
SHA-256, mit Zeitstempel) und legt `C-Connect-Codesigning.cer` nach `dist/`.

Damit Windows den Herausgeber als vertrauenswürdig anzeigt, das
Zertifikat auf den Rechnern einspielen – per Gruppenrichtlinie oder als Administrator:

```powershell
certutil -addstore -f Root C-Connect-Codesigning.cer
certutil -addstore -f TrustedPublisher C-Connect-Codesigning.cer
```

Ohne eingespieltes Zertifikat bleibt die Signatur gültig, gilt aber als „unbekannter
Herausgeber“. SmartScreen kann bei aus dem Internet geladenen Dateien trotzdem warnen, bis
die Datei Reputation hat – das gilt seit 2024 auch für gekaufte (OV/EV-)Zertifikate.

### Signatur unter macOS

`packaging/macos/make-cert.sh` richtet einmalig die selbstsignierte Signatur ein: Es übernimmt
ein vorhandenes Zertifikat aus `~/.config/verbindungsmanager-signing` (z. B. das für Windows)
oder erzeugt ein neues und legt dort einen eigenen Schlüsselbund an (`macos-signing.keychain-db`).
`build-macos.sh` signiert dann App und `vm-remote` damit (Herausgeber laut Zertifikat,
Hardened Runtime), auch ohne Bildschirmsitzung. Ohne Zertifikat wird ad-hoc signiert, mit
`VM_MAC_SIGN_ID` eine andere Identität (z. B. Apple „Developer ID“ samt Notarisierung).

Die selbstsignierte Signatur bleibt über Updates gleich: Der Schlüsselbund merkt sich „Immer
erlauben“, statt nach jedem Update erneut zu fragen. Gatekeeper warnt beim ersten Start
trotzdem, das verhindert nur ein Apple-Zertifikat mit Notarisierung. Einmalig Rechtsklick ›
Öffnen (bzw. *Systemeinstellungen › Datenschutz & Sicherheit › Trotzdem öffnen*) oder:

```sh
xattr -dr com.apple.quarantine /Applications/C-Connect.app
```

## Unterschiede je Betriebssystem

* **Zertifikate von Web-Oberflächen** (selbst signiert): Unter Linux und macOS fragt die App mit
  Fingerabdruck nach („Zertifikat prüfen“) und merkt sich das Zertifikat je Verbindung –
  nur in C-Connect, nicht im System-Schlüsselbund. Ändert es sich, warnt die App. Unter
  Windows entscheidet die System-Webansicht.
* **RDP im eigenen Fenster:** Linux FreeRDP, Windows `mstsc`, macOS Microsoft Remote Desktop.
* **Optik:** Windows im Fluent-Stil, Linux im GTK-Stil, macOS mit Ampelknöpfen.
* **SSH-Agent:** Linux/macOS `$SSH_AUTH_SOCK` bzw. Bitwarden-Socket, Windows OpenSSH-Agent-Pipe.
* **SSH-Konfiguration:** SSH ist in Rust eingebaut; Einträge aus `~/.ssh/config`
  (z. B. ProxyJump) werden nicht ausgewertet. `~/.ssh/known_hosts` wird genutzt.

## Lizenz

MIT – siehe [LICENSE](LICENSE). Quelltext: https://github.com/blackefect/c-connect
