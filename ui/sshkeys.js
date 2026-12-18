'use strict';
// Plugin „SSH-Schlüssel“: Schlüsselverwaltung unter Einstellungen › SSH-Schlüssel.
// Bibliothek: S.data.sshKeys = [{id, name, type, label, bits, fingerprint, public, comment, encrypted, weak, created}]
// (reist mit Export und Sync-Datei), der private Schlüssel im Speicher für Zugangsdaten unter „key:lib:<id>“
// (eigener Tresor bzw. Schlüsselbund des Systems). Verbindungen verweisen mit keyMode 'library' und keyRef
// darauf; angemeldet wird im Programmkern – das klappt auch, wenn das Plugin wieder entfernt wurde.
// Außerdem: Schlüsseldateien in ~/.ssh, eingebettete Schlüssel (Verbindungen, Zugänge), Schlüssel der
// SSH-Agenten und die bekannten Hosts (~/.ssh/known_hosts).

const SSHKEY_TYPES = [['ed25519', 'Ed25519 (empfohlen)'], ['ecdsa-p256', 'ECDSA P-256'], ['ecdsa-p384', 'ECDSA P-384'],
  ['ecdsa-p521', 'ECDSA P-521'], ['rsa-4096', 'RSA 4096'], ['rsa-3072', 'RSA 3072'], ['rsa-2048', 'RSA 2048 (nur für ältere Server)']];
// Typ aus der ersten Spalte eines öffentlichen Schlüssels (Agent-Schlüssel kommen ohne Angaben)
const SSHKEY_LABELS = {'ssh-ed25519': 'Ed25519', 'ssh-rsa': 'RSA', 'ssh-dss': 'DSA', 'ecdsa-sha2-nistp256': 'ECDSA P-256',
  'ecdsa-sha2-nistp384': 'ECDSA P-384', 'ecdsa-sha2-nistp521': 'ECDSA P-521', 'sk-ssh-ed25519@openssh.com': 'Ed25519-SK',
  'sk-ecdsa-sha2-nistp256@openssh.com': 'ECDSA-SK'};
function sshKeyTypeLabel(pub) { const t = String(pub || '').split(' ')[0]; return SSHKEY_LABELS[t] || t || 'Schlüssel'; }

// Kommentar im öffentlichen Schlüssel: nur unkritische Zeichen (landet in authorized_keys)
function sshKeyComment(s) { return String(s || '').trim().replace(/[^\w.@-]+/g, '_').slice(0, 64) || 'c-connect'; }
function sshKeyMeta(id, name, info) {
  const m = {id, name, type: info.type, label: info.label, fingerprint: info.fingerprint, public: info.public, created: new Date().toISOString()};
  if (info.bits) m.bits = info.bits;
  if (info.comment) m.comment = info.comment;
  if (info.encrypted) m.encrypted = true;
  if (info.weak) m.weak = true;
  return m;
}
// Dateiname zum Speichern: id_ed25519_server-rz
function sshKeyFileName(k) {
  const t = String(k.type || '').replace(/^ssh-/, '').replace(/^ecdsa-sha2-nistp/, 'ecdsa');
  const slug = String(k.name || '').toLowerCase().normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `id_${t || 'key'}${slug ? '_' + slug : ''}`;
}
function baseName(p) { return String(p || '').split(/[\\/]/).pop(); }

// SSH- und SFTP-Verbindungen in Baumreihenfolge mit Ordnerpfad (für Zuweisen und Übertragen)
function sshKeyHosts() {
  const out = [];
  (function rec(folder, path) {
    for (const c of folder.children || []) {
      if (c.type === 'folder') rec(c, [...path, c.name]);
      else if (['ssh', 'sftp'].includes(c.type)) out.push({node: c, path: path.join(' › ')});
    }
  })(S.data, []);
  return out;
}
// Wie sich eine Verbindung anmeldet (für die Listen); locked = Schlüssel kommt aus einem Zugang (hat Vorrang)
function sshKeyUseOf(n) {
  const e = effectiveCred(n);
  if (e && e.cred.hasKey) return {kind: 'cred', locked: true, text: `Schlüssel aus Zugang „${e.cred.name}“`};
  const m = n.keyMode || (n.key ? 'file' : 'none');
  if (m === 'library') { const k = sshKeyById(n.keyRef); return {kind: 'library', text: k ? `Schlüssel „${k.name}“` : 'Schlüssel fehlt'}; }
  if (m === 'file') return {kind: 'file', text: n.key || 'Schlüsseldatei'};
  if (m === 'embedded') return {kind: 'embedded', text: 'eingebetteter Schlüssel'};
  if (m === 'bitwarden') return {kind: 'bitwarden', text: 'Bitwarden-Agent'};
  return {kind: 'none', text: 'Agent bzw. Passwort'};
}
function sshKeyUnassign(n) { n.keyMode = 'none'; delete n.keyRef; delete n.key; }
// Pfade vergleichen (~, Schrägstriche, unter Windows ohne Groß-/Kleinschreibung)
function sshKeySamePath(a, b) {
  const norm = p => {
    let s = String(p || '').trim();
    if (SshKeys.home && /^~(?=[\\/]|$)/.test(s)) s = SshKeys.home + s.slice(1);
    s = s.replace(/\\/g, '/');
    return S.platform === 'windows' ? s.toLowerCase() : s;
  };
  return !!a && !!b && norm(a) === norm(b);
}
// Pfad für die Verbindung: im Benutzerordner mit ~ (bleibt auf anderen Rechnern gültig)
function sshKeyDisplayPath(p) {
  const home = SshKeys.home ? SshKeys.home.replace(/\\/g, '/') : null, s = String(p || '').replace(/\\/g, '/');
  return home && s.startsWith(home + '/') ? '~' + s.slice(home.length) : p;
}

