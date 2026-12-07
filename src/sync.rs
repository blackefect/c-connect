//! Sync-Datei: Verbindungen, gemeinsame Einstellungen, eigene Themes, Symbole und der
//! (verschlüsselte) Tresor in einer einzigen Datei – z. B. in einem Nextcloud-, Dropbox-,
//! OneDrive- oder Syncthing-Ordner, damit mehrere Rechner (Linux, Windows, macOS)
//! denselben Stand nutzen.
//!
//! Ablauf: Beim Start wird die Datei geladen. Danach prüft eine Schleife alle paar Sekunden,
//! ob sich lokal etwas geändert hat (→ Datei schreiben) oder ob ein anderer Rechner die Datei
//! geändert hat (→ übernehmen). Haben sich beide Seiten geändert, gewinnt die Datei; der lokale
//! Stand wird vorher als Konfliktkopie im Konfigurationsordner gesichert.
//!
//! Die lokalen Dateien (connections.json, settings.json, themes/, icons/, tresor.vmvault)
//! bleiben der Arbeitsstand des Programms – die Sync-Datei wird mit ihnen abgeglichen.

use crate::store;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const FORMAT: &str = "verbindungsmanager-sync";

/// Einstellungen, die je Rechner verschieden sein dürfen und deshalb nicht synchronisiert werden.
pub const LOCAL_KEYS: &[&str] = &[
    "syncFile", "guacd", "sshAgent", "terminalFont", "terminalFontFamily", "sidebarWidth",
    "sidebarShowDelay", "sidebarHideDelay", "sidebarAnimation",
    "rdpEmbedded", "vncEmbedded", "rdpFullscreen",
];

const ICON_EXT: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"];

pub enum Outcome {
    Nothing,
    Pushed,
    /// Änderungen eines anderen Rechners übernommen; ggf. mit Pfad der Konfliktkopie.
    Pulled { conflict: Option<PathBuf> },
}

pub struct Sync {
    pub path: Option<PathBuf>,
    /// Prüfsumme des zuletzt abgeglichenen Inhalts (lokal == Datei).
    last_hash: u64,
    /// Änderungszeit und Größe der Datei beim letzten Lesen/Schreiben.
    remote_stamp: Option<(SystemTime, u64)>,
    pub last_sync: Option<chrono::DateTime<chrono::Utc>>,
    pub last_error: Option<String>,
}

impl Sync {
    pub fn new(path: Option<PathBuf>) -> Self {
        let mut s = Self { path: None, last_hash: 0, remote_stamp: None, last_sync: None, last_error: None };
        s.set_path(path);
        s
    }

    /// Andere Datei verwenden (None = Synchronisation aus). Merkt sich den letzten
    /// Abgleich je Datei, damit Änderungen aus der Zeit, in der das Programm geschlossen
    /// war, richtig erkannt werden.
    pub fn set_path(&mut self, path: Option<PathBuf>) {
        self.path = path.filter(|p| !p.as_os_str().is_empty());
        self.remote_stamp = None;
        self.last_error = None;
        self.last_sync = None;
        self.last_hash = 0;
        if let Some(p) = &self.path {
            if let Ok(t) = std::fs::read_to_string(state_file()) {
                if let Ok(v) = serde_json::from_str::<Value>(&t) {
                    if v.get("file").and_then(|f| f.as_str()) == Some(&p.to_string_lossy()) {
                        self.last_hash = v.get("hash").and_then(|h| h.as_str())
                            .and_then(|h| u64::from_str_radix(h, 16).ok()).unwrap_or(0);
                    }
                }
            }
        }
    }

    fn remember(&mut self, hash: u64) {
        self.last_hash = hash;
        self.last_sync = Some(chrono::Utc::now());
        self.last_error = None;
        if let Some(p) = &self.path {
            let v = json!({"file": p.to_string_lossy(), "hash": format!("{hash:016x}")});
            let _ = std::fs::write(state_file(), serde_json::to_string_pretty(&v).unwrap());
        }
    }

