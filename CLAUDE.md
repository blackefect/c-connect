# C-Connect (Rust/Tauri 2) – Hinweise für Claude Code

Der Nutzer schreibt Deutsch; Antworten, Oberflächentexte, Kommentare und Commit-Nachrichten
ebenfalls auf Deutsch.

## Worum es geht
C-Connect (bis 2.5 „Verbindungsmanager“) im Stil von Royal TSX: SSH-Terminal mit SFTP-Bereich, RDP und VNC im Tab,
TeamViewer, Web-Oberflächen, lokale Shell, Schnellverbindung, Tresor oder System-Schlüsselbund, Sync-Datei. Neubau einer älteren
Python/GTK-Version; beide teilen die Konfiguration (`~/.config/verbindungsmanager` unter Linux).
Funktionsumfang und Bedienung: README.md.

Name seit 2.6.0: **C-Connect** (Programm `c-connect`, `C-Connect.app`, Pakete `c-connect`,
Dateien `C-Connect_<Ver>_…`). Absichtlich beim alten Namen bleiben – nicht „aufräumen“:
Konfigurations- und Cache-Ordner `verbindungsmanager`, App-Kennung `de.local.verbindungsmanager`
(auch Flatpak-ID), `APP_SCHEMA` im Schlüsselbund, Format-Kennungen (`verbindungsmanager-sync`,
`-vault`, `-export`), Dateiendungen `.vm*`, Signaturordner `~/.config/verbindungsmanager-signing`
samt `Verbindungsmanager-Codesigning.cer` darin.
Sonst gingen Verbindungen, Passwörter oder Signatur-Freigaben verloren.

## Aufbau
- `src/` – Rust-Kern (Tauri-Befehle in `lib.rs`, `main.rs` startet nur `c_connect_lib::run()` – die
  Bibliothek ist zugleich die App unter Android/iPadOS; `ssh.rs`, `sftp.rs`, `guac.rs` = RDP/VNC-Anbindung,
  `secrets.rs` = Schlüsselbund/Tresor, `store.rs` = Konfiguration, `sync.rs`, `external.rs`, `web.rs`,
  `shell.rs` = lokale Shell über portable-pty, nutzt die SSH-Ereignisse und `ssh_input/_resize/_close`,
  `ipam.rs` = Netzscan des Plugins IPAM, `sshkeys.rs` = Schlüssel und known_hosts des Plugins SSH-Schlüssel)
- `ui/` – Oberfläche in reinem HTML/JS (kein Bundler), wird **in das Programm eingebettet** –
  nach UI-Änderungen neu bauen.
- `remote/` – Hilfsprogramm `vm-remote` (RDP über IronRDP, VNC), eigener Cargo-Workspace,
  spricht das Guacamole-Protokoll über stdin/stdout bzw. einen lokalen WebSocket (127.0.0.1,
  Einmal-Token). Muss neben dem Hauptprogramm liegen; im Bundle über Tauris `externalBin`
  (`binaries/vm-remote-<Zieltriple>`), unter macOS in `Contents/MacOS`.
  Getrennter Workspace, weil IronRDP Vorabversionen von picky/pkcs1 pinnt, die mit russh kollidieren.
- `packaging/` – Build-Skripte je System (siehe unten), Release-Notizen, `third-party-notices.py`
  (erzeugt `THIRD-PARTY-NOTICES.md`). Pipeline: `.github/workflows/build.yml`.
- `docs/` – ausführliche Doku (Bedienung, Technik/Sicherheit, Bauen); README.md bleibt kurz.

## Git und Releases
- **Nur noch GitHub** (seit 2026-12-15, Wunsch des Nutzers): Code, Releases und Pakete. Das frühere
  selbst gehostete GitLab wird nicht mehr genutzt – nichts mehr dorthin pushen oder hochladen.
- Öffentlich auf GitHub: `git@github.com:blackefect/c-connect.git` (Remote `origin`), MIT-Lizenz.
  Pushen auf GitHub nur aus der Shell des Nutzers (Schlüssel `~/.ssh/github`).
- Einziger Branch: **`main`** (seit 2026-12-15; bis dahin `sync-und-tresor`, von dort wurden die Releases
  bis einschließlich 2.8.1 getaggt – der Branch ist gelöscht, sein Stand steckt vollständig in `main`).
  Der frühere GitLab-Remote ist entfernt; `origin` zeigt seit 2026-12-15 auf GitHub.
- Version steht in `Cargo.toml`, `remote/Cargo.toml`, `tauri.conf.json`, `packaging/arch/PKGBUILD`
  und `packaging/flatpak/de.local.*.metainfo.xml` – beim Erhöhen alle anpassen.
  Danach `cd remote && cargo update --offline -w`, sonst steht in `remote/Cargo.lock` noch die alte
  Version, und die Build-Skripte (bauen `vm-remote` mit `--locked`) brechen ab („cannot update the
  lock file … because --locked was passed“) – so bei 2.7.1 passiert. Beide Lock-Dateien mitcommitten.
