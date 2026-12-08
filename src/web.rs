//! Management-Web-Oberflächen als eigene, eingebettete Webansicht über dem Tab-Bereich.
//! Zeigt nur die Seite selbst. Eingebettete Seiten haben keinen Zugriff auf die
//! Programmfunktionen (keine Rechte in capabilities/default.json).

use serde::Serialize;
use serde_json::json;
use tauri::{Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};
use url::Url;

// force: auch schon ausgefüllte Felder überschreiben (Ausfüllen von Hand); bei zweistufigen
// Anmeldungen (erst Benutzer, dann Passwort) wird der Benutzer sofort und das Passwort eingetragen,
// sobald das Feld erscheint.
const AUTOFILL_JS: &str = r#"
(function (user, pass, force) {
  function visible(el) { return el && el.offsetParent !== null && !el.disabled && !el.readOnly; }
  function setVal(el, v) {
    var desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
    if (desc && desc.set) desc.set.call(el, v); else el.value = v;
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
  }
  var userDone = false;
  function fill() {
    var pw = Array.from(document.querySelectorAll('input[type=password]')).filter(visible)[0];
    if (user && !userDone) {
      var inputs = Array.from(document.querySelectorAll(
        'input[type=text],input[type=email],input:not([type])')).filter(visible);
      var named = inputs.filter(function (i) {
        return /user|login|name|mail|account|benutzer|anmeld/i.test(
          (i.name || '') + (i.id || '') + (i.autocomplete || '') + (i.placeholder || ''));
      });
      var before = pw ? inputs.filter(function (i) {
        return i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING;
      }) : [];
      var u = named[0] || before[before.length - 1] || (force && !pw && inputs.length === 1 ? inputs[0] : null);
      if (u) { if (force || !u.value) setVal(u, user); userDone = true; }
    }
    if (!pw) return false;
    if (pass && (force || !pw.value)) setVal(pw, pass);
    if (force) pw.focus();
    return true;
  }
  if (fill()) return;
  var obs = new MutationObserver(function () { if (fill()) obs.disconnect(); });
  obs.observe(document.documentElement, {childList: true, subtree: true});
  setTimeout(function () { obs.disconnect(); }, 15000);
})(__USER__, __PASS__, __FORCE__);
"#;

pub fn autofill_js(user: &str, pass: &str, force: bool) -> String {
    AUTOFILL_JS.replace("__USER__", &serde_json::to_string(user).unwrap())
        .replace("__PASS__", &serde_json::to_string(pass).unwrap())
        .replace("__FORCE__", if force { "true" } else { "false" })
}

