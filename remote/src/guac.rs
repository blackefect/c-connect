//! Guacamole-Protokoll: Anweisungen kodieren/lesen und das Bild als PNG/JPEG übertragen.

use crate::{Input, Out};
use base64::Engine as _;
use std::collections::HashMap;
use std::io::Read;
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

pub fn encode(elements: &[&str]) -> String {
    let mut s = String::new();
    for (i, e) in elements.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&e.chars().count().to_string());
        s.push('.');
        s.push_str(e);
    }
    s.push(';');
    s
}

/// Eine vollständige Anweisung ab `pos` lesen → (Elemente, neue Position)
fn parse(buf: &str, mut pos: usize) -> Option<(Vec<String>, usize)> {
    let mut elems = Vec::new();
    loop {
        let rest = &buf[pos..];
        let dot = rest.find('.')?;
        let len: usize = rest[..dot].trim().parse().ok()?;
        let start = pos + dot + 1;
        let mut end = start;
        let mut chars = buf[start..].chars();
        for _ in 0..len {
            end += chars.next()?.len_utf8();
        }
        let sep = buf[end..].chars().next()?;
        elems.push(buf[start..end].to_string());
        pos = end + 1;
        if sep == ';' {
            return Some((elems, pos));
        }
    }
}

/// Zerlegt Guacamole-Anweisungen der Oberfläche (aus stdin oder WebSocket) in `Input`
#[derive(Default)]
pub struct InParser {
    buf: String,
    clip: HashMap<String, String>,
}

impl InParser {
    /// Text anhängen; fertige Eingaben nach `out`, Antworten auf Pings (WebSocket-Tunnel) nach `replies`
    pub fn feed(&mut self, data: &str, out: &mut Vec<Input>, replies: &mut Vec<String>) {
        self.buf.push_str(data);
        let b64 = base64::engine::general_purpose::STANDARD;
        let mut pos = 0;
        while let Some((el, np)) = parse(&self.buf, pos) {
            pos = np;
            let num = |i: usize| el.get(i).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
            let ev = match el[0].as_str() {
                // interne Anweisung des WebSocket-Tunnels: Ping unverändert zurückschicken
                "" => {
                    if el.get(1).map(String::as_str) == Some("ping") {
                        let refs: Vec<&str> = el.iter().map(String::as_str).collect();
                        replies.push(encode(&refs));
                    }
                    None
                }
                "mouse" => Some(Input::Mouse { x: num(1) as i32, y: num(2) as i32, mask: num(3) as u32 }),
                "key" => Some(Input::Key { keysym: num(1) as u32, down: num(2) != 0 }),
                // Breite gerade (MS-RDPEDISP), sonst passt der Server sie an und es käme zu wiederholten Größenänderungen
                "size" => Some(Input::Size { w: (num(1).clamp(200, 8192) as u16) & !1, h: num(2).clamp(200, 8192) as u16 }),
                "clipboard" => {
                    if el.get(2).is_some_and(|m| m.starts_with("text/")) {
                        self.clip.insert(el[1].clone(), String::new());
                    }
                    None
                }
                "blob" => {
                    if let (Some(acc), Some(data)) = (self.clip.get_mut(&el[1]), el.get(2)) {
                        if let Ok(bytes) = b64.decode(data) {
                            acc.push_str(&String::from_utf8_lossy(&bytes));
                        }
                    }
                    None
                }
                "end" => self.clip.remove(&el[1]).map(Input::Clipboard),
                "disconnect" => Some(Input::Disconnect),
                "x-trust" => Some(Input::Trust(el.get(1).map(String::as_str) == Some("1"))),
                "sync" => Some(Input::Ack(num(1) as u64)),
                _ => None,
            };
            if let Some(ev) = ev { out.push(ev); }
        }
        self.buf.drain(..pos);
    }
}

