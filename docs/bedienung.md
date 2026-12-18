# Bedienung

Ausführliche Beschreibung der Funktionen von C-Connect. Aufbau, Datenablage und Sicherheit: [technik.md](technik.md).

## Oberfläche

Angelehnt an Royal TSX unter macOS: keine eigene Titelleiste (Kopfleiste zum Verschieben,
Doppelklick maximiert, unter Linux Fensterknöpfe rechts wie in einer GTK-Kopfleiste, unter macOS die Ampel des Systems), Quellliste mit
farbigen Symbolkacheln, Fenstertabs, schlanke Linien-Symbole.

Unter **macOS** wie aktuelle Mac-Programme: Die Seitenleiste schwebt als abgerundete Fläche im
Fenster (die Ampel sitzt in ihr), die Werkzeugleiste hat keine eigene Fläche, ihre Knöpfe stehen in
Kapseln (Plugins, Werkzeuge, Suchfeld) mit einfarbigen Symbolen, die Tabs bilden eine Segmentleiste.

Unter **Linux** wie ein aktuelles GNOME-Programm (libadwaita): flache Kopfleiste mit dem Titel links
neben dem Seitenleisten-Knopf, rahmenlose einfarbige Symbolknöpfe, Suchfeld und Auswahllisten wie unter GNOME, Seitenleiste
und Menüs mit grauer statt blauer Auswahl, Tableiste wie in GNOME-Programmen (Schließen rechts),
Einstellungen als Karten, Rückfragen mit großen Knöpfen nebeneinander, Schrift Adwaita Sans bzw.
Cantarell. Mit einem eigenen Theme kommen die Farben aus dem Theme, die Formen bleiben.

In der Kopfleiste stehen rechts neben dem Titel die Symbole der Plugins, dann die Werkzeuge des
aktiven Tabs – **Mehrfacheingabe** (in SSH-Tabs und lokalen Shells), **Dateibereich** (SSH),
**Anmeldedaten eintragen** (Web) – und das Menü, ganz rechts das **Suchfeld** (Plugin Befehlspalette).

**Mehrfacheingabe** (Strg+Umschalt+B oder das Tastatur-Symbol): Was in einem angehakten
Terminal-Tab getippt wird, geht auch an alle anderen angehakten Tabs (orange umrandet). Das Symbol
öffnet Schalter und Tab-Auswahl; solange die Mehrfacheingabe an ist, bleibt es (orange) sichtbar.
Sie startet immer ausgeschaltet.

Unter **Windows** folgt die Oberfläche dem Fluent-Design von Windows 11: Segoe UI, eckige
Fensterknöpfe (Schließen rot), kleinere Rundungen, Eingabefelder mit Akzent-Unterstrich,
Auswahl im Baum mit Akzentstrich, Dialoge mit Titel links und abgesetzter Knopfleiste.
Zum Ansehen unter Linux: `VM_LOOK=windows c-connect`.

## Plugins

Einzelne Funktionen lassen sich unter **Einstellungen › Plugins** (auch Menü › *Plugins verwalten*)
installieren und wieder entfernen. Installierte Plugins erscheinen als farbiges Symbol in der
**Plugin-Leiste** in der Kopfleiste rechts neben dem Titel (reicht der Platz nicht, ohne Beschriftung;
unter macOS und Linux ohne eigene Wahl nur die Symbole), die Befehlspalette als Suchfeld; ihre Tastenkürzel, Menüeinträge und Einstellungsseiten
gibt es nur, solange sie installiert sind. Entfernen blendet ein Plugin nur aus – seine Daten
(Zugänge, Befehlsgruppen, IPAM, SSH-Schlüssel) bleiben erhalten und sind nach erneutem Installieren wieder da.

| Plugin | Symbol | Kürzel | Vorinstalliert |
|---|---|---|---|
| Passwortmanager | Passwörter (zeigt den Sperrzustand des eigenen Tresors) | Strg+Umschalt+P | ja |
| Befehle | Befehle (nur in SSH-Tabs und lokalen Shells aktiv) | – | ja |
| Befehlspalette | Suchfeld ganz rechts | Strg+Umschalt+K | nein |
| IPAM | IPAM | Strg+Umschalt+I | nein |
| SSH-Schlüssel | Schlüssel | Strg+Umschalt+S | nein |

