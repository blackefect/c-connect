//! Vom Nutzer im Dateidialog gewählte Dateien lesen und schreiben.
//!
//! Am Desktop sind das gewöhnliche Pfade, die Funktionen rufen nur `std::fs` auf. Unter Android
//! liefert die Dateiauswahl `content://`-Adressen (Speicherzugriffs-Framework), unter iPadOS
//! teils `file://`-Adressen außerhalb der Sandbox: beide öffnet das Plugin fs (Android über den
//! ContentResolver, iPadOS mit Zugriff auf die freigegebene Datei). Ein Ordner lässt sich so nicht
//! anlegen, und Dateirechte (0600) gibt es dort nicht – der Speicher gehört dem Nutzer.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use tauri::AppHandle;

/// Adresse statt Pfad (nur aus der Dateiauswahl von iPadOS/Android)
pub fn is_uri(path: &Path) -> bool {
    cfg!(mobile) && path.to_str().is_some_and(|s| s.contains("://"))
}

#[cfg(mobile)]
fn open_uri(app: &AppHandle, path: &Path, write: bool) -> std::io::Result<File> {
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
    let s = path.to_str().unwrap_or_default();
    let fp: FilePath = s.parse().unwrap_or_else(|e: std::convert::Infallible| match e {});
    let mut o = OpenOptions::new();
    if write {
        o.read(false).write(true).create(true).truncate(true);
    } else {
        o.read(true);
    }
    app.fs().open(fp, o)
}

pub fn open_read(app: &AppHandle, path: &Path) -> std::io::Result<File> {
    #[cfg(mobile)]
    if is_uri(path) {
        return open_uri(app, path, false);
    }
    let _ = app;
    File::open(path)
}

pub fn open_write(app: &AppHandle, path: &Path) -> std::io::Result<File> {
    #[cfg(mobile)]
    if is_uri(path) {
        return open_uri(app, path, true);
    }
    let _ = app;
    File::create(path)
}

pub fn read(app: &AppHandle, path: &Path) -> std::io::Result<Vec<u8>> {
    if !is_uri(path) {
        return std::fs::read(path);
    }
    let mut v = Vec::new();
    open_read(app, path)?.read_to_end(&mut v)?;
    Ok(v)
}

pub fn read_to_string(app: &AppHandle, path: &Path) -> std::io::Result<String> {
    if !is_uri(path) {
        return std::fs::read_to_string(path);
    }
    let mut s = String::new();
    open_read(app, path)?.read_to_string(&mut s)?;
    Ok(s)
}

/// Größe in Bytes (bei Adressen über die geöffnete Datei)
pub fn len(app: &AppHandle, path: &Path) -> std::io::Result<u64> {
    if !is_uri(path) {
        return Ok(std::fs::metadata(path)?.len());
    }
    Ok(open_read(app, path)?.metadata()?.len())
}

pub fn write(app: &AppHandle, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if !is_uri(path) {
        return std::fs::write(path, bytes);
    }
    let mut f = open_write(app, path)?;
    f.write_all(bytes)?;
    f.flush()
}

/// Wie `store::write_private` (Rechte 0600), bei Adressen einfach schreiben
pub fn write_private(app: &AppHandle, path: &Path, bytes: &[u8]) -> Result<(), String> {
    if is_uri(path) {
        return write(app, path, bytes).map_err(|e| e.to_string());
    }
    crate::store::write_private(path, bytes)
}

/// Dateiname zum Anzeigen bzw. für das Hochladen. Adressen tragen ihn oft nicht (Android:
/// `…/document/msf%3A31`): dann den Pfad der geöffneten Datei nehmen (/proc/self/fd, zeigt bei
/// Dateien im Gerätespeicher auf den echten Pfad), sonst den letzten Teil der Adresse.
pub fn file_name(app: &AppHandle, path: &Path) -> Option<String> {
    if !is_uri(path) {
        return path.file_name().map(|n| n.to_string_lossy().to_string());
    }
    #[cfg(target_os = "android")]
    if let Ok(f) = open_read(app, path) {
        use std::os::fd::AsRawFd;
        if let Ok(real) = std::fs::read_link(format!("/proc/self/fd/{}", f.as_raw_fd())) {
            if real.is_absolute() && !real.starts_with("/proc") {
                if let Some(n) = real.file_name() {
                    return Some(n.to_string_lossy().to_string());
                }
            }
        }
    }
    let _ = app;
    let s = path.to_str()?;
    let last = s.rsplit('/').next()?;
    let decoded = percent_decode(last);
    let name = decoded.rsplit(['/', ':']).next().unwrap_or(&decoded).trim().to_string();
    (!name.is_empty()).then_some(name)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            let hex = |c: u8| (c as char).to_digit(16).unwrap() as u8;
            out.push(hex(b[i + 1]) << 4 | hex(b[i + 2]));
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn dekodiert_prozentzeichen() {
        assert_eq!(percent_decode("primary%3ADownload%2Fid_ed25519"), "primary:Download/id_ed25519");
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("ohne"), "ohne");
    }
}
