//! Lokale Shell im Tab (Verbindungsart „shell“): ein Pseudo-Terminal auf diesem Rechner.
//! macOS/Linux: die Login-Shell des Benutzers, Windows: PowerShell (über ConPTY).
//! Im Flatpak läuft die Shell über „flatpak-spawn --host“ auf dem System, nicht in der Sandbox.
//! Die Oberfläche nutzt denselben Terminal-Tab und dieselben Ereignisse wie SSH.

use crate::ssh::SshEvent;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde_json::Value;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri::ipc::Channel;
use tokio::sync::mpsc;

pub enum Msg {
    Data(Vec<u8>),
    Resize(u32, u32),
    /// Tab geschlossen: Shell beenden
    Close,
    /// Shell hat sich beendet: Pseudo-Terminal freigeben
    Exited,
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim()
}

fn size(cols: u32, rows: u32) -> PtySize {
    PtySize { cols: cols.clamp(2, 1000) as u16, rows: rows.clamp(2, 1000) as u16, pixel_width: 0, pixel_height: 0 }
}

fn expand_home(p: &str) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_default();
    if p == "~" { return home; }
    if let Some(rest) = p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")) { return home.join(rest); }
    PathBuf::from(p)
}

/// Startordner: eingestellter Ordner, sonst der Benutzerordner
fn start_dir(conn: &Value) -> PathBuf {
    let d = s(conn, "cwd");
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
    if d.is_empty() { return home; }
    let p = expand_home(d);
    if p.is_dir() { p } else { home }
}

/// Standard-Shell unter macOS/Linux: $SHELL, sonst die üblichen Pfade
fn unix_shell() -> String {
    if let Ok(sh) = std::env::var("SHELL") {
        if !sh.is_empty() && Path::new(&sh).exists() { return sh; }
    }
    for c in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
        if Path::new(c).exists() { return c.into(); }
    }
    "/bin/sh".into()
}

/// Standard-Shell unter Windows: PowerShell 7 (pwsh), sonst Windows PowerShell, sonst cmd
fn windows_shell() -> String {
    let in_path = |exe: &str| std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| d.join(exe).is_file())).unwrap_or(false);
    if in_path("pwsh.exe") { return "pwsh.exe".into(); }
    if in_path("powershell.exe") { return "powershell.exe".into(); }
    std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
}