- Commits enden mit `Co-Authored-By: Claude …`; nur committen/pushen, wenn der Nutzer es will.
- Release: Notizen nach `packaging/release-notes/v<Version>.md`, Tag `v<Version>` pushen – die Pipeline
  baut alle Pakete und legt das Release an. Nach Abhängigkeits-Updates
  `python3 packaging/third-party-notices.py` laufen lassen.

## Builds auf GitHub (`.github/workflows/build.yml`)
- Stufen (laufen parallel, veröffentlicht wird nur, wenn alle grün sind):
  **Build** – Pakete auf den GitHub-Runnern: Linux
  deb/rpm/AppImage (`build-linux.sh`, Ubuntu 22.04), Arch (Container, verpackt das Linux-Programm),
  Flatpak (Container gnome-49), Windows (`packaging/windows/ci-build.ps1`, nativ);
  **Test** – `cargo test` beider Workspaces, `node --check` für `ui/*.js`;
  **Security** – `cargo audit` beider Workspaces (begründete Ausnahmen in `remote/.cargo/audit.toml`),
  Gitleaks über die ganze Historie (Ausnahmen in `.gitleaks.toml`), CodeQL für Rust, JavaScript und
  Actions (`ui/vendor` ausgenommen; Ergebnisse unter Security › Code scanning);
  **Release**.
- **macOS baut nicht die Pipeline, sondern der Mac** (seit 2026-12-15, Wunsch des Nutzers – so ist die App
  mit dem eigenen Mac-Zertifikat signiert): `CI=true packaging/build-macos.sh --upload` hängt die .dmg per
  `packaging/upload-github.sh` an das Release v<Version> (legt es an, falls die Pipeline noch nicht fertig
  ist; die Pipeline lädt dann per `--clobber` dazu). Token in `~/.config/github-token` (fein granuliert,
  Contents: Read and write, chmod 600) – nie ins Repo, nie in den Chat. `entwicklungsstand` hat kein .dmg.
- Push auf `main` (außer reinen .md-Änderungen) und „Run workflow“: alle Pakete an die Vorabversion
  `entwicklungsstand` (Release samt Tag wird bei jedem Lauf ersetzt). Pull Requests: nur Test und Security.
- Tag `v<Version>` pushen → zusätzlich GitHub-Release mit allen Paketen; Text aus
  `packaging/release-notes/v<Version>.md`, sonst automatisch. Der Tag muss zur Version in Cargo.toml passen.
  Arch oder Flatpak dürfen scheitern, ohne das Release aufzuhalten; Linux, Windows, Test und
  Security nicht.
- Signatur über Repository-Secrets (optional): `WIN_SIGN_PFX_B64`/`WIN_SIGN_PFX_PASS` (Windows-Zertifikat
  vom Linux-Rechner als PFX). Ohne: Windows unsigniert.
- Laufstatus ohne Anmeldung: `https://api.github.com/repos/blackefect/c-connect/actions/runs`.
- README: Download-Knopf und Badges zeigen auf `releases/latest` – das ist nur das neueste *fertige*
  Release (Tag), nicht `entwicklungsstand`.

## Bauen
| Plattform | Skript | Ergebnis in `dist/` |
|---|---|---|
| Linux (auf dem Linux-Rechner) | `packaging/build-linux.sh` | deb, rpm, AppImage, Arch, Flatpak |
| Windows (unter Linux per Docker) | `packaging/build-windows.sh` | signierter NSIS-Installer + `.cer` |
| macOS (nur auf einem Mac) | `packaging/build-macos.sh [--upload]` | `C-Connect_<Ver>_aarch64.dmg` |
| Android (auf dem Mac) | `packaging/build-android.sh [--upload]` | `C-Connect_<Ver>_android-arm64.apk` |

Entwicklung: `cargo build`, `cargo test`, `cd remote && cargo build` (das Hauptprogramm findet
`vm-remote` im Debug-Build unter `remote/target/`).

## Linux und Windows – Stand und Arbeit von einem anderen Gerät
Gebaut wird beides auf einem Linux-Rechner; Windows per Cross-Compile, einen Windows-Rechner
braucht es nicht. Stand 2026-12-07 (Manjaro, Rust 1.100.1, tauri-cli 2.13.0, Docker 29,
Flatpak 1.18): Linux-Build (alle fünf
Formate, mit Flatpak) ~20 Min., Windows-Build ~5 Min.

Voraussetzungen auf einem neuen Linux-Gerät:
- Rust über rustup, `cargo install tauri-cli --version "^2" --locked`, Tauri-Systempakete
  (`webkit2gtk-4.1`, `gtk3` …). `.deb`/`.rpm`/AppImage baut Tauri selbst (kein `rpmbuild` nötig);
  das Arch-Paket braucht `makepkg` (nur auf Arch/Manjaro – woanders `build-linux.sh deb rpm appimage flatpak`).
- Flatpak: Flathub-Remote (`--user`), `org.flatpak.Builder` (wird statt `flatpak-builder`
  genutzt, wenn das fehlt), GNOME-SDK 49 und `org.freedesktop.Sdk.Extension.rust-stable`;
  `--install-deps-from=flathub` holt fehlende selbst. Build-Ordner liegt unter `packaging/flatpak/.flatpak-builder` (nicht im Repo).