    pub fn status(&self) -> Value {
        json!({
            "file": self.path,
            "active": self.path.is_some(),
            "exists": self.path.as_ref().map(|p| p.is_file()).unwrap_or(false),
            "lastSync": self.last_sync.map(|t| t.to_rfc3339()),
            "error": self.last_error,
        })
    }

    /// Einmal abgleichen. Fehler (Datei gerade nicht erreichbar, halb geschrieben …) werden
    /// gemerkt; der nächste Durchgang versucht es erneut.
    pub fn tick(&mut self) -> Result<Outcome, String> {
        let r = self.tick_inner();
        if let Err(e) = &r {
            self.last_error = Some(e.clone());
        }
        r
    }

    fn tick_inner(&mut self) -> Result<Outcome, String> {
        let Some(path) = self.path.clone() else { return Ok(Outcome::Nothing) };
        let local = local_content();
        let lh = hash(&local);
        let st = stamp(&path);
        if st.is_some() && st != self.remote_stamp {
            let remote = read_file(&path)?;
            self.remote_stamp = st;
            let rh = hash(&remote);
            if rh != self.last_hash {
                if rh == lh {
                    self.remember(lh);
                    return Ok(Outcome::Nothing);
                }
                // Lokal ebenfalls geändert (und nicht nur leer/neu)? Dann vorher sichern.
                let changed = if self.last_hash == 0 { has_connections(&local) } else { lh != self.last_hash };
                let conflict = if changed {
                    Some(backup(&local)?)
                } else {
                    None
                };
                apply(&remote)?;
                let after = hash(&local_content());
                self.remember(after);
                return Ok(Outcome::Pulled { conflict });
            }
        }
        if st.is_none() || lh != self.last_hash {
            write_file(&path, &local)?;
            self.remote_stamp = stamp(&path);
            self.remember(lh);
            return Ok(Outcome::Pushed);
        }
        Ok(Outcome::Nothing)
    }

    /// Vorhandene Datei übernehmen (Synchronisation einrichten mit „Öffnen“).
    pub fn adopt(&mut self, path: PathBuf) -> Result<Option<PathBuf>, String> {
        let remote = read_file(&path)?;
        let local = local_content();
        let conflict = if hash(&local) != hash(&remote) && has_connections(&local) { Some(backup(&local)?) } else { None };
        self.set_path(Some(path.clone()));
        apply(&remote)?;
        self.remote_stamp = stamp(&path);
        self.remember(hash(&local_content()));
        Ok(conflict)
    }

    /// Neue Datei mit dem lokalen Stand anlegen (Synchronisation einrichten mit „Neu“).
    pub fn create(&mut self, path: PathBuf) -> Result<(), String> {
        self.set_path(Some(path.clone()));
        let local = local_content();
        write_file(&path, &local)?;
        self.remote_stamp = stamp(&path);
        self.remember(hash(&local));
        Ok(())
    }
}

fn state_file() -> PathBuf {
    store::config_dir().join("sync-state.json")
}

fn stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

fn has_connections(content: &Value) -> bool {
    content.get("data").and_then(|d| d.get("children")).and_then(|c| c.as_array()).map(|a| !a.is_empty()).unwrap_or(false)
}

// --------------------------------------------------------------------------
// Inhalt lesen und schreiben
// --------------------------------------------------------------------------

