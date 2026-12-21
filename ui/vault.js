'use strict';
// Passworttresor verwalten (Plugin „Passwortmanager“, Symbol in der Plugin-Leiste) und Synchronisation über eine Sync-Datei

// ---------- Zugänge (Credentials) ----------
// Dialog zum Anlegen/Bearbeiten eines Zugangs. Liefert den gespeicherten Zugang oder null.
async function credentialDialog(cred, {folder, bitwarden} = {}) {
  if (S.vault.backend === 'vault' && !S.vault.unlocked && !await unlockVault()) return null;
  const editing = !!cred;
  const c = editing ? Object.assign({}, cred) : {id: uid(), name: '', user: '', folder: credFolderById(folder) ? folder : undefined};
  const sid = 'cred:' + c.id;
  let hasPw = false, keyInfo = {has: false};
  const name = h('input', {value: c.name || '', placeholder: 'z. B. „Admin Rechenzentrum“'});
  const user = h('input', {value: c.user || '', placeholder: 'Leer = Benutzer der Verbindung'});
  const domain = h('input', {value: c.domain || '', placeholder: 'Nur für RDP, optional'});
  const pw = h('input', {type: 'password', placeholder: editing ? 'Leer lassen = unverändert' : 'Passwort'});
  const show = h('input', {type: 'checkbox', onchange: () => { pw.type = show.checked ? 'text' : 'password'; }});
  const forget = h('input', {type: 'checkbox'});
  const forgetRow = row('Gespeichertes Passwort löschen', null, h('label', {class: 'switch'}, forget, h('span')));
  forgetRow.classList.add('hidden');
  let ownsSession = false, previous;
  function releaseSession() {
    if (ownsSession) Bitwarden.call('lock').catch(() => {});
    ownsSession = false;
  }
  const source = h('button', {onclick: () => {
    if (bitwarden) { releaseSession(); choose(null); }
    else Bitwarden.open(item => { ownsSession = true; choose(item); });
  }});
  function choose(item) {
    bitwarden = item;
    if (item) {
      previous = [name.value, user.value, pw.value, forget.checked];
      if (!name.value.trim()) name.value = item.name;
      user.value = item.user || '';
      pw.value = ''; forget.checked = false;
    }
    if (!item && previous) {
      [name.value, user.value, pw.value, forget.checked] = previous;
      previous = null;
    }
    pw.disabled = forget.disabled = !!item;
    source.textContent = item ? 'Auswahl entfernen' : 'Login auswählen …';
    pw.placeholder = item ? 'Aus Bitwarden · ' + item.name : editing ? 'Leer lassen = unverändert' : 'Passwort';
  }
  choose(bitwarden);
  const note = h('textarea', {rows: 2, value: c.note || '', placeholder: 'Notiz (optional, nicht verschlüsselt)'});
  const folderSel = h('select', {}, h('option', {value: ''}, 'Kein Ordner (oberste Ebene)'),
    ...credFolderTree().map(({folder: f, depth}) => h('option', {value: f.id}, '\u2003'.repeat(depth) + f.name)));
  folderSel.value = credFolderById(c.folder) ? c.folder : '';
  const keyRow = row('SSH-Schlüssel', 'Kein Schlüssel gespeichert');
  const keyBtns = h('div', {class: 'row', style: {flexWrap: 'wrap', gap: '6px'}});
  const label = () => name.value.trim() || 'Zugang';

  async function refreshKey() {
    try { keyInfo = await withUnlock(() => invoke('key_info', {id: sid})); } catch { keyInfo = {has: false}; }
    keyRow.querySelector('.s').textContent = keyInfo.has
      ? `${keyInfo.type || 'Schlüssel'}${keyInfo.encrypted ? ' (Passphrase = Passwort dieses Zugangs)' : ''} · ${keyInfo.fingerprint || ''}` : 'Kein Schlüssel gespeichert – nur Passwort';
    clear(keyBtns).append(...[
      h('button', {onclick: async () => { try { const i = await withUnlock(() => invoke('key_generate', {id: sid, label: label(), comment: `${user.value || 'user'}@c-connect`})); await refreshKey(); toast('Schlüssel erzeugt'); if (i.public) { await clip.writeText(i.public); toast('Öffentlicher Schlüssel kopiert', 3000); } } catch (e) { alertBox('Fehler', String(e)); } }}, 'Neu erzeugen (Ed25519)'),
      h('button', {onclick: async () => { const f = await dlg.open({multiple: false, defaultPath: '~/.ssh'}); if (!f) return; try { await withUnlock(() => invoke('key_import', {id: sid, label: label(), path: f})); await refreshKey(); toast('Schlüssel übernommen'); } catch (e) { alertBox('Schlüssel nicht übernommen', String(e)); } }}, 'Aus Datei importieren …'),
      keyInfo.has && keyInfo.public ? h('button', {onclick: async () => { await clip.writeText(keyInfo.public); toast('Öffentlicher Schlüssel kopiert'); }}, 'Öffentlichen Schlüssel kopieren') : null,
      keyInfo.has ? h('button', {class: 'destructive', onclick: async () => { await withUnlock(() => invoke('key_clear', {id: sid})); refreshKey(); }}, 'Entfernen') : null].filter(Boolean));
  }
  if (editing) withUnlock(() => invoke('secret_has', {id: sid})).then(v => { hasPw = v; if (v) forgetRow.classList.remove('hidden'); }).catch(() => {});
  refreshKey();

  const body = h('div', {},
    group(null, 'Ein Zugang lässt sich in Verbindungen und Ordnern auswählen. Ändert sich das Passwort, gilt es sofort überall.',
      row('Name', null, name), credFolders().length ? row('Ordner', null, folderSel) : null,
      row('Benutzer', null, user), row('Domäne', null, domain),
      row('Passwort', null, h('div', {style: {display: 'grid', gap: '6px', flex: 1}}, pw, h('label', {class: 'vm-check'}, show, 'Eingabe anzeigen'))),
      Plugins.on('bitwarden') && !isMobile() ? row('Bitwarden', 'Speichern kopiert das Passwort in den lokalen Speicher für Zugangsdaten.', source) : null,
      forgetRow),
    group('SSH-Schlüssel (optional)', 'Wird für SSH/SFTP statt der Schlüsseleinstellung der Verbindung verwendet.', keyRow, keyBtns),
    group('Notiz', null, h('div', {class: 'row stack'}, note)));
  return new Promise(res => openModal({title: editing ? 'Zugang bearbeiten' : 'Neuer Zugang', cls: 'mid', body,
    onClose: r => { releaseSession(); res(r || null); },
    buttons: [{label: 'Abbrechen', value: null}, {label: 'Speichern', kind: 'suggested', default: true, action: async () => {
      const nm = name.value.trim();
      if (!nm) { name.classList.add('error'); toast('Bitte einen Namen eingeben'); return false; }
      Object.assign(c, {name: nm, folder: folderSel.value || undefined, user: user.value.trim(), domain: domain.value.trim() || undefined, note: note.value.trim() || undefined, hasKey: !!keyInfo.has || undefined});
      try {
        if (bitwarden) {
          if (editing && !await confirmBox('Passwort ersetzen?', 'Das lokale Passwort für „' + nm + '“ wird durch eine Kopie aus „' + bitwarden.name + '“ ersetzt.', 'Ersetzen')) return false;
          await withUnlock(() => Bitwarden.call('import', {...bitwarden, dest: c.id, name: nm}));
        } else if (forget.checked) await withUnlock(() => invoke('secret_clear', {id: sid}));
        if (pw.value) await withUnlock(() => invoke('secret_set', {id: sid, label: `Zugang: ${nm}`, value: pw.value}));
      } catch (e) { alertBox('Speichern fehlgeschlagen', String(e)); return false; }
      S.data.credentials = S.data.credentials || [];
      const i = S.data.credentials.findIndex(x => x.id === c.id);
      if (i >= 0) S.data.credentials[i] = JSON.parse(JSON.stringify(c)); else S.data.credentials.push(JSON.parse(JSON.stringify(c)));
      S.data.credentials.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      await saveData(); renderTree(); updateOverview();
      return credById(c.id);
    }}]}));
}