- Windows: Docker (Nutzer in der Gruppe `docker`). Das Skript baut das Image `vm-win-builder`
  selbst und installiert `cargo-xwin` nach `~/.cache/vm-xwin`; Rust kommt aus dem Home des Hosts.
  **Falle:** `packaging/windows/in-docker.sh` reicht nur `$HOME` und `/data` in den Container
  durch – das Repo muss unter einem der beiden liegen. Unter 12 GB RAM nimmt das Skript
  weniger Jobs und thin-LTO.
- **Nicht im Repo, von Hand mitnehmen** (sicher kopieren, z. B. per scp – nie committen):
  `~/.config/verbindungsmanager-signing/` (`codesign.key`, `codesign.crt`,
  `Verbindungsmanager-Codesigning.cer`) für die Windows-Signatur – ohne bleibt der Installer
  unsigniert, ein neues Zertifikat (`make-cert.sh`) hieße anderer Herausgeber für die Nutzer.
  Für die Pipeline dasselbe Zertifikat als Secret hinterlegen (siehe „Builds auf GitHub“).

Release-Ablauf (seit 2026-12-15 über die GitHub-Pipeline):
1. Version an allen fünf Stellen erhöhen (siehe „Git und Releases“), im metainfo eine
   `<release>`-Zeile ergänzen, `cd remote && cargo update --offline -w`.
   `cargo build && cargo test`, `cd remote && cargo build && cargo test`.
2. Release-Notizen `packaging/release-notes/v<Version>.md` (Stil wie v2.7.x: „Neu in …“,
   „Installation“ mit einer Zeile je System).
3. Commit auf `main`, Tag `v<Version>`, beides nach GitHub pushen.
4. Mac: `git fetch --tags && git checkout v<Version>`, `CI=true packaging/build-macos.sh --upload`
   und `packaging/build-android.sh --upload`, danach `git checkout main`.
5. Pipeline abwarten, dann prüfen: Am Release hängen dmg, exe, deb, rpm, AppImage, pkg.tar.zst
   und flatpak; `releases/latest` zeigt auf die neue Version.
Lokal bauen (`build-linux.sh`, danach `build-windows.sh` – nicht parallel, beide nutzen `target/`)
bleibt zum Testen möglich; die Windows-Ausgabe meldet für Setup, Programm und `vm-remote` je
„Signature verification: ok“.

Prüfen der Oberfläche ohne Bildschirm: Auf dem Linux-Rechner gibt es kein node/deno; JS lässt
sich mit `python3-gi` + WebKit2 4.1 (`Gtk.OffscreenWindow`) prüfen – `ui/index.html` mit
`<base href="file://…/ui/">` laden und vorher ein Ersatz-`window.__TAURI__` einsetzen
(`core.invoke` liefert für `load_state` Testdaten; Kanal-Klasse nicht `Channel` nennen,
kollidiert mit util.js). Fehler über `window.onerror` sammeln, Bilder per `get_snapshot`.

## macOS – Stand und offene Punkte
macOS-Zweige im Code: Ampelknöpfe per `TitleBarStyle::Overlay`, Schlüsselbund über `keyring` mit
`apple-native-keyring-store`, RDP extern über Microsoft Remote Desktop bzw. FreeRDP.

Stand 2026-12-07 (Mac mit Apple Silicon, Rust 1.100.1, tauri-cli 2.13.0), ab Version 2.5.3 mit macOS-Paket;
seit 2026-12-15 baut der Mac das macOS-Paket selbst und hängt es mit `--upload` an das GitHub-Release:
- Schritte 1–3 erledigt: `cargo build` ohne Fehler und Warnungen, `cargo test` grün, `remote/`
  baut; **keine macOS-spezifischen Code-Änderungen nötig**.
- `CI=true packaging/build-macos.sh` erzeugt `dist/C-Connect_<Ver>_aarch64.dmg`
  (~16 MB); beide Programme arm64, `vm-remote` in `Contents/MacOS`, Ad-hoc-Signatur gültig.
  Seit Dezember 2026 nur noch Apple Silicon (arm64); Intel-Macs werden nicht mehr gebaut.
- App startet aus dem Bundle; `~/Library/Application Support/…` wird erst beim ersten Speichern
  angelegt. Funktionsprüfung (Schritt 4) steht noch aus.
- Auf dem Mac ist keine Git-Identität eingerichtet; Commits bisher mit
  `git -c user.name=j -c user.email=git@git.local commit …` (wie die Commits vom Linux-Rechner).
- Web-Oberflächen sind native Kind-Webansichten und liegen immer über der HTML-Oberfläche:
  Alles, was darüber erscheinen soll (ausgeklappte Seitenleiste, Menüs), muss die Webansicht
  verkleinern oder ausblenden (`WebTab.rect()`, `overlayHooks`).
