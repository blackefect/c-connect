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

/// Zugang in die gerade angezeigte Seite eintragen (vom Nutzer ausgelöst). Gehört die Seite nicht
/// zum Host der Verbindung (`expect`, z. B. nach einer Weiterleitung), wird nichts eingetragen und
/// der fremde Host zurückgegeben – die Oberfläche fragt nach und ruft mit `any_host` erneut auf.
pub fn fill(app: &tauri::AppHandle, tab: &str, expect: &str, any_host: bool, user: &str, pass: &str)
            -> Result<Option<String>, String> {
    let wv = app.get_webview(&label(tab)).ok_or("Webansicht nicht gefunden")?;
    if !any_host {
        let current = wv.url().map_err(|e| e.to_string())?;
        let own = Url::parse(expect).map(|t| same_host(&current, &t)).unwrap_or(false);
        if !own {
            return Ok(Some(current.host_str().unwrap_or("unbekannt").to_string()));
        }
    }
    wv.eval(autofill_js(user, pass, true)).map_err(|e| e.to_string())?;
    Ok(None)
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

/// Meldung an das Fenster, in dem der Web-Tab liegt
pub fn toast(app: &tauri::AppHandle, tab_label: &str, text: String) {
    crate::emit_ui_of(app, tab_label, "toast", text);
}

#[allow(clippy::too_many_arguments)]
pub fn open(app: &tauri::AppHandle, window: &tauri::Window, tab: &str, url: &str, rect: &Rect, user: String,
            password: Option<String>, pinned_pem: Option<String>) -> Result<(), String> {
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
    let lbl_dl = lbl.clone();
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
                    toast(&app_dl, &lbl_dl, text);
                }
                _ => {}
            }
            true
        })
        .on_new_window(move |url, _features| {
            // Popups (z. B. Konsolenfenster) als eigenen Tab öffnen
            crate::emit_ui_of(&app_pop, &label(&tab_pop), "web-popup", json!({"tab": tab_pop, "url": url.to_string()}));
            tauri::webview::NewWindowResponse::Deny
        });

    let wv = window.add_child(builder, LogicalPosition::new(rect.x, rect.y), LogicalSize::new(rect.w.max(1.0), rect.h.max(1.0)))
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "linux")]
    linux_tls::install(app.clone(), &wv, tab_id, pinned_pem);
    #[cfg(target_os = "macos")]
    mac_tls::register(&wv, tab_id, &target, pinned_pem);
    #[cfg(windows)]
    let _ = (wv, pinned_pem); // Windows: Zertifikate prüft die System-Webansicht selbst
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
        #[cfg(target_os = "macos")]
        if let Some(der) = pem_to_der(&pem) { mac_tls::allow(&host, &fingerprint(&der)); }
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
                crate::emit_ui_of(&app, &label(&tab), "web-tls", json!({
                    "tab": tab, "uri": uri, "host": host, "pem": pem, "fingerprint": fp,
                    "reasons": reasons, "issuer": issuer, "until": until,
                    "changed": pinned.as_ref().map(|p| !p.trim().is_empty()).unwrap_or(false),
                }));
                true
            });
        });
    }
}

// --------------------------------------------------------------------------
// Zertifikate (selbst signiert) unter macOS
// --------------------------------------------------------------------------

