//! Bitwarden über die offizielle CLI. Nur die eigene Oberfläche darf Befehle
//! ausführen. Sitzungen sind an ein Fenster gebunden und laufen selbständig ab.
use crate::AppState;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::Stdio,
    time::{Duration, Instant},
};
use tokio::{io::AsyncWriteExt, process::Command, sync::Mutex, time::timeout};
use uuid::Uuid;

type R<T> = Result<T, String>;
const TTL: Duration = Duration::from_secs(300);
const LOCKED: &str = "Bitwarden ist gesperrt. Bitte erneut entsperren.";
struct Session {
    owner: String,
    key: String,
    path: PathBuf,
    started: Instant,
}
static SESSION: Mutex<Option<Session>> = Mutex::const_new(None);

fn executable() -> R<PathBuf> {
    let home = dirs::home_dir().ok_or("Benutzerordner fehlt.")?;
    #[cfg(windows)]
    let paths = [
        home.join(".local/bin/bw.exe"),
        PathBuf::from(r"C:\Program Files\Bitwarden CLI\bw.exe"),
        home.join("scoop/shims/bw.exe"),
    ];
    #[cfg(not(windows))]
    let paths = [
        home.join(".local/bin/bw"),
        "/opt/homebrew/bin/bw".into(),
        "/usr/local/bin/bw".into(),
        "/usr/bin/bw".into(),
        "/snap/bin/bw".into(),
    ];
    paths.into_iter().find(|p| p.is_file()).ok_or(
        "Bitwarden CLI fehlt. Bitte bw installieren und anschließend mit bw login anmelden.".into(),
    )
}

