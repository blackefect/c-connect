//! vm-remote – RDP und VNC für den Verbindungsmanager, ohne guacd.
//!
//! Das Hauptprogramm startet dieses Programm je Tab. Erste Zeile auf stdin: Verbindungsdaten
//! als JSON (das Passwort steht damit nie in der Befehlszeile). Danach spricht es über
//! stdin/stdout das Guacamole-Protokoll, das guacamole-common-js in der Oberfläche versteht:
//! Bild (img/blob/end/sync), Mauszeiger, Zwischenablage; zurück kommen mouse/key/size/clipboard.

mod guac;
mod keys;
mod rdp;
mod vnc;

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
}

/// Eingaben aus der Oberfläche (bereits zerlegt)
pub enum Input {
    Mouse { x: i32, y: i32, mask: u32 },
    Key { keysym: u32, down: bool },
    Size { w: u16, h: u16 },
    Clipboard(String),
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
        width: n("width", 1280).clamp(200, 8192) as u16,
        height: n("height", 800).clamp(200, 8192) as u16,
        dpi: n("dpi", 96) as u32,
        keyboard: s("keyboard"),
    };

    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    rt.block_on(async move {
        // stdout-Schreiber
        let (otx, mut orx) = mpsc::unbounded_channel::<String>();
        let writer = tokio::spawn(async move {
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
        });
        let out = Out(otx);

        // stdin-Leser: Guacamole-Anweisungen der Oberfläche
        let (itx, irx) = mpsc::unbounded_channel::<Input>();
        std::thread::spawn(move || guac::read_input(itx));

        let res = match kind.as_str() {
            "vnc" => vnc::run(p, out.clone(), irx).await,
            _ => rdp::run(p, out.clone(), irx).await,
        };
        match res {
            Ok(reason) => out.send(guac::encode(&["x-closed", &reason])),
            Err(e) => out.error(&format!("{e:#}")),
        }
        drop(out);
        let _ = tokio::time::timeout(std::time::Duration::from_secs(2), writer).await;
    });
    std::process::exit(0);
}