/// Sprache für die Shell, wenn das Programm ohne LANG gestartet wurde (macOS-Apps aus dem Finder)
fn mac_lang() -> Option<String> {
    let out = std::process::Command::new("defaults").args(["read", "-g", "AppleLocale"]).output().ok()?;
    let loc = String::from_utf8_lossy(&out.stdout).trim().split('@').next()?.to_string();
    (!loc.is_empty() && loc.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')).then(|| format!("{loc}.UTF-8"))
}

/// Befehl für die Shell zusammenstellen. Eigenes Programm: Feld „command“ (mit Argumenten).
pub fn build_command(conn: &Value) -> Result<CommandBuilder, String> {
    let custom = s(conn, "command");
    let dir = start_dir(conn);
    let words = if custom.is_empty() { Vec::new() } else {
        shell_words::split(custom).map_err(|e| format!("Programm der Shell nicht lesbar: {e}"))?
    };

    // Flatpak: auf dem System starten, nicht in der Sandbox
    if cfg!(target_os = "linux") && crate::store::in_flatpak() {
        let mut cmd = CommandBuilder::new("flatpak-spawn");
        cmd.args(["--host", "--watch-bus", "--env=TERM=xterm-256color", "--env=COLORTERM=truecolor"]);
        cmd.arg(format!("--directory={}", dir.display()));
        if words.is_empty() {
            // Login-Shell des Benutzers auf dem System (nicht die der Sandbox)
            cmd.args(["sh", "-c", "s=$(getent passwd \"$(id -un)\" 2>/dev/null | cut -d: -f7); exec \"${s:-${SHELL:-/bin/sh}}\" -l"]);
        } else {
            cmd.args(&words);
        }
        cmd.cwd(&dir);
        return Ok(cmd);
    }

    let mut cmd = if words.is_empty() {
        if cfg!(windows) {
            let sh = windows_shell();
            let mut c = CommandBuilder::new(&sh);
            if !sh.to_ascii_lowercase().ends_with("cmd.exe") { c.arg("-NoLogo"); }
            c
        } else {
            let mut c = CommandBuilder::new(unix_shell());
            c.arg("-l");   // Login-Shell: lädt Profil und PATH wie im Terminal
            c
        }
    } else {
        let mut c = CommandBuilder::new(&words[0]);
        c.args(&words[1..]);
        c
    };
    cmd.cwd(&dir);
    if !cfg!(windows) {
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        if cfg!(target_os = "macos") && std::env::var_os("LANG").is_none() {
            if let Some(lang) = mac_lang() { cmd.env("LANG", lang); }
        }
    }
    Ok(cmd)
}

/// Shell starten und bis zum Ende bedienen. Ereignisse wie beim SSH-Terminal.
pub fn run(app: tauri::AppHandle, tab: String, conn: Value, cols: u32, rows: u32, events: Channel<SshEvent>) -> Result<(), String> {
    let cmd = build_command(&conn)?;
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| format!("Pseudo-Terminal nicht verfügbar: {e}"))?;
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Shell konnte nicht gestartet werden: {e}"))?;
    drop(pair.slave);
    let master = pair.master;
    let mut reader = master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = master.take_writer().map_err(|e| e.to_string())?;
    let mut killer = child.clone_killer();

    let (tx, mut rx) = mpsc::unbounded_channel::<Msg>();
    app.state::<crate::AppState>().shells.lock().unwrap().insert(tab.clone(), tx.clone());
    let events = crate::ssh::Relay::new(events);
    app.state::<crate::AppState>().relays.lock().unwrap().insert(tab.clone(), events.clone());
    events.send(SshEvent::Connected);

    // Ausgabe der Shell → Terminal
    let ev_out = events.clone();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        let mut buf = [0u8; 16384];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => ev_out.send(SshEvent::Data { b64: B64.encode(&buf[..n]) }),
            }
        }
        let _ = done_tx.send(());
    });

    // Eingaben, Größenänderung, Beenden
    std::thread::spawn(move || {
        let master = master;
        while let Some(m) = rx.blocking_recv() {
            match m {
                Msg::Data(b) => { let _ = writer.write_all(&b); let _ = writer.flush(); }
                Msg::Resize(c, r) => { let _ = master.resize(size(c, r)); }
                Msg::Close => { let _ = killer.kill(); }
                Msg::Exited => break,
            }
        }
        // Pseudo-Terminal schließen; unter Windows endet erst damit das Lesen
        drop(writer);
        drop(master);
    });

    // Auf das Ende der Shell warten, restliche Ausgabe abwarten, dann melden
    std::thread::spawn(move || {
        let status = child.wait();
        let _ = tx.send(Msg::Exited);
        let _ = done_rx.recv_timeout(std::time::Duration::from_secs(3));
        app.state::<crate::AppState>().shells.lock().unwrap().remove(&tab);
        let reason = match status {
            Ok(st) if st.success() => "Shell beendet.".to_string(),
            Ok(st) => format!("Shell beendet (Status {}).", st.exit_code()),
            Err(e) => format!("Shell beendet ({e})."),
        };
        events.send(SshEvent::Closed { reason });
        app.state::<crate::AppState>().relays.lock().unwrap().remove(&tab);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn custom_command_and_dir() {
        let conn = serde_json::json!({"command": "/bin/sh -c 'echo hallo'", "cwd": "~"});
        let cmd = build_command(&conn).unwrap();
        let argv: Vec<String> = cmd.get_argv().iter().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(argv, vec!["/bin/sh", "-c", "echo hallo"]);
        assert_eq!(cmd.get_cwd().map(PathBuf::from), Some(dirs::home_dir().unwrap().into()));
    }
    #[test]
    fn default_shell_is_login_shell() {
        let cmd = build_command(&serde_json::json!({})).unwrap();
        let argv: Vec<String> = cmd.get_argv().iter().map(|a| a.to_string_lossy().to_string()).collect();
        if cfg!(windows) { assert!(!argv.is_empty()); } else { assert_eq!(argv.last().map(|s| s.as_str()), Some("-l")); }
    }
    #[test]
    fn real_shell_runs() {
        // echte Shell im Pseudo-Terminal wie im Programm: paralleles Lesen, Ende wird erkannt
        if cfg!(windows) { return; }
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut child = pair.slave.spawn_command(build_command(&serde_json::json!({"command": "/bin/sh -c 'echo C-CONNECT-OK; sleep 0.3'"})).unwrap()).unwrap();
        drop(pair.slave);
        let mut r = pair.master.try_clone_reader().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(n) = r.read(&mut buf) { if n == 0 { break; } out.extend_from_slice(&buf[..n]); }
            let _ = tx.send(out);
        });
        assert!(child.wait().unwrap().success());
        drop(pair.master);
        let out = rx.recv_timeout(std::time::Duration::from_secs(5)).expect("Lesen endet nach dem Ende der Shell");
        assert!(String::from_utf8_lossy(&out).contains("C-CONNECT-OK"));
    }
}
