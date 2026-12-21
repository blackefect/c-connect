//! C-Connect – SSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen
//! verwalten. Rust-Kern + Tauri-Oberfläche, läuft unter Linux, Windows und macOS
//! sowie (als Bibliothek, Einstieg `run()`) unter iPadOS und Android.

mod bitwarden;
mod external;
mod files;
mod guac;
mod ipam;
mod secrets;
mod sftp;
#[cfg(desktop)]
mod shell;
mod ssh;
mod sshkeys;
mod store;
mod sync;
// Eingebettete Web-Oberflächen (Kind-Webansichten) gibt es nur am Desktop; unter iPadOS und
// Android öffnet die Oberfläche Web-Verbindungen im Browser.
#[cfg(desktop)]
mod web;

/// Lokale Shell: iPadOS erlaubt keine Programme, unter Android fehlt eine brauchbare Shell
#[cfg(mobile)]
mod shell {
    pub enum Msg {
        Data(Vec<u8>),
        Resize(u32, u32),
        Close,
    }
    pub fn run(_app: tauri::AppHandle, _tab: String, _conn: serde_json::Value, _cols: u32, _rows: u32,
               _events: tauri::ipc::Channel<crate::ssh::SshEvent>) -> Result<(), String> {
        Err("Eine lokale Shell gibt es unter iPadOS und Android nicht.".into())
    }
}

use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{Emitter, EventTarget, Manager, State, WebviewUrl};
#[cfg(desktop)]
use tauri::{LogicalPosition, WebviewBuilder};
use tokio::sync::{mpsc, oneshot};

pub type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>;

pub struct AppState {
    pub secrets: secrets::Secrets,
    pub settings: Mutex<Value>,
    pub ssh: Mutex<HashMap<String, ssh::SshConn>>,
    /// lokale Shells (Verbindungsart „shell“), gleiche Tab-Kennungen wie SSH
    pub shells: Mutex<HashMap<String, mpsc::UnboundedSender<shell::Msg>>>,
    pub sftp: Mutex<HashMap<String, sftp::SftpConn>>,
    pub guac: Mutex<HashMap<String, mpsc::UnboundedSender<String>>>,
    pub ext: Mutex<HashMap<String, u32>>,
    pub pending: Pending,
    pub sync: Mutex<sync::Sync>,
    /// Terminal-Ausgabe je Tab (SSH und lokale Shell), umhängbar beim Herauslösen in ein Fenster
    pub relays: Mutex<HashMap<String, ssh::Relay>>,
    /// Tab-Beschreibungen für neue Fenster (Schlüssel: Oberfläche „ui-N“)
    pub handoff: Mutex<HashMap<String, Value>>,
}

/// Rückfrage an die Oberfläche (Host-Key, Passwort …) und auf die Antwort warten.
pub async fn ask(p: &Pending, tab: &str, kind: &str) -> Value {
    let (tx, rx) = oneshot::channel();
    p.lock().unwrap().insert(format!("{tab}:{kind}"), tx);
    match tokio::time::timeout(Duration::from_secs(600), rx).await {
        Ok(Ok(v)) => v,
        _ => Value::Null,
    }
}

type R<T> = Result<T, String>;

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

// --------------------------------------------------------------------------
// Zustand, Daten, Einstellungen
// --------------------------------------------------------------------------

#[tauri::command]
async fn load_state(state: State<'_, AppState>) -> R<Value> {
    let settings = state.settings.lock().unwrap().clone();
    let (vault_exists, vault_unlocked) = {
        let v = state.secrets.vault.lock().unwrap();
        (v.exists(), v.is_unlocked())
    };
    Ok(json!({
        "data": store::load_data(),
        "settings": settings,
        "customThemes": store::load_custom_themes(),
        "icons": store::list_icons(),
        "platform": std::env::consts::OS,
        // Optik: je Betriebssystem; zum Testen per VM_LOOK=windows|macos|linux umstellbar
        "look": std::env::var("VM_LOOK").unwrap_or_else(|_| std::env::consts::OS.to_string()),
        "rounded": ROUNDED.load(std::sync::atomic::Ordering::Relaxed),
        "configDir": store::config_dir(),
        "downloadDir": store::download_dir(),
        "vault": {"exists": vault_exists, "unlocked": vault_unlocked, "backend": state.secrets.backend()},
        "systemSecrets": state.secrets.system_available().await,
        "bitwarden": ssh::bitwarden_socket().is_some(),
        "teamviewer": external::find_teamviewer().is_some(),
        "version": env!("CARGO_PKG_VERSION"),
        "sync": state.sync.lock().unwrap().status(),
    }))
}

/// Fehler der Oberfläche ins Programmprotokoll (stderr) schreiben.
#[tauri::command]
fn ui_log(msg: String) {
    eprintln!("[Oberfläche] {msg}");
}

#[tauri::command]
fn save_data(app: tauri::AppHandle, webview: tauri::Webview, data: Value) -> R<()> {
    store::save_data(&data)?;
    notify_others(&app, &webview);
    Ok(())
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, webview: tauri::Webview, state: State<'_, AppState>, settings: Value) -> R<()> {
    // Der Pfad der Sync-Datei wird nur vom Programmkern verwaltet
    let mut settings = settings;
    match state.sync.lock().unwrap().path.as_ref() {
        Some(p) => settings["syncFile"] = json!(p),
        None => { settings.as_object_mut().map(|o| o.remove("syncFile")); }
    }
    if let Some(m) = settings.get("vaultAutoLock").and_then(|v| v.as_u64()) {
        state.secrets.vault.lock().unwrap().auto_lock_min = m;
    }
    *state.settings.lock().unwrap() = settings.clone();
    store::save_settings(&settings)?;
    notify_others(&app, &webview);
    Ok(())
}

#[tauri::command]
fn custom_themes() -> Value {
    store::load_custom_themes()
}

#[tauri::command]
fn theme_save(stem: Option<String>, theme: Value) -> R<String> {
    store::save_theme(stem, &theme)
}

#[tauri::command]
fn theme_delete(stem: String) -> R<()> {
    store::delete_theme(&stem)
}

#[tauri::command]
fn icon_url(name: String) -> Option<String> {
    store::icon_data_url(&name)
}

#[tauri::command]
fn icon_add(path: PathBuf) -> R<String> {
    store::add_icon(&path)
}

#[tauri::command]
fn open_path(path: PathBuf) -> R<()> {
    std::fs::create_dir_all(&path).ok();
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
}

// --------------------------------------------------------------------------
// Zugangsdaten
// --------------------------------------------------------------------------

#[tauri::command]
async fn secret_has(state: State<'_, AppState>, id: String) -> R<bool> {
    Ok(state.secrets.get(&id).await?.is_some())
}

/// Welche dieser IDs ein gespeichertes Geheimnis haben – ohne den Tresor zu entsperren oder
/// die Sperrfrist zu verlängern. None: eigener Tresor gesperrt (Oberfläche nutzt den letzten Stand).
#[tauri::command]
async fn secrets_present(state: State<'_, AppState>, ids: Vec<String>) -> R<Option<Vec<String>>> {
    if state.secrets.backend() == "vault" {
        let v = state.secrets.vault.lock().unwrap();
        return Ok(v.entries.as_ref().map(|e| ids.into_iter().filter(|i| e.contains_key(i)).collect()));
    }
    let mut out = Vec::new();
    for id in ids {
        if matches!(state.secrets.get(&id).await, Ok(Some(_))) { out.push(id); }
    }
    Ok(Some(out))
}

#[tauri::command]
async fn secret_get(state: State<'_, AppState>, id: String) -> R<Option<String>> {
    state.secrets.get(&id).await
}