- RDP fordert die Desktopgröße in echten Pixeln an (Tab × devicePixelRatio, Windows-Skalierung
  = dpi/96) und passt das Bild per `display.scale()` ein; Breite muss gerade sein. Den Mauszeiger
  liefert der Server ebenfalls in Desktop-Pixeln: `GuacTab.applyCursor()` skaliert ihn mit dem
  Bildmaßstab und gibt ihn per `image-set(… 2x)` aus (Hotspot in CSS-Punkten).
- Ampelknöpfe senkrecht mittig in der Kopfleiste: `TRAFFIC_X/Y` in main.rs, gesetzt über
  `WindowBuilder::from_config` (nur macOS; Tauris `WindowBuilder` hat keine eigene Methode dafür).
  Gemessen: Knopfmitte = y − 2 pt. Platzhalter `.wc-native` (78 px) muss zur Breite passen.
- Startbildschirm (`#splash` in index.html, Logo inline als SVG): mindestens ~1,2 s ab Seitenstart,
  blendet nach `init()` aus (`hideSplash()`).
- Lokaler Build für einen bestimmten Stand: vorher `git fetch --tags && git checkout v<Version>`
  (beim ersten Versuch für 2.6.0 lief noch der alte Stand und baute die alte Version).

Ablauf auf dem Mac:
1. Voraussetzungen: `xcode-select --install`, Rust über rustup,
   `cargo install tauri-cli --version "^2" --locked`.
2. `cargo build` und `cargo test`, Kompilierfehler unter macOS beheben.
3. `packaging/build-macos.sh` (ohne Bildschirmsitzung, z. B. über SSH: `CI=true` setzen).
4. App starten und prüfen: Fenster/Ampel und Kopfleiste (Ziehen, Doppelklick), SSH-Terminal,
   SFTP, RDP/VNC im Tab (`vm-remote` im Bundle gefunden?), Passwort im Schlüsselbund speichern
   und wieder lesen, Tresor, Sync-Datei. Log von vm-remote: `~/.cache/verbindungsmanager/vm-remote.log`
   bzw. dem macOS-Cache-Verzeichnis, Konfiguration unter `~/Library/Application Support/`
   (über `dirs`) – tatsächliche Pfade prüfen und im README nachtragen.
5. Veröffentlichen: `CI=true packaging/build-macos.sh --upload` (auf dem Tag-Stand, siehe oben).
6. Erkenntnisse (Pfade, Eigenheiten, Fehlerbehebungen) hier in CLAUDE.md festhalten.

Signatur: selbstsigniert, nicht notarisiert (kein Apple-Entwicklerkonto). Auf dem Mac liegt seit
2026-12-07 ein eigenes Zertifikat „Verbindungsmanager“ (Name bleibt, SHA-1 3E7196F6B65E26F240136A67FD0DC82A97AF056B,
gültig bis 2036) in `~/.config/verbindungsmanager-signing` samt Schlüsselbund
`macos-signing.keychain-db` (angelegt mit `packaging/macos/make-cert.sh`); es ist ein anderes als
das Windows-Zertifikat auf dem Linux-Rechner – nicht durch Kopieren überschreiben, sonst ändert
sich die Signatur und Nutzer werden einmal erneut nach dem Schlüsselbund-Zugriff gefragt.
`build-macos.sh` nimmt den Schlüsselbund nur während des Builds in die Suchliste auf (Tauri ruft
`codesign` ohne `--keychain` auf). Mit echter Identität schaltet Tauri die Hardened Runtime ein;
die App läuft damit. Nutzer müssen die App beim ersten Start per Rechtsklick › Öffnen starten oder
`xattr -dr com.apple.quarantine /Applications/C-Connect.app` ausführen.

## Funktionen seit 2.7.0 – Eigenheiten
- Lokale Shell (`type: "shell"`, Felder `command`, `cwd`): `SshTab` mit `this.local`, Befehl
  `shell_open`. Plattformzweige in `shell.rs` per `cfg!()` (nicht `#[cfg]`), damit alles auf jedem
  System kompiliert. Unter Windows (ConPTY) endet das Lesen erst, wenn der Master freigegeben ist.
- Schlüssel übertragen: `key_push` → `ssh::push_key` meldet sich mit `keyMode: none` an und schickt
  `push_script()` an `sh` (nicht als Befehlszeile, damit die Login-Shell egal ist).
- Web-Cookies: `web_close` ist async (WebView2 hängt sonst beim Lesen der Cookies);
  `web::forget_cookies` schont Hosts anderer offener Web-Tabs, beim Start `clear_leftover_cookies`.
- Zertifikate unter macOS: wrys Navigations-Delegate kennt
  `webView:didReceiveAuthenticationChallenge:completionHandler:` nicht (WKWebView bricht bei
  selbst signierten Zertifikaten still ab). `web::mac_tls::install` fügt die Methode beim Start per
  `class_addMethod` in die Delegate-Klasse ein – muss vor dem ersten Web-Tab passieren, WebKit
  fragt die Methoden beim Zuweisen des Delegates ab. Zugelassen wird per SHA-256 je Host
  (`tlsCert` der Verbindung bzw. „Vertrauen“), sonst Ereignis `web-tls` wie unter Linux.
  Getestet mit lokalem HTTPS-Server (selbst signiert): neu → Abfrage, gemerkt → lädt still,
  geändert → Warnung, gültige Zertifikate → normale Prüfung.
