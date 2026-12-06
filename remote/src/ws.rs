//! WebSocket-Modus: Die Oberfläche verbindet sich direkt mit guacamole-common-js
//! (Guacamole.WebSocketTunnel) – ohne Umweg über die Tauri-Kommunikation, die unter Linux
//! (WebKitGTK) jede Nachricht spürbar verzögert. Nur 127.0.0.1, genau eine Verbindung,
//! abgesichert mit einem Einmal-Token, das das Hauptprogramm vorgibt.

use crate::guac::{encode, InParser};
use crate::{Input, Out};
use anyhow::{anyhow, Context};
use futures_util::{SinkExt, StreamExt};
use std::io::Write;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{HeaderValue, StatusCode};
use tokio_tungstenite::tungstenite::Message;

pub async fn serve(token: &str, mut orx: mpsc::UnboundedReceiver<String>, itx: mpsc::UnboundedSender<Input>, out: Out)
    -> anyhow::Result<tokio::task::JoinHandle<()>> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    // dem Hauptprogramm den Port melden (einzige Ausgabe auf stdout in diesem Modus)
    {
        let mut so = std::io::stdout().lock();
        writeln!(so, "{{\"port\":{port}}}")?;
        so.flush()?;
    }
    let (stream, _) = tokio::time::timeout(Duration::from_secs(30), listener.accept()).await
        .map_err(|_| anyhow!("Oberfläche hat sich nicht verbunden"))??;
    drop(listener);
    let _ = stream.set_nodelay(true);
    let want = format!("token={token}");
    let check = move |req: &Request, mut resp: Response| -> Result<Response, ErrorResponse> {
        if req.uri().query().map(|q| q.split('&').any(|kv| kv == want)) != Some(true) {
            let mut e = ErrorResponse::new(Some("forbidden".into()));
            *e.status_mut() = StatusCode::FORBIDDEN;
            return Err(e);
        }
        resp.headers_mut().insert("Sec-WebSocket-Protocol", HeaderValue::from_static("guacamole"));
        Ok(resp)
    };
    let ws = tokio_tungstenite::accept_hdr_async(stream, check).await.context("WebSocket-Handshake")?;
    let (mut sink, mut source) = ws.split();

    // erste Nachricht: Tunnel-Kennung (interne Anweisung), damit der Tunnel „offen“ ist
    sink.send(Message::text(encode(&["", &uuid::Uuid::new_v4().to_string()]))).await?;

    // Eingaben der Oberfläche
    let pong = out.clone();
    tokio::spawn(async move {
        let mut parser = InParser::default();
        while let Some(Ok(msg)) = source.next().await {
            let text = match msg {
                Message::Text(t) => t.to_string(),
                Message::Close(_) => break,
                _ => continue,
            };
            let (mut evs, mut replies) = (Vec::new(), Vec::new());
            parser.feed(&text, &mut evs, &mut replies);
            for r in replies { pong.send(r); }
            for ev in evs {
                if itx.send(ev).is_err() { return; }
            }
        }
        let _ = itx.send(Input::Disconnect);
    });

    // Ausgaben: gebündelt als Textnachrichten; alle 5 s ein Lebenszeichen
    Ok(tokio::spawn(async move {
        let mut keep = tokio::time::interval(Duration::from_secs(5));
        loop {
            let chunk = tokio::select! {
                m = orx.recv() => match m {
                    Some(first) => {
                        let mut c = first;
                        while let Ok(more) = orx.try_recv() {
                            c.push_str(&more);
                            if c.len() > 4 << 20 { break; }
                        }
                        c
                    }
                    None => break,
                },
                _ = keep.tick() => encode(&["nop"]),
            };
            if sink.send(Message::text(chunk)).await.is_err() { break; }
        }
        let _ = sink.send(Message::Close(None)).await;
    }))
}