/// Liest stdin (blockierend) und übersetzt die Anweisungen in `Input`
pub fn read_input(tx: mpsc::UnboundedSender<Input>) {
    let mut stdin = std::io::stdin().lock();
    let mut raw = vec![0u8; 65536];
    let mut pending: Vec<u8> = Vec::new();
    let mut parser = InParser::default();
    loop {
        let n = match stdin.read(&mut raw) {
            Ok(0) | Err(_) => { let _ = tx.send(Input::Disconnect); return; }
            Ok(n) => n,
        };
        pending.extend_from_slice(&raw[..n]);
        let valid = match std::str::from_utf8(&pending) { Ok(t) => t.len(), Err(e) => e.valid_up_to() };
        let text = String::from_utf8(pending.drain(..valid).collect()).unwrap();
        let (mut evs, mut replies) = (Vec::new(), Vec::new());
        parser.feed(&text, &mut evs, &mut replies);
        for ev in evs {
            if tx.send(ev).is_err() { return; }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect { pub x: u32, pub y: u32, pub w: u32, pub h: u32 }
impl Rect {
    fn right(&self) -> u32 { self.x + self.w }
    fn bottom(&self) -> u32 { self.y + self.h }
    fn union(&self, o: &Rect) -> Rect {
        let x = self.x.min(o.x); let y = self.y.min(o.y);
        Rect { x, y, w: self.right().max(o.right()) - x, h: self.bottom().max(o.bottom()) - y }
    }
    /// überlappend oder höchstens `gap` Pixel auseinander
    fn near(&self, o: &Rect, gap: u32) -> bool {
        self.x <= o.right() + gap && o.x <= self.right() + gap && self.y <= o.bottom() + gap && o.y <= self.bottom() + gap
    }
    fn area(&self) -> u64 { self.w as u64 * self.h as u64 }
}

/// Bildschirmzustand auf der Oberflächenseite: geänderte Bereiche sammeln und gebündelt senden
pub struct Screen {
    pub w: u32,
    pub h: u32,
    dirty: Vec<Rect>,
    lossy: Vec<Rect>,
    last_flush: Instant,
    last_change: Instant,
    stream: u32,
    start: Instant,
    pub out: Out,
    // Messwerte fürs Protokoll: Frames, Bilder (png/jpeg), Bytes, Pixel, Kodierzeit
    st: (u64, u64, u64, u64, u64, Duration, Instant),
    lat: (u64, u64, u64), // Anzahl, Summe, Maximum der Anzeige-Verzögerung (ms)
}

impl Screen {
    pub fn new(out: Out) -> Self {
        Screen { w: 0, h: 0, dirty: vec![], lossy: vec![],
                 last_flush: Instant::now() - Duration::from_secs(5), last_change: Instant::now(),
                 stream: 0, start: Instant::now(), out, st: (0, 0, 0, 0, 0, Duration::ZERO, Instant::now()), lat: (0, 0, 0) }
    }

    pub fn resize(&mut self, w: u32, h: u32) {
        self.w = w; self.h = h;
        self.dirty.clear(); self.lossy.clear();
        self.out.send(encode(&["size", "0", &w.to_string(), &h.to_string()]));
        self.mark(0, 0, w, h);
    }

    pub fn mark(&mut self, x: u32, y: u32, w: u32, h: u32) {
        if x >= self.w || y >= self.h || w == 0 || h == 0 { return; }
        let mut r = Rect { x, y, w: w.min(self.w - x), h: h.min(self.h - y) };
        self.last_change = Instant::now();
        // mit benachbarten Bereichen zusammenfassen
        let mut i = 0;
        while i < self.dirty.len() {
            if self.dirty[i].near(&r, 16) {
                r = r.union(&self.dirty.swap_remove(i));
                i = 0;
            } else {
                i += 1;
            }
        }
        self.dirty.push(r);
        if self.dirty.len() > 24 {
            let all = self.dirty.drain(..).reduce(|a, b| a.union(&b)).unwrap();
            self.dirty.push(all);
        }
    }

    pub fn has_dirty(&self) -> bool { !self.dirty.is_empty() }

    /// Bestätigung der Oberfläche: Bild mit Zeitstempel `ts` ist angezeigt
    pub fn ack(&mut self, ts: u64) {
        let now = self.start.elapsed().as_millis() as u64;
        if ts > now { return; }
        let d = now - ts;
        self.lat = (self.lat.0 + 1, self.lat.1 + d, self.lat.2.max(d));
    }

    /// Zeit bis zum nächsten sinnvollen flush (Bildrate ~30/s; Nachschärfen nach Ruhe)
    pub fn next_due(&self) -> Duration {
        if !self.dirty.is_empty() {
            Duration::from_millis(16).saturating_sub(self.last_flush.elapsed())
        } else if !self.lossy.is_empty() {
            Duration::from_millis(350).saturating_sub(self.last_change.elapsed())
        } else {
            Duration::from_secs(3600)
        }
    }

    /// Geänderte Bereiche aus dem Bildpuffer (RGBA bzw. BGRA, Zeilenlänge = w) senden
    pub fn flush(&mut self, fb: &[u8], bgr: bool) {
        let busy = self.last_flush.elapsed() < Duration::from_millis(150);
        let rects: Vec<Rect> = std::mem::take(&mut self.dirty);
        let total: u64 = rects.iter().map(|r| r.area()).sum();
        // große, sich schnell ändernde Flächen (Videos, Scrollen) als JPEG, sonst verlustfrei
        let mut jobs: Vec<(Rect, bool)> = rects.iter().map(|r| (*r, busy && total > 120_000 && r.area() > 20_000)).collect();
        for (r, lossy) in &jobs {
            if *lossy { self.lossy.push(*r); } else { self.lossy.retain(|l| !(r.x <= l.x && r.y <= l.y && r.right() >= l.right() && r.bottom() >= l.bottom())); }
        }
        // nach einer Ruhepause JPEG-Bereiche verlustfrei nachschärfen
        if rects.is_empty() && !self.lossy.is_empty() && self.last_change.elapsed() >= Duration::from_millis(350) {
            let all = std::mem::take(&mut self.lossy).into_iter().reduce(|a, b| a.union(&b)).unwrap();
            jobs.push((all, false));
        }
        if jobs.is_empty() { return; }
        // große Bereiche in Streifen teilen, damit alle Kerne mitarbeiten
        let mut parts: Vec<(Rect, bool)> = Vec::new();
        for (r, lossy) in jobs {
            let bands = ((r.area() / 150_000) as u32).clamp(1, 8).min(r.h / 16).max(1);
            let step = r.h.div_ceil(bands);
            let mut y = r.y;
            while y < r.bottom() {
                let h = step.min(r.bottom() - y);
                parts.push((Rect { x: r.x, y, w: r.w, h }, lossy));
                y += h;
            }
        }
        let t0 = Instant::now();
        let w = self.w;
        let encoded: Vec<Option<(&'static str, Vec<u8>)>> = if parts.len() == 1 {
            vec![encode_rect(fb, w, bgr, parts[0].0, parts[0].1)]
        } else {
            std::thread::scope(|sc| {
                let hs: Vec<_> = parts.iter().map(|(r, l)| sc.spawn(move || encode_rect(fb, w, bgr, *r, *l))).collect();
                hs.into_iter().map(|h| h.join().ok().flatten()).collect()
            })
        };
        self.st.5 += t0.elapsed();
        let mut s = String::new();
        for ((r, lossy), e) in parts.iter().zip(encoded) {
            let Some((mime, data)) = e else { continue };
            if *lossy { self.st.2 += 1 } else { self.st.1 += 1 }
            self.st.3 += data.len() as u64 * 4 / 3;
            self.st.4 += r.area();
            self.stream = (self.stream + 1) % 512;
            let sid = self.stream.to_string();
            let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
            s.push_str(&encode(&["img", &sid, "14", "0", mime, &r.x.to_string(), &r.y.to_string()]));
            s.push_str(&encode(&["blob", &sid, &b64]));
            s.push_str(&encode(&["end", &sid]));
        }
        if s.is_empty() { return; }
        self.st.0 += 1;
        if self.st.6.elapsed() >= Duration::from_secs(10) {
            let secs = self.st.6.elapsed().as_secs_f64();
            eprintln!("vm-remote: {:.1} Bilder/s, {} PNG + {} JPEG, {:.1} MB/s, {:.1} MPixel/s, Kodieren {:.1} ms/Bild",
                self.st.0 as f64 / secs, self.st.1, self.st.2, self.st.3 as f64 / secs / 1e6, self.st.4 as f64 / secs / 1e6,
                self.st.5.as_secs_f64() * 1000.0 / self.st.0.max(1) as f64);
            eprintln!("vm-remote: Anzeige-Verzögerung Ø {} ms, max {} ms ({} Bestätigungen)",
                self.lat.1 / self.lat.0.max(1), self.lat.2, self.lat.0);
            self.st = (0, 0, 0, 0, 0, Duration::ZERO, Instant::now());
            self.lat = (0, 0, 0);
        }
        s.push_str(&encode(&["sync", &self.start.elapsed().as_millis().to_string()]));
        self.out.send(s);
        self.last_flush = Instant::now();
    }

    /// Mauszeiger setzen: RGBA-Bild mit Hotspot (eigene Anweisung, siehe sessions.js)
    pub fn cursor_rgba(&self, rgba: &[u8], w: u32, h: u32, hx: u32, hy: u32) {
        if w == 0 || h == 0 { return self.out.send(encode(&["x-cursor", "hidden"])); }
        let mut v = Vec::new();
        {
            let mut e = png::Encoder::new(&mut v, w, h);
            e.set_color(png::ColorType::Rgba);
            e.set_depth(png::BitDepth::Eight);
            let Ok(mut wr) = e.write_header() else { return };
            if wr.write_image_data(rgba).is_err() { return; }
        }
        let b64 = base64::engine::general_purpose::STANDARD.encode(&v);
        self.out.send(encode(&["x-cursor", "image", &hx.to_string(), &hy.to_string(), &b64]));
    }

    pub fn clipboard(&mut self, text: &str) {
        self.stream = (self.stream + 1) % 512;
        let sid = self.stream.to_string();
        let b64 = base64::engine::general_purpose::STANDARD.encode(text.as_bytes());
        let mut s = encode(&["clipboard", &sid, "text/plain"]);
        s.push_str(&encode(&["blob", &sid, &b64]));
        s.push_str(&encode(&["end", &sid]));
        self.out.send(s);
    }
}

/// Bereich aus dem Bildpuffer als PNG bzw. JPEG kodieren
fn encode_rect(fb: &[u8], w: u32, bgr: bool, r: Rect, lossy: bool) -> Option<(&'static str, Vec<u8>)> {
    let (r_i, b_i) = if bgr { (2, 0) } else { (0, 2) };
    let mut rgb = Vec::with_capacity((r.w * r.h * 3) as usize);
    for y in r.y..r.y + r.h {
        let row = ((y * w + r.x) * 4) as usize;
        let line = fb.get(row..row + (r.w * 4) as usize)?;
        for px in line.chunks_exact(4) {
            rgb.extend_from_slice(&[px[r_i], px[1], px[b_i]]);
        }
    }
    if lossy { Some(("image/jpeg", jpeg(&rgb, r.w, r.h)?)) } else { Some(("image/png", png(&rgb, r.w, r.h)?)) }
}

fn png(rgb: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
    let mut v = Vec::with_capacity(rgb.len() / 4);
    {
        let mut e = png::Encoder::new(&mut v, w, h);
        e.set_color(png::ColorType::Rgb);
        e.set_depth(png::BitDepth::Eight);
        e.set_compression(png::Compression::Fastest);
        e.set_filter(png::Filter::Up);
        let mut wr = e.write_header().ok()?;
        wr.write_image_data(rgb).ok()?;
    }
    Some(v)
}

fn jpeg(rgb: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
    if w > u16::MAX as u32 || h > u16::MAX as u32 { return None; }
    let mut v = Vec::new();
    let e = jpeg_encoder::Encoder::new(&mut v, 82);
    e.encode(rgb, w as u16, h as u16, jpeg_encoder::ColorType::Rgb).ok()?;
    Some(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trust_antwort() {
        let mut parser = InParser::default();
        let (mut evs, mut replies) = (Vec::new(), Vec::new());
        parser.feed(&(encode(&["x-trust", "1"]) + &encode(&["x-trust", "0"])), &mut evs, &mut replies);
        assert!(matches!(evs.as_slice(), [Input::Trust(true), Input::Trust(false)]));
    }
    #[test]
    fn roundtrip() {
        let e = encode(&["key", "äöü", ""]);
        assert_eq!(e, "3.key,3.äöü,0.;");
        let (el, pos) = parse(&(e.clone() + "4.sync,1.1;"), 0).unwrap();
        assert_eq!(el, vec!["key", "äöü", ""]);
        assert_eq!(pos, e.len());
    }
    #[test]
    fn merge() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut s = Screen::new(Out(tx));
        s.w = 1000; s.h = 1000;
        s.mark(0, 0, 10, 10); s.mark(20, 0, 10, 10); s.mark(500, 500, 10, 10);
        assert_eq!(s.dirty.len(), 2);
        assert!(s.dirty.contains(&Rect { x: 0, y: 0, w: 30, h: 10 }));
    }
}