- Seitenleiste über Web-Tabs (macOS, `webOverlap()` in sessions.js): Die native Webansicht liegt
  immer über der HTML-Oberfläche. Beim Ausklappen (`App.openSidebar()`) holt `WebTab.freeze()`
  per `web_snapshot` (WKWebView `takeSnapshotWithConfiguration`, JPEG, ~30 ms) ein Standbild als
  Hintergrund des Tabs und blendet die Ansicht aus; nach dem Einklappen `thaw()`. Den linken Rand
  überwacht statt eines freien Streifens `web_edge` (Thread, Mausposition alle 60 ms, nur wenn das
  Fenster den Fokus hat) → Ereignis `web-edge`. Linux/Windows noch wie vorher (Streifen, Seite
  rückt) – unter Wayland ist die globale Mausposition unsicher; `web_snapshot` meldet dort Fehler.
- Dateibereich je SSH-Tab ein/aus: Knopf `#files-btn`, Strg+Umschalt+F, `App.toggleFiles()`
  (ändert nicht `sftpPanel` der Verbindung).
- SSH-Algorithmen je Verbindung: Feld `sshAlgos` (`kex`, `hostKey`, `cipher`, `mac`, je Liste in
  Vorrang-Reihenfolge; fehlt die Kategorie = russh-Vorgabe). `ssh::preferred()` baut daraus
  `russh::Preferred` (KEX-Erweiterungen `ext-info-*`/`kex-strict-*` werden immer angehängt),
  `ssh_algorithms` liefert der Oberfläche Vorgabe und alle Namen. Gilt für SSH, SFTP und
  Schlüssel-Übertragen (alle über `ssh::connect`). Getestet gegen einen OpenSSH-Server im LAN.
  **Falle (in 2.7.6/2.7.7, behoben in 2.7.8):** `row(title, subtitle, …)` in dialogs.js legt das
  `.s`-Element nur bei einem nicht leeren Untertitel an. Ein `querySelector('.s')` danach liefert
  sonst `null`, der Fehler bricht asynchron aufgebaute Abschnitte still ab (hier blieb nur die
  Überschrift ohne Auswahl). Soll der Untertitel später gefüllt werden, einen Platzhalter übergeben.
- Mehrere Fenster (Tabs herauslösen): Hauptfenster `main` mit Oberfläche `ui`, weitere `win-N`
  mit `ui-N` (`create_window()` in main.rs; Rechte in capabilities/default.json per `win-*`/`ui-*`).
  Ereignisse an die Oberfläche nie mehr fest an „ui“: `emit_ui()` (alle Fenster) bzw.
  `emit_ui_of(webview)` (Fenster eines Web-Tabs). Ablauf: `Tabs.detach()` → `tab.handoff()`
  (SSH/Shell: `term_hold` puffert die Ausgabe im `ssh::Relay`, `termSnapshot()` sichert den
  xterm-Inhalt als Escape-Folgen) → `tab_detach` legt die Beschreibung ab und öffnet das Fenster →
  dort `take_handoff` → `Tabs.adopt()` (gleiche Tab-ID; `term_attach`, Web: `web_move` =
  `Webview::reparent`); im alten Fenster `tab.release()` (räumt auf, ohne die Sitzung zu beenden).
  Speichern meldet anderen Fenstern `state-changed` (→ `reloadFromBackend()`). Fenster schließen:
  `onCloseRequested` schließt die Tabs (braucht `core:window:allow-destroy`).
  Getestet (macOS) mit vorübergehendem Ablauf in der App: Shell und Web-Tab umgezogen, Inhalt,
  Farben, Ausgabe während des Umzugs, Eingabe danach; Schließen beendet die Shell, letztes Fenster
  beendet das Programm.
- Befehlsgruppen (`ui/commands.js`): `S.data.cmdGroups = [{id, name, update?, commands: [{id, name, cmd, confirm?}]}]`,
  an Verbindung oder Ordner `cmdGroups` (IDs); wirksam = eigene ∪ aller Ordner darüber
  (`cmdGroupsOf()`, `cmdInherited()`). Knopf `#cmd-btn` öffnet das Befehlsmenü (`Commands.menu()`,
  oben „System aktualisieren“); Befehle gehen per `ssh_input` ins Terminal, ohne Update-Befehl
  `AUTO_UPDATE` (läuft in `sh -c`, damit fish & Co. egal sind).
  Verwaltung = Einstellungsseite „Befehle“ (`cmdGroupsPage()`, `.page.flush`), speichert sofort per
  `commit()` (leere Befehle bleiben nur im Arbeitsstand). Zuweisungen dort als Mengen von Knoten
  (Ordner haben keine ID); eigene Zuweisungen, die schon über einen Ordner gelten, werden nicht
  gespeichert. Ordnerdialog: `children` beim Bearbeiten nicht mitspeichern (`Object.assign` in
  `App.edit()` würde sonst Änderungen aus der Verwaltung mit der alten Kopie überschreiben).
