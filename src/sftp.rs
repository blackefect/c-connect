//! Datei-Browser über SFTP. Im SSH-Tab läuft er über dieselbe Verbindung wie das
//! Terminal (eine Anmeldung); als eigener Tab baut er eine eigene Verbindung auf.

use crate::AppState;
use crate::ssh::{self, Client, SshEvent};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use russh::client::Handle;
use russh_sftp::client::SftpSession;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub struct SftpConn {
    pub sftp: Arc<SftpSession>,
    pub _own: Option<Arc<Handle<Client>>>, // eigene Verbindung (nur beim SFTP-Tab)
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    size: u64,
    mtime: u64,
    perm: u32,
    dir: bool,
    link: bool,
}

const PREVIEW_LIMIT: u64 = 5 * 1024 * 1024;

pub async fn open_channel(h: &Handle<Client>) -> Result<SftpSession, String> {
    let ch = h.channel_open_session().await.map_err(|e| e.to_string())?;
    ch.request_subsystem(true, "sftp").await.map_err(|e| e.to_string())?;
    SftpSession::new(ch.into_stream()).await.map_err(|e| format!("SFTP nicht verfügbar: {e}"))
}

pub async fn open_shared(state: &AppState, tab: &str) -> Result<String, String> {
    let h = state.ssh.lock().unwrap().get(tab).map(|c| c.handle.clone())
        .ok_or("Die Terminal-Sitzung ist nicht (mehr) angemeldet.")?;
    let sftp = open_channel(&h).await?;
    let home = sftp.canonicalize(".").await.map(|s| s.to_string()).unwrap_or_else(|_| "/".into());
    state.sftp.lock().unwrap().insert(tab.to_string(), SftpConn { sftp: Arc::new(sftp), _own: None });
    Ok(home)
}

pub async fn open_own(state: &AppState, tab: &str, conn: &Value, creds: ssh::Creds,
                      events: &Channel<SshEvent>) -> Result<String, String> {
    let h = Arc::new(ssh::connect(state, tab, conn, creds, events).await?);
    let sftp = open_channel(&h).await?;
    let home = sftp.canonicalize(".").await.map(|s| s.to_string()).unwrap_or_else(|_| "/".into());
    state.sftp.lock().unwrap().insert(tab.to_string(), SftpConn { sftp: Arc::new(sftp), _own: Some(h) });
    Ok(home)
}

pub fn get(state: &AppState, tab: &str) -> Result<Arc<SftpSession>, String> {
    state.sftp.lock().unwrap().get(tab).map(|c| c.sftp.clone()).ok_or_else(|| "Keine Dateiverbindung.".into())
}

fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') { format!("{dir}{name}") } else { format!("{dir}/{name}") }
}

pub async fn list(sftp: &SftpSession, path: &str) -> Result<(String, Vec<Entry>), String> {
    let real = sftp.canonicalize(path).await.map(|s| s.to_string()).map_err(|e| format!("{path}: {e}"))?;
    let rd = sftp.read_dir(real.clone()).await.map_err(|e| format!("{real}: {e}"))?;
    let mut out = Vec::new();
    for e in rd {
        let name = e.file_name().to_string();
        if name == "." || name == ".." {
            continue;
        }
        let m = e.metadata();
        let mut dir = m.is_dir();
        let link = m.is_symlink();
        if link {
            // Ziel prüfen, damit verlinkte Ordner wie Ordner funktionieren
            if let Ok(t) = sftp.metadata(join(&real, &name)).await {
                dir = t.is_dir();
            }
        }
        out.push(Entry { name, size: m.size.unwrap_or(0), mtime: m.mtime.unwrap_or(0) as u64,
                         perm: m.permissions.unwrap_or(0), dir, link });
    }
    out.sort_by(|a, b| b.dir.cmp(&a.dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok((real, out))
}

pub async fn remove(sftp: &SftpSession, path: &str, dir: bool) -> Result<(), String> {
    if !dir {
        return sftp.remove_file(path.to_string()).await.map_err(|e| format!("{path}: {e}"));
    }
    let (real, entries) = list(sftp, path).await?;
    for e in entries {
        let child = join(&real, &e.name);
        Box::pin(remove(sftp, &child, e.dir && !e.link)).await?;
    }
    sftp.remove_dir(real.clone()).await.map_err(|e| format!("{real}: {e}"))
}

/// local: Pfad oder (iPadOS/Android) Adresse aus der Dateiauswahl, siehe files.rs
pub async fn download(sftp: &SftpSession, remote: &str, app: &tauri::AppHandle, local: &Path) -> Result<u64, String> {
    let mut f = sftp.open(remote.to_string()).await.map_err(|e| format!("{remote}: {e}"))?;
    let mut out = tokio::fs::File::from_std(crate::files::open_write(app, local).map_err(|e| format!("{}: {e}", local.display()))?);
    let mut buf = vec![0u8; 256 * 1024];
    let mut total = 0u64;
    loop {
        let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
        total += n as u64;
    }
    out.flush().await.map_err(|e| e.to_string())?;
    Ok(total)
}

pub async fn upload(sftp: &SftpSession, app: &tauri::AppHandle, local: &Path, remote_dir: &str) -> Result<String, String> {
    let name = crate::files::file_name(app, local).ok_or("Ungültige Datei")?;
    let remote = join(remote_dir, &name);
    let mut src = tokio::fs::File::from_std(crate::files::open_read(app, local).map_err(|e| format!("{}: {e}", local.display()))?);
    let mut f = sftp.create(remote.clone()).await.map_err(|e| format!("{remote}: {e}"))?;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = src.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        f.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
    }
    f.shutdown().await.map_err(|e| e.to_string())?;
    Ok(remote)
}

/// Vorschau: Text (bearbeitbar) oder Bild (als data:-URL).
pub async fn preview(sftp: &SftpSession, path: &str) -> Result<Value, String> {
    let meta = sftp.metadata(path.to_string()).await.map_err(|e| e.to_string())?;
    let size = meta.size.unwrap_or(0);
    if size > PREVIEW_LIMIT {
        return Ok(serde_json::json!({"kind": "toolarge", "size": size}));
    }
    let data = sftp.read(path.to_string()).await.map_err(|e| e.to_string())?;
    let lower = path.to_lowercase();
    let image = [(".png", "image/png"), (".jpg", "image/jpeg"), (".jpeg", "image/jpeg"),
                 (".gif", "image/gif"), (".webp", "image/webp"), (".svg", "image/svg+xml"),
                 (".bmp", "image/bmp"), (".ico", "image/x-icon")]
        .iter().find(|(ext, _)| lower.ends_with(ext)).map(|(_, m)| *m);
    if let Some(mime) = image {
        return Ok(serde_json::json!({"kind": "image", "url": format!("data:{mime};base64,{}", B64.encode(&data))}));
    }
    match String::from_utf8(data) {
        Ok(text) if !text.contains('\0') => Ok(serde_json::json!({"kind": "text", "text": text})),
        _ => Ok(serde_json::json!({"kind": "binary", "size": size})),
    }
}