/// SHA-256-Fingerabdruck eines Zertifikats (DER) im Format AA:BB:…
#[allow(dead_code)]
fn fingerprint(der: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

/// PEM → DER (erstes Zertifikat; auch für unter Linux gemerkte Zertifikate)
#[allow(dead_code)]
fn pem_to_der(pem: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let start = pem.find("-----BEGIN CERTIFICATE-----")? + "-----BEGIN CERTIFICATE-----".len();
    let end = start + pem[start..].find("-----END CERTIFICATE-----")?;
    let b64: String = pem[start..end].chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD.decode(b64).ok()
}

#[allow(dead_code)]
fn der_to_pem(der: &[u8]) -> String {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(der);
    let lines: Vec<&str> = b64.as_bytes().chunks(64).map(|c| std::str::from_utf8(c).unwrap_or("")).collect();
    format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n", lines.join("\n"))
}

/// WKWebView meldet unbekannte Zertifikate nur über
/// `webView:didReceiveAuthenticationChallenge:completionHandler:` an den Navigations-Delegate.
/// Den von wry setzt Tauri, er kennt diese Methode nicht – die Seite bricht dann still ab.
/// Deshalb wird die Methode beim Start in die Delegate-Klasse eingefügt (vor dem ersten
/// Web-Tab, WebKit fragt die Methoden beim Zuweisen des Delegates ab):
/// - vom System vertraut → normale Prüfung
/// - Fingerabdruck für diesen Host zugelassen (gemerkt bzw. eben bestätigt) → zulassen
/// - sonst abbrechen und in der Oberfläche „Zertifikat prüfen“ zeigen (wie unter Linux)
#[cfg(target_os = "macos")]
pub mod mac_tls {
    use super::*;
    use block2::Block;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::sel;
    use std::collections::{HashMap, HashSet};
    use std::ffi::{CStr, c_char, c_void};
    use std::sync::{Mutex, OnceLock};

    type Id = *mut AnyObject;

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        fn SecTrustEvaluateWithError(trust: *mut c_void, error: *mut *mut c_void) -> bool;
        fn SecTrustGetCertificateCount(trust: *mut c_void) -> isize;
        fn SecTrustGetCertificateAtIndex(trust: *mut c_void, ix: isize) -> *mut c_void;
        fn SecCertificateCopyData(cert: *mut c_void) -> *mut c_void;
        fn SecCertificateCopySubjectSummary(cert: *mut c_void) -> *mut c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFDataGetBytePtr(d: *mut c_void) -> *const u8;
        fn CFDataGetLength(d: *mut c_void) -> isize;
        fn CFErrorGetCode(e: *mut c_void) -> isize;
        fn CFRelease(p: *mut c_void);
    }

    // Nachrichten ohne Typprüfung von objc2 (Rückgabetypen hier bekannt)
    unsafe fn send_id(obj: Id, sel: Sel) -> Id {
        let f: unsafe extern "C" fn(Id, Sel) -> Id = unsafe { std::mem::transmute(objc2::ffi::objc_msgSend as *const c_void) };
        if obj.is_null() { return std::ptr::null_mut(); }
        unsafe { f(obj, sel) }
    }
    unsafe fn send_ptr(obj: Id, sel: Sel) -> *mut c_void { unsafe { send_id(obj, sel) as *mut c_void } }
    unsafe fn send_isize(obj: Id, sel: Sel) -> isize {
        let f: unsafe extern "C" fn(Id, Sel) -> isize = unsafe { std::mem::transmute(objc2::ffi::objc_msgSend as *const c_void) };
        if obj.is_null() { return 0; }
        unsafe { f(obj, sel) }
    }
    /// NSString/CFString → Rust-String
    unsafe fn ns_str(s: Id) -> String {
        if s.is_null() { return String::new(); }
        let f: unsafe extern "C" fn(Id, Sel) -> *const c_char = unsafe { std::mem::transmute(objc2::ffi::objc_msgSend as *const c_void) };
        let p = unsafe { f(s, sel!(UTF8String)) };
        if p.is_null() { String::new() } else { unsafe { CStr::from_ptr(p) }.to_string_lossy().to_string() }
    }

    struct Tab { id: String, pinned_fp: Option<String> }
    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
    /// zugelassene Fingerabdrücke je Host
    static ALLOWED: Mutex<Option<HashMap<String, HashSet<String>>>> = Mutex::new(None);
    /// WKWebView (Zeiger) → Tab
    static TABS: Mutex<Option<HashMap<usize, Tab>>> = Mutex::new(None);

    pub fn allow(host: &str, fp: &str) {
        ALLOWED.lock().unwrap().get_or_insert_with(HashMap::new)
            .entry(host.to_ascii_lowercase()).or_default().insert(fp.to_string());
    }
    fn allowed(host: &str, fp: &str) -> bool {
        ALLOWED.lock().unwrap().as_ref().and_then(|m| m.get(&host.to_ascii_lowercase())).map(|s| s.contains(fp)).unwrap_or(false)
    }

    /// Web-Tab anmelden: gemerktes Zertifikat der Verbindung gilt für deren Host
    pub fn register(wv: &tauri::Webview, tab: String, target: &Url, pinned: Option<String>) {
        let pinned_fp = pinned.as_deref().and_then(pem_to_der).map(|d| fingerprint(&d));
        if let (Some(fp), Some(host)) = (&pinned_fp, target.host_str()) { allow(host, fp); }
        let _ = wv.with_webview(move |pv| {
            let mut m = TABS.lock().unwrap();
            let m = m.get_or_insert_with(HashMap::new);
            m.retain(|_, t| t.id != tab);
            m.insert(pv.inner() as usize, Tab { id: tab, pinned_fp });
        });
    }

    /// Methode in die Delegate-Klasse von wry einfügen (einmal, über die Webansicht der Oberfläche)
    pub fn install(app: &tauri::AppHandle, ui: &tauri::Webview) {
        let _ = APP.set(app.clone());
        let _ = ui.with_webview(|pv| unsafe {
            let delegate = send_id(pv.inner() as Id, sel!(navigationDelegate));
            if delegate.is_null() { eprintln!("[web] macOS: kein Navigations-Delegate gefunden"); return; }
            let cls = objc2::ffi::object_getClass(delegate) as *mut AnyClass;
            let imp: Imp = std::mem::transmute(challenge as unsafe extern "C-unwind" fn(Id, Sel, Id, Id, *mut Block<dyn Fn(isize, Id)>));
            let ok = objc2::ffi::class_addMethod(cls, sel!(webView:didReceiveAuthenticationChallenge:completionHandler:), imp, c"v@:@@@?".as_ptr());
            if !ok.as_bool() { eprintln!("[web] macOS: Zertifikatsabfrage nicht eingebunden (Methode existiert schon?)"); }
        });
    }

    // NSURLSessionAuthChallengeDisposition
    const USE_CREDENTIAL: isize = 0;
    const DEFAULT_HANDLING: isize = 1;
    const CANCEL: isize = 2;

    unsafe extern "C-unwind" fn challenge(_this: Id, _cmd: Sel, webview: Id, ch: Id, handler: *mut Block<dyn Fn(isize, Id)>) {
        let done = |disp: isize, cred: Id| unsafe { if let Some(h) = handler.as_ref() { h.call((disp, cred)); } };
        unsafe {
            let space = send_id(ch, sel!(protectionSpace));
            if ns_str(send_id(space, sel!(authenticationMethod))) != "NSURLAuthenticationMethodServerTrust" {
                return done(DEFAULT_HANDLING, std::ptr::null_mut());
            }
            let trust = send_ptr(space, sel!(serverTrust));
            if trust.is_null() { return done(DEFAULT_HANDLING, std::ptr::null_mut()); }
            let mut err: *mut c_void = std::ptr::null_mut();
            if SecTrustEvaluateWithError(trust, &mut err) {
                return done(DEFAULT_HANDLING, std::ptr::null_mut());
            }
            let code = if err.is_null() { 0 } else { let c = CFErrorGetCode(err); CFRelease(err); c };
            if SecTrustGetCertificateCount(trust) < 1 { return done(CANCEL, std::ptr::null_mut()); }
            let cert = SecTrustGetCertificateAtIndex(trust, 0);
            let data = SecCertificateCopyData(cert);
            if data.is_null() { return done(CANCEL, std::ptr::null_mut()); }
            let der = std::slice::from_raw_parts(CFDataGetBytePtr(data), CFDataGetLength(data).max(0) as usize).to_vec();
            CFRelease(data);
            let fp = fingerprint(&der);
            let host = ns_str(send_id(space, sel!(host)));
            if allowed(&host, &fp) {
                let cls = objc2::ffi::objc_getClass(c"NSURLCredential".as_ptr()) as Id;
                let f: unsafe extern "C" fn(Id, Sel, *mut c_void) -> Id = std::mem::transmute(objc2::ffi::objc_msgSend as *const c_void);
                let cred = f(cls, sel!(credentialForTrust:), trust);
                return done(USE_CREDENTIAL, cred);
            }
            // unbekannt: abbrechen und nachfragen (nur bei Web-Tabs; sonst normale Prüfung)
            let tab = TABS.lock().unwrap().as_ref().and_then(|m| m.get(&(webview as usize)).map(|t| (t.id.clone(), t.pinned_fp.clone())));
            let (Some((tab, pinned_fp)), Some(app)) = (tab, APP.get()) else { return done(DEFAULT_HANDLING, std::ptr::null_mut()) };
            done(CANCEL, std::ptr::null_mut());
            // WebKit fragt je Verbindung – dieselbe Rückfrage nur einmal zeigen
            {
                static LAST: Mutex<Option<(String, String, std::time::Instant)>> = Mutex::new(None);
                let mut last = LAST.lock().unwrap();
                if let Some((t, f, at)) = last.as_ref() {
                    if *t == tab && *f == fp && at.elapsed() < std::time::Duration::from_secs(5) { return; }
                }
                *last = Some((tab.clone(), fp.clone(), std::time::Instant::now()));
            }
            let port = send_isize(space, sel!(port));
            let page = ns_str(send_id(send_id(webview, sel!(URL)), sel!(absoluteString)));
            let uri = match Url::parse(&page) {
                Ok(u) if u.host_str().map(|h| h.eq_ignore_ascii_case(&host)).unwrap_or(false) => page,
                _ => if port > 0 && port != 443 { format!("https://{host}:{port}/") } else { format!("https://{host}/") },
            };
            let subject = {
                let s = SecCertificateCopySubjectSummary(cert);
                let t = ns_str(s as Id);
                if !s.is_null() { CFRelease(s); }
                t
            };
            let reason = match code {
                -67602 => "nicht für diese Adresse ausgestellt",            // errSecHostNameMismatch
                -67818 => "abgelaufen",                                     // errSecCertificateExpired
                -67819 => "noch nicht gültig",                              // errSecCertificateNotValidYet
                -67843 | -67808 => "von einer unbekannten Stelle ausgestellt (z. B. selbst signiert)", // errSecNotTrusted, errSecCreateChainFailed
                _ => "nicht vertrauenswürdig",
            };
            crate::emit_ui_of(&app, &label(&tab), "web-tls", json!({
                "tab": tab, "uri": uri, "host": host, "pem": der_to_pem(&der), "fingerprint": fp,
                "reasons": [reason], "issuer": null, "until": null, "subject": subject,
                "changed": pinned_fp.is_some(),
            }));
        }
    }
}

