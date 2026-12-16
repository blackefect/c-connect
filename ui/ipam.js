'use strict';
// IPAM (Plugin „IPAM“, aus C-Connect Homelab übernommen): Netze, VLANs und IP-Adressen verwalten, Netze scannen.
// Daten: S.data.ipam = {subnets: [{id, cidr, name, description, vlan, gateway, dns, domain, location, dhcpFrom, dhcpTo}],
//                       addresses: [{id, ip, status, hostname, mac, description, conn, lastSeen, ports}],
//                       vlans: [{id, vid, name, description}]}
// Liegt in connections.json und reist damit über Export und Sync-Datei mit – auch wenn das Plugin nicht
// installiert ist (dann bleiben die Daten unberührt). Geöffnet über das Symbol in der Plugin-Leiste;
// Einstellungen › IPAM enthält die Scan-Vorgaben.
// Netze hängen nicht ausdrücklich aneinander: Das kleinste umschließende Netz ist das übergeordnete,
// eine Adresse gehört zum kleinsten Netz, das sie enthält.

// ---------- IP-Rechnen (BigInt, IPv4 und IPv6) ----------
function ipParse(s) {
  s = String(s || '').trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const p = s.split('.').map(Number);
    if (p.some(x => x > 255)) return null;
    return {v: 4, n: (BigInt(p[0]) << 24n) + (BigInt(p[1]) << 16n) + (BigInt(p[2]) << 8n) + BigInt(p[3])};
  }
  if (!s.includes(':')) return null;
  s = s.split('%')[0].toLowerCase();
  const m = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);   // ::ffff:192.168.1.1
  if (m) {
    const v4 = ipParse(m[2]); if (!v4) return null;
    s = m[1] + (v4.n >> 16n).toString(16) + ':' + (v4.n & 0xffffn).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = x => x ? x.split(':') : [];
  const a = part(halves[0]), b = halves.length === 2 ? part(halves[1]) : [];
  if (halves.length === 1 ? a.length !== 8 : a.length + b.length > 7) return null;
  let n = 0n;
  for (const g of [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << 16n) + BigInt(parseInt(g, 16));
  }
  return {v: 6, n};
}
function ipFormat(v, n) {
  if (v === 4) return [24n, 16n, 8n, 0n].map(sh => Number((n >> sh) & 255n)).join('.');
  const g = [];
  for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & 0xffffn));
  let best = -1, len = 0;
  for (let i = 0; i < 8;) {
    if (g[i] !== 0) { i++; continue; }
    let j = i; while (j < 8 && g[j] === 0) j++;
    if (j - i > len && j - i > 1) { best = i; len = j - i; }
    i = j;
  }
  const hex = x => x.map(y => y.toString(16)).join(':');
  return best < 0 ? hex(g) : hex(g.slice(0, best)) + '::' + hex(g.slice(best + len));
}
const ipBits = v => v === 4 ? 32 : 128;
function ipNorm(s) { const p = ipParse(s); return p ? ipFormat(p.v, p.n) : null; }
function ipKey(p) { return p.v + ':' + p.n.toString(16); }
function cidrParse(s) {
  const [ip, pre, extra] = String(s || '').trim().split('/');
  if (extra !== undefined) return null;
  const p = ipParse(ip); if (!p) return null;
  const bits = ipBits(p.v);
  const prefix = pre === undefined || pre === '' ? null : Number(pre);
  if (prefix === null || !Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null;
  const host = (1n << BigInt(bits - prefix)) - 1n, all = (1n << BigInt(bits)) - 1n;
  const net = p.n & (all ^ host);
  const c = {v: p.v, net, prefix, bits, size: host + 1n, last: net + host, exact: p.n === net};
  // nutzbar: IPv4 ohne Netz- und Broadcast-Adresse (außer /31 und /32), IPv6 alle
  c.first = p.v === 4 && prefix <= 30 ? net + 1n : net;
  c.lastUsable = p.v === 4 && prefix <= 30 ? c.last - 1n : c.last;
  c.usable = c.lastUsable - c.first + 1n;
  return c;
}
function cidrText(c) { return ipFormat(c.v, c.net) + '/' + c.prefix; }
function netmask(c) { return c.v === 4 ? ipFormat(4, ((1n << 32n) - 1n) ^ ((1n << BigInt(32 - c.prefix)) - 1n)) : '/' + c.prefix; }
function netContains(c, p) { return !!p && c.v === p.v && p.n >= c.net && p.n <= c.last; }
function bigFmt(n) {   // große Zahlen lesbar: 65.534 bzw. 1,8 · 10^19
  if (n < 10n ** 12n) return Number(n).toLocaleString('de-DE');
  const s = n.toString();
  return `${s[0]},${s[1]} · 10^${s.length - 1}`;
}
function normMac(s) {
  const hex = String(s || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return hex.length === 12 ? hex.match(/../g).join(':') : null;
}

// ---------- Daten ----------
const IPAM_STATUS = [['used', 'Belegt'], ['reserved', 'Reserviert'], ['dhcp', 'DHCP (fest)'], ['offline', 'Inaktiv']];
const IPAM_STATUS_LABEL = Object.fromEntries([...IPAM_STATUS, ['free', 'Frei'], ['gateway', 'Gateway'], ['found', 'Gefunden'],
  ['network', 'Netzadresse'], ['broadcast', 'Broadcast'], ['pool', 'DHCP-Bereich']]);
function ipamOn() { return Plugins.on('ipam'); }
function ipamData() {
  const d = S.data.ipam || (S.data.ipam = {});
  for (const k of ['subnets', 'addresses', 'vlans']) if (!Array.isArray(d[k])) d[k] = [];
  return d;
}
function vlanById(id) { return id ? ipamData().vlans.find(v => v.id === id) || null : null; }
function vlanText(v) { return v ? `VLAN ${v.vid}${v.name ? ' · ' + v.name : ''}` : ''; }

// Netze mit Rechenwerten und Baum, Adressen mit ihrem Netz
function ipamIndex() {
  const d = ipamData();
  const nets = d.subnets.map(s => ({s, c: cidrParse(s.cidr)})).filter(x => x.c);
  nets.sort((a, b) => a.c.v - b.c.v || (a.c.net < b.c.net ? -1 : a.c.net > b.c.net ? 1 : a.c.prefix - b.c.prefix));
  const stack = [];
  for (const x of nets) {
    while (stack.length) {
      const t = stack[stack.length - 1].c;
      if (t.v === x.c.v && x.c.net >= t.net && x.c.last <= t.last) break;
      stack.pop();
    }
    x.parent = stack[stack.length - 1] || null;
    x.children = [];
    x.depth = stack.length;
    if (x.parent) x.parent.children.push(x);
    stack.push(x);
  }
  const byId = new Map(nets.map(x => [x.s.id, x]));
  const addrs = [], byKey = new Map();
  for (const a of d.addresses) {
    const p = ipParse(a.ip); if (!p) continue;
    const x = {a, p, key: ipKey(p), net: null};
    for (const n of nets) if (netContains(n.c, p) && (!x.net || n.c.prefix > x.net.c.prefix)) x.net = n;
    addrs.push(x);
    if (!byKey.has(x.key)) byKey.set(x.key, []);
    byKey.get(x.key).push(x);
  }
  addrs.sort((a, b) => a.p.v - b.p.v || (a.p.n < b.p.n ? -1 : a.p.n > b.p.n ? 1 : 0));
  return {nets, byId, addrs, byKey};
}
function netOfIp(idx, p) {
  let best = null;
  for (const n of idx.nets) if (netContains(n.c, p) && (!best || n.c.prefix > best.c.prefix)) best = n;
  return best;
}
function dhcpRange(x) {
  const f = ipParse(x.s.dhcpFrom), t = ipParse(x.s.dhcpTo);
  return f && t && netContains(x.c, f) && netContains(x.c, t) && f.n <= t.n ? {from: f.n, to: t.n} : null;
}
// Auslastung eines Netzes (mit allen Unternetzen)
function netStats(idx, x) {
  const inNet = idx.addrs.filter(a => netContains(x.c, a.p));
  const keys = new Set(inNet.map(a => a.p.n));
  const st = {used: 0, reserved: 0, dhcp: 0, offline: 0, pool: 0n, gateway: 0, total: x.c.usable, addrs: inNet.length};
  for (const a of inNet) st[['used', 'reserved', 'dhcp', 'offline'].includes(a.a.status) ? a.a.status : 'used']++;
  // Gateways und DHCP-Bereiche dieses Netzes und aller Unternetze
  const sub = [x];
  for (let i = 0; i < sub.length; i++) sub.push(...sub[i].children);
  const gws = new Set();
  for (const n of sub) { const gw = ipParse(n.s.gateway); if (gw && netContains(x.c, gw) && !keys.has(gw.n)) gws.add(gw.n); }
  st.gateway = gws.size;
  for (const n of sub) {
    const r = dhcpRange(n); if (!r) continue;
    st.pool += r.to - r.from + 1n;
    for (const k of new Set([...keys, ...gws])) if (k >= r.from && k <= r.to) st.pool--;
  }
  const taken = BigInt(st.used + st.reserved + st.dhcp + st.offline + st.gateway) + st.pool;
  st.taken = taken > st.total ? st.total : taken;
  st.free = st.total - st.taken;
  st.pct = st.total > 0n ? Number(st.taken * 1000n / st.total) / 10 : 0;
  return st;
}
// erste freie Adresse ab start (überspringt Einträge, Gateway und DHCP-Bereich)
function nextFree(idx, x, start = null) {
  const taken = new Set(idx.addrs.filter(a => netContains(x.c, a.p)).map(a => a.p.n));
  const gw = ipParse(x.s.gateway); if (gw) taken.add(gw.n);
  const r = dhcpRange(x);
  for (let n = start !== null && start > x.c.first ? start : x.c.first; n <= x.c.lastUsable; n++) {
    if (r && n >= r.from && n <= r.to) { n = r.to; continue; }
    if (!taken.has(n)) return n;
  }
  return null;
}

// ---------- Verbindungen zuordnen ----------
// Eine Adresse passt zu einer Verbindung, wenn sie ausdrücklich verknüpft ist (Feld conn), der Host
// der Verbindung die Adresse ist, dem Hostnamen entspricht oder per DNS darauf zeigt.
const IpamDns = {
  map: new Map(), busy: false, at: 0,
  async refresh(force = false) {
    if (this.busy || (!force && Date.now() - this.at < 120000)) return;
    const names = [...new Set(connections().map(c => (c.host || '').trim().toLowerCase()).filter(h => h && !ipParse(h) && !/\s/.test(h)))];
    if (!names.length) return;
    this.busy = true;
    try {
      const r = await invoke('ipam_resolve', {names});
      this.map = new Map(Object.entries(r).map(([k, v]) => [k, v.map(ipNorm).filter(Boolean)]));
      this.at = Date.now();
      Ipam.rerender();
    } catch {} finally { this.busy = false; }
  },
};
function connHostIps(c) {
  const host = (c.host || '').trim().toLowerCase();
  if (!host || ['teamviewer', 'shell'].includes(c.type)) return [];
  let hn = host;
  if (c.type === 'web') { try { hn = new URL(normalizeWebUrl(host)).hostname.replace(/^\[|\]$/g, ''); } catch { return []; } }
  const ip = ipNorm(hn);
  return ip ? [ip] : IpamDns.map.get(hn) || [];
}
function connHostName(c) {
  let host = (c.host || '').trim().toLowerCase();
  if (c.type === 'web') { try { host = new URL(normalizeWebUrl(host)).hostname; } catch { return ''; } }
  return ipParse(host) ? '' : host;
}
function connsOfAddr(a) {
  const out = [], ip = ipNorm(a.ip), hn = (a.hostname || '').trim().toLowerCase();
  for (const c of connections()) {
    if (a.conn && c.id === a.conn) { out.unshift(c); continue; }
    if (['shell', 'teamviewer'].includes(c.type)) continue;
    const name = connHostName(c);
    if (connHostIps(c).includes(ip) || (hn && name && (name === hn || name.split('.')[0] === hn || hn.split('.')[0] === name))) out.push(c);
  }
  return out;
}
function addrsOfConn(conn) {
  if (!ipamOn() || !S.data.ipam) return [];
  const ips = connHostIps(conn), name = connHostName(conn);
  return ipamData().addresses.filter(a => a.conn === conn.id || ips.includes(ipNorm(a.ip)) ||
    (name && a.hostname && [a.hostname.toLowerCase(), a.hostname.toLowerCase().split('.')[0]].includes(name)));
}

// ---------- Netzscan (Ergebnisse dieser Sitzung) ----------
const IpamScan = {
  seen: new Map(),        // ipKey → {ports, rtt, via, mac, name, at}
  missed: new Set(),      // ipKey eingetragener Adressen, die beim letzten Scan ihres Netzes nicht antworteten
  run: null,              // {netId, id, done, total, alive, ch}
  found(idx, x) {          // beim Scan gefundene Adressen ohne Eintrag
    return [...this.seen.entries()].filter(([k, v]) => !idx.byKey.has(k) && netContains(x.c, ipParse(v.ip))).map(([k, v]) => ({key: k, ...v}));
  },
  async start(x, targets = null) {
    if (this.run) { toast('Es läuft bereits ein Scan.'); return; }
    let list = targets;
    if (!list) {
      if (x.c.v === 6) { list = ipamIndex().addrs.filter(a => netContains(x.c, a.p)).map(a => ipFormat(6, a.p.n)); if (!list.length) return toast('IPv6-Netze sind zu groß zum Durchsuchen – gescannt werden nur eingetragene Adressen. Hier ist noch keine eingetragen.', 6000); }
      else {
        if (x.c.usable > 4096n) return toast(`${cidrText(x.c)} ist zu groß zum Scannen (höchstens 4096 Adressen, z. B. ein /20). Lege kleinere Unternetze an und scanne diese.`, 6000);
        list = [];
        for (let n = x.c.first; n <= x.c.lastUsable; n++) list.push(ipFormat(4, n));
      }
    }
    const ports = String(S.settings.ipamPorts || '').split(/[\s,;]+/).map(Number).filter(p => p > 0 && p < 65536);
    const ch = new Channel();
    const id = 'scan' + uid().slice(0, 8);
    const run = this.run = {netId: x.s.id, id, done: 0, total: list.length, alive: 0, keys: new Set(),
      targets: new Set(list.map(t => ipKey(ipParse(t))))};
    ch.onmessage = ev => this.onEvent(run, ev);
    Ipam.rerender();
    try {
      await invoke('ipam_scan', {id, targets: list, ports, timeoutMs: +S.settings.ipamTimeout || 700,
        ping: S.settings.ipamPing !== false, resolve: S.settings.ipamResolve !== false, events: ch});
    } catch (e) { toast(String(e), 6000); this.run = null; Ipam.rerender(); }
  },
  stop() { if (this.run) invoke('ipam_scan_stop', {id: this.run.id}); },
  onEvent(run, ev) {
    if (ev.type === 'host') {
      const p = ipParse(ev.ip); if (!p) return;
      const k = ipKey(p);
      run.keys.add(k); run.alive++;
      this.seen.set(k, Object.assign(this.seen.get(k) || {}, {ip: ipFormat(p.v, p.n), ports: ev.ports, rtt: ev.rtt, via: ev.via, at: Date.now()}));
      this.missed.delete(k);
      Ipam.rerenderSoon();
    } else if (ev.type === 'progress') {
      run.done = ev.done; run.total = ev.total; Ipam.progress(run);
    } else if (ev.type === 'info') {
      const p = ipParse(ev.ip); if (!p) return;
      const s = this.seen.get(ipKey(p)); if (s) { if (ev.mac) s.mac = ev.mac; if (ev.name) s.name = ev.name; }
    } else if (ev.type === 'done') {
      this.finish(run, ev);
    }
  },
  finish(run, ev) {
    this.run = null;
    const idx = ipamIndex(), x = idx.byId.get(run.netId);
    let updated = 0, added = 0;
    if (x && !ev.cancelled) {
      const now = new Date().toISOString();
      for (const a of idx.addrs.filter(a => run.targets.has(a.key))) {
        const s = this.seen.get(a.key);
        if (!run.keys.has(a.key)) { this.missed.add(a.key); continue; }
        a.a.lastSeen = now;
        if (s.ports && s.ports.length) a.a.ports = s.ports; else delete a.a.ports;
        if (s.mac && !a.a.mac) a.a.mac = s.mac;
        if (s.name && !a.a.hostname) a.a.hostname = s.name;
        updated++;
      }
      if (S.settings.ipamAutoAdd) added = this.adopt(idx, x, now);
      saveData();
    }
    Ipam.rerender();
    const neu = x ? this.found(ipamIndex(), x).length : 0;
    toast(ev.cancelled ? `Scan abgebrochen – ${ev.alive} Rechner gefunden` :
      `Scan fertig: ${ev.alive} von ${ev.total} Adressen antworten` + (added ? ` · ${added} neu eingetragen` : neu ? ` · ${neu} ohne Eintrag` : ''), 5000);
  },
  // gefundene Adressen ohne Eintrag übernehmen; keys = nur diese
  adopt(idx, x, now = new Date().toISOString(), keys = null) {
    let n = 0;
    for (const f of this.found(idx, x)) {
      if (keys && !keys.includes(f.key)) continue;
      const a = {id: uid(), ip: f.ip, status: 'used', lastSeen: now};
      if (f.name) a.hostname = f.name;
      if (f.mac) a.mac = f.mac;
      if (f.ports && f.ports.length) a.ports = f.ports;
      ipamData().addresses.push(a); n++;
    }
    return n;
  },
};

// ---------- Tab ----------
class IpamTab extends Tab {
  constructor(adopt = null) {
    super({id: 'ipam', name: 'IPAM', type: 'ipam', icon: 'network'}, 'IPAM', adopt && adopt.id);
    this.kind = 'ipam';
    this.view = (adopt && adopt.view) || {kind: 'home'};
    this.query = '';
    this.filter = 'all';
    this.mode = 'table';
    this.collapsed = new Set();
    this.pane.classList.add('ipam-pane');
    this.side = h('aside', {class: 'ipam-side'});
    this.main = h('div', {class: 'ipam-main'});
    this.pane.append(this.side, this.main);
    this.render();
    IpamDns.refresh();
  }
  subtitle() { const d = ipamData(); return `${d.subnets.length} Netze · ${d.addresses.length} Adressen · ${d.vlans.length} VLANs`; }
  activate() { this.render(); IpamDns.refresh(); }
  async handoff() { return {view: this.view}; }
  release() {}
  close() {}
  go(view) { this.view = view; this.query = ''; this.render(); this.main.scrollTop = 0; }
  render() {
    const idx = ipamIndex();
    if (this.view.kind === 'net' && !idx.byId.has(this.view.id)) this.view = {kind: 'home'};
    this.renderSide(idx);
    const st = this.main.scrollTop;
    clear(this.main);
    if (this.query.trim()) this.main.append(ipamSearchView(this, idx, this.query.trim()));
    else if (this.view.kind === 'net') this.main.append(ipamNetView(this, idx, idx.byId.get(this.view.id)));
    else if (this.view.kind === 'vlans') this.main.append(ipamVlanView(this, idx));
    else this.main.append(ipamHomeView(this, idx));
    this.main.scrollTop = st;
    if (Tabs.active === this) $('#subtitle').textContent = this.subtitle();
  }
  renderSide(idx) {
    const keep = document.activeElement && document.activeElement.classList.contains('ipam-search');
    const search = h('input', {type: 'search', class: 'ipam-search', placeholder: 'Suchen: IP, Name, MAC …', value: this.query,
      oninput: () => { this.query = search.value; clearTimeout(this.qt); this.qt = setTimeout(() => this.render(), 120); }});
    const item = (label, sub, icon, view, active) => h('button', {class: 'ipam-item' + (active ? ' active' : ''), onclick: () => this.go(view)},
      ico(icon), h('div', {class: 'l'}, h('div', {class: 't'}, label), sub ? h('div', {class: 's'}, sub) : null));
    const list = h('div', {class: 'ipam-list'},
      item('Übersicht', null, 'home', {kind: 'home'}, this.view.kind === 'home' && !this.query),
      item('VLANs', `${ipamData().vlans.length}`, 'link', {kind: 'vlans'}, this.view.kind === 'vlans' && !this.query),
      h('div', {class: 'ipam-sep'}, 'Netze'));
    const hidden = x => { for (let p = x.parent; p; p = p.parent) if (this.collapsed.has(p.s.id)) return true; return false; };
    for (const x of idx.nets) {
      if (hidden(x)) continue;
      const stt = netStats(idx, x), active = this.view.kind === 'net' && this.view.id === x.s.id && !this.query;
      const tw = h('span', {class: 'tw' + (x.children.length && !this.collapsed.has(x.s.id) ? ' open' : ''), onclick: e => {
        e.stopPropagation(); if (!x.children.length) return;
        this.collapsed.has(x.s.id) ? this.collapsed.delete(x.s.id) : this.collapsed.add(x.s.id); this.render();
      }}, x.children.length ? ico('chevron') : '');
      const b = h('button', {class: 'ipam-item net' + (active ? ' active' : ''), style: {paddingLeft: (6 + x.depth * 14) + 'px'},
        title: `${cidrText(x.c)}${x.s.name ? ' · ' + x.s.name : ''}\n${stt.pct} % belegt`, onclick: () => this.go({kind: 'net', id: x.s.id}),
        oncontextmenu: e => { e.preventDefault(); ipamNetMenu(this, x, e.clientX, e.clientY); }},
        tw, h('div', {class: 'l'}, h('div', {class: 't'}, x.s.name || cidrText(x.c)),
          h('div', {class: 's'}, x.s.name ? cidrText(x.c) : (vlanText(vlanById(x.s.vlan)) || ' '))),
        usageBar(stt.pct, true));
      list.append(b);
    }
    if (!idx.nets.length) list.append(h('div', {class: 'ipam-empty dim small'}, 'Noch keine Netze.'));
    clear(this.side).append(h('div', {class: 'ipam-shead'}, search), list,
      h('div', {class: 'ipam-sfoot'},
        h('button', {onclick: () => ipamSubnetDialog(null, this)}, ico('plus'), 'Netz'),
        h('span', {class: 'spacer'}),
        h('button', {class: 'icon', title: 'Weitere Aktionen', onclick: e => ipamMoreMenu(this, e.currentTarget)}, ico('dots'))));
    if (keep) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }
}
function usageBar(pct, small = false) {
  const cls = pct >= 90 ? ' crit' : pct >= 75 ? ' warn' : '';
  return h('div', {class: 'ipam-bar' + (small ? ' sm' : '') + cls, title: `${pct.toLocaleString('de-DE')} % belegt`},
    h('div', {style: {width: Math.min(100, pct) + '%'}}));
}

// Öffnen, Navigieren und Auffrischen von außen
const Ipam = {
  tab() { return Tabs.list.find(t => t.kind === 'ipam') || null; },
  open(view = null) {
    let t = this.tab();
    if (!t) t = Tabs.add(new IpamTab());
    else Tabs.activate(t);
    if (view) t.go(view);
    return t;
  },
  // Adresse im IPAM zeigen (Netz öffnen, Zeile markieren)
  reveal(ip) {
    const idx = ipamIndex(), p = ipParse(ip), x = p && netOfIp(idx, p);
    const t = this.open(x ? {kind: 'net', id: x.s.id} : {kind: 'home'});
    if (!t || !p) return;
    t.flash = ipKey(p); t.render();
    setTimeout(() => { const r = t.main.querySelector('.flash'); if (r) r.scrollIntoView({block: 'center'}); }, 30);
    setTimeout(() => { t.flash = null; }, 2500);
  },
  rerender() { const t = this.tab(); if (t) t.render(); },
  rerenderSoon() { clearTimeout(this.rt); this.rt = setTimeout(() => this.rerender(), 250); },
  progress(run) {
    const t = this.tab(); if (!t) return;
    const bar = t.main.querySelector('.ipam-scanbar');
    if (!bar) return;
    bar.querySelector('.fill').style.width = (run.total ? run.done * 100 / run.total : 0) + '%';
    bar.querySelector('.txt').textContent = `Scanne … ${run.done} / ${run.total} · ${run.alive} gefunden`;
  },
  applySetting() { updateOverview(); },
};

// ---------- Übersicht ----------
function ipamHomeView(tab, idx) {
  const d = ipamData();
  const top = idx.nets.filter(x => !x.parent);
  let used = 0n, total = 0n;
  for (const x of top.filter(x => x.c.v === 4)) { const s = netStats(idx, x); used += s.taken; total += s.total; }
  const tile = (n, l, fn) => h('button', {class: 'ipam-tile', onclick: fn}, h('div', {class: 'n'}, n), h('div', {class: 'l'}, l));
  const wrap = h('div', {class: 'ipam-page'},
    h('div', {class: 'ipam-head'}, h('div', {}, h('h1', {}, 'IPAM'), h('div', {class: 'dim'}, 'Netze, VLANs und IP-Adressen')),
      h('span', {class: 'spacer'}), h('button', {class: 'suggested', onclick: () => ipamSubnetDialog(null, tab)}, 'Netz anlegen …')),
    h('div', {class: 'ipam-tiles'},
      tile(d.subnets.length, 'Netze', null),
      tile(d.addresses.length, 'Adressen', null),
      tile(d.vlans.length, 'VLANs', () => tab.go({kind: 'vlans'})),
      tile(total ? (Number(used * 1000n / total) / 10).toLocaleString('de-DE') + ' %' : '–', 'IPv4 belegt', null)));
  if (!idx.nets.length) {
    wrap.append(h('div', {class: 'ipam-hint'}, h('p', {}, 'Lege zuerst ein Netz an, z. B. 192.168.1.0/24 für das Heimnetz. ' +
      'Danach kannst du Adressen eintragen, die nächste freie Adresse vergeben oder das Netz scannen, um vorhandene Geräte zu finden.'),
      h('div', {class: 'btns'}, h('button', {onclick: () => ipamQuickNet(tab)}, 'Netze dieses Rechners vorschlagen'))));
  }
  if (idx.nets.length) {
    const tbl = h('table', {class: 'ipam-table'}, h('thead', {}, h('tr', {}, ...['Netz', 'Name', 'VLAN', 'Vergeben', 'Frei', ''].map(t => h('th', {}, t)))));
    const tb = h('tbody');
    for (const x of idx.nets) {
      const s = netStats(idx, x);
      tb.append(h('tr', {class: 'click', onclick: () => tab.go({kind: 'net', id: x.s.id}), oncontextmenu: e => { e.preventDefault(); ipamNetMenu(tab, x, e.clientX, e.clientY); }},
        h('td', {class: 'mono', style: {paddingLeft: (8 + x.depth * 16) + 'px'}}, cidrText(x.c)),
        h('td', {}, x.s.name || ''), h('td', {}, vlanText(vlanById(x.s.vlan))),
        h('td', {class: 'num'}, bigFmt(s.taken)), h('td', {class: 'num'}, bigFmt(s.free)),
        h('td', {class: 'bar'}, usageBar(s.pct), h('span', {class: 'pct'}, s.pct.toLocaleString('de-DE') + ' %'))));
    }
    tbl.append(tb);
    wrap.append(h('h3', {}, 'Netze'), tbl);
  }
  // Hinweise: doppelte IPs/MACs, Adressen ohne Netz, Verbindungen ohne Eintrag
  const notes = [];
  for (const [, list] of idx.byKey) if (list.length > 1)
    notes.push([`${list[0].a.ip} ist ${list.length}-mal eingetragen`, list.map(x => x.a.hostname).filter(Boolean).join(', '), 'Zeigen', () => Ipam.reveal(list[0].a.ip)]);
  const macs = new Map();
  for (const x of idx.addrs) { const m = normMac(x.a.mac); if (m) { if (!macs.has(m)) macs.set(m, []); macs.get(m).push(x); } }
  for (const [m, list] of macs) if (list.length > 1 && new Set(list.map(x => x.key)).size > 1)
    notes.push([`MAC ${m} bei mehreren Adressen`, list.map(x => x.a.ip).join(', '), null, null]);
  for (const x of idx.addrs.filter(x => !x.net))
    notes.push([`${x.a.ip} liegt in keinem Netz`, x.a.hostname || '', 'Netz anlegen', () => ipamSubnetDialog(null, tab, {cidr: defaultNetFor(x.p)})]);
  const known = new Set(idx.addrs.map(x => x.key));
  const missing = [];
  for (const c of connections()) {
    if (['shell', 'teamviewer'].includes(c.type)) continue;
    const hn = c.type === 'web' ? (() => { try { return new URL(normalizeWebUrl(c.host)).hostname.replace(/^\[|\]$/g, ''); } catch { return ''; } })() : (c.host || '').trim();
    const ip = ipNorm(hn); if (!ip) continue;
    const p = ipParse(ip);
    if (known.has(ipKey(p)) || ipamData().addresses.some(a => a.conn === c.id)) continue;
    missing.push({c, p, ip, net: netOfIp(idx, p)});
  }
  if (missing.length) {
    const inNet = missing.filter(m => m.net);
    notes.push([`${missing.length} Verbindung${missing.length === 1 ? '' : 'en'} mit IP-Adresse ohne Eintrag im IPAM`,
      missing.slice(0, 6).map(m => `${m.c.name} (${m.ip})`).join(', ') + (missing.length > 6 ? ' …' : ''),
      inNet.length ? `${inNet.length} übernehmen` : null,
      inNet.length ? () => {
        const seen = new Set();
        for (const m of inNet) { const k = ipKey(m.p); if (seen.has(k)) continue; seen.add(k); ipamData().addresses.push({id: uid(), ip: m.ip, status: 'used', hostname: m.c.name, conn: m.c.id}); }
        saveData(); tab.render(); toast(`${seen.size} Adressen eingetragen`);
      } : null]);
    const outside = [...new Set(missing.filter(m => !m.net).map(m => defaultNetFor(m.p)))];
    if (outside.length) notes.push([`Für ${outside.length === 1 ? 'diese Adressen fehlt ein Netz' : 'diese Adressen fehlen Netze'}: ${outside.join(', ')}`, 'Verbindungen in Netzen, die noch nicht im IPAM stehen',
      'Netze anlegen', () => { for (const c of outside) ipamData().subnets.push({id: uid(), cidr: c, name: ''}); saveData(); tab.render(); toast(`${outside.length} Netz(e) angelegt`); }]);
  }
  if (notes.length) {
    wrap.append(h('h3', {}, 'Hinweise'), h('div', {class: 'ipam-notes'}, ...notes.map(([t, s, b, fn]) =>
      h('div', {class: 'ipam-note'}, h('div', {class: 'l'}, h('div', {class: 't'}, t), s ? h('div', {class: 's'}, s) : null),
        b ? h('button', {onclick: fn}, b) : null))));
  }
  return wrap;
}
function defaultNetFor(p) {
  return p.v === 4 ? ipFormat(4, p.n & 0xffffff00n) + '/24' : ipFormat(6, p.n & (((1n << 128n) - 1n) ^ ((1n << 64n) - 1n))) + '/64';
}
// Netze der Schnittstellen dieses Rechners vorschlagen – aus den Adressen der Nachbartabelle
async function ipamQuickNet(tab) {
  let nb = {};
  try { nb = await invoke('ipam_neighbors'); } catch {}
  const nets = [...new Set(Object.keys(nb).map(ipParse).filter(p => p && p.v === 4 && !(p.n >> 24n === 169n || p.n >> 24n === 127n || p.n >> 28n === 14n)).map(defaultNetFor))];
  if (!nets.length) { ipamSubnetDialog(null, tab, {cidr: '192.168.1.0/24'}); return; }
  const checks = nets.map(n => ({n, el: h('input', {type: 'checkbox', checked: true})}));
  openModal({title: 'Netze vorschlagen', alert: true, body: h('div', {},
    h('p', {}, 'In der Nachbartabelle dieses Rechners stehen Geräte aus diesen Netzen. Als /24 anlegen?'),
    h('div', {class: 'ipam-checks'}, ...checks.map(c => h('label', {class: 'check'}, c.el, h('span', {class: 'mono'}, c.n))))),
    buttons: [{label: 'Abbrechen'}, {label: 'Anlegen', kind: 'suggested', default: true, action: () => {
      const exist = new Set(ipamData().subnets.map(s => s.cidr));
      let n = 0;
      for (const c of checks) if (c.el.checked && !exist.has(c.n)) { ipamData().subnets.push({id: uid(), cidr: c.n, name: ''}); n++; }
      saveData(); tab.render(); toast(`${n} Netz(e) angelegt`);
    }}]});
}

// ---------- Netz ----------
function ipamNetView(tab, idx, x) {
  const s = netStats(idx, x), v = vlanById(x.s.vlan);
  const chips = [
    ['Bereich', `${ipFormat(x.c.v, x.c.first)} – ${ipFormat(x.c.v, x.c.lastUsable)}`],
    x.c.v === 4 ? ['Netzmaske', netmask(x.c)] : null,
    x.s.gateway ? ['Gateway', x.s.gateway] : null,
    v ? ['VLAN', `${v.vid}${v.name ? ' · ' + v.name : ''}`] : null,
    x.s.dns ? ['DNS', x.s.dns] : null,
    x.s.domain ? ['Domäne', x.s.domain] : null,
    x.s.dhcpFrom && x.s.dhcpTo ? ['DHCP', `${x.s.dhcpFrom} – ${x.s.dhcpTo}`] : null,
    x.s.location ? ['Standort', x.s.location] : null,
  ].filter(Boolean);
  const crumbs = [];
  for (let p = x.parent; p; p = p.parent) crumbs.unshift(h('a', {onclick: () => tab.go({kind: 'net', id: p.s.id})}, p.s.name || cidrText(p.c)));
  const run = IpamScan.run && IpamScan.run.netId === x.s.id ? IpamScan.run : null;
  const found = IpamScan.found(idx, x);
  const wrap = h('div', {class: 'ipam-page'},
    crumbs.length ? h('div', {class: 'ipam-crumbs'}, ...crumbs.flatMap((c, i) => i ? [' › ', c] : [c]), ' ›') : null,
    h('div', {class: 'ipam-head'},
      h('div', {}, h('h1', {}, x.s.name || cidrText(x.c)), h('div', {class: 'dim mono'}, x.s.name ? cidrText(x.c) : (x.c.v === 4 ? 'IPv4' : 'IPv6')),
        x.s.description ? h('div', {class: 'ipam-desc'}, x.s.description) : null),
      h('span', {class: 'spacer'}),
      h('div', {class: 'ipam-actions'},
        h('button', {class: 'suggested', onclick: () => { const n = nextFree(ipamIndex(), x); if (n === null) return toast('Kein freier Platz mehr in diesem Netz.'); ipamAddressDialog(null, tab, {ip: ipFormat(x.c.v, n)}); }}, 'Nächste freie …'),
        h('button', {onclick: () => ipamAddressDialog(null, tab, {ip: ''}, x)}, 'Adresse …'),
        run ? h('button', {onclick: () => IpamScan.stop()}, 'Scan stoppen') : h('button', {onclick: () => IpamScan.start(x)}, 'Scannen'),
        h('button', {class: 'icon', title: 'Weitere Aktionen', onclick: e => { const r = e.currentTarget.getBoundingClientRect(); ipamNetMenu(tab, x, r.right - 200, r.bottom + 4); }}, ico('dots')))),
    h('div', {class: 'ipam-chips'}, ...chips.map(([k, val]) => h('span', {class: 'chip'}, h('b', {}, k), ' ', val))),
    h('div', {class: 'ipam-usage'},
      usageBar(s.pct),
      h('div', {class: 'ipam-legend'},
        h('span', {}, h('i', {class: 'st-used'}), `Belegt ${s.used + s.gateway}`),
        h('span', {}, h('i', {class: 'st-reserved'}), `Reserviert ${s.reserved}`),
        h('span', {}, h('i', {class: 'st-dhcp'}), `DHCP ${s.dhcp}` + (s.pool > 0n ? ` + Bereich ${bigFmt(s.pool)}` : '')),
        s.offline ? h('span', {}, h('i', {class: 'st-offline'}), `Inaktiv ${s.offline}`) : null,
        h('span', {}, h('i', {class: 'st-free'}), `Frei ${bigFmt(s.free)} von ${bigFmt(s.total)}`),
        h('span', {class: 'dim'}, `${s.pct.toLocaleString('de-DE')} %`))));
  if (run) wrap.append(h('div', {class: 'ipam-scanbar'}, h('div', {class: 'track'}, h('div', {class: 'fill', style: {width: (run.total ? run.done * 100 / run.total : 0) + '%'}})),
    h('span', {class: 'txt'}, `Scanne … ${run.done} / ${run.total} · ${run.alive} gefunden`)));
  else if (found.length) wrap.append(h('div', {class: 'ipam-found'},
    h('span', {}, `${found.length} beim Scan gefundene Adresse${found.length === 1 ? '' : 'n'} ohne Eintrag (in der Liste grün umrandet).`),
    h('button', {class: 'suggested', onclick: () => { const n = IpamScan.adopt(ipamIndex(), x); saveData(); tab.render(); toast(`${n} Adressen eingetragen`); }}, 'Alle übernehmen')));
  if (x.children.length) {
    wrap.append(h('h3', {}, 'Unternetze'), h('div', {class: 'ipam-subnets'}, ...x.children.map(cx => {
      const cs = netStats(idx, cx);
      return h('button', {class: 'ipam-subcard', onclick: () => tab.go({kind: 'net', id: cx.s.id})},
        h('div', {class: 't mono'}, cidrText(cx.c)), h('div', {class: 's'}, cx.s.name || vlanText(vlanById(cx.s.vlan)) || ' '), usageBar(cs.pct, true));
    })));
  }
  // Liste: bei kleinen IPv4-Netzen jede Adresse, sonst Einträge und freie Lücken
  const full = x.c.v === 4 && x.c.size <= 1024n;
  const bar = h('div', {class: 'ipam-listbar'},
    h('div', {class: 'seg'}, ...[['all', 'Alle'], ['taken', 'Belegt'], ['free', 'Frei']].map(([k, l]) =>
      h('button', {class: tab.filter === k ? 'active' : '', onclick: () => { tab.filter = k; tab.render(); }}, l))),
    h('span', {class: 'spacer'}),
    full ? h('div', {class: 'seg'}, ...[['table', 'Liste'], ['map', 'Karte']].map(([k, l]) =>
      h('button', {class: tab.mode === k ? 'active' : '', onclick: () => { tab.mode = k; tab.render(); }}, l))) : null);
  wrap.append(h('h3', {}, 'Adressen'), bar, full && tab.mode === 'map' ? ipamMap(tab, idx, x) : ipamAddrTable(tab, idx, x, full));
  return wrap;
}
// Zeilen eines Netzes: [{n, kind, x?(Adresse), count?(Lücke)}]
function ipamRows(idx, x, full) {
  const entries = new Map();
  for (const a of idx.addrs) if (netContains(x.c, a.p)) { if (!entries.has(a.p.n)) entries.set(a.p.n, []); entries.get(a.p.n).push(a); }
  const gw = ipParse(x.s.gateway), r = dhcpRange(x), foundKeys = new Map(IpamScan.found(idx, x).map(f => [ipParse(f.ip).n, f]));
  const kindOf = n => {
    if (entries.has(n)) return 'addr';
    if (gw && gw.v === x.c.v && gw.n === n) return 'gateway';
    if (foundKeys.has(n)) return 'found';
    if (x.c.v === 4 && x.c.prefix <= 30 && n === x.c.net) return 'network';
    if (x.c.v === 4 && x.c.prefix <= 30 && n === x.c.last) return 'broadcast';
    if (r && n >= r.from && n <= r.to) return 'pool';
    return 'free';
  };
  const rows = [];
  if (full) {
    for (let n = x.c.net; n <= x.c.last; n++) {
      const k = kindOf(n);
      if (k === 'addr') for (const a of entries.get(n)) rows.push({n, kind: 'addr', x: a});
      else rows.push({n, kind: k, f: foundKeys.get(n)});
    }
    return rows;
  }
  // nur Einträge und besondere Adressen; dazwischen Lücken zusammengefasst
  const marks = new Set([...entries.keys(), ...foundKeys.keys()]);
  if (gw && netContains(x.c, gw)) marks.add(gw.n);
  const sorted = [...marks].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  let cur = x.c.first;
  const gap = (from, to) => {
    if (to < from) return;
    if (r && !(to < r.from || from > r.to)) {   // DHCP-Bereich herausschneiden
      if (from < r.from) rows.push({n: from, kind: 'gap', to: r.from - 1n});
      rows.push({n: r.from > from ? r.from : from, kind: 'poolgap', to: r.to < to ? r.to : to});
      if (to > r.to) rows.push({n: r.to + 1n, kind: 'gap', to});
    } else rows.push({n: from, kind: 'gap', to});
  };
  for (const n of sorted) {
    gap(cur, n - 1n);
    const k = kindOf(n);
    if (k === 'addr') for (const a of entries.get(n)) rows.push({n, kind: 'addr', x: a});
    else rows.push({n, kind: k, f: foundKeys.get(n)});
    cur = n + 1n;
  }
  gap(cur, x.c.lastUsable);
  return rows;
}
function ipamAddrTable(tab, idx, x, full) {
  let rows = ipamRows(idx, x, full);
  const isFree = r => ['free', 'gap', 'found'].includes(r.kind);
  if (tab.filter === 'taken') rows = rows.filter(r => ['addr', 'gateway', 'found'].includes(r.kind));
  if (tab.filter === 'free') rows = rows.filter(isFree);
  const tbl = h('table', {class: 'ipam-table addr'}, h('thead', {}, h('tr', {}, ...['', 'Adresse', 'Status', 'Hostname', 'MAC', 'Beschreibung', 'Verbindung', 'Zuletzt gesehen'].map(t => h('th', {}, t)))));
  const tb = h('tbody');
  const v = x.c.v;
  const MAX = 3000;
  for (const r of rows.slice(0, MAX)) {
    const ip = ipFormat(v, r.n), key = v + ':' + r.n.toString(16);
    const seen = IpamScan.seen.get(key);
    const dot = h('span', {class: 'dot' + (seen ? ' on' : IpamScan.missed.has(key) ? ' off' : ''),
      title: seen ? `Antwortet (${seen.via === 'ping' ? 'Ping' : 'TCP'}, ${seen.rtt} ms)${seen.ports && seen.ports.length ? '\nOffene Ports: ' + seen.ports.join(', ') : ''}` : IpamScan.missed.has(key) ? 'Hat beim letzten Scan nicht geantwortet' : ''});
    if (r.kind === 'gap' || r.kind === 'poolgap') {
      const cnt = r.to - r.n + 1n;
      tb.append(h('tr', {class: 'gap' + (r.kind === 'poolgap' ? ' pool' : ''), onclick: r.kind === 'gap' ? () => ipamAddressDialog(null, tab, {ip}) : null},
        h('td', {}), h('td', {class: 'mono', colspan: 2}, cnt === 1n ? ip : `${ip} – ${ipFormat(v, r.to)}`),
        h('td', {colspan: 5, class: 'dim'}, r.kind === 'poolgap' ? `DHCP-Bereich · ${bigFmt(cnt)} Adressen` : `${bigFmt(cnt)} frei · Klick: erste davon vergeben`)));
      continue;
    }
    if (r.kind !== 'addr') {
      const label = r.kind === 'found' ? `Gefunden${r.f && r.f.name ? ' · ' + r.f.name : ''}` : IPAM_STATUS_LABEL[r.kind];
      const tr = h('tr', {class: `st-row k-${r.kind}` + (tab.flash === key ? ' flash' : ''),
        onclick: ['network', 'broadcast'].includes(r.kind) ? null : () => ipamAddressDialog(null, tab, Object.assign({ip}, r.kind === 'found' && r.f ? {hostname: r.f.name || '', mac: r.f.mac || ''} : {}, r.kind === 'gateway' ? {hostname: 'gateway', description: 'Gateway'} : {})),
        oncontextmenu: e => { e.preventDefault(); ipamFreeMenu(tab, x, ip, r, e.clientX, e.clientY); }},
        h('td', {}, dot), h('td', {class: 'mono'}, ip), h('td', {}, h('span', {class: 'st st-' + r.kind}, label)),
        h('td', {class: 'dim'}, r.kind === 'found' && r.f ? (r.f.name || '') : ''), h('td', {class: 'mono dim'}, r.kind === 'found' && r.f ? (r.f.mac || '') : ''),
        h('td', {class: 'dim'}, r.kind === 'found' && r.f && r.f.ports && r.f.ports.length ? 'Ports ' + r.f.ports.join(', ') : ''), h('td', {}), h('td', {}));
      tb.append(tr);
      continue;
    }
    const a = r.x.a, conns = connsOfAddr(a);
    const dup = (idx.byKey.get(r.x.key) || []).length > 1;
    tb.append(h('tr', {class: 'click' + (tab.flash === key ? ' flash' : '') + (dup ? ' dup' : ''),
      onclick: e => { if (!e.target.closest('button')) ipamAddressDialog(a, tab); },
      oncontextmenu: e => { e.preventDefault(); ipamAddrMenu(tab, a, conns, e.clientX, e.clientY); }},
      h('td', {}, dot), h('td', {class: 'mono'}, a.ip, dup ? h('span', {class: 'warn', title: 'Mehrfach eingetragen'}, ' ⚠') : null),
      h('td', {}, h('span', {class: 'st st-' + (a.status || 'used')}, IPAM_STATUS_LABEL[a.status || 'used'])),
      h('td', {}, a.hostname || ''), h('td', {class: 'mono'}, a.mac || ''),
      h('td', {class: 'desc', title: a.description || ''}, a.description || '', a.ports && a.ports.length ? h('span', {class: 'dim small'}, (a.description ? ' · ' : '') + 'Ports ' + a.ports.join(', ')) : null),
      h('td', {}, ...conns.slice(0, 2).map(c => h('button', {class: 'conn-chip', title: `${c.name} verbinden\n${describe(c)}`, onclick: e => { e.stopPropagation(); App.connect(c); }},
        h('img', {src: connIconUrl(c)}), c.name))),
      h('td', {class: 'dim small'}, a.lastSeen ? new Date(a.lastSeen).toLocaleString('de-DE', {dateStyle: 'short', timeStyle: 'short'}) : '')));
  }
  tbl.append(tb);
  const out = h('div', {}, tbl);
  if (rows.length > MAX) out.append(h('p', {class: 'dim small'}, `Es werden die ersten ${MAX} von ${rows.length} Zeilen gezeigt – Filter oder Suche nutzen.`));
  if (!rows.length) out.append(h('p', {class: 'dim'}, tab.filter === 'free' ? 'Keine freien Adressen.' : 'Noch keine Einträge.'));
  return out;
}
// Karte: ein Kästchen je Adresse (kleine IPv4-Netze)
function ipamMap(tab, idx, x) {
  const rows = ipamRows(idx, x, true);
  const grid = h('div', {class: 'ipam-map'}), done = new Set();
  for (const r of rows) {
    if (done.has(r.n)) continue;
    done.add(r.n);
    const ip = ipFormat(4, r.n), key = '4:' + r.n.toString(16), a = r.x && r.x.a;
    const st = a ? (a.status || 'used') : r.kind;
    const seen = IpamScan.seen.has(key);
    grid.append(h('button', {class: `cell st-${st}` + (seen ? ' on' : '') + (tab.flash === key ? ' flash' : ''),
      title: `${ip} · ${IPAM_STATUS_LABEL[st] || st}${a && a.hostname ? '\n' + a.hostname : ''}${a && a.description ? '\n' + a.description : ''}${seen ? '\nantwortet' : ''}`,
      onclick: () => ['network', 'broadcast'].includes(r.kind) ? null : a ? ipamAddressDialog(a, tab) : ipamAddressDialog(null, tab, {ip}),
      oncontextmenu: e => { e.preventDefault(); a ? ipamAddrMenu(tab, a, connsOfAddr(a), e.clientX, e.clientY) : ipamFreeMenu(tab, x, ip, r, e.clientX, e.clientY); }},
      String(Number(r.n & 255n))));
  }
  return h('div', {}, grid, h('div', {class: 'ipam-legend map'},
    ...['used', 'reserved', 'dhcp', 'offline', 'gateway', 'pool', 'found', 'free'].map(k => h('span', {}, h('i', {class: 'st-' + k}), IPAM_STATUS_LABEL[k])),
    h('span', {}, h('i', {class: 'st-free on'}), 'antwortet beim Scan')));
}

// ---------- VLANs ----------
function ipamVlanView(tab, idx) {
  const d = ipamData();
  const vl = [...d.vlans].sort((a, b) => (+a.vid || 0) - (+b.vid || 0));
  const tbl = h('table', {class: 'ipam-table'}, h('thead', {}, h('tr', {}, ...['VLAN', 'Name', 'Beschreibung', 'Netze'].map(t => h('th', {}, t)))));
  const tb = h('tbody');
  for (const v of vl) {
    const nets = idx.nets.filter(x => x.s.vlan === v.id);
    tb.append(h('tr', {class: 'click', onclick: e => { if (!e.target.closest('a')) ipamVlanDialog(v, tab); },
      oncontextmenu: e => { e.preventDefault(); popupMenu(null, [
        {label: 'Bearbeiten …', icon: 'edit', action: () => ipamVlanDialog(v, tab)},
        {label: 'Netz in diesem VLAN anlegen …', icon: 'plus', action: () => ipamSubnetDialog(null, tab, {vlan: v.id})},
        '-', {label: 'Löschen …', icon: 'trash', action: () => ipamDeleteVlan(v, tab)}], {x: e.clientX, y: e.clientY}); }},
      h('td', {class: 'num', style: {width: '70px'}}, String(v.vid)), h('td', {}, v.name || ''), h('td', {class: 'dim'}, v.description || ''),
      h('td', {}, ...nets.map((x, i) => [i ? ', ' : '', h('a', {class: 'mono', onclick: () => tab.go({kind: 'net', id: x.s.id})}, cidrText(x.c))]).flat())));
  }
  tbl.append(tb);
  return h('div', {class: 'ipam-page'},
    h('div', {class: 'ipam-head'}, h('div', {}, h('h1', {}, 'VLANs'), h('div', {class: 'dim'}, `${vl.length} VLAN${vl.length === 1 ? '' : 's'}`)),
      h('span', {class: 'spacer'}), h('button', {class: 'suggested', onclick: () => ipamVlanDialog(null, tab)}, 'VLAN anlegen …')),
    vl.length ? tbl : h('p', {class: 'dim'}, 'Noch keine VLANs. Netze lassen sich einem VLAN zuordnen (Netz bearbeiten).'));
}

// ---------- Suche ----------
function ipamSearchView(tab, idx, q) {
  const ql = q.toLowerCase(), qp = ipParse(q), qmac = normMac(q) || (/^[0-9a-f:.-]{4,}$/i.test(q) ? q.toLowerCase().replace(/[^0-9a-f]/g, '') : null);
  const hit = s => s && String(s).toLowerCase().includes(ql);
  const addrs = idx.addrs.filter(x => hit(x.a.ip) || hit(x.a.hostname) || hit(x.a.description) || hit(x.a.mac) ||
    (qmac && x.a.mac && x.a.mac.toLowerCase().replace(/[^0-9a-f]/g, '').includes(qmac)));
  const nets = idx.nets.filter(x => hit(cidrText(x.c)) || hit(x.s.name) || hit(x.s.description) || hit(x.s.location) || (qp && netContains(x.c, qp)));
  const vlans = ipamData().vlans.filter(v => String(v.vid) === q || hit(v.name) || hit(v.description));
  const wrap = h('div', {class: 'ipam-page'}, h('div', {class: 'ipam-head'}, h('div', {}, h('h1', {}, 'Suche'), h('div', {class: 'dim'}, `„${q}“ · ${addrs.length + nets.length + vlans.length} Treffer`))));
  if (qp && !idx.byKey.has(ipKey(qp))) {
    const x = netOfIp(idx, qp);
    wrap.append(h('div', {class: 'ipam-note'}, h('div', {class: 'l'}, h('div', {class: 't'}, `${ipFormat(qp.v, qp.n)} ist nicht eingetragen`),
      h('div', {class: 's'}, x ? `Liegt in ${cidrText(x.c)}${x.s.name ? ' (' + x.s.name + ')' : ''}` : 'Liegt in keinem Netz')),
      x ? h('button', {onclick: () => ipamAddressDialog(null, tab, {ip: ipFormat(qp.v, qp.n)})}, 'Eintragen …')
        : h('button', {onclick: () => ipamSubnetDialog(null, tab, {cidr: defaultNetFor(qp)})}, 'Netz anlegen …')));
  }
  if (addrs.length) {
    const tbl = h('table', {class: 'ipam-table'}, h('thead', {}, h('tr', {}, ...['Adresse', 'Status', 'Hostname', 'MAC', 'Beschreibung', 'Netz'].map(t => h('th', {}, t)))));
    tbl.append(h('tbody', {}, ...addrs.slice(0, 500).map(x => h('tr', {class: 'click', onclick: () => ipamAddressDialog(x.a, tab),
      oncontextmenu: e => { e.preventDefault(); ipamAddrMenu(tab, x.a, connsOfAddr(x.a), e.clientX, e.clientY); }},
      h('td', {class: 'mono'}, x.a.ip), h('td', {}, h('span', {class: 'st st-' + (x.a.status || 'used')}, IPAM_STATUS_LABEL[x.a.status || 'used'])),
      h('td', {}, x.a.hostname || ''), h('td', {class: 'mono'}, x.a.mac || ''), h('td', {class: 'desc'}, x.a.description || ''),
      h('td', {}, x.net ? h('a', {class: 'mono', onclick: e => { e.stopPropagation(); tab.go({kind: 'net', id: x.net.s.id}); }}, cidrText(x.net.c)) : h('span', {class: 'dim'}, 'kein Netz'))))));
    wrap.append(h('h3', {}, 'Adressen'), tbl);
  }
  if (nets.length) wrap.append(h('h3', {}, 'Netze'), h('div', {class: 'ipam-subnets'}, ...nets.map(x =>
    h('button', {class: 'ipam-subcard', onclick: () => tab.go({kind: 'net', id: x.s.id})}, h('div', {class: 't mono'}, cidrText(x.c)),
      h('div', {class: 's'}, x.s.name || ' '), usageBar(netStats(idx, x).pct, true)))));
  if (vlans.length) wrap.append(h('h3', {}, 'VLANs'), h('div', {class: 'ipam-subnets'}, ...vlans.map(v =>
    h('button', {class: 'ipam-subcard', onclick: () => ipamVlanDialog(v, tab)}, h('div', {class: 't'}, `VLAN ${v.vid}`), h('div', {class: 's'}, v.name || ' ')))));
  if (!addrs.length && !nets.length && !vlans.length && !qp) wrap.append(h('p', {class: 'dim'}, 'Nichts gefunden.'));
  return wrap;
}

// ---------- Menüs ----------
function ipamNetMenu(tab, x, cx, cy) {
  popupMenu(null, [
    {label: 'Bearbeiten …', icon: 'edit', action: () => ipamSubnetDialog(x.s, tab)},
    {label: 'Unternetz anlegen …', icon: 'plus', action: () => ipamSubnetDialog(null, tab, {cidr: x.c.prefix < x.c.bits ? ipFormat(x.c.v, x.c.net) + '/' + Math.min(x.c.bits, x.c.prefix + (x.c.v === 4 ? 2 : 8)) : ''})},
    {label: 'Aufteilen …', icon: 'selectall', action: () => ipamSplitDialog(x, tab)},
    '-',
    {label: 'Scannen', icon: 'refresh', action: () => { tab.go({kind: 'net', id: x.s.id}); IpamScan.start(x); }},
    {label: 'Netz kopieren', icon: 'copy', action: () => copyText(cidrText(x.c)).then(ok => ok && toast('Kopiert', 1500))},
    {label: 'Adressen als CSV exportieren …', icon: 'save', action: () => ipamExportCsv(x)},
    '-',
    {label: 'Löschen …', icon: 'trash', action: () => ipamDeleteNet(x, tab)},
  ], {x: cx, y: cy});
}
const IPAM_NEW_CONN = [['ssh', 'SSH'], ['rdp', 'RDP'], ['vnc', 'VNC'], ['web', 'Web-Oberfläche'], ['sftp', 'SFTP']];
function ipamNewConn(kind, ip, a = {}) {
  const host = kind === 'web' ? (ip.includes(':') ? `https://[${ip}]` : `https://${ip}`) : ip;
  App.newConnection(kind, {name: a.hostname || ip, host}, created => {
    if (!a.id) return;
    const cur = ipamData().addresses.find(x => x.id === a.id);
    if (cur) { cur.conn = created.id; saveData(); Ipam.rerender(); }
  });
}
function ipamAddrMenu(tab, a, conns, cx, cy) {
  popupMenu(null, [
    ...conns.map(c => ({label: `${c.name} verbinden`, icon: 'play', action: () => App.connect(c)})),
    {label: 'Bearbeiten …', icon: 'edit', action: () => ipamAddressDialog(a, tab)},
    {label: 'IP kopieren', icon: 'copy', action: () => copyText(a.ip).then(ok => ok && toast('Kopiert', 1500))},
    {label: 'Diese Adresse scannen', icon: 'refresh', action: () => { const idx = ipamIndex(), p = ipParse(a.ip), x = p && netOfIp(idx, p); if (x) IpamScan.start(x, [a.ip]); }},
    '-',
    {header: 'Verbindung anlegen'},
    ...IPAM_NEW_CONN.map(([k, l]) => ({label: l + ' …', icon: 'plus', action: () => ipamNewConn(k, a.ip, a)})),
    '-',
    {label: 'Freigeben (Eintrag löschen) …', icon: 'trash', action: () => ipamDeleteAddr(a, tab)},
  ], {x: cx, y: cy});
}
function ipamFreeMenu(tab, x, ip, r, cx, cy) {
  if (['network', 'broadcast'].includes(r.kind)) return;
  popupMenu(null, [
    {label: 'Eintragen …', icon: 'plus', action: () => ipamAddressDialog(null, tab, Object.assign({ip}, r.f ? {hostname: r.f.name || '', mac: r.f.mac || ''} : {}))},
    r.kind === 'found' ? {label: 'Übernehmen', icon: 'down', action: () => { IpamScan.adopt(ipamIndex(), x, undefined, [ipKey(ipParse(ip))]); saveData(); tab.render(); }} : null,
    {label: 'Reservieren', icon: 'lock', action: () => { ipamData().addresses.push({id: uid(), ip, status: 'reserved'}); saveData(); tab.render(); }},
    {label: 'IP kopieren', icon: 'copy', action: () => copyText(ip).then(ok => ok && toast('Kopiert', 1500))},
    '-',
    {header: 'Verbindung anlegen'},
    ...IPAM_NEW_CONN.map(([k, l]) => ({label: l + ' …', icon: 'plus', action: () => ipamNewConn(k, ip, r.f ? {hostname: r.f.name} : {})})),
  ], {x: cx, y: cy});
}
function ipamMoreMenu(tab, anchor) {
  popupMenu(anchor, [
    {label: 'Netz anlegen …', icon: 'plus', action: () => ipamSubnetDialog(null, tab)},
    {label: 'VLAN anlegen …', icon: 'plus', action: () => ipamVlanDialog(null, tab)},
    {label: 'Netze dieses Rechners vorschlagen …', icon: 'bolt', action: () => ipamQuickNet(tab)},
    '-',
    {label: 'Alle Adressen als CSV exportieren …', icon: 'save', action: () => ipamExportCsv(null)},
    {label: 'Adressen aus CSV importieren …', icon: 'upload', action: () => ipamImportCsv(tab)},
    '-',
    {label: 'IPAM-Einstellungen …', icon: 'gear', action: () => openPreferences('ipam')},
  ]);
  const pop = document.querySelector('.popover:last-of-type'), r = anchor.getBoundingClientRect();
  if (pop) { pop.style.left = r.left + 'px'; pop.style.top = Math.max(4, r.top - pop.offsetHeight - 4) + 'px'; }
}

// ---------- Dialoge ----------
function ipamSubnetDialog(sub, tab, preset = {}) {
  const editing = !!sub;
  const d = Object.assign({cidr: '', name: '', description: '', vlan: '', gateway: '', dns: '', domain: '', location: '', dhcpFrom: '', dhcpTo: ''}, sub || preset);
  const inp = (k, ph = '', mono = false) => h('input', {value: d[k] || '', placeholder: ph, class: mono ? 'mono' : null, spellcheck: false});
  const cidr = inp('cidr', '192.168.1.0/24 oder fd00::/64', true), name = inp('name', 'z. B. Heimnetz, Server, IoT');
  const desc = h('textarea', {rows: 2, value: d.description || '', placeholder: 'Optional'});
  const gw = inp('gateway', 'z. B. 192.168.1.1', true), dns = inp('dns', 'z. B. 192.168.1.2, 1.1.1.1', true), domain = inp('domain', 'z. B. home.arpa');
  const loc = inp('location', 'z. B. Keller-Rack'), dFrom = inp('dhcpFrom', 'von', true), dTo = inp('dhcpTo', 'bis', true);
  const vlanSel = h('select', {}, h('option', {value: ''}, '– kein VLAN –'),
    ...[...ipamData().vlans].sort((a, b) => a.vid - b.vid).map(v => h('option', {value: v.id, selected: v.id === d.vlan}, vlanText(v))));
  const info = h('div', {class: 'ipam-calc'});
  const calc = () => {
    const c = cidrParse(cidr.value);
    cidr.classList.toggle('error', !!cidr.value.trim() && !c);
    if (!c) { clear(info).append(h('span', {class: 'dim'}, cidr.value.trim() ? 'Ungültig – Schreibweise Adresse/Präfix, z. B. 10.0.0.0/24' : 'Netz in CIDR-Schreibweise')); return; }
    clear(info).append(
      h('span', {}, h('b', {}, 'Netz '), cidrText(c), c.exact ? '' : h('span', {class: 'warn'}, ' (wird angepasst)')),
      c.v === 4 ? h('span', {}, h('b', {}, 'Maske '), netmask(c)) : null,
      h('span', {}, h('b', {}, 'Bereich '), `${ipFormat(c.v, c.first)} – ${ipFormat(c.v, c.lastUsable)}`),
      c.v === 4 && c.prefix <= 30 ? h('span', {}, h('b', {}, 'Broadcast '), ipFormat(4, c.last)) : null,
      h('span', {}, h('b', {}, 'Nutzbar '), bigFmt(c.usable)));
    if (!gw.value.trim() && !editing && c.v === 4 && c.prefix <= 30) gw.placeholder = 'z. B. ' + ipFormat(4, c.first);
  };
  cidr.addEventListener('input', calc); calc();
  const vlanAdd = h('button', {class: 'icon', title: 'Neues VLAN', onclick: () => ipamVlanDialog(null, null, v => {
    vlanSel.append(h('option', {value: v.id}, vlanText(v))); vlanSel.value = v.id; })}, ico('plus'));
  const body = h('div', {},
    group(null, null, row('Netz', null, cidr), h('div', {class: 'row stack'}, info), row('Name', null, name), h('div', {class: 'row stack'}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Beschreibung')), desc)),
    group('Einstellungen', null, row('VLAN', null, vlanSel, vlanAdd), row('Gateway', null, gw), row('DNS-Server', null, dns), row('Domäne', null, domain), row('Standort', null, loc)),
    group('DHCP-Bereich', 'Adressen, die der DHCP-Server selbst vergibt. Sie zählen als belegt, und „Nächste freie“ überspringt sie.',
      row('Von', null, dFrom), row('Bis', null, dTo)));
  openModal({title: editing ? 'Netz bearbeiten' : 'Neues Netz', body, buttons: [{label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', default: true, action: () => {
    const c = cidrParse(cidr.value);
    if (!c) { cidr.classList.add('error'); toast('Bitte ein gültiges Netz eingeben, z. B. 192.168.1.0/24'); return false; }
    const text = cidrText(c);
    if (ipamData().subnets.some(s => s !== sub && cidrParse(s.cidr) && cidrText(cidrParse(s.cidr)) === text)) { toast(`${text} gibt es schon.`); return false; }
    const fields = {gateway: gw, dhcpFrom: dFrom, dhcpTo: dTo};
    for (const [k, el] of Object.entries(fields)) {
      if (!el.value.trim()) continue;
      const p = ipParse(el.value);
      if (!p || !netContains(c, p)) { el.classList.add('error'); toast(`${k === 'gateway' ? 'Gateway' : 'DHCP-Bereich'}: ${el.value.trim()} liegt nicht in ${text}.`); return false; }
      el.value = ipFormat(p.v, p.n);
    }
    if (!!dFrom.value.trim() !== !!dTo.value.trim() || (dFrom.value.trim() && ipParse(dFrom.value).n > ipParse(dTo.value).n)) { toast('DHCP-Bereich: bitte Anfang und Ende angeben (Anfang zuerst).'); return false; }
    const out = sub || {id: uid()};
    Object.assign(out, {cidr: text, name: name.value.trim(), description: desc.value.trim(), vlan: vlanSel.value, gateway: gw.value.trim(),
      dns: dns.value.trim(), domain: domain.value.trim(), location: loc.value.trim(), dhcpFrom: dFrom.value.trim(), dhcpTo: dTo.value.trim()});
    for (const k of Object.keys(out)) if (out[k] === '') delete out[k];
    if (!editing) ipamData().subnets.push(out);
    saveData();
    if (!c.exact) toast(`Als ${text} gespeichert`);
    if (tab) { if (!editing) tab.go({kind: 'net', id: out.id}); else tab.render(); }
  }}]});
}
function ipamAddressDialog(addr, tab, preset = {}, inNet = null) {
  const editing = !!addr;
  const d = Object.assign({ip: '', status: 'used', hostname: '', mac: '', description: '', conn: ''}, addr || preset);
  const ip = h('input', {value: d.ip, class: 'mono', spellcheck: false, placeholder: inNet ? ipFormat(inNet.c.v, inNet.c.first) : 'z. B. 192.168.1.20'});
  const status = selectEl(IPAM_STATUS, d.status || 'used', () => {});
  const hostname = h('input', {value: d.hostname || '', spellcheck: false, placeholder: 'z. B. nas'});
  const mac = h('input', {value: d.mac || '', class: 'mono', spellcheck: false, placeholder: 'aa:bb:cc:dd:ee:ff'});
  const desc = h('textarea', {rows: 2, value: d.description || '', placeholder: 'Optional, z. B. Gerät, Standort, Besitzer'});
  const connSel = h('select', {}, h('option', {value: ''}, '– automatisch (über Host) –'),
    ...connections().filter(c => !['shell', 'teamviewer'].includes(c.type)).sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map(c => h('option', {value: c.id, selected: c.id === d.conn}, `${c.name} · ${describe(c)}`)));
  const where = h('div', {class: 'small dim'});
  const upd = () => {
    const p = ipParse(ip.value), idx = ipamIndex(), x = p && netOfIp(idx, p);
    ip.classList.toggle('error', !!ip.value.trim() && !p);
    where.textContent = !ip.value.trim() ? ' ' : !p ? 'Keine gültige IP-Adresse' : x ? `Netz ${cidrText(x.c)}${x.s.name ? ' · ' + x.s.name : ''}` : 'Liegt in keinem Netz – bitte zuerst ein Netz anlegen';
  };
  ip.addEventListener('input', upd); upd();
  const next = inNet ? h('button', {onclick: () => { const n = nextFree(ipamIndex(), inNet); if (n !== null) { ip.value = ipFormat(inNet.c.v, n); upd(); } }}, 'Nächste freie') : null;
  const seen = (() => { const p = ipParse(d.ip); return p && IpamScan.seen.get(ipKey(p)); })();
  const conns = editing ? connsOfAddr(addr) : [];
  const body = h('div', {},
    group(null, null, row('IP-Adresse', null, ip, next), h('div', {class: 'row stack'}, where), row('Status', null, status), row('Hostname', null, hostname),
      row('MAC-Adresse', null, mac), h('div', {class: 'row stack'}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Beschreibung')), desc)),
    group('Verbindung', 'Ohne Auswahl gehören Verbindungen dazu, deren Host diese Adresse oder dieser Hostname ist.',
      row('Verknüpfen mit', null, connSel),
      conns.length ? row('Zugeordnet', conns.map(c => c.name).join(', '), h('button', {onclick: () => { m.close(); App.connect(conns[0]); }}, 'Verbinden')) : null),
    editing && (addr.lastSeen || seen) ? group('Scan', null,
      row('Zuletzt gesehen', addr.lastSeen ? new Date(addr.lastSeen).toLocaleString('de-DE') : '–'),
      seen ? row('Antwort', `${seen.via === 'ping' ? 'Ping' : 'TCP'} · ${seen.rtt} ms${seen.ports && seen.ports.length ? ' · Ports ' + seen.ports.join(', ') : ''}`) : null) : null);
  const buttons = [];
  if (editing) buttons.push({label: 'Freigeben', kind: 'destructive', action: async () => { await ipamDeleteAddr(addr, tab); }});
  buttons.push({label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', default: true, action: () => {
    const p = ipParse(ip.value);
    if (!p) { ip.classList.add('error'); toast('Bitte eine gültige IP-Adresse eingeben.'); return false; }
    const idx = ipamIndex();
    if (!netOfIp(idx, p)) { ip.classList.add('error'); toast('Diese Adresse liegt in keinem Netz. Bitte zuerst das Netz anlegen.'); return false; }
    const other = (idx.byKey.get(ipKey(p)) || []).filter(x => x.a !== addr);
    if (other.length) { ip.classList.add('error'); toast(`${ipFormat(p.v, p.n)} ist schon eingetragen${other[0].a.hostname ? ' (' + other[0].a.hostname + ')' : ''}.`); return false; }
    let m2 = mac.value.trim();
    if (m2) { const n = normMac(m2); if (!n) { mac.classList.add('error'); toast('MAC-Adresse: 12 Hex-Ziffern, z. B. aa:bb:cc:dd:ee:ff'); return false; } m2 = n; }
    const out = addr || {id: uid()};
    Object.assign(out, {ip: ipFormat(p.v, p.n), status: status.value, hostname: hostname.value.trim(), mac: m2, description: desc.value.trim(), conn: connSel.value});
    for (const k of ['hostname', 'mac', 'description', 'conn']) if (!out[k]) delete out[k];
    if (!editing) {
      const s = IpamScan.seen.get(ipKey(p));
      if (s) { out.lastSeen = new Date(s.at).toISOString(); if (s.ports && s.ports.length) out.ports = s.ports; }
      ipamData().addresses.push(out);
    }
    saveData(); if (tab) tab.render(); updateOverview();
  }});
  const m = openModal({title: editing ? 'Adresse bearbeiten' : 'Adresse eintragen', body, buttons});
}
function ipamVlanDialog(vlan, tab, onCreated = null) {
  const editing = !!vlan;
  const used = new Set(ipamData().vlans.filter(v => v !== vlan).map(v => +v.vid));
  let free = 10; while (used.has(free)) free += 10;
  const vid = h('input', {type: 'number', min: 1, max: 4094, value: vlan ? vlan.vid : free, style: {maxWidth: '110px'}});
  const name = h('input', {value: vlan ? vlan.name || '' : '', placeholder: 'z. B. IoT, Gäste, Server'});
  const desc = h('input', {value: vlan ? vlan.description || '' : '', placeholder: 'Optional'});
  openModal({title: editing ? 'VLAN bearbeiten' : 'Neues VLAN', alert: true,
    body: h('div', {}, group(null, null, row('VLAN-ID', '1 – 4094', vid), row('Name', null, name), row('Beschreibung', null, desc))),
    buttons: [{label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', default: true, action: () => {
      const n = +vid.value;
      if (!Number.isInteger(n) || n < 1 || n > 4094) { vid.classList.add('error'); toast('VLAN-ID von 1 bis 4094'); return false; }
      if (used.has(n)) { vid.classList.add('error'); toast(`VLAN ${n} gibt es schon.`); return false; }
      const out = vlan || {id: uid()};
      Object.assign(out, {vid: n, name: name.value.trim(), description: desc.value.trim()});
      if (!out.description) delete out.description;
      if (!editing) ipamData().vlans.push(out);
      saveData(); if (tab) tab.render(); if (onCreated) onCreated(out);
    }}]});
}
function ipamSplitDialog(x, tab) {
  const max = Math.min(x.c.bits, x.c.prefix + 8);
  if (x.c.prefix >= x.c.bits) return toast('Ein einzelnes Netz /' + x.c.bits + ' lässt sich nicht aufteilen.');
  const opts = [];
  for (let p = x.c.prefix + 1; p <= max; p++) opts.push([String(p), `/${p} · ${2 ** (p - x.c.prefix)} Netze à ${bigFmt(1n << BigInt(x.c.bits - p))} Adressen`]);
  const sel = selectEl(opts, String(Math.min(max, x.c.prefix + (x.c.v === 4 ? 2 : 8))), () => {});
  openModal({title: `${cidrText(x.c)} aufteilen`, alert: true,
    body: h('div', {}, h('p', {}, 'Legt gleich große Unternetze an. Bereits vorhandene werden übersprungen, Adressen bleiben, wo sie sind (sie gehören dann zum passenden Unternetz).'), sel),
    buttons: [{label: 'Abbrechen'}, {label: 'Aufteilen', kind: 'suggested', default: true, action: () => {
      const p = +sel.value, step = 1n << BigInt(x.c.bits - p);
      const exist = new Set(ipamData().subnets.map(s => { const c = cidrParse(s.cidr); return c ? cidrText(c) : s.cidr; }));
      let n = 0, i = 0;
      for (let net = x.c.net; net <= x.c.last; net += step, i++) {
        const t = ipFormat(x.c.v, net) + '/' + p;
        if (exist.has(t)) continue;
        ipamData().subnets.push({id: uid(), cidr: t, name: x.s.name ? `${x.s.name} ${i + 1}` : '', vlan: x.s.vlan || undefined});
        n++;
      }
      saveData(); tab.render(); toast(`${n} Unternetz(e) angelegt`);
    }}]});
}
async function ipamDeleteNet(x, tab) {
  const idx = ipamIndex();
  const own = idx.addrs.filter(a => a.net === x);
  const parent = x.parent;
  const keep = parent ? `Die ${own.length} Adressen darin gehören dann zu ${cidrText(parent.c)}.` : own.length ? `Die ${own.length} Adressen darin liegen dann in keinem Netz mehr.` : '';
  const delAddrs = h('input', {type: 'checkbox', checked: !parent && own.length > 0});
  const ok = await new Promise(res => openModal({title: `${x.s.name || cidrText(x.c)} löschen?`, alert: true, onClose: r => res(!!r),
    body: h('div', {}, h('p', {}, `Das Netz ${cidrText(x.c)} wird entfernt. Unternetze bleiben erhalten. ${keep}`),
      own.length ? h('label', {class: 'check'}, delAddrs, ` Die ${own.length} Adresseinträge ebenfalls löschen`) : null),
    buttons: [{label: 'Abbrechen', value: false}, {label: 'Löschen', kind: 'destructive', value: true}]}));
  if (!ok) return;
  const d = ipamData();
  d.subnets = d.subnets.filter(s => s !== x.s);
  if (own.length && delAddrs.checked) { const gone = new Set(own.map(a => a.a)); d.addresses = d.addresses.filter(a => !gone.has(a)); }
  saveData(); tab.go(parent ? {kind: 'net', id: parent.s.id} : {kind: 'home'});
}
async function ipamDeleteAddr(a, tab) {
  if (!await confirmBox(`${a.ip} freigeben?`, `Der Eintrag${a.hostname ? ' „' + a.hostname + '“' : ''} wird gelöscht; die Adresse ist danach wieder frei.`, 'Freigeben', true)) return false;
  const d = ipamData(); d.addresses = d.addresses.filter(x => x !== a);
  saveData(); if (tab) tab.render(); updateOverview();
}
async function ipamDeleteVlan(v, tab) {
  const nets = ipamData().subnets.filter(s => s.vlan === v.id);
  if (!await confirmBox(`VLAN ${v.vid} löschen?`, nets.length ? `${nets.length} Netz(e) verlieren die Zuordnung zu diesem VLAN.` : 'Das VLAN wird entfernt.', 'Löschen', true)) return;
  const d = ipamData(); d.vlans = d.vlans.filter(x => x !== v);
  for (const s of nets) delete s.vlan;
  saveData(); tab.render();
}

// ---------- CSV ----------
const IPAM_CSV_COLS = ['ip', 'status', 'hostname', 'mac', 'description', 'subnet', 'vlan', 'connection', 'lastSeen'];
function csvCell(v) { v = v === undefined || v === null ? '' : String(v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
async function ipamExportCsv(x) {
  const idx = ipamIndex();
  const list = x ? idx.addrs.filter(a => netContains(x.c, a.p)) : idx.addrs;
  const lines = [IPAM_CSV_COLS.join(';')];
  for (const a of list) {
    const v = a.net && vlanById(a.net.s.vlan), c = connsOfAddr(a.a)[0];
    lines.push([a.a.ip, a.a.status || 'used', a.a.hostname, a.a.mac, a.a.description, a.net ? cidrText(a.net.c) : '', v ? v.vid : '', c ? c.name : '', a.a.lastSeen || ''].map(csvCell).join(';'));
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const f = await dlg.save({defaultPath: `ipam-${x ? cidrText(x.c).replace(/[/:]/g, '_') : 'alle'}-${stamp}.csv`, filters: [{name: 'CSV', extensions: ['csv']}]});
  if (!f) return;
  try { await invoke('write_text_file', {path: f, text: '﻿' + lines.join('\r\n') + '\r\n'}); toast(`${list.length} Adressen exportiert`); }
  catch (e) { alertBox('Export fehlgeschlagen', String(e)); }
}
function csvParse(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : (first.includes(',') ? ',' : '\t');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
async function ipamImportCsv(tab) {
  const f = await dlg.open({multiple: false, filters: [{name: 'CSV', extensions: ['csv', 'txt']}]});
  if (!f) return;
  let rows;
  try { rows = csvParse(await invoke('read_text_file', {path: f})); } catch (e) { return alertBox('Import fehlgeschlagen', String(e)); }
  if (!rows.length) return toast('Die Datei ist leer.');
  // Spalten an der Kopfzeile erkennen (deutsch/englisch); ohne Kopfzeile: IP, Hostname, MAC, Beschreibung
  const alias = {ip: ['ip', 'ip-adresse', 'ipadresse', 'adresse', 'address', 'ip address', 'ipaddress'], hostname: ['hostname', 'host', 'name', 'dns', 'dns name'],
    mac: ['mac', 'mac-adresse', 'macadresse', 'mac address'], description: ['description', 'beschreibung', 'notiz', 'note', 'kommentar', 'comment'], status: ['status', 'state', 'zustand']};
  const head = rows[0].map(c => c.trim().toLowerCase());
  const col = {};
  for (const [k, names] of Object.entries(alias)) { const i = head.findIndex(c => names.includes(c)); if (i >= 0) col[k] = i; }
  let data = rows;
  if (col.ip !== undefined) data = rows.slice(1); else Object.assign(col, {ip: 0, hostname: 1, mac: 2, description: 3});
  const statusOf = s => { s = (s || '').trim().toLowerCase(); return IPAM_STATUS.find(([k, l]) => k === s || l.toLowerCase() === s || l.toLowerCase().startsWith(s) && s.length > 2)?.[0] || 'used'; };
  const idx = ipamIndex();
  const items = [], bad = [], dup = [], noNet = new Map();
  const seen = new Set(idx.addrs.map(x => x.key));
  for (const r of data) {
    const p = ipParse((r[col.ip] || '').trim());
    if (!p) { bad.push(r[col.ip]); continue; }
    const k = ipKey(p);
    const a = {id: uid(), ip: ipFormat(p.v, p.n), status: col.status !== undefined ? statusOf(r[col.status]) : 'used'};
    const hn = col.hostname !== undefined && (r[col.hostname] || '').trim(); if (hn) a.hostname = hn;
    const mac = col.mac !== undefined && normMac(r[col.mac]); if (mac) a.mac = mac;
    const ds = col.description !== undefined && (r[col.description] || '').trim(); if (ds) a.description = ds;
    if (seen.has(k)) { dup.push(a); continue; }
    seen.add(k);
    if (!netOfIp(idx, p)) noNet.set(defaultNetFor(p), (noNet.get(defaultNetFor(p)) || 0) + 1);
    items.push(a);
  }
  const mkNets = h('input', {type: 'checkbox', checked: true});
  const upd = h('input', {type: 'checkbox', checked: true});
  const ok = await new Promise(res => openModal({title: 'Adressen importieren', alert: true, onClose: r => res(!!r),
    body: h('div', {}, h('p', {}, `${items.length} neue Adressen` + (dup.length ? `, ${dup.length} schon vorhanden` : '') + (bad.length ? `, ${bad.length} Zeilen ohne gültige IP (übersprungen)` : '') + '.'),
      noNet.size ? h('label', {class: 'check'}, mkNets, ` Fehlende Netze anlegen: ${[...noNet.keys()].join(', ')}`) : null,
      dup.length ? h('label', {class: 'check'}, upd, ' Vorhandene Einträge ergänzen (leere Felder füllen)') : null),
    buttons: [{label: 'Abbrechen', value: false}, {label: 'Importieren', kind: 'suggested', default: true, value: true}]}));
  if (!ok) return;
  const d = ipamData();
  if (noNet.size && mkNets.checked) for (const c of noNet.keys()) d.subnets.push({id: uid(), cidr: c, name: ''});
  const idx2 = ipamIndex();
  let n = 0, skipped = 0;
  for (const a of items) { if (!netOfIp(idx2, ipParse(a.ip))) { skipped++; continue; } d.addresses.push(a); n++; }
  let merged = 0;
  if (dup.length && upd.checked) for (const a of dup) {
    const cur = (idx2.byKey.get(ipKey(ipParse(a.ip))) || [])[0]; if (!cur) continue;
    for (const k of ['hostname', 'mac', 'description']) if (a[k] && !cur.a[k]) { cur.a[k] = a[k]; merged++; }
  }
  saveData(); tab.render();
  toast(`${n} Adressen importiert` + (merged ? `, ${merged} Felder ergänzt` : '') + (skipped ? `, ${skipped} ohne Netz übersprungen` : ''), 5000);
}

// ---------- Einstellungsseite ----------
function ipamSettingsPage(rerender, closePrefs) {
  const ports = h('input', {value: S.settings.ipamPorts || '', placeholder: '22, 53, 80, 443, 445, 3389, 5900, 8006, 8080, 8443', class: 'mono',
    onchange: () => setSetting('ipamPorts', ports.value.trim())});
  const timeout = h('input', {type: 'number', min: 100, max: 5000, step: 100, value: S.settings.ipamTimeout || 700, style: {maxWidth: '100px'},
    onchange: () => { const v = Math.max(100, Math.min(5000, +timeout.value || 700)); timeout.value = v; setSetting('ipamTimeout', v); }});
  const d = S.data.ipam || {};
  const rows = [
    row('Scan: Ports', 'Ein Rechner gilt als erreichbar, wenn einer dieser Ports antwortet – auch mit einer Ablehnung. Leer = Vorgabe.', ports),
    row('Scan: Wartezeit je Port', 'Millisekunden', h('span', {style: {display: 'inline-flex', alignItems: 'center', gap: '6px'}}, timeout, h('span', {class: 'dim small'}, 'ms'))),
    row('Scan: zusätzlich anpingen', 'Für Geräte ohne offene oder ablehnende Ports (über das ping des Systems)', switchEl(S.settings.ipamPing !== false, v => setSetting('ipamPing', v))),
    row('Scan: Namen auflösen', 'Hostnamen per DNS/mDNS des Systems nachschlagen', switchEl(S.settings.ipamResolve !== false, v => setSetting('ipamResolve', v))),
    row('Gefundene Adressen automatisch eintragen', 'Sonst erscheinen sie nach dem Scan grün umrandet und lassen sich einzeln oder alle übernehmen', switchEl(!!S.settings.ipamAutoAdd, v => setSetting('ipamAutoAdd', v))),
  ];
  return h('div', {},
    group('IPAM', 'Adressverwaltung für Netze, VLANs und IP-Adressen – erreichbar über das Symbol in der Plugin-Leiste (Strg+Umschalt+I).',
      h('div', {class: 'row clickable', onclick: () => { closePrefs(); Ipam.open(); }},
        h('div', {class: 'label'}, h('div', {class: 't'}, 'IPAM öffnen'),
          h('div', {class: 's'}, `${(d.subnets || []).length} Netze · ${(d.addresses || []).length} Adressen · ${(d.vlans || []).length} VLANs`)), ico('next'))),
    group('Scan und Vorgaben', null, ...rows));
}

// ---------- Verbindungen: Übersicht und Kontextmenü ----------
// Hinweis in der Übersicht einer Verbindung: zugehöriger IPAM-Eintrag (Klick: im IPAM zeigen)
function ipamChip(conn) {
  if (!ipamOn() || ['shell', 'teamviewer'].includes(conn.type)) return null;
  const list = addrsOfConn(conn);
  if (!list.length) return null;
  const idx = ipamIndex(), a = list[0], p = ipParse(a.ip), x = p && netOfIp(idx, p), v = x && vlanById(x.s.vlan);
  const parts = [a.ip, x ? (x.s.name || cidrText(x.c)) : null, v ? 'VLAN ' + v.vid : null, a.mac || null].filter(Boolean);
  return h('button', {class: 'login-chip ipam-chip', title: 'Im IPAM zeigen', onclick: () => Ipam.reveal(a.ip)}, ico('network'), h('span', {}, 'IPAM: ' + parts.join(' · ')));
}
function ipamTreeItems(n) {
  if (!ipamOn() || n.type === 'folder' || ['shell', 'teamviewer'].includes(n.type)) return [];
  const list = addrsOfConn(n);
  if (list.length) return [{label: 'Im IPAM zeigen', icon: 'network', action: () => Ipam.reveal(list[0].ip)}];
  const ip = connHostIps(n)[0];
  if (!ip) return [];
  return [{label: `${ip} im IPAM eintragen …`, icon: 'network', action: () => {
    const p = ipParse(ip), x = netOfIp(ipamIndex(), p);
    const t = Ipam.open(x ? {kind: 'net', id: x.s.id} : null);
    if (x) ipamAddressDialog(null, t, {ip, hostname: n.name, conn: n.id});
    else ipamSubnetDialog(null, t, {cidr: defaultNetFor(p)});
  }}];
}