#[tauri::command]
async fn secret_set(state: State<'_, AppState>, id: String, label: String, value: String) -> R<()> {
    state.secrets.set(&id, &label, &value).await
}

#[tauri::command]
async fn secret_clear(state: State<'_, AppState>, id: String) -> R<()> {
    state.secrets.clear(&id).await
}

fn vault_status_of(state: &AppState) -> Value {
    let v = state.secrets.vault.lock().unwrap();
    // Restzeit bis zur automatischen Sperre (Sekunden), nur wenn entsperrt und aktiv
    let lock_in = (v.is_unlocked() && v.auto_lock_min > 0)
        .then(|| (v.auto_lock_min * 60).saturating_sub(v.last_use.elapsed().as_secs()));
    json!({"exists": v.exists(), "unlocked": v.is_unlocked(),
           "count": v.entries.as_ref().map(|e| e.len()), "backend": state.secrets.backend(),
           "file": v.file, "autoLock": v.auto_lock_min, "lockIn": lock_in})
}

#[tauri::command]
fn vault_status(state: State<'_, AppState>) -> Value {
    vault_status_of(&state)
}

/// Schlüssel der Einträge im Tresor (ohne Werte) – für die Tresorverwaltung.
#[tauri::command]
fn vault_entries(state: State<'_, AppState>) -> R<Vec<String>> {
    let mut v = state.secrets.vault.lock().unwrap();
    v.touch();
    v.entry_ids().ok_or_else(|| secrets::LOCKED.to_string())
}

#[tauri::command]
fn vault_unlock(state: State<'_, AppState>, password: String) -> R<Value> {
    state.secrets.vault.lock().unwrap().unlock(&password)?;
    Ok(vault_status_of(&state))
}

#[tauri::command]
fn vault_lock(state: State<'_, AppState>) -> Value {
    state.secrets.vault.lock().unwrap().lock();
    vault_status_of(&state)
}

#[tauri::command]
fn vault_change_password(state: State<'_, AppState>, old: String, new: String) -> R<()> {
    let mut v = state.secrets.vault.lock().unwrap();
    if !v.check_password(&old) {
        return Err("Das bisherige Masterpasswort stimmt nicht.".into());
    }
    v.change_password(&new)
}

#[tauri::command]
fn vault_export(app: tauri::AppHandle, state: State<'_, AppState>, path: PathBuf) -> R<()> {
    let v = state.secrets.vault.lock().unwrap();
    v.save()?;
    if files::is_uri(&path) {
        let bytes = std::fs::read(&v.file).map_err(|e| e.to_string())?;
        return files::write(&app, &path, &bytes).map_err(|e| e.to_string());
    }
    std::fs::copy(&v.file, &path).map_err(|e| e.to_string())?;
    store::write_private(&path, &std::fs::read(&path).map_err(|e| e.to_string())?)
}

#[tauri::command]
fn vault_import(app: tauri::AppHandle, state: State<'_, AppState>, path: PathBuf, password: String) -> R<usize> {
    let mut v = state.secrets.vault.lock().unwrap();
    if !v.is_unlocked() {
        return Err(secrets::LOCKED.into());
    }
    if files::is_uri(&path) {
        // Adresse aus der Dateiauswahl (iPadOS/Android): erst in den Cache kopieren
        let bytes = files::read(&app, &path).map_err(|e| e.to_string())?;
        let tmp = dirs::cache_dir().unwrap_or_else(std::env::temp_dir).join("verbindungsmanager").join("import.vmvault");
        store::write_private(&tmp, &bytes)?;
        let r = v.import_from(&tmp, &password);
        let _ = std::fs::remove_file(&tmp);
        return r;
    }
    v.import_from(&path, &password)
}

/// Speicherort wechseln und vorhandene Zugangsdaten mitnehmen.
/// password: Masterpasswort zum Anlegen eines neuen Tresors.
#[tauri::command]
async fn store_switch(state: State<'_, AppState>, to_vault: bool, data: Value, password: Option<String>) -> R<usize> {
    let mut ids = Vec::new();
    let mut conns = Vec::new();
    store::iter_connections(&data, &mut conns);
    for c in &conns {
        let id = str_of(c, "id").to_string();
        let name = str_of(c, "name").to_string();
        ids.push((id.clone(), name.clone()));
        ids.push((ssh::key_name(&id), format!("SSH-Schlüssel: {name}")));
    }
    for c in credentials_of(&data) {
        let id = format!("cred:{}", str_of(&c, "id"));
        let name = str_of(&c, "name").to_string();
        ids.push((id.clone(), format!("Zugang: {name}")));
        ids.push((ssh::key_name(&id), format!("SSH-Schlüssel (Zugang): {name}")));
    }
    ids.extend(library_keys_of(&data));
    if to_vault {
        {
            let mut v = state.secrets.vault.lock().unwrap();
            if !v.exists() {
                v.create(password.as_deref().ok_or("Masterpasswort fehlt.")?)?;
            } else if !v.is_unlocked() {
                return Err(secrets::LOCKED.into());
            }
        }
        let mut moved = Vec::new();
        for (id, _) in &ids {
            if let Some(val) = state.secrets.system_get(id).await? {
                moved.push((id.clone(), val));
            }
        }
        {
            let mut v = state.secrets.vault.lock().unwrap();
            for (id, val) in &moved {
                v.entries.as_mut().unwrap().insert(id.clone(), val.clone());
            }
            v.save()?;
        }
        for (id, _) in &moved {
            let _ = state.secrets.system_clear(id).await;
        }
        *state.secrets.backend.lock().unwrap() = "vault".into();
        Ok(moved.len())
    } else {
        let entries = {
            let v = state.secrets.vault.lock().unwrap();
            if !v.is_unlocked() {
                return Err(secrets::LOCKED.into());
            }
            v.entries.clone().unwrap()
        };
        let mut moved = Vec::new();
        for (id, label) in &ids {
            if let Some(val) = entries.get(id) {
                state.secrets.system_set(id, label, val).await?;
                moved.push(id.clone());
            }
        }
        {
            let mut v = state.secrets.vault.lock().unwrap();
            for id in &moved {
                v.entries.as_mut().unwrap().remove(id);
            }
            v.save()?;
        }
        *state.secrets.backend.lock().unwrap() = "keyring".into();
        Ok(moved.len())
    }
}

/// Gespeicherte Zugänge (Credentials) des Passwortmanagers: liegen als Liste
/// „credentials“ im Wurzelordner, die Geheimnisse unter „cred:<id>“.
fn credentials_of(data: &Value) -> Vec<Value> {
    data.get("credentials").and_then(|c| c.as_array()).cloned().unwrap_or_default()
}

/// Schlüssel der Schlüsselverwaltung (Plugin „SSH-Schlüssel“): Liste „sshKeys“ im Wurzelordner,
/// die privaten Schlüssel unter „key:lib:<id>“. Ergebnis: (Kennung, Beschriftung)
fn library_keys_of(data: &Value) -> Vec<(String, String)> {
    data.get("sshKeys").and_then(|c| c.as_array()).map(|a| a.iter()
        .filter(|k| !str_of(k, "id").is_empty())
        .map(|k| (sshkeys::lib_secret(str_of(k, "id")), format!("SSH-Schlüssel: {}", str_of(k, "name"))))
        .collect()).unwrap_or_default()
}

// --------------------------------------------------------------------------
// Synchronisation
// --------------------------------------------------------------------------