- Leerer SSH-Benutzer: `SshEvent::NeedLogin` → `loginBox()`, Antwort `login` = `{user, password}`;
  danach gilt der Benutzer für alle Versuche (OpenSSH trennt beim Benutzerwechsel in einer Sitzung).
- UI-Prüfung auf dem Mac: Swift-Skript mit `WKWebView` (Fenster nicht sichtbar), Ersatz-`__TAURI__`
  als `WKUserScript` zu Dokumentbeginn, `callAsyncJavaScript` für den Test, `takeSnapshot` mit
  `afterScreenUpdates`. Animationen per CSS abschalten – sonst bleiben Dialoge bei `opacity: 0`.
- Schnellverbindung: `quickConnectDialog()` in dialogs.js, Verbindungen mit `id: "adhoc-…"`,
  `adhoc: true`, nicht im Baum (außer *In der Seitenleiste speichern*).

## Android und iPadOS (Tablets) – Stand und Eigenheiten
Seit 2026-12-17 (Wunsch des Nutzers: nur Tablets, Android im Material-3-Stil, iPad wie macOS, mit RDP/VNC,
alles auf dem Mac gebaut). Android läuft (Emulator `cc-tablet`, Pixel Tablet, Android 16): SSH, SFTP,
VNC über die Bibliothek, Schlüsselspeicher, Import, Hoch-/Herunterladen geprüft; RDP nur der Fehlerweg
(kein RDP-Server auf dem Mac). iPadOS wartet auf Xcode (kostenlose Apple-ID, 7 Tage gültig, nur eigene Geräte).
- Code-Zweige über die cfg-Aliase von tauri-build: `#[cfg(desktop)]`/`#[cfg(mobile)]`. Nur am Desktop:
  Web-Tabs (`web.rs`, Kind-Webansichten), lokale Shell (`shell.rs`, portable-pty; mobil ein Ersatzmodul),
  weitere Fenster (`create_window`, `tab_detach`, `web_move`). Mobil baut `setup` das Fenster selbst
  (`WebviewWindowBuilder`, Label `ui`). Einträge in `generate_handler!` mit `#[cfg(...)]` davor.
- `vm-remote` mobil als Bibliothek (Apps dürfen keine Programme starten): `remote/src/lib.rs` mit
  C-Schnittstelle `vmr_start/port/disconnect/wait/free` (nur WebSocket-Weg), `guac.rs::lib_api` lädt sie
  per `dlopen` – Android `libvm_remote.so` aus `gen/android/app/src/main/jniLibs/arm64-v8a/` (legt
  `build-android.sh` hinein), iPadOS geplant als `Frameworks/VmRemote.framework`. Desktop unverändert
  als Hilfsprogramm. Zusammenlegen der Workspaces geht nicht (aes-gcm-/pkcs1-Vorabversionen).
- Schlüsselbund mobil über `keyring-core` (keyring v1 kennt iOS/Android nicht): iPadOS
  `apple-native-keyring-store` (protected), Android `android-native-keyring-store` (Keystore, braucht
  ndk-context – setzt Tauri). Android hat kein `HOME`: `setup` setzt es auf `app_data_dir`, damit
  `dirs`, `~/.ssh` und die Konfiguration funktionieren (`init_state()` läuft deshalb erst in `setup`).
- Dateiauswahl liefert Android `content://`, iPadOS teils `file://`: alle Befehle mit Nutzerpfad
  gehen über `files.rs` (tauri-plugin-fs, nur mobil registriert). Dateiname fürs Hochladen über
  `/proc/self/fd/<fd>` bzw. den letzten Teil der Adresse. Schlüsselmodi „Datei“ und „Bitwarden“ mobil
  ausgeblendet (Zugriff auf gewählte Dateien ist nicht dauerhaft).
- **Falle:** Android kappt ~5 s nach dem Wechsel in den Hintergrund alle TCP-Verbindungen der App
  (logcat: „Destroyed live tcp sockets for uids=…“) – schon die Dateiauswahl reicht. Abhilfe:
  Vordergrunddienst `SessionService.kt` (Typ specialUse, Benachrichtigung „n Verbindungen offen“),
  gesteuert über `SessionPlugin.kt` ← Rust-Plugin `cc-sessions`/Befehl `mobile_sessions` ←
  `Tabs.reportSessions()` (bei add/close). Wischt man die App weg, endet er (`stopWithTask`).
- Zurück-Taste (Android): `androidBack()` in app.js = Esc an `document.body`; beendet die App nicht.
- Oberfläche: Klassen `mobile` plus `look-android` bzw. `look-ios` **und** `look-macos` (iPad erbt den
  macOS-Block); Blöcke am Ende von style.css. Helfer in util.js: `isMobile()`, `isApple()`, `cmdKey()`,
  `connTypes()` (ohne Shell/TeamViewer, Web öffnet im Browser), `shownPath()` (Adressen nicht anzeigen).
  Kein Seitenleisten-Autohide, Tab-Schließen immer sichtbar, iPadOS: langes Drücken = `contextmenu`.