const SshKeys = {
  dir: null, home: null,   // aus sshkey_scan
  byFingerprint(fp) { return fp ? sshKeys().find(k => k.fingerprint === fp) || null : null; },
  users(id) { return connections().filter(n => ['ssh', 'sftp'].includes(n.type) && n.keyMode === 'library' && n.keyRef === id); },
  async add(meta) {
    S.data.sshKeys = [...sshKeys(), meta].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    await this.save();
    return meta;
  },
  async save() { await saveData(); Plugins.refreshBar(); updateOverview(); },
  saveSoon() { clearTimeout(this.saveT); this.saveT = setTimeout(() => this.save(), 300); },
  async copyPublic(pub) { if (pub && await copyText(pub)) toast('Öffentlicher Schlüssel kopiert', 2500); },

  async remove(k) {
    const users = this.users(k.id);
    const txt = (users.length
      ? `${users.length} Verbindung${users.length === 1 ? '' : 'en'} nutz${users.length === 1 ? 't' : 'en'} ihn (${users.slice(0, 4).map(u => '„' + u.name + '“').join(', ')}${users.length > 4 ? ' …' : ''}) und meld${users.length === 1 ? 'et' : 'en'} sich danach über Agent bzw. Passwort an.`
      : 'Keine Verbindung nutzt diesen Schlüssel.') +
      '\n\nDer private Schlüssel wird aus dem Speicher für Zugangsdaten gelöscht. Auf Servern eingetragene öffentliche Schlüssel bleiben dort stehen.';
    if (!await confirmBox(`Schlüssel „${k.name}“ löschen?`, txt, 'Löschen', true)) return false;
    try { await withUnlock(() => invoke('secret_clear', {id: 'key:lib:' + k.id})); }
    catch (e) { alertBox('Löschen fehlgeschlagen', String(e)); return false; }
    for (const n of users) sshKeyUnassign(n);
    S.data.sshKeys = sshKeys().filter(x => x.id !== k.id);
    if (!S.data.sshKeys.length) delete S.data.sshKeys;
    await this.save();
    toast(`Schlüssel „${k.name}“ gelöscht`, 2500);
    return true;
  },

  // Als Datei speichern (privat, Rechte 600) samt .pub; optional mit Passphrase für die Datei
  async exportKey(k) {
    const pp = h('input', {type: 'password', placeholder: 'Optional'});
    const pp2 = h('input', {type: 'password', placeholder: 'Wiederholen'});
    const body = group(null, k.encrypted
      ? 'Der Schlüssel hat eine Passphrase und wird mit ihr gespeichert. Daneben entsteht die Datei mit dem öffentlichen Schlüssel (.pub).'
      : 'Speichert den privaten Schlüssel (nur für dich lesbar) und daneben den öffentlichen (.pub). Mit Passphrase ist die Datei zusätzlich geschützt – empfohlen, wenn sie den Rechner verlässt.',
      ...(k.encrypted ? [] : [row('Passphrase für die Datei', null, pp), row('Wiederholen', null, pp2)]));
    const pass = await new Promise(res => openModal({title: `„${k.name}“ als Datei speichern`, cls: 'mid', body, onClose: r => res(r ?? null),
      buttons: [{label: 'Abbrechen', value: null}, {label: 'Speichern unter …', kind: 'suggested', default: true, action: () => {
        if (pp.value !== pp2.value) { pp2.classList.add('error'); toast('Die Passphrasen stimmen nicht überein'); return false; }
        return pp.value;
      }}]}));
    if (pass === null) return;
    const f = await dlg.save({defaultPath: `${this.dir || '~/.ssh'}/${sshKeyFileName(k)}`});
    if (!f) return;
    try {
      await withUnlock(() => invoke('key_export', {id: 'lib:' + k.id, path: f, passphrase: pass || null}));
      toast(shownPath(f) ? 'Gespeichert: ' + f : 'Gespeichert', 4000);
    } catch (e) { alertBox('Speichern fehlgeschlagen', String(e)); }
  },

  // Passphrase setzen, ändern oder entfernen
  async passphrase(k) {
    const old = h('input', {type: 'password', placeholder: 'Bisherige Passphrase'});
    const pp = h('input', {type: 'password', placeholder: k.encrypted ? 'Leer = Passphrase entfernen' : 'Neue Passphrase'});
    const pp2 = h('input', {type: 'password', placeholder: 'Wiederholen'});
    const body = group(null, k.encrypted
      ? 'Ohne Passphrase schützt nur der Speicher für Zugangsdaten den Schlüssel, C-Connect fragt beim Verbinden nicht mehr nach.'
      : 'Mit Passphrase fragt C-Connect bei jeder Verbindung mit diesem Schlüssel danach.',
      k.encrypted ? row('Bisherige Passphrase', null, old) : null, row('Neue Passphrase', null, pp), row('Wiederholen', null, pp2));
    return new Promise(res => openModal({title: k.encrypted ? 'Passphrase ändern' : 'Passphrase festlegen', cls: 'mid', body, onClose: r => res(!!r),
      buttons: [{label: 'Abbrechen', value: false}, {label: 'Übernehmen', kind: 'suggested', default: true, action: async () => {
        if (pp.value !== pp2.value) { pp2.classList.add('error'); toast('Die Passphrasen stimmen nicht überein'); return false; }
        if (!k.encrypted && !pp.value) { pp.classList.add('error'); toast('Bitte eine Passphrase eingeben'); return false; }
        try {
          const info = await withUnlock(() => invoke('sshkey_passphrase', {id: k.id, name: k.name, old: old.value || null, new: pp.value || null}));
          if (info.encrypted) k.encrypted = true; else delete k.encrypted;
          await this.save();
          toast(info.encrypted ? 'Passphrase gesetzt' : 'Passphrase entfernt', 2500);
          return true;
        } catch (e) {
          const s = String(e);
          if (s.includes('KEY_PASSPHRASE') || s.includes('falsch')) { old.classList.add('error'); toast('Die bisherige Passphrase ist falsch'); }
          else alertBox('Nicht geändert', s);
          return false;
        }
      }}]}));
  },

  // Host-Schlüssel einer Verbindung aus known_hosts entfernen (Kontextmenü im Baum)
  async forgetHost(n) {
    const port = +n.port || DEFAULT_PORTS[n.type] || 22;
    let r;
    try { r = await invoke('known_hosts_list', {host: n.host, port}); } catch (e) { alertBox('known_hosts nicht lesbar', String(e)); return; }
    const hits = r.entries.filter(e => e.match);
    const name = port === 22 ? n.host : `${n.host}:${port}`;
    if (!hits.length) { toast(`Für ${name} ist kein Host-Schlüssel gespeichert.`, 3500); return; }
    if (!await confirmBox(`Host-Schlüssel von ${name} vergessen?`,
      `${hits.length === 1 ? 'Ein Eintrag' : hits.length + ' Einträge'} (${hits.map(e => e.label || e.type).join(', ')}) in ${r.path} werden entfernt.\n\n` +
      'Beim nächsten Verbinden fragt C-Connect den Host-Schlüssel neu ab – vergleiche den Fingerabdruck dann mit dem des Servers. Nötig, wenn der Server neu aufgesetzt wurde.',
      'Vergessen', true)) return;
    try {
      await invoke('known_hosts_remove', {entries: hits.map(e => [e.line, e.text])});
      toast(`Host-Schlüssel von ${name} entfernt`, 3000);
    } catch (e) { alertBox('Nicht entfernt', String(e)); }
  },
};

