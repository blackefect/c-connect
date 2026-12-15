//! RDP über IronRDP: Verbindungsaufbau (TLS/NLA), Sitzung, Bild, Zeiger, Zwischenablage.

use crate::guac::Screen;
use crate::keys::{self, Rdp};
use crate::{Input, Out, Params};
use anyhow::{anyhow, Context};
use ironrdp::cliprdr::backend::CliprdrBackend;
use ironrdp::cliprdr::pdu::{
    ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags, FileContentsRequest, FileContentsResponse,
    FormatDataRequest, FormatDataResponse, LockDataId, OwnedFormatDataResponse,
};
use ironrdp::connector::{self, ConnectionResult, Credentials, DesktopSize};
use ironrdp::core::WriteBuf;
use ironrdp::displaycontrol::client::DisplayControlClient;
use ironrdp::graphics::image_processing::PixelFormat;
use ironrdp::input::{Database, MouseButton, MousePosition, Operation, Scancode, WheelRotations};
use ironrdp::pdu::rdp::capability_sets::{client_codecs_capabilities, MajorPlatformType};
use ironrdp::pdu::rdp::client_info::{PerformanceFlags, TimezoneInfo};
use ironrdp::session::image::DecodedImage;
use ironrdp::session::{fast_path, ActiveStage, ActiveStageBuilder, ActiveStageOutput};
use ironrdp::connector::connection_activation::ConnectionActivationState;
use ironrdp_tokio::{single_sequence_step_read, split_tokio_framed, FramedWrite as _};
use std::collections::HashMap;
use tokio::io::{AsyncRead, AsyncWrite, AsyncReadExt as _, AsyncWriteExt as _};
use tokio::sync::mpsc;

trait AsyncReadWrite: AsyncRead + AsyncWrite {}
impl<T> AsyncReadWrite for T where T: AsyncRead + AsyncWrite {}
type UpgradedFramed = ironrdp_tokio::TokioFramed<Box<dyn AsyncReadWrite + Unpin + Send + Sync>>;

// ---------- Zwischenablage ----------
#[derive(Debug)]
enum ClipEv {
    Ready,
    RemoteCopy(bool),
    DataRequest(ClipboardFormatId),
    DataResponse(String),
}

#[derive(Debug)]
struct ClipBackend(mpsc::UnboundedSender<ClipEv>);
ironrdp::core::impl_as_any!(ClipBackend);

