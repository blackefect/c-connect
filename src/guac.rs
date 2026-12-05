//! RDP und VNC im Tab über guacd (Apache Guacamole). Rust erledigt den Handshake
//! inklusive Passwort; danach wird der Datenstrom an guacamole-common-js in der
//! Oberfläche durchgereicht.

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
    Ready,
    Data { text: String },
    Closed { reason: String },
    Error { message: String },
}

pub fn encode(elements: &[&str]) -> String {
    let parts: Vec<String> = elements.iter().map(|e| format!("{}.{}", e.chars().count(), e)).collect();
    parts.join(",") + ";"
}

/// Eine vollständige Anweisung ab `pos` lesen → (Elemente, neue Position).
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

pub async fn run(app: tauri::AppHandle, tab: String, conn: Value, password: Option<String>,
                 width: u32, height: u32, dpi: u32, events: Channel<GuacEvent>) {
    let state = app.state::<AppState>();
    let guacd = state.settings.lock().unwrap().get("guacd").and_then(|v| v.as_str())
        .unwrap_or("127.0.0.1:4822").to_string();
    let (ghost, gport) = split_host(&guacd, None, 4822);
    let mut sock = match tokio::time::timeout(std::time::Duration::from_secs(10),
                                              tokio::net::TcpStream::connect((ghost.as_str(), gport))).await {
        Ok(Ok(s)) => s,
        _ => {
            let _ = events.send(GuacEvent::Error { message: format!(
                "guacd ist unter {guacd} nicht erreichbar.\n\nIn der Testumgebung starten mit: \
                 docker compose up -d guacd\noder guacamole-server installieren und guacd starten.") });
            return;
        }
    };
    let _ = sock.set_nodelay(true);
    let kind = if s(&conn, "type") == "vnc" { "vnc" } else { "rdp" };
    let default_port = if kind == "vnc" { 5900 } else { 3389 };
    let (host, port) = split_host(s(&conn, "host"), conn.get("port").and_then(|p| p.as_u64()), default_port);
    if sock.write_all(encode(&["select", kind]).as_bytes()).await.is_err() {
        return;
    }

    // --- Handshake ---------------------------------------------------------
    let mut buf = String::new();
    let mut raw = vec![0u8; 65536];
    let mut pending_bytes: Vec<u8> = Vec::new();
    let mut ready = false;
    let mut rest = String::new();
    while !ready {
        let n = match sock.read(&mut raw).await {
            Ok(0) | Err(_) => {
                let _ = events.send(GuacEvent::Error { message: "guacd hat die Verbindung beendet.".into() });
                return;
            }
            Ok(n) => n,
        };
        pending_bytes.extend_from_slice(&raw[..n]);
        let valid = match std::str::from_utf8(&pending_bytes) {
            Ok(t) => t.len(),
            Err(e) => e.valid_up_to(),
        };
        buf.push_str(std::str::from_utf8(&pending_bytes[..valid]).unwrap());
        pending_bytes.drain(..valid);
        let mut pos = 0;
        while let Some((el, np)) = parse(&buf, pos) {
            pos = np;
            match el[0].as_str() {
                "args" => {
                    let values = |name: &str| -> String {
                        match name {
                            "hostname" => host.clone(),
                            "port" => port.to_string(),
                            "username" => s(&conn, "user").to_string(),
                            "password" => password.clone().unwrap_or_default(),
                            "domain" => s(&conn, "domain").to_string(),
                            "security" => "any".into(),
                            "ignore-cert" => "true".into(),
                            "resize-method" => "display-update".into(),
                            "server-layout" => match s(&conn, "keyboard") { "" => "de-de-qwertz".into(), k => k.into() },
                            "timezone" => "Europe/Berlin".into(),
                            "enable-font-smoothing" => "true".into(),
                            "disable-audio" => "true".into(),
                            "client-name" => "Verbindungsmanager".into(),
                            "clipboard-encoding" => "UTF-8".into(),
                            _ => String::new(),
                        }
                    };
                    let mut out = String::new();
                    out += &encode(&["size", &width.to_string(), &height.to_string(), &dpi.to_string()]);
                    out += &encode(&["audio"]);
                    out += &encode(&["video"]);
                    out += &encode(&["image", "image/png", "image/jpeg", "image/webp"]);
                    let reply: Vec<String> = el[1..].iter()
                        .map(|n| if n.starts_with("VERSION_") { n.clone() } else { values(n) }).collect();
                    let mut connect: Vec<&str> = vec!["connect"];
                    connect.extend(reply.iter().map(|s| s.as_str()));
                    out += &encode(&connect);
                    if sock.write_all(out.as_bytes()).await.is_err() {
                        return;
                    }
                }
                "error" => {
                    let _ = events.send(GuacEvent::Error { message: format!("guacd meldet: {}",
                        el.get(1).cloned().unwrap_or_else(|| "Fehler".into())) });
                    return;
                }
                "ready" => {
                    ready = true;
                    rest = buf[pos..].to_string();
                    break;
                }
                _ => {}
            }
        }
        if !ready {
            buf.drain(..pos);
        }
    }

    // --- Datenstrom ----------------------------------------------------------
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    state.guac.lock().unwrap().insert(tab.clone(), tx);
    let _ = events.send(GuacEvent::Ready);
    if !rest.is_empty() {
        let _ = events.send(GuacEvent::Data { text: rest });
    }
    let (mut rd, mut wr) = sock.into_split();
    let reason = loop {
        tokio::select! {
            r = rd.read(&mut raw) => match r {
                Ok(0) | Err(_) => break "Die Verbindung wurde beendet.".to_string(),
                Ok(n) => {
                    pending_bytes.extend_from_slice(&raw[..n]);
                    let valid = match std::str::from_utf8(&pending_bytes) { Ok(t) => t.len(), Err(e) => e.valid_up_to() };
                    if valid > 0 {
                        let text = String::from_utf8(pending_bytes.drain(..valid).collect()).unwrap();
                        let _ = events.send(GuacEvent::Data { text });
                    }
                }
            },
            m = rx.recv() => match m {
                Some(d) => if wr.write_all(d.as_bytes()).await.is_err() { break "Verbindung zu guacd verloren.".into() },
                None => break "Getrennt.".into(),
            },
        }
    };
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
