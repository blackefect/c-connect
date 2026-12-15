//! RDP und VNC im Tab – ohne guacd. Das mitgelieferte Hilfsprogramm vm-remote (Teilprojekt
//! remote/, IronRDP bzw. vnc-rs) spricht über stdin/stdout das Guacamole-Protokoll; dieser Teil
//! startet es je Tab und reicht den Datenstrom an guacamole-common-js in der Oberfläche durch.

use crate::AppState;
use crate::ssh::split_host;
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::Manager;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum GuacEvent {
    /// WebSocket des Moduls, mit dem sich guacamole-common-js direkt verbindet
    Socket { url: String },
    Closed { reason: String },
    Error { message: String },
}

pub fn encode(elements: &[&str]) -> String {
    let parts: Vec<String> = elements.iter().map(|e| format!("{}.{}", e.chars().count(), e)).collect();
    parts.join(",") + ";"
}

/// Eine vollständige Anweisung ab `pos` lesen → (Elemente, neue Position).
#[cfg_attr(not(test), allow(dead_code))]
fn parse(buf: &str, mut pos: usize) -> Option<(Vec<String>, usize)> {
    let mut elems = Vec::new();
    loop {
        let rest = &buf[pos..];
        let dot = rest.find('.')?;
        let len: usize = rest[..dot].parse().ok()?;
        let start = pos + dot + 1;
        // Länge zählt Unicode-Zeichen, nicht Bytes
        let mut end = start;
        let mut chars = buf[start..].char_indices();
        for _ in 0..len {
            let (_, c) = chars.next()?;
            end += c.len_utf8();
        }
        let sep = buf[end..].chars().next()?;
        elems.push(buf[start..end].to_string());
        pos = end + 1;
        if sep == ';' {
            return Some((elems, pos));
        }
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

/// Pfad des mitgelieferten Hilfsprogramms vm-remote (RDP/VNC)
fn helper_path() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "vm-remote.exe" } else { "vm-remote" };
    if let Ok(p) = std::env::var("VM_REMOTE") {
        return Some(p.into());
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.to_path_buf())) {
        let p = dir.join(name);
        if p.is_file() { return Some(p); }
        // macOS-App-Bundle: Contents/MacOS
        let p = dir.join("../Resources").join(name);
        if p.is_file() { return Some(p); }
    }
    // Entwicklung: im Teilprojekt remote/ gebaut
    #[cfg(debug_assertions)]
    for prof in ["debug", "release"] {
        let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("remote/target").join(prof).join(name);
        if p.is_file() { return Some(p); }
    }
    None
}

pub async fn run(app: tauri::AppHandle, tab: String, conn: Value, password: Option<String>,
                 width: u32, height: u32, dpi: u32, events: Channel<GuacEvent>) {
    let state = app.state::<AppState>();
    let Some(helper) = helper_path() else {
        let _ = events.send(GuacEvent::Error { message:
            "Das RDP/VNC-Modul (vm-remote) fehlt. Bitte C-Connect neu installieren.".into() });
        return;
    };
    let kind = if s(&conn, "type") == "vnc" { "vnc" } else { "rdp" };
    let token = uuid::Uuid::new_v4().simple().to_string();
    let default_port = if kind == "vnc" { 5900 } else { 3389 };
    let (host, port) = split_host(s(&conn, "host"), conn.get("port").and_then(|p| p.as_u64()), default_port);
    let params = serde_json::json!({
        "type": kind, "host": host, "port": port, "user": s(&conn, "user"), "domain": s(&conn, "domain"),
        "password": password.unwrap_or_default(), "width": width, "height": height, "dpi": dpi,
        "keyboard": s(&conn, "keyboard"),
        "quality": state.settings.lock().unwrap().get("rdpQuality").and_then(|v| v.as_str()).unwrap_or("fast").to_string(),
        "wsToken": token,
        "certPin": s(&conn, "rdpCert"),
    });
    // Meldungen des Moduls (ohne Passwörter) für die Fehlersuche: ~/.cache/verbindungsmanager/vm-remote.log
    let log = dirs::cache_dir().map(|d| d.join("verbindungsmanager")).and_then(|d| {
        std::fs::create_dir_all(&d).ok()?;
        std::fs::OpenOptions::new().create(true).append(true).open(d.join("vm-remote.log")).ok()
    });
    let mut cmd = tokio::process::Command::new(&helper);
    cmd.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped())
        .stderr(log.map(std::process::Stdio::from).unwrap_or_else(std::process::Stdio::null)).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = events.send(GuacEvent::Error { message: format!("RDP/VNC-Modul lässt sich nicht starten ({}): {e}", helper.display()) });
            return;
        }
    };
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    if stdin.write_all(format!("{params}\n").as_bytes()).await.is_err() {
        let _ = events.send(GuacEvent::Error { message: "RDP/VNC-Modul antwortet nicht.".into() });
        return;
    }

    // Das Modul meldet seinen WebSocket-Port in der ersten Zeile; danach läuft alles direkt
    // zwischen Oberfläche und Modul. Hier bleibt nur: Tab schließen → „disconnect“, Ende melden.
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    state.guac.lock().unwrap().insert(tab.clone(), tx);
    let mut first = Vec::new();
    let mut byte = [0u8; 1];
    let port = loop {
        match tokio::time::timeout(std::time::Duration::from_secs(10), stdout.read(&mut byte)).await {
            Ok(Ok(1)) if byte[0] == b'\n' => break serde_json::from_slice::<Value>(&first).ok()
                .and_then(|v| v.get("port").and_then(|p| p.as_u64())),
            Ok(Ok(1)) => first.push(byte[0]),
            _ => break None,
        }
    };
    let reason = match port {
        None => {
            let _ = events.send(GuacEvent::Error { message: "Das RDP/VNC-Modul ist nicht gestartet.".into() });
            String::new()
        }
        Some(port) => {
            let _ = events.send(GuacEvent::Socket { url: format!("ws://127.0.0.1:{port}/?token={token}") });
            let mut sink = vec![0u8; 4096];
            loop {
                tokio::select! {
                    r = stdout.read(&mut sink) => if matches!(r, Ok(0) | Err(_)) { break "Die Verbindung wurde beendet.".to_string() },
                    m = rx.recv() => match m {
                        Some(d) => { let _ = stdin.write_all(d.as_bytes()).await; }
                        None => {
                            let _ = stdin.write_all(encode(&["disconnect"]).as_bytes()).await;
                            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), child.wait()).await;
                            break "Getrennt.".into()
                        }
                    },
                }
            }
        }
    };
    let _ = child.start_kill();
    state.guac.lock().unwrap().remove(&tab);
    let _ = events.send(GuacEvent::Closed { reason });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip() {
        let e = encode(&["connect", "äöü", ""]);
        assert_eq!(e, "7.connect,3.äöü,0.;");
        let (el, pos) = parse(&(e.clone() + "4.sync,1.1;"), 0).unwrap();
        assert_eq!(el, vec!["connect", "äöü", ""]);
        assert_eq!(pos, e.len());
    }
}