// ---------- Dialoge ----------
// Neuen Schlüssel erzeugen; Ergebnis: Eintrag der Bibliothek oder null
function sshKeyNewDialog({name = ''} = {}) {
  const nm = h('input', {value: name, placeholder: 'z. B. „Server Rechenzentrum“'});
  const type = selectEl(SSHKEY_TYPES, 'ed25519', () => {});
  const cm = h('input', {placeholder: 'Leer = Name des Schlüssels', spellcheck: false});
  const pp = h('input', {type: 'password', placeholder: 'Optional'});
  const pp2 = h('input', {type: 'password', placeholder: 'Wiederholen'});
  const body = h('div', {},
    group(null, 'Der private Schlüssel bleibt in C-Connect (im Speicher für Zugangsdaten) und reist nur verschlüsselt mit Export und Sync-Datei. Auf den Server kommt nur der öffentliche Schlüssel.',
      row('Name', null, nm),
      row('Typ', 'Ed25519 ist kurz, schnell und sicher; RSA nur für Server, die Ed25519 nicht kennen', type),
      row('Kommentar', 'Steht am Ende des öffentlichen Schlüssels, z. B. in authorized_keys', cm)),
    group('Passphrase (optional)', 'Ohne Passphrase schützt der Speicher für Zugangsdaten den Schlüssel. Mit Passphrase fragt C-Connect bei jeder Verbindung danach.',
      row('Passphrase', null, pp), row('Wiederholen', null, pp2)));
  let busy = false;
  return new Promise(res => openModal({title: 'Neuer SSH-Schlüssel', cls: 'mid', body, onClose: r => res(r || null),
    buttons: [{label: 'Abbrechen', value: null}, {label: 'Erzeugen', kind: 'suggested', default: true, action: async () => {
      if (busy) return false;
      const n = nm.value.trim();
      if (!n) { nm.classList.add('error'); toast('Bitte einen Namen eingeben'); return false; }
      if (pp.value !== pp2.value) { pp2.classList.add('error'); toast('Die Passphrasen stimmen nicht überein'); return false; }
      const id = uid();
      busy = true;
      const wait = type.value.startsWith('rsa') ? toast('RSA-Schlüssel wird erzeugt – das kann einige Sekunden dauern …', 120000) : null;
      try {
        let info = await withUnlock(() => invoke('sshkey_generate', {id, name: n, algo: type.value, comment: sshKeyComment(cm.value.trim() || n)}));
        if (pp.value) info = await withUnlock(() => invoke('sshkey_passphrase', {id, name: n, old: null, new: pp.value}));
        const meta = await SshKeys.add(sshKeyMeta(id, n, info));
        toast(`Schlüssel „${n}“ erzeugt`, 2500);
        return meta;
      } catch (e) { alertBox('Schlüssel nicht erzeugt', String(e)); return false; }
      finally { busy = false; if (wait) wait.remove(); }
    }}]}));
}

// Passphrase eines verschlüsselten Schlüssels beim Übernehmen; null = abgebrochen
function sshKeyPassphraseBox(name, wrong) {
  const pp = h('input', {type: 'password', placeholder: 'Passphrase'});
  const keep = h('input', {type: 'checkbox'});
  const body = h('div', {style: {display: 'grid', gap: '10px'}},
    h('p', {}, wrong ? 'Die Passphrase ist falsch. Bitte erneut eingeben.' : `„${name}“ ist mit einer Passphrase geschützt.`), pp,
    h('label', {class: 'check'}, keep, 'Passphrase behalten – C-Connect fragt bei jeder Verbindung danach'),
    h('p', {class: 'dim small'}, 'Sonst liegt der Schlüssel ohne eigene Passphrase im Speicher für Zugangsdaten (der selbst verschlüsselt ist).'));
  return new Promise(res => openModal({title: 'Passphrase', alert: true, body, onClose: r => res(r || null),
    buttons: [{label: 'Abbrechen', value: null}, {label: 'Übernehmen', kind: 'suggested', default: true, action: () => {
      if (!pp.value && !keep.checked) { pp.classList.add('error'); return false; }
      return {passphrase: pp.value || null, keep: keep.checked};
    }}]}));
}

// Übernehmen mit Rückfrage nach der Passphrase; Ergebnis: Eintrag der Bibliothek oder null
async function sshKeyImportRun({name, path = null, text = null}) {
  const id = uid();
  let passphrase = null, keep = false, asked = false;
  for (;;) {
    try {
      const info = await withUnlock(() => invoke('sshkey_import', {id, name, path, text, passphrase, keep}));
      const dup = SshKeys.byFingerprint(info.fingerprint);
      if (dup) {
        await invoke('secret_clear', {id: 'key:lib:' + id}).catch(() => {});
        toast(`Dieser Schlüssel ist schon in der Bibliothek: „${dup.name}“`, 4000);
        return dup;
      }
      const meta = await SshKeys.add(sshKeyMeta(id, name, info));
      toast(`Schlüssel „${name}“ übernommen`, 2500);
      return meta;
    } catch (e) {
      const s = String(e);
      if (s.includes('KEY_PASSPHRASE') || (asked && s.includes('Passphrase ist falsch'))) {
        const r = await sshKeyPassphraseBox(name, asked && !!passphrase);
        if (!r) return null;
        ({passphrase, keep} = r); asked = true;
        continue;
      }
      alertBox('Schlüssel nicht übernommen', s);
      return null;
    }
  }
}