#[cfg(test)]
mod cert_tests {
    #[test]
    fn pem_roundtrip() {
        let der: Vec<u8> = (0..300u32).map(|i| (i * 7 % 256) as u8).collect();
        let pem = super::der_to_pem(&der);
        assert!(pem.lines().all(|l| l.len() <= 64));
        assert_eq!(super::pem_to_der(&pem).unwrap(), der);
        assert_eq!(super::pem_to_der(&pem.replace('\n', "\r\n")).unwrap(), der);
        assert_eq!(super::fingerprint(b"abc").len(), 32 * 3 - 1);
    }
}

// --------------------------------------------------------------------------
// Rand-Auslöser der Seitenleiste über Web-Tabs
// --------------------------------------------------------------------------
// Über einer Webseite (eigene, native Ansicht) bekommt die Oberfläche keine Mausbewegungen.
// Statt eines freien Streifens am linken Rand fragt ein Hintergrund-Thread die Mausposition ab,
// solange ein Web-Tab sichtbar ist, und meldet „web-edge“, wenn die Maus den linken Rand
// erreicht bzw. verlässt.

/// Fenster, deren Oberfläche den Rand überwachen lässt (je Fenster ein Eintrag)
static EDGE_WINDOWS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
static EDGE_STARTED: std::sync::Once = std::sync::Once::new();

