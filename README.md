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