/// Nach dem Übernehmen einer fremden Änderung: Einstellungen und Tresor im Speicher
/// auffrischen und die Oberfläche informieren.
fn after_pull(app: &tauri::AppHandle, state: &AppState, conflict: Option<PathBuf>) {
    let settings = store::load_settings();
    {
        let mut v = state.secrets.vault.lock().unwrap();
        v.auto_lock_min = settings.get("vaultAutoLock").and_then(|x| x.as_u64()).unwrap_or(15);
        v.reload();
        if settings.get("secretStore").and_then(|x| x.as_str()) == Some("vault") && v.exists() {
            *state.secrets.backend.lock().unwrap() = "vault".into();
        }
    }
    *state.settings.lock().unwrap() = settings;
    emit_ui(app, "sync-pulled", json!({"conflict": conflict}));
}

/// Sync-Datei festlegen. mode: "open" (vorhandene Datei übernehmen), "create" (neue Datei
/// mit dem aktuellen Stand) oder "off" (Synchronisation beenden, lokale Daten bleiben).
#[tauri::command]
fn sync_set(app: tauri::AppHandle, state: State<'_, AppState>, path: Option<PathBuf>, mode: String) -> R<Value> {
    let mut conflict = None;
    {
        let mut s = state.sync.lock().unwrap();
        match (mode.as_str(), path) {
            ("open", Some(p)) => conflict = s.adopt(p)?,
            ("create", Some(p)) => s.create(p)?,
            ("off", _) => s.set_path(None),
            _ => return Err("Ungültiger Aufruf.".into()),
        }
        let mut settings = store::load_settings();
        match &s.path {
            Some(p) => settings["syncFile"] = json!(p),
            None => { settings.as_object_mut().map(|o| o.remove("syncFile")); }
        }
        store::save_settings(&settings)?;
    }
    if mode == "open" {
        after_pull(&app, &state, conflict.clone());
    } else {
        *state.settings.lock().unwrap() = store::load_settings();
    }
    Ok(json!({"status": state.sync.lock().unwrap().status(), "conflict": conflict}))
}

/// Ein Abgleich (Hintergrundschleife, Programmende, „Jetzt abgleichen“).
fn sync_tick(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let r = state.sync.lock().unwrap().tick();
    match r {
        Ok(sync::Outcome::Pulled { conflict }) => after_pull(app, &state, conflict),
        Ok(_) => {}
        Err(e) => eprintln!("Synchronisation: {e}"),
    }
}

#[tauri::command]
fn sync_now(app: tauri::AppHandle) -> Value {
    sync_tick(&app);
    app.state::<AppState>().sync.lock().unwrap().status()
}

/// Sync-Datei von der Befehlszeile: `c-connect --sync <datei>` oder
/// `c-connect <datei.vmsync>` (z. B. per Doppelklick/„Öffnen mit“).
fn sync_arg() -> Option<PathBuf> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(i) = args.iter().position(|a| a == "--sync") {
        return args.get(i + 1).map(PathBuf::from);
    }
    args.iter().find(|a| a.to_lowercase().ends_with(".vmsync")).map(PathBuf::from)
}

// --------------------------------------------------------------------------
// Export / Import
// --------------------------------------------------------------------------

#[tauri::command]
async fn export_config(app: tauri::AppHandle, state: State<'_, AppState>, path: PathBuf, data: Value, include_secrets: bool,
                       password: Option<String>) -> R<()> {
    let settings = state.settings.lock().unwrap().clone();
    let secrets = if include_secrets {
        let pw = password.ok_or("Exportpasswort fehlt.")?;
        let mut plain = serde_json::Map::new();
        let mut conns = Vec::new();
        store::iter_connections(&data, &mut conns);
        for c in conns {
            let id = str_of(&c, "id").to_string();
            for k in [id.clone(), ssh::key_name(&id)] {
                if let Some(v) = state.secrets.get(&k).await? {
                    plain.insert(k, json!(v));
                }
            }
        }
        for c in credentials_of(&data) {
            let id = format!("cred:{}", str_of(&c, "id"));
            for k in [id.clone(), ssh::key_name(&id)] {
                if let Some(v) = state.secrets.get(&k).await? {
                    plain.insert(k, json!(v));
                }
            }
        }
        for (k, _) in library_keys_of(&data) {
            if let Some(v) = state.secrets.get(&k).await? {
                plain.insert(k, json!(v));
            }
        }
        Some(secrets::encrypt_secrets(&Value::Object(plain), &pw)?)
    } else {
        None
    };
    let bundle = store::build_export(&data, &settings, secrets);
    files::write_private(&app, &path, serde_json::to_string_pretty(&bundle).unwrap().as_bytes())
}

#[tauri::command]
fn export_json(app: tauri::AppHandle, path: PathBuf, data: Value) -> R<()> {
    files::write(&app, &path, serde_json::to_string_pretty(&data).unwrap().as_bytes()).map_err(|e| e.to_string())
}

/// Liest .vmexport oder reine Verbindungs-JSON. Antwort:
/// {"needsPassword": true} oder {"data": …, "restored": n, "settings": …}
#[tauri::command]
async fn import_file(app: tauri::AppHandle, state: State<'_, AppState>, path: PathBuf, password: Option<String>,
                     skip_secrets: Option<bool>) -> R<Value> {
    let text = files::read_to_string(&app, &path).map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(&text).map_err(|_| "Die Datei ist kein gültiges JSON.".to_string())?;
    if v.get("format").and_then(|f| f.as_str()) != Some(store::EXPORT_FORMAT) {
        if v.get("type").and_then(|t| t.as_str()) == Some("folder") {
            return Ok(json!({"data": v, "restored": 0}));
        }
        return Err("Unbekanntes Dateiformat.".into());
    }
    let secrets = if skip_secrets.unwrap_or(false) { None } else { v.get("secrets") };
    let secrets_plain = match (secrets, password.as_deref()) {
        (Some(b), Some(pw)) => Some(secrets::decrypt_secrets(b, pw)
            .map_err(|_| "Das Exportpasswort ist falsch oder die Datei ist beschädigt.".to_string())?),
        (Some(_), None) => return Ok(json!({"needsPassword": true})),
        _ => None,
    };
    let (data, map) = store::prepare_import(&v)?;
    let mut restored = 0;
    if let Some(sp) = secrets_plain {
        let mut conns = Vec::new();
        store::iter_connections(&data, &mut conns);
        let names: HashMap<String, String> = conns.iter()
            .map(|c| (str_of(c, "id").to_string(), str_of(c, "name").to_string())).collect();
        for (old, new) in map {
            for (src, dst) in [(old.clone(), new.clone()), (ssh::key_name(&old), ssh::key_name(&new))] {
                if let Some(val) = sp.get(&src).and_then(|x| x.as_str()) {
                    let label = names.get(&new).cloned().unwrap_or_default();
                    state.secrets.set(&dst, &label, val).await?;
                    restored += 1;
                }
            }
        }
        // Credentials behalten ihre IDs
        for c in credentials_of(&data) {
            let id = format!("cred:{}", str_of(&c, "id"));
            for k in [id.clone(), ssh::key_name(&id)] {
                if let Some(val) = sp.get(&k).and_then(|x| x.as_str()) {
                    state.secrets.set(&k, &format!("Zugang: {}", str_of(&c, "name")), val).await?;
                    restored += 1;
                }
            }
        }
        // Schlüssel der Schlüsselverwaltung ebenso (vorhandene mit gleicher ID bleiben unangetastet)
        for (k, label) in library_keys_of(&data) {
            if let Some(val) = sp.get(&k).and_then(|x| x.as_str()) {
                if state.secrets.get(&k).await?.is_none() {
                    state.secrets.set(&k, &label, val).await?;
                    restored += 1;
                }
            }
        }
    }
    Ok(json!({"data": data, "restored": restored, "settings": v.get("settings")}))
}