Was es vor dem Plugin-Store schon gab, ist vorinstalliert, damit nach einem Update nichts fehlt.
Ohne Passwortmanager funktionieren gespeicherte Passwörter weiter, es fehlt nur die Verwaltung.
Rechtsklick auf ein Symbol: öffnen, Einstellungen, entfernen, Beschriftungen ein/aus; auf die
freie Leiste: Leiste ausblenden (wieder einblenden unter Einstellungen › Plugins). Die Auswahl
reist mit der Sync-Datei.

Plugins sind Teil des Programms: Es wird kein Code aus dem Netz geladen, „Installieren“ schaltet
eine eingebaute Funktion frei.

## Befehlspalette

Plugin **Befehlspalette**: das **Suchfeld** rechts in der Kopfleiste, **Strg+Umschalt+K** (macOS:
Cmd+Umschalt+K) setzt den Cursor hinein. Die Treffer klappen unter dem Feld auf – offene Tabs, alle Verbindungen (mit Ordnerpfad und Host) und Aktionen – neue
Verbindung, Schnellverbindung, Einstellungsseiten, Theme wechseln, Seitenleiste, Tab schließen
und die Aktionen installierter Plugins (z. B. „System aktualisieren“ und die Befehle der Gruppen
im aktiven SSH-Tab, IPAM öffnen). Die Suche ist unscharf: `w11` findet „win11“, mehrere Wörter
müssen alle passen (`server web`). Mit `>` am Anfang nur Aktionen, mit `@` nur Verbindungen.
Pfeiltasten wählen, Enter verbindet bzw. führt aus, Umschalt+Enter bearbeitet eine Verbindung,
Esc oder ein Klick daneben schließt. Ist das Suchfeld nicht zu sehen, öffnet das Kürzel die Suche
als Fenster in der Mitte.

## IPAM (Netze, VLANs, IP-Adressen)

Plugin **IPAM** (aus C-Connect Homelab übernommen): das Symbol *IPAM* in der Plugin-Leiste
(auch Strg+Umschalt+I oder Menü) öffnet den Tab „IPAM“. Unter Einstellungen › IPAM stehen die
Vorgaben für den Netzscan.

- **Netze** (IPv4 und IPv6) in CIDR-Schreibweise mit Name, Beschreibung, VLAN, Gateway, DNS,
  Domäne, Standort und DHCP-Bereich. Netze ordnen sich selbst als Baum: Das kleinste
  umschließende Netz ist das übergeordnete (z. B. 192.168.0.0/16 › 192.168.10.0/24).
  Netzrechner im Dialog (Maske, Bereich, Broadcast, nutzbare Adressen), **Aufteilen** in gleich
  große Unternetze, Auslastung als Balken.
- **Adressen** mit Status (belegt, reserviert, DHCP fest, inaktiv), Hostname, MAC und Beschreibung.
  Kleine IPv4-Netze (bis /22) zeigen jede Adresse als Liste oder **Karte**, größere Netze und IPv6
  die Einträge mit zusammengefassten freien Lücken. **Nächste freie** überspringt Gateway und
  DHCP-Bereich.
- **VLANs** (ID 1–4094, Name, Beschreibung) mit den zugeordneten Netzen.
- **Netzscan** (bis 4096 Adressen, z. B. ein /20) ohne Administratorrechte: TCP-Versuche auf
  übliche Ports (eine Ablehnung zählt auch als „da“), optional zusätzlich `ping`; danach MAC aus der
  ARP-/Nachbartabelle und Namen per DNS/mDNS. Eingetragene Adressen bekommen „zuletzt gesehen“ und
  offene Ports; neue erscheinen grün umrandet und lassen sich einzeln oder alle übernehmen (oder
  automatisch, siehe Einstellungen). Ports, Wartezeit, Ping und Namensauflösung sind einstellbar.
- **Verbindungen:** Eine Adresse gehört zu den Verbindungen, deren Host die Adresse oder der
  Hostname ist (Namen werden per DNS aufgelöst) oder die ausdrücklich verknüpft sind. In der Liste
  ein Klick auf die Verbindung verbindet; per Rechtsklick lassen sich SSH-, RDP-, VNC-, Web- und
  SFTP-Verbindungen mit vorbelegtem Host anlegen. In der Übersicht einer Verbindung steht der
  IPAM-Eintrag (Klick: im IPAM zeigen), im Kontextmenü des Baums „Im IPAM zeigen“ bzw. „eintragen“.
- **Übersicht** mit Kennzahlen und Hinweisen: doppelte IPs und MACs, Adressen ohne Netz,
  Verbindungen mit IP-Adresse ohne Eintrag (mit Knopf zum Übernehmen bzw. Netz anlegen).