/// Zugang in die gerade angezeigte Seite eintragen (vom Nutzer ausgelöst).
pub fn fill(app: &tauri::AppHandle, tab: &str, user: &str, pass: &str) -> Result<(), String> {
    let wv = app.get_webview(&label(tab)).ok_or("Webansicht nicht gefunden")?;
    wv.eval(autofill_js(user, pass, true)).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

pub fn label(tab: &str) -> String {
    format!("web-{}", tab.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>())
}

fn same_host(a: &Url, b: &Url) -> bool {
    a.host_str().is_some() && a.host_str() == b.host_str()
}

fn unique_download(name: &str) -> std::path::PathBuf {
    let dir = crate::store::download_dir();
    let _ = std::fs::create_dir_all(&dir);
    let p = std::path::Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "download".into());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut target = dir.join(format!("{stem}{ext}"));
    let mut n = 2;
    while target.exists() {
        target = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    target
}

pub fn toast(app: &tauri::AppHandle, text: String) {
    let _ = app.emit_to(EventTarget::webview("ui"), "toast", text);
}

#[allow(clippy::too_many_arguments)]
pub fn open(app: &tauri::AppHandle, tab: &str, url: &str, rect: &Rect, user: String,
            password: Option<String>, pinned_pem: Option<String>) -> Result<(), String> {
    let window = app.get_window("main").ok_or("Hauptfenster fehlt")?;
    let target = Url::parse(url).map_err(|e| format!("Ungültige Adresse: {e}"))?;
    let lbl = label(tab);
    if let Some(old) = app.get_webview(&lbl) {
        let _ = old.close();
    }
    let tab_id = tab.to_string();

    // Anmeldedaten nur auf dem eingestellten Host eintragen, nie auf fremden Seiten
    let fill_target = target.clone();
    let creds = (user, password.unwrap_or_default());
    let app_dl = app.clone();
    let app_pop = app.clone();
    let tab_pop = tab_id.clone();
    let builder = WebviewBuilder::new(&lbl, WebviewUrl::External(target.clone()))
        .on_page_load(move |wv, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Finished { return; }
            if !same_host(payload.url(), &fill_target) || (creds.0.is_empty() && creds.1.is_empty()) { return; }
            let _ = wv.eval(autofill_js(&creds.0, &creds.1, false));
        })
        .on_download(move |_wv, ev| {
            match ev {
                tauri::webview::DownloadEvent::Requested { url, destination } => {
                    let name = destination.file_name().map(|n| n.to_string_lossy().to_string())
                        .filter(|n| !n.is_empty())
                        .or_else(|| url.path_segments().and_then(|mut s| s.next_back()).map(|s| s.to_string()))
                        .filter(|n| !n.is_empty())
                        .unwrap_or_else(|| "download".into());
                    *destination = unique_download(&name);
                }
                tauri::webview::DownloadEvent::Finished { path, success, .. } => {
                    let text = match (success, path) {
                        (true, Some(p)) => format!("Heruntergeladen: {}", p.display()),
                        (true, None) => "Download abgeschlossen (Ordner Downloads)".into(),
                        (false, _) => "Download fehlgeschlagen".into(),
                    };
                    toast(&app_dl, text);
                }
                _ => {}
            }
            true
        })
        .on_new_window(move |url, _features| {
            // Popups (z. B. Konsolenfenster) als eigenen Tab öffnen
            let _ = app_pop.emit_to(EventTarget::webview("ui"), "web-popup",
                                    json!({"tab": tab_pop, "url": url.to_string()}));
            tauri::webview::NewWindowResponse::Deny
        });

    let wv = window.add_child(builder, LogicalPosition::new(rect.x, rect.y), LogicalSize::new(rect.w.max(1.0), rect.h.max(1.0)))
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "linux")]
    linux_tls::install(app.clone(), &wv, tab_id, pinned_pem);
    #[cfg(not(target_os = "linux"))]
    let _ = (wv, pinned_pem); // Windows/macOS: Zertifikate prüft die System-Webansicht selbst
    Ok(())
}

/// Host eines Cookies passt zu einem Host (Cookie-Domain „.example.org“ gilt auch für Unterdomänen)
fn cookie_matches(domain: &str, host: &str) -> bool {
    let d = domain.trim_start_matches('.').to_ascii_lowercase();
    let h = host.to_ascii_lowercase();
    !d.is_empty() && (h == d || h.ends_with(&format!(".{d}")))
}

/// Cookies einer Web-Sitzung beim Schließen löschen. Cookies von Seiten, die in anderen
/// Web-Tabs noch offen sind, bleiben erhalten (sonst wären diese abgemeldet).
/// Muss außerhalb des Hauptthreads laufen (async-Befehl), sonst hängt WebView2 unter Windows.
pub fn forget_cookies(app: &tauri::AppHandle, closing: &tauri::Webview) {
    let keep: Vec<String> = app.webviews().into_iter()
        .filter(|(l, _)| l.starts_with("web-") && l.as_str() != closing.label())
        .filter_map(|(_, wv)| wv.url().ok().and_then(|u| u.host_str().map(|h| h.to_string())))
        .collect();
    let Ok(cookies) = closing.cookies() else { return };
    for c in cookies {
        let domain = c.domain().unwrap_or("").to_string();
        if keep.iter().any(|h| cookie_matches(&domain, h)) { continue; }
        let _ = closing.delete_cookie(c);
    }
}