/// Breite des Auslösebereichs in logischen Punkten
const EDGE_PX: f64 = 6.0;

pub fn edge_watch(app: &tauri::AppHandle, window: &str, on: bool) {
    {
        let mut w = EDGE_WINDOWS.lock().unwrap();
        w.retain(|l| l != window);
        if on { w.push(window.to_string()); }
        if !on { return; }
    }
    let app = app.clone();
    EDGE_STARTED.call_once(move || {
        std::thread::spawn(move || {
            // zuletzt gemeldeter Zustand je Fenster
            let mut inside: std::collections::HashMap<String, bool> = std::collections::HashMap::new();
            loop {
                std::thread::sleep(std::time::Duration::from_millis(60));
                let watched = EDGE_WINDOWS.lock().unwrap().clone();
                inside.retain(|l, v| { let keep = watched.contains(l); if !keep && *v { emit_edge(&app, l, false); } keep });
                for l in watched {
                    let now = at_edge(&app, &l).unwrap_or(false);
                    if inside.get(&l).copied().unwrap_or(false) != now {
                        inside.insert(l.clone(), now);
                        emit_edge(&app, &l, now);
                    }
                }
            }
        });
    });
}

fn emit_edge(app: &tauri::AppHandle, window: &str, inside: bool) {
    if let Some(ui) = app.get_window(window)
        .and_then(|w| w.webviews().into_iter().find(|v| v.label() == "ui" || v.label().starts_with("ui-"))) {
        let _ = app.emit_to(EventTarget::webview(ui.label()), "web-edge", inside);
    }
}

