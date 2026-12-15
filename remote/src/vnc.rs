//! VNC über vnc-rs: RFB mit VNC-Passwort, Tight/ZRLE/CopyRect/Raw, Zeiger, Zwischenablage.

use crate::guac::{encode, Screen};
use crate::{Input, Out, Params};
use anyhow::{anyhow, Context};
use base64::Engine as _;
use std::time::Duration;
use tokio::sync::mpsc;
use vnc::{PixelFormat, VncConnector, VncEncoding, VncEvent, X11Event};

pub async fn run(p: Params, out: Out, mut input: mpsc::UnboundedReceiver<Input>) -> anyhow::Result<String> {
    let tcp = tokio::time::timeout(Duration::from_secs(15), tokio::net::TcpStream::connect((p.host.as_str(), p.port))).await
        .map_err(|_| anyhow!("Zeitüberschreitung beim Verbinden mit {}:{}", p.host, p.port))?
        .with_context(|| format!("{}:{} ist nicht erreichbar", p.host, p.port))?;
    let _ = tcp.set_nodelay(true);
    let pw = p.password.clone();
    let has_pw = !pw.is_empty();
    let vnc = VncConnector::new(tcp)
        .set_auth_method(async move { Ok(pw) })
        .add_encoding(VncEncoding::Tight)
        .add_encoding(VncEncoding::Zrle)
        .add_encoding(VncEncoding::CopyRect)
        .add_encoding(VncEncoding::Raw)
        .add_encoding(VncEncoding::CursorPseudo)
        .add_encoding(VncEncoding::DesktopSizePseudo)
        .add_encoding(VncEncoding::ExtendedDesktopSizePseudo)
        .allow_shared(true)
        .set_pixel_format(PixelFormat::rgba())
        .build().map_err(|e| anyhow!("VNC: {e}"))?
        .try_start().await
        .map_err(|e| {
            let t = e.to_string();
            if t.to_lowercase().contains("auth") || t.to_lowercase().contains("password") {
                anyhow!(if has_pw { "VNC-Anmeldung abgelehnt – Passwort prüfen." } else { "Der VNC-Server verlangt ein Passwort." })
            } else { anyhow!("VNC-Verbindung fehlgeschlagen: {t}") }
        })?
        .finish().map_err(|e| anyhow!("VNC: {e}"))?;

    let mut screen = Screen::new(out);
    let mut fb: Vec<u8> = Vec::new();
    let mut tick = tokio::time::interval(Duration::from_millis(10));
    let mut refresh_at = tokio::time::Instant::now();
    let mut want_size: Option<(u16, u16)> = Some((p.width, p.height));

    let reason = loop {
        tokio::select! {
            ev = input.recv() => match ev {
                None | Some(Input::Disconnect) => break "Getrennt.".to_string(),
                Some(Input::Mouse { x, y, mask }) => {
                    let (x, y) = (x.clamp(0, screen.w.max(1) as i32 - 1) as u16, y.clamp(0, screen.h.max(1) as i32 - 1) as u16);
                    let _ = vnc.input(X11Event::PointerEvent((x, y, mask as u8).into())).await;
                }
                Some(Input::Key { keysym, down }) => { let _ = vnc.input(X11Event::KeyEvent((keysym, down).into())).await; }
                Some(Input::Clipboard(t)) => { let _ = vnc.input(X11Event::CopyText(t)).await; }
                Some(Input::Size { w, h }) => want_size = Some((w, h)),
                Some(Input::Ack(ts)) => screen.ack(ts),
                Some(Input::Trust(_)) => {}   // nur für RDP-Zertifikate
            },
            _ = tick.tick() => {
                loop {
                    match vnc.poll_event().await {
                        Ok(Some(e)) => match e {
                            VncEvent::SetResolution(s) => {
                                fb = vec![0; s.width as usize * s.height as usize * 4];
                                screen.resize(s.width as u32, s.height as u32);
                            }
                            VncEvent::RawImage(r, data) => {
                                let w = screen.w as usize;
                                for row in 0..r.height as usize {
                                    let src = row * r.width as usize * 4;
                                    let dst = ((r.y as usize + row) * w + r.x as usize) * 4;
                                    let n = r.width as usize * 4;
                                    if let (Some(d), Some(s)) = (fb.get_mut(dst..dst + n), data.get(src..src + n)) { d.copy_from_slice(s); }
                                }
                                screen.mark(r.x as u32, r.y as u32, r.width as u32, r.height as u32);
                            }
                            VncEvent::Copy(dst, src) => {
                                let w = screen.w as usize;
                                let n = src.width as usize * 4;
                                let rows: Vec<Vec<u8>> = (0..src.height as usize).filter_map(|row| {
                                    let s = ((src.y as usize + row) * w + src.x as usize) * 4;
                                    fb.get(s..s + n).map(|v| v.to_vec())
                                }).collect();
                                for (row, data) in rows.iter().enumerate() {
                                    let d = ((dst.y as usize + row) * w + dst.x as usize) * 4;
                                    if let Some(t) = fb.get_mut(d..d + n) { t.copy_from_slice(data); }
                                }
                                screen.mark(dst.x as u32, dst.y as u32, dst.width as u32, dst.height as u32);
                            }
                            VncEvent::JpegImage(r, data) => {
                                // selten (nur mit JPEG-Qualitätsstufe): direkt durchreichen
                                if screen.has_dirty() { screen.flush(&fb, false); }
                                let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                                let mut s = encode(&["img", "511", "14", "0", "image/jpeg", &r.x.to_string(), &r.y.to_string()]);
                                s.push_str(&encode(&["blob", "511", &b64]));
                                s.push_str(&encode(&["end", "511"]));
                                screen.out.send(s);
                            }
                            VncEvent::SetCursor(r, data) => {
                                if data.is_empty() { screen.out.send(encode(&["x-cursor", "hidden"])); }
                                else { screen.cursor_rgba(&data, r.width as u32, r.height as u32, r.x as u32, r.y as u32); }
                            }
                            VncEvent::Text(t) => screen.clipboard(&t),
                            VncEvent::Error(e) => return Err(anyhow!("VNC-Fehler: {e}")),
                            _ => {}
                        },
                        Ok(None) => break,
                        Err(_) => {
                            if screen.has_dirty() { screen.flush(&fb, false); }
                            return Ok("Die Verbindung wurde vom Server beendet.".to_string());
                        }
                    }
                }
                if screen.next_due().is_zero() { screen.flush(&fb, false); }
                if refresh_at.elapsed() >= Duration::from_millis(33) {
                    let _ = vnc.input(X11Event::Refresh).await;
                    refresh_at = tokio::time::Instant::now();
                }
                // Größe anpassen, wenn der Server das kann (ExtendedDesktopSize)
                if let Some((w, h)) = want_size {
                    if screen.w > 0 && vnc.desktop_layout().is_some() {
                        want_size = None;
                        if (w as u32, h as u32) != (screen.w, screen.h) {
                            let c = vnc.clone();
                            tokio::spawn(async move { let _ = c.resize_desktop(w, h).await; });
                        }
                    } else if screen.w > 0 { want_size = None; }
                }
            }
        }
    };
    let _ = vnc.close().await;
    Ok(reason)
}
