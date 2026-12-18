//! RDP und VNC im Tab – ohne guacd. Das mitgelieferte Hilfsprogramm vm-remote (Teilprojekt
//! remote/, IronRDP bzw. vnc-rs) spricht über stdin/stdout das Guacamole-Protokoll; dieser Teil
//! startet es je Tab und reicht den Datenstrom an guacamole-common-js in der Oberfläche durch.

use crate::AppState;
use crate::ssh::split_host;
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::Manager;
#[cfg(desktop)]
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

#[cfg_attr(mobile, allow(dead_code))]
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

#[cfg(desktop)]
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
    // Tab schließen = Sender entfernen → Sitzung trennen
    let (tx, rx) = mpsc::unbounded_channel::<String>();
    state.guac.lock().unwrap().insert(tab.clone(), tx);
    #[cfg(desktop)]
    let reason = run_helper(params, &token, rx, &events).await;
    #[cfg(mobile)]
    let reason = run_library(params, &token, rx, &events).await;
    state.guac.lock().unwrap().remove(&tab);
    if let Some(reason) = reason {
        let _ = events.send(GuacEvent::Closed { reason });
    }
}

/// Desktop: Hilfsprogramm vm-remote je Tab starten. None = nicht gestartet (Fehler gemeldet).
#[cfg(desktop)]
async fn run_helper(params: Value, token: &str, mut rx: mpsc::UnboundedReceiver<String>,
                    events: &Channel<GuacEvent>) -> Option<String> {
    let Some(helper) = helper_path() else {
        let _ = events.send(GuacEvent::Error { message:
            "Das RDP/VNC-Modul (vm-remote) fehlt. Bitte C-Connect neu installieren.".into() });
        return None;
    };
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
            return None;
        }
    };
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    if stdin.write_all(format!("{params}\n").as_bytes()).await.is_err() {
        let _ = events.send(GuacEvent::Error { message: "RDP/VNC-Modul antwortet nicht.".into() });
        return None;
    }

    // Das Modul meldet seinen WebSocket-Port in der ersten Zeile; danach läuft alles direkt
    // zwischen Oberfläche und Modul. Hier bleibt nur: Tab schließen → „disconnect“, Ende melden.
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
    Some(reason)
}

/// iPadOS/Android: vm-remote als Bibliothek in der App (C-Schnittstelle `vmr_*`, remote/src/lib.rs).
/// Android: libvm_remote.so neben der App-Bibliothek; iPadOS: VmRemote.framework im App-Bundle.
#[cfg(mobile)]
mod lib_api {
    use std::ffi::{CStr, CString, c_char, c_void};

    pub struct Api {
        start: unsafe extern "C" fn(*const c_char) -> *mut c_void,
        port: unsafe extern "C" fn(*const c_void) -> u16,
        disconnect: unsafe extern "C" fn(*const c_void),
        wait: unsafe extern "C" fn(*const c_void, u32) -> bool,
        free: unsafe extern "C" fn(*mut c_void),
    }

    /// Zeiger auf eine Sitzung der Bibliothek (nur über die C-Schnittstelle benutzt)
    #[derive(Clone, Copy)]
    pub struct Session(usize);

    fn path() -> CString {
        #[cfg(target_os = "android")]
        let p = "libvm_remote.so".to_string();
        #[cfg(target_os = "ios")]
        let p = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join("Frameworks/VmRemote.framework/VmRemote")))
            .map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        CString::new(p).unwrap_or_default()
    }

    fn dl_error() -> String {
        let e = unsafe { libc::dlerror() };
        if e.is_null() { "unbekannter Fehler".into() } else { unsafe { CStr::from_ptr(e) }.to_string_lossy().into_owned() }
    }

    fn load() -> Result<Api, String> {
        let h = unsafe { libc::dlopen(path().as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) };
        if h.is_null() {
            return Err(format!("Das RDP/VNC-Modul fehlt ({}).", dl_error()));
        }
        let sym = |name: &str| -> Result<*mut c_void, String> {
            let n = CString::new(name).unwrap();
            let f = unsafe { libc::dlsym(h, n.as_ptr()) };
            if f.is_null() { Err(format!("Das RDP/VNC-Modul passt nicht zu dieser Version ({name} fehlt).")) } else { Ok(f) }
        };
        // SAFETY: Signaturen wie in remote/src/lib.rs
        unsafe {
            Ok(Api {
                start: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*const c_char) -> *mut c_void>(sym("vmr_start")?),
                port: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*const c_void) -> u16>(sym("vmr_port")?),
                disconnect: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*const c_void)>(sym("vmr_disconnect")?),
                wait: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*const c_void, u32) -> bool>(sym("vmr_wait")?),
                free: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void)>(sym("vmr_free")?),
            })
        }
    }

    pub fn api() -> Result<&'static Api, String> {
        static API: std::sync::OnceLock<Result<Api, String>> = std::sync::OnceLock::new();
        API.get_or_init(load).as_ref().map_err(|e| e.clone())
    }

    impl Api {
        /// Startet die Sitzung (blockiert, bis der WebSocket bereitsteht)
        pub fn start(&self, params: &str) -> Option<Session> {
            let c = CString::new(params).ok()?;
            let h = unsafe { (self.start)(c.as_ptr()) };
            if h.is_null() { None } else { Some(Session(h as usize)) }
        }
        pub fn port(&self, s: Session) -> u16 { unsafe { (self.port)(s.0 as *const c_void) } }
        pub fn disconnect(&self, s: Session) { unsafe { (self.disconnect)(s.0 as *const c_void) } }
        pub fn wait(&self, s: Session, ms: u32) -> bool { unsafe { (self.wait)(s.0 as *const c_void, ms) } }
        pub fn free(&self, s: Session) { unsafe { (self.free)(s.0 as *mut c_void) } }
    }
}

/// iPadOS/Android: Sitzung in der Bibliothek. None = nicht gestartet (Fehler gemeldet).
#[cfg(mobile)]
async fn run_library(params: Value, token: &str, mut rx: mpsc::UnboundedReceiver<String>,
                     events: &Channel<GuacEvent>) -> Option<String> {
    let api = match lib_api::api() {
        Ok(a) => a,
        Err(message) => { let _ = events.send(GuacEvent::Error { message }); return None; }
    };
    let text = params.to_string();
    let Ok(Some(sess)) = tauri::async_runtime::spawn_blocking(move || api.start(&text)).await else {
        let _ = events.send(GuacEvent::Error { message: "Das RDP/VNC-Modul ist nicht gestartet.".into() });
        return None;
    };
    let port = api.port(sess);
    let reason = if port == 0 {
        let _ = events.send(GuacEvent::Error { message: "Das RDP/VNC-Modul ist nicht gestartet.".into() });
        String::new()
    } else {
        let _ = events.send(GuacEvent::Socket { url: format!("ws://127.0.0.1:{port}/?token={token}") });
        let mut ended = tauri::async_runtime::spawn_blocking(move || while !api.wait(sess, 60_000) {});
        loop {
            tokio::select! {
                _ = &mut ended => break "Die Verbindung wurde beendet.".to_string(),
                m = rx.recv() => if m.is_none() {
                    api.disconnect(sess);
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), &mut ended).await;
                    break "Getrennt.".into()
                },
            }
        }
    };
    // erst freigeben, wenn die Sitzung wirklich beendet ist (sonst später, beim nächsten Warten)
    api.disconnect(sess);
    tauri::async_runtime::spawn_blocking(move || {
        while !api.wait(sess, 60_000) {}
        api.free(sess);
    });
    Some(reason)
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
