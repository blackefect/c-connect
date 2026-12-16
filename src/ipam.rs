//! IPAM: Netzscan für die Adressverwaltung (Daten selbst liegen in `connections.json` unter
//! `ipam`, verwaltet von der Oberfläche in `ui/ipam.js`).
//!
//! Erreichbarkeit ohne Administratorrechte: TCP-Verbindungsversuche auf ein paar übliche Ports –
//! eine Antwort (offen) *oder* eine Ablehnung (RST) zeigt, dass der Rechner da ist. Antwortet kein
//! Port, optional ein `ping` des Systems. MAC-Adressen kommen danach aus der ARP-Tabelle des
//! Systems (nur im selben Netzsegment), Namen per Rückwärtsauflösung (DNS/mDNS über das System).

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tokio::sync::Semaphore;

/// Ports für die Erreichbarkeit, wenn die Oberfläche keine angibt.
pub const DEFAULT_PORTS: &[u16] = &[22, 53, 80, 443, 445, 3389, 5900, 8006, 8080, 8443];
/// Höchstens so viele Adressen je Scan (ein /20).
pub const MAX_TARGETS: usize = 4096;

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ScanEvent {
    /// Ein Rechner hat geantwortet.
    Host { ip: String, ports: Vec<u16>, rtt: u32, via: String },
    Progress { done: usize, total: usize },
    /// Nachträgliche Angaben (MAC aus der ARP-Tabelle, Name aus dem DNS).
    Info { ip: String, mac: Option<String>, name: Option<String> },
    Done { alive: usize, total: usize, cancelled: bool },
}

fn cancelled() -> &'static Mutex<HashSet<String>> {
    static C: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn stop(id: &str) {
    cancelled().lock().unwrap().insert(id.to_string());
}

fn is_cancelled(id: &str) -> bool {
    cancelled().lock().unwrap().contains(id)
}

/// Ergebnis eines TCP-Versuchs: offen, abgelehnt (Rechner da) oder keine Antwort.
#[derive(PartialEq)]
enum Probe {
    Open,
    Refused,
    Silent,
}

async fn probe(ip: IpAddr, port: u16, timeout: Duration) -> Probe {
    match tokio::time::timeout(timeout, tokio::net::TcpStream::connect(SocketAddr::new(ip, port))).await {
        Ok(Ok(_)) => Probe::Open,
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => Probe::Refused,
        _ => Probe::Silent,
    }
}

