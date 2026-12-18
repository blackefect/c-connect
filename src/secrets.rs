//! Zugangsdaten: Systemspeicher (GNOME-Schlüsselbund / Windows-Anmeldeinformationen /
//! macOS-Schlüsselbund) oder eigener, verschlüsselter Tresor.
//!
//! Tresor- und Exportformat sind identisch mit der bisherigen (Python-)Version:
//! AES-256-GCM, Schlüssel per scrypt (N=2^15, r=8, p=1) aus dem Passwort.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

pub const APP_SCHEMA: &str = "de.local.Verbindungsmanager";
pub const VAULT_FORMAT: &str = "verbindungsmanager-vault";
pub const LOCKED: &str = "VAULT_LOCKED";

// --------------------------------------------------------------------------
// Verschlüsselung (gemeinsam für Tresor und .vmexport)
// --------------------------------------------------------------------------

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom_fill(&mut b);
    b
}

fn getrandom_fill(buf: &mut [u8]) {
    use rand::TryRng;
    rand::rngs::SysRng.try_fill_bytes(buf).expect("Zufallszahlen nicht verfügbar");
}

fn derive(password: &str, salt: &[u8], n: u64, r: u32, p: u32) -> Result<[u8; 32], String> {
    let log_n = (63 - n.leading_zeros()) as u8;
    let params = scrypt::Params::new(log_n, r, p).map_err(|e| e.to_string())?;
    let mut out = [0u8; 32];
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn encrypt_secrets(obj: &Value, password: &str) -> Result<Value, String> {
    let salt: [u8; 16] = random_bytes();
    let iv: [u8; 12] = random_bytes();
    let key = derive(password, &salt, 1 << 15, 8, 1)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let plain = serde_json::to_vec(obj).map_err(|e| e.to_string())?;
    let sealed = cipher
        .encrypt(&Nonce::try_from(&iv[..]).map_err(|_| "IV ungültig".to_string())?, plain.as_ref())
        .map_err(|_| "Verschlüsselung fehlgeschlagen".to_string())?;
    let (data, tag) = sealed.split_at(sealed.len() - 16);
    Ok(json!({
        "cipher": "aes-256-gcm", "kdf": "scrypt", "N": 1u64 << 15, "r": 8, "p": 1,
        "salt": B64.encode(salt), "iv": B64.encode(iv),
        "tag": B64.encode(tag), "data": B64.encode(data),
    }))
}

pub fn decrypt_secrets(boxed: &Value, password: &str) -> Result<Value, String> {
    let bad = || "Das Passwort ist falsch oder die Datei ist beschädigt.".to_string();
    let get = |k: &str| boxed.get(k).and_then(|v| v.as_str()).ok_or_else(bad);
    let salt = B64.decode(get("salt")?).map_err(|_| bad())?;
    let iv = B64.decode(get("iv")?).map_err(|_| bad())?;
    let mut sealed = B64.decode(get("data")?).map_err(|_| bad())?;
    sealed.extend(B64.decode(get("tag")?).map_err(|_| bad())?);
    let n = boxed.get("N").and_then(|v| v.as_u64()).unwrap_or(1 << 15);
    let r = boxed.get("r").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
    let p = boxed.get("p").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
    if iv.len() != 12 {
        return Err(bad());
    }
    let key = derive(password, &salt, n, r, p)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let plain = cipher.decrypt(&Nonce::try_from(&iv[..]).map_err(|_| bad())?, sealed.as_ref()).map_err(|_| bad())?;
    serde_json::from_slice(&plain).map_err(|_| bad())
}

// --------------------------------------------------------------------------
// Systemspeicher
// --------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod system {
    use super::APP_SCHEMA;
    use secret_service::{EncryptionType, SecretService};
    use std::collections::HashMap;

    fn attrs(id: &str) -> HashMap<&str, &str> {
        // gleiche Attribute wie libsecret mit dem Schema der bisherigen Version
        HashMap::from([("xdg:schema", APP_SCHEMA), ("id", id)])
    }

    pub async fn get(id: &str) -> Result<Option<String>, String> {
        let ss = SecretService::connect(EncryptionType::Dh).await.map_err(|e| e.to_string())?;
        let found = ss.search_items(attrs(id)).await.map_err(|e| e.to_string())?;
        let item = match found.unlocked.into_iter().next() {
            Some(i) => i,
            None => match found.locked.into_iter().next() {
                Some(i) => {
                    i.unlock().await.map_err(|e| e.to_string())?;
                    i
                }
                None => return Ok(None),
            },
        };
        let secret = item.get_secret().await.map_err(|e| e.to_string())?;
        Ok(Some(String::from_utf8_lossy(&secret).into_owned()))
    }

    pub async fn set(id: &str, label: &str, value: &str) -> Result<(), String> {
        let ss = SecretService::connect(EncryptionType::Dh).await.map_err(|e| e.to_string())?;
        let col = ss.get_default_collection().await.map_err(|e| e.to_string())?;
        if col.is_locked().await.unwrap_or(false) {
            col.unlock().await.map_err(|e| e.to_string())?;
        }
        col.create_item(&format!("C-Connect: {label}"), attrs(id), value.as_bytes(),
                        true, "text/plain")
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn clear(id: &str) -> Result<(), String> {
        let ss = SecretService::connect(EncryptionType::Dh).await.map_err(|e| e.to_string())?;
        let found = ss.search_items(attrs(id)).await.map_err(|e| e.to_string())?;
        for item in found.unlocked.into_iter().chain(found.locked) {
            let _ = item.delete().await;
        }
        Ok(())
    }

    pub async fn available() -> bool {
        SecretService::connect(EncryptionType::Dh).await.is_ok()
    }
}

#[cfg(not(target_os = "linux"))]
mod system {
    use super::APP_SCHEMA;
    #[cfg(desktop)]
    use keyring::{Entry, Error};
    #[cfg(mobile)]
    use keyring_core::{Entry, Error};

    /// iPadOS: Schlüsselbund (Data Protection Keychain); Android: Keystore-verschlüsselte
    /// SharedPreferences. Die Hilfsschicht keyring v1 kennt beide nicht, daher direkt über keyring-core.
    #[cfg(mobile)]
    fn store_ready() -> Result<(), String> {
        static INIT: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
        INIT.get_or_init(|| {
            #[cfg(target_os = "ios")]
            let store = apple_native_keyring_store::protected::Store::new();
            #[cfg(target_os = "android")]
            let store = android_native_keyring_store::Store::new();
            keyring_core::set_default_store(store.map_err(|e| e.to_string())?);
            Ok(())
        }).clone()
    }

    fn entry(id: &str) -> Result<Entry, String> {
        #[cfg(mobile)]
        store_ready()?;
        Entry::new(APP_SCHEMA, id).map_err(|e| e.to_string())
    }

    pub async fn get(id: &str) -> Result<Option<String>, String> {
        match entry(id)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub async fn set(id: &str, _label: &str, value: &str) -> Result<(), String> {
        entry(id)?.set_password(value).map_err(|e| e.to_string())
    }

    pub async fn clear(id: &str) -> Result<(), String> {
        match entry(id)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    pub async fn available() -> bool {
        true
    }
}

// --------------------------------------------------------------------------
// Tresor
// --------------------------------------------------------------------------

pub struct Vault {
    pub entries: Option<HashMap<String, String>>,
    password: Option<String>,
    pub last_use: Instant,
    pub auto_lock_min: u64,
    pub file: PathBuf,
}

impl Vault {
    pub fn new(file: PathBuf) -> Self {
        Self { entries: None, password: None, last_use: Instant::now(), auto_lock_min: 15, file }
    }

    pub fn exists(&self) -> bool {
        self.file.is_file()
    }

    pub fn is_unlocked(&self) -> bool {
        self.entries.is_some()
    }

    fn read_box(path: &Path) -> Result<Value, String> {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_str(&text).map_err(|_| "Keine gültige Tresor-Datei.".to_string())?;
        if v.get("format").and_then(|f| f.as_str()) != Some(VAULT_FORMAT) || v.get("secrets").is_none() {
            return Err("Das ist keine Tresor-Datei von C-Connect.".into());
        }
        Ok(v)
    }

    pub fn save(&self) -> Result<(), String> {
        let (Some(entries), Some(pw)) = (&self.entries, &self.password) else { return Ok(()) };
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let boxed = json!({
            "format": VAULT_FORMAT, "version": 1,
            "savedAt": chrono::Utc::now().to_rfc3339(),
            "secrets": encrypt_secrets(&json!(entries), pw)?,
        });
        let tmp = self.file.with_extension("tmp");
        crate::store::write_private(&tmp, serde_json::to_string_pretty(&boxed).unwrap().as_bytes())?;
        std::fs::rename(&tmp, &self.file).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn create(&mut self, password: &str) -> Result<(), String> {
        self.entries = Some(HashMap::new());
        self.password = Some(password.to_string());
        self.last_use = Instant::now();
        self.save()
    }

    pub fn unlock(&mut self, password: &str) -> Result<(), String> {
        let boxed = Self::read_box(&self.file)?;
        let plain = decrypt_secrets(&boxed["secrets"], password).map_err(|_| "Falsches Masterpasswort.".to_string())?;
        let map: HashMap<String, String> = serde_json::from_value(plain).map_err(|e| e.to_string())?;
        self.entries = Some(map);
        self.password = Some(password.to_string());
        self.last_use = Instant::now();
        Ok(())
    }

    /// Nach einer Änderung der Datei von außen (Synchronisation) neu einlesen.
    /// Gelingt das mit dem bekannten Masterpasswort nicht, wird gesperrt.
    pub fn reload(&mut self) {
        if let Some(pw) = self.password.clone() {
            if self.unlock(&pw).is_err() {
                self.lock();
            }
        }
    }

    pub fn entry_ids(&self) -> Option<Vec<String>> {
        let mut v: Vec<String> = self.entries.as_ref()?.keys().cloned().collect();
        v.sort();
        Some(v)
    }

    pub fn lock(&mut self) {
        self.entries = None;
        self.password = None;
    }

    pub fn check_password(&self, pw: &str) -> bool {
        self.password.as_deref() == Some(pw)
    }

    pub fn change_password(&mut self, new_pw: &str) -> Result<(), String> {
        if self.is_unlocked() {
            self.password = Some(new_pw.to_string());
            self.save()?;
        }
        Ok(())
    }

    pub fn touch(&mut self) {
        self.last_use = Instant::now();
    }

    pub fn idle_check(&mut self) -> bool {
        if self.is_unlocked() && self.auto_lock_min > 0
            && self.last_use.elapsed().as_secs() > self.auto_lock_min * 60
        {
            self.lock();
            return true;
        }
        false
    }

    pub fn import_from(&mut self, path: &Path, password: &str) -> Result<usize, String> {
        let boxed = Self::read_box(path)?;
        let plain = decrypt_secrets(&boxed["secrets"], password)
            .map_err(|_| "Falsches Masterpasswort für diese Datei.".to_string())?;
        let other: HashMap<String, String> = serde_json::from_value(plain).map_err(|e| e.to_string())?;
        let n = other.len();
        if let Some(e) = self.entries.as_mut() {
            e.extend(other);
        }
        self.save()?;
        Ok(n)
    }
}

// --------------------------------------------------------------------------
// Einheitlicher Zugriff
// --------------------------------------------------------------------------

pub struct Secrets {
    pub backend: Mutex<String>, // "keyring" | "vault"
    pub vault: Mutex<Vault>,
}

impl Secrets {
    pub fn new(vault_file: PathBuf) -> Self {
        Self { backend: Mutex::new("keyring".into()), vault: Mutex::new(Vault::new(vault_file)) }
    }

    pub fn backend(&self) -> String {
        self.backend.lock().unwrap().clone()
    }

    /// Err(LOCKED), wenn der Tresor gesperrt ist – die Oberfläche fragt dann nach
    /// dem Masterpasswort und versucht es erneut.
    pub async fn get(&self, id: &str) -> Result<Option<String>, String> {
        if self.backend() == "vault" {
            let mut v = self.vault.lock().unwrap();
            if !v.is_unlocked() {
                return Err(LOCKED.into());
            }
            v.touch();
            return Ok(v.entries.as_ref().unwrap().get(id).cloned());
        }
        system::get(id).await
    }

    pub async fn set(&self, id: &str, label: &str, value: &str) -> Result<(), String> {
        if self.backend() == "vault" {
            let mut v = self.vault.lock().unwrap();
            if !v.is_unlocked() {
                return Err(LOCKED.into());
            }
            v.entries.as_mut().unwrap().insert(id.to_string(), value.to_string());
            v.touch();
            return v.save();
        }
        system::set(id, label, value).await
    }

    pub async fn clear(&self, id: &str) -> Result<(), String> {
        if self.backend() == "vault" {
            let mut v = self.vault.lock().unwrap();
            if !v.is_unlocked() {
                return Err(LOCKED.into());
            }
            v.entries.as_mut().unwrap().remove(id);
            return v.save();
        }
        system::clear(id).await
    }

    pub async fn system_get(&self, id: &str) -> Result<Option<String>, String> {
        system::get(id).await
    }
    pub async fn system_set(&self, id: &str, label: &str, value: &str) -> Result<(), String> {
        system::set(id, label, value).await
    }
    pub async fn system_clear(&self, id: &str) -> Result<(), String> {
        system::clear(id).await
    }
    pub async fn system_available(&self) -> bool {
        system::available().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let v = json!({"a": "geheim", "key:a": "-----KEY-----"});
        let b = encrypt_secrets(&v, "pw12345678").unwrap();
        assert_eq!(decrypt_secrets(&b, "pw12345678").unwrap(), v);
        assert!(decrypt_secrets(&b, "falsch").is_err());
    }

    /// Mit der Python-Version erzeugte Daten entschlüsseln (Pfad über VM_COMPAT_FILE).
    #[test]
    fn python_compat() {
        let Ok(path) = std::env::var("VM_COMPAT_FILE") else { return };
        let boxed: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let v = decrypt_secrets(&boxed, "kompatibel-123").unwrap();
        assert_eq!(v["abc"], "python-geheim");
        assert!(decrypt_secrets(&boxed, "falsch").is_err());
    }
}
