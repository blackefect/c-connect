//! SSH in reinem Rust (russh): Host-Key-Prüfung über ~/.ssh/known_hosts,
//! Anmeldung per Schlüssel, Agent (System oder Bitwarden) oder Passwort,
//! Terminal-Kanal für xterm.js. Der Datei-Browser nutzt dieselbe Verbindung.

use crate::{AppState, Pending, ask};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use russh::client::{self, Handle};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKey};
use russh::{ChannelMsg, Disconnect};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::mpsc;

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SshEvent {
    Status { text: String },
    HostKey { host: String, port: u16, algorithm: String, fingerprint: String },
    NeedPassword { prompt: String },
    /// Kein Benutzer eingetragen: Benutzer (und, falls nötig, Passwort) gemeinsam abfragen.
    /// Antwort „login“: {user, password} oder null = abgebrochen
    NeedLogin { prompt: String, user: String, password: bool },
    Connected,
    Data { b64: String },
    Closed { reason: String },
    Error { message: String },
}

/// Ausgabe eines Terminals an die Oberfläche. Beim Herauslösen eines Tabs in ein neues Fenster
/// hält hold() die Ausgabe zurück, bis attach() den Kanal des neuen Fensters einsetzt.
#[derive(Clone)]
pub struct Relay(Arc<std::sync::Mutex<RelayInner>>);
struct RelayInner {
    chan: Option<Channel<SshEvent>>,
    buf: Vec<SshEvent>,
    size: usize,
}
/// höchstens so viel Ausgabe zurückhalten (danach wird verworfen)
const RELAY_MAX: usize = 16 << 20;

impl Relay {
    pub fn new(chan: Channel<SshEvent>) -> Relay {
        Relay(Arc::new(std::sync::Mutex::new(RelayInner { chan: Some(chan), buf: Vec::new(), size: 0 })))
    }
    pub fn send(&self, ev: SshEvent) {
        let mut g = self.0.lock().unwrap();
        if let Some(c) = &g.chan {
            let _ = c.send(ev);
        } else {
            let n = match &ev { SshEvent::Data { b64 } => b64.len(), _ => 64 };
            if g.size + n <= RELAY_MAX {
                g.size += n;
                g.buf.push(ev);
            }
        }
    }
    pub fn hold(&self) {
        self.0.lock().unwrap().chan = None;
    }
    pub fn attach(&self, chan: Channel<SshEvent>) {
        let mut g = self.0.lock().unwrap();
        for ev in std::mem::take(&mut g.buf) {
            let _ = chan.send(ev);
        }
        g.size = 0;
        g.chan = Some(chan);
    }
}

pub enum Input {
    Data(Vec<u8>),
    Resize(u32, u32),
    Close,
}

pub struct SshConn {
    pub handle: Arc<Handle<Client>>,
    pub input: mpsc::UnboundedSender<Input>,
}

// --------------------------------------------------------------------------
// Host-Key-Prüfung
// --------------------------------------------------------------------------

pub struct Client {
    host: String,
    port: u16,
    tab: String,
    events: Channel<SshEvent>,
    pending: Pending,
    pub key_error: Option<String>,
}

fn known_hosts_path() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join(".ssh").join("known_hosts")
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pk: PublicKey = match key {
            keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            keys::PublicKeyOrCertificate::Certificate(c) => PublicKey::new(c.public_key().clone(), ""),
        };
        let fp = pk.fingerprint(HashAlg::Sha256).to_string();
        let path = known_hosts_path();
        match keys::check_known_hosts_path(&self.host, self.port, &pk, &path) {
            Ok(true) => Ok(true),
            Ok(false) => {
                let _ = self.events.send(SshEvent::HostKey {
                    host: self.host.clone(), port: self.port,
                    algorithm: pk.algorithm().to_string(), fingerprint: fp,
                });
                let answer = ask(&self.pending, &self.tab, "hostkey").await;
                if answer.as_bool() == Some(true) {
                    if let Err(e) = keys::known_hosts::learn_known_hosts_path(&self.host, self.port, &pk, &path) {
                        eprintln!("known_hosts nicht geschrieben: {e}");
                    }
                    Ok(true)
                } else {
                    self.key_error = Some("Abgebrochen: Host-Schlüssel nicht bestätigt.".into());
                    Ok(false)
                }
            }
            Err(_) => {
                let entry = if self.port == 22 { self.host.clone() } else { format!("[{}]:{}", self.host, self.port) };
                self.key_error = Some(format!(
                    "Der Host-Schlüssel von {entry} hat sich GEÄNDERT! Das kann auf einen Angriff \
                     hindeuten.\nNeu: {fp}\nWenn der Server neu aufgesetzt wurde: ssh-keygen -R \"{entry}\""));
                Ok(false)
            }
        }
    }
}

// --------------------------------------------------------------------------
// Hilfen
// --------------------------------------------------------------------------