// Vorhandenen Schlüssel übernehmen: Datei oder eingefügter Text
function sshKeyImportDialog({path = null} = {}) {
  let file = path;
  const nm = h('input', {value: path ? baseName(path) : '', placeholder: 'Name in der Bibliothek'});
  const fileInfo = h('span', {class: 'dim small sk-file'}, path || 'Keine Datei gewählt');
  const ta = h('textarea', {rows: 6, class: 'mono', spellcheck: false, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----\n…\n-----END OPENSSH PRIVATE KEY-----'});
  const pick = h('button', {onclick: async () => {
    const f = await dlg.open({multiple: false, defaultPath: SshKeys.dir || '~/.ssh'});
    if (!f) return;
    file = f; fileInfo.textContent = f; ta.value = '';
    if (!nm.value.trim()) nm.value = baseName(f);
  }}, 'Datei wählen …');
  ta.addEventListener('input', () => { if (ta.value.trim()) { file = null; fileInfo.textContent = 'Eingefügter Schlüssel'; } });
  const body = group(null, 'Privaten Schlüssel aus einer Datei übernehmen oder hier einfügen (OpenSSH, PEM oder PKCS#8). Die Datei bleibt, wie sie ist.',
    row('Name', null, nm), row('Datei', null, fileInfo, pick),
    h('div', {class: 'row stack'}, h('div', {class: 'dim small'}, 'oder Schlüssel einfügen'), ta));
  return new Promise(res => openModal({title: 'SSH-Schlüssel importieren', cls: 'mid', body, onClose: r => res(r || null),
    buttons: [{label: 'Abbrechen', value: null}, {label: 'Übernehmen', kind: 'suggested', default: true, action: async () => {
      if (!file && !ta.value.trim()) { toast('Bitte eine Datei wählen oder einen Schlüssel einfügen'); return false; }
      const n = nm.value.trim() || (file ? baseName(file) : 'Importierter Schlüssel');
      return (await sshKeyImportRun({name: n, path: file, text: file ? null : ta.value})) || false;
    }}]}));
}

// Öffentlichen Schlüssel auf Server übertragen (wie ssh-copy-id), nacheinander.
// assign = {label, apply(n)}: Verbindungen danach mit diesem Schlüssel anmelden (optional)
async function sshKeyPushTo(node, pub) {
  const conn = effConn(node);
  const tab = {id: 'push-' + uid().slice(0, 12), conn: {name: node.name}};
  const ch = new Channel();
  ch.onmessage = ev => { handlePrompt(tab, ev); };
  return withUnlock(() => invoke('key_push', {tab: tab.id, conn, password: null, publicKey: pub, keyFile: null, events: freshChannel(ch)}));
}
async function sshKeyPushDialog(pub, {name, assign = null, preselect = []} = {}) {
  const hosts = sshKeyHosts();
  if (!hosts.length) { alertBox('Keine SSH-Verbindungen', 'Lege zuerst eine SSH- oder SFTP-Verbindung an.'); return false; }
  const chosen = new Set(preselect);
  const filter = h('input', {type: 'search', placeholder: 'Verbindungen filtern …', oninput: () => render()});
  const listEl = h('div', {class: 'cmd-hosts sk-hosts-pick'});
  const assignCb = assign ? h('input', {type: 'checkbox', checked: true}) : null;
  const match = x => { const q = filter.value.trim().toLowerCase(); return !q || `${x.node.name} ${x.node.host} ${x.node.user || ''} ${x.path}`.toLowerCase().includes(q); };
  function render() {
    clear(listEl);
    const shown = hosts.filter(match);
    if (!shown.length) listEl.append(h('div', {class: 'dim small'}, 'Keine Treffer'));
    for (const x of shown) {
      const cb = h('input', {type: 'checkbox', checked: chosen.has(x.node), onchange: () => { cb.checked ? chosen.add(x.node) : chosen.delete(x.node); }});
      listEl.append(h('label', {class: 'check'}, cb, h('span', {class: 'n'}, x.node.name),
        h('span', {class: 'dim small'}, `${x.node.user ? x.node.user + '@' : ''}${x.node.host}${x.path ? ' · ' + x.path : ''}`)));
    }
  }
  render();
  const body = h('div', {},
    group(null, `Trägt den öffentlichen Schlüssel${name ? ` „${name}“` : ''} in ~/.ssh/authorized_keys der gewählten Server ein. Dafür meldet sich C-Connect einmal an – mit gespeichertem Passwort oder Agent, sonst fragt es nach. Der Server braucht eine POSIX-Shell (Linux, BSD, macOS).`,
      h('div', {class: 'row'}, filter), h('div', {class: 'row stack'}, listEl)),
    assign ? h('label', {class: 'check', style: {marginLeft: '4px'}}, assignCb, assign.label) : null);
  const ok = await new Promise(res => openModal({title: 'Auf Server übertragen', cls: 'mid', body, onClose: r => res(!!r),
    buttons: [{label: 'Abbrechen', value: false}, {label: 'Übertragen', kind: 'suggested', default: true, action: () => {
      if (!chosen.size) { toast('Bitte mindestens eine Verbindung wählen'); return false; }
      return true;
    }}]}));
  if (!ok) return false;
  const done = [], had = [], failed = [];
  for (const x of hosts.filter(x => chosen.has(x.node))) {
    const n = x.node, wait = toast(`Übertrage auf „${n.name}“ …`, 120000);
    try {
      (await sshKeyPushTo(n, pub) ? done : had).push(n);
      if (assignCb && assignCb.checked && !sshKeyUseOf(n).locked) assign.apply(n);
    } catch (e) { failed.push([n, String(e)]); }
    finally { wait.remove(); }
  }
  if (assignCb && assignCb.checked && done.length + had.length) await SshKeys.save();
  const names = l => l.map(n => '„' + n.name + '“').join(', ');
  const lines = [done.length ? `Eingetragen: ${names(done)}` : null, had.length ? `War schon eingetragen: ${names(had)}` : null,
    ...failed.map(([n, e]) => `Fehlgeschlagen bei „${n.name}“: ${e}`)].filter(Boolean);
  if (failed.length || lines.length > 1) await alertBox(failed.length ? 'Übertragen – nicht überall geklappt' : 'Übertragen', lines.join('\n\n'));
  else toast(lines[0], 4000);
  return true;
}

// ---------- Kontextmenü im Baum ----------
function sshKeyTreeItems(n) {
  if (!Plugins.on('sshkeys') || !['ssh', 'sftp'].includes(n.type)) return [];
  return [{label: 'Host-Schlüssel vergessen …', icon: 'sshkey', action: () => SshKeys.forgetHost(n)}];
}

// ---------- Einstellungen › SSH-Schlüssel ----------
function sshKeysPage() {
  let cur = sshKeys()[0] ? {kind: 'lib', id: sshKeys()[0].id} : null;
  let files = null, embedded = null, agents = [], present = null, hostsCount = null;
  const list = h('div', {class: 'cmd-list sk-list'});
  const pane = h('div', {class: 'cmd-pane sk-pane'});
  const select = c => { cur = c; render(); };
  const put = (...els) => pane.append(...els.filter(Boolean));   // DOM-append schreibt null sonst als Text
  const newBtn = h('button', {onclick: async () => { const k = await sshKeyNewDialog(); if (k) { await loadPresence(); select({kind: 'lib', id: k.id}); } }}, ico('plus'), ' Neuer Schlüssel');
  const impBtn = h('button', {onclick: async () => { const k = await sshKeyImportDialog(); if (k) { await loadPresence(); select({kind: 'lib', id: k.id}); } }}, ico('download'), ' Importieren …');
  const root = h('div', {class: 'cmd-mgr sk-mgr'}, h('div', {class: 'cmd-side'}, list, h('div', {class: 'cmd-side-btns'}, newBtn, impBtn)), pane);

  async function loadPresence() {
    try { const r = await invoke('secrets_present', {ids: sshKeys().map(k => 'key:lib:' + k.id)}); present = r ? new Set(r) : null; } catch { present = null; }
  }
  async function loadFiles() {
    try { const r = await invoke('sshkey_scan'); files = r.keys; SshKeys.dir = r.dir; SshKeys.home = r.home; } catch { files = []; }
  }
  // eingebettete Schlüssel (Verbindungen und Zugänge) nach Fingerabdruck zusammengefasst
  async function loadEmbedded(unlock = false) {
    const ids = [...connections().filter(n => ['ssh', 'sftp'].includes(n.type) && n.keyMode === 'embedded').map(n => n.id),
      ...credentials().filter(c => c.hasKey).map(c => 'cred:' + c.id)];
    if (!ids.length) { embedded = []; return; }
    if (!unlock && S.vault && S.vault.backend === 'vault' && !S.vault.unlocked) { embedded = 'locked'; return; }
    let res;
    try { res = await withUnlock(() => invoke('sshkey_describe', {ids})); } catch { embedded = 'locked'; return; }
    const groups = new Map();
    for (const id of ids) {
      const info = res[id];
      if (!info) continue;
      const key = 'emb:' + (info.fingerprint || id);
      if (!groups.has(key)) groups.set(key, {key, info, ids: []});
      groups.get(key).ids.push(id);
    }
    embedded = [...groups.values()];
  }
  async function loadAgents() {
    agents = [];
    for (const source of ['system', 'bitwarden']) {
      try { for (const k of await invoke('agent_list', {source})) agents.push(Object.assign({source}, k)); } catch {}
    }
  }
  async function loadHosts() { try { hostsCount = (await invoke('known_hosts_list', {})).entries.length; } catch { hostsCount = null; } }

  const same = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id;
  const ownerOf = id => id.startsWith('cred:') ? {cred: credById(id.slice(5))} : {conn: connections().find(n => n.id === id)};
  const ownerName = id => { const o = ownerOf(id); return o.cred ? `Zugang „${o.cred.name}“` : o.conn ? o.conn.name : id; };
  const embWhere = ids => {
    const z = ids.filter(i => i.startsWith('cred:')).length, v = ids.length - z;
    return 'in ' + [v ? (v === 1 ? 'einer Verbindung' : v + ' Verbindungen') : null, z ? (z === 1 ? 'einem Zugang' : z + ' Zugängen') : null].filter(Boolean).join(' und ');
  };
  const usesFile = f => n => (n.keyMode === 'file' || (!n.keyMode && n.key)) && sshKeySamePath(n.key, f.path);

  function renderList() {
    clear(list);
    const sec = (title, ...items) => list.append(h('div', {class: 'sk-sec'}, title), ...items);
    const item = (sel, t, s, warn = false) => h('button', {class: 'cmd-item' + (same(sel, cur) ? ' active' : ''), onclick: () => select(sel)},
      h('div', {class: 't'}, warn ? h('span', {class: 'sk-dot', title: 'Prüfen'}) : null, t), h('div', {class: 's'}, s));
    const empty = t => h('div', {class: 'dim small sk-empty'}, t);
    sec('Bibliothek', ...(sshKeys().length ? sshKeys().map(k => {
      const n = SshKeys.users(k.id).length, missing = present && !present.has('key:lib:' + k.id);
      return item({kind: 'lib', id: k.id}, k.name, missing ? 'Privater Schlüssel fehlt hier' : `${k.label || 'Schlüssel'}${k.encrypted ? ' · Passphrase' : ''} · ${n} Verbindung${n === 1 ? '' : 'en'}`, missing || k.weak);
    }) : [empty('Noch keine Schlüssel – neu erzeugen oder importieren.')]));
    if (files === null) sec('Dateien in ~/.ssh', empty('Lädt …'));
    else if (files.length) sec('Dateien in ~/.ssh', ...files.map(f => item({kind: 'file', id: f.path}, f.file,
      f.error && !f.label ? f.error : `${f.label}${f.encrypted ? ' · Passphrase' : ''}`, !!f.weak)));
    if (embedded === 'locked') sec('Eingebettet', h('button', {class: 'cmd-item', onclick: async () => { await loadEmbedded(true); render(); }},
      h('div', {class: 't'}, 'Tresor gesperrt'), h('div', {class: 's'}, 'Zum Anzeigen entsperren')));
    else if (embedded && embedded.length) sec('Eingebettet', ...embedded.map(g => item({kind: 'emb', id: g.key},
      ownerName(g.ids[0]) + (g.ids.length > 1 ? ` (+${g.ids.length - 1})` : ''), `${g.info.label || 'Schlüssel'} · ${embWhere(g.ids)}`, !!g.info.weak)));
    if (agents.length) sec('SSH-Agent', ...agents.map(a => item({kind: 'agent', id: a.source + ':' + a.fingerprint},
      a.comment || 'Ohne Kommentar', `${sshKeyTypeLabel(a.key)} · ${a.source === 'bitwarden' ? 'Bitwarden' : 'System-Agent'}`)));
    sec('Server', item({kind: 'hosts', id: ''}, 'Bekannte Hosts', hostsCount === null ? '~/.ssh/known_hosts' : `${hostsCount} Eintr${hostsCount === 1 ? 'ag' : 'äge'}`));
  }

  // ----- Bausteine der rechten Seite -----
  const infoRows = (info, extra = []) => [
    row('Typ', null, h('span', {class: 'sk-val'}, info.label || info.type || '–', info.weak ? h('span', {class: 'sk-badge warn', title: 'RSA unter 2048 Bit und DSA gelten als unsicher und werden von aktuellen Servern abgelehnt.'}, 'schwach') : null)),
    row('Fingerabdruck', null, h('code', {class: 'sk-fp mono'}, info.fingerprint || '–')),
    row('Kommentar', null, h('span', {class: 'sk-val'}, info.comment || '–')),
    ...extra];
  const btn = (icon, label, onclick, cls = '') => h('button', {class: cls, onclick}, ico(icon), ' ' + label);
  function publicGroup(pub, ...buttons) {
    if (!pub) return group('Öffentlicher Schlüssel', 'Erst nach Eingabe der Passphrase lesbar (PEM-Format ohne .pub-Datei).');
    const ta = h('textarea', {class: 'mono sk-pub', rows: 3, readOnly: true, value: pub, onfocus: () => ta.select()});
    return h('div', {class: 'group'}, h('h3', {}, 'Öffentlicher Schlüssel'),
      h('p', {class: 'desc'}, 'Gehört auf den Server in ~/.ssh/authorized_keys – „Auf Server übertragen“ erledigt das wie ssh-copy-id.'),
      h('div', {class: 'rows'}, h('div', {class: 'row stack'}, ta, h('div', {class: 'sk-btns'},
        btn('copy', 'Kopieren', () => SshKeys.copyPublic(pub)), ...buttons.filter(Boolean)))));
  }
  // Verbindungen, die diesen Schlüssel nutzen: uses(n), apply(n); Häkchen ändert sofort
  function assignGroup(title, desc, uses, apply) {
    const filter = h('input', {type: 'search', placeholder: 'Verbindungen filtern …', oninput: () => renderHosts()});
    const rowsEl = h('div', {class: 'cmd-hosts'});
    const match = x => { const q = filter.value.trim().toLowerCase(); return !q || `${x.node.name} ${x.node.host} ${x.path}`.toLowerCase().includes(q); };
    const changed = () => { SshKeys.saveSoon(); renderHosts(); renderList(); };
    const renderHosts = () => {
      clear(rowsEl);
      const hosts = sshKeyHosts(), shown = hosts.filter(match);   // jedes Mal frisch: Sync oder Dialoge ersetzen Knoten
      if (!shown.length) rowsEl.append(h('div', {class: 'dim small'}, hosts.length ? 'Keine Treffer' : 'Noch keine SSH- oder SFTP-Verbindungen'));
      for (const x of shown) {
        const use = sshKeyUseOf(x.node), on = uses(x.node);
        const cb = h('input', {type: 'checkbox', checked: on, disabled: !!use.locked, onchange: () => { cb.checked ? apply(x.node) : sshKeyUnassign(x.node); changed(); }});
        rowsEl.append(h('label', {class: 'check', title: use.locked ? 'Der Zugang dieser Verbindung bringt einen eigenen Schlüssel mit – er hat Vorrang.' : ''},
          cb, h('span', {class: 'n'}, x.node.name), h('span', {class: 'dim small'}, on ? (x.path || x.node.host) : use.text)));
      }
    };
    renderHosts();
    const all = on => h('button', {onclick: () => {
      for (const x of sshKeyHosts().filter(match)) { if (sshKeyUseOf(x.node).locked) continue; if (on) apply(x.node); else if (uses(x.node)) sshKeyUnassign(x.node); }
      changed();
    }}, on ? 'Alle' : 'Keine');
    return h('div', {class: 'group'}, h('h3', {}, title), h('p', {class: 'desc'}, desc),
      h('div', {class: 'rows'}, h('div', {class: 'row'}, filter, all(true), all(false)), h('div', {class: 'row stack'}, rowsEl)));
  }

  function libPane(k) {
    const missing = present && !present.has('key:lib:' + k.id);
    const name = h('input', {value: k.name, placeholder: 'Name', onchange: () => {
      const v = name.value.trim(); if (!v) { name.value = k.name; return; }
      (sshKeyById(k.id) || k).name = k.name = v; S.data.sshKeys.sort((a, b) => a.name.localeCompare(b.name, 'de')); SshKeys.saveSoon(); renderList();
    }});
    const del = h('button', {class: 'icon', title: 'Schlüssel löschen', onclick: async () => {
      if (await SshKeys.remove(k)) { cur = sshKeys()[0] ? {kind: 'lib', id: sshKeys()[0].id} : null; render(); }
    }}, ico('trash'));
    const created = k.created ? new Date(k.created).toLocaleDateString('de-DE', {day: 'numeric', month: 'long', year: 'numeric'}) : null;
    put(
      group(null, null, row('Name', null, name, del)),
      missing ? h('div', {class: 'sk-warn'}, ico('lock'), h('div', {},
        h('b', {}, 'Privater Schlüssel fehlt auf diesem Rechner. '),
        'Die Liste kam über die Sync-Datei oder einen Export, der private Schlüssel nicht: Er liegt im Schlüsselbund des anderen Rechners. Mit dem eigenen Tresor (Einstellungen › Zugangsdaten) reist er mit.')) : null,
      group('Schlüssel', null, ...infoRows(k, [
        row('Passphrase', k.encrypted ? 'Ja – C-Connect fragt beim Verbinden danach' : 'Nein – geschützt durch den Speicher für Zugangsdaten',
          missing ? null : h('button', {onclick: async () => { if (await SshKeys.passphrase(k)) render(); }}, k.encrypted ? 'Ändern …' : 'Festlegen …')),
        created ? row('Erstellt', null, h('span', {class: 'sk-val'}, created)) : null].filter(Boolean))),
      publicGroup(k.public,
        btn('upload', 'Auf Server übertragen …', async () => { if (await sshKeyPushDialog(k.public, {name: k.name,
          assign: {label: `Diese Verbindungen danach mit „${k.name}“ anmelden`, apply: n => { n.keyMode = 'library'; n.keyRef = k.id; delete n.key; }}})) render(); }),
        missing ? null : btn('save', 'Als Datei speichern …', () => SshKeys.exportKey(k))),
      assignGroup('Verbindungen', 'Welche SSH- und SFTP-Verbindungen sich mit diesem Schlüssel anmelden. Ein Häkchen gilt sofort; ohne Häkchen meldet sich die Verbindung wieder über Agent bzw. Passwort an. Auch im Dialog der Verbindung unter „SSH-Schlüssel“ einstellbar.',
        n => n.keyMode === 'library' && n.keyRef === k.id, n => { n.keyMode = 'library'; n.keyRef = k.id; delete n.key; }));
  }

  function filePane(f) {
    const inLib = SshKeys.byFingerprint(f.fingerprint);
    put(
      group(f.file, f.path, ...infoRows(f, [
        row('Passphrase', null, h('span', {class: 'sk-val'}, f.encrypted ? 'Ja' : 'Nein')),
        row('Öffentlicher Schlüssel als Datei', null, h('span', {class: 'sk-val'}, f.hasPub ? f.file + '.pub' : 'fehlt')),
        f.error ? row('Hinweis', f.error) : null].filter(Boolean))),
      h('div', {class: 'sk-btns', style: {margin: '-8px 0 20px'}},
        inLib ? h('span', {class: 'dim small'}, `In der Bibliothek als „${inLib.name}“`)
          : btn('download', 'In die Bibliothek übernehmen …', async () => {
            const k = await sshKeyImportRun({name: f.file, path: f.path});
            if (k) { await loadPresence(); select({kind: 'lib', id: k.id}); }
          }),
        inLib ? btn('next', 'Zeigen', () => select({kind: 'lib', id: inLib.id})) : null),
      publicGroup(f.public, f.public ? btn('upload', 'Auf Server übertragen …', async () => { if (await sshKeyPushDialog(f.public, {name: f.file,
        assign: {label: `Diese Verbindungen danach mit ${sshKeyDisplayPath(f.path)} anmelden`, apply: n => { n.keyMode = 'file'; n.key = sshKeyDisplayPath(f.path); delete n.keyRef; }}})) render(); }) : null),
      assignGroup('Verbindungen', 'Welche Verbindungen sich mit dieser Schlüsseldatei anmelden (Anmeldung „Schlüsseldatei“). Die Datei bleibt dafür in ~/.ssh – auf einem anderen Rechner muss sie dort ebenfalls liegen.',
        usesFile(f), n => { n.keyMode = 'file'; n.key = sshKeyDisplayPath(f.path); delete n.keyRef; }));
  }

  function embPane(g) {
    const conns = g.ids.filter(id => !id.startsWith('cred:')).map(id => connections().find(n => n.id === id)).filter(Boolean);
    const creds = g.ids.filter(id => id.startsWith('cred:')).map(id => credById(id.slice(5))).filter(Boolean);
    const inLib = SshKeys.byFingerprint(g.info.fingerprint);
    async function move() {
      const n = conns.length;
      if (!await confirmBox('In die Bibliothek verschieben?',
        `Der Schlüssel kommt in die Bibliothek${inLib ? ` (dort schon als „${inLib.name}“)` : ''}; ${n === 1 ? 'die Verbindung nutzt' : `die ${n} Verbindungen nutzen`} ihn dann von dort, der eingebettete Schlüssel wird gelöscht. Danach lässt er sich weiteren Verbindungen zuweisen.` +
        (creds.length ? `\n\nDer Schlüssel ${creds.length === 1 ? 'des Zugangs' : 'der Zugänge'} ${creds.map(c => '„' + c.name + '“').join(', ')} bleibt, wo er ist.` : ''), 'Verschieben')) return;
      try {
        let k = inLib;
        if (!k) {
          const id = uid(), name = conns[0].name;
          const info = await withUnlock(() => invoke('sshkey_adopt', {id, name, from: conns.map(c => c.id), remove: true}));
          k = await SshKeys.add(sshKeyMeta(id, name, info));
        } else {
          for (const c of conns) await withUnlock(() => invoke('key_clear', {id: c.id}));
        }
        for (const c of conns) { c.keyMode = 'library'; c.keyRef = k.id; }
        await SshKeys.save();
        await Promise.all([loadEmbedded(), loadPresence()]);
        toast(`In der Bibliothek als „${k.name}“`, 3000);
        select({kind: 'lib', id: k.id});
      } catch (e) { alertBox('Nicht verschoben', String(e)); }
    }
    put(
      group('Eingebetteter Schlüssel', 'Liegt im Speicher für Zugangsdaten und gehört zu genau einer Verbindung bzw. einem Zugang. In der Bibliothek lässt er sich mehreren Verbindungen zuweisen und an einer Stelle pflegen.',
        ...infoRows(g.info, [row('Passphrase', null, h('span', {class: 'sk-val'}, g.info.encrypted ? 'Ja (Passwort der Verbindung)' : 'Nein'))])),
      group('Verwendet von', null, ...conns.map(c => row(c.name, describe(c))),
        ...creds.map(c => row(`Zugang „${c.name}“`, 'Passworttresor › Zugänge', Plugins.on('vault') ? h('button', {onclick: async () => { if (await credentialDialog(c)) { await loadEmbedded(); render(); } }}, 'Bearbeiten …') : null))),
      conns.length ? h('div', {class: 'sk-btns', style: {margin: '-8px 0 20px'}}, btn('download', 'In die Bibliothek verschieben', move)) : null,
      publicGroup(g.info.public, g.info.public ? btn('upload', 'Auf Server übertragen …', async () => { await sshKeyPushDialog(g.info.public, {preselect: conns}); }) : null));
  }

  function agentPane(a) {
    put(
      group(a.comment || 'Schlüssel im Agenten', a.source === 'bitwarden' ? 'Bitwarden-SSH-Agent – der private Schlüssel bleibt im Bitwarden-Tresor.' : 'SSH-Agent des Systems – der private Schlüssel bleibt beim Agenten.',
        ...infoRows({label: sshKeyTypeLabel(a.key), fingerprint: a.fingerprint, comment: a.comment})),
      publicGroup(a.key, btn('upload', 'Auf Server übertragen …', () => sshKeyPushDialog(a.key, {name: a.comment}))),
      group(null, a.source === 'bitwarden' ? 'Verbindungen nutzen diesen Schlüssel mit der Anmeldung „Bitwarden SSH-Agent“ (im Dialog der Verbindung auswählbar).'
        : 'Verbindungen ohne eigenen Schlüssel („Keiner (Agent/Passwort)“) bieten dem Server automatisch alle Schlüssel des Agenten an.'));
  }

  function hostsPane() {
    const q = h('input', {type: 'search', placeholder: 'Host oder IP suchen, z. B. server.lan oder 10.0.0.5:2222 – findet auch gehashte Einträge'});
    const out = h('div', {class: 'rows'});
    const head = h('p', {class: 'desc'});
    let entries = [], path = '', timer = null, seq = 0;
    const parse = v => {
      let m = v.match(/^\[([^\]]+)\]:(\d+)$/) || v.match(/^([^:\s]+):(\d+)$/);
      return m ? {host: m[1], port: +m[2]} : {host: v, port: 22};
    };
    async function load() {
      const v = q.value.trim(), my = ++seq;
      try {
        const r = await invoke('known_hosts_list', v ? parse(v) : {});
        if (my !== seq) return;
        entries = r.entries; path = r.path; hostsCount = v ? hostsCount : entries.length;
      } catch (e) { entries = []; clear(out).append(row('known_hosts nicht lesbar', String(e))); return; }
      renderEntries();
    }
    async function removeEntries(list, what) {
      if (!await confirmBox(`${what} entfernen?`, `${list.length === 1 ? 'Ein Eintrag wird' : list.length + ' Einträge werden'} aus ${path} entfernt (die bisherige Fassung bleibt als known_hosts.old liegen).\n\nBeim nächsten Verbinden fragt C-Connect den Host-Schlüssel neu ab.`, 'Entfernen', true)) return;
      try { await invoke('known_hosts_remove', {entries: list.map(e => [e.line, e.text])}); toast(list.length === 1 ? 'Eintrag entfernt' : `${list.length} Einträge entfernt`, 2500); }
      catch (e) { alertBox('Nicht entfernt', String(e)); }
      await loadHosts(); renderList(); load();
    }
    function renderEntries() {
      const v = q.value.trim(), lv = v.toLowerCase();
      const shown = !v ? entries : entries.filter(e => e.match || `${e.hosts.join(',')} ${e.fingerprint || ''}`.toLowerCase().includes(lv));
      head.textContent = !entries.length && !v ? `Noch keine Einträge in ${path || '~/.ssh/known_hosts'}.`
        : v ? `${shown.length} von ${entries.length} Einträgen passen.` : `${entries.length} Einträge in ${path}.`;
      clear(out);
      const MAX = 300;
      for (const e of shown.slice(0, MAX)) {
        const t = e.hashed ? (e.match ? `${v} (gehasht)` : 'Gehashter Hostname') : e.hosts.join(', ');
        const s = [e.marker, e.label || e.type, e.fingerprint, `Zeile ${e.line + 1}`].filter(Boolean).join(' · ');
        out.append(row(t, s, h('button', {class: 'icon', title: 'Eintrag entfernen', onclick: () => removeEntries([e], 'Host-Schlüssel')}, ico('trash'))));
      }
      if (shown.length > MAX) out.append(row(`… und ${shown.length - MAX} weitere`, 'Suche eingrenzen'));
      if (!shown.length) out.append(row(v ? 'Keine Treffer' : 'Keine Einträge', null));
      if (v && shown.length > 1) out.append(h('div', {class: 'row clickable', onclick: () => removeEntries(shown, `${shown.length} Host-Schlüssel`)},
        h('div', {class: 'label'}, h('div', {class: 't'}, `Alle ${shown.length} Treffer entfernen`)), ico('trash')));
    }
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    pane.append(h('div', {class: 'group'}, h('h3', {}, 'Bekannte Hosts'),
      h('p', {class: 'desc'}, 'Host-Schlüssel der Server, denen C-Connect (wie ssh) vertraut. Meldet ein Server nach dem Neuaufsetzen einen anderen Schlüssel, hier den alten Eintrag entfernen – beim nächsten Verbinden wird der neue abgefragt.'),
      h('div', {class: 'rows'}, h('div', {class: 'row'}, q)), head, out));
    load();
  }

  function renderPane() {
    clear(pane);
    if (!cur) {
      pane.append(h('div', {class: 'status-page'}, h('h1', {}, 'SSH-Schlüssel'),
        h('p', {}, 'Lege Schlüssel einmal an und nutze sie in beliebig vielen Verbindungen. C-Connect bewahrt sie im Speicher für Zugangsdaten auf, überträgt den öffentlichen Schlüssel auf Server und zeigt, welche Verbindung welchen Schlüssel nutzt.'),
        h('div', {class: 'btns'}, h('button', {class: 'big suggested', onclick: () => newBtn.click()}, 'Neuer Schlüssel'),
          h('button', {class: 'big', onclick: () => impBtn.click()}, 'Importieren …'))));
      return;
    }
    if (cur.kind === 'lib') { const k = sshKeyById(cur.id); if (k) return libPane(k); }
    if (cur.kind === 'file' && files) { const f = files.find(x => x.path === cur.id); if (f) return filePane(f); }
    if (cur.kind === 'emb' && Array.isArray(embedded)) { const g = embedded.find(x => x.key === cur.id); if (g) return embPane(g); }
    if (cur.kind === 'agent') { const a = agents.find(x => x.source + ':' + x.fingerprint === cur.id); if (a) return agentPane(a); }
    if (cur.kind === 'hosts') return hostsPane();
    cur = sshKeys()[0] ? {kind: 'lib', id: sshKeys()[0].id} : null;
    renderPane();
  }
  function render() { renderList(); renderPane(); }

  render();
  Promise.all([loadPresence(), loadFiles(), loadEmbedded(), loadAgents(), loadHosts()]).then(() => { if (root.isConnected) render(); });
  return root;
}
