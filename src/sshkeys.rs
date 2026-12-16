//! Plugin „SSH-Schlüssel“: Schlüssel erzeugen, einlesen und umschlüsseln, ~/.ssh durchsuchen und
//! ~/.ssh/known_hosts pflegen.
//!
//! Die Schlüssel der Bibliothek liegen im Speicher für Zugangsdaten unter „key:lib:<id>“ (eingebettete
//! Schlüssel einer Verbindung unter „key:<id>“, eines Zugangs unter „key:cred:<id>“), immer im
//! OpenSSH-Format. Die Liste mit Name, Typ, Fingerabdruck und öffentlichem Schlüssel steht in den
//! Daten (`sshKeys`); Verbindungen verweisen mit `keyMode: "library"` und `keyRef: <id>` darauf.

use crate::ssh;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use hmac::{Hmac, KeyInit, Mac};
use russh::keys::ssh_key::private::{EcdsaKeypair, Ed25519Keypair, KeypairData, RsaKeypair};
use russh::keys::ssh_key::{Algorithm, EcdsaCurve, LineEnding, PrivateKey};
use russh::keys::{self, HashAlg, PublicKey};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Antwort an die Oberfläche: Der Schlüssel ist verschlüsselt, die Passphrase fehlt.
pub const NEED_PASSPHRASE: &str = "KEY_PASSPHRASE";
const WRONG_PASSPHRASE: &str = "Die Passphrase ist falsch.";