- Terminal: `termKeyBar()` (sessions.js) unter dem xterm. RDP/VNC: Guacamole verwirft Mausereignisse
  aus Touch – eigene Gesten `guacTouch()`, Tastenleiste `guacKeyBar()` (Strg/Alt/Win für die nächste
  Taste per `arm()`/`release()`), unsichtbares `textarea.guac-sink` für die Bildschirmtastatur
  (`kb.listenTo`). Android liefert für die Rücktaste kein Loslassen → nach jedem keyup im Feld gedrückte
  Nicht-Modifikatoren freigeben (`kb.pressed`). Bei offener Tastatur keine neue RDP-Desktopgröße.
- Android-Werkzeuge auf dem Mac (nicht über brew): JDK Temurin 21 in `~/Library/Java/JavaVirtualMachines`,
  SDK in `~/Library/Android/sdk` (cmdline-tools arm64, neues `android`-CLI mit `--no-metrics`, Pakete
  mit `/` statt `;`, z. B. `ndk/29.0.14206865`), NDK-Werkzeuge unter `darwin-x86_64` (läuft per Rosetta).
  `build-android.sh` setzt Linker/CC selbst. Projekt `gen/android` (Tauri-Vorlage, angepasst: Manifest
  ohne TV, nur Tablets, Klartext nur zu 127.0.0.1, `adjustResize`; MainActivity randlos mit Insets;
  `windowBackground` in der Oberflächenfarbe) – liegt im Repo, Build-Ausgaben ignoriert.
- Signatur Android: eigener Schlüssel `~/.config/verbindungsmanager-signing/android/c-connect-release.jks`
  + `keystore.properties` (nie ins Repo; SHA-256 07:42:0E:49:…:C7:88). Für Updates immer derselbe.
- Prüfen: `cargo check --target aarch64-linux-android` (Umgebung wie in build-android.sh). Im Emulator
  erreicht man den Mac über 10.0.2.2. Debug-APK (`cargo tauri android build --debug --apk --target
  aarch64`) erlaubt DevTools: `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`,
  dann CDP `Runtime.evaluate`; Release-APK nicht. Bildreste im Emulator (Kopfleisten-Symbole mitten im
  Bild) kommen von der Software-Grafik, nicht aus dem DOM.

## Plugins (Plugin-Store) – Eigenheiten
- Register `PLUGINS` in `ui/plugins.js` (Passwortmanager `vault`, Befehle `commands`, Befehlspalette
  `palette`, IPAM `ipam`, SSH-Schlüssel `sshkeys`); Zustand `S.settings.plugins = {id: bool}`
  (synchronisiert), fehlt ein Eintrag, gilt `default` – was es vor dem Store gab, ist vorinstalliert.
  Kein Nachladen von Code (CSP), „Installieren“ schaltet nur frei; Daten bleiben beim Entfernen.
- Installiert = Symbol in `#pluginbar` (im `#header` zwischen `#title-box` und `.tool-group`; passt die Leiste
  mit Beschriftungen nicht neben den Titel, setzt `Plugins.fit()` per ResizeObserver `.squeeze` = nur Symbole.
  Beobachtet werden Kopfleiste und Nachbarn, nicht der Titel – sonst ResizeObserver-Schleife), Kürzel Strg+Umschalt+`code` über
  `Plugins.shortcut()`, Menüeintrag, Einstellungsseite (`page`, eingereiht über `prefsPages()` in
  settings.js; `openPreferences(id)` einer nicht installierten Seite zeigt „Plugins“), Aktionen für
  die Palette (`actions()`). Zustand der Symbole über `look()`; nach Änderungen `Plugins.refreshBar()`
  (ersetzt die früheren Kopfleisten-Knöpfe `#vault-btn`, `#cmd-btn` – `updateVaultButton()`,
  `Broadcast.refresh()`, `Commands.refreshButtons()` rufen es auf). Beschriftungen: `Plugins.labelsOn()`
  (ohne Einstellung nur unter Windows an).
- Mehrfacheingabe ist seit 2.11 **kein Plugin** mehr (Wunsch des Nutzers): `#bc-btn` in `.tool-group`,
  sichtbar bei aktivem Terminal-Tab oder solange an (`App.updateBcBtn()`, aufgerufen von
  `Broadcast.refresh()` und `App.updateFilesBtn()`), Kürzel Strg+Umschalt+B fest in app.js, kein
  Abschnitt mehr in den Einstellungen. Ein alter Eintrag `plugins.broadcast` in settings.json wird ignoriert. `Plugins.apply()` nach Sync bzw.
  anderem Fenster; ruft für nicht installierte `uninstall()` (muss mehrfach aufrufbar sein).
- Neue Funktion als Plugin: Eintrag in `PLUGINS`, Einstiegspunkte mit `Plugins.on(id)` absichern.
- IPAM stammt aus C-Connect Homelab (`src/ipam.rs`, `ui/ipam.js`, Stile `.ipam-*`); `ipamOn()` =
  `Plugins.on('ipam')`. Daten `S.data.ipam`. Änderungen am Homelab-IPAM ggf. hierher übernehmen.
