//! Dateien: Verbindungen, Einstellungen, eigene Themes und Symbole, Export/Import.
//! Formate und Speicherorte sind kompatibel mit der bisherigen Version.

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Value, json};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Läuft das Programm als Flatpak?
pub fn in_flatpak() -> bool {
    std::path::Path::new("/.flatpak-info").exists()
}

pub fn config_dir() -> PathBuf {
    // Als Flatpak dieselben Daten wie die normale Installation nutzen
    // (freigegeben über --filesystem=xdg-config/verbindungsmanager:create)
    if in_flatpak() {
        if let Some(home) = dirs::home_dir() {
            return home.join(".config").join("verbindungsmanager");
        }
    }
    dirs::config_dir().unwrap_or_else(|| PathBuf::from(".")).join("verbindungsmanager")
}
pub fn connections_file() -> PathBuf {
    config_dir().join("connections.json")
}
pub fn settings_file() -> PathBuf {
    config_dir().join("settings.json")
}
pub fn themes_dir() -> PathBuf {
    config_dir().join("themes")
}
pub fn icons_dir() -> PathBuf {
    config_dir().join("icons")
}
pub fn vault_file() -> PathBuf {
    config_dir().join("tresor.vmvault")
}
pub fn data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("verbindungsmanager")
}
pub fn download_dir() -> PathBuf {
    dirs::download_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Downloads"))
}

/// Datei schreiben, die nur der eigene Benutzer lesen darf.
pub fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path).map_err(|e| e.to_string())?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn default_data() -> Value {
    json!({"type": "folder", "name": "Verbindungen", "children": []})
}

pub fn load_data() -> Value {
    match std::fs::read_to_string(connections_file()) {
        Ok(t) => match serde_json::from_str::<Value>(&t) {
            Ok(v) if v.get("type").and_then(|t| t.as_str()) == Some("folder") => v,
            _ => {
                eprintln!("connections.json unlesbar – starte leer");
                default_data()
            }
        },
        Err(_) => default_data(),
    }
}

pub fn save_data(data: &Value) -> Result<(), String> {
    write_atomic(&connections_file(), &serde_json::to_string_pretty(data).unwrap())
}

pub fn load_settings() -> Value {
    std::fs::read_to_string(settings_file())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}))
}

pub fn save_settings(s: &Value) -> Result<(), String> {
    write_atomic(&settings_file(), &serde_json::to_string_pretty(s).unwrap())
}

pub fn iter_connections(folder: &Value, out: &mut Vec<Value>) {
    if let Some(children) = folder.get("children").and_then(|c| c.as_array()) {
        for c in children {
            if c.get("type").and_then(|t| t.as_str()) == Some("folder") {
                iter_connections(c, out);
            } else {
                out.push(c.clone());
            }
        }
    }
}

fn iter_connections_mut(folder: &mut Value, f: &mut dyn FnMut(&mut Value)) {
    if let Some(children) = folder.get_mut("children").and_then(|c| c.as_array_mut()) {
        for c in children {
            if c.get("type").and_then(|t| t.as_str()) == Some("folder") {
                iter_connections_mut(c, f);
            } else {
                f(c);
            }
        }
    }
}

// --------------------------------------------------------------------------
// Themes und Symbole
// --------------------------------------------------------------------------

pub fn load_custom_themes() -> Value {
    let mut out = serde_json::Map::new();
    if let Ok(rd) = std::fs::read_dir(themes_dir()) {
        let mut files: Vec<_> = rd.flatten().map(|e| e.path())
            .filter(|p| p.extension().map(|e| e == "json").unwrap_or(false)).collect();
        files.sort();
        for p in files {
            let Ok(text) = std::fs::read_to_string(&p) else { continue };
            let Ok(mut t) = serde_json::from_str::<Value>(&text) else { continue };
            let ok = t.get("palette").and_then(|p| p.as_array()).map(|a| a.len() == 16).unwrap_or(false)
                && t.get("bg").is_some() && t.get("fg").is_some();
            if !ok {
                eprintln!("Theme {} ignoriert (bg, fg und 16 Palettenfarben nötig)", p.display());
                continue;
            }
            let stem = p.file_stem().unwrap().to_string_lossy().to_string();
            if t.get("name").is_none() {
                t["name"] = json!(stem);
            }
            out.insert(format!("custom:{stem}"), t);
        }
    }
    Value::Object(out)
}

pub fn safe_stem(name: &str) -> String {
    let mut s: String = name.to_lowercase().chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    while s.contains("--") {
        s = s.replace("--", "-");
    }
    let s = s.trim_matches('-').to_string();
    if s.is_empty() { "theme".into() } else { s }
}

pub fn save_theme(stem: Option<String>, theme: &Value) -> Result<String, String> {
    let dir = themes_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem = match stem {
        Some(s) => s,
        None => {
            let base = safe_stem(theme.get("name").and_then(|n| n.as_str()).unwrap_or("theme"));
            let (mut s, mut n) = (base.clone(), 2);
            while dir.join(format!("{s}.json")).exists() {
                s = format!("{base}-{n}");
                n += 1;
            }
            s
        }
    };
    let stem = theme_file_stem(&stem)?;
    std::fs::write(dir.join(format!("{stem}.json")), serde_json::to_string_pretty(theme).unwrap())
        .map_err(|e| e.to_string())?;
    Ok(format!("custom:{stem}"))
}

/// Nur der Dateiname-Teil eines Theme-Namens – kein Pfad, kein „..“ (Datei bleibt in themes/)
fn theme_file_stem(stem: &str) -> Result<String, String> {
    Path::new(stem).file_name().map(|n| n.to_string_lossy().to_string()).ok_or_else(|| "Ungültiger Theme-Name".into())
}