pub fn shared_settings(s: &Value) -> Value {
    let mut out = Map::new();
    if let Some(o) = s.as_object() {
        for (k, v) in o {
            if !LOCAL_KEYS.contains(&k.as_str()) {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(out)
}

fn read_dir_files(dir: &Path, keep: impl Fn(&Path) -> bool) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten()
        .map(|e| e.path()).filter(|p| p.is_file() && keep(p)).collect();
    v.sort();
    v
}

fn is_icon(p: &Path) -> bool {
    p.extension().map(|x| ICON_EXT.contains(&x.to_string_lossy().to_lowercase().as_str())).unwrap_or(false)
}

fn is_theme(p: &Path) -> bool {
    p.extension().map(|x| x == "json").unwrap_or(false)
}

/// Der synchronisierte Inhalt des lokalen Arbeitsstands.
pub fn local_content() -> Value {
    let mut themes = Map::new();
    for p in read_dir_files(&store::themes_dir(), is_theme) {
        if let Some(v) = std::fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            themes.insert(p.file_stem().unwrap().to_string_lossy().to_string(), v);
        }
    }
    let mut icons = Map::new();
    for p in read_dir_files(&store::icons_dir(), is_icon) {
        if let Ok(b) = std::fs::read(&p) {
            icons.insert(p.file_name().unwrap().to_string_lossy().to_string(), json!(B64.encode(b)));
        }
    }
    let vault = std::fs::read_to_string(store::vault_file()).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .unwrap_or(Value::Null);
    json!({
        "data": store::load_data(),
        "settings": shared_settings(&store::load_settings()),
        "themes": themes,
        "icons": icons,
        "vault": vault,
    })
}

fn read_file(path: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("Sync-Datei nicht lesbar: {e}"))?;
    let v: Value = serde_json::from_str(&text)
        .map_err(|_| "Die Sync-Datei ist unvollständig oder kein gültiges JSON (wird evtl. gerade übertragen).".to_string())?;
    if v.get("format").and_then(|f| f.as_str()) != Some(FORMAT) {
        return Err("Das ist keine Sync-Datei von C-Connect.".into());
    }
    if v.get("data").and_then(|d| d.get("type")).and_then(|t| t.as_str()) != Some("folder") {
        return Err("Die Sync-Datei enthält keine gültigen Verbindungen.".into());
    }
    Ok(json!({
        "data": v["data"],
        "settings": shared_settings(v.get("settings").unwrap_or(&json!({}))),
        "themes": v.get("themes").cloned().filter(|t| t.is_object()).unwrap_or_else(|| json!({})),
        "icons": v.get("icons").cloned().filter(|t| t.is_object()).unwrap_or_else(|| json!({})),
        "vault": v.get("vault").cloned().unwrap_or(Value::Null),
    }))
}

fn file_bytes(content: &Value) -> Vec<u8> {
    let mut out = json!({
        "format": FORMAT, "version": 1,
        "savedAt": chrono::Utc::now().to_rfc3339(),
        "savedOn": std::env::consts::OS,
        "appVersion": env!("CARGO_PKG_VERSION"),
    });
    for k in ["data", "settings", "themes", "icons", "vault"] {
        out[k] = content[k].clone();
    }
    serde_json::to_string_pretty(&out).unwrap().into_bytes()
}

/// Atomar schreiben (Hilfsdatei im selben Ordner, dann umbenennen), damit Sync-Programme
/// nie eine halbe Datei verteilen. Die Datei ist nur für den eigenen Benutzer lesbar.
fn write_file(path: &Path, content: &Value) -> Result<(), String> {
    let name = path.file_name().ok_or("Ungültiger Dateiname für die Sync-Datei.")?.to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    store::write_private(&tmp, &file_bytes(content)).map_err(|e| format!("Sync-Datei nicht schreibbar: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Sync-Datei nicht schreibbar: {e}")
    })
}

fn safe_name(name: &str) -> Option<String> {
    let n = Path::new(name).file_name()?.to_string_lossy().to_string();
    if n.is_empty() || n.starts_with('.') { None } else { Some(n) }
}