async function deleteCredential(cred) {
  const users = credUsers(cred.id);
  const txt = users.length
    ? `${users.length} Ordner/Verbindung(en) verwenden diesen Zugang (${users.slice(0, 5).map(u => '„' + u.name + '“').join(', ')}${users.length > 5 ? ' …' : ''}). Sie erben danach wieder vom Ordner bzw. nutzen eigene Angaben.`
    : 'Der Zugang wird von keiner Verbindung direkt verwendet.';
  if (!await confirmBox(`Zugang „${cred.name}“ löschen?`, txt + ' Passwort und SSH-Schlüssel des Zugangs werden aus dem Tresor entfernt.', 'Löschen', true)) return false;
  try {
    await withUnlock(() => invoke('secret_clear', {id: 'cred:' + cred.id}));
    await withUnlock(() => invoke('secret_clear', {id: 'key:cred:' + cred.id}));
  } catch (e) { toast(String(e)); }
  for (const u of users) delete u.cred;
  S.data.credentials = credentials().filter(c => c.id !== cred.id);
  await saveData(); renderTree(); updateOverview();
  return true;
}

// ---------- Ordner für Zugänge ----------
async function credFolderDialog(folder, parent) {
  const name = await promptBox(folder ? 'Ordner umbenennen' : parent ? `Unterordner in „${credFolderById(parent).name}“` : 'Neuer Ordner',
    'Ordner dienen nur der Übersicht im Passworttresor; Verbindungen wählen Zugänge weiterhin einzeln aus.',
    {value: folder ? folder.name : '', placeholder: 'z. B. „Kunden“ oder „Netzwerk“', okLabel: folder ? 'Umbenennen' : 'Anlegen'});
  if (name === null || !name.trim()) return null;
  if (folder) folder.name = name.trim();
  else {
    folder = {id: uid(), name: name.trim(), parent: credFolderById(parent) ? parent : undefined};
    S.data.credFolders = [...credFolders(), folder];
  }
  await saveData();
  return folder;
}
// Ordner löschen: Zugänge und Unterordner rücken eine Ebene nach oben
async function deleteCredFolder(folder) {
  const creds = credentials().filter(c => c.folder === folder.id);
  const subs = credFolders().filter(f => f.parent === folder.id);
  const what = [creds.length && `${creds.length} Zugang/Zugänge`, subs.length && `${subs.length} Unterordner`].filter(Boolean).join(' und ');
  if (!await confirmBox(`Ordner „${folder.name}“ löschen?`, what
    ? `${what} bleiben erhalten und wandern ${folder.parent ? `in „${credFolderPath(folder.parent)}“` : 'auf die oberste Ebene'}.`
    : 'Der Ordner ist leer.', 'Löschen', true)) return false;
  for (const c of creds) { if (folder.parent) c.folder = folder.parent; else delete c.folder; }
  for (const f of subs) { if (folder.parent) f.parent = folder.parent; else delete f.parent; }
  S.data.credFolders = credFolders().filter(f => f.id !== folder.id);
  await saveData();
  return true;
}
// Zugang oder Ordner verschieben (Ziel '' = oberste Ebene)
async function moveCredItem(item, isFolder, target) {
  target = target || undefined;
  if (isFolder) {
    for (let f = credFolderById(target); f; f = credFolderById(f.parent)) if (f.id === item.id) { toast('Ein Ordner kann nicht in sich selbst verschoben werden'); return false; }
    if (item.parent === target) return false;
    if (target) item.parent = target; else delete item.parent;
  } else {
    if (item.folder === target) return false;
    if (target) item.folder = target; else delete item.folder;
  }
  await saveData();
  return true;
}
function credMoveMenu(anchor, item, isFolder, done) {
  const cur = isFolder ? item.parent : item.folder;
  popupMenu(anchor, [
    {label: 'Oberste Ebene' + (credFolderById(cur) ? '' : ' (aktuell)'), icon: 'home', action: async () => { if (await moveCredItem(item, isFolder, '')) done(); }},
    ...credFolderTree().filter(({folder: f}) => !(isFolder && f.id === item.id)).map(({folder: f, depth}) => ({
      label: '\u2003'.repeat(depth) + f.name + (f.id === cur ? ' (aktuell)' : ''), icon: 'folder',
      action: async () => { if (await moveCredItem(item, isFolder, f.id)) done(); }})),
  ]);
}