/// Kennung eines Schlüssels der Bibliothek im Speicher für Zugangsdaten
pub fn lib_secret(id: &str) -> String {
    ssh::key_name(&format!("lib:{id}"))
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// --------------------------------------------------------------------------
// Erzeugen, lesen, Passphrase
// --------------------------------------------------------------------------

/// Neuen Schlüssel erzeugen. algo: ed25519, ecdsa-p256/-p384/-p521, rsa-2048/-3072/-4096
pub fn generate(algo: &str, comment: &str) -> Result<PrivateKey, String> {
    let mut rng = rand::rng();
    let data = match algo {
        "ed25519" => KeypairData::from(Ed25519Keypair::random(&mut rng)),
        "ecdsa-p256" => KeypairData::from(EcdsaKeypair::random(&mut rng, EcdsaCurve::NistP256).map_err(err)?),
        "ecdsa-p384" => KeypairData::from(EcdsaKeypair::random(&mut rng, EcdsaCurve::NistP384).map_err(err)?),
        "ecdsa-p521" => KeypairData::from(EcdsaKeypair::random(&mut rng, EcdsaCurve::NistP521).map_err(err)?),
        "rsa-2048" | "rsa-3072" | "rsa-4096" => {
            let bits: usize = algo[4..].parse().map_err(err)?;
            KeypairData::from(RsaKeypair::random(&mut rng, bits).map_err(err)?)
        }
        _ => return Err(format!("Unbekannter Schlüsseltyp: {algo}")),
    };
    PrivateKey::new(data, comment).map_err(err)
}

/// Im OpenSSH-Format (so wird gespeichert)
pub fn to_text(k: &PrivateKey) -> Result<String, String> {
    Ok(k.to_openssh(LineEnding::LF).map_err(err)?.to_string())
}

/// Privaten Schlüssel lesen (OpenSSH, PEM, PKCS#8). Verschlüsselte OpenSSH-Schlüssel bleiben
/// verschlüsselt (ihr öffentlicher Teil ist trotzdem lesbar); PEM mit Passphrase lässt sich nur mit
/// ihr lesen – ohne: Err(NEED_PASSPHRASE).
pub fn read_private(text: &str, passphrase: Option<&str>) -> Result<PrivateKey, String> {
    let t = text.trim().replace("\r\n", "\n");
    if t.contains("PuTTY-User-Key-File") {
        return Err("PuTTY-Schlüssel (.ppk) bitte zuerst mit puttygen ins OpenSSH-Format umwandeln.".into());
    }
    if !t.contains("PRIVATE KEY") {
        return Err("Das ist kein privater SSH-Schlüssel (OpenSSH- oder PEM-Format).".into());
    }
    if let Ok(k) = PrivateKey::from_openssh(&t) {
        return Ok(k);
    }
    let pass = passphrase.filter(|p| !p.is_empty());
    let encrypted = ssh::key_is_encrypted(&t);
    if encrypted && pass.is_none() {
        return Err(NEED_PASSPHRASE.into());
    }
    keys::decode_secret_key(&t, pass).map_err(|e| if encrypted { WRONG_PASSPHRASE.to_string() } else { format!("Schlüssel nicht lesbar: {e}") })
}

/// Zum Übernehmen in die Bibliothek: Ohne `keep` wird ein verschlüsselter Schlüssel entschlüsselt
/// abgelegt (der Speicher für Zugangsdaten ist selbst verschlüsselt); mit `keep` behält er seine
/// Passphrase, die dann beim Verbinden abgefragt wird.
pub fn import(text: &str, passphrase: Option<&str>, keep: bool) -> Result<PrivateKey, String> {
    let pass = passphrase.filter(|p| !p.is_empty());
    let k = read_private(text, pass)?;
    if k.is_encrypted() {
        if keep {
            if let Some(p) = pass {
                k.decrypt(p).map_err(|_| WRONG_PASSPHRASE.to_string())?; // nur prüfen
            }
            return Ok(k);
        }
        return k.decrypt(pass.ok_or(NEED_PASSPHRASE)?).map_err(|_| WRONG_PASSPHRASE.to_string());
    }
    // PEM mit Passphrase (mit ihr gelesen): beim Behalten im OpenSSH-Format neu verschlüsseln
    match pass {
        Some(p) if keep && ssh::key_is_encrypted(text) => k.encrypt(&mut rand::rngs::SysRng, p).map_err(err),
        _ => Ok(k),
    }
}

/// Passphrase setzen, ändern oder entfernen (new leer = ohne Passphrase)
pub fn set_passphrase(text: &str, old: Option<&str>, new: Option<&str>) -> Result<PrivateKey, String> {
    let old = old.filter(|p| !p.is_empty());
    let k = read_private(text, old)?;
    let k = if k.is_encrypted() {
        k.decrypt(old.ok_or(NEED_PASSPHRASE)?).map_err(|_| WRONG_PASSPHRASE.to_string())?
    } else {
        k
    };
    match new.filter(|p| !p.is_empty()) {
        Some(p) => k.encrypt(&mut rand::rngs::SysRng, p).map_err(err),
        None => Ok(k),
    }
}

/// Zum Speichern als Datei: unverschlüsselte Schlüssel auf Wunsch mit Passphrase schützen
/// (hat der Schlüssel schon eine, bleibt sie)
pub fn with_passphrase(text: &str, passphrase: &str) -> Result<String, String> {
    let k = read_private(text, None)?;
    if k.is_encrypted() {
        return to_text(&k);
    }
    to_text(&k.encrypt(&mut rand::rngs::SysRng, passphrase).map_err(err)?)
}

// --------------------------------------------------------------------------
// Beschreibung für die Oberfläche
// --------------------------------------------------------------------------

/// Anzeigename des Typs, Schlüssellänge und ob er als schwach gilt
fn kind(pk: &PublicKey) -> (String, Option<u32>, bool) {
    match pk.algorithm() {
        Algorithm::Ed25519 => ("Ed25519".into(), Some(256), false),
        Algorithm::Ecdsa { curve } => {
            let (n, b) = match curve {
                EcdsaCurve::NistP256 => ("P-256", 256),
                EcdsaCurve::NistP384 => ("P-384", 384),
                EcdsaCurve::NistP521 => ("P-521", 521),
            };
            (format!("ECDSA {n}"), Some(b), false)
        }
        Algorithm::Rsa { .. } => {
            let bits = pk.key_data().rsa().map(|r| r.key_size());
            (bits.map(|b| format!("RSA {b}")).unwrap_or_else(|| "RSA".into()), bits, bits.is_some_and(|b| b < 2048))
        }
        Algorithm::Dsa => ("DSA".into(), Some(1024), true),
        Algorithm::SkEd25519 => ("Ed25519-SK (Sicherheitsschlüssel)".into(), Some(256), false),
        Algorithm::SkEcdsaSha2NistP256 => ("ECDSA-SK (Sicherheitsschlüssel)".into(), Some(256), false),
        a => (a.to_string(), None, false),
    }
}

/// Öffentliche Angaben eines Schlüssels
pub fn describe(pk: &PublicKey) -> Value {
    let (label, bits, weak) = kind(pk);
    json!({"type": pk.algorithm().to_string(), "label": label, "bits": bits, "weak": weak,
           "fingerprint": pk.fingerprint(HashAlg::Sha256).to_string(),
           "public": pk.to_openssh().ok(), "comment": pk.comment().as_str_lossy()})
}

pub fn info(k: &PrivateKey) -> Value {
    let mut v = describe(k.public_key());
    v["encrypted"] = json!(k.is_encrypted());
    v
}

/// Angaben zu einem gespeicherten Schlüssel; PEM mit Passphrase nur mit `passphrase` lesbar
pub fn info_of_text(text: &str, passphrase: Option<&str>) -> Value {
    match read_private(text, passphrase) {
        Ok(k) => info(&k),
        Err(e) if e == NEED_PASSPHRASE || e == WRONG_PASSPHRASE => json!({"encrypted": true, "error": "Öffentlicher Teil erst nach Eingabe der Passphrase lesbar"}),
        Err(e) => json!({"error": e}),
    }
}

// --------------------------------------------------------------------------
// Schlüsseldateien in ~/.ssh
// --------------------------------------------------------------------------

pub fn ssh_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join(".ssh")
}