// Keine Shell, keine Geheimnisse in Argumenten oder Fehlermeldungen.
async fn run(
    path: &PathBuf,
    args: &[&str],
    env: Option<(&str, &str)>,
    input: Option<&Value>,
) -> R<String> {
    let mut cmd = Command::new(path);
    cmd.args(args)
        .arg("--nointeraction")
        .env_remove("BW_SESSION")
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    if let Some((name, value)) = env {
        cmd.env(name, value);
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| "Bitwarden CLI konnte nicht gestartet werden.")?;
    if let Some(value) = input {
        let data = STANDARD.encode(value.to_string());
        child
            .stdin
            .take()
            .ok_or("Eingabe fehlt.")?
            .write_all(data.as_bytes())
            .await
            .map_err(|_| "Übergabe fehlgeschlagen.")?;
    }
    let out = child
        .wait_with_output()
        .await
        .map_err(|_| "Keine Antwort von Bitwarden.")?;
    if !out.status.success() {
        return Err(match args[0] {
            "unlock" => "Entsperren fehlgeschlagen. Master-Passwort und CLI-Anmeldung prüfen.",
            "sync" => "Synchronisation fehlgeschlagen. Netzwerk und Anmeldung prüfen.",
            _ => {
                "Bitwarden-Befehl fehlgeschlagen. Anmeldung, Verbindung und Berechtigungen prüfen."
            }
        }
        .into());
    }
    String::from_utf8(out.stdout).map_err(|_| "Ungültige CLI-Ausgabe.".into())
}
fn parse(s: &str) -> R<Value> {
    serde_json::from_str(s).map_err(|_| "Unerwartete Antwort der Bitwarden CLI.".into())
}
fn id(v: &Value) -> R<String> {
    Uuid::parse_str(v.as_str().unwrap_or_default())
        .map(|x| x.to_string())
        .map_err(|_| "Ungültige ID.".into())
}
fn summary(v: &Value) -> R<Value> {
    if v["type"] != 1
        || !v["deletedDate"].is_null()
        || !v["organizationId"].is_null()
        || v["reprompt"] != 0
        || !v["login"].is_object()
    {
        return Err(
            "Nur persönliche Logins ohne erneute Passwortabfrage werden unterstützt.".into(),
        );
    }
    Ok(
        json!({"id":id(&v["id"])?, "name":v["name"], "user":v["login"]["username"],
        "revision":v["revisionDate"], "favorite":v["favorite"], "hasPassword":v["login"]["password"].as_str().is_some_and(|s|!s.is_empty())}),
    )
}
impl Session {
    async fn call(&self, args: &[&str], input: Option<&Value>) -> R<String> {
        if self.started.elapsed() >= TTL {
            return Err(LOCKED.into());
        }
        run(&self.path, args, Some(("BW_SESSION", &self.key)), input).await
    }
    async fn item(&self, item_id: &str, data: &Value) -> R<Value> {
        let v = parse(&self.call(&["get", "item", item_id], None).await?)?;
        let meta = summary(&v)?;
        if meta["id"] != item_id
            || meta["revision"] != data["revision"]
            || !meta["revision"].is_string()
        {
            return Err("Eintrag geändert. Bitte Liste aktualisieren.".into());
        }
        Ok(v)
    }
}
async fn execute(owner: &str, state: &AppState, action: &str, data: Value) -> R<Value> {
    let mut guard = SESSION.lock().await;
    if action == "lock" {
        if guard.as_ref().is_some_and(|s| s.owner == owner) {
            *guard = None;
        }
        return Ok(Value::Null);
    }
    if action == "status" {
        let path = executable()?;
        let info = parse(&run(&path, &["status"], None, None).await?)?;
        return Ok(
            json!({"status":info["status"],"server":info["serverUrl"],"path":path,"email":info["userEmail"]}),
        );
    }
    if action == "unlock" {
        let path = executable()?;
        let password = data["password"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Master-Passwort fehlt.")?;
        let key = run(
            &path,
            &["unlock", "--passwordenv", "CC_BW_UNLOCK", "--raw"],
            Some(("CC_BW_UNLOCK", password)),
            None,
        )
        .await?;
        if key.trim().is_empty() {
            return Err(LOCKED.into());
        }
        let started = Instant::now();
        *guard = Some(Session {
            owner: owner.into(),
            key: key.trim().into(),
            path,
            started,
        });
        tokio::spawn(async move {
            tokio::time::sleep(TTL).await;
            let mut g = SESSION.lock().await;
            if g.as_ref().is_some_and(|s| s.started == started) {
                *g = None;
            }
        });
        return Ok(Value::Null);
    }
    let s = guard.as_ref().filter(|s| s.owner == owner).ok_or(LOCKED)?;
    match action {
        "generate" => {
            let password = s
                .call(&["generate", "-ulns", "--length", "24"], None)
                .await?;
            let password = password.trim_end();
            if password.len() != 24 {
                return Err("Generierung fehlgeschlagen.".into());
            }
            Ok(json!(password))
        }
        "list" | "sync" => {
            if action == "sync" {
                s.call(&["sync"], None).await?;
            }
            let items = parse(&s.call(&["list", "items"], None).await?)?;
            let list = items.as_array().ok_or("Keine Eintragsliste.")?;
            Ok(Value::Array(
                list.iter().filter_map(|v| summary(v).ok()).collect(),
            ))
        }
        "import" => {
            let item = s.item(&id(&data["id"])?, &data).await?;
            let pw = item["login"]["password"]
                .as_str()
                .filter(|p| !p.is_empty())
                .ok_or("Kein Passwort hinterlegt.")?;
            let dest = Uuid::parse_str(data["dest"].as_str().unwrap_or_default())
                .map_err(|_| "Ungültiger Zugang.")?;
            let name = data["name"].as_str().ok_or("Name fehlt.")?;
            state
                .secrets
                .set(
                    &format!("cred:{}", dest.simple()),
                    &format!("Zugang: {name}"),
                    pw,
                )
                .await?;
            Ok(Value::Null)
        }
        "create" | "edit" | "trash" => {
            let mut item = json!({"type":1,"login":{},"reprompt":0,"favorite":false});
            let mut item_id = String::new();
            if action != "create" {
                item_id = id(&data["id"])?;
                s.call(&["sync"], None).await?;
                item = s.item(&item_id, &data).await?;
                if action == "trash" {
                    s.call(&["delete", "item", &item_id], None).await?;
                    return Ok(Value::Null);
                }
                if item["login"]["fido2Credentials"]
                    .as_array()
                    .is_some_and(|v| !v.is_empty())
                {
                    return Err("Logins mit Passkeys bitte in Bitwarden bearbeiten.".into());
                }
            }
            item["name"] = json!(
                data["name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .ok_or("Name fehlt.")?
            );
            item["login"]["username"] = json!(data["user"].as_str().unwrap_or_default());
            if let Some(p) = data["password"].as_str().filter(|v| !v.is_empty()) {
                item["login"]["password"] = json!(p);
            } else if action == "create" {
                return Err("Passwort fehlt.".into());
            }
            if action == "create" {
                s.call(&["create", "item"], Some(&item)).await?;
            } else {
                s.call(&["edit", "item", &item_id], Some(&item)).await?;
            }
            Ok(Value::Null)
        }
        _ => Err("Unbekannte Aktion.".into()),
    }
}
#[tauri::command]
pub async fn bitwarden(
    webview: tauri::Webview,
    state: tauri::State<'_, AppState>,
    action: String,
    data: Value,
) -> R<Value> {
    let owner = webview.label();
    if cfg!(mobile) || !(owner == "ui" || owner.starts_with("ui-")) {
        return Err("Nur in der Desktop-Oberfläche verfügbar.".into());
    }
    timeout(
        Duration::from_secs(90),
        execute(owner, &state, &action, data),
    )
    .await
    .map_err(|_| "Zeitüberschreitung. Vor erneutem Speichern synchronisieren.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn login() -> Value {
        json!({"id":Uuid::new_v4().to_string(),"type":1,"name":"Demo","reprompt":0,"notes":"private","login":{"username":"Ada","password":"private","totp":"private"}})
    }
    #[test]
    fn list_contains_only_metadata() {
        let v = summary(&login()).unwrap();
        assert_eq!(v["user"], "Ada");
        assert_eq!(v["hasPassword"], true);
        assert!(!v.to_string().contains("private"));
    }
    #[tokio::test]
    async fn expired_session_never_starts_cli() {
        let session = Session {
            owner: "ui".into(),
            key: String::new(),
            path: PathBuf::new(),
            started: Instant::now() - TTL,
        };
        assert_eq!(
            session.call(&["list", "items"], None).await.unwrap_err(),
            LOCKED
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn cli_transport() {
        // Testprogramm ohne Bitwarden-Konto. Keine sensitiven Daten in argv.
        let shell = PathBuf::from("/bin/sh");
        let input = login();
        let encoded = run(
            &shell,
            &["-c", r#"test "$BW_SESSION" = demo && test "$#" = 0 && cat"#],
            Some(("BW_SESSION", "demo")),
            Some(&input),
        )
        .await
        .unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&STANDARD.decode(encoded).unwrap()).unwrap(),
            input
        );
        let err = run(&shell, &["-c", "echo private >&2; exit 1"], None, None)
            .await
            .unwrap_err();
        assert!(!err.contains("private"));
    }

    #[test]
    fn protected_and_invalid_items_are_excluded() {
        for (k, v) in [
            ("organizationId", json!("team")),
            ("reprompt", json!(1)),
            ("deletedDate", json!("today")),
            ("type", json!(2)),
            ("id", json!("--help")),
        ] {
            let mut item = login();
            item[k] = v;
            assert!(summary(&item).is_err());
        }
    }
}
