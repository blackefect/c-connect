//! Externe Programme: FreeRDP / mstsc, TigerVNC und TeamViewer.
//! Passwörter möglichst nicht auf der Kommandozeile (dort wären sie für andere Prozesse
//! sichtbar): FreeRDP 3 liest sie über stdin, TigerVNC aus einer privaten Passwortdatei,
//! TeamViewer bekommt sie über die Zwischenablage. Ausnahme: das alte FreeRDP 2 kennt keine
//! verlässliche Übergabe über stdin (es fragt dort Domäne und Passwort einzeln ab) und bekommt
//! das Passwort deshalb weiterhin als /p:.

use crate::AppState;
use crate::ssh::split_host;
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::process::Stdio;
use tauri::Manager;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExtEvent {
    Started { label: String },
    Line { text: String },
    Exited { code: Option<i32> },
    Error { message: String },
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

/// Programme auf dem System suchen und starten. Als Flatpak laufen FreeRDP, TigerVNC und
/// TeamViewer auf dem Host (über „flatpak-spawn --host“), nicht in der Sandbox.
fn which(name: &str) -> Option<PathBuf> {
    if crate::store::in_flatpak() {
        let out = std::process::Command::new("flatpak-spawn")
            .args(["--host", "sh", "-c", "command -v \"$1\"", "sh", name]).output().ok()?;
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return (out.status.success() && !p.is_empty()).then(|| PathBuf::from(p));
    }
    which_local(name)
}

fn host_file_exists(p: &std::path::Path) -> bool {
    if crate::store::in_flatpak() {
        return std::process::Command::new("flatpak-spawn").arg("--host").arg("test").arg("-f").arg(p)
            .status().map(|s| s.success()).unwrap_or(false);
    }
    p.is_file()
}

fn std_command(program: &std::path::Path) -> std::process::Command {
    if crate::store::in_flatpak() {
        let mut c = std::process::Command::new("flatpak-spawn");
        c.arg("--host").arg(program);
        c
    } else {
        std::process::Command::new(program)
    }
}

fn which_local(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for cand in [dir.join(name), dir.join(format!("{name}.exe"))] {
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn find_freerdp() -> Option<(PathBuf, u8)> {
    for name in ["sdl-freerdp3", "sdl-freerdp", "wlfreerdp3", "xfreerdp3", "wlfreerdp", "xfreerdp"] {
        if let Some(p) = which(name) {
            let v3 = name.ends_with('3') || std_command(&p).arg("/version").output()
                .map(|o| String::from_utf8_lossy(&o.stdout).contains(" 3.")).unwrap_or(false);
            return Some((p, if v3 { 3 } else { 2 }));
        }
    }
    None
}

pub fn find_teamviewer() -> Option<PathBuf> {
    if let Some(p) = which("teamviewer") {
        return Some(p);
    }
    let candidates = [
        "/opt/teamviewer/tv_bin/script/teamviewer",
        r"C:\Program Files\TeamViewer\TeamViewer.exe",
        r"C:\Program Files (x86)\TeamViewer\TeamViewer.exe",
        "/Applications/TeamViewer.app/Contents/MacOS/TeamViewer",
    ];
    candidates.iter().map(PathBuf::from).find(|p| host_file_exists(p))
}

struct Plan {
    program: PathBuf,
    args: Vec<String>,
    stdin: Option<String>,
    label: String,
    cleanup: Option<PathBuf>,
}

fn plan(conn: &Value, password: Option<&str>, fullscreen: bool) -> Result<Plan, String> {
    let kind = s(conn, "type");
    match kind {
        "rdp" => {
            let (host, port) = split_host(s(conn, "host"), conn.get("port").and_then(|p| p.as_u64()), 3389);
            if cfg!(windows) {
                let mut args = vec![format!("/v:{host}:{port}")];
                if fullscreen { args.push("/f".into()); }
                return Ok(Plan { program: "mstsc.exe".into(), args, stdin: None,
                                 label: format!("mstsc {host}:{port}"), cleanup: None });
            }
            if cfg!(target_os = "macos") && find_freerdp().is_none() {
                return Ok(Plan { program: "open".into(),
                                 args: vec![format!("rdp://full%20address=s:{host}:{port}")],
                                 stdin: None, label: format!("Microsoft Remote Desktop {host}:{port}"), cleanup: None });
            }
            let (program, version) = find_freerdp().ok_or(
                "FreeRDP ist nicht installiert (Arch/Manjaro: „freerdp“, Debian/Ubuntu: „freerdp3-sdl“).")?;
            let mut args = vec![format!("/v:{host}:{port}"), "/dynamic-resolution".into(), "+clipboard".into(),
                                format!("/t:{}", s(conn, "name"))];
            if !s(conn, "user").is_empty() { args.push(format!("/u:{}", s(conn, "user"))); }
            if !s(conn, "domain").is_empty() { args.push(format!("/d:{}", s(conn, "domain"))); }
            args.push(if version == 3 { "/cert:tofu".into() } else { "/cert-tofu".into() });
            if fullscreen { args.push("/f".into()); }
            if let Some(pw) = password { args.push(format!("/p:{pw}")); }
            let label = format!("{} {host}:{port}", program.file_name().unwrap().to_string_lossy());
            if version == 3 {
                // Argumente inkl. Passwort über stdin, damit sie nicht in `ps` stehen – je Zeile eines,
                // also dürfen Name, Benutzer & Co. keinen Zeilenumbruch enthalten (sonst neue Optionen)
                let lines: Vec<String> = args.iter().map(|a| a.replace(['\r', '\n'], " ")).collect();
                Ok(Plan { program, args: vec!["/args-from:stdin".into()], stdin: Some(lines.join("\n") + "\n"),
                          label, cleanup: None })
            } else {
                Ok(Plan { program, args, stdin: None, label, cleanup: None })
            }
        }
        "vnc" => {
            let (host, port) = split_host(s(conn, "host"), conn.get("port").and_then(|p| p.as_u64()), 5900);
            let viewer = which("vncviewer").or_else(|| which("xtigervncviewer"))
                .ok_or("TigerVNC ist nicht installiert (Paket „tigervnc“ bzw. „tigervnc-viewer“).")?;
            let mut args = vec![format!("{host}::{port}")];
            let mut cleanup = None;
            if let (Some(pw), Some(vncpasswd)) = (password, which("vncpasswd")) {
                let out = std_command(&vncpasswd).arg("-f").stdin(Stdio::piped())
                    .stdout(Stdio::piped()).spawn().and_then(|mut c| {
                        use std::io::Write;
                        c.stdin.take().unwrap().write_all(pw.as_bytes())?;
                        c.wait_with_output()
                    });
                if let Ok(o) = out {
                    if o.status.success() {
                        let path = crate::store::data_dir().join(format!("vncpasswd-{}", uuid::Uuid::new_v4().simple()));
                        crate::store::write_private(&path, &o.stdout)?;
                        args.push("-passwd".into());
                        args.push(path.to_string_lossy().into());
                        cleanup = Some(path);
                    }
                }
            }
            if fullscreen { args.push("-FullScreen".into()); }
            Ok(Plan { program: viewer, args, stdin: None, label: format!("vncviewer {host}:{port}"), cleanup })
        }
        "teamviewer" => {
            let id: String = s(conn, "host").chars().filter(|c| c.is_ascii_digit()).collect();
            let program = find_teamviewer().ok_or(
                "TeamViewer ist nicht installiert. Unter Manjaro aus dem AUR installieren (z. B. „pamac build \
                 teamviewer“) und den Dienst starten: „sudo systemctl enable --now teamviewerd“.")?;
            Ok(Plan { program, args: vec!["-i".into(), id.clone()], stdin: None, label: format!("TeamViewer ID {id}"),
                      cleanup: None })
        }
        _ => Err("Unbekannter Verbindungstyp.".into()),
    }
}

pub async fn run(app: tauri::AppHandle, tab: String, conn: Value, password: Option<String>,
                 fullscreen: bool, events: Channel<ExtEvent>) {
    let p = match plan(&conn, password.as_deref(), fullscreen) {
        Ok(p) => p,
        Err(e) => {
            let _ = events.send(ExtEvent::Error { message: e });
            return;
        }
    };
    let mut cmd = if crate::store::in_flatpak() && p.program.is_absolute() {
        let mut c = Command::new("flatpak-spawn");
        c.arg("--host").arg(&p.program);
        c
    } else {
        Command::new(&p.program)
    };
    cmd.args(&p.args).stdout(Stdio::piped()).stderr(Stdio::piped())
        .stdin(if p.stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .kill_on_drop(false);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = events.send(ExtEvent::Error { message: format!("Start fehlgeschlagen: {e}") });
            return;
        }
    };
    if let (Some(text), Some(mut stdin)) = (p.stdin, child.stdin.take()) {
        let _ = stdin.write_all(text.as_bytes()).await;
        drop(stdin);
    }
    let _ = events.send(ExtEvent::Started { label: p.label });
    let state = app.state::<AppState>();
    if let Some(pid) = child.id() {
        state.ext.lock().unwrap().insert(tab.clone(), pid);
    }
    for pipe in [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>),
                 child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)]
        .into_iter().flatten()
    {
        let ev = events.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(pipe).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let _ = ev.send(ExtEvent::Line { text: l });
            }
        });
    }
    let code = child.wait().await.ok().and_then(|s| s.code());
    state.ext.lock().unwrap().remove(&tab);
    if let Some(c) = p.cleanup {
        let _ = std::fs::remove_file(c);
    }
    let _ = events.send(ExtEvent::Exited { code });
}

pub fn stop(state: &AppState, tab: &str) {
    if let Some(pid) = state.ext.lock().unwrap().get(tab).copied() {
        #[cfg(unix)]
        unsafe {
            libc_kill(pid as i32, 15);
        }
        #[cfg(windows)]
        {
            let _ = std::process::Command::new("taskkill").args(["/PID", &pid.to_string()]).status();
        }
    }
}

#[cfg(unix)]
unsafe extern "C" {
    #[link_name = "kill"]
    fn libc_kill(pid: i32, sig: i32) -> i32;
}