pub fn delete_theme(stem: &str) -> Result<(), String> {
    let p = themes_dir().join(format!("{}.json", theme_file_stem(stem)?));
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

const ICON_EXT: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"];

pub fn list_icons() -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(icons_dir()).into_iter().flatten().flatten()
        .filter(|e| e.path().extension().map(|x| ICON_EXT.contains(&x.to_string_lossy().to_lowercase().as_str())).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    v.sort();
    v
}

pub fn icon_data_url(name: &str) -> Option<String> {
    let name = Path::new(name).file_name()?.to_string_lossy().to_string();
    let bytes = std::fs::read(icons_dir().join(&name)).ok()?;
    let ext = Path::new(&name).extension()?.to_string_lossy().to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif",
        "webp" => "image/webp", "svg" => "image/svg+xml", "ico" => "image/x-icon", _ => return None,
    };
    Some(format!("data:{mime};base64,{}", B64.encode(bytes)))
}

pub fn add_icon(src: &Path) -> Result<String, String> {
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !ICON_EXT.contains(&ext.as_str()) {
        return Err("Nur Bilder (PNG, JPG, GIF, WebP, SVG, ICO) sind möglich.".into());
    }
    let meta = std::fs::metadata(src).map_err(|e| e.to_string())?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err("Das Bild ist größer als 2 MB.".into());
    }
    std::fs::create_dir_all(icons_dir()).map_err(|e| e.to_string())?;
    let stem = safe_stem(&src.file_stem().unwrap_or_default().to_string_lossy());
    let (mut name, mut n) = (format!("{stem}.{ext}"), 2);
    while icons_dir().join(&name).exists() {
        name = format!("{stem}-{n}.{ext}");
        n += 1;
    }
    std::fs::copy(src, icons_dir().join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

// --------------------------------------------------------------------------
// Export / Import (.vmexport – gleiches Format wie die anderen Versionen)
// --------------------------------------------------------------------------

pub const EXPORT_FORMAT: &str = "verbindungsmanager-export";

pub fn build_export(data: &Value, settings: &Value, secrets: Option<Value>) -> Value {
    let mut themes = serde_json::Map::new();
    if let Ok(rd) = std::fs::read_dir(themes_dir()) {
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "json").unwrap_or(false) {
                if let Ok(v) = std::fs::read_to_string(&p).map(|t| serde_json::from_str::<Value>(&t)) {
                    if let Ok(v) = v {
                        themes.insert(p.file_stem().unwrap().to_string_lossy().to_string(), v);
                    }
                }
            }
        }
    }
    let mut icons = serde_json::Map::new();
    for name in list_icons() {
        if let Ok(b) = std::fs::read(icons_dir().join(&name)) {
            icons.insert(name, json!(B64.encode(b)));
        }
    }
    let mut bundle = json!({
        "format": EXPORT_FORMAT, "version": 1,
        "exportedAt": chrono::Utc::now().to_rfc3339(),
        "appVersion": "rust-tauri",
        "data": data, "settings": settings, "knownHosts": {},
        "themes": themes, "icons": icons,
    });
    if let Some(s) = secrets {
        bundle["secrets"] = s;
    }
    bundle
}

/// Neue IDs vergeben und Symbole/Themes schreiben. Liefert (Daten, Zuordnung alt→neu).
pub fn prepare_import(bundle: &Value) -> Result<(Value, Vec<(String, String)>), String> {
    let mut data = bundle.get("data").cloned().ok_or("Die Datei enthält keine Verbindungen.")?;
    let mut map = Vec::new();
    iter_connections_mut(&mut data, &mut |c| {
        let old = c.get("id").and_then(|i| i.as_str()).unwrap_or_default().to_string();
        let new = uuid::Uuid::new_v4().simple().to_string();
        c["id"] = json!(new);
        map.push((old, new));
    });
    if let Some(icons) = bundle.get("icons").and_then(|i| i.as_object()) {
        std::fs::create_dir_all(icons_dir()).map_err(|e| e.to_string())?;
        for (name, b64) in icons {
            let safe = Path::new(name).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let ext = Path::new(&safe).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if !ICON_EXT.contains(&ext.as_str()) || icons_dir().join(&safe).exists() {
                continue;
            }
            if let Some(b) = b64.as_str().and_then(|s| B64.decode(s).ok()) {
                let _ = std::fs::write(icons_dir().join(&safe), b);
            }
        }
    }
    if let Some(themes) = bundle.get("themes").and_then(|t| t.as_object()) {
        std::fs::create_dir_all(themes_dir()).map_err(|e| e.to_string())?;
        for (stem, theme) in themes {
            let safe: String = Path::new(stem).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
                .chars().map(|c| if c.is_alphanumeric() || "-_.".contains(c) { c } else { '_' }).collect();
            let text = serde_json::to_string_pretty(theme).unwrap();
            let mut target = themes_dir().join(format!("{safe}.json"));
            if target.exists() && std::fs::read_to_string(&target).unwrap_or_default() != text {
                target = themes_dir().join(format!("{safe}-importiert.json"));
            }
            let _ = std::fs::write(target, text);
        }
    }
    Ok((data, map))
}

#[cfg(test)]
mod tests {
    #[test]
    fn theme_file_stem_bleibt_im_ordner() {
        assert_eq!(super::theme_file_stem("mein-theme").unwrap(), "mein-theme");
        assert_eq!(super::theme_file_stem("../../etc/passwd").unwrap(), "passwd");
        assert!(super::theme_file_stem("..").is_err());
        assert!(super::theme_file_stem("").is_err());
    }
}