/// Beim Start: Cookies, die noch von früheren Web-Sitzungen stammen, löschen (alle Webansichten
/// teilen denselben Cookie-Speicher; die Oberfläche selbst setzt keine Cookies)
pub fn clear_leftover_cookies(app: &tauri::AppHandle, ui: &tauri::Webview) {
    if app.webviews().keys().any(|l| l.starts_with("web-")) { return; }
    if let Ok(cookies) = ui.cookies() {
        for c in cookies { let _ = ui.delete_cookie(c); }
    }
}

pub fn trust(app: &tauri::AppHandle, tab: &str, pem: String, host: String, uri: String) -> Result<(), String> {
    let wv = app.get_webview(&label(tab)).ok_or("Webansicht nicht gefunden")?;
    #[cfg(target_os = "linux")]
    {
        wv.with_webview(move |pv| {
            use webkit2gtk::{WebContextExt, WebViewExt};
            let view = pv.inner();
            if let (Some(ctx), Ok(cert)) = (view.context(), webkit2gtk::gio::TlsCertificate::from_pem(&pem)) {
                ctx.allow_tls_certificate_for_host(&cert, &host);
            }
            view.load_uri(&uri);
        }).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (pem, host);
        wv.navigate(Url::parse(&uri).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn cookie_domains() {
        use super::cookie_matches as m;
        assert!(m(".example.org", "example.org"));
        assert!(m(".example.org", "pve.example.org"));
        assert!(m("192.168.1.10", "192.168.1.10"));
        assert!(!m("example.org", "badexample.org"));
        assert!(!m("", "example.org"));
        assert!(!m("192.168.1.10", "192.168.1.100"));
    }
}

#[cfg(target_os = "linux")]
mod linux_tls {
    use super::*;
    use sha2::{Digest, Sha256};
    use webkit2gtk::gio::TlsCertificateFlags as F;
    use webkit2gtk::glib::prelude::ObjectExt;
    use webkit2gtk::{WebContextExt, WebViewExt};

    pub fn install(app: tauri::AppHandle, wv: &tauri::Webview, tab: String, pinned: Option<String>) {
        let _ = wv.with_webview(move |pv| {
            let view = pv.inner();
            view.connect_load_failed_with_tls_errors(move |view, uri, cert, errors| {
                let host = Url::parse(uri).ok().and_then(|u| u.host_str().map(|h| h.to_string())).unwrap_or_default();
                let pem = cert.property::<Option<String>>("certificate-pem").unwrap_or_default();
                // gemerktes Zertifikat → still zulassen
                if let Some(p) = &pinned {
                    if p.trim() == pem.trim() {
                        if let Some(ctx) = view.context() {
                            ctx.allow_tls_certificate_for_host(cert, &host);
                        }
                        view.load_uri(uri);
                        return true;
                    }
                }
                let der: Vec<u8> = cert.property::<Option<webkit2gtk::glib::ByteArray>>("certificate")
                    .map(|b| b.to_vec()).unwrap_or_default();
                let fp = Sha256::digest(&der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":");
                let mut reasons = Vec::new();
                for (flag, text) in [(F::UNKNOWN_CA, "von einer unbekannten Stelle ausgestellt (z. B. selbst signiert)"),
                                     (F::BAD_IDENTITY, "nicht für diese Adresse ausgestellt"),
                                     (F::NOT_ACTIVATED, "noch nicht gültig"), (F::EXPIRED, "abgelaufen"),
                                     (F::REVOKED, "widerrufen"), (F::INSECURE, "mit einem unsicheren Verfahren erstellt")] {
                    if errors.contains(flag) { reasons.push(text); }
                }
                let issuer: Option<String> = cert.property::<Option<String>>("issuer-name");
                let until = cert.property::<Option<webkit2gtk::glib::DateTime>>("not-valid-after")
                    .and_then(|d| d.format("%d.%m.%Y").ok()).map(|s| s.to_string());
                let _ = app.emit_to(EventTarget::webview("ui"), "web-tls", json!({
                    "tab": tab, "uri": uri, "host": host, "pem": pem, "fingerprint": fp,
                    "reasons": reasons, "issuer": issuer, "until": until,
                    "changed": pinned.as_ref().map(|p| !p.trim().is_empty()).unwrap_or(false),
                }));
                true
            });
        });
    }
}