impl CliprdrBackend for ClipBackend {
    fn temporary_directory(&self) -> &str { ".cliprdr" }
    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags { ClipboardGeneralCapabilityFlags::empty() }
    fn on_ready(&mut self) { let _ = self.0.send(ClipEv::Ready); }
    fn on_request_format_list(&mut self) { let _ = self.0.send(ClipEv::Ready); }
    fn on_process_negotiated_capabilities(&mut self, _: ClipboardGeneralCapabilityFlags) {}
    fn on_remote_copy(&mut self, formats: &[ClipboardFormat]) {
        let _ = self.0.send(ClipEv::RemoteCopy(formats.iter().any(|f| f.id == ClipboardFormatId::CF_UNICODETEXT)));
    }
    fn on_format_data_request(&mut self, r: FormatDataRequest) { let _ = self.0.send(ClipEv::DataRequest(r.format)); }
    fn on_format_data_response(&mut self, r: FormatDataResponse<'_>) {
        if !r.is_error() {
            if let Ok(t) = r.to_unicode_string() { let _ = self.0.send(ClipEv::DataResponse(t)); }
        }
    }
    fn on_file_contents_request(&mut self, _: FileContentsRequest) {}
    fn on_file_contents_response(&mut self, _: FileContentsResponse<'_>) {}
    fn on_lock(&mut self, _: LockDataId) {}
    fn on_unlock(&mut self, _: LockDataId) {}
}

// ---------- Kerberos-KDC (nur TCP), für NTLM nicht nötig ----------
struct Kdc;
impl ironrdp_tokio::NetworkClient for Kdc {
    async fn send(&mut self, req: &connector::sspi::generator::NetworkRequest) -> connector::ConnectorResult<Vec<u8>> {
        use connector::sspi::network_client::NetworkProtocol;
        if !matches!(req.protocol, NetworkProtocol::Tcp) {
            return Err(connector::general_err!("Kerberos über UDP/HTTP wird nicht unterstützt"));
        }
        let addr = format!("{}:{}", req.url.host_str().unwrap_or_default(), req.url.port().unwrap_or(88));
        let io = |e: std::io::Error| connector::custom_err!("KDC", e);
        let mut s = tokio::net::TcpStream::connect(addr).await.map_err(io)?;
        s.write_all(&req.data).await.map_err(io)?;
        let len = s.read_u32().await.map_err(io)? as usize;
        let mut buf = vec![0; len + 4];
        buf[..4].copy_from_slice(&(len as u32).to_be_bytes());
        s.read_exact(&mut buf[4..]).await.map_err(io)?;
        Ok(buf)
    }
}

/// Skalierung der Windows-Oberfläche in Prozent passend zur Pixeldichte des Bildschirms
/// (Retina: 200 %). Die Desktopgröße kommt in echten Pixeln, so bleibt die Oberfläche gleich groß
/// wie auf einem normalen Bildschirm, nur schärfer. Erlaubt sind 100–500 % (MS-RDPBCGR).
fn scale_factor(p: &Params) -> u32 {
    (p.dpi * 100 / 96).clamp(100, 500)
}

fn config(p: &Params, width: u16, height: u16) -> anyhow::Result<connector::Config> {
    let codecs = client_codecs_capabilities(&[]).map_err(|e| anyhow!(e))?;
    let (user, domain) = match p.user.split_once('\\') {
        Some((d, u)) if p.domain.is_empty() => (u.to_string(), Some(d.to_string())),
        _ => (p.user.clone(), (!p.domain.is_empty()).then(|| p.domain.clone())),
    };
    Ok(connector::Config {
        desktop_size: DesktopSize { width, height },
        desktop_scale_factor: if p.dpi > 96 { scale_factor(p) } else { 0 },
        enable_tls: true,
        // ohne Passwort keine NLA: dann zeigt der Server seinen Anmeldebildschirm
        enable_credssp: !p.password.is_empty(),
        credentials: Credentials::UsernamePassword { username: user, password: p.password.clone() },
        domain,
        client_build: 0,
        client_name: "Verbindungsmgr".to_string(),
        keyboard_type: ironrdp::pdu::gcc::KeyboardType::IbmEnhanced,
        keyboard_subtype: 0,
        keyboard_functional_keys_count: 12,
        keyboard_layout: keys::layout_id(&p.keyboard),
        ime_file_name: String::new(),
        bitmap: Some(connector::BitmapConfig { lossy_compression: true, color_depth: 32, codecs }),
        dig_product_id: String::new(),
        client_dir: "C:\\Windows\\System32\\mstscax.dll".to_string(),
        alternate_shell: String::new(),
        work_dir: String::new(),
        platform: if cfg!(windows) { MajorPlatformType::WINDOWS } else if cfg!(target_os = "macos") { MajorPlatformType::MACINTOSH } else { MajorPlatformType::UNIX },
        hardware_id: None,
        request_data: None,
        autologon: !p.password.is_empty(),
        enable_audio_playback: false,
        // „Schnell“ (Standard): ohne Hintergrundbild, Animationen, Fensterinhalt beim Ziehen und
        // Desktop-Effekte – spart viel Bildübertragung; Schrift-Glättung bleibt an
        performance_flags: if p.quality == "full" {
            PerformanceFlags::ENABLE_FONT_SMOOTHING | PerformanceFlags::ENABLE_DESKTOP_COMPOSITION
        } else {
            PerformanceFlags::ENABLE_FONT_SMOOTHING | PerformanceFlags::DISABLE_WALLPAPER | PerformanceFlags::DISABLE_FULLWINDOWDRAG
                | PerformanceFlags::DISABLE_MENUANIMATIONS | PerformanceFlags::DISABLE_CURSOR_SHADOW
        },
        license_cache: None,
        timezone_info: TimezoneInfo::default(),
        compression_type: None,
        enable_server_pointer: true,
        pointer_software_rendering: false,
        multitransport_flags: None,
    })
}

async fn connect(p: &Params, width: u16, height: u16, clip_tx: mpsc::UnboundedSender<ClipEv>, out: &Out,
                 input: &mut mpsc::UnboundedReceiver<Input>) -> anyhow::Result<(ConnectionResult, UpgradedFramed)> {
    let stream = tokio::time::timeout(std::time::Duration::from_secs(15),
        tokio::net::TcpStream::connect((p.host.as_str(), p.port))).await
        .map_err(|_| anyhow!("Zeitüberschreitung beim Verbinden mit {}:{}", p.host, p.port))?
        .with_context(|| format!("{}:{} ist nicht erreichbar", p.host, p.port))?;
    let _ = stream.set_nodelay(true);
    let client_addr = stream.local_addr()?;
    let mut framed = ironrdp_tokio::TokioFramed::new(stream);

    let drdynvc = ironrdp::dvc::DrdynvcClient::new()
        .with_dynamic_channel(DisplayControlClient::new(|_| Ok(Vec::new())));
    let mut connector = connector::ClientConnector::new(config(p, width, height)?, client_addr)
        .with_static_channel(drdynvc)
        .with_static_channel(ironrdp::cliprdr::Cliprdr::new(Box::new(ClipBackend(clip_tx))));

    let should_upgrade = ironrdp_tokio::connect_begin(&mut framed, &mut connector).await.map_err(friendly)?;
    let (initial, leftover) = framed.into_inner();
    let (tls, cert) = ironrdp_tls::upgrade(initial, &p.host).await.context("TLS-Verbindung fehlgeschlagen")?;

    // IronRDP nimmt jedes Server-Zertifikat an. Wie bei SSH: Fingerabdruck merken (Feld rdpCert der
    // Verbindung) und bei unbekanntem oder geändertem Zertifikat nachfragen – bevor Anmeldedaten
    // (NLA/CredSSP) den Server erreichen.
    let der = tls.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| c.as_ref().to_vec())
        .ok_or_else(|| anyhow!("Der Server hat kein Zertifikat geschickt"))?;
    let fp = fingerprint(&der);
    if !fp.eq_ignore_ascii_case(p.cert_pin.trim()) {
        let status = if p.cert_pin.trim().is_empty() { "new" } else { "changed" };
        eprintln!("vm-remote: Server-Zertifikat {status} ({fp}) – frage nach");
        out.send(crate::guac::encode(&["x-cert", status, &fp, &cert.tbs_certificate.subject.to_string(),
                                       &cert.tbs_certificate.issuer.to_string()]));
        if !wait_trust(input).await {
            return Err(anyhow!("Dem Zertifikat des Servers wurde nicht vertraut – Verbindung abgebrochen."));
        }
    }
    let upgraded = ironrdp_tokio::mark_as_upgraded(should_upgrade, &mut connector);
    let erased: Box<dyn AsyncReadWrite + Unpin + Send + Sync> = Box::new(tls);
    let mut framed = ironrdp_tokio::TokioFramed::new_with_leftover(erased, leftover);
    let key = ironrdp_tls::extract_tls_server_public_key(&cert)
        .ok_or_else(|| anyhow!("Öffentlicher Schlüssel des Servers nicht lesbar"))?.to_owned();
    let result = ironrdp_tokio::connect_finalize(upgraded, connector, &mut framed, &mut Kdc,
        connector::ServerName::new(p.host.clone()), key, None).await.map_err(friendly)?;
    Ok((result, framed))
}

