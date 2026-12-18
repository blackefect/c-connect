//! vm-remote – RDP und VNC für C-Connect, ohne guacd.
//!
//! Am Desktop startet das Hauptprogramm das Programm vm-remote (src/main.rs) je Tab. Erste Zeile
//! auf stdin: Verbindungsdaten als JSON (das Passwort steht damit nie in der Befehlszeile).
//! Danach spricht es über stdin/stdout das Guacamole-Protokoll, das guacamole-common-js in der
//! Oberfläche versteht: Bild (img/blob/end/sync), Mauszeiger, Zwischenablage; zurück kommen
//! mouse/key/size/clipboard. Im WebSocket-Modus verbindet sich die Oberfläche direkt.
//!
//! Unter iPadOS und Android darf bzw. kann die App keine Hilfsprogramme starten: Dort lädt das
//! Hauptprogramm diese Bibliothek (als dynamische Bibliothek, wegen der Abhängigkeiten in einem
//! eigenen Workspace) und startet Sitzungen über die C-Schnittstelle `vmr_*` (nur WebSocket-Modus).

mod guac;
mod keys;
mod rdp;
mod vnc;
mod ws;

use std::io::{BufRead, Write};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

pub struct Params {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub domain: String,
    pub password: String,
    pub width: u16,
    pub height: u16,
    pub dpi: u32,
    pub keyboard: String,
    /// RDP-Optik: "fast" (ohne Hintergrund/Animationen) oder "full"
    pub quality: String,
    /// Gemerkter SHA-256-Fingerabdruck des RDP-Server-Zertifikats (AA:BB:…), leer = noch keiner
    pub cert_pin: String,
}

/// Eingaben aus der Oberfläche (bereits zerlegt)
pub enum Input {
    Mouse { x: i32, y: i32, mask: u32 },
    Key { keysym: u32, down: bool },
    Size { w: u16, h: u16 },
    Clipboard(String),
    /// Oberfläche hat das Bild mit diesem Zeitstempel angezeigt
    Ack(u64),
    /// Antwort auf „x-cert“: dem Server-Zertifikat vertrauen (ja/nein)
    Trust(bool),
    Disconnect,
}

/// Schreibt Guacamole-Anweisungen gesammelt auf stdout
#[derive(Clone)]
pub struct Out(mpsc::UnboundedSender<String>);
impl Out {
    pub fn send(&self, s: String) {
        let _ = self.0.send(s);
    }
    pub fn error(&self, msg: &str) {
        self.send(guac::encode(&["error", msg, "519"]));
    }
}

/// Rohrmodus: Anweisungen gebündelt auf stdout
async fn write_stdout(mut orx: mpsc::UnboundedReceiver<String>) {
    let mut so = tokio::io::stdout();
    while let Some(first) = orx.recv().await {
        let mut chunk = first;
        while let Ok(more) = orx.try_recv() {
            chunk.push_str(&more);
            if chunk.len() > 1 << 20 { break; }
        }
        if so.write_all(chunk.as_bytes()).await.is_err() || so.flush().await.is_err() {
            break;
        }
    }
}

/// Verbindungsdaten aus der JSON-Zeile → (Art, Parameter, WebSocket-Token)
fn params_of(v: &serde_json::Value) -> (String, Params, String) {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let n = |k: &str, d: u64| v.get(k).and_then(|x| x.as_u64()).unwrap_or(d);
    let kind = s("type");
    let p = Params {
        host: s("host"),
        port: n("port", if kind == "vnc" { 5900 } else { 3389 }) as u16,
        user: s("user"),
        domain: s("domain"),
        password: s("password"),
        width: (n("width", 1280).clamp(200, 8192) as u16) & !1,
        height: n("height", 800).clamp(200, 8192) as u16,
        dpi: n("dpi", 96) as u32,
        keyboard: s("keyboard"),
        quality: s("quality"),
        cert_pin: s("certPin"),
    };
    (kind, p, s("wsToken"))
}

/// Eine Sitzung bis zum Ende. Mit WebSocket-Token bekommt `report` den Port (sonst
/// Rohrmodus: Ausgaben auf stdout). Eingaben kommen über `itx`/`irx`.
async fn session(kind: String, p: Params, ws_token: String, itx: mpsc::UnboundedSender<Input>,
                 irx: mpsc::UnboundedReceiver<Input>, report: Box<dyn FnOnce(u16) + Send>) -> Result<(), String> {
    let (otx, orx) = mpsc::unbounded_channel::<String>();
    let out = Out(otx);
    let writer = if ws_token.is_empty() {
        tokio::spawn(write_stdout(orx))
    } else {
        ws::serve(&ws_token, orx, itx.clone(), out.clone(), report).await.map_err(|e| format!("WebSocket: {e:#}"))?
    };
    let res = match kind.as_str() {
        "vnc" => vnc::run(p, out.clone(), irx).await,
        _ => rdp::run(p, out.clone(), irx).await,
    };
    match res {
        Ok(reason) => out.send(guac::encode(&["x-closed", &reason])),
        Err(e) => out.error(&format!("{e:#}")),
    }
    drop(out);
    drop(itx);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), writer).await;
    Ok(())
}