- **Suche** nach IP, Hostname, MAC, Beschreibung, Netz und VLAN; eine nicht eingetragene IP zeigt
  ihr Netz und lässt sich gleich eintragen.
- **CSV** exportieren (alle oder je Netz, Trennzeichen `;`) und importieren (Spalten werden an der
  Kopfzeile erkannt, deutsch oder englisch; fehlende /24- bzw. /64-Netze auf Wunsch anlegen).

Die IPAM-Daten stehen in `connections.json` unter `ipam` und reisen über Export und Sync-Datei mit –
auch wenn das Plugin nicht installiert ist (dann bleiben sie unberührt).

## SSH-Schlüssel verwalten

Plugin **SSH-Schlüssel**: das Symbol *Schlüssel* in der Plugin-Leiste (auch Strg+Umschalt+S oder
Menü) öffnet **Einstellungen › SSH-Schlüssel**. Links stehen alle Schlüssel, die C-Connect findet,
rechts die Angaben und Aktionen zum gewählten.

- **Bibliothek:** eigene Schlüssel, einmal angelegt und in beliebig vielen Verbindungen genutzt.
  **Neuer Schlüssel** erzeugt Ed25519 (empfohlen), ECDSA (P-256/-384/-521) oder RSA (2048–4096), auf
  Wunsch mit Passphrase; **Importieren** übernimmt eine Datei oder eingefügten Text (OpenSSH, PEM,
  PKCS#8). Bei einem Schlüssel mit Passphrase wählt man, ob sie bleibt (C-Connect fragt beim
  Verbinden) oder entfernt wird (der Speicher für Zugangsdaten ist selbst verschlüsselt). Je
  Schlüssel: Typ, Fingerabdruck (SHA-256), Kommentar, Passphrase festlegen/ändern/entfernen,
  öffentlichen Schlüssel kopieren, **Auf Server übertragen** (mehrere Verbindungen auf einmal, wie
  `ssh-copy-id`, danach auf Wunsch gleich zugewiesen), **Als Datei speichern** (Rechte 600, dazu `.pub`,
  optional mit Passphrase für die Datei) und die Liste **Verbindungen** mit Häkchen: angehakte
  melden sich mit diesem Schlüssel an. Schwache Schlüssel (RSA unter 2048 Bit, DSA) sind markiert.
- **Dateien in ~/.ssh:** die vorhandenen Schlüsseldateien – kopieren, übertragen, in die Bibliothek
  übernehmen oder Verbindungen zuweisen (Anmeldung „Schlüsseldatei“).
- **Eingebettet:** Schlüssel, die in einzelnen Verbindungen oder Zugängen stecken, nach Fingerabdruck
  zusammengefasst. **In die Bibliothek verschieben** macht daraus einen Bibliotheksschlüssel; alle
  Verbindungen mit diesem Schlüssel nutzen dann ihn.
- **SSH-Agent:** Schlüssel des System-Agenten und des Bitwarden-Agenten (kopieren, übertragen).
- **Bekannte Hosts:** die Einträge in `~/.ssh/known_hosts`. Die Suche nach Host oder IP (auch
  `host:port`) findet auch gehashte Einträge; Einträge lassen sich einzeln oder alle Treffer entfernen
  (die alte Fassung bleibt als `known_hosts.old`). Nötig, wenn ein Server neu aufgesetzt wurde und
  C-Connect vor einem geänderten Host-Schlüssel warnt. Schneller: Rechtsklick auf die Verbindung im
  Baum › *Host-Schlüssel vergessen …*.

Im Verbindungsdialog gibt es mit dem Plugin die Anmeldung **Aus der Schlüsselverwaltung** (Auswahl,
*Neu …*, *Importieren …*); *Erzeugen und übertragen …* legt den neuen Schlüssel dann in der Bibliothek
an. Die Übersicht einer Verbindung nennt den genutzten Schlüssel.

Die Liste der Schlüssel (Name, Typ, Fingerabdruck, öffentlicher Schlüssel) steht in `connections.json`
unter `sshKeys` und reist mit Export und Sync-Datei; die privaten Schlüssel liegen im Speicher für
Zugangsdaten (`key:lib:<id>`) – mit dem eigenen Tresor reisen sie verschlüsselt mit, mit dem
System-Schlüsselbund nicht (dann steht „Privater Schlüssel fehlt hier“). Verbindungen melden sich auch
ohne installiertes Plugin weiter mit ihrem Schlüssel an.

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