/// `ping` des Systems (ein Paket, ~1 s). Die Optionen unterscheiden sich je System.
async fn system_ping(ip: IpAddr) -> bool {
    let ip = ip.to_string();
    let v6 = ip.contains(':');
    let mut cmd = if cfg!(windows) {
        let mut c = tokio::process::Command::new("ping");
        c.args(["-n", "1", "-w", "1000", &ip]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = tokio::process::Command::new(if v6 { "ping6" } else { "ping" });
        if v6 { c.args(["-c", "1", &ip]); } else { c.args(["-c", "1", "-W", "1000", &ip]); }
        c
    } else {
        let mut c = tokio::process::Command::new("ping");
        c.args(["-c", "1", "-W", "1", &ip]);
        c
    };
    cmd.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    {
        // kein Konsolenfenster je Ping
        cmd.creation_flags(0x0800_0000);
    }
    matches!(tokio::time::timeout(Duration::from_secs(3), cmd.status()).await, Ok(Ok(s)) if s.success())
}

async fn scan_host(ip: IpAddr, ports: Arc<Vec<u16>>, timeout: Duration, ping: bool) -> Option<(Vec<u16>, u32, &'static str)> {
    let start = Instant::now();
    let mut set = tokio::task::JoinSet::new();
    for &p in ports.iter() {
        set.spawn(async move { (p, probe(ip, p, timeout).await, start.elapsed()) });
    }
    let mut open = Vec::new();
    let mut first: Option<Duration> = None;
    while let Some(Ok((p, r, t))) = set.join_next().await {
        if r != Probe::Silent {
            first = Some(first.map_or(t, |f| f.min(t)));
        }
        if r == Probe::Open {
            open.push(p);
        }
    }
    open.sort_unstable();
    if let Some(t) = first {
        return Some((open, t.as_millis() as u32, "tcp"));
    }
    if ping {
        let s = Instant::now();
        if system_ping(ip).await {
            return Some((open, s.elapsed().as_millis() as u32, "ping"));
        }
    }
    None
}

/// Adressen der Reihe nach prüfen (höchstens 128 gleichzeitig) und Treffer sofort melden.
pub async fn scan(id: String, targets: Vec<String>, ports: Vec<u16>, timeout_ms: u64, ping: bool,
                  resolve: bool, events: Channel<ScanEvent>) -> Result<(), String> {
    cancelled().lock().unwrap().remove(&id);
    let ips: Vec<IpAddr> = targets.iter().filter_map(|t| t.trim().parse().ok()).collect();
    if ips.is_empty() {
        return Err("Keine gültigen Adressen zum Scannen.".into());
    }
    if ips.len() > MAX_TARGETS {
        return Err(format!("Zu viele Adressen ({}) – höchstens {MAX_TARGETS} je Scan (z. B. ein /20).", ips.len()));
    }
    let ports = Arc::new(if ports.is_empty() { DEFAULT_PORTS.to_vec() } else { ports });
    let timeout = Duration::from_millis(timeout_ms.clamp(100, 5000));
    let total = ips.len();
    let sem = Arc::new(Semaphore::new(128));
    let mut set = tokio::task::JoinSet::new();
    for ip in ips {
        let (sem, ports, id) = (sem.clone(), ports.clone(), id.clone());
        set.spawn(async move {
            let _permit = sem.acquire_owned().await.ok()?;
            if is_cancelled(&id) {
                return None;
            }
            scan_host(ip, ports, timeout, ping).await.map(|r| (ip, r))
        });
    }
    let mut done = 0;
    let mut alive = Vec::new();
    let mut last_progress = Instant::now();
    while let Some(r) = set.join_next().await {
        done += 1;
        if let Ok(Some((ip, (ports, rtt, via)))) = r {
            let _ = events.send(ScanEvent::Host { ip: ip.to_string(), ports, rtt, via: via.into() });
            alive.push(ip);
        }
        if last_progress.elapsed() > Duration::from_millis(150) || done == total {
            let _ = events.send(ScanEvent::Progress { done, total });
            last_progress = Instant::now();
        }
        if is_cancelled(&id) {
            set.abort_all();
            break;
        }
    }
    let was_cancelled = is_cancelled(&id);
    // MAC-Adressen und Namen der gefundenen Rechner nachreichen
    if !alive.is_empty() && !was_cancelled {
        let macs = arp_table().await;
        let mut names = HashMap::new();
        if resolve {
            let mut set = tokio::task::JoinSet::new();
            for ip in alive.iter().copied() {
                set.spawn(async move {
                    let n = tokio::time::timeout(Duration::from_secs(2),
                        tokio::task::spawn_blocking(move || reverse_name(ip))).await;
                    (ip, n.ok().and_then(|r| r.ok()).flatten())
                });
            }
            while let Some(Ok((ip, n))) = set.join_next().await {
                if let Some(n) = n { names.insert(ip, n); }
            }
        }
        for ip in &alive {
            let mac = macs.get(ip).cloned();
            let name = names.remove(ip);
            if mac.is_some() || name.is_some() {
                let _ = events.send(ScanEvent::Info { ip: ip.to_string(), mac, name });
            }
        }
    }
    let _ = events.send(ScanEvent::Done { alive: alive.len(), total, cancelled: was_cancelled });
    cancelled().lock().unwrap().remove(&id);
    Ok(())
}

/// MAC-Adressen aus der Nachbartabelle des Systems: `arp -an` (macOS, BSD, Linux mit net-tools),
/// `ip neigh` (Linux), `arp -a` (Windows). Zeilen werden unabhängig vom Format nach einer IP- und
/// einer MAC-Adresse durchsucht.
pub async fn arp_table() -> HashMap<IpAddr, String> {
    let cmds: &[(&str, &[&str])] = if cfg!(windows) {
        &[("arp", &["-a"])]
    } else if cfg!(target_os = "linux") {
        &[("ip", &["neigh"]), ("arp", &["-an"])]
    } else {
        &[("arp", &["-an"]), ("ndp", &["-an"])]
    };
    let mut out = HashMap::new();
    for (c, args) in cmds {
        let mut cmd = tokio::process::Command::new(c);
        cmd.args(*args).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            cmd.creation_flags(0x0800_0000);
        }
        let Ok(Ok(o)) = tokio::time::timeout(Duration::from_secs(5), cmd.output()).await else { continue };
        for (ip, mac) in parse_neighbors(&String::from_utf8_lossy(&o.stdout)) {
            out.entry(ip).or_insert(mac);
        }
    }
    out
}

fn parse_mac(t: &str) -> Option<String> {
    let parts: Vec<&str> = t.split([':', '-']).collect();
    if parts.len() != 6 || parts.iter().any(|p| p.is_empty() || p.len() > 2 || !p.chars().all(|c| c.is_ascii_hexdigit())) {
        return None;
    }
    let mac = parts.iter().map(|p| format!("{:0>2}", p.to_ascii_lowercase())).collect::<Vec<_>>().join(":");
    // unvollständige Einträge und Broadcast/Multicast auslassen
    if mac == "00:00:00:00:00:00" || mac == "ff:ff:ff:ff:ff:ff" || mac.starts_with("01:00:5e") || mac.starts_with("33:33") {
        return None;
    }
    Some(mac)
}