/// Programm vm-remote (Desktop): Verbindungsdaten von stdin, Rückgabe = Exit-Code
pub fn run_process() -> i32 {
    // Verbindungsdaten lesen (eine Zeile JSON)
    let mut line = String::new();
    if std::io::stdin().lock().read_line(&mut line).is_err() || line.trim().is_empty() {
        eprintln!("vm-remote: erwartet Verbindungsdaten als JSON auf stdin");
        return 2;
    }
    let v: serde_json::Value = match serde_json::from_str(&line) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("vm-remote: ungültige Verbindungsdaten: {e}");
            return 2;
        }
    };
    let (kind, p, ws_token) = params_of(&v);
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    rt.block_on(async move {
        let (itx, irx) = mpsc::unbounded_channel::<Input>();
        // stdin: im Rohrmodus alle Eingaben, im WebSocket-Modus nur „disconnect“ vom Hauptprogramm
        { let itx = itx.clone(); std::thread::spawn(move || guac::read_input(itx)); }
        // dem Hauptprogramm den Port melden (einzige Ausgabe auf stdout in diesem Modus)
        let report = Box::new(|port: u16| {
            let mut so = std::io::stdout().lock();
            let _ = writeln!(so, "{{\"port\":{port}}}");
            let _ = so.flush();
        });
        match session(kind, p, ws_token, itx, irx, report).await {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("vm-remote: {e}");
                3
            }
        }
    })
}

// --------------------------------------------------------------------------
// C-Schnittstelle für iPadOS und Android (Bibliothek in der App statt Programm)
// --------------------------------------------------------------------------

/// Laufende Sitzung der C-Schnittstelle
pub struct Handle {
    port: u16,
    input: mpsc::UnboundedSender<Input>,
    done: std::sync::Mutex<std::sync::mpsc::Receiver<()>>,
}

/// Sitzung starten. `params`: Verbindungsdaten als JSON (wie die stdin-Zeile, mit `wsToken`).
/// Wartet, bis der WebSocket bereitsteht; danach `vmr_port`. Null bei ungültigen Daten.
///
/// # Safety
/// `params` muss auf eine nullterminierte UTF-8-Zeichenkette zeigen.
#[no_mangle]
pub unsafe extern "C" fn vmr_start(params: *const std::ffi::c_char) -> *mut Handle {
    if params.is_null() { return std::ptr::null_mut(); }
    let Ok(text) = unsafe { std::ffi::CStr::from_ptr(params) }.to_str() else { return std::ptr::null_mut() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return std::ptr::null_mut() };
    let (kind, p, ws_token) = params_of(&v);
    if ws_token.is_empty() { return std::ptr::null_mut(); }
    let (itx, irx) = mpsc::unbounded_channel::<Input>();
    let (port_tx, port_rx) = std::sync::mpsc::channel::<u16>();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let itx2 = itx.clone();
    let started = std::thread::Builder::new().name("vm-remote".into()).spawn(move || {
        let Ok(rt) = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() else { return };
        let ptx = port_tx.clone();
        let report = Box::new(move |port: u16| { let _ = ptx.send(port); });
        if let Err(e) = rt.block_on(session(kind, p, ws_token, itx2, irx, report)) {
            eprintln!("vm-remote: {e}");
        }
        drop(port_tx);
        let _ = done_tx.send(());
    });
    if started.is_err() { return std::ptr::null_mut(); }
    // 0 = Sitzung endete, bevor der WebSocket bereitstand
    let port = port_rx.recv_timeout(std::time::Duration::from_secs(15)).unwrap_or(0);
    Box::into_raw(Box::new(Handle { port, input: itx, done: std::sync::Mutex::new(done_rx) }))
}

/// Port des WebSocket (127.0.0.1), 0 = nicht gestartet
///
/// # Safety
/// `h` stammt aus `vmr_start` und ist noch nicht freigegeben.
#[no_mangle]
pub unsafe extern "C" fn vmr_port(h: *const Handle) -> u16 {
    unsafe { h.as_ref() }.map(|h| h.port).unwrap_or(0)
}

/// Sitzung trennen (Tab geschlossen)
///
/// # Safety
/// wie `vmr_port`
#[no_mangle]
pub unsafe extern "C" fn vmr_disconnect(h: *const Handle) {
    if let Some(h) = unsafe { h.as_ref() } {
        let _ = h.input.send(Input::Disconnect);
    }
}

/// Auf das Ende der Sitzung warten (höchstens `timeout_ms`); true = beendet
///
/// # Safety
/// wie `vmr_port`
#[no_mangle]
pub unsafe extern "C" fn vmr_wait(h: *const Handle, timeout_ms: u32) -> bool {
    let Some(h) = (unsafe { h.as_ref() }) else { return true };
    let rx = h.done.lock().unwrap();
    !matches!(rx.recv_timeout(std::time::Duration::from_millis(timeout_ms as u64)),
              Err(std::sync::mpsc::RecvTimeoutError::Timeout))
}

/// Sitzung freigeben (vorher trennen und abwarten)
///
/// # Safety
/// `h` stammt aus `vmr_start`; danach nicht mehr verwenden.
#[no_mangle]
pub unsafe extern "C" fn vmr_free(h: *mut Handle) {
    if !h.is_null() {
        drop(unsafe { Box::from_raw(h) });
    }
}