Im SSH-Tab (und in der lokalen Shell unter macOS/Linux) öffnet das Symbol **Befehle** in der
Plugin-Leiste (Plugin „Befehle“, vorinstalliert) ein Menü: **System aktualisieren** gibt den Update-Befehl im Terminal ein, als hätte man ihn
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
  stellt die Verbindung auf *Eingebettet* (mit Plugin SSH-Schlüssel: *Aus der Schlüsselverwaltung*)
  um und trägt den öffentlichen Schlüssel auf dem Server ein.
* Bei *Eingebettet*, *Aus der Schlüsselverwaltung*, *Schlüsseldatei* und *Bitwarden*: **Auf den Server übertragen …** – wie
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
  Wurde die Seite auf einen anderen Host umgeleitet, fragt auch das Schlüsselsymbol vorher nach.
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
* **Zertifikat:** Beim ersten Verbinden zeigt der Tab Aussteller und SHA-256-Fingerabdruck des
  Server-Zertifikats; *Vertrauen und verbinden* merkt es sich in der Verbindung. Ändert es sich
  später, warnt der Tab, bevor Zugangsdaten gesendet werden.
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

Das Symbol **Passwörter** in der Plugin-Leiste (Plugin „Passwortmanager“, vorinstalliert; auch
**Strg+Umschalt+P** oder Menü) öffnet die Tresorverwaltung: alle Verbindungen mit gespeichertem Passwort bzw. SSH-Schlüssel,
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

## Unterschiede je Betriebssystem

* **Zertifikate von Web-Oberflächen** (selbst signiert): Unter Linux und macOS fragt die App mit
  Fingerabdruck nach („Zertifikat prüfen“) und merkt sich das Zertifikat je Verbindung –
  nur in C-Connect, nicht im System-Schlüsselbund. Ändert es sich, warnt die App. Unter
  Windows entscheidet die System-Webansicht.
* **Zertifikate von RDP-Servern** (RDP im Tab): auf allen Systemen per Fingerabdruck wie oben.
* **RDP im eigenen Fenster:** Linux FreeRDP, Windows `mstsc`, macOS Microsoft Remote Desktop.
* **Optik:** Windows im Fluent-Stil, Linux im GNOME-Stil (libadwaita), macOS mit Ampelknöpfen,
  schwebender Seitenleiste und Werkzeugleiste aus Kapseln.
* **SSH-Agent:** Linux/macOS `$SSH_AUTH_SOCK` bzw. Bitwarden-Socket, Windows OpenSSH-Agent-Pipe.
* **Android und iPadOS (Tablets):** gleiche Oberfläche, an Touch angepasst (Android im Stil von
  Material 3, iPad wie macOS). Unter dem Terminal und unter RDP/VNC liegt eine Tastenleiste mit
  Esc, Tab, Strg, Alt, Pfeilen (RDP/VNC zusätzlich Win und Strg+Alt+Entf); Strg und Alt gelten
  für die nächste Taste, auch von der Bildschirmtastatur, das Tastatursymbol blendet sie ein.
  RDP/VNC mit dem Finger: Tippen = Klick, langes Drücken = Rechtsklick, Ziehen = Ziehen mit
  gedrückter Maustaste, zwei Finger: Tippen = Rechtsklick, Wischen = Mausrad. Verbinden durch
  doppeltes Tippen, Kontextmenü durch langes Drücken. Web-Oberflächen öffnen im Browser des
  Geräts; lokale Shell, TeamViewer, Sync-Datei und SSH-Agent gibt es dort nicht. Passwörter liegen
  im Schlüsselspeicher des Geräts (Android-Keystore bzw. iPadOS-Schlüsselbund) oder im Tresor.
  Verbindungen holt man am einfachsten per Export (`.vmexport`) vom Rechner und *Importieren*.
  Unter Android hält eine Benachrichtigung „… Verbindungen offen“ die Sitzungen am Leben, während
  die App im Hintergrund ist (sonst trennt Android die Verbindungen nach wenigen Sekunden); die
  Zurück-Taste schließt Dialoge und Menüs, beendet aber nicht die App.
* **SSH-Konfiguration:** SSH ist in Rust eingebaut; Einträge aus `~/.ssh/config`
  (z. B. ProxyJump) werden nicht ausgewertet. `~/.ssh/known_hosts` wird genutzt.