fn at_edge(app: &tauri::AppHandle, window: &str) -> Option<bool> {
    let win = app.get_window(window)?;
    if !win.is_focused().ok()? || win.is_minimized().ok()? { return Some(false); }
    let scale = win.scale_factor().ok()?;
    let s = win.inner_size().ok()?;
    let (w, h) = (s.width as f64 / scale, s.height as f64 / scale);
    let (x, y) = pointer_in_window(app, &win, scale)?;
    Some(x >= -1.0 && x <= EDGE_PX && y >= 0.0 && y <= h && w > 0.0)
}

/// Mausposition relativ zum Fensterinhalt in logischen Punkten
#[cfg(not(target_os = "linux"))]
fn pointer_in_window(_app: &tauri::AppHandle, win: &tauri::Window, scale: f64) -> Option<(f64, f64)> {
    let c = win.cursor_position().ok()?;
    let p = win.inner_position().ok()?;
    Some(((c.x - p.x as f64) / scale, (c.y - p.y as f64) / scale))
}

/// Linux: tao liefert unter Wayland keine Mausposition (immer 0,0). GDK kennt aber die Position
/// relativ zum eigenen Fenster – unter X11 und Wayland, auch über der Kind-Webansicht.
#[cfg(target_os = "linux")]
fn pointer_in_window(app: &tauri::AppHandle, win: &tauri::Window, _scale: f64) -> Option<(f64, f64)> {
    let (tx, rx) = std::sync::mpsc::channel();
    let w = win.clone();
    app.run_on_main_thread(move || {
        use gtk::prelude::*;
        let pos = (|| {
            let gw = w.gtk_window().ok()?;
            let gdk_win = gw.window()?;
            let pointer = gdk_win.display().default_seat()?.pointer()?;
            let (_, x, y, _) = gdk_win.device_position_double(&pointer);
            // Ursprung des Fensterinhalts (ohne Schatten/Ränder der Dekoration)
            let child = gw.child()?;
            let a = child.allocation();
            Some((x - a.x() as f64, y - a.y() as f64))
        })();
        let _ = tx.send(pos);
    }).ok()?;
    rx.recv_timeout(std::time::Duration::from_millis(500)).ok()?
}