pub fn split_host(host: &str, port: Option<u64>, default: u16) -> (String, u16) {
    let h = host.trim();
    if let Some(rest) = h.strip_prefix('[') {
        if let Some((addr, tail)) = rest.split_once(']') {
            let p = tail.strip_prefix(':').and_then(|p| p.parse().ok());
            return (addr.to_string(), p.or(port.map(|p| p as u16)).unwrap_or(default));
        }
    }
    if h.matches(':').count() == 1 {
        let (a, p) = h.split_once(':').unwrap();
        if let Ok(p) = p.parse::<u16>() {
            return (a.to_string(), p);
        }
    }
    (h.to_string(), port.map(|p| p as u16).filter(|p| *p > 0).unwrap_or(default))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

pub fn key_name(id: &str) -> String {
    format!("key:{id}")
}

pub fn bitwarden_socket() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    let candidates = [
        home.join(".bitwarden-ssh-agent.sock"),
        home.join("snap/bitwarden/current/.bitwarden-ssh-agent.sock"),
        home.join(".var/app/com.bitwarden.desktop/data/.bitwarden-ssh-agent.sock"),
        home.join("Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock"),
    ];
    candidates.into_iter().find(|p| p.exists())
}

pub fn key_is_encrypted(text: &str) -> bool {
    if text.contains("ENCRYPTED") {
        return true;
    }
    keys::ssh_key::PrivateKey::from_openssh(text.trim()).map(|k| k.is_encrypted()).unwrap_or(false)
}

/// Öffentliche Schlüssel eines Agenten (für die Auswahl im Dialog).
pub async fn agent_identities(source: &str) -> Result<Vec<(String, String, String)>, String> {
    let mut out = Vec::new();
    for key in agent_keys(source).await? {
        let (pk, comment) = key;
        out.push((pk.to_openssh().unwrap_or_default(), comment, pk.fingerprint(HashAlg::Sha256).to_string()));
    }
    Ok(out)
}

async fn agent_keys(source: &str) -> Result<Vec<(PublicKey, String)>, String> {
    let mut agent = connect_agent(source).await?;
    let ids = agent.request_identities().await.map_err(|e| e.to_string())?;
    Ok(ids.into_iter().filter_map(|id| match id {
        keys::agent::AgentIdentity::PublicKey { key, comment } => Some((key, comment)),
        _ => None,
    }).collect())
}

#[cfg(unix)]
type AgentConn = keys::agent::client::AgentClient<tokio::net::UnixStream>;
#[cfg(windows)]
type AgentConn = keys::agent::client::AgentClient<tokio::net::windows::named_pipe::NamedPipeClient>;

async fn connect_agent(source: &str) -> Result<AgentConn, String> {
    #[cfg(unix)]
    {
        let path = if source == "bitwarden" {
            bitwarden_socket().ok_or("Bitwarden-SSH-Agent nicht gefunden. In der Bitwarden-Desktop-App \
                                      unter Einstellungen „SSH-Agent aktivieren“ einschalten.")?
        } else {
            PathBuf::from(std::env::var("SSH_AUTH_SOCK").map_err(|_| "Kein SSH-Agent ($SSH_AUTH_SOCK) gefunden.")?)
        };
        keys::agent::client::AgentClient::connect_uds(&path).await.map_err(|e| format!("Agent nicht erreichbar: {e}"))
    }
    #[cfg(windows)]
    {
        let _ = source; // Bitwarden und OpenSSH nutzen unter Windows dieselbe Pipe
        keys::agent::client::AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent")
            .await.map_err(|e| format!("Agent nicht erreichbar: {e}"))
    }
}

async fn rsa_hash(h: &Handle<Client>, key_is_rsa: bool) -> Option<HashAlg> {
    if !key_is_rsa {
        return None;
    }
    h.best_supported_rsa_hash().await.ok().flatten().flatten()
}

async fn try_agent(h: &mut Handle<Client>, user: &str, source: &str, wanted: Option<&str>) -> Result<bool, String> {
    let mut agent = connect_agent(source).await?;
    let ids = agent.request_identities().await.map_err(|e| e.to_string())?;
    for id in ids {
        let keys::agent::AgentIdentity::PublicKey { key, .. } = id else { continue };
        if let Some(w) = wanted {
            let me = key.to_openssh().unwrap_or_default();
            let short = |s: &str| s.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
            if short(&me) != short(w) {
                continue;
            }
        }
        let hash = rsa_hash(h, key.algorithm().is_rsa()).await;
        match h.authenticate_publickey_with(user, key, hash, &mut agent).await {
            Ok(r) if r.success() => return Ok(true),
            _ => continue,
        }
    }
    Ok(false)
}