// --------------------------------------------------------------------------
// Rückfragen, SSH, SFTP
// --------------------------------------------------------------------------

#[tauri::command]
fn answer(state: State<'_, AppState>, tab: String, kind: String, value: Value) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&format!("{tab}:{kind}")) {
        let _ = tx.send(value);
    }
}

#[tauri::command]
async fn ssh_open(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, conn: Value, cols: u32,
                  rows: u32, events: Channel<ssh::SshEvent>) -> R<()> {
    let creds = ssh::load_creds(&state, &conn).await?; // VAULT_LOCKED → Oberfläche entsperrt und wiederholt
    tauri::async_runtime::spawn(ssh::run_terminal(app, tab, conn, creds, cols, rows, events));
    Ok(())
}

/// Lokale Shell im Tab; Eingaben laufen wie bei SSH über ssh_input/ssh_resize/ssh_close
#[tauri::command]
fn shell_open(app: tauri::AppHandle, tab: String, conn: Value, cols: u32, rows: u32,
              events: Channel<ssh::SshEvent>) -> R<()> {
    shell::run(app, tab, conn, cols, rows, events)
}

#[tauri::command]
fn ssh_input(state: State<'_, AppState>, tab: String, data: String) {
    if let Some(c) = state.ssh.lock().unwrap().get(&tab) {
        let _ = c.input.send(ssh::Input::Data(data.into_bytes()));
    } else if let Some(c) = state.shells.lock().unwrap().get(&tab) {
        let _ = c.send(shell::Msg::Data(data.into_bytes()));
    }
}

#[tauri::command]
fn ssh_resize(state: State<'_, AppState>, tab: String, cols: u32, rows: u32) {
    if let Some(c) = state.ssh.lock().unwrap().get(&tab) {
        let _ = c.input.send(ssh::Input::Resize(cols, rows));
    } else if let Some(c) = state.shells.lock().unwrap().get(&tab) {
        let _ = c.send(shell::Msg::Resize(cols, rows));
    }
}

#[tauri::command]
fn ssh_close(state: State<'_, AppState>, tab: String) {
    if let Some(c) = state.ssh.lock().unwrap().get(&tab) {
        let _ = c.input.send(ssh::Input::Close);
    }
    if let Some(c) = state.shells.lock().unwrap().get(&tab) {
        let _ = c.send(shell::Msg::Close);
    }
    state.sftp.lock().unwrap().remove(&tab);
    let keys: Vec<String> = state.pending.lock().unwrap().keys().filter(|k| k.starts_with(&format!("{tab}:"))).cloned().collect();
    for k in keys {
        if let Some(tx) = state.pending.lock().unwrap().remove(&k) {
            let _ = tx.send(Value::Null);
        }
    }
}

#[tauri::command]
async fn sftp_open_shared(state: State<'_, AppState>, tab: String) -> R<String> {
    sftp::open_shared(&state, &tab).await
}

#[tauri::command]
async fn sftp_connect(state: State<'_, AppState>, tab: String, conn: Value, events: Channel<ssh::SshEvent>) -> R<String> {
    let creds = ssh::load_creds(&state, &conn).await?;
    match sftp::open_own(&state, &tab, &conn, creds, &events).await {
        Ok(home) => Ok(home),
        Err(e) => {
            let _ = events.send(ssh::SshEvent::Error { message: e.clone() });
            Err(e)
        }
    }
}

#[tauri::command]
async fn sftp_list(state: State<'_, AppState>, tab: String, path: String) -> R<Value> {
    let s = sftp::get(&state, &tab)?;
    let (real, entries) = sftp::list(&s, &path).await?;
    Ok(json!({"path": real, "entries": entries}))
}