// ---------- Tresorverwaltung ----------
let vaultManager = null;   // offener Dialog (nur einer gleichzeitig)

function storeName() {
  return {windows: 'Windows-Anmeldeinformationen', macos: 'macOS-Schlüsselbund', ios: 'iPadOS-Schlüsselbund',
          android: 'Android-Schlüsselspeicher'}[S.platform] || 'GNOME-Schlüsselbund';
}

async function openVaultManager() {
  if (vaultManager) return;
  S.vault = await invoke('vault_status');
  updateVaultButton();
  const isVault = S.vault.backend === 'vault';
  if (isVault && !S.vault.unlocked && !await unlockVault()) return;

  const status = h('div', {class: 'vm-status'});
  const search = h('input', {type: 'search', placeholder: 'Zugänge und Verbindungen durchsuchen …', class: 'vm-search'});
  const onlyStored = h('input', {type: 'checkbox', checked: true});
  const list = h('div', {class: 'vm-list'});
  const credList = h('div');
  const body = h('div', {class: 'vm'},
    status,
    credList,
    h('div', {class: 'vm-tools'}, search, h('label', {class: 'vm-check'}, onlyStored, 'Nur mit gespeicherten Daten')),
    list);
  let entries = [];       // [{conn, pw, key}]
  let orphans = [];       // Tresoreinträge ohne Verbindung
  let credState = {};     // id → {pw, key}
  const revealed = new Map();
  const timers = [];
  let dragItem = null;    // gezogener Zugang/Ordner
  let collapsed;          // zugeklappte Tresorordner (rechnerspezifisch)
  try { collapsed = new Set(JSON.parse(localStorage.getItem('vm.credFoldersClosed') || '[]')); } catch { collapsed = new Set(); }

  const m = openModal({title: 'Passworttresor', cls: 'wide vault-manager', body,
    onClose: () => { vaultManager = null; timers.forEach(t => { clearTimeout(t); clearInterval(t); }); document.removeEventListener('vaultchange', onVault); }});
  vaultManager = m;
  const onVault = () => { if (S.vault.backend === 'vault' && !S.vault.unlocked) m.close(); };
  document.addEventListener('vaultchange', onVault);

  // Automatische Sperre: direkt hier einstellbar, mit Restzeit
  function autoLockRow() {
    const cur = S.settings.vaultAutoLock ?? 15;
    const opts = [[0, 'nie'], [5, '5 Minuten'], [10, '10 Minuten'], [15, '15 Minuten'], [30, '30 Minuten'], [60, '1 Stunde'], [120, '2 Stunden'], [240, '4 Stunden']];
    if (!opts.some(([v]) => v === cur)) opts.push([cur, `${cur} Minuten`]);
    const sel = h('select', {onchange: async () => {
      setSetting('vaultAutoLock', +sel.value);
      setTimeout(async () => { S.vault = await invoke('vault_status'); updateVaultButton(); renderStatus(); }, 200);
    }}, ...opts.sort((a, b) => a[0] - b[0]).map(([v, l]) => h('option', {value: v, selected: v === cur}, l)));
    const left = S.vault.lockIn;
    const rest = !S.vault.unlocked ? 'Tresor ist gesperrt' : !cur ? 'Automatische Sperre ist aus'
      : left == null ? '' : left < 60 ? 'sperrt in weniger als einer Minute' : `sperrt in ca. ${Math.ceil(left / 60)} Min., wenn er nicht benutzt wird`;
    return h('div', {class: 'vm-autolock'}, ico('lock'),
      h('div', {class: 'label'}, h('div', {class: 't'}, 'Automatisch sperren nach'),
        h('div', {class: 's'}, `Zeit ohne Zugriff auf den Tresor${rest ? ' · ' + rest : ''}`)), sel);
  }
  const ticker = setInterval(async () => {
    if (S.vault.backend !== 'vault' || !S.vault.unlocked) return;
    S.vault = await invoke('vault_status'); if (!document.activeElement || document.activeElement.tagName !== 'SELECT') renderStatus();
  }, 15000);
  timers.push(ticker);

  function renderStatus() {
    const v = S.vault;
    const btn = (label, fn, kind = '') => h('button', {class: kind, onclick: fn}, label);
    clear(status).append(...[
      h('div', {class: 'vm-state'},
        ico(isVault ? (v.unlocked ? 'unlock' : 'lock') : 'key'),
        h('div', {},
          h('div', {class: 't'}, isVault ? `Eigener Tresor · ${v.unlocked ? 'entsperrt' : 'gesperrt'}` : `Zugangsdaten im ${storeName()}`),
          h('div', {class: 's'}, isVault
            ? `${v.count ?? 0} Einträge · ${v.file}${S.sync && S.sync.active ? ' · wird synchronisiert' : ''}`
            : 'Der eigene, verschlüsselte Tresor ist nicht aktiv. Nur er lässt sich über die Sync-Datei mit anderen Rechnern teilen.'))),
      h('div', {class: 'vm-actions'},
        isVault ? btn('Sperren', async () => { S.vault = await invoke('vault_lock'); updateVaultButton(); toast('Tresor gesperrt', 2000); }) : null,
        isVault ? btn('Masterpasswort …', () => { m.close(); openPreferences('creds'); }) : null,
        !isVault ? btn('Eigenen Tresor einrichten …', () => { m.close(); openPreferences('creds'); }, 'suggested') : null,
        btn('Einstellungen …', () => { m.close(); openPreferences('creds'); })),
      isVault ? autoLockRow() : null].filter(Boolean));
  }

  async function load() {
    clear(list).append(h('div', {class: 'vm-empty'}, 'Lade …'));
    try {
      const conns = connections();
      if (isVault) {
        const ids = new Set(await withUnlock(() => invoke('vault_entries')));
        entries = conns.map(c => ({conn: c, pw: ids.has(c.id), key: ids.has('key:' + c.id)}));
        const known = new Set([...conns.flatMap(c => [c.id, 'key:' + c.id]), ...credentials().flatMap(c => ['cred:' + c.id, 'key:cred:' + c.id]),
          ...sshKeys().map(k => 'key:lib:' + k.id)]);   // Schlüsselverwaltung (auch ohne installiertes Plugin)
        credState = Object.fromEntries(credentials().map(c => [c.id, {pw: ids.has('cred:' + c.id), key: ids.has('key:cred:' + c.id)}]));
        orphans = [...ids].filter(id => !known.has(id));
      } else {
        entries = await Promise.all(conns.map(async c => ({conn: c,
          pw: await invoke('secret_has', {id: c.id}).catch(() => false),
          key: await invoke('secret_has', {id: 'key:' + c.id}).catch(() => false)})));
        orphans = [];
        credState = Object.fromEntries(await Promise.all(credentials().map(async c => [c.id, {
          pw: await invoke('secret_has', {id: 'cred:' + c.id}).catch(() => false),
          key: await invoke('secret_has', {id: 'key:cred:' + c.id}).catch(() => false)}])));
      }
      S.vault = await invoke('vault_status'); updateVaultButton();
      renderStatus(); render();
    } catch (e) {
      clear(list).append(h('div', {class: 'vm-empty'}, 'Fehler: ' + e));
    }
  }

  function pathOf(conn) {
    const names = [];
    (function find(folder, trail) {
      for (const c of folder.children || []) {
        if (c === conn) { names.push(...trail); return true; }
        if (c.type === 'folder' && find(c, [...trail, c.name])) return true;
      }
      return false;
    })(S.data, []);
    return names.join(' › ');
  }

  function credRow(c, depth) {
    const st = credState[c.id] || {};
    const shown = revealed.get('cred:' + c.id);
    const n = credUsers(c.id).length;
    const b = (icon, title, fn) => h('button', {class: 'icon', title, onclick: fn}, ico(icon));
    const r = h('div', {class: 'row vm-row', draggable: 'true', style: {paddingLeft: `${14 + depth * 22}px`}},
      h('span', {class: 'vm-credico'}, ico('key')),
      h('div', {class: 'label'},
        h('div', {class: 't'}, c.name),
        h('div', {class: 's'}, [c.user ? `Benutzer: ${c.user}` : 'ohne Benutzer', c.domain ? `Domäne: ${c.domain}` : null,
          n ? `direkt verwendet von ${n} Ordner/Verbindung${n === 1 ? '' : 'en'}` : 'noch nicht zugeordnet', c.note || null].filter(Boolean).join(' · ')),
        h('div', {class: 'vm-badges'},
          st.pw ? h('span', {class: 'vm-badge on'}, 'Passwort') : h('span', {class: 'vm-badge'}, 'kein Passwort'),
          st.key ? h('span', {class: 'vm-badge on'}, 'SSH-Schlüssel') : null),
        shown !== undefined ? h('div', {class: 'vm-secret'}, h('code', {}, shown || '(leer)')) : null),
      st.pw ? b('eye', shown !== undefined ? 'Passwort verbergen' : 'Passwort anzeigen', () => revealId('cred:' + c.id)) : null,
      st.pw ? b('copy', 'Passwort kopieren (wird nach 45 s aus der Zwischenablage gelöscht)', () => copyId('cred:' + c.id)) : null,
      b('edit', 'Bearbeiten', async () => { if (await credentialDialog(c)) load(); }),
      b('dots', 'Weitere Aktionen', ev => { const a = ev.currentTarget; popupMenu(a, [
        credFolders().length ? {label: 'Verschieben nach …', icon: 'folder', action: () => credMoveMenu(a, c, false, render)} : null,
        {label: 'Zugang löschen', icon: 'trash', action: async () => { if (await deleteCredential(c)) load(); }},
      ].filter(Boolean)); }));
    r.addEventListener('dragstart', ev => { dragItem = {item: c, isFolder: false}; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', c.id); });
    r.addEventListener('dragend', () => { dragItem = null; });
    return r;
  }
  function folderRow(f, depth, count) {
    const open = !collapsed.has(f.id);
    const b = (icon, title, fn) => h('button', {class: 'icon', title, onclick: ev => { ev.stopPropagation(); fn(ev); }}, ico(icon));
    const r = h('div', {class: 'row vm-row vm-folder' + (open ? ' open' : ''), draggable: 'true', style: {paddingLeft: `${14 + depth * 22}px`},
      onclick: () => { open ? collapsed.add(f.id) : collapsed.delete(f.id); saveCollapsed(); render(); }},
      h('span', {class: 'vm-chev'}, ico('chevron')),
      h('span', {class: 'vm-credico vm-foldico'}, ico('folder')),
      h('div', {class: 'label'}, h('div', {class: 't'}, f.name), h('div', {class: 's'}, count === 1 ? '1 Zugang' : `${count} Zugänge`)),
      b('plus', 'Neuer Zugang in diesem Ordner', async () => { if (await credentialDialog(null, {folder: f.id})) { collapsed.delete(f.id); saveCollapsed(); load(); } }),
      b('dots', 'Ordneraktionen', ev => { const a = ev.currentTarget; popupMenu(a, [
        {label: 'Unterordner anlegen …', icon: 'folderplus', action: async () => { if (await credFolderDialog(null, f.id)) { collapsed.delete(f.id); saveCollapsed(); render(); } }},
        {label: 'Umbenennen …', icon: 'edit', action: async () => { if (await credFolderDialog(f)) render(); }},
        {label: 'Verschieben nach …', icon: 'folder', action: () => credMoveMenu(a, f, true, render)},
        '-',
        {label: 'Ordner löschen', icon: 'trash', action: async () => { if (await deleteCredFolder(f)) render(); }},
      ]); }));
    r.addEventListener('dragstart', ev => { dragItem = {item: f, isFolder: true}; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', f.id); });
    r.addEventListener('dragend', () => { dragItem = null; });
    dropTarget(r, f.id);
    return r;
  }
  function dropTarget(el, folderId) {
    el.addEventListener('dragover', ev => { if (!dragItem) return; ev.preventDefault(); ev.stopPropagation(); el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', async ev => {
      ev.preventDefault(); ev.stopPropagation(); el.classList.remove('drop');
      const d = dragItem; dragItem = null;
      if (d && await moveCredItem(d.item, d.isFolder, folderId)) { if (folderId) collapsed.delete(folderId); saveCollapsed(); render(); }
    });
  }
  function saveCollapsed() { localStorage.setItem('vm.credFoldersClosed', JSON.stringify([...collapsed])); }

  function renderCreds() {
    const q = search.value.trim().toLowerCase();
    const match = c => !q || [c.name, c.user, c.note, credFolderPath(c.folder)].some(x => (x || '').toLowerCase().includes(q));
    const byName = (a, b) => a.name.localeCompare(b.name, 'de');
    const inFolder = id => credentials().filter(c => (credFolderById(c.folder) ? c.folder : undefined) === id && match(c)).sort(byName);
    const tree = credFolderTree();
    // Anzahl passender Zugänge je Ordner einschließlich Unterordnern
    const count = id => inFolder(id).length + tree.filter(t => t.folder.parent === id).reduce((n, t) => n + count(t.folder.id), 0);
    const rows = [];
    (function rec(parent, depth) {
      for (const {folder: f} of tree.filter(t => (credFolderById(t.folder.parent) ? t.folder.parent : undefined) === parent)) {
        const n = count(f.id);
        if (q && !n && !f.name.toLowerCase().includes(q)) continue;
        rows.push(folderRow(f, depth, n));
        if (!collapsed.has(f.id) || q) rec(f.id, depth + 1);
      }
      rows.push(...inFolder(parent).map(c => credRow(c, depth)));
    })(undefined, 0);
    const listEl = rows.length ? h('div', {class: 'rows'}, ...rows)
      : h('div', {class: 'vm-empty', style: {padding: '10px'}}, q ? 'Kein Zugang passt zur Suche.' : 'Noch keine Zugänge angelegt.');
    clear(credList).append(h('div', {class: 'group', style: {margin: 0}},
      h('div', {class: 'vm-head'}, h('h3', {}, 'Zugänge'),
        h('button', {onclick: async () => { if (await credFolderDialog(null)) render(); }}, ico('folderplus'), ' Neuer Ordner'),
        h('button', {class: 'suggested', onclick: async () => { if (await credentialDialog(null)) load(); }}, ico('plus'), ' Neuer Zugang')),
      h('p', {class: 'desc'}, 'Gespeicherte Anmeldedaten, die du in Verbindungen und Ordnern auswählen kannst – Ordner der Seitenleiste vererben sie an alles darunter. ' +
        'Ordner hier im Tresor dienen nur der Übersicht; Zugänge lassen sich per Ziehen oder über „…“ verschieben.'),
      listEl));
    // Ablegen auf freier Fläche der Liste = oberste Ebene
    dropTarget(credList.querySelector('.vm-head'), '');
  }

  function render() {
    renderCreds();
    const q = search.value.trim().toLowerCase();
    const shown = entries.filter(e => (!onlyStored.checked || e.pw || e.key || effectiveCred(e.conn)) &&
      (!q || [e.conn.name, e.conn.host, e.conn.user, pathOf(e.conn)].some(x => (x || '').toLowerCase().includes(q))));
    clear(list);
    if (!entries.length) { list.append(h('div', {class: 'vm-empty'}, 'Noch keine Verbindungen angelegt.')); return; }
    if (!shown.length) list.append(h('h3', {class: 'vm-sub'}, 'Verbindungen'), h('div', {class: 'vm-empty'}, onlyStored.checked && !q
      ? 'Für keine Verbindung sind eigene Zugangsdaten gespeichert oder ein Zugang zugeordnet. Haken oben entfernen, um alle Verbindungen zu sehen.'
      : 'Keine Treffer.'));
    if (shown.length) list.append(h('h3', {class: 'vm-sub'}, 'Verbindungen'), h('div', {class: 'rows'}, ...shown.map(rowFor)));
    if (orphans.length && !q) {
      list.append(h('div', {class: 'group', style: {marginTop: '16px'}},
        h('h3', {}, 'Einträge ohne Verbindung'),
        h('p', {class: 'desc'}, 'Diese Einträge gehören zu gelöschten Verbindungen und werden nicht mehr gebraucht.'),
        h('div', {class: 'rows'}, ...orphans.map(id => row(id.startsWith('key:') ? 'SSH-Schlüssel' : 'Passwort', id,
          h('button', {class: 'icon', title: 'Entfernen', onclick: () => removeOrphan(id)}, ico('trash')))),
          h('div', {class: 'row clickable', onclick: removeAllOrphans}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Alle entfernen')), ico('trash')))));
    }
  }

  function rowFor(e) {
    const c = e.conn;
    const where = pathOf(c);
    const secretBox = h('div', {class: 'vm-secret'});
    const shown = revealed.get(c.id);
    if (shown !== undefined) secretBox.append(h('code', {}, shown || '(leer)'));
    const pwLabel = e.key ? 'Passphrase' : c.type === 'teamviewer' ? 'Kennwort' : 'Passwort';
    const eff = effectiveCred(c);
    const badges = h('div', {class: 'vm-badges'},
      eff ? h('span', {class: 'vm-badge on'}, eff.from ? `Zugang „${eff.cred.name}“ (geerbt von „${eff.from.name}“)` : `Zugang „${eff.cred.name}“`) : null,
      e.pw ? h('span', {class: 'vm-badge on'}, eff ? `eigenes ${pwLabel} (ungenutzt)` : pwLabel) : eff ? null : h('span', {class: 'vm-badge'}, `kein ${pwLabel}`),
      e.key ? h('span', {class: 'vm-badge on'}, 'SSH-Schlüssel') : null);
    const b = (icon, title, fn) => h('button', {class: 'icon', title, onclick: fn}, ico(icon));
    return h('div', {class: 'row vm-row'},
      nodeIcon(c, accentColor()),
      h('div', {class: 'label'},
        h('div', {class: 't'}, c.name || '(ohne Namen)'),
        h('div', {class: 's'}, describe(c) + (where ? ' · ' + where : '')),
        badges, secretBox),
      e.pw ? b('eye', shown !== undefined ? `${pwLabel} verbergen` : `${pwLabel} anzeigen`, () => reveal(e)) : null,
      e.pw ? b('copy', `${pwLabel} kopieren (wird nach 45 s aus der Zwischenablage gelöscht)`, () => copy(e)) : null,
      b('edit', e.pw ? `${pwLabel} ändern` : `${pwLabel} hinterlegen`, () => setPw(e, pwLabel)),
      e.pw || e.key ? b('trash', 'Gespeicherte Zugangsdaten entfernen', () => removeEntry(e)) : null);
  }

  async function revealId(id) {
    if (revealed.has(id)) { revealed.delete(id); render(); return; }
    try {
      revealed.set(id, await withUnlock(() => invoke('secret_get', {id})) || '');
      render();
      timers.push(setTimeout(() => { if (revealed.delete(id)) render(); }, 30000));
    } catch (err) { toast(String(err)); }
  }
  async function copyId(id) {
    try {
      const pw = await withUnlock(() => invoke('secret_get', {id}));
      if (!pw) { toast('Kein Wert gespeichert'); return; }
      await clip.writeText(pw);
      toast('In die Zwischenablage kopiert – wird nach 45 Sekunden gelöscht', 3000);
      setTimeout(async () => { try { if (await clip.readText() === pw) await clip.writeText(''); } catch {} }, 45000);
    } catch (err) { toast(String(err)); }
  }
  async function reveal(e) {
    if (revealed.has(e.conn.id)) { revealed.delete(e.conn.id); render(); return; }
    try {
      revealed.set(e.conn.id, await withUnlock(() => invoke('secret_get', {id: e.conn.id})) || '');
      render();
      timers.push(setTimeout(() => { if (revealed.delete(e.conn.id)) render(); }, 30000));
    } catch (err) { toast(String(err)); }
  }
  async function copy(e) {
    try {
      const pw = await withUnlock(() => invoke('secret_get', {id: e.conn.id}));
      if (!pw) { toast('Kein Wert gespeichert'); return; }
      await clip.writeText(pw);
      toast('In die Zwischenablage kopiert – wird nach 45 Sekunden gelöscht', 3000);
      setTimeout(async () => { try { if (await clip.readText() === pw) await clip.writeText(''); } catch {} }, 45000);
    } catch (err) { toast(String(err)); }
  }
  async function setPw(e, label) {
    const a = h('input', {type: 'password', placeholder: `Neues ${label}`});
    const show = h('input', {type: 'checkbox', onchange: () => { a.type = show.checked ? 'text' : 'password'; }});
    const ok = await new Promise(res => openModal({title: `${label} für „${e.conn.name}“`, alert: true, onClose: r => res(r),
      body: h('div', {style: {display: 'grid', gap: '8px'}}, a, h('label', {class: 'vm-check'}, show, 'Eingabe anzeigen')),
      buttons: [{label: 'Abbrechen', value: null}, {label: 'Speichern', kind: 'suggested', default: true, action: () => a.value === '' ? (toast('Bitte einen Wert eingeben'), false) : a.value}]}));
    if (ok === null || ok === undefined) return;
    try {
      await withUnlock(() => invoke('secret_set', {id: e.conn.id, label: e.conn.name || '', value: ok}));
      revealed.delete(e.conn.id);
      toast(`${label} gespeichert`, 2000); load();
    } catch (err) { alertBox('Speichern fehlgeschlagen', String(err)); }
  }
  async function removeEntry(e) {
    const what = [e.pw && 'das Passwort', e.key && 'den SSH-Schlüssel'].filter(Boolean).join(' und ');
    if (!await confirmBox(`Zugangsdaten von „${e.conn.name}“ entfernen?`, `Entfernt ${what} dieser Verbindung. Die Verbindung selbst bleibt erhalten.`, 'Entfernen', true)) return;
    try {
      if (e.pw) await withUnlock(() => invoke('secret_clear', {id: e.conn.id}));
      if (e.key) await withUnlock(() => invoke('key_clear', {id: e.conn.id}));
      revealed.delete(e.conn.id);
      toast('Entfernt', 2000); load();
    } catch (err) { alertBox('Entfernen fehlgeschlagen', String(err)); }
  }
  async function removeOrphan(id) {
    try { await withUnlock(() => invoke('secret_clear', {id})); load(); } catch (err) { toast(String(err)); }
  }
  async function removeAllOrphans() {
    if (!await confirmBox('Alle Einträge ohne Verbindung entfernen?', `${orphans.length} Einträge werden aus dem Tresor gelöscht.`, 'Entfernen', true)) return;
    for (const id of orphans) { try { await withUnlock(() => invoke('secret_clear', {id})); } catch {} }
    load();
  }

  search.addEventListener('input', render);
  onlyStored.addEventListener('change', render);
  renderStatus();
  load();
}

// ---------- Synchronisation ----------
// Stand nach einer Änderung von außen (anderer Rechner) neu laden und anzeigen.
async function reloadFromBackend() {
  const st = await invoke('load_state');
  const selected = S.selected;
  Object.assign(S, {data: st.data, settings: st.settings || {}, customThemes: st.customThemes || {}, vault: st.vault,
    sync: st.sync, iconNames: st.icons || []});
  for (const n of S.iconNames) if (!S.icons[n]) S.icons[n] = await invoke('icon_url', {name: n});
  for (const c of S.data.children || []) if (c.type === 'folder') S.expanded.add(nodeKey(c));
  S.selected = selected && findNode(selected) ? selected : null;
  applyTheme(); App.applyLayout(); App.applyTermPrefs && App.applyTermPrefs();
  renderTree(); Plugins.apply(); updateVaultButton();
}

// Änderung aus einem anderen Fenster dieses Programms: still neu laden
listen('state-changed', () => { reloadFromBackend().catch(err => invoke('ui_log', {msg: 'Neuladen: ' + err})); });

listen('sync-pulled', async e => {
  try { await reloadFromBackend(); } catch (err) { invoke('ui_log', {msg: 'Sync-Neuladen: ' + err}); }
  const c = e.payload && e.payload.conflict;
  if (c) alertBox('Gleichzeitige Änderungen', `Die Sync-Datei wurde auf einem anderen Rechner geändert, während hier ebenfalls etwas geändert wurde. ` +
    `Der Stand aus der Sync-Datei wurde übernommen; der bisherige lokale Stand ist gesichert unter:\n${c}`);
  else toast('Änderungen aus der Sync-Datei übernommen', 3000);
});

// Seite „Synchronisation“ in den Einstellungen
function syncPage(rerender) {
  const st = S.sync || {};
  const wrap = h('div');
  const fmt = t => t ? new Date(t).toLocaleString('de-DE') : '–';
  const link = (t, s, icon, fn) => h('div', {class: 'row clickable', onclick: fn}, h('div', {class: 'label'}, h('div', {class: 't'}, t), s ? h('div', {class: 's'}, s) : null), ico(icon));
  const filters = [{name: 'Sync-Datei (.vmsync)', extensions: ['vmsync']}];

  async function apply(mode, path) {
    try {
      const r = await invoke('sync_set', {path, mode});
      S.sync = r.status;
      if (mode === 'open') {
        await reloadFromBackend();
        toast(r.conflict ? `Sync-Datei geladen. Der bisherige lokale Stand ist gesichert unter ${r.conflict}` : 'Sync-Datei geladen – Änderungen werden ab jetzt automatisch gespeichert', 6000);
      } else if (mode === 'create') toast('Sync-Datei angelegt – Änderungen werden ab jetzt automatisch gespeichert', 5000);
      else toast('Synchronisation beendet. Die Daten bleiben auf diesem Rechner erhalten.', 5000);
      S.settings = (await invoke('load_state')).settings || S.settings;
      rerender();
    } catch (e) { alertBox('Synchronisation', String(e)); }
  }
  async function openExisting() {
    const f = await dlg.open({multiple: false, filters});
    if (!f) return;
    if (!await confirmBox('Sync-Datei laden?', 'Verbindungen, gemeinsame Einstellungen, Themes, Symbole und der Tresor werden aus der Datei übernommen. ' +
      'Der bisherige Stand auf diesem Rechner wird vorher als Sicherung im Konfigurationsordner abgelegt.', 'Laden')) return;
    apply('open', f);
  }
  async function createNew() {
    const f = await dlg.save({defaultPath: 'c-connect.vmsync', filters});
    if (f) apply('create', f.toLowerCase().endsWith('.vmsync') ? f : f + '.vmsync');
  }
  async function syncNow() {
    S.sync = await invoke('sync_now');
    toast(S.sync.error ? 'Fehler: ' + S.sync.error : 'Abgeglichen', 3000);
    rerender();
  }

  const rows = [];
  if (st.active) {
    rows.push(row('Sync-Datei', st.file),
      row('Zuletzt abgeglichen', st.error ? `Fehler: ${st.error}` : fmt(st.lastSync), h('button', {onclick: syncNow}, 'Jetzt abgleichen')),
      link('Andere Sync-Datei laden …', 'Vorhandene .vmsync-Datei eines anderen Rechners übernehmen', 'upload', openExisting),
      link('Synchronisation beenden', 'Die Datei bleibt erhalten; dieser Rechner arbeitet wieder nur lokal', 'x', async () => {
        if (await confirmBox('Synchronisation beenden?', 'Änderungen auf diesem Rechner werden nicht mehr in die Sync-Datei geschrieben.', 'Beenden')) apply('off', null);
      }));
  } else {
    rows.push(
      link('Neue Sync-Datei anlegen …', 'Am ersten Rechner: aktuellen Stand in eine Datei im Cloud-/Sync-Ordner schreiben', 'save', createNew),
      link('Vorhandene Sync-Datei laden …', 'Auf weiteren Rechnern: dieselbe Datei auswählen', 'upload', openExisting));
  }
  const warn = st.active && S.vault.backend !== 'vault'
    ? h('div', {class: 'vm-warn'}, ico('key'), h('div', {},
        `Passwörter liegen zurzeit im ${storeName()} und werden deshalb nicht synchronisiert. `,
        h('a', {href: '#', onclick: ev => { ev.preventDefault(); rerender('creds'); }}, 'Eigenen Tresor verwenden …')))
    : null;
  wrap.append(...[group('Synchronisation',
    'Eine Datei (z. B. in Nextcloud, Dropbox, OneDrive oder Syncthing) hält mehrere Rechner – Linux, Windows und macOS – auf demselben Stand. ' +
    'Sie wird beim Start geladen und bei jeder Änderung automatisch gespeichert; Änderungen anderer Rechner erscheinen nach wenigen Sekunden.',
    ...rows), warn,
    group('Was wird synchronisiert?', null,
      row('Synchronisiert', 'Verbindungen und Ordner, eigener Tresor (bleibt mit dem Masterpasswort verschlüsselt), Themes, eigene Symbole, Theme-Auswahl, SFTP-Standard, Terminal-Schriftgröße und Verlauf'),
      row('Nur auf diesem Rechner', 'Terminal-Schriftart, SSH-Agent, Breite der Seitenleiste, RDP/VNC-Startwerte, Zugangsdaten im System-Schlüsselbund'))].filter(Boolean));
  return wrap;
}