/// Private Schlüssel in einem Ordner (nicht rekursiv), nach Dateiname sortiert
pub fn scan_dir(dir: &Path) -> Vec<Value> {
    const SKIP: [&str; 5] = ["known_hosts", "authorized_keys", "config", "environment", "rc"];
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.ends_with(".pub") || SKIP.iter().any(|s| name.starts_with(s)) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&p) else { continue };
        if !meta.is_file() || meta.len() > 64 * 1024 {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&p) else { continue };
        let pub_key = std::fs::read_to_string(format!("{}.pub", p.display())).ok()
            .and_then(|t| PublicKey::from_openssh(t.trim()).ok());
        let mut v = if text.contains("PuTTY-User-Key-File") {
            json!({"error": "PuTTY-Format (.ppk) – mit puttygen ins OpenSSH-Format umwandeln"})
        } else if !text.contains("PRIVATE KEY-----") {
            continue;
        } else {
            match read_private(&text, None) {
                Ok(k) => {
                    let mut v = info(&k);
                    // PEM kennt keinen Kommentar: den aus der .pub-Datei nehmen, wenn sie dazu passt
                    if let Some(pk) = &pub_key {
                        if v["comment"].as_str() == Some("") && pk.key_data() == k.public_key().key_data() {
                            v["comment"] = json!(pk.comment().as_str_lossy());
                            v["public"] = json!(pk.to_openssh().ok());
                        }
                    }
                    v
                }
                Err(_) => match &pub_key {
                    Some(pk) => { let mut v = describe(pk); v["encrypted"] = json!(true); v }
                    None => json!({"encrypted": ssh::key_is_encrypted(&text),
                                   "error": "Öffentlicher Teil nicht lesbar (Passphrase, keine .pub-Datei)"}),
                },
            }
        };
        v["path"] = json!(p);
        v["file"] = json!(name);
        v["hasPub"] = json!(pub_key.is_some());
        out.push(v);
    }
    out.sort_by(|a, b| a["file"].as_str().cmp(&b["file"].as_str()));
    out
}

// --------------------------------------------------------------------------
// Bekannte Hosts (~/.ssh/known_hosts)
// --------------------------------------------------------------------------