/// Inhalt der Sync-Datei in den lokalen Arbeitsstand übernehmen.
fn apply(content: &Value) -> Result<(), String> {
    store::save_data(&content["data"])?;

    // Einstellungen: gemeinsame aus der Datei, rechnerspezifische bleiben
    let mut settings = content["settings"].clone();
    let local = store::load_settings();
    for k in LOCAL_KEYS {
        if let Some(v) = local.get(*k) {
            settings[*k] = v.clone();
        }
    }
    store::save_settings(&settings)?;

    // Themes und Symbole spiegeln (auch Löschungen)
    let themes = content["themes"].as_object().cloned().unwrap_or_default();
    std::fs::create_dir_all(store::themes_dir()).map_err(|e| e.to_string())?;
    let mut keep = Vec::new();
    for (stem, theme) in &themes {
        let Some(stem) = safe_name(stem) else { continue };
        let p = store::themes_dir().join(format!("{stem}.json"));
        let text = serde_json::to_string_pretty(theme).unwrap();
        if std::fs::read_to_string(&p).ok().as_deref() != Some(text.as_str()) {
            std::fs::write(&p, text).map_err(|e| e.to_string())?;
        }
        keep.push(p);
    }
    for p in read_dir_files(&store::themes_dir(), is_theme) {
        if !keep.contains(&p) {
            let _ = std::fs::remove_file(p);
        }
    }

    let icons = content["icons"].as_object().cloned().unwrap_or_default();
    std::fs::create_dir_all(store::icons_dir()).map_err(|e| e.to_string())?;
    let mut keep = Vec::new();
    for (name, b64) in &icons {
        let Some(name) = safe_name(name) else { continue };
        let p = store::icons_dir().join(&name);
        if !is_icon(&p) {
            continue;
        }
        if let Some(bytes) = b64.as_str().and_then(|s| B64.decode(s).ok()) {
            if std::fs::read(&p).ok().as_deref() != Some(bytes.as_slice()) {
                std::fs::write(&p, bytes).map_err(|e| e.to_string())?;
            }
            keep.push(p);
        }
    }
    for p in read_dir_files(&store::icons_dir(), is_icon) {
        if !keep.contains(&p) {
            let _ = std::fs::remove_file(p);
        }
    }

    // Tresor (bleibt verschlüsselt, Format wie tresor.vmvault)
    if content["vault"].is_object() {
        let text = serde_json::to_string_pretty(&content["vault"]).unwrap();
        let tmp = store::vault_file().with_extension("tmp");
        store::write_private(&tmp, text.as_bytes())?;
        std::fs::rename(&tmp, store::vault_file()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Lokalen Stand vor dem Überschreiben sichern.
fn backup(local: &Value) -> Result<PathBuf, String> {
    let dir = store::config_dir().join("sync-konflikte");
    let p = dir.join(format!("lokal-{}.vmsync", chrono::Local::now().format("%Y-%m-%d_%H-%M-%S")));
    store::write_private(&p, &file_bytes(local))?;
    Ok(p)
}

// --------------------------------------------------------------------------
// Prüfsumme (stabil über Programmversionen hinweg: FNV-1a über sortiertes JSON)
// --------------------------------------------------------------------------

fn canon(v: &Value, out: &mut String) {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            out.push('{');
            for k in keys {
                out.push_str(&serde_json::to_string(k).unwrap());
                out.push(':');
                canon(&m[k], out);
                out.push(',');
            }
            out.push('}');
        }
        Value::Array(a) => {
            out.push('[');
            for x in a {
                canon(x, out);
                out.push(',');
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}

pub fn hash(v: &Value) -> u64 {
    let mut s = String::new();
    canon(v, &mut s);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h.max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_ignores_key_order() {
        let a: Value = serde_json::from_str(r#"{"a":1,"b":{"x":[1,2],"y":"z"}}"#).unwrap();
        let b: Value = serde_json::from_str(r#"{"b":{"y":"z","x":[1,2]},"a":1}"#).unwrap();
        assert_eq!(hash(&a), hash(&b));
        assert_ne!(hash(&a), hash(&json!({"a": 2})));
    }

    #[test]
    fn local_keys_stay_local() {
        let s = json!({"theme": "dark", "guacd": "1.2.3.4:4822", "syncFile": "/x"});
        assert_eq!(shared_settings(&s), json!({"theme": "dark"}));
    }
}