// --------------------------------------------------------------------------
// Bild der Webseite (für die überlappende Seitenleiste)
// --------------------------------------------------------------------------
// Die native Webansicht liegt immer über der Oberfläche. Damit die Seitenleiste die Seite
// überdecken kann, statt sie zu verschieben, zeigt die Oberfläche währenddessen ein Bild der
// Seite und blendet die echte Ansicht aus. macOS: WKWebView, Linux: WebKitGTK, Windows: WebView2.
// Schlägt das Bild fehl, rückt die Seite wie früher neben die Seitenleiste.

pub async fn snapshot(app: &tauri::AppHandle, tab: &str) -> Result<String, String> {
    let wv = app.get_webview(&label(tab)).ok_or("Web-Tab nicht gefunden")?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<Vec<u8>>>();
    let tx = std::sync::Mutex::new(Some(tx));
    let done = move |jpg: Option<Vec<u8>>| { if let Some(tx) = tx.lock().unwrap().take() { let _ = tx.send(jpg); } };
    #[cfg(target_os = "macos")]
    wv.with_webview(move |pv| mac_snap::take(pv.inner(), done)).map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    wv.with_webview(move |pv| linux_snap::take(&pv.inner(), done)).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    wv.with_webview(move |pv| win_snap::take(&pv.controller(), done)).map_err(|e| e.to_string())?;
    let jpg = tokio::time::timeout(std::time::Duration::from_secs(2), rx).await
        .map_err(|_| "Zeitüberschreitung")?.map_err(|_| "abgebrochen")?.ok_or("kein Bild")?;
    use base64::Engine;
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpg)))
}

#[cfg(target_os = "linux")]
mod linux_snap {
    use gtk::{cairo, gdk};
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};

    /// Sichtbarer Teil der Seite als JPEG; `done` läuft im Hauptthread (bei Fehlern mit None)
    pub fn take(view: &webkit2gtk::WebView, done: impl FnOnce(Option<Vec<u8>>) + 'static) {
        view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&webkit2gtk::gio::Cancellable>, move |r| {
            done(r.ok().and_then(|surface| to_jpeg(&surface)));
        });
    }

    fn to_jpeg(surface: &cairo::Surface) -> Option<Vec<u8>> {
        let src = cairo::ImageSurface::try_from(surface.clone()).ok()?;
        let (w, h) = (src.width(), src.height());
        if w <= 0 || h <= 0 { return None; }
        // Auf eine Fläche ohne Alphakanal malen: gdk-pixbuf speichert RGBA-Bilder sonst als
        // Graustufen-JPEG.
        let rgb = cairo::ImageSurface::create(cairo::Format::Rgb24, w, h).ok()?;
        {
            let cr = cairo::Context::new(&rgb).ok()?;
            cr.set_source_rgb(1.0, 1.0, 1.0);
            cr.paint().ok()?;
            cr.set_source_surface(&src, 0.0, 0.0).ok()?;
            cr.paint().ok()?;
        }
        rgb.flush();
        let pb = gdk::pixbuf_get_from_surface(&rgb, 0, 0, w, h)?;
        pb.save_to_bufferv("jpeg", &[("quality", "88")]).ok()
    }
}

