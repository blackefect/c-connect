//! vm-remote – RDP und VNC für C-Connect, ohne guacd.
//!
//! Das Hauptprogramm startet dieses Programm je Tab. Erste Zeile auf stdin: Verbindungsdaten
//! als JSON (das Passwort steht damit nie in der Befehlszeile). Danach spricht es über
//! stdin/stdout das Guacamole-Protokoll, das guacamole-common-js in der Oberfläche versteht:
//! Bild (img/blob/end/sync), Mauszeiger, Zwischenablage; zurück kommen mouse/key/size/clipboard.

mod guac;
mod keys;
mod rdp;
mod vnc;
mod ws;

use std::io::BufRead;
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

fn main() {
    // Verbindungsdaten lesen (eine Zeile JSON)
    let mut line = String::new();
    if std::io::stdin().lock().read_line(&mut line).is_err() || line.trim().is_empty() {
        eprintln!("vm-remote: erwartet Verbindungsdaten als JSON auf stdin");
        std::process::exit(2);
    }
    let v: serde_json::Value = match serde_json::from_str(&line) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("vm-remote: ungültige Verbindungsdaten: {e}");
            std::process::exit(2);
        }
    };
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

    let ws_token = s("wsToken");
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    rt.block_on(async move {
        let (otx, orx) = mpsc::unbounded_channel::<String>();
        let out = Out(otx);
        let (itx, irx) = mpsc::unbounded_channel::<Input>();
        // stdin: im Rohrmodus alle Eingaben, im WebSocket-Modus nur „disconnect“ vom Hauptprogramm
        { let itx = itx.clone(); std::thread::spawn(move || guac::read_input(itx)); }

        let writer = if ws_token.is_empty() {
            tokio::spawn(write_stdout(orx))
        } else {
            match ws::serve(&ws_token, orx, itx.clone(), out.clone()).await {
                Ok(h) => h,
                Err(e) => {
                    eprintln!("vm-remote: WebSocket: {e:#}");
                    std::process::exit(3);
                }
            }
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
    });
    std::process::exit(0);
}