- Befehlspalette `ui/palette.js` (Strg+Umschalt+K; nicht Strg+K, das braucht die Shell), unscharfe Suche
  `cpMatch()`. Plugin mit `field: true` = kein Symbol, sondern Suchfeld `#search-box`/`#search-field` ganz
  rechts im `#header` (`Palette.bindField()`: Fokus/Klick/Tippen öffnet). Treffer als `.cp.cp-drop` unter
  dem Feld (ohne `modal-back`, Schließen per Esc/Klick daneben, Listener über AbortController); ist das
  Feld nicht sichtbar oder ein Dialog offen, wie früher als Fenster in der Mitte (`modal-back`).
- SSH-Schlüssel (`ui/sshkeys.js`, `src/sshkeys.rs`): Bibliothek `S.data.sshKeys` (öffentliche Angaben),
  privat unter `key:lib:<id>`; Verbindung `keyMode: 'library'` + `keyRef`. Die Anmeldung damit macht
  `ssh::load_creds`/`connect` – unabhängig vom Plugin. Neue Secret-Kennungen überall mitnehmen:
  `store_switch`, `export_config`, `import_file` (über `library_keys_of()` in main.rs), Waisen-Erkennung
  in vault.js (`known`), Import-Zusammenführung in dialogs.js – sonst gehen Schlüssel beim Wechsel
  Schlüsselbund ↔ Tresor verloren oder werden als „ohne Verbindung“ gelöscht. `keyRef` steht in den
  Ausschlusslisten des Verbindungsdialogs (sonst überlebt ein alter Verweis den Moduswechsel).
  Verwaltungsseite = Einstellungen › SSH-Schlüssel (`.page.flush`, Liste wie bei Befehle). Listen holen
  Knoten bei jedem Aufbau frisch (`sshKeyHosts()`), weil Dialoge und Sync Knoten ersetzen.
  Rechenintensives (RSA, bcrypt) läuft per `blocking()` in main.rs.
- UI-Prüfung: Kürzel im Test an `document.body` schicken, nicht an `document` (Kürzel-Handler ruft
  `e.target.closest`).

## Design-Vorgaben des Nutzers
- Look wie Royal TSX unter macOS: keine Fenster-Titelleiste, die Kopfleiste zieht das Fenster.
- macOS soll wie aktuelle Mac-Programme aussehen (seit 2.11, Block „macOS: näher am aktuellen macOS“
  am Ende von style.css, nur `:root.look-macos`): schwebende Seitenleiste (8 px Rand, Radius 16,
  `#side-head` 36 px hoch, damit Ampel und Knöpfe auf einer Linie liegen), Werkzeugleiste in der Farbe
  des Inhalts, Knopfgruppen als „Glas“-Kapseln (`--glass`), einfarbige Plugin-Symbole, Tabs als
  Segmentleiste. Der Ampel-Platzhalter `#wc-left` nur bei ausgeblendeter Seitenleiste.
- Linux soll wie ein aktuelles GNOME-Programm aussehen (seit 2.12, Block „Linux: wie ein aktuelles
  GNOME-Programm“ am Ende von style.css, nur `:root.look-linux`): Adwaita-Farben (nur Theme „System“),
  Kopfleiste 47 px flach, Titel links neben dem Seitenleisten-Knopf (Wunsch des Nutzers: nicht mittig,
  wirkte neben der breiten rechten Knopfgruppe versetzt), Symbolknöpfe 34 px/Radius 6, Suchfeld wie
  GtkSearchEntry, neutrale Auswahl (`--sel`) in Baum, Menüs, Suche, Listen; Tableiste wie AdwTabBar,
  Karten, Dialoge wie AdwDialog/AdwAlertDialog, `select` mit eigenem Pfeil. Grundelemente (`button`, `input` …) über
  `:where(:root.look-linux)`, damit Regeln einzelner Bausteine gleicher Spezifität weiter gewinnen.
  Unter macOS echte Ampelknöpfe; unter Linux **keine** Ampel, sondern Fensterknöpfe rechts im
  GTK-Stil; unter Windows Fluent-Stil (`:root.look-windows`, Test mit `VM_LOOK=windows`).
- Schlanke geometrische Icons, farbige Symbolkacheln im Baum.
- SFTP-Bereich neben SSH: Standard in den Einstellungen, je Verbindung überschreibbar.
- Terminal (Theme, Schrift, Größe, Zeilenhöhe, Cursor, Scrollback): Standard in den Einstellungen,
  je SSH-Verbindung überschreibbar (Felder `term*`, Liste `TERM_KEYS`/`termPrefs()` in `ui/util.js`).
- Seitenleiste „automatisch ausblenden“: Einblend-/Ausblendverzögerung und Animationsdauer
  einstellbar (`sidebarShowDelay`, `sidebarHideDelay`, `sidebarAnimation`, rechnerspezifisch).

## Testumgebung
Auf dem Linux-Rechner laufen Docker-Testserver (nur an 127.0.0.1 gebunden, von außen nicht
erreichbar): SSH 2222 (test/test), RDP 3390 (test/test), VNC 5901 (Passwort test1234).
Auf dem Mac eigene Testziele nutzen oder den Nutzer fragen.