/// Einträge mit Zeilennummer (ab 0) und Originaltext; mit `host` zusätzlich, ob der Eintrag für
/// diesen Host gilt (auch bei gehashten Namen, `|1|salt|hash`).
pub fn known_hosts(path: &Path, host: Option<(&str, u16)>) -> Result<Vec<Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let target = host.map(|(h, p)| host_key_name(h, p));
    let mut out = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let mut f = t.split_whitespace();
        let Some(mut hosts) = f.next() else { continue };
        let mut marker = None;
        if hosts.starts_with('@') {
            marker = Some(hosts);
            let Some(h) = f.next() else { continue };
            hosts = h;
        }
        let (Some(ktype), Some(b64)) = (f.next(), f.next()) else { continue };
        let pk = PublicKey::from_openssh(&format!("{ktype} {b64}")).ok();
        let hashed = hosts.starts_with("|1|");
        out.push(json!({
            "line": i, "text": line, "hashed": hashed, "marker": marker,
            "hosts": if hashed { Vec::new() } else { hosts.split(',').collect::<Vec<_>>() },
            "type": ktype, "label": pk.as_ref().map(|k| kind(k).0),
            "fingerprint": pk.as_ref().map(|k| k.fingerprint(HashAlg::Sha256).to_string()),
            "match": target.as_deref().map(|tp| host_matches(hosts, tp)),
        }));
    }
    Ok(out)
}

/// So steht ein Host in known_hosts: „name“ bzw. „[name]:port“, klein geschrieben
fn host_key_name(host: &str, port: u16) -> String {
    let h = host.trim().trim_start_matches('[').trim_end_matches(']').to_lowercase();
    if port == 22 { h } else { format!("[{h}]:{port}") }
}

fn host_matches(field: &str, target: &str) -> bool {
    if let Some(rest) = field.strip_prefix("|1|") {
        let mut parts = rest.split('|');
        let (Some(salt), Some(hash)) = (parts.next(), parts.next()) else { return false };
        let (Ok(salt), Ok(hash)) = (B64.decode(salt), B64.decode(hash)) else { return false };
        let Ok(mut mac) = <Hmac<sha1::Sha1> as KeyInit>::new_from_slice(&salt) else { return false };
        mac.update(target.as_bytes());
        return mac.verify_slice(&hash).is_ok();
    }
    let mut hit = false;
    for p in field.split(',') {
        let (neg, pat) = match p.strip_prefix('!') { Some(x) => (true, x), None => (false, p) };
        if wildcard(pat.to_lowercase().as_bytes(), target.as_bytes()) {
            if neg { return false; }
            hit = true;
        }
    }
    hit
}