#[tauri::command]
async fn sftp_mkdir(state: State<'_, AppState>, tab: String, path: String) -> R<()> {
    sftp::get(&state, &tab)?.create_dir(path).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_rename(state: State<'_, AppState>, tab: String, from: String, to: String) -> R<()> {
    sftp::get(&state, &tab)?.rename(from, to).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_delete(state: State<'_, AppState>, tab: String, path: String, dir: bool) -> R<()> {
    let s = sftp::get(&state, &tab)?;
    sftp::remove(&s, &path, dir).await
}

#[tauri::command]
async fn sftp_download(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, remote: String, local: PathBuf) -> R<u64> {
    let s = sftp::get(&state, &tab)?;
    sftp::download(&s, &remote, &app, &local).await
}

#[tauri::command]
async fn sftp_upload(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, local: PathBuf, remote_dir: String) -> R<String> {
    let s = sftp::get(&state, &tab)?;
    sftp::upload(&s, &app, &local, &remote_dir).await
}

#[tauri::command]
async fn sftp_preview(state: State<'_, AppState>, tab: String, path: String) -> R<Value> {
    let s = sftp::get(&state, &tab)?;
    sftp::preview(&s, &path).await
}

#[tauri::command]
async fn sftp_write_text(state: State<'_, AppState>, tab: String, path: String, text: String) -> R<()> {
    sftp::get(&state, &tab)?.write(path, text.as_bytes()).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_close(state: State<'_, AppState>, tab: String) -> R<()> {
    // SFTP-Kanal sauber schließen (bei geteilter Anmeldung bleibt das Terminal bestehen)
    let conn = state.sftp.lock().unwrap().remove(&tab);
    if let Some(c) = conn {
        let _ = c.sftp.close().await;
    }
    Ok(())
}

// --------------------------------------------------------------------------
// Schlüssel und Agenten
// --------------------------------------------------------------------------

#[tauri::command]
async fn key_info(state: State<'_, AppState>, id: String) -> R<Value> {
    match state.secrets.get(&ssh::key_name(&id)).await? {
        None => Ok(json!({"has": false})),
        Some(text) => {
            let pass = state.secrets.get(&id).await?;
            Ok(ssh::key_info(&text, pass.as_deref()))
        }
    }
}

#[tauri::command]
async fn key_generate(state: State<'_, AppState>, id: String, label: String, comment: String) -> R<Value> {
    let (private, _public) = ssh::generate_key(&comment)?;
    state.secrets.set(&ssh::key_name(&id), &format!("SSH-Schlüssel: {label}"), &private).await?;
    Ok(ssh::key_info(&private, None))
}

#[tauri::command]
async fn key_import(app: tauri::AppHandle, state: State<'_, AppState>, id: String, label: String, text: Option<String>,
                    path: Option<PathBuf>) -> R<Value> {
    let raw = match (text, path) {
        (Some(t), _) => t,
        (None, Some(p)) => files::read_to_string(&app, &p).map_err(|e| e.to_string())?,
        _ => return Err("Kein Schlüssel angegeben.".into()),
    };
    let key = ssh::validate_key(&raw)?;
    state.secrets.set(&ssh::key_name(&id), &format!("SSH-Schlüssel: {label}"), &key).await?;
    let pass = state.secrets.get(&id).await?;
    Ok(ssh::key_info(&key, pass.as_deref()))
}

#[tauri::command]
async fn key_clear(state: State<'_, AppState>, id: String) -> R<()> {
    state.secrets.clear(&ssh::key_name(&id)).await
}

/// Schlüssel als Datei speichern (dazu Datei.pub); passphrase: unverschlüsselte Schlüssel damit schützen
#[tauri::command]
async fn key_export(app: tauri::AppHandle, state: State<'_, AppState>, id: String, path: PathBuf, passphrase: Option<String>) -> R<()> {
    let mut text = state.secrets.get(&ssh::key_name(&id)).await?.ok_or("Kein Schlüssel gespeichert.")?;
    if let Some(p) = passphrase.filter(|p| !p.is_empty()) {
        let t = text.clone();
        text = blocking(move || sshkeys::with_passphrase(&t, &p)).await?;
    }
    files::write_private(&app, &path, text.as_bytes())?;
    if files::is_uri(&path) {
        return Ok(());   // Adresse aus der Dateiauswahl: keine Nachbardatei .pub
    }
    if let Some(pubkey) = ssh::key_info(&text, None).get("public").and_then(|p| p.as_str()) {
        let _ = std::fs::write(format!("{}.pub", path.display()), format!("{pubkey}\n"));
    }
    Ok(())
}

/// Öffentlichen Schlüssel einer Verbindung auf den Server übertragen (wie ssh-copy-id).
/// public_key: fertiger öffentlicher Schlüssel (eingebettet, Bitwarden); key_file: Schlüsseldatei.
#[tauri::command]
async fn key_push(state: State<'_, AppState>, tab: String, conn: Value, password: Option<String>,
                  public_key: Option<String>, key_file: Option<String>, events: Channel<ssh::SshEvent>) -> R<bool> {
    let public = match (public_key.filter(|k| !k.trim().is_empty()), key_file.filter(|f| !f.trim().is_empty())) {
        (Some(k), _) => k,
        (None, Some(f)) => ssh::public_of_file(&f)?,
        _ => return Err("Kein Schlüssel ausgewählt.".into()),
    };
    let r = ssh::push_key(&state, &tab, &conn, password, &public, &events).await;
    // offene Rückfragen dieses Vorgangs verwerfen
    let keys: Vec<String> = state.pending.lock().unwrap().keys().filter(|k| k.starts_with(&format!("{tab}:"))).cloned().collect();
    for k in keys { state.pending.lock().unwrap().remove(&k); }
    r
}

#[tauri::command]
fn ssh_algorithms() -> Value { ssh::algorithms() }

// ---------- SSH-Schlüssel (Plugin) ----------

/// Rechenaufwendiges (RSA erzeugen, Passphrase mit bcrypt) nicht im Async-Thread
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Neuen Schlüssel erzeugen und unter key:lib:<id> ablegen
#[tauri::command]
async fn sshkey_generate(state: State<'_, AppState>, id: String, name: String, algo: String, comment: String) -> R<Value> {
    let key = blocking(move || sshkeys::generate(&algo, &comment)).await?;
    state.secrets.set(&sshkeys::lib_secret(&id), &format!("SSH-Schlüssel: {name}"), &sshkeys::to_text(&key)?).await?;
    Ok(sshkeys::info(&key))
}

/// Vorhandenen Schlüssel (Text oder Datei) übernehmen. Verschlüsselt und ohne Passphrase:
/// Err(KEY_PASSPHRASE); keep = Passphrase behalten (beim Verbinden abfragen)
#[tauri::command]
async fn sshkey_import(app: tauri::AppHandle, state: State<'_, AppState>, id: String, name: String, text: Option<String>, path: Option<PathBuf>,
                       passphrase: Option<String>, keep: Option<bool>) -> R<Value> {
    let raw = match (text, path) {
        (Some(t), _) => t,
        (None, Some(p)) => {
            if files::len(&app, &p).map_err(|e| e.to_string())? > 64 * 1024 {
                return Err("Die Datei ist zu groß für einen SSH-Schlüssel.".into());
            }
            files::read_to_string(&app, &p).map_err(|e| format!("{}: {e}", p.display()))?
        }
        _ => return Err("Kein Schlüssel angegeben.".into()),
    };
    let key = blocking(move || sshkeys::import(&raw, passphrase.as_deref(), keep.unwrap_or(false))).await?;
    state.secrets.set(&sshkeys::lib_secret(&id), &format!("SSH-Schlüssel: {name}"), &sshkeys::to_text(&key)?).await?;
    Ok(sshkeys::info(&key))
}

/// Eingebettete Schlüssel (key:<from>, z. B. Verbindungs-IDs mit demselben Schlüssel) in die Bibliothek
/// übernehmen. Ein verschlüsselter wird mit dem gespeicherten Passwort entschlüsselt, wenn es passt.
/// remove: die eingebetteten Schlüssel danach löschen.
#[tauri::command]
async fn sshkey_adopt(state: State<'_, AppState>, id: String, name: String, from: Vec<String>, remove: bool) -> R<Value> {
    let first = from.first().ok_or("Kein Schlüssel angegeben.")?.clone();
    let text = state.secrets.get(&ssh::key_name(&first)).await?.ok_or("Kein eingebetteter Schlüssel gespeichert.")?;
    let pass = state.secrets.get(&first).await?;
    let key = blocking(move || {
        let k = sshkeys::read_private(&text, pass.as_deref())?;
        Ok(match (&pass, k.is_encrypted()) {
            (Some(p), true) => k.decrypt(p).unwrap_or(k),
            _ => k,
        })
    }).await?;
    state.secrets.set(&sshkeys::lib_secret(&id), &format!("SSH-Schlüssel: {name}"), &sshkeys::to_text(&key)?).await?;
    if remove {
        for f in &from {
            state.secrets.clear(&ssh::key_name(f)).await?;
        }
    }
    Ok(sshkeys::info(&key))
}

/// Passphrase eines Schlüssels der Bibliothek setzen, ändern oder entfernen (new leer)
#[tauri::command]
async fn sshkey_passphrase(state: State<'_, AppState>, id: String, name: String, old: Option<String>, new: Option<String>) -> R<Value> {
    let sid = sshkeys::lib_secret(&id);
    let text = state.secrets.get(&sid).await?.ok_or("Der private Schlüssel ist auf diesem Rechner nicht gespeichert.")?;
    let key = blocking(move || sshkeys::set_passphrase(&text, old.as_deref(), new.as_deref())).await?;
    state.secrets.set(&sid, &format!("SSH-Schlüssel: {name}"), &sshkeys::to_text(&key)?).await?;
    Ok(sshkeys::info(&key))
}

/// Angaben zu gespeicherten Schlüsseln (Kennungen wie bei key_info: Verbindungs-ID, cred:<id>, lib:<id>).
/// Ergebnis {id: Angaben | null}
#[tauri::command]
async fn sshkey_describe(state: State<'_, AppState>, ids: Vec<String>) -> R<Value> {
    let mut out = serde_json::Map::new();
    for id in ids {
        let v = match state.secrets.get(&ssh::key_name(&id)).await? {
            Some(text) => {
                let pass = state.secrets.get(&id).await?;
                blocking(move || Ok(sshkeys::info_of_text(&text, pass.as_deref()))).await?
            }
            None => Value::Null,
        };
        out.insert(id, v);
    }
    Ok(Value::Object(out))
}

/// Schlüsseldateien in ~/.ssh
#[tauri::command]
async fn sshkey_scan() -> R<Value> {
    let dir = sshkeys::ssh_dir();
    let d = dir.clone();
    let keys = blocking(move || Ok(sshkeys::scan_dir(&d))).await?;
    Ok(json!({"dir": dir, "home": dirs::home_dir(), "keys": keys}))
}

/// Einträge in ~/.ssh/known_hosts; mit host (und port) zusätzlich „match“ je Eintrag
#[tauri::command]
fn known_hosts_list(host: Option<String>, port: Option<u16>) -> R<Value> {
    let path = sshkeys::ssh_dir().join("known_hosts");
    let target = host.as_deref().map(str::trim).filter(|h| !h.is_empty()).map(|h| ssh::split_host(h, port.map(u64::from), 22));
    let entries = sshkeys::known_hosts(&path, target.as_ref().map(|(h, p)| (h.as_str(), *p)))?;
    Ok(json!({"path": path, "entries": entries}))
}

/// Einträge aus known_hosts entfernen: [[Zeile, erwarteter Text], …]
#[tauri::command]
fn known_hosts_remove(entries: Vec<(usize, String)>) -> R<usize> {
    sshkeys::known_hosts_remove(&sshkeys::ssh_dir().join("known_hosts"), &entries)
}

// ---------- IPAM (Plugin) ----------

/// Adressen scannen; Treffer, Fortschritt, MAC/Namen und Ende kommen über `events`.
#[tauri::command]
async fn ipam_scan(id: String, targets: Vec<String>, ports: Vec<u16>, timeout_ms: u64, ping: bool, resolve: bool,
                   events: Channel<ipam::ScanEvent>) -> R<()> {
    ipam::scan(id, targets, ports, timeout_ms, ping, resolve, events).await
}

#[tauri::command]
fn ipam_scan_stop(id: String) {
    ipam::stop(&id);
}

/// Hostnamen auflösen: {name: [ip, …]}
#[tauri::command]
async fn ipam_resolve(names: Vec<String>) -> HashMap<String, Vec<String>> {
    ipam::resolve(names).await
}

/// ARP-/Nachbartabelle des Systems: {ip: mac}
#[tauri::command]
async fn ipam_neighbors() -> HashMap<String, String> {
    ipam::arp_table().await.into_iter().map(|(k, v)| (k.to_string(), v)).collect()
}

/// Textdatei schreiben (CSV-Export des IPAM; Pfad aus dem Speichern-Dialog)
#[tauri::command]
fn write_text_file(app: tauri::AppHandle, path: PathBuf, text: String) -> R<()> {
    files::write(&app, &path, text.as_bytes()).map_err(|e| e.to_string())
}

/// Textdatei lesen (CSV-Import des IPAM), höchstens 20 MB
#[tauri::command]
fn read_text_file(app: tauri::AppHandle, path: PathBuf) -> R<String> {
    if files::len(&app, &path).map_err(|e| e.to_string())? > 20 * 1024 * 1024 {
        return Err("Die Datei ist zu groß.".into());
    }
    let bytes = files::read(&app, &path).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string())
}

#[tauri::command]
async fn agent_list(source: String) -> R<Value> {
    let ids = ssh::agent_identities(&source).await?;
    Ok(json!(ids.into_iter().map(|(k, c, f)| json!({"key": k, "comment": c, "fingerprint": f})).collect::<Vec<_>>()))
}

// --------------------------------------------------------------------------
// RDP/VNC (guacd), externe Programme
// --------------------------------------------------------------------------

#[tauri::command]
async fn guac_open(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, conn: Value,
                   password: Option<String>, width: u32, height: u32, dpi: u32,
                   events: Channel<guac::GuacEvent>) -> R<()> {
    let pw = match password {
        Some(p) => Some(p),
        None => state.secrets.get(&ssh::secret_base(&conn)).await?,
    };
    tauri::async_runtime::spawn(guac::run(app, tab, conn, pw, width, height, dpi, events));
    Ok(())
}

#[tauri::command]
fn guac_close(state: State<'_, AppState>, tab: String) {
    state.guac.lock().unwrap().remove(&tab);
}

#[tauri::command]
async fn ext_open(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, conn: Value,
                  password: Option<String>, fullscreen: bool, events: Channel<external::ExtEvent>) -> R<()> {
    let pw = match password {
        Some(p) => Some(p),
        None if str_of(&conn, "type") != "teamviewer" => state.secrets.get(&ssh::secret_base(&conn)).await?,
        None => None,
    };
    tauri::async_runtime::spawn(external::run(app, tab, conn, pw, fullscreen, events));
    Ok(())
}

#[tauri::command]
fn ext_stop(state: State<'_, AppState>, tab: String) {
    external::stop(&state, &tab);
}

// --------------------------------------------------------------------------
// Web-Oberflächen
// --------------------------------------------------------------------------

#[cfg(desktop)]
#[tauri::command]
async fn web_open(app: tauri::AppHandle, webview: tauri::Webview, state: State<'_, AppState>, tab: String, url: String,
                  rect: (f64, f64, f64, f64), conn: Value, fill: Option<Value>) -> R<()> {
    // automatisch ausfüllen nur mit einem ausdrücklich gewählten Zugang aus dem Tresor
    let (user, password) = match fill.as_ref().map(|f| (str_of(f, "cred"), str_of(f, "user"))) {
        Some((id, user)) if !id.is_empty() => (user.to_string(), state.secrets.get(&format!("cred:{id}")).await?),
        _ => (String::new(), None),
    };
    let pinned = conn.get("tlsCert").and_then(|v| v.as_str()).map(|s| s.to_string());
    let r = web::Rect { x: rect.0, y: rect.1, w: rect.2, h: rect.3 };
    let app2 = app.clone();
    // Webansichten müssen im GTK-/UI-Thread entstehen
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(web::open(&app2, &webview.window(), &tab, &url, &r, user, password, pinned));
    }).map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

#[cfg(desktop)]
#[tauri::command]
fn web_bounds(app: tauri::AppHandle, tab: String, rect: (f64, f64, f64, f64)) -> R<()> {
    if let Some(wv) = app.get_webview(&web::label(&tab)) {
        wv.set_position(LogicalPosition::new(rect.0, rect.1)).map_err(|e| e.to_string())?;
        wv.set_size(tauri::LogicalSize::new(rect.2.max(1.0), rect.3.max(1.0))).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Bild der sichtbaren Webseite als data:-URL (nur macOS, sonst Fehler)
#[cfg(desktop)]
#[tauri::command]
async fn web_snapshot(app: tauri::AppHandle, tab: String) -> R<String> {
    web::snapshot(&app, &tab).await
}

/// Mausposition am linken Fensterrand überwachen, solange ein Web-Tab sichtbar ist
#[cfg(desktop)]
#[tauri::command]
fn web_edge(app: tauri::AppHandle, webview: tauri::Webview, on: bool) {
    web::edge_watch(&app, webview.window().label(), on);
}

#[cfg(desktop)]
#[tauri::command]
fn web_show(app: tauri::AppHandle, tab: String, visible: bool) -> R<()> {
    if let Some(wv) = app.get_webview(&web::label(&tab)) {
        if visible { wv.show() } else { wv.hide() }.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Web-Tab schließen und die Cookies der Sitzung löschen (async: unter Windows darf das
/// Lesen der Cookies nicht im Hauptthread laufen)
#[cfg(desktop)]
#[tauri::command]
async fn web_close(app: tauri::AppHandle, tab: String) {
    if let Some(wv) = app.get_webview(&web::label(&tab)) {
        web::forget_cookies(&app, &wv);
        let _ = wv.close();
    }
}

#[cfg(desktop)]
#[tauri::command]
async fn web_fill(app: tauri::AppHandle, state: State<'_, AppState>, tab: String, cred: String, user: String,
                  url: String, any_host: Option<bool>) -> R<Option<String>> {
    let password = state.secrets.get(&format!("cred:{cred}")).await?.unwrap_or_default();
    if user.is_empty() && password.is_empty() {
        return Err("Der Zugang enthält weder Benutzer noch Passwort.".into());
    }
    web::fill(&app, &tab, &url, any_host.unwrap_or(false), &user, &password)
}

#[cfg(desktop)]
#[tauri::command]
fn web_trust(app: tauri::AppHandle, tab: String, pem: String, host: String, uri: String) -> R<()> {
    web::trust(&app, &tab, pem, host, uri)
}

// --------------------------------------------------------------------------
// Start
// --------------------------------------------------------------------------

/// Lage der Ampelknöpfe unter macOS (logische Punkte). Gemessen: Oberkante der 14 pt hohen
/// Knöpfe = y − 9, Mitte = y − 2; y = 28 → Mitte bei 26 = Mitte der 52 pt hohen Kopfleiste.
/// Rechte Kante des grünen Knopfs bei x + 60 (→ Breite von `.wc-native` in style.css).
#[cfg(target_os = "macos")]
const TRAFFIC_X: f64 = 18.0;
#[cfg(target_os = "macos")]
const TRAFFIC_Y: f64 = 28.0;

/// Fenster mit runden Ecken (nur Linux mit Compositor; sonst bleiben die Ecken eckig statt schwarz)
static ROUNDED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// --------------------------------------------------------------------------
// Fenster: Hauptfenster „main“ (Oberfläche „ui“) und herausgelöste Tabs in „win-N“ („ui-N“)
// --------------------------------------------------------------------------

#[cfg(desktop)]
/// Fenster mit eigener Oberfläche anlegen. pos/size in logischen Punkten (None = Standard).
fn create_window(app: &tauri::AppHandle, label: &str, ui_label: &str, pos: Option<(f64, f64)>,
                 size: Option<(f64, f64)>) -> tauri::Result<tauri::Window> {
    // macOS: Ampelknöpfe senkrecht mittig in der Kopfleiste (52 pt hoch, --toolbar-h in
    // style.css) statt oben angeheftet. Geht nur über die Fensterkonfiguration; tao setzt
    // die Position nach Größenänderung, Vollbild usw. selbst wieder.
    // Linux/Windows bleiben bei new() (from_config setzt dort andere Grundwerte).
    #[cfg(target_os = "macos")]
    let wb = {
        let cfg = tauri::utils::config::WindowConfig {
            label: label.into(),
            traffic_light_position: Some(tauri::utils::config::LogicalPosition { x: TRAFFIC_X, y: TRAFFIC_Y }),
            ..Default::default()
        };
        tauri::window::WindowBuilder::from_config(app, &cfg)?
    };
    #[cfg(not(target_os = "macos"))]
    let wb = tauri::window::WindowBuilder::new(app, label);
    let (w, h) = size.unwrap_or((1280.0, 800.0));
    let mut wb = wb
        .title("C-Connect")
        .inner_size(w.max(640.0), h.max(420.0))
        .min_inner_size(640.0, 420.0);
    if let Some((x, y)) = pos {
        wb = wb.position(x, y);
    }
    // Keine eigene Titelleiste: die Kopfleiste der App übernimmt Ziehen und Fensterknöpfe.
    // macOS behält die echten Ampelknöpfe über dem Inhalt.
    #[cfg(target_os = "macos")]
    {
        wb = wb.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        wb = wb.decorations(false);
    }
    #[cfg(target_os = "linux")]
    {
        if label == "main" {
            let composited = gtk::gdk::Screen::default().map(|s| s.is_composited()).unwrap_or(false);
            if composited && std::env::var_os("VM_NO_ROUNDED").is_none() {
                ROUNDED.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        }
        if ROUNDED.load(std::sync::atomic::Ordering::Relaxed) {
            wb = wb.transparent(true);
        }
    }
    let rounded = ROUNDED.load(std::sync::atomic::Ordering::Relaxed);
    if let Some(icon) = app.default_window_icon() {
        wb = wb.icon(icon.clone())?;
    }
    let win = wb.build()?;
    let size = win.inner_size()?.to_logical::<f64>(win.scale_factor()?);
    win.add_child(WebviewBuilder::new(ui_label, WebviewUrl::App("index.html".into())).auto_resize().transparent(rounded),
                  LogicalPosition::new(0.0, 0.0), size)?;
    Ok(win)
}

/// Oberflächen aller Fenster
fn ui_labels(app: &tauri::AppHandle) -> Vec<String> {
    app.webviews().into_keys().filter(|l| l == "ui" || l.starts_with("ui-")).collect()
}

/// Ereignis an die Oberflächen aller Fenster
pub fn emit_ui<S: serde::Serialize + Clone>(app: &tauri::AppHandle, event: &str, payload: S) {
    for l in ui_labels(app) {
        let _ = app.emit_to(EventTarget::webview(l), event, payload.clone());
    }
}

/// Ereignis an die Oberfläche des Fensters, in dem eine (Web-)Ansicht liegt
pub fn emit_ui_of<S: serde::Serialize + Clone>(app: &tauri::AppHandle, webview: &str, event: &str, payload: S) {
    let target = app.get_webview(webview)
        .and_then(|wv| wv.window().webviews().into_iter().find(|w| w.label() == "ui" || w.label().starts_with("ui-")))
        .map(|w| w.label().to_string())
        .unwrap_or_else(|| "ui".into());
    let _ = app.emit_to(EventTarget::webview(target), event, payload);
}

/// Andere Fenster über gespeicherte Änderungen informieren (sie laden den Stand neu)
fn notify_others(app: &tauri::AppHandle, from: &tauri::Webview) {
    for l in ui_labels(app) {
        if l != from.label() {
            let _ = app.emit_to(EventTarget::webview(l), "state-changed", ());
        }
    }
}

#[cfg(desktop)]
static NEXT_WIN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

/// Tab in ein neues Fenster herauslösen: Beschreibung des Tabs merken, Fenster öffnen.
/// Das neue Fenster holt die Beschreibung beim Start mit take_handoff ab.
#[cfg(desktop)]
#[tauri::command]
fn tab_detach(app: tauri::AppHandle, state: State<'_, AppState>, desc: Value, x: f64, y: f64, w: f64, h: f64) -> R<String> {
    let n = NEXT_WIN.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (label, ui) = (format!("win-{n}"), format!("ui-{n}"));
    state.handoff.lock().unwrap().insert(ui.clone(), desc);
    create_window(&app, &label, &ui, Some((x, y)), Some((w, h))).map_err(|e| {
        state.handoff.lock().unwrap().remove(&ui);
        format!("Neues Fenster konnte nicht geöffnet werden: {e}")
    })?;
    Ok(label)
}

#[tauri::command]
fn take_handoff(webview: tauri::Webview, state: State<'_, AppState>) -> Value {
    state.handoff.lock().unwrap().remove(webview.label()).unwrap_or(Value::Null)
}

/// Terminal-Ausgabe eines Tabs vorübergehend puffern (Tab zieht in ein anderes Fenster um)
#[tauri::command]
fn term_hold(state: State<'_, AppState>, tab: String) -> bool {
    state.relays.lock().unwrap().get(&tab).map(|r| r.hold()).is_some()
}

/// Terminal-Ausgabe an den Kanal des neuen Fensters leiten (Gepuffertes zuerst)
#[tauri::command]
fn term_attach(state: State<'_, AppState>, tab: String, events: Channel<ssh::SshEvent>) -> bool {
    state.relays.lock().unwrap().get(&tab).map(|r| r.attach(events)).is_some()
}

/// Web-Tab samt Seite in das Fenster des Aufrufers umhängen
#[cfg(desktop)]
#[tauri::command]
fn web_move(app: tauri::AppHandle, webview: tauri::Webview, tab: String) -> R<()> {
    let wv = app.get_webview(&web::label(&tab)).ok_or("Web-Tab nicht gefunden")?;
    wv.reparent(&webview.window()).map_err(|e| e.to_string())
}

/// Zustand beim Start: Einstellungen, Sync-Datei (einmal abgleichen), Zugangsdaten.
/// Läuft im setup, weil unter Android erst dann der Datenordner der App feststeht.
fn init_state() -> (AppState, Option<PathBuf>) {
    // Sync-Datei beim Start laden (aus den Einstellungen oder von der Befehlszeile)
    let mut settings = store::load_settings();
    let sync_path = sync_arg()
        .map(|p| std::path::absolute(&p).unwrap_or(p))
        .or_else(|| settings.get("syncFile").and_then(|v| v.as_str()).map(PathBuf::from));
    let mut sync = sync::Sync::new(sync_path);
    let mut start_conflict = None;
    match sync.tick() {
        Ok(sync::Outcome::Pulled { conflict }) => start_conflict = conflict,
        Ok(_) => {}
        Err(e) => eprintln!("Synchronisation beim Start: {e}"),
    }
    settings = store::load_settings();
    match &sync.path {
        Some(p) => settings["syncFile"] = json!(p),
        None => { settings.as_object_mut().map(|o| o.remove("syncFile")); }
    }

    // Startwerte wie gewünscht: RDP/VNC im Tab, kein Vollbild
    settings["rdpEmbedded"] = json!(true);
    settings["vncEmbedded"] = json!(true);
    settings["rdpFullscreen"] = json!(false);
    let _ = store::save_settings(&settings);

    let secrets = secrets::Secrets::new(store::vault_file());
    {
        let mut v = secrets.vault.lock().unwrap();
        v.auto_lock_min = settings.get("vaultAutoLock").and_then(|x| x.as_u64()).unwrap_or(15);
        let wants_vault = settings.get("secretStore").and_then(|x| x.as_str()) == Some("vault");
        if wants_vault && v.exists() {
            *secrets.backend.lock().unwrap() = "vault".into();
        }
    }

    let state = AppState {
        secrets,
        settings: Mutex::new(settings),
        ssh: Mutex::new(HashMap::new()),
        shells: Mutex::new(HashMap::new()),
        sftp: Mutex::new(HashMap::new()),
        guac: Mutex::new(HashMap::new()),
        ext: Mutex::new(HashMap::new()),
        pending: Arc::new(Mutex::new(HashMap::new())),
        sync: Mutex::new(sync),
        relays: Mutex::new(HashMap::new()),
        handoff: Mutex::new(HashMap::new()),
    };
    (state, start_conflict)
}

/// Android: Vordergrunddienst, solange Verbindungen offen sind (SessionService.kt in gen/android) –
/// sonst kappt Android die Netzverbindungen wenige Sekunden nachdem die App in den Hintergrund geht.
#[cfg(target_os = "android")]
mod android_sessions {
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Manager, Runtime};

    pub struct Sessions<R: Runtime>(pub PluginHandle<R>);

    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("cc-sessions")
            .setup(|app, api| {
                let h = api.register_android_plugin("de.local.verbindungsmanager", "SessionPlugin")?;
                app.manage(Sessions(h));
                Ok(())
            })
            .build()
    }
}

/// Zahl offener Verbindungen (Tabs) melden; 0 beendet den Vordergrunddienst (nur Android)
#[cfg(target_os = "android")]
#[tauri::command]
fn mobile_sessions(app: tauri::AppHandle, count: u32) -> R<()> {
    let s = app.state::<android_sessions::Sessions<tauri::Wry>>();
    s.0.run_mobile_plugin::<Value>("update", json!({ "count": count })).map(|_| ()).map_err(|e| e.to_string())
}

/// Startet das Programm; unter iPadOS und Android ist das der Einstiegspunkt der App.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android_sessions::init());
    // iPadOS/Android: das Plugin fs öffnet Adressen aus der Dateiauswahl (files.rs)
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_fs::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Android setzt kein HOME: Konfiguration, Cache und ~/.ssh liegen im Datenordner der App
            #[cfg(target_os = "android")]
            {
                let dir = app.path().app_data_dir()?;
                std::fs::create_dir_all(&dir)?;
                // SAFETY: einmal beim Start, bevor ein anderer Teil die Umgebung liest
                unsafe { std::env::set_var("HOME", &dir) };
            }
            let (state, start_conflict) = init_state();
            app.manage(state);
            #[cfg(desktop)]
            {
                create_window(app.handle(), "main", "ui", None, None)?;
                let _ui = app.get_webview("ui").ok_or("Oberfläche fehlt")?;
                // macOS: Abfrage für selbst signierte Zertifikate der Web-Tabs einbinden
                #[cfg(target_os = "macos")]
                web::mac_tls::install(app.handle(), &_ui);
                // Cookies früherer Web-Sitzungen löschen (z. B. nach Absturz oder Beenden mit offenen
                // Web-Tabs). Die Oberfläche selbst nutzt keine Cookies.
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if let Some(ui) = handle.get_webview("ui") {
                        web::clear_leftover_cookies(&handle, &ui);
                    }
                });
            }
            // iPadOS/Android: ein Fenster mit genau einer Webansicht, Kennung wie am Desktop „ui“
            #[cfg(mobile)]
            tauri::WebviewWindowBuilder::new(app, "ui", WebviewUrl::App("index.html".into())).build()?;
            // Synchronisation: alle 3 Sekunden abgleichen
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Some(c) = start_conflict {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    emit_ui(&handle, "sync-pulled", json!({"conflict": c}));
                }
                loop {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    let h = handle.clone();
                    let _ = tauri::async_runtime::spawn_blocking(move || sync_tick(&h)).await;
                }
            });
            // Tresor nach Leerlauf automatisch sperren
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(20)).await;
                    let state = handle.state::<AppState>();
                    let locked = state.secrets.vault.lock().unwrap().idle_check();
                    if locked {
                        emit_ui(&handle, "vault-changed", vault_status_of(&state));
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ssh_algorithms, #[cfg(target_os = "android")] mobile_sessions, #[cfg(desktop)] tab_detach, take_handoff, term_hold, term_attach, #[cfg(desktop)] web_move,
            load_state, ui_log, save_data, save_settings, custom_themes, theme_save, theme_delete, icon_url, icon_add,
            bitwarden::bitwarden, open_path, secret_has, secrets_present, secret_get, secret_set, secret_clear, vault_status, vault_unlock, vault_lock,
            vault_change_password, vault_entries, sync_set, sync_now, vault_export, vault_import, store_switch, export_config, export_json,
            import_file, answer, ssh_open, ssh_input, ssh_resize, ssh_close, sftp_open_shared, sftp_connect,
            sftp_list, sftp_mkdir, sftp_rename, sftp_delete, sftp_download, sftp_upload, sftp_preview,
            sftp_write_text, sftp_close, key_info, key_generate, key_import, key_clear, key_export, agent_list,
            guac_open, guac_close, ext_open, ext_stop,
            #[cfg(desktop)] web_open, #[cfg(desktop)] web_bounds, #[cfg(desktop)] web_show, #[cfg(desktop)] web_close,
            #[cfg(desktop)] web_trust, #[cfg(desktop)] web_fill, #[cfg(desktop)] web_snapshot, #[cfg(desktop)] web_edge,
            shell_open, key_push,
            sshkey_generate, sshkey_import, sshkey_adopt, sshkey_passphrase, sshkey_describe, sshkey_scan,
            known_hosts_list, known_hosts_remove,
            ipam_scan, ipam_scan_stop, ipam_resolve, ipam_neighbors, write_text_file, read_text_file
        ])
        .build(tauri::generate_context!())
        .expect("C-Connect konnte nicht starten")
        .run(|app, ev| {
            // Letzte Änderungen vor dem Beenden noch in die Sync-Datei schreiben
            if let tauri::RunEvent::Exit = ev {
                sync_tick(app);
            }
        });
}