pub fn parse_neighbors(text: &str) -> Vec<(IpAddr, String)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut ip = None;
        let mut mac = None;
        for tok in line.split_whitespace() {
            let t = tok.trim_matches(|c| c == '(' || c == ')');
            // IPv6 mit Zonen-Angabe (fe80::1%en0)
            let t_ip = t.split('%').next().unwrap_or(t);
            if ip.is_none() {
                if let Ok(a) = t_ip.parse::<IpAddr>() { ip = Some(a); continue; }
            }
            if mac.is_none() { mac = parse_mac(t); }
        }
        if let (Some(i), Some(m)) = (ip, mac) {
            out.push((i, m));
        }
    }
    out
}

/// Name zu einer Adresse über den Resolver des Systems (DNS, /etc/hosts, mDNS je nach System).
#[cfg(unix)]
pub fn reverse_name(ip: IpAddr) -> Option<String> {
    use std::ffi::CStr;
    let sa: SocketAddr = SocketAddr::new(ip, 0);
    let mut host = [0 as libc::c_char; 1025];
    let rc = unsafe {
        match sa {
            SocketAddr::V4(a) => {
                let mut s: libc::sockaddr_in = std::mem::zeroed();
                s.sin_family = libc::AF_INET as _;
                s.sin_addr = libc::in_addr { s_addr: u32::from_ne_bytes(a.ip().octets()) };
                #[cfg(target_os = "macos")]
                { s.sin_len = std::mem::size_of::<libc::sockaddr_in>() as u8; }
                libc::getnameinfo(&s as *const _ as *const libc::sockaddr, std::mem::size_of::<libc::sockaddr_in>() as _,
                                  host.as_mut_ptr(), host.len() as _, std::ptr::null_mut(), 0, libc::NI_NAMEREQD)
            }
            SocketAddr::V6(a) => {
                let mut s: libc::sockaddr_in6 = std::mem::zeroed();
                s.sin6_family = libc::AF_INET6 as _;
                s.sin6_addr = libc::in6_addr { s6_addr: a.ip().octets() };
                #[cfg(target_os = "macos")]
                { s.sin6_len = std::mem::size_of::<libc::sockaddr_in6>() as u8; }
                libc::getnameinfo(&s as *const _ as *const libc::sockaddr, std::mem::size_of::<libc::sockaddr_in6>() as _,
                                  host.as_mut_ptr(), host.len() as _, std::ptr::null_mut(), 0, libc::NI_NAMEREQD)
            }
        }
    };
    if rc != 0 {
        return None;
    }
    let name = unsafe { CStr::from_ptr(host.as_ptr()) }.to_string_lossy().trim_end_matches('.').to_string();
    (!name.is_empty() && name.parse::<IpAddr>().is_err()).then_some(name)
}

#[cfg(not(unix))]
pub fn reverse_name(_ip: IpAddr) -> Option<String> {
    None
}

/// Namen auflösen (z. B. Hosts von Verbindungen, um sie Adressen zuzuordnen).
pub async fn resolve(names: Vec<String>) -> HashMap<String, Vec<String>> {
    let mut set = tokio::task::JoinSet::new();
    for n in names.into_iter().take(500) {
        set.spawn(async move {
            let r = tokio::time::timeout(Duration::from_secs(2), tokio::net::lookup_host(format!("{n}:0"))).await;
            let ips: Vec<String> = match r {
                Ok(Ok(it)) => {
                    let mut v: Vec<String> = it.map(|a| a.ip().to_string()).collect();
                    v.dedup();
                    v
                }
                _ => Vec::new(),
            };
            (n, ips)
        });
    }
    let mut out = HashMap::new();
    while let Some(Ok((n, ips))) = set.join_next().await {
        if !ips.is_empty() { out.insert(n, ips); }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neighbors_all_formats() {
        let mac = "? (192.168.1.1) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]\n\
                   ? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]\n\
                   ? (192.168.1.7) at (incomplete) on en0 ifscope [ethernet]";
        let linux = "192.168.1.20 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE\nfe80::1 dev eth0 lladdr 11:22:33:44:55:66 router STALE";
        let win = "  Internetadresse      Physische Adresse     Typ\n  192.168.1.30          a0-b1-c2-d3-e4-f5     dynamisch";
        let a = parse_neighbors(mac);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0], ("192.168.1.1".parse().unwrap(), "00:1a:2b:3c:4d:5e".into()));
        let b = parse_neighbors(linux);
        assert_eq!(b.len(), 2);
        assert_eq!(b[1].0, "fe80::1".parse::<IpAddr>().unwrap());
        let c = parse_neighbors(win);
        assert_eq!(c, vec![("192.168.1.30".parse().unwrap(), "a0:b1:c2:d3:e4:f5".into())]);
    }

    #[tokio::test]
    async fn local_listener_is_alive() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let r = scan_host("127.0.0.1".parse().unwrap(), Arc::new(vec![port, 1]), Duration::from_millis(500), false).await;
        let (open, _, via) = r.expect("127.0.0.1 antwortet");
        assert_eq!(open, vec![port]);
        assert_eq!(via, "tcp");
    }
}