/// Muster mit * und ? (wie in known_hosts)
fn wildcard(p: &[u8], s: &[u8]) -> bool {
    let (mut pi, mut si, mut star, mut mark) = (0, 0, None, 0);
    while si < s.len() {
        if pi < p.len() && (p[pi] == b'?' || p[pi] == s[si]) {
            pi += 1;
            si += 1;
        } else if pi < p.len() && p[pi] == b'*' {
            star = Some(pi);
            mark = si;
            pi += 1;
        } else if let Some(st) = star {
            pi = st + 1;
            mark += 1;
            si = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == b'*')
}

/// Zeilen entfernen. Jede Angabe nennt Zeilennummer und erwarteten Text – hat sich die Datei
/// inzwischen geändert, wird nichts geschrieben. Wie `ssh-keygen -R` bleibt die alte Fassung als
/// known_hosts.old liegen.
pub fn known_hosts_remove(path: &Path, entries: &[(usize, String)]) -> Result<usize, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let lines: Vec<&str> = text.split('\n').collect();
    for (i, t) in entries {
        if lines.get(*i).map(|l| l.trim_end_matches('\r')) != Some(t.trim_end_matches('\r')) {
            return Err("known_hosts wurde inzwischen geändert – bitte neu laden.".into());
        }
    }
    let drop: HashSet<usize> = entries.iter().map(|e| e.0).collect();
    let kept: Vec<&str> = lines.iter().enumerate().filter(|(i, _)| !drop.contains(i)).map(|(_, l)| *l).collect();
    let _ = std::fs::copy(path, path.with_extension("old"));
    std::fs::write(path, kept.join("\n")).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(drop.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generate_all_types() {
        for (algo, label) in [("ed25519", "Ed25519"), ("ecdsa-p256", "ECDSA P-256"), ("ecdsa-p384", "ECDSA P-384"),
                              ("ecdsa-p521", "ECDSA P-521"), ("rsa-2048", "RSA 2048")] {
            let k = generate(algo, "test@c-connect").unwrap();
            let text = to_text(&k).unwrap();
            let back = read_private(&text, None).unwrap();
            let i = info(&back);
            assert_eq!(i["label"], label, "{algo}");
            assert_eq!(i["comment"], "test@c-connect");
            assert_eq!(i["encrypted"], false);
            assert!(i["public"].as_str().unwrap().ends_with(" test@c-connect"));
            // öffentlicher Schlüssel taugt für das Übertragen auf den Server
            ssh::check_public_key(i["public"].as_str().unwrap()).unwrap();
        }
        assert!(generate("dsa", "").is_err());
    }

    #[test]
    fn passphrase_roundtrip() {
        let text = to_text(&generate("ed25519", "pp").unwrap()).unwrap();
        let fp = info(&read_private(&text, None).unwrap())["fingerprint"].clone();
        // Passphrase setzen: öffentlicher Teil bleibt lesbar
        let enc = to_text(&set_passphrase(&text, None, Some("geheim")).unwrap()).unwrap();
        let i = info_of_text(&enc, None);
        assert_eq!(i["encrypted"], true);
        assert_eq!(i["fingerprint"], fp);
        // Import ohne Passphrase: nachfragen; falsche: Fehler; richtige: entschlüsselt
        assert_eq!(import(&enc, None, false).unwrap_err(), NEED_PASSPHRASE);
        assert_eq!(import(&enc, Some("falsch"), false).unwrap_err(), WRONG_PASSPHRASE);
        assert!(!import(&enc, Some("geheim"), false).unwrap().is_encrypted());
        // Behalten: bleibt verschlüsselt
        assert!(import(&enc, None, true).unwrap().is_encrypted());
        assert_eq!(import(&enc, Some("falsch"), true).unwrap_err(), WRONG_PASSPHRASE);
        // ändern und entfernen
        assert_eq!(set_passphrase(&enc, Some("falsch"), Some("neu")).unwrap_err(), WRONG_PASSPHRASE);
        let neu = to_text(&set_passphrase(&enc, Some("geheim"), Some("neu")).unwrap()).unwrap();
        let plain = set_passphrase(&neu, Some("neu"), None).unwrap();
        assert!(!plain.is_encrypted());
        assert_eq!(info(&plain)["fingerprint"], fp);
        // Datei mit Passphrase
        let file = with_passphrase(&text, "datei").unwrap();
        assert!(read_private(&file, None).unwrap().decrypt("datei").is_ok());
    }

    #[test]
    fn rejects_garbage() {
        assert!(read_private("hallo", None).is_err());
        assert!(read_private("PuTTY-User-Key-File-3: ssh-ed25519", None).unwrap_err().contains("puttygen"));
        let (_, public) = ssh::generate_key("x").unwrap();
        assert!(read_private(&public, None).is_err());
    }

    #[test]
    fn scans_ssh_dir() {
        let dir = std::env::temp_dir().join(format!("cc-keys-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let k = generate("ed25519", "a@b").unwrap();
        std::fs::write(dir.join("id_test"), to_text(&k).unwrap()).unwrap();
        std::fs::write(dir.join("id_test.pub"), k.public_key().to_openssh().unwrap()).unwrap();
        let enc = set_passphrase(&to_text(&k).unwrap(), None, Some("x")).unwrap();
        std::fs::write(dir.join("zz_enc"), to_text(&enc).unwrap()).unwrap();
        std::fs::write(dir.join("known_hosts"), "host ssh-ed25519 AAAA\n").unwrap();
        std::fs::write(dir.join("config"), "Host *\n").unwrap();
        std::fs::write(dir.join("notiz.txt"), "kein Schlüssel").unwrap();
        let list = scan_dir(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["file"], "id_test");
        assert_eq!(list[0]["hasPub"], true);
        assert_eq!(list[0]["encrypted"], false);
        assert_eq!(list[1]["file"], "zz_enc");
        assert_eq!(list[1]["encrypted"], true);
        assert_eq!(list[1]["fingerprint"], list[0]["fingerprint"]);
    }

    #[test]
    fn known_hosts_match_and_remove() {
        let pk = generate("ed25519", "").unwrap().public_key().to_openssh().unwrap();
        // gehashter Eintrag für „server.lan“ (Salz und HMAC-SHA1 wie bei HashKnownHosts)
        let salt = b"0123456789abcdefghij";
        let mut mac = <Hmac<sha1::Sha1> as KeyInit>::new_from_slice(salt).unwrap();
        mac.update(b"server.lan");
        let hashed = format!("|1|{}|{}", B64.encode(salt), B64.encode(mac.finalize().into_bytes()));
        let text = format!("# Kommentar\nserver.lan,10.0.0.5 {pk}\n[server.lan]:2222 {pk}\n\n{hashed} {pk}\n*.intern,!gast.intern {pk}\n@revoked alt.lan {pk}\n");
        let path = std::env::temp_dir().join(format!("cc-kh-{}", std::process::id()));
        std::fs::write(&path, &text).unwrap();
        let all = known_hosts(&path, Some(("Server.LAN", 22))).unwrap();
        assert_eq!(all.len(), 5);
        let hits: Vec<u64> = all.iter().filter(|e| e["match"] == true).map(|e| e["line"].as_u64().unwrap()).collect();
        assert_eq!(hits, vec![1, 4]);
        assert_eq!(all[0]["hosts"], json!(["server.lan", "10.0.0.5"]));
        assert_eq!(all[2]["hashed"], true);
        assert_eq!(all[4]["marker"], "@revoked");
        assert_eq!(all[0]["label"], "Ed25519");
        let port: Vec<u64> = known_hosts(&path, Some(("server.lan", 2222))).unwrap().iter()
            .filter(|e| e["match"] == true).map(|e| e["line"].as_u64().unwrap()).collect();
        assert_eq!(port, vec![2]);
        let wild = known_hosts(&path, Some(("db.intern", 22))).unwrap();
        assert_eq!(wild[3]["match"], true);
        assert_eq!(known_hosts(&path, Some(("gast.intern", 22))).unwrap()[3]["match"], false);
        // Entfernen: falscher Text → nichts geändert; richtig → Zeilen weg, Rest bleibt
        assert!(known_hosts_remove(&path, &[(1, "anders".into())]).is_err());
        let e: Vec<(usize, String)> = all.iter().filter(|e| e["match"] == true)
            .map(|e| (e["line"].as_u64().unwrap() as usize, e["text"].as_str().unwrap().to_string())).collect();
        assert_eq!(known_hosts_remove(&path, &e).unwrap(), 2);
        let after = std::fs::read_to_string(&path).unwrap();
        assert!(after.starts_with("# Kommentar\n[server.lan]:2222 "));
        assert!(!after.contains("10.0.0.5") && !after.contains("|1|"));
        assert!(after.ends_with('\n'));
        assert_eq!(std::fs::read_to_string(path.with_extension("old")).unwrap(), text);
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_file(path.with_extension("old")).unwrap();
        assert!(known_hosts(&path, None).unwrap().is_empty());
    }

    #[test]
    fn wildcards() {
        assert!(wildcard(b"*.lan", b"a.lan"));
        assert!(wildcard(b"10.0.0.?", b"10.0.0.7"));
        assert!(!wildcard(b"10.0.0.?", b"10.0.0.17"));
        assert!(wildcard(b"*", b"x"));
        assert!(!wildcard(b"a*b", b"ac"));
    }
}