#[cfg(windows)]
mod win_snap {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Controller, COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG};
    use windows::Win32::System::Com::{IStream, STREAM_SEEK_END, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;

    /// Sichtbarer Teil der Seite als JPEG (WebView2 CapturePreview); `done` läuft im Hauptthread
    pub fn take(controller: &ICoreWebView2Controller, done: impl FnOnce(Option<Vec<u8>>) + 'static) {
        let done = std::cell::RefCell::new(Some(done));
        let finish = move |v: Option<Vec<u8>>| { if let Some(f) = done.borrow_mut().take() { f(v) } };
        let finish = std::rc::Rc::new(finish);
        let started = (|| unsafe {
            let wv = controller.CoreWebView2().ok()?;
            let stream: IStream = SHCreateMemStream(None)?;
            let s2 = stream.clone();
            let f2 = finish.clone();
            let handler = CapturePreviewCompletedHandler::create(Box::new(move |res| {
                f2(if res.is_ok() { read_all(&s2) } else { None });
                Ok(())
            }));
            wv.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, &stream, &handler).ok()
        })();
        if started.is_none() { finish(None); }
    }

    unsafe fn read_all(stream: &IStream) -> Option<Vec<u8>> {
        unsafe {
            let mut len = 0u64;
            stream.Seek(0, STREAM_SEEK_END, Some(&mut len)).ok()?;
            stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
            if len == 0 || len > 64 * 1024 * 1024 { return None; }
            let mut buf = vec![0u8; len as usize];
            let mut read = 0u32;
            stream.Read(buf.as_mut_ptr() as *mut _, len as u32, Some(&mut read)).ok().ok()?;
            buf.truncate(read as usize);
            Some(buf)
        }
    }
}

#[cfg(target_os = "macos")]
mod mac_snap {
    use block2::RcBlock;
    use objc2::runtime::{AnyObject, Sel};
    use objc2::sel;
    use std::ffi::c_void;

    type Id = *mut AnyObject;

    unsafe fn msg<F: Copy>() -> F {
        // objc_msgSend in die passende Signatur umdeuten (Typen hier bekannt)
        unsafe { std::mem::transmute_copy::<*const c_void, F>(&(objc2::ffi::objc_msgSend as *const c_void)) }
    }

    /// WKWebView-Inhalt als JPEG; `done` läuft im Hauptthread (auch bei Fehlern, dann mit None)
    pub fn take(webview: *mut c_void, done: impl FnOnce(Option<Vec<u8>>) + 'static) {
        let done = std::cell::Cell::new(Some(done));
        let block = RcBlock::new(move |img: Id, _err: Id| if let Some(f) = done.take() { f(unsafe { to_jpeg(img) }) });
        unsafe {
            let f: unsafe extern "C" fn(Id, Sel, Id, &block2::Block<dyn Fn(Id, Id)>) = msg();
            f(webview as Id, sel!(takeSnapshotWithConfiguration:completionHandler:), std::ptr::null_mut(), &block);
        }
    }

    unsafe fn to_jpeg(img: Id) -> Option<Vec<u8>> {
        if img.is_null() { return None; }
        unsafe {
            let send_id: unsafe extern "C" fn(Id, Sel) -> Id = msg();
            let tiff = send_id(img, sel!(TIFFRepresentation));
            if tiff.is_null() { return None; }
            let cls = objc2::ffi::objc_getClass(c"NSBitmapImageRep".as_ptr()) as Id;
            let with_data: unsafe extern "C" fn(Id, Sel, Id) -> Id = msg();
            let rep = with_data(cls, sel!(imageRepWithData:), tiff);
            if rep.is_null() { return None; }
            let dict_cls = objc2::ffi::objc_getClass(c"NSDictionary".as_ptr()) as Id;
            let props = send_id(dict_cls, sel!(dictionary));
            // NSBitmapImageFileTypeJPEG = 3
            let repr: unsafe extern "C" fn(Id, Sel, usize, Id) -> Id = msg();
            let data = repr(rep, sel!(representationUsingType:properties:), 3, props);
            if data.is_null() { return None; }
            let bytes: unsafe extern "C" fn(Id, Sel) -> *const u8 = msg();
            let len: unsafe extern "C" fn(Id, Sel) -> usize = msg();
            let (p, n) = (bytes(data, sel!(bytes)), len(data, sel!(length)));
            if p.is_null() || n == 0 { return None; }
            Some(std::slice::from_raw_parts(p, n).to_vec())
        }
    }
}