/// SHA-256-Fingerabdruck eines Zertifikats (DER) im Format AA:BB:… (wie bei Web-Zertifikaten)
fn fingerprint(der: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

/// Auf die Antwort der Oberfläche warten; Eingaben vor dem Verbindungsaufbau (Maus, Tasten) verfallen
async fn wait_trust(input: &mut mpsc::UnboundedReceiver<Input>) -> bool {
    while let Some(ev) = input.recv().await {
        match ev {
            Input::Trust(ok) => return ok,
            Input::Disconnect => return false,
            _ => {}
        }
    }
    false
}

fn friendly(e: connector::ConnectorError) -> anyhow::Error {
    let t = format!("{e:#}");
    let l = t.to_lowercase();
    let mut chain = format!("{e:?}");
    let mut src = std::error::Error::source(&e);
    while let Some(s) = src { chain.push_str(&format!(" ← {s}")); src = s.source(); }
    eprintln!("vm-remote: Verbindungsfehler: {t}\n  Details: {chain}");
    // Windows-Statuscode der Anmeldung (NTSTATUS) in Klartext
    let reason = [
        ("0xc000006d", "Benutzername oder Passwort falsch. Bei Windows-PCs mit Microsoft-Konto: als Benutzer die E-Mail-Adresse und das Konto-Passwort (nicht die PIN) verwenden."),
        ("0xc000006a", "Passwort falsch."),
        ("0xc0000064", "Diesen Benutzer gibt es auf dem Server nicht."),
        ("0xc0000234", "Das Konto ist gesperrt (zu viele Fehlversuche)."),
        ("0xc0000072", "Das Konto ist deaktiviert."),
        ("0xc0000071", "Das Passwort ist abgelaufen."),
        ("0xc0000224", "Das Passwort muss geändert werden – bitte einmal direkt am Rechner anmelden."),
        ("0xc000006e", "Für dieses Konto gelten Anmeldeeinschränkungen (z. B. leeres Passwort oder Uhrzeit)."),
        ("0xc000015b", "Das Konto darf sich nicht per Remotedesktop anmelden (Gruppe „Remotedesktopbenutzer“ prüfen)."),
        ("0xc0000193", "Das Konto ist abgelaufen."),
    ].iter().find(|(c, _)| chain.to_lowercase().contains(c)).map(|(_, r)| *r);
    if let Some(r) = reason {
        return anyhow!("Anmeldung abgelehnt: {r}");
    }
    if l.contains("negotiation failure") && (l.contains("credssp") || l.contains("hybrid")) {
        anyhow!("Der Server verlangt eine Anmeldung per NLA – bitte Benutzer und Passwort hinterlegen.")
    } else if l.contains("logon") || l.contains("credssp") || l.contains("auth") || l.contains("0xc000006d") {
        anyhow!("Anmeldung abgelehnt – Benutzer, Domäne oder Passwort prüfen.\n({t})")
    } else if l.contains("hybrid") || l.contains("nla") || l.contains("negotiation") {
        anyhow!("Der Server verlangt eine Anmeldung per NLA – bitte ein Passwort hinterlegen.\n({t})")
    } else {
        anyhow!("RDP-Verbindung fehlgeschlagen: {t}")
    }
}

pub async fn run(p: Params, out: Out, mut input: mpsc::UnboundedReceiver<Input>) -> anyhow::Result<String> {
    let (clip_tx, mut clip_rx) = mpsc::unbounded_channel();
    eprintln!("vm-remote: RDP {}:{} als {:?} (Passwort: {}), {}x{} @ {} dpi", p.host, p.port, p.user,
        if p.password.is_empty() { "nein" } else { "ja" }, p.width, p.height, p.dpi);
    let (result, framed) = connect(&p, p.width, p.height, clip_tx, &out, &mut input).await?;
    eprintln!("vm-remote: verbunden, Desktop {}x{}, Zeiger vom Server: {}", result.desktop_size.width,
        result.desktop_size.height, result.enable_server_pointer);
    let mut stats = (0u64, std::time::Instant::now());

    let (mut reader, mut writer) = split_tokio_framed(framed);
    let mut size = result.desktop_size;
    let mut image = DecodedImage::new(PixelFormat::RgbA32, size.width, size.height);
    let activation_factory = result.activation_factory;
    let mut stage: ActiveStage = ActiveStageBuilder {
        static_channels: result.static_channels,
        user_channel_id: result.user_channel_id,
        io_channel_id: result.io_channel_id,
        message_channel_id: result.message_channel_id,
        share_id: result.share_id,
        compression_type: result.compression_type,
        enable_server_pointer: result.enable_server_pointer,
        pointer_software_rendering: result.pointer_software_rendering,
    }.build();

    let mut screen = Screen::new(out);
    screen.resize(size.width as u32, size.height as u32);
    let mut db = Database::new();
    let layout = keys::layout_id(&p.keyboard);
    let mut held: HashMap<u32, Rdp> = HashMap::new();
    let (mut ctrl, mut alt, mut win, mut shift_l, mut shift_r) = (false, false, false, false, false);
    let mut last_mask = 0u32;
    let mut local_clip = String::new();
    let mut want_size: Option<(u16, u16)> = None;

    let reason = 'outer: loop {
        let outputs: Vec<ActiveStageOutput> = tokio::select! {
            frame = reader.read_pdu() => {
                let Ok((action, payload)) = frame else { break 'outer "Die Verbindung zum Server wurde unterbrochen.".to_string() };
                // nicht lesbare Daten mitten in der Sitzung: meist hat der Server sie beendet
                // (z. B. weil sich derselbe Benutzer von anderswo angemeldet hat)
                match stage.process(&mut image, action, &payload) {
                    Ok(o) => o,
                    Err(_) => break 'outer "Die Sitzung wurde vom Server beendet – vielleicht hat sich derselbe Benutzer an anderer Stelle angemeldet.".to_string(),
                }
            }
            ev = input.recv() => {
                let Some(ev) = ev else { break 'outer "Getrennt.".to_string() };
                let mut ops: Vec<Operation> = Vec::new();
                match ev {
                    Input::Mouse { x, y, mask } => {
                        let pos = MousePosition { x: x.clamp(0, size.width as i32 - 1) as u16, y: y.clamp(0, size.height as i32 - 1) as u16 };
                        ops.push(Operation::MouseMove(pos));
                        for (bit, b) in [(1, MouseButton::Left), (2, MouseButton::Middle), (4, MouseButton::Right)] {
                            if mask & bit != last_mask & bit {
                                ops.push(if mask & bit != 0 { Operation::MouseButtonPressed(b) } else { Operation::MouseButtonReleased(b) });
                            }
                        }
                        if mask & 8 != 0 && last_mask & 8 == 0 { ops.push(Operation::WheelRotations(WheelRotations { is_vertical: true, rotation_units: 120 })); }
                        if mask & 16 != 0 && last_mask & 16 == 0 { ops.push(Operation::WheelRotations(WheelRotations { is_vertical: true, rotation_units: -120 })); }
                        last_mask = mask;
                    }
                    Input::Key { keysym, down } => {
                        match keysym {
                            0xffe3 | 0xffe4 => ctrl = down, 0xffe9 => alt = down, 0xffeb | 0xffec => win = down,
                            0xffe1 => shift_l = down, 0xffe2 => shift_r = down, _ => {}
                        }
                        let k = if down { keys::translate(keysym, ctrl || alt || win, layout) } else {
                            held.remove(&keysym).unwrap_or(Rdp::Ignore)
                        };
                        match k {
                            Rdp::Scancode(e, c) => {
                                ops.push(if down { Operation::KeyPressed(Scancode::from_u8(e, c)) } else { Operation::KeyReleased(Scancode::from_u8(e, c)) });
                                if down { held.insert(keysym, Rdp::Scancode(e, c)); }
                            }
                            // Zeichen als Ganzes senden und Umschalt dabei kurz lösen: manche Server
                            // (z. B. xrdp) werten gedrückte Modifikatoren sonst zusätzlich aus
                            Rdp::Unicode(ch) if down => {
                                let shifts: Vec<Scancode> = [(shift_l, 0x2A), (shift_r, 0x36)].iter()
                                    .filter(|(on, _)| *on).map(|(_, c)| Scancode::from_u8(false, *c)).collect();
                                ops.extend(shifts.iter().map(|s| Operation::KeyReleased(*s)));
                                ops.push(Operation::UnicodeKeyPressed(ch));
                                ops.push(Operation::UnicodeKeyReleased(ch));
                                ops.extend(shifts.iter().map(|s| Operation::KeyPressed(*s)));
                            }
                            _ => {}
                        }
                    }
                    Input::Size { w, h } => { want_size = Some((w, h)); }
                    Input::Ack(ts) => screen.ack(ts),
                    Input::Trust(_) => {}   // nur beim Verbindungsaufbau von Bedeutung
                    Input::Clipboard(t) => {
                        local_clip = t;
                        if let Some(c) = stage.get_svc_processor_mut::<ironrdp::cliprdr::CliprdrClient>() {
                            if let Ok(m) = c.initiate_copy(&[ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)]) {
                                let f = stage.process_svc_processor_messages(m).map_err(|e| anyhow!("{e}"))?;
                                writer.write_all(&f).await?;
                            }
                        }
                    }
                    Input::Disconnect => {
                        if let Ok(o) = stage.graceful_shutdown() {
                            for x in o { if let ActiveStageOutput::ResponseFrame(f) = x { let _ = writer.write_all(&f).await; } }
                        }
                        break 'outer "Getrennt.".to_string();
                    }
                }
                if ops.is_empty() { Vec::new() } else {
                    let evs = db.apply(ops);
                    stage.process_fastpath_input(&mut image, &evs).map_err(|e| anyhow!("{e}"))?
                }
            }
            c = clip_rx.recv() => {
                let Some(c) = c else { continue };
                let Some(cl) = stage.get_svc_processor_mut::<ironrdp::cliprdr::CliprdrClient>() else { continue };
                let msgs = match c {
                    ClipEv::Ready => cl.initiate_copy(&if local_clip.is_empty() { vec![] } else { vec![ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)] }).ok(),
                    ClipEv::RemoteCopy(true) => cl.initiate_paste(ClipboardFormatId::CF_UNICODETEXT).ok(),
                    ClipEv::RemoteCopy(false) => None,
                    ClipEv::DataRequest(f) => cl.submit_format_data(if f == ClipboardFormatId::CF_UNICODETEXT {
                        OwnedFormatDataResponse::new_unicode_string(&local_clip)
                    } else { OwnedFormatDataResponse::new_error() }).ok(),
                    ClipEv::DataResponse(t) => { let t = t.trim_end_matches('\0').to_string(); if !t.is_empty() { screen.clipboard(&t); } None }
                };
                if let Some(m) = msgs {
                    let f = stage.process_svc_processor_messages(m).map_err(|e| anyhow!("{e}"))?;
                    writer.write_all(&f).await?;
                }
                Vec::new()
            }
            _ = tokio::time::sleep(screen.next_due()) => {
                screen.flush(image.data(), false);
                // Fenstergröße nachführen, sobald der Kanal dafür bereit ist
                if let Some((w, h)) = want_size {
                    if (w, h) == (size.width, size.height) { want_size = None; }
                    else if let Some(f) = stage.encode_resize(w as u32, h as u32, Some(scale_factor(&p)), None) {
                        writer.write_all(&f.map_err(|e| anyhow!("{e}"))?).await?;
                        want_size = None;
                    }
                }
                Vec::new()
            }
        };

        for o in outputs {
            match o {
                ActiveStageOutput::ResponseFrame(f) => writer.write_all(&f).await.context("Senden fehlgeschlagen")?,
                ActiveStageOutput::GraphicsUpdate(r) if r.right == 0 && r.bottom == 0 => {}
                ActiveStageOutput::GraphicsUpdate(r) => {
                    stats.0 += 1;
                    if stats.0 == 1 || stats.1.elapsed().as_secs() >= 10 {
                        eprintln!("vm-remote: Bildaktualisierungen bisher: {} (zuletzt {:?})", stats.0, r);
                        stats.1 = std::time::Instant::now();
                    }
                    screen.mark(r.left as u32, r.top as u32, (r.right - r.left + 1) as u32, (r.bottom - r.top + 1) as u32);
                }
                ActiveStageOutput::PointerDefault => screen.out.send(crate::guac::encode(&["x-cursor", "default"])),
                ActiveStageOutput::PointerHidden => screen.out.send(crate::guac::encode(&["x-cursor", "hidden"])),
                ActiveStageOutput::PointerPosition { .. } => {}
                ActiveStageOutput::PointerBitmap(ptr) => screen.cursor_rgba(&ptr.bitmap_data, ptr.width as u32, ptr.height as u32, ptr.hotspot_x as u32, ptr.hotspot_y as u32),
                ActiveStageOutput::DeactivateAll => {
                    let mut act = activation_factory.create();
                    let mut buf = WriteBuf::new();
                    loop {
                        let written = single_sequence_step_read(&mut reader, &mut act, &mut buf).await.map_err(|e| anyhow!("{e}"))?;
                        if written.size().is_some() { writer.write_all(buf.filled()).await?; }
                        if let ConnectionActivationState::Finalized { desktop_size, share_id, enable_server_pointer, pointer_software_rendering } = act.connection_activation_state() {
                            size = desktop_size;
                            image = DecodedImage::new(PixelFormat::RgbA32, size.width, size.height);
                            stage.set_fastpath_processor(fast_path::ProcessorBuilder {
                                io_channel_id: act.io_channel_id(), user_channel_id: act.user_channel_id(), share_id,
                                enable_server_pointer, pointer_software_rendering, bulk_decompressor: None,
                            }.build());
                            stage.set_share_id(share_id);
                            stage.set_enable_server_pointer(enable_server_pointer);
                            screen.resize(size.width as u32, size.height as u32);
                            break;
                        }
                    }
                }
                ActiveStageOutput::Terminate(r) => break 'outer format!("Die Sitzung wurde beendet ({}).", r.description()),
                other => { let t = format!("{other:?}"); eprintln!("vm-remote: Ausgabe {}", t.chars().take(160).collect::<String>()); }
            }
        }
    };
    if screen.has_dirty() { screen.flush(image.data(), false); }
    eprintln!("vm-remote: Ende nach {} Bildaktualisierungen: {reason}", stats.0);
    Ok(reason)
}

#[cfg(test)]
mod tests {
    #[test]
    fn fingerabdruck_format() {
        let fp = super::fingerprint(b"abc");
        assert_eq!(fp.len(), 32 * 3 - 1);
        assert!(fp.starts_with("BA:78:16:BF:"));   // SHA-256("abc")
    }
}