async fn try_password(h: &mut Handle<Client>, user: &str, pw: &str) -> Result<bool, String> {
    let r = h.authenticate_password(user, pw).await.map_err(|e| e.to_string())?;
    if r.success() {
        return Ok(true);
    }
    // manche Server erlauben nur keyboard-interactive
    let mut resp = h.authenticate_keyboard_interactive_start(user, None::<String>).await.map_err(|e| e.to_string())?;
    for _ in 0..4 {
        match resp {
            client::KeyboardInteractiveAuthResponse::Success => return Ok(true),
            client::KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            client::KeyboardInteractiveAuthResponse::InfoRequest { ref prompts, .. } => {
                let answers = prompts.iter().map(|_| pw.to_string()).collect();
                resp = h.authenticate_keyboard_interactive_respond(answers).await.map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(false)
}

// --------------------------------------------------------------------------
// Verbindung aufbauen und anmelden
// --------------------------------------------------------------------------

pub struct Creds {
    pub password: Option<String>,
    pub key_text: Option<String>,
}

/// Holt Passwort und eingebetteten Schlüssel. Err("VAULT_LOCKED"), wenn der Tresor gesperrt ist.
/// Unter welcher Kennung Passwort und Schlüssel einer Verbindung liegen: bei einem
/// gewählten oder geerbten Credential aus dem Tresor „cred:<id>“, sonst die Verbindungs-ID.
pub fn secret_base(conn: &Value) -> String {
    match conn.get("credRef").and_then(|v| v.as_str()) {
        Some(c) if !c.is_empty() => format!("cred:{c}"),
        _ => s(conn, "id").to_string(),
    }
}

pub async fn load_creds(state: &AppState, conn: &Value) -> Result<Creds, String> {
    let id = secret_base(conn);
    let password = state.secrets.get(&id).await?;
    let key_text = match s(conn, "keyMode") {
        "embedded" => state.secrets.get(&key_name(&id)).await?,
        // Schlüssel aus der Schlüsselverwaltung (Plugin „SSH-Schlüssel“)
        "library" => match conn.get("keyRef").and_then(|v| v.as_str()).filter(|r| !r.is_empty()) {
            Some(r) => state.secrets.get(&crate::sshkeys::lib_secret(r)).await?,
            None => None,
        },
        _ => None,
    };
    Ok(Creds { password, key_text })
}

pub async fn connect(
    state: &AppState, tab: &str, conn: &Value, mut creds: Creds, events: &Channel<SshEvent>,
) -> Result<Handle<Client>, String> {
    let (host, port) = split_host(s(conn, "host"), conn.get("port").and_then(|p| p.as_u64()), 22);
    let ask_user = s(conn, "user").trim().is_empty();
    let mut user = if ask_user { whoami() } else { s(conn, "user").to_string() };
    let _ = events.send(SshEvent::Status { text: format!("Verbinde mit {host}:{port} …") });
    let config = Arc::new(client::Config {
        preferred: preferred(conn)?,
        inactivity_timeout: None,
        keepalive_interval: Some(std::time::Duration::from_secs(30)),
        ..Default::default()
    });
    let handler = Client {
        host: host.clone(), port, tab: tab.to_string(), events: events.clone(),
        pending: state.pending.clone(), key_error: None,
    };
    let mut h = match tokio::time::timeout(std::time::Duration::from_secs(300),
                                           client::connect(config, (host.as_str(), port), handler)).await {
        Err(_) => return Err("Zeitüberschreitung beim Verbinden.".into()),
        Ok(Err(e)) => {
            return Err(match e {
                russh::Error::UnknownKey => "Host-Schlüssel abgelehnt.".to_string(),
                russh::Error::NoCommonAlgo { kind, theirs, .. } => format!(
                    "Kein gemeinsamer Algorithmus ({}). Der Server bietet an:\n{}\n\nIn den Verbindungseinstellungen unter „SSH-Algorithmen“ einen davon erlauben.",
                    kind_label(kind), theirs.join(", ")),
                e => format!("Verbindung fehlgeschlagen: {e}"),
            });
        }
        Ok(Ok(h)) => h,
    };

    let mode = match s(conn, "keyMode") {
        "" if !s(conn, "key").is_empty() => "file",
        "" => "none",
        m => m,
    }.to_string();
    let default_agent = state.settings.lock().unwrap().get("sshAgent").and_then(|v| v.as_str()).unwrap_or("system").to_string();
    // Kein Benutzer eingetragen: vor der Anmeldung Benutzer und Passwort zusammen abfragen.
    // Der Benutzer gilt dann für alle Versuche dieser Verbindung (OpenSSH trennt beim Wechsel).
    let mut asked_pw: Option<String> = None;
    if ask_user {
        let need_pw = !key_mode(&mode) && creds.password.is_none();
        let _ = events.send(SshEvent::NeedLogin {
            prompt: format!("Anmeldung an {host}"), user: user.clone(), password: need_pw,
        });
        let v = ask(&state.pending, tab, "login").await;
        if !v.is_object() {
            return Err("Anmeldung abgebrochen.".into());
        }
        if let Some(u) = v.get("user").and_then(|x| x.as_str()).map(str::trim).filter(|u| !u.is_empty()) {
            user = u.to_string();
        }
        if need_pw {
            asked_pw = v.get("password").and_then(|x| x.as_str()).filter(|p| !p.is_empty()).map(str::to_string);
        }
    }
    let _ = events.send(SshEvent::Status { text: format!("Anmelden als {user} …") });
    let mut ok = false;

    // 1. Schlüssel
    let key_text = match mode.as_str() {
        "file" => {
            let path = expand_home(s(conn, "key"));
            Some(std::fs::read_to_string(&path).map_err(|e| format!("Schlüsseldatei {}: {e}", path.display()))?)
        }
        "embedded" => Some(creds.key_text.take().ok_or("Für diese Verbindung ist kein SSH-Schlüssel gespeichert.")?),
        "library" => Some(creds.key_text.take().ok_or("Der SSH-Schlüssel dieser Verbindung fehlt in der Schlüsselverwaltung \
            (gelöscht oder auf diesem Rechner nicht vorhanden). Unter Verbindung bearbeiten › SSH-Schlüssel einen anderen wählen.")?),
        _ => None,
    };
    if let Some(text) = key_text {
        // Passphrase: zuerst das gespeicherte Passwort versuchen, sonst (oder wenn es nicht passt) nachfragen
        let stored = creds.password.clone().filter(|_| key_is_encrypted(&text));
        let mut key = stored.as_deref().and_then(|p| keys::decode_secret_key(&text, Some(p)).ok());
        if key.is_none() {
            let mut pass = None;
            if key_is_encrypted(&text) {
                let _ = events.send(SshEvent::NeedPassword { prompt: "Passphrase für den SSH-Schlüssel".into() });
                pass = ask(&state.pending, tab, "password").await.as_str().map(|s| s.to_string());
            }
            key = Some(keys::decode_secret_key(&text, pass.as_deref())
                .map_err(|e| format!("Schlüssel nicht lesbar (Passphrase falsch?): {e}"))?);
        }
        let key = key.unwrap();
        let hash = rsa_hash(&h, key.algorithm().is_rsa()).await;
        let r = h.authenticate_publickey(&user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await.map_err(|e| e.to_string())?;
        ok = r.success();
    }
    // 2. Agent
    let agent_source = if mode == "bitwarden" { Some("bitwarden") }
        else if mode == "none" { Some(if default_agent == "bitwarden" { "bitwarden" } else { "system" }) }
        else { None };
    if !ok {
        if let Some(src) = agent_source {
            let wanted = if mode == "bitwarden" { conn.get("agentKey").and_then(|v| v.as_str()) } else { None };
            match try_agent(&mut h, &user, src, wanted).await {
                Ok(true) => ok = true,
                Ok(false) => {}
                Err(e) if mode == "bitwarden" => return Err(e),
                Err(_) => {}
            }
        }
    }
    // 3. Passwort (gespeichert, sonst nachfragen)
    if !ok && !key_mode(&mode) {
        let first = creds.password.as_deref().or(asked_pw.as_deref());
        if let Some(pw) = first {
            ok = try_password(&mut h, &user, pw).await?;
        }
        let mut tries = 0;
        while !ok && tries < 3 {
            tries += 1;
            let prompt = if tries == 1 && first.is_none() {
                format!("Passwort für {user}@{host}")
            } else {
                format!("Anmeldung fehlgeschlagen – Passwort für {user}@{host} erneut eingeben")
            };
            let _ = events.send(SshEvent::NeedPassword { prompt });
            let Some(pw) = ask(&state.pending, tab, "password").await.as_str().map(|s| s.to_string()) else {
                return Err("Anmeldung abgebrochen.".into());
            };
            ok = try_password(&mut h, &user, &pw).await?;
        }
    }
    if !ok {
        return Err(format!("Anmeldung als {user} fehlgeschlagen."));
    }
    Ok(h)
}

/// Anmeldearten mit eigenem Schlüssel (ohne Agent und ohne Rückfall auf das Passwort)
fn key_mode(mode: &str) -> bool {
    matches!(mode, "file" | "embedded" | "library")
}

fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        return dirs::home_dir().unwrap_or_default().join(rest);
    }
    PathBuf::from(p)
}

fn whoami() -> String {
    std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_else(|_| "root".into())
}

// --------------------------------------------------------------------------
// Terminal
// --------------------------------------------------------------------------

pub async fn run_terminal(
    app: tauri::AppHandle, tab: String, conn: Value, creds: Creds, cols: u32, rows: u32,
    events: Channel<SshEvent>,
) {
    use tauri::Manager;
    let state = app.state::<AppState>();
    let h = match connect(&state, &tab, &conn, creds, &events).await {
        Ok(h) => Arc::new(h),
        Err(e) => {
            let _ = events.send(SshEvent::Error { message: e });
            return;
        }
    };
    let ch = async {
        let ch = h.channel_open_session().await?;
        ch.request_pty(false, "xterm-256color", cols, rows, 0, 0, &[]).await?;
        ch.request_shell(false).await?;
        Ok::<_, russh::Error>(ch)
    }.await;
    let mut ch = match ch {
        Ok(c) => c,
        Err(e) => {
            let _ = events.send(SshEvent::Error { message: format!("Terminal konnte nicht geöffnet werden: {e}") });
            return;
        }
    };
    let (tx, mut rx) = mpsc::unbounded_channel();
    state.ssh.lock().unwrap().insert(tab.clone(), SshConn { handle: h.clone(), input: tx });
    let events = Relay::new(events);
    state.relays.lock().unwrap().insert(tab.clone(), events.clone());
    events.send(SshEvent::Connected);
    let mut reason = "Verbindung beendet.".to_string();
    loop {
        tokio::select! {
            msg = ch.wait() => match msg {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    events.send(SshEvent::Data { b64: B64.encode(&data[..]) });
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => {
                    if exit_status != 0 { reason = format!("Verbindung beendet (Status {exit_status})."); }
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                _ => {}
            },
            inp = rx.recv() => match inp {
                Some(Input::Data(b)) => { let _ = ch.data(&b[..]).await; }
                Some(Input::Resize(c, r)) => { let _ = ch.window_change(c, r, 0, 0).await; }
                Some(Input::Close) | None => { let _ = ch.close().await; break; }
            },
        }
    }
    state.ssh.lock().unwrap().remove(&tab);
    let _ = h.disconnect(Disconnect::ByApplication, "", "de").await;
    events.send(SshEvent::Closed { reason });
    state.relays.lock().unwrap().remove(&tab);
}

// --------------------------------------------------------------------------
// Eingebettete Schlüssel
// --------------------------------------------------------------------------

pub fn generate_key(comment: &str) -> Result<(String, String), String> {
    let mut seed = [0u8; 32];
    {
        use rand::TryRng;
        rand::rngs::SysRng.try_fill_bytes(&mut seed).map_err(|e| e.to_string())?;
    }
    let pair = keys::ssh_key::private::Ed25519Keypair::from_seed(&seed);
    let mut key = keys::ssh_key::PrivateKey::from(pair);
    key.set_comment(comment);
    let private = key.to_openssh(keys::ssh_key::LineEnding::LF).map_err(|e| e.to_string())?.to_string();
    let public = key.public_key().to_openssh().map_err(|e| e.to_string())?;
    Ok((private, public))
}

pub fn validate_key(text: &str) -> Result<String, String> {
    let t = text.trim().replace("\r\n", "\n");
    if t.contains("PuTTY-User-Key-File") {
        return Err("PuTTY-Schlüssel (.ppk) bitte zuerst mit puttygen ins OpenSSH-Format umwandeln.".into());
    }
    if !t.contains("PRIVATE KEY") {
        return Err("Das ist kein privater SSH-Schlüssel (OpenSSH- oder PEM-Format).".into());
    }
    if !key_is_encrypted(&t) {
        keys::decode_secret_key(&t, None).map_err(|e| format!("Schlüssel nicht lesbar: {e}"))?;
    }
    Ok(t + "\n")
}

pub fn key_info(text: &str, passphrase: Option<&str>) -> Value {
    let enc = key_is_encrypted(text);
    let mut info = serde_json::json!({"has": true, "encrypted": enc, "public": null, "fingerprint": null, "type": null});
    let pk = keys::decode_secret_key(text, passphrase).ok().map(|k| k.public_key().clone())
        // OpenSSH-Format: der öffentliche Teil liegt unverschlüsselt vor, auch ohne Passphrase lesbar
        .or_else(|| keys::ssh_key::PrivateKey::from_openssh(text.trim()).ok().map(|k| k.public_key().clone()));
    if let Some(pk) = pk {
        info["public"] = serde_json::json!(pk.to_openssh().ok());
        info["fingerprint"] = serde_json::json!(pk.fingerprint(HashAlg::Sha256).to_string());
        info["type"] = serde_json::json!(pk.algorithm().to_string());
    }
    info
}

// --------------------------------------------------------------------------
// Öffentlichen Schlüssel auf den Server übertragen (wie ssh-copy-id)
// --------------------------------------------------------------------------

/// Öffentlichen Schlüssel prüfen: eine Zeile im OpenSSH-Format, ohne Zeichen, die das
/// Skript auf dem Server stören könnten.
pub fn check_public_key(text: &str) -> Result<String, String> {
    let line = text.trim();
    if line.is_empty() { return Err("Kein öffentlicher Schlüssel vorhanden.".into()); }
    if line.contains('\n') || line.contains('\r') || line.contains('\'') || line.chars().any(|c| c.is_control()) {
        return Err("Der öffentliche Schlüssel enthält ungültige Zeichen (z. B. Apostroph im Kommentar).".into());
    }
    PublicKey::from_openssh(line).map_err(|e| format!("Kein gültiger öffentlicher SSH-Schlüssel: {e}"))?;
    Ok(line.to_string())
}

/// Öffentlicher Schlüssel zu einer Schlüsseldatei: Datei.pub, sonst aus der privaten Datei
pub fn public_of_file(path: &str) -> Result<String, String> {
    let p = expand_home(path);
    if let Ok(t) = std::fs::read_to_string(format!("{}.pub", p.display())) {
        if let Ok(k) = check_public_key(&t) { return Ok(k); }
    }
    let text = std::fs::read_to_string(&p).map_err(|e| format!("Schlüsseldatei {}: {e}", p.display()))?;
    key_info(&text, None).get("public").and_then(|v| v.as_str()).map(|s| s.to_string())
        .ok_or_else(|| format!("Öffentlicher Schlüssel zu {} nicht gefunden (auch keine .pub-Datei).", p.display()))
}

/// Skript für den Server (läuft in sh, unabhängig von der Login-Shell): trägt den Schlüssel in
/// ~/.ssh/authorized_keys ein, falls er noch fehlt, und setzt die Rechte wie ssh-copy-id.
pub fn push_script(public: &str) -> String {
    format!(r#"umask 077
d="$HOME/.ssh"; f="$d/authorized_keys"
mkdir -p "$d" && touch "$f" || exit 3
if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then echo >> "$f"; fi
if grep -qxF -- '{public}' "$f"; then echo VM_KEY_EXISTS; else printf '%s\n' '{public}' >> "$f" && echo VM_KEY_ADDED || exit 4; fi
chmod 700 "$d"; chmod 600 "$f"
command -v restorecon >/dev/null 2>&1 && restorecon -F "$d" "$f" >/dev/null 2>&1
exit 0
"#)
}

/// Mit Passwort (bzw. Agent) anmelden und den Schlüssel eintragen.
/// Ergebnis: true = neu eingetragen, false = war schon vorhanden.
pub async fn push_key(state: &AppState, tab: &str, conn: &Value, password: Option<String>, public: &str,
                      events: &Channel<SshEvent>) -> Result<bool, String> {
    let public = check_public_key(public)?;
    // Anmeldung ohne den (noch nicht hinterlegten) Schlüssel: Agent, dann Passwort
    let mut c = conn.clone();
    c["keyMode"] = Value::from("none");
    let password = match password.filter(|p| !p.is_empty()) {
        Some(p) => Some(p),
        None => state.secrets.get(&secret_base(conn)).await?,
    };
    let h = connect(state, tab, &c, Creds { password, key_text: None }, events).await?;
    let _ = events.send(SshEvent::Status { text: "Schlüssel wird eingetragen …".into() });
    let result = async {
        let mut ch = h.channel_open_session().await.map_err(|e| e.to_string())?;
        ch.exec(true, "sh").await.map_err(|e| e.to_string())?;
        ch.data(push_script(&public).as_bytes()).await.map_err(|e| e.to_string())?;
        ch.eof().await.map_err(|e| e.to_string())?;
        let (mut out, mut code) = (Vec::new(), None);
        let wait = async {
            while let Some(msg) = ch.wait().await {
                match msg {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => out.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
        };
        if tokio::time::timeout(std::time::Duration::from_secs(60), wait).await.is_err() {
            return Err("Zeitüberschreitung beim Eintragen des Schlüssels.".to_string());
        }
        let text = String::from_utf8_lossy(&out).to_string();
        if text.contains("VM_KEY_ADDED") { return Ok(true); }
        if text.contains("VM_KEY_EXISTS") { return Ok(false); }
        let detail = text.trim();
        Err(format!("Der Schlüssel konnte nicht eingetragen werden{}{}\n\nDer Server braucht eine POSIX-Shell (Linux, BSD, macOS). Bei Windows-Servern den Schlüssel von Hand in authorized_keys bzw. administrators_authorized_keys eintragen.",
            code.map(|c| format!(" (Status {c})")).unwrap_or_default(),
            if detail.is_empty() { ".".to_string() } else { format!(":\n{}", detail.chars().take(600).collect::<String>()) }))
    }.await;
    let _ = h.disconnect(Disconnect::ByApplication, "", "de").await;
    result
}

// ---------- SSH-Algorithmen je Verbindung ----------
// conn.sshAlgos = {kex, hostKey, cipher, mac}: je Kategorie eine Liste in
// Wunschreihenfolge; fehlt eine Kategorie, gilt die Vorgabe von russh.

const KATEGORIEN: [&str; 4] = ["kex", "hostKey", "cipher", "mac"];

fn kind_label(k: russh::AlgorithmKind) -> &'static str {
    match k {
        russh::AlgorithmKind::Kex => "Schlüsselaustausch",
        russh::AlgorithmKind::Key => "Host-Schlüssel",
        russh::AlgorithmKind::Cipher => "Verschlüsselung",
        russh::AlgorithmKind::Mac => "MAC",
        russh::AlgorithmKind::Compression => "Kompression",
    }
}

/// Erweiterungs-Namen, die russh im Schlüsselaustausch immer mitschickt.
fn kex_extensions() -> [russh::kex::Name; 4] {
    use russh::kex::*;
    [EXTENSION_SUPPORT_AS_CLIENT, EXTENSION_SUPPORT_AS_SERVER,
     EXTENSION_OPENSSH_STRICT_KEX_AS_CLIENT, EXTENSION_OPENSSH_STRICT_KEX_AS_SERVER]
}

/// Vorgabe und alle unterstützten Namen je Kategorie (Vorgabe zuerst).
fn algo_lists() -> Vec<(&'static str, Vec<String>, Vec<String>)> {
    let d = russh::Preferred::DEFAULT;
    let ext: Vec<String> = kex_extensions().iter().map(|n| n.as_ref().to_string()).collect();
    let kex_def: Vec<String> = d.kex.iter().map(|n| n.as_ref().to_string()).filter(|n| !ext.contains(n)).collect();
    let kex_all: Vec<String> = russh::kex::ALL_KEX_ALGORITHMS.iter().map(|n| n.as_ref().to_string()).collect();
    let key_def: Vec<String> = d.key.iter().map(|a| a.to_string()).collect();
    let ciph_def: Vec<String> = d.cipher.iter().map(|n| n.as_ref().to_string()).collect();
    let ciph_all: Vec<String> = russh::cipher::ALL_CIPHERS.iter().map(|n| n.as_ref().to_string()).collect();
    let mac_def: Vec<String> = d.mac.iter().map(|n| n.as_ref().to_string()).collect();
    let mac_all: Vec<String> = russh::mac::ALL_MAC_ALGORITHMS.iter().map(|n| n.as_ref().to_string()).collect();
    // „none“/„clear“ (unverschlüsselt) gar nicht erst anbieten
    let merge = |def: &[String], all: &[String]| -> Vec<String> {
        let mut v = def.to_vec();
        v.extend(all.iter().filter(|n| !def.contains(n) && !["none", "clear"].contains(&n.as_str())).cloned());
        v
    };
    vec![
        ("kex", kex_def.clone(), merge(&kex_def, &kex_all)),
        ("hostKey", key_def.clone(), key_def),
        ("cipher", ciph_def.clone(), merge(&ciph_def, &ciph_all)),
        ("mac", mac_def.clone(), merge(&mac_def, &mac_all)),
    ]
}

/// Für die Oberfläche: {kex: {default: [...], all: [...]}, ...}
pub fn algorithms() -> Value {
    let mut m = serde_json::Map::new();
    for (k, def, all) in algo_lists() {
        m.insert(k.into(), serde_json::json!({"default": def, "all": all}));
    }
    Value::Object(m)
}

fn wanted<'a>(conn: &'a Value, cat: &str) -> Option<Vec<&'a str>> {
    let v: Vec<&str> = conn.get("sshAlgos")?.get(cat)?.as_array()?.iter().filter_map(|x| x.as_str()).collect();
    (!v.is_empty()).then_some(v)
}

/// Bevorzugte Algorithmen für russh aus conn.sshAlgos.
pub fn preferred(conn: &Value) -> Result<russh::Preferred, String> {
    use std::borrow::Cow;
    let mut p = russh::Preferred::DEFAULT;
    let unknown = |cat: &str, n: &str| format!("Unbekannter SSH-Algorithmus ({cat}): {n}");
    for cat in KATEGORIEN {
        let Some(names) = wanted(conn, cat) else { continue };
        match cat {
            "kex" => {
                let mut v = names.iter().map(|n| russh::kex::Name::try_from(*n).map_err(|_| unknown("Schlüsselaustausch", n)))
                    .collect::<Result<Vec<_>, _>>()?;
                v.extend(kex_extensions());
                p.kex = Cow::Owned(v);
            }
            "hostKey" => {
                p.key = Cow::Owned(names.iter().map(|n| n.parse::<keys::Algorithm>().map_err(|_| unknown("Host-Schlüssel", n)))
                    .collect::<Result<Vec<_>, _>>()?);
            }
            "cipher" => {
                p.cipher = Cow::Owned(names.iter().map(|n| russh::cipher::Name::try_from(*n).map_err(|_| unknown("Verschlüsselung", n)))
                    .collect::<Result<Vec<_>, _>>()?);
            }
            _ => {
                p.mac = Cow::Owned(names.iter().map(|n| russh::mac::Name::try_from(*n).map_err(|_| unknown("MAC", n)))
                    .collect::<Result<Vec<_>, _>>()?);
            }
        }
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn algos_from_conn() {
        let lists = algo_lists();
        for (_, def, all) in &lists { assert!(!def.is_empty() && def.iter().all(|d| all.contains(d))); }
        assert!(lists[0].2.iter().any(|n| n == "diffie-hellman-group14-sha1"));
        assert!(!lists[2].2.iter().any(|n| n == "none" || n == "clear"));
        // jeder angebotene Name muss sich wieder einlesen lassen
        let mut all = serde_json::Map::new();
        for (k, _, a) in &lists { all.insert(k.to_string(), serde_json::json!(a)); }
        let p = preferred(&serde_json::json!({"sshAlgos": all})).unwrap();
        assert!(p.kex.iter().any(|n| n.as_ref() == "kex-strict-c-v00@openssh.com"));
        assert_eq!(p.key.iter().map(|a| a.to_string()).collect::<Vec<_>>(), lists[1].2);
        let p = preferred(&serde_json::json!({"sshAlgos": {"cipher": ["aes128-cbc"], "mac": []}})).unwrap();
        assert_eq!(p.cipher.len(), 1);
        assert_eq!(p.mac.len(), russh::Preferred::DEFAULT.mac.len());
        assert!(preferred(&serde_json::json!({"sshAlgos": {"mac": ["hmac-md5"]}})).is_err());
    }
    #[test]
    fn host_split() {
        assert_eq!(split_host("server:2222", Some(22), 22), ("server".into(), 2222));
        assert_eq!(split_host("server", Some(2200), 22), ("server".into(), 2200));
        assert_eq!(split_host("[::1]:2022", None, 22), ("::1".into(), 2022));
        assert_eq!(split_host("fe80::1", None, 22), ("fe80::1".into(), 22));
    }
    #[test]
    fn public_key_checks() {
        let (_, public) = generate_key("test@c-connect").unwrap();
        assert_eq!(check_public_key(&format!("  {public}\n")).unwrap(), public);
        assert!(check_public_key("ssh-ed25519 AAAA kaputt").is_err());
        assert!(check_public_key(&format!("{public}'; rm -rf ~")).is_err());
        assert!(check_public_key("").is_err());
        let script = push_script(&public);
        assert!(script.contains(&format!("grep -qxF -- '{public}'")));
    }
    #[test]
    fn push_script_runs_locally() {
        // Skript in einem Wegwerf-HOME ausführen: erst eintragen, beim zweiten Mal erkennen
        if cfg!(windows) { return; }
        let (_, public) = generate_key("test@c-connect").unwrap();
        let home = std::env::temp_dir().join(format!("cc-push-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        std::fs::write(home.join(".ssh/authorized_keys"), "ssh-ed25519 AAAAvorhanden alt").unwrap(); // ohne Zeilenende
        let run = || {
            let out = std::process::Command::new("sh").env("HOME", &home)
                .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().and_then(|mut c| {
                    use std::io::Write;
                    c.stdin.take().unwrap().write_all(push_script(&public).as_bytes())?;
                    c.wait_with_output()
                }).unwrap();
            String::from_utf8_lossy(&out.stdout).to_string()
        };
        assert!(run().contains("VM_KEY_ADDED"));
        assert!(run().contains("VM_KEY_EXISTS"));
        let ak = std::fs::read_to_string(home.join(".ssh/authorized_keys")).unwrap();
        assert_eq!(ak, format!("ssh-ed25519 AAAAvorhanden alt\n{public}\n"));
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(home.join(".ssh/authorized_keys")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::metadata(home.join(".ssh")).unwrap().permissions().mode() & 0o777, 0o700);
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn encrypted_key_shows_public() {
        let (private, public) = generate_key("enc").unwrap();
        let k = keys::ssh_key::PrivateKey::from_openssh(&private).unwrap();
        let enc = k.encrypt(&mut rand::rngs::SysRng, "geheim").unwrap().to_openssh(keys::ssh_key::LineEnding::LF).unwrap().to_string();
        let info = key_info(&enc, None);
        assert_eq!(info["encrypted"], true);
        // der Kommentar ist mitverschlüsselt – Typ und Schlüssel müssen stimmen
        let short = |k: &str| k.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
        assert_eq!(short(info["public"].as_str().unwrap()), short(&public));
    }
    #[test]
    fn keygen_roundtrip() {
        let (private, public) = generate_key("test").unwrap();
        assert!(public.starts_with("ssh-ed25519 "));
        let v = validate_key(&private).unwrap();
        assert_eq!(key_info(&v, None)["public"].as_str().unwrap(), public);
    }
}
