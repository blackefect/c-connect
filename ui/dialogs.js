'use strict';
// Dialoge, Menüs, Rückfragen, Verbindungsdialog, Import/Export

// ---------- Dialog-Grundgerüst ----------
const modalStack = [];   // nur der oberste Dialog reagiert auf Enter/Escape
function openModal({title, body, buttons = [], cls = '', onClose, closeButton = true, alert = false}) {
  overlayOpened();
  const back = h('div', {class: 'modal-back'});
  const foot = buttons.length ? h('div', {class: 'mfoot'}) : null;
  const box = h('div', {class: `modal ${alert ? 'alert' : ''} ${cls}`, role: 'dialog'},
    h('div', {class: 'mhead'}, h('h2', {}, title || ''),
      closeButton ? h('button', {class: 'icon', title: 'Schließen', onclick: () => close(null)}, ico('x')) : null),
    h('div', {class: 'mbody'}, body), foot);
  let closed = false;
  function close(result) {
    if (closed) return; closed = true;
    back.remove(); overlayClosed();
    document.removeEventListener('keydown', onKey, true);
    const i = modalStack.indexOf(box); if (i >= 0) modalStack.splice(i, 1);
    onClose && onClose(result);
  }
  for (const b of buttons) {
    const btn = h('button', {class: b.kind || '', onclick: async () => {
      if (b.action) { const r = await b.action(); if (r === false) return; close(r === undefined ? b.value : r); }
      else close(b.value);
    }}, b.label);
    if (b.default) btn.dataset.default = '1';
    foot.append(btn);
  }
  function onKey(e) {
    if (modalStack[modalStack.length - 1] !== box) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(null); }
    if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') {
      const d = foot && foot.querySelector('[data-default]');
      if (d && document.activeElement && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); d.click(); }
    }
  }
  document.addEventListener('keydown', onKey, true);
  modalStack.push(box);
  back.append(box);
  back.addEventListener('mousedown', e => { if (e.target === back) close(null); });
  $('#overlays').append(back);
  setTimeout(() => { const f = box.querySelector('input:not([type=checkbox]):not([type=color]),select,textarea'); (f || box).focus(); }, 30);
  return {close, box};
}
function alertBox(title, text) {
  return new Promise(res => openModal({title, alert: true, body: h('p', {}, text),
    buttons: [{label: 'OK', kind: 'suggested', value: true, default: true}], onClose: () => res()}));
}
function confirmBox(title, text, okLabel = 'OK', destructive = false) {
  return new Promise(res => openModal({title, alert: true, body: h('p', {}, text), onClose: r => res(!!r),
    buttons: [{label: 'Abbrechen', value: false}, {label: okLabel, kind: destructive ? 'destructive' : 'suggested', value: true, default: true}]}));
}
function promptBox(title, text, {value = '', password = false, okLabel = 'OK', placeholder = ''} = {}) {
  const inp = h('input', {type: password ? 'password' : 'text', value, placeholder});
  return new Promise(res => openModal({title, alert: true, body: h('div', {}, text ? h('p', {}, text) : null, inp),
    onClose: r => res(r === null || r === undefined ? null : r),
    buttons: [{label: 'Abbrechen', value: null}, {label: okLabel, kind: 'suggested', default: true, action: () => inp.value}]}));
}

// Benutzer und Passwort gemeinsam abfragen (SSH ohne eingetragenen Benutzer); null = abgebrochen
function loginBox(title, text, {user = '', password = true} = {}) {
  const u = h('input', {type: 'text', value: user, placeholder: 'Benutzer', autocapitalize: 'off', spellcheck: false});
  const p = h('input', {type: 'password', placeholder: 'Passwort (leer = Schlüssel/Agent oder später fragen)'});
  const body = h('div', {style: {display: 'grid', gap: '8px'}}, text ? h('p', {}, text) : null, u, password ? p : null);
  setTimeout(() => { u.focus(); u.select(); }, 40);
  return new Promise(res => openModal({title, alert: true, body,
    onClose: r => res(r || null),
    buttons: [{label: 'Abbrechen', value: null}, {label: 'Anmelden', kind: 'suggested', default: true, action: () => {
      const name = u.value.trim();
      u.classList.toggle('error', !name);
      if (!name) return false;
      return {user: name, password: password ? p.value : null};
    }}]}));
}

// ---------- Menüs ----------
function popupMenu(anchor, items, {x, y} = {}) {
  overlayOpened();
  const pop = h('div', {class: 'popover'});
  for (const it of items) {
    if (it === '-') { pop.append(h('hr')); continue; }
    if (!it) continue;
    if (it.header) { pop.append(h('div', {class: 'mh'}, it.header)); continue; }
    pop.append(h('div', {class: 'mi', onclick: () => { close(); it.action(); }},
      it.icon ? ico(it.icon) : null, it.label, it.key ? h('span', {class: 'k'}, it.key) : null));
  }
  document.body.append(pop);
  const r = anchor ? anchor.getBoundingClientRect() : {left: x, bottom: y, right: x};
  let left = anchor ? r.right - pop.offsetWidth : x, top = anchor ? r.bottom + 4 : y;
  left = Math.max(4, Math.min(left, innerWidth - pop.offsetWidth - 4));
  top = Math.max(4, Math.min(top, innerHeight - pop.offsetHeight - 4));
  Object.assign(pop.style, {left: left + 'px', top: top + 'px'});
  let closed = false;
  function close() { if (closed) return; closed = true; pop.remove(); overlayClosed(); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); }
  const outside = e => { if (!pop.contains(e.target)) close(); };
  // Esc schließt nur das Menü und geht nicht weiter (sonst landet es z. B. im SSH-Terminal)
  const esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', esc, true); });
  return {close, el: pop};
}
function popoverPanel(anchor, content) {
  overlayOpened();
  const pop = h('div', {class: 'popover', style: {padding: '12px'}}, content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  Object.assign(pop.style, {left: Math.max(4, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 4)) + 'px', top: (r.bottom + 4) + 'px'});
  let closed = false;
  function close() { if (closed) return; closed = true; pop.remove(); overlayClosed(); document.removeEventListener('mousedown', outside, true); }
  const outside = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', outside, true));
  return {close, el: pop};
}

// ---------- Formular-Bausteine ----------
function row(title, subtitle, ...right) {
  return h('div', {class: 'row'}, h('div', {class: 'label'}, h('div', {class: 't'}, title),
    subtitle ? h('div', {class: 's'}, subtitle) : null), ...right);
}
function switchEl(checked, onchange, disabled = false) {
  const inp = h('input', {type: 'checkbox', checked, disabled, onchange: () => onchange(inp.checked)});
  return h('label', {class: 'switch'}, inp, h('span'));
}
function group(title, desc, ...rows) {
  return h('div', {class: 'group'}, title ? h('h3', {}, title) : null, desc ? h('p', {class: 'desc'}, desc) : null,
    h('div', {class: 'rows'}, ...rows));
}
function selectEl(options, value, onchange) {
  const s = h('select', {onchange: () => onchange(s.value)},
    ...options.map(([v, l]) => h('option', {value: v, selected: v === value}, l)));
  return s;
}
function pwPair(placeholder1 = 'Neues Masterpasswort (mind. 8 Zeichen)') {
  const a = h('input', {type: 'password', placeholder: placeholder1});
  const b = h('input', {type: 'password', placeholder: 'Wiederholen'});
  return {a, b, el: h('div', {style: {display: 'grid', gap: '8px'}}, a, b)};
}

// ---------- Tresor ----------
let unlocking = null;
function unlockVault(error) {
  if (unlocking && !error) return unlocking;
  unlocking = new Promise(res => {
    const inp = h('input', {type: 'password', placeholder: 'Masterpasswort'});
    const msg = h('p', {}, error || 'Masterpasswort für deine Zugangsdaten eingeben.');
    openModal({title: 'Tresor entsperren', alert: true, body: h('div', {}, msg, inp),
      onClose: r => { if (r !== 'retry') { unlocking = null; res(!!r); } },
      buttons: [{label: 'Abbrechen', value: false}, {label: 'Entsperren', kind: 'suggested', default: true, action: async () => {
        try { S.vault = await invoke('vault_unlock', {password: inp.value}); updateVaultButton(); return true; }
        catch (e) { msg.textContent = e + ' Bitte erneut versuchen.'; inp.value = ''; inp.focus(); return false; }
      }}]});
  });
  return unlocking;
}
async function withUnlock(fn) {
  for (let i = 0; i < 5; i++) {
    try { return await fn(); }
    catch (e) {
      if (String(e).includes('VAULT_LOCKED')) {
        if (!await unlockVault()) throw 'Tresor gesperrt – abgebrochen.';
      } else throw e;
    }
  }
}
// Sperrzustand des Tresors: Symbol des Plugins „Passwortmanager“ in der Plugin-Leiste
function updateVaultButton() {
  if (typeof Plugins !== 'undefined') Plugins.refreshBar();
  document.dispatchEvent(new CustomEvent('vaultchange'));
}
listen('vault-changed', e => { S.vault = e.payload; updateVaultButton(); toast('Tresor automatisch gesperrt'); });

// ---------- Host-Key ----------
function hostKeyDialog(ev) {
  const entry = ev.port === 22 ? ev.host : `[${ev.host}]:${ev.port}`;
  return confirmBox('Unbekannter Host',
    `Mit ${entry} wurde noch nie verbunden.\n\n${ev.algorithm}\n${ev.fingerprint}\n\n` +
    'Dem Host vertrauen und den Schlüssel in ~/.ssh/known_hosts speichern?', 'Vertrauen und verbinden');
}

// ---------- Verbindungsdialog ----------
// preset: Vorbelegung einer neuen Verbindung (z. B. Name und Host aus dem IPAM)
function itemDialog(node, kind, parentColor, onSave, parentFolder, preset = null) {
  const editing = !!node;
  const isFolder = editing ? node.type === 'folder' : kind === 'folder';
  const d = editing ? JSON.parse(JSON.stringify(node)) :
    isFolder ? {type: 'folder', name: '', children: []} :
    Object.assign({type: kind, id: uid(), name: '', host: '', port: DEFAULT_PORTS[kind], user: '', keyMode: 'none', key: '', domain: ''}, preset || {});
  if (!isFolder && !d.keyMode) d.keyMode = d.key ? 'file' : 'none';
  let icon = d.icon || null, color = d.color || null, hasPw = false, keyInfo = {has: false};

  const name = h('input', {value: d.name || '', placeholder: 'Name'});
  const typeSel = selectEl(connTypes(d.type), d.type, () => { if (+port.value === DEFAULT_PORTS[lastType]) port.value = DEFAULT_PORTS[typeSel.value]; lastType = typeSel.value; update(); });
  let lastType = d.type;
  const host = h('input', {value: d.host || ''});
  const port = h('input', {type: 'number', min: 1, max: 65535, value: d.port || DEFAULT_PORTS[d.type] || 22, style: {maxWidth: '120px'}});
  const user = h('input', {value: d.user || ''});
  const domain = h('input', {value: d.domain || ''});
  const pw = h('input', {type: 'password', placeholder: 'Leer lassen = nicht speichern'});
  const forget = h('input', {type: 'checkbox'});
  const forgetRow = row('Gespeichertes Passwort löschen', null, h('label', {class: 'switch'}, forget, h('span')));
  const hostRow = row('Host oder IP', null, host), portRow = row('Port', null, port), userRow = row('Benutzer', null, user);
  const domainRow = row('Domäne (optional)', null, domain), pwRow = row('Passwort', null, pw);
  const credDesc = h('p', {class: 'desc'});

  // --- Zugang aus dem Tresor (Passwortmanager) und Vererbung ---
  const inh = editing ? inheritedCred(node) : inheritedCred(null, parentFolder || S.data);
  const inhText = inh ? `„${inh.cred.name}“${inh.cred.user ? ' (' + inh.cred.user + ')' : ''} aus Ordner „${inh.from.name}“` : null;
  const credSel = h('select');
  let credValue = isFolder ? (d.cred || '') : (d.cred || 'inherit');
  function fillCredSel() {
    clear(credSel).append(...(isFolder
      ? [['', `Vom übergeordneten Ordner übernehmen${inhText ? ': ' + inhText : ' (dort ist keiner festgelegt)'}`], ['none', 'Keiner – Vererbung hier unterbrechen']]
      : [['inherit', inhText ? `Vom Ordner erben: ${inhText}` : 'Vom Ordner erben (keiner festgelegt → eigene Angaben unten)'], ['own', 'Eigene Angaben (nicht erben)'], ['none', 'Keine Zugangsdaten (z. B. nur SSH-Schlüssel)']]
    ).map(([v, l]) => h('option', {value: v}, l)));
    if (credentials().length) {
      const els = credOptionEls(c => `${c.name}${c.user ? ' · ' + c.user : ''}${c.hasKey ? ' · mit SSH-Schlüssel' : ''}`);
      const loose = els.filter(e => e.tagName === 'OPTION');
      credSel.append(...(loose.length ? [h('optgroup', {label: 'Zugänge aus dem Tresor'}, ...loose)] : []), ...els.filter(e => e.tagName !== 'OPTION'));
    }
    if (credValue && !['', 'none', 'inherit', 'own'].includes(credValue) && !credById(credValue))
      credSel.append(h('option', {value: credValue}, '(gelöschter Zugang)'));
    credSel.append(h('option', {value: '__new'}, 'Neuen Zugang anlegen …'));
    credSel.value = credValue;
  }
  credSel.addEventListener('change', async () => {
    if (credSel.value === '__new') {
      const c = await credentialDialog(null);
      if (c) credValue = c.id;
      fillCredSel();
    } else credValue = credSel.value;
    update();
  });
  fillCredSel();
  const credInfo = row('Anmeldung über Zugang', ' ');
  function currentCred() {   // wirksamer Zugang mit der Auswahl im Dialog
    if (isFolder) return null;
    if (credValue === 'own' || credValue === 'none') return null;
    if (credValue === 'inherit') return inh;
    const c = credById(credValue); return c ? {cred: c, from: null} : null;
  }

  // --- Web-Oberfläche: Anmeldung nur über Zugänge aus dem Tresor ---
  let webCredValue = d.webCred || (d.cred && credById(d.cred) ? d.cred : '');
  const webSel = h('select');
  function fillWebSel() {
    clear(webSel).append(h('option', {value: ''}, 'Nicht automatisch ausfüllen'),
      ...credOptionEls());
    if (webCredValue && !credById(webCredValue)) webSel.append(h('option', {value: webCredValue}, '(gelöschter Zugang)'));
    webSel.append(h('option', {value: '__new'}, 'Neuen Zugang anlegen …'));
    webSel.value = webCredValue;
  }
  webSel.addEventListener('change', async () => {
    if (webSel.value === '__new') { const c = await credentialDialog(null); if (c) webCredValue = c.id; fillWebSel(); }
    else webCredValue = webSel.value;
  });
  fillWebSel();
  const webGroup = group('Anmeldung auf der Seite',
    'Zugangsdaten kommen aus dem Passworttresor. Im geöffneten Tab füllt das Schlüsselsymbol oben rechts einen beliebigen Zugang ins Anmeldeformular ein.',
    row('Beim Öffnen automatisch ausfüllen', 'Nur auf dieser Adresse, nie auf fremden Seiten', webSel));

  // --- Dateibereich (SFTP) neben dem SSH-Terminal, je Verbindung ---
  const sftpSel = selectEl([['', 'Wie in den Einstellungen'], ['on', 'Immer öffnen'], ['off', 'Nie öffnen']], d.sftpPanel || '', () => {});
  const sftpGroup = h('div', {class: 'group'}, h('h3', {}, 'Dateien (SFTP)'),
    h('p', {class: 'desc'}, `Standard laut Einstellungen: ${S.settings.sftpWithSsh !== false ? 'an' : 'aus'}. Hier für diese Verbindung festlegen.`),
    h('div', {class: 'rows'}, row('SFTP-Dateibereich parallel öffnen', 'Neben dem Terminal, über dieselbe Anmeldung', sftpSel)));

  // --- Befehlsgruppen (SSH und lokale Shell): Befehle im Tab neben „System aktualisieren“ ---
  const cmdPicker = cmdGroupPicker(d.cmdGroups, () => editing ? cmdInherited(node) : cmdInherited(null, parentFolder || S.data));
  const cmdGroup = h('div', {class: 'group'}, h('h3', {}, isFolder ? 'Befehle für enthaltene Verbindungen' : 'Befehle'),
    h('p', {class: 'desc'}, isFolder
      ? 'Diese Befehlsgruppen gelten für alle SSH-Verbindungen und lokalen Shells in diesem Ordner und in Unterordnern – zusätzlich zu deren eigenen.'
      : 'Befehlsgruppen, deren Befehle im Tab zur Auswahl stehen; Gruppen übergeordneter Ordner gelten mit. Ist in einer Gruppe ein Update-Befehl markiert, nutzt ihn „System aktualisieren“ im Befehlsmenü des Tabs; sonst wird die Paketverwaltung des Hosts erkannt.'),
    cmdPicker.el,
    h('div', {style: {marginTop: '8px'}}, h('button', {onclick: async () => {
      const before = JSON.stringify((editing && node.cmdGroups) || null);
      const keep = cmdPicker.values();
      await new Promise(r => openPreferences('cmds', null, r));
      // in der Verwaltung für diesen Host geänderte Zuweisung übernehmen, sonst die Auswahl hier behalten
      const after = (editing && node.cmdGroups) || null;
      cmdPicker.set(JSON.stringify(after) !== before ? after : keep);
    }}, ico('gear'), ' Befehlsgruppen verwalten …')));

  // --- Terminal (nur SSH): Farben, Schrift und Cursor je Verbindung, leer = wie in den Einstellungen ---
  const gp = termPrefs(null), curName = currentTheme().name;
  const tThemeSel = h('select', {onchange: () => termPreview()}, h('option', {value: ''}, `Wie in den Einstellungen (${curName})`),
    ...orderedThemes().map(([k, t]) => h('option', {value: k, selected: k === d.termTheme}, t.name)));
  if (d.termTheme && !allThemes()[d.termTheme]) tThemeSel.append(h('option', {value: d.termTheme, selected: true}, '(gelöschtes Theme)'));
  const tFont = h('input', {value: d.termFontFamily || '', placeholder: S.settings.terminalFontFamily || 'monospace', oninput: () => termPreview()});
  const tSize = h('input', {type: 'number', min: 6, max: 40, value: d.termFontSize || '', placeholder: gp.fontSize, style: {maxWidth: '90px'}, oninput: () => termPreview()});
  const tLine = h('input', {type: 'number', min: 1, max: 2, step: 0.05, value: d.termLineHeight || '', placeholder: gp.lineHeight, style: {maxWidth: '90px'}, oninput: () => termPreview()});
  const curLabel = Object.fromEntries(TERM_CURSORS)[gp.cursorStyle];
  const tCursor = selectEl([['', `Wie in den Einstellungen (${curLabel})`], ...TERM_CURSORS], d.termCursor || '', () => termPreview());
  const tBlink = selectEl([['', `Wie in den Einstellungen (${gp.cursorBlink ? 'an' : 'aus'})`], ['on', 'An'], ['off', 'Aus']], d.termBlink || '', () => {});
  const tScroll = h('input', {type: 'number', min: 1000, max: 500000, step: 1000, value: d.termScrollback || '', placeholder: gp.scrollback, style: {maxWidth: '120px'}});
  const tPreview = h('pre', {class: 'term-preview'});
  function termValues() {
    const v = {};
    if (tThemeSel.value) v.termTheme = tThemeSel.value;
    if (tFont.value.trim()) v.termFontFamily = tFont.value.trim();
    if (+tSize.value) v.termFontSize = Math.max(6, Math.min(40, Math.round(+tSize.value)));
    if (+tLine.value) v.termLineHeight = Math.max(1, Math.min(2, +tLine.value));
    if (tCursor.value) v.termCursor = tCursor.value;
    if (tBlink.value) v.termBlink = tBlink.value;
    if (+tScroll.value) v.termScrollback = Math.max(1000, Math.min(500000, Math.round(+tScroll.value)));
    return v;
  }
  function termPreview() {
    const tp = termPrefs(termValues()), t = tp.theme, p = t.palette;
    const span = (i, txt, bold) => `<span style="color:${cssColor(p[i])};${bold ? 'font-weight:bold' : ''}">${txt}</span>`;
    const cc = cssColor(t.cursor || t.fg);
    const cur = {block: `background:${cc}`, underline: `border-bottom:2px solid ${cc}`, bar: `border-left:2px solid ${cc}`}[tp.cursorStyle];
    Object.assign(tPreview.style, {background: t.bg, color: t.fg, fontFamily: tp.fontFamily, fontSize: tp.fontSize + 'px', lineHeight: tp.lineHeight});
    tPreview.innerHTML = `${span(10, 'test@server', 1)}:${span(12, '~', 1)}$ ls --color\n${span(12, 'Ordner', 1)}  ${span(10, 'skript.sh', 1)}  datei.txt  ${span(1, 'fehler.log')}\n` +
      `${span(10, 'test@server', 1)}:${span(12, '~', 1)}$ <span style="${cur}">&nbsp;</span>`;
  }
  const termGroup = h('div', {class: 'group'}, h('h3', {}, 'Terminal'),
    h('p', {class: 'desc'}, 'Nur für diese Verbindung. Leere Felder übernehmen die Werte aus Einstellungen › Darstellung › Terminal.'),
    h('div', {class: 'rows'}, h('div', {class: 'row stack'}, tPreview),
      row('Farbschema', 'Eines der Themes, auch eigene', tThemeSel), row('Schriftart', null, tFont), row('Schriftgröße', null, tSize),
      row('Zeilenhöhe', null, tLine), row('Cursor', null, tCursor), row('Cursor blinkt', null, tBlink), row('Verlauf (Scrollback)', 'Zeilen', tScroll)));
  termPreview();

  // --- Lokale Shell: Programm und Startordner ---
  const shellCmd = h('input', {value: d.command || '', placeholder: S.platform === 'windows' ? 'Standard: PowerShell – z. B. cmd.exe oder wsl.exe' : 'Standard: Login-Shell – z. B. /bin/zsh, fish oder htop'});
  const shellDir = h('input', {value: d.cwd || '', placeholder: 'Standard: Benutzerordner (~)'});
  const shellBrowse = h('button', {onclick: async () => { const f = await dlg.open({directory: true, multiple: false}); if (f) shellDir.value = f; }}, 'Durchsuchen …');
  const shellGroup = group('Lokale Shell',
    S.platform === 'linux' ? 'Öffnet ein Terminal auf diesem Rechner (im Flatpak auf dem System, nicht in der Sandbox).' : 'Öffnet ein Terminal auf diesem Rechner.',
    row('Programm', 'Leer = Standard-Shell; Argumente wie in der Shell, z. B. bash --norc', shellCmd),
    row('Startordner', null, shellDir, shellBrowse));

  // --- SSH-Schlüssel ---
  // „Aus der Schlüsselverwaltung“ nur mit Plugin „SSH-Schlüssel“ (oder wenn die Verbindung es schon nutzt)
  const libOn = Plugins.on('sshkeys') || d.keyMode === 'library';
  // iPadOS/Android: kein SSH-Agent, und Dateien aus der Dateiauswahl sind nur kurz lesbar –
  // dort nur eingebettete Schlüssel und die Schlüsselverwaltung (vorhandene Einträge bleiben wählbar)
  const mob = isMobile(), keep = m => !mob || d.keyMode === m;
  const keyMode = selectEl([['none', mob ? 'Keiner (Passwort)' : 'Keiner (Agent/Passwort)'], ...(libOn ? [['library', 'Aus der Schlüsselverwaltung']] : []),
    keep('file') ? ['file', 'Schlüsseldatei'] : null, ['embedded', 'Eingebettet (im Speicher für Zugangsdaten)'],
    keep('bitwarden') ? ['bitwarden', 'Bitwarden SSH-Agent'] : null].filter(Boolean), d.keyMode, () => update());
  const libSel = h('select', {onchange: () => updatePushRow()});
  function fillLibSel(sel) {
    clear(libSel).append(h('option', {value: ''}, sshKeys().length ? 'Schlüssel wählen …' : 'Noch keine Schlüssel – „Neu …“ oder „Importieren …“'),
      ...sshKeys().map(k => h('option', {value: k.id, selected: k.id === sel}, `${k.name} · ${k.label || 'Schlüssel'}`)));
    if (sel && !sshKeyById(sel)) libSel.append(h('option', {value: sel, selected: true}, 'Gelöschter Schlüssel'));
  }
  fillLibSel(d.keyMode === 'library' ? d.keyRef : '');
  const libNew = h('button', {onclick: async () => { const k = await sshKeyNewDialog({name: label()}); if (k) { fillLibSel(k.id); updatePushRow(); } }}, 'Neu …');
  const libImp = h('button', {onclick: async () => { const k = await sshKeyImportDialog(); if (k) { fillLibSel(k.id); updatePushRow(); } }}, 'Importieren …');
  const libRow = h('div', {class: 'row stack'}, h('div', {class: 'dim small'}, 'Schlüssel aus der Schlüsselverwaltung'),
    h('div', {class: 'sk-pick'}, libSel, libNew, libImp));
  const keyFile = h('input', {value: d.key || '', placeholder: '~/.ssh/id_ed25519'});
  const browse = h('button', {onclick: async () => { const f = await dlg.open({multiple: false, defaultPath: '~/.ssh'}); if (f) keyFile.value = f; }}, 'Durchsuchen …');
  const keyFileRow = row('Schlüsseldatei', null, keyFile, browse);
  keyFile.addEventListener('input', () => updatePushRow());
  browse.addEventListener('click', () => setTimeout(() => updatePushRow(), 800));
  const keyStatus = row('Eingebetteter Schlüssel', 'Kein Schlüssel gespeichert');
  const keyActions = h('div', {class: 'row', style: {flexWrap: 'wrap', gap: '6px'}});
  const bwStatus = row('Bitwarden-Agent', '');
  let bwSelected = d.agentKey || '';
  const bwSel = h('select', {onchange: () => { bwSelected = bwSel.value; }});
  const bwRow = row('Schlüssel aus Bitwarden', 'Leer = alle Schlüssel des Agenten anbieten', bwSel);
  bwSel.addEventListener('change', () => update());
  // öffentlichen Schlüssel auf den Server bringen (wie ssh-copy-id)
  const pushBtn = h('button', {onclick: () => pushKey()}, ico('upload'), ' Übertragen …');
  const pushRow = row('Auf den Server übertragen', 'Trägt den öffentlichen Schlüssel in ~/.ssh/authorized_keys ein – einmalig mit Passwort anmelden', pushBtn);
  const newKeyBtn = h('button', {onclick: () => newKeyAndPush()}, ico('key'), ' Erzeugen und übertragen …');
  const newKeyRow = row('Neuer Schlüssel für diesen Host', 'Erzeugt einen Ed25519-Schlüssel (eingebettet) und trägt ihn auf dem Server ein', newKeyBtn);
  const keysGroup = h('div', {class: 'group'}, h('h3', {}, 'SSH-Schlüssel'), h('p', {class: 'desc', id: 'keydesc'}),
    h('div', {class: 'rows'}, row('Anmeldung', null, keyMode), newKeyRow, libRow, keyFileRow, keyStatus, keyActions, bwStatus, bwRow, pushRow));

  // --- SSH-Algorithmen je Verbindung (z. B. für ältere Geräte) ---
  const ALGO_CATS = [['kex', 'Schlüsselaustausch (KEX)'], ['hostKey', 'Host-Schlüssel'], ['cipher', 'Verschlüsselung'], ['mac', 'Integrität (MAC)']];
  const algoState = {};
  const algoRows = h('div', {class: 'rows'}, row('Lädt …', null));
  const algoGroup = h('div', {class: 'group'}, h('h3', {}, 'SSH-Algorithmen'),
    h('p', {class: 'desc'}, 'Welche Verfahren C-Connect mit diesem Server aushandeln darf. „Standard“ nutzt die sicheren Vorgaben. Alte Geräte (Switches, NAS, ältere OpenSSH) brauchen oft einen Eintrag, der mit „nicht Standard“ markiert ist, z. B. diffie-hellman-group14-sha1 oder aes128-cbc. Weiter oben stehende Verfahren haben Vorrang.'),
    algoRows);
  (async () => {
    try { S.sshAlgos ||= await invoke('ssh_algorithms'); } catch (e) { clear(algoRows).append(row('Nicht verfügbar', String(e))); return; }
    clear(algoRows);
    for (const [cat, title] of ALGO_CATS) {
      const {default: def, all} = S.sshAlgos[cat];
      const saved = (d.sshAlgos && d.sshAlgos[cat]) || null;
      // gespeicherte Auswahl in ihrer Reihenfolge zuerst, dann der Rest
      const order = saved ? [...saved.filter(n => all.includes(n)), ...all.filter(n => !saved.includes(n))] : all;
      const checked = new Set(saved || def);
      const boxes = order.map(n => h('input', {type: 'checkbox', checked: checked.has(n), value: n, onchange: () => summary()}));
      const list = h('div', {class: 'algo-list'}, ...order.map((n, i) => h('label', {class: 'check'}, boxes[i],
        h('span', {class: 'mono'}, n), def.includes(n) ? null : h('span', {class: 'dim small'}, 'nicht Standard'))));
      const listRow = h('div', {class: 'row stack'}, list);
      const sel = selectEl([['', 'Standard'], ['custom', 'Eigene Auswahl']], saved ? 'custom' : '', () => { listRow.classList.toggle('hidden', !sel.value); summary(); });
      const head = row(title, '…', sel); // Untertitel nötig, sonst legt row() kein .s an (summary() schreibt hinein)
      const summary = () => {
        const n = boxes.filter(b => b.checked).length;
        head.querySelector('.s').textContent = sel.value ? `${n} von ${all.length} erlaubt` : `Vorgabe: ${def.length} Verfahren`;
      };
      listRow.classList.toggle('hidden', !saved);
      summary();
      algoState[cat] = {sel, boxes, title};
      algoRows.append(head, listRow);
    }
  })();
  // null = Fehler (Kategorie ohne Auswahl), sonst Objekt (evtl. leer)
  function algoValues() {
    if (!Object.keys(algoState).length) return Object.assign({}, d.sshAlgos || {}); // Liste noch nicht geladen
    const v = {};
    for (const [cat, {sel, boxes, title}] of Object.entries(algoState)) {
      if (!sel.value) continue;
      const names = boxes.filter(b => b.checked).map(b => b.value);
      if (!names.length) { toast(`SSH-Algorithmen: Bei „${title}“ mindestens einen Eintrag auswählen oder „Standard“ wählen.`); return null; }
      v[cat] = names;
    }
    return v;
  }

  async function refreshKey() {
    try { keyInfo = await withUnlock(() => invoke('key_info', {id: d.id})); } catch { keyInfo = {has: false}; }
    const s = keyStatus.querySelector('.s');
    s.textContent = keyInfo.has ? `${keyInfo.type || 'Schlüssel'}${keyInfo.encrypted ? ' (mit Passphrase)' : ''} · ${keyInfo.fingerprint || 'Fingerabdruck nach Eingabe der Passphrase'}` : 'Kein Schlüssel gespeichert';
    updatePushRow();
    clear(keyActions).append(...[
      h('button', {onclick: genKey}, 'Neu erzeugen (Ed25519)'),
      h('button', {onclick: importKeyFile}, 'Aus Datei importieren …'),
      h('button', {onclick: pasteKey}, 'Einfügen …'),
      keyInfo.has && keyInfo.public ? h('button', {onclick: () => showPublic(keyInfo.public)}, 'Öffentlichen Schlüssel zeigen') : null,
      keyInfo.has ? h('button', {onclick: exportKey}, 'Speichern unter …') : null,
      keyInfo.has ? h('button', {class: 'destructive', onclick: removeKey}, 'Entfernen') : null].filter(Boolean));
  }
  const label = () => name.value.trim() || host.value.trim() || 'Verbindung';
  // Kommentar des Schlüssels: nur unkritische Zeichen (er landet in authorized_keys)
  const keyComment = () => `${(user.value.trim() || 'user').replace(/[^\w.@-]/g, '_')}@c-connect`;
  async function genKey(offerPush = true) {
    if (keyInfo.has && !await confirmBox('Schlüssel ersetzen?', 'Der vorhandene eingebettete Schlüssel wird überschrieben.', 'Ersetzen', true)) return null;
    try {
      const info = await withUnlock(() => invoke('key_generate', {id: d.id, label: label(), comment: keyComment()}));
      await refreshKey();
      if (offerPush) showPublic(info.public);
      return info;
    } catch (e) { alertBox('Fehler', String(e)); return null; }
  }
  // Bei „Keiner“: Schlüssel erzeugen, auf eingebettet bzw. (mit Plugin „SSH-Schlüssel“) auf die
  // Schlüsselverwaltung umstellen und gleich übertragen
  async function newKeyAndPush() {
    if (!hostForPush()) return;
    if (Plugins.on('sshkeys')) {
      const k = await sshKeyNewDialog({name: label()});
      if (!k) return;
      if (!keyMode.querySelector('option[value="library"]')) keyMode.append(h('option', {value: 'library'}, 'Aus der Schlüsselverwaltung'));
      fillLibSel(k.id); keyMode.value = 'library'; update();
      await pushKey(k.public);
      return;
    }
    keyMode.value = 'embedded'; update();
    const info = await genKey(false);
    if (info && info.public) await pushKey(info.public);
  }
  function hostForPush() {
    let hv = host.value.trim(), p = +port.value || DEFAULT_PORTS[typeSel.value] || 22;
    const m = hv.match(/^([^:\[\]]+):(\d+)$/);
    if (m) { hv = m[1]; p = +m[2]; }
    if (!hv) { host.classList.add('error'); host.focus(); toast('Bitte zuerst Host oder IP angeben.'); return null; }
    return {host: hv, port: p};
  }
  // welcher öffentliche Schlüssel übertragen wird (je nach Anmeldeart)
  function pushSource() {
    const m = keyMode.value;
    if (m === 'embedded') return keyInfo.has && keyInfo.public ? {publicKey: keyInfo.public} : null;
    if (m === 'library') { const k = sshKeyById(libSel.value); return k && k.public ? {publicKey: k.public} : null; }
    if (m === 'file') return keyFile.value.trim() ? {keyFile: keyFile.value.trim()} : null;
    if (m === 'bitwarden') return bwSelected ? {publicKey: bwSelected} : null;
    return null;
  }
  function updatePushRow() {
    const m = keyMode.value, src = pushSource();
    pushRow.classList.toggle('hidden', m === 'none');
    newKeyRow.classList.toggle('hidden', m !== 'none');
    pushBtn.disabled = !src;
    pushRow.querySelector('.s').textContent = src ? 'Trägt den öffentlichen Schlüssel in ~/.ssh/authorized_keys ein – einmalig mit Passwort anmelden'
      : m === 'embedded' ? 'Zuerst einen Schlüssel erzeugen, importieren oder einfügen'
      : m === 'library' ? 'Zuerst einen Schlüssel wählen'
      : m === 'file' ? 'Zuerst eine Schlüsseldatei angeben' : 'Zuerst einen Schlüssel aus Bitwarden auswählen';
  }
  async function pushKey(publicKey) {
    const target = hostForPush();
    if (!target) return;
    const src = publicKey ? {publicKey} : pushSource();
    if (!src) { toast('Kein Schlüssel ausgewählt.'); return; }
    const cc = currentCred();
    const who = (cc && cc.cred.user) || user.value.trim();
    const conn = {type: typeSel.value, id: d.id, name: label(), host: target.host, port: target.port, user: who};
    if (cc) conn.credRef = cc.cred.id;
    if (!await confirmBox('Schlüssel übertragen?',
      `Der öffentliche Schlüssel wird auf ${who || '(Benutzer wird abgefragt)'}@${target.host}:${target.port} in ~/.ssh/authorized_keys eingetragen.\n\n` +
      'Dafür meldest du dich einmal an – mit dem gespeicherten oder hier eingegebenen Passwort, sonst wird danach gefragt. Danach meldet sich die Verbindung mit dem Schlüssel an.', 'Übertragen')) return;
    const tab = {id: 'push-' + uid().slice(0, 12), conn: {name: label()}};
    const ch = new Channel();
    ch.onmessage = ev => { handlePrompt(tab, ev); };
    pushBtn.disabled = newKeyBtn.disabled = true;
    const busy = toast(`Verbinde mit ${target.host} …`, 60000);
    try {
      const added = await withUnlock(() => invoke('key_push', {tab: tab.id, conn, password: (!cc && pw.value) || null,
        publicKey: src.publicKey || null, keyFile: src.keyFile || null, events: freshChannel(ch)}));
      toast(added ? `Schlüssel auf ${target.host} eingetragen. Speichern nicht vergessen.` : `Der Schlüssel war auf ${target.host} schon eingetragen.`, 6000);
    } catch (e) { alertBox('Übertragen fehlgeschlagen', String(e)); }
    finally { if (busy && busy.remove) busy.remove(); pushBtn.disabled = !pushSource(); newKeyBtn.disabled = false; }
  }
  async function importKeyFile() {
    const f = await dlg.open({multiple: false, defaultPath: '~/.ssh'});
    if (!f) return;
    try { await withUnlock(() => invoke('key_import', {id: d.id, label: label(), path: f})); await refreshKey(); toast('Schlüssel übernommen'); }
    catch (e) { alertBox('Schlüssel nicht übernommen', String(e)); }
  }
  async function pasteKey() {
    const ta = h('textarea', {rows: 10, class: 'mono', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----'});
    openModal({title: 'Privaten Schlüssel einfügen', cls: 'mid', body: ta, buttons: [{label: 'Abbrechen'}, {label: 'Übernehmen', kind: 'suggested', action: async () => {
      try { await withUnlock(() => invoke('key_import', {id: d.id, label: label(), text: ta.value})); await refreshKey(); toast('Schlüssel übernommen'); }
      catch (e) { alertBox('Schlüssel nicht übernommen', String(e)); return false; }
    }}]});
  }
  function showPublic(pub) {
    if (!pub) return;
    openModal({title: 'Öffentlicher Schlüssel', cls: 'mid', body: h('div', {}, h('p', {}, 'Diesen öffentlichen Schlüssel auf dem Server in ~/.ssh/authorized_keys eintragen – oder direkt übertragen lassen:'),
      h('textarea', {class: 'mono', rows: 4, readOnly: true, value: pub})),
      buttons: [{label: 'Schließen'}, {label: 'Kopieren', action: async () => { await clip.writeText(pub); toast('Öffentlicher Schlüssel kopiert'); return false; }},
                {label: 'Auf den Server übertragen …', kind: 'suggested', action: () => { setTimeout(() => pushKey(pub), 50); }}]});
  }
  async function exportKey() {
    const f = await dlg.save({defaultPath: 'id_c-connect'});
    if (!f) return;
    try { await withUnlock(() => invoke('key_export', {id: d.id, path: f})); toast(shownPath(f) ? 'Gespeichert: ' + f : 'Gespeichert'); }
    catch (e) { alertBox('Speichern fehlgeschlagen', String(e)); }
  }
  async function removeKey() {
    if (!await confirmBox('Schlüssel entfernen?', 'Der eingebettete Schlüssel wird aus dem Speicher für Zugangsdaten gelöscht.', 'Entfernen', true)) return;
    await withUnlock(() => invoke('key_clear', {id: d.id})); refreshKey();
  }
  async function refreshBitwarden() {
    const s = bwStatus.querySelector('.s');
    clear(bwSel).append(h('option', {value: ''}, 'Alle Schlüssel'));
    try {
      const keys = await invoke('agent_list', {source: 'bitwarden'});
      bwStatus.querySelector('.t').textContent = 'Bitwarden-Agent bereit';
      s.textContent = keys.length ? `${keys.length} Schlüssel` : 'Noch keine SSH-Schlüssel im Tresor';
      for (const k of keys) bwSel.append(h('option', {value: k.key, selected: k.key.split(' ').slice(0, 2).join(' ') === bwSelected.split(' ').slice(0, 2).join(' ')}, `${k.comment || 'Schlüssel'} · ${k.fingerprint}`));
    } catch (e) {
      bwStatus.querySelector('.t').textContent = 'Bitwarden-Agent nicht gefunden';
      s.textContent = String(e);
    }
  }

  // --- Darstellung ---
  const iconGrid = h('div', {class: 'icon-grid'});
  const colorRow = h('div', {class: 'icon-grid'});
  function renderLook() {
    const c = color || parentColor || accentColor();
    clear(iconGrid).append(h('button', {class: !icon ? 'sel' : '', title: 'Standard', onclick: () => { icon = null; renderLook(); }},
      h('img', {src: svgUrl(isFolder ? 'folder' : typeSel.value, c)})));
    for (const [k, l] of ICON_CHOICES) iconGrid.append(h('button', {class: icon === k ? 'sel' : '', title: l, onclick: () => { icon = k; renderLook(); }}, h('img', {src: svgUrl(k, c)})));
    for (const n of S.iconNames) iconGrid.append(h('button', {class: icon === 'custom:' + n ? 'sel' : '', title: n, onclick: () => { icon = 'custom:' + n; renderLook(); }}, h('img', {src: S.icons[n]})));
    iconGrid.append(h('button', {title: 'Eigenes Bild hinzufügen …', onclick: addIcon}, ico('plus')));
    clear(colorRow).append(h('button', {class: 'swatch ' + (!color ? 'sel' : ''), title: 'Standard', style: {background: `linear-gradient(135deg, ${parentColor || accentColor()} 50%, transparent 50%)`}, onclick: () => { color = null; renderLook(); }}));
    for (const [hex, l] of COLOR_CHOICES) colorRow.append(h('button', {class: 'swatch ' + (color === hex ? 'sel' : ''), title: l, style: {background: hex}, onclick: () => { color = hex; renderLook(); }}));
  }
  async function addIcon() {
    const f = await dlg.open({multiple: false, filters: [{name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico']}]});
    if (!f) return;
    try { const n = await invoke('icon_add', {path: f}); S.iconNames.push(n); S.icons[n] = await invoke('icon_url', {name: n}); icon = 'custom:' + n; renderLook(); }
    catch (e) { alertBox('Bild nicht übernommen', String(e)); }
  }

  function update() {
    if (isFolder) return;
    const k = typeSel.value, tv = k === 'teamviewer', web = k === 'web', shell = k === 'shell';
    const cc = currentCred();
    credInfo.classList.toggle('hidden', !cc);
    if (cc) credInfo.querySelector('.s').textContent =
      `${cc.cred.user ? 'Benutzer „' + cc.cred.user + '“' : 'Benutzer dieser Verbindung'}, Passwort${cc.cred.hasKey && ['ssh', 'sftp'].includes(k) ? ' und SSH-Schlüssel' : ''} aus dem Zugang` +
      (cc.from ? ` – geerbt von Ordner „${cc.from.name}“` : '') + '. Ändern unter Passworttresor › Zugänge.';
    const useCred = !!cc;
    // „Keine Zugangsdaten“: nichts erben, kein Passwort speichern; Benutzer bleibt (SSH braucht ihn)
    const noCred = credValue === 'none';
    hostRow.querySelector('.t').textContent = tv ? 'TeamViewer-ID' : web ? 'Adresse (z. B. https://192.168.1.10:8006)' : 'Host oder IP';
    portRow.classList.toggle('hidden', tv || web);
    userRow.classList.toggle('hidden', tv || (useCred && !!cc.cred.user));
    pwRow.classList.toggle('hidden', useCred || noCred);
    if (useCred || noCred) forgetRow.classList.add('hidden'); else if (hasPw) forgetRow.classList.remove('hidden');
    credDesc.classList.toggle('hidden', useCred);
    credDesc.textContent = noCred
      ? (['ssh', 'sftp'].includes(k) ? 'Es wird kein Passwort gespeichert oder geerbt. Angemeldet wird mit dem SSH-Schlüssel bzw. Agent (unten unter „SSH-Schlüssel“); verlangt der Server doch ein Passwort, fragt C-Connect beim Verbinden danach.'
        : 'Es wird kein Passwort gespeichert oder geerbt; verlangt der Server eines, fragt C-Connect beim Verbinden danach (sofern das Protokoll das zulässt).')
        + (hasPw ? ' Das bisher gespeicherte Passwort wird beim Speichern gelöscht.' : '')
      : hasPw ? 'Ein eigenes Passwort ist gespeichert. Leer lassen, um es zu behalten.' : '';
    userRow.querySelector('.t').textContent = k === 'vnc' ? 'Benutzer (meist leer)' : web ? 'Benutzer (wird beim Anmelden eingetragen, optional)' : 'Benutzer';
    domainRow.classList.toggle('hidden', k !== 'rdp' || (useCred && !!cc.cred.domain));
    loginGroup.classList.toggle('hidden', web || shell);
    webGroup.classList.toggle('hidden', !web);
    connGroup.classList.toggle('hidden', shell);
    shellGroup.classList.toggle('hidden', !shell);
    keysGroup.classList.toggle('hidden', !['ssh', 'sftp'].includes(k) || (useCred && !!cc.cred.hasKey));
    sftpGroup.classList.toggle('hidden', k !== 'ssh');
    algoGroup.classList.toggle('hidden', !['ssh', 'sftp'].includes(k));
    termGroup.classList.toggle('hidden', k !== 'ssh' && !shell);
    cmdGroup.classList.toggle('hidden', (k !== 'ssh' && !shell) || !Plugins.on('commands'));
    user.placeholder = ['ssh', 'sftp'].includes(k) ? 'Leer = beim Verbinden abfragen' : '';
    const m = keyMode.value;
    keyFileRow.classList.toggle('hidden', m !== 'file');
    libRow.classList.toggle('hidden', m !== 'library');
    keyStatus.classList.toggle('hidden', m !== 'embedded'); keyActions.classList.toggle('hidden', m !== 'embedded');
    bwStatus.classList.toggle('hidden', m !== 'bitwarden'); bwRow.classList.toggle('hidden', m !== 'bitwarden');
    pwRow.querySelector('.t').textContent = ['file', 'embedded'].includes(m) && ['ssh', 'sftp'].includes(k) ? 'Passwort / Passphrase' : 'Passwort';
    keysGroup.querySelector('#keydesc').textContent = {
      none: 'Ohne eigenen Schlüssel: zuerst der Standard-SSH-Agent (Einstellungen → Verbindungen), dann das Passwort.',
      file: 'Eine Schlüsseldatei auf diesem Rechner, z. B. ~/.ssh/id_ed25519.',
      embedded: 'Der Schlüssel liegt verschlüsselt im Speicher für Zugangsdaten und wandert beim Export mit (nur verschlüsselt).',
      bitwarden: 'Der private Schlüssel bleibt in deinem Bitwarden-Tresor. Die Bitwarden-Desktop-App muss laufen und entsperrt sein.',
      library: 'Ein Schlüssel aus der Schlüsselverwaltung (Einstellungen › SSH-Schlüssel). Er lässt sich mehreren Verbindungen zuweisen; hat er eine Passphrase, fragt C-Connect beim Verbinden danach.',
    }[m];
    if (m === 'embedded') refreshKey();
    if (m === 'bitwarden') refreshBitwarden();
    updatePushRow();
    renderLook();
  }

  const loginGroup = isFolder ? null
    : h('div', {class: 'group'}, h('h3', {}, 'Anmeldung'), credDesc, h('div', {class: 'rows'}, row('Zugangsdaten', null, credSel), credInfo, userRow, domainRow, pwRow, forgetRow));
  const connGroup = isFolder ? null : h('div', {class: 'group'}, h('h3', {}, 'Verbindung'), h('div', {class: 'rows'}, hostRow, portRow));
  const body = h('div', {},
    group(null, null, row('Name', null, name), isFolder ? null : row('Protokoll', null, typeSel)),
    connGroup,
    isFolder ? null : shellGroup,
    isFolder ? group('Zugangsdaten für enthaltene Verbindungen',
        'Verbindungen in diesem Ordner und in Unterordnern, die „Vom Ordner erben“ eingestellt haben, melden sich mit diesem Zugang an. Unterordner können die Vererbung unterbrechen.',
        row('Zugang', null, credSel))
      : loginGroup,
    isFolder ? null : webGroup,
    isFolder ? null : keysGroup,
    isFolder ? null : algoGroup,
    isFolder ? null : sftpGroup,
    Plugins.on('commands') ? cmdGroup : null,   // Plugin „Befehle“
    isFolder ? null : termGroup,
    h('div', {class: 'group'}, h('h3', {}, 'Darstellung'), h('div', {class: 'rows'},
      h('div', {class: 'row stack'}, h('div', {class: 'dim small'}, 'Symbol'), iconGrid),
      h('div', {class: 'row stack'}, h('div', {class: 'dim small'}, 'Farbe'), colorRow))));
  forgetRow.classList.add('hidden');
  if (editing && !isFolder) {
    withUnlock(() => invoke('secret_has', {id: d.id})).then(has => {
      hasPw = has;
      if (has) update();
    }).catch(() => {});
  }
  update(); renderLook();

  const title = isFolder ? (editing ? 'Ordner bearbeiten' : 'Neuer Ordner') : (editing ? 'Verbindung bearbeiten' : 'Neue Verbindung');
  openModal({title, cls: 'mid', body, buttons: [{label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', default: true, action: async () => {
    const nm = name.value.trim();
    let hv = host.value.trim();
    name.classList.toggle('error', !nm && (isFolder || !hv));
    if (isFolder) {
      if (!nm) return false;
      const cg = cmdPicker.values();
      // Inhalt nicht mit der Kopie vom Öffnen überschreiben (die Verwaltung kann ihn inzwischen geändert haben)
      if (editing) delete d.children;
      await onSave(Object.assign(d, {name: nm, icon: icon || undefined, color: color || undefined, cred: credValue || undefined, cmdGroups: cg.length ? cg : undefined}), null, false);
      return;
    }
    const k = typeSel.value;
    if (k === 'shell') {
      name.classList.remove('error');
      const result = {type: 'shell', id: d.id, name: nm || 'Lokale Shell', host: ''};
      if (shellCmd.value.trim()) result.command = shellCmd.value.trim();
      if (shellDir.value.trim()) result.cwd = shellDir.value.trim();
      if (icon) result.icon = icon;
      if (color) result.color = color;
      Object.assign(result, termValues());
      if (cmdPicker.values().length) result.cmdGroups = cmdPicker.values();
      for (const [key, v] of Object.entries(d)) if (!(key in result) && !['icon', 'color', 'command', 'cwd', 'host', 'port', 'user', 'key', 'agentKey', 'keyRef', 'domain', 'keyMode', 'tlsCert', 'rdpCert', 'sftpPanel', 'sshAlgos', 'cred', 'webCred', 'cmdGroups', ...TERM_KEYS].includes(key)) result[key] = v;
      try { await onSave(result, '', false); }
      catch (e) { alertBox('Speichern fehlgeschlagen', String(e)); return false; }
      return;
    }
    let p = +port.value || DEFAULT_PORTS[k];
    if (k === 'teamviewer') {
      const digits = hv.replace(/\D/g, '');
      if (hv && (digits.length < 6 || /[^\d -]/.test(hv))) { host.classList.add('error'); toast('Die TeamViewer-ID besteht nur aus Ziffern, z. B. 123 456 789'); return false; }
      hv = digits;
    } else if (k === 'web') {
      const u = normalizeWebUrl(hv);
      if (hv && !u) { host.classList.add('error'); toast('Bitte eine gültige Adresse angeben, z. B. https://192.168.1.10:8006'); return false; }
      hv = u || '';
    } else {
      const m = hv.match(/^([^:\[\]]+):(\d+)$/);
      if (m) { hv = m[1]; p = +m[2]; }
    }
    host.classList.toggle('error', !hv);
    if (!hv) return false;
    const result = {type: k, id: d.id, name: nm || hv, host: hv, port: p, user: ['teamviewer', 'web'].includes(k) ? '' : user.value.trim()};
    if (icon) result.icon = icon;
    if (color) result.color = color;
    if (k === 'rdp' && domain.value.trim()) result.domain = domain.value.trim();
    if (k === 'ssh' || k === 'sftp') {
      result.keyMode = keyMode.value;
      if (keyMode.value === 'file') result.key = keyFile.value.trim();
      if (keyMode.value === 'bitwarden' && bwSelected) result.agentKey = bwSelected;
      if (keyMode.value === 'library') {
        if (!libSel.value) { libSel.classList.add('error'); toast('Bitte einen Schlüssel aus der Schlüsselverwaltung wählen'); return false; }
        result.keyRef = libSel.value;
      }
      const algos = algoValues();
      if (!algos) return false;
      if (Object.keys(algos).length) result.sshAlgos = algos;
    }
    if (k === 'ssh' && sftpSel.value) result.sftpPanel = sftpSel.value;
    if (k === 'ssh') Object.assign(result, termValues());
    if (k === 'ssh' && cmdPicker.values().length) result.cmdGroups = cmdPicker.values();
    if (k !== 'web' && credValue && credValue !== 'inherit') result.cred = credValue;
    if (k === 'web' && webCredValue) result.webCred = webCredValue;
    if (k === 'web' && d.tlsCert && sameWebHost(d.host || '', hv)) result.tlsCert = d.tlsCert;
    if (k === 'rdp' && d.rdpCert && d.type === 'rdp' && d.host === hv && (+d.port || DEFAULT_PORTS.rdp) === p) result.rdpCert = d.rdpCert;
    // unbekannte Felder (z. B. aus der Windows/Mac-Version) behalten
    for (const [key, v] of Object.entries(d)) if (!(key in result) && !['icon', 'color', 'key', 'agentKey', 'keyRef', 'domain', 'keyMode', 'tlsCert', 'rdpCert', 'sftpPanel', 'sshAlgos', 'cred', 'webCred', 'command', 'cwd', 'cmdGroups', ...TERM_KEYS].includes(key)) result[key] = v;
    const ownLogin = k !== 'web' && !currentCred() && credValue !== 'none';
    // „Keine Zugangsdaten“: ein bisher gespeichertes eigenes Passwort entfernen
    const dropPw = credValue === 'none' && hasPw;
    try { await onSave(result, ownLogin ? pw.value : '', (forget.checked && ownLogin) || dropPw); }
    catch (e) { alertBox('Speichern fehlgeschlagen', String(e)); return false; }
  }}]});
}

// ---------- Import / Export ----------
async function importConfig() {
  const f = await dlg.open({multiple: false, filters: [{name: 'C-Connect (.vmexport, .json)', extensions: ['vmexport', 'json']}]});
  if (!f) return;
  let password = null;
  for (;;) {
    let res;
    try { res = await withUnlock(() => invoke('import_file', {path: f, password})); }
    catch (e) {
      if (String(e).includes('Exportpasswort')) { password = await promptBox('Exportpasswort', `${e}\nBitte erneut eingeben.`, {password: true}); if (password === null) return; continue; }
      return alertBox('Import fehlgeschlagen', String(e));
    }
    if (res.needsPassword) {
      password = await promptBox('Exportpasswort', 'Die Datei enthält verschlüsselte Passwörter und Schlüssel. Exportpasswort eingeben (leer lassen: ohne Zugangsdaten importieren).', {password: true});
      if (password === null) return;
      if (password === '') res = await invoke('import_file', {path: f, skipSecrets: true}).catch(e => { alertBox('Import fehlgeschlagen', String(e)); return null; });
      else continue;
    }
    if (!res) return;
    const folder = {type: 'folder', name: 'Importiert', children: res.data.children || []};
    S.data.children.push(folder);
    const have = new Set(credentials().map(c => c.id));
    const newCreds = (res.data.credentials || []).filter(c => c && c.id && !have.has(c.id));
    if (newCreds.length) S.data.credentials = [...credentials(), ...newCreds];
    const haveK = new Set(sshKeys().map(k => k.id));
    const newKeys = (res.data.sshKeys || []).filter(k => k && k.id && !haveK.has(k.id));
    if (newKeys.length) S.data.sshKeys = [...sshKeys(), ...newKeys].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const haveF = new Set(credFolders().map(f => f.id));
    const newFolders = (res.data.credFolders || []).filter(f => f && f.id && !haveF.has(f.id));
    if (newFolders.length) S.data.credFolders = [...credFolders(), ...newFolders];
    S.expanded.add(nodeKey(folder));
    await saveData();
    S.customThemes = await invoke('custom_themes');
    S.iconNames = (await invoke('load_state')).icons;
    for (const n of S.iconNames) if (!S.icons[n]) S.icons[n] = await invoke('icon_url', {name: n});
    renderTree(); updateOverview();
    toast(`${connections(folder).length} Verbindungen importiert` + (res.restored ? `, ${res.restored} Zugangsdaten wiederhergestellt` : ''));
    return;
  }
}
async function exportConfig() {
  const inc = h('input', {type: 'checkbox'});
  const pair = pwPair('Exportpasswort (mind. 8 Zeichen)');
  pair.el.classList.add('hidden');
  inc.addEventListener('change', () => pair.el.classList.toggle('hidden', !inc.checked));
  const ok = await new Promise(res => openModal({title: 'Konfiguration exportieren', cls: 'mid', onClose: r => res(r),
    body: h('div', {}, h('p', {class: 'dim'}, 'Exportiert Verbindungen, Einstellungen, eigene Themes und Symbole als .vmexport – austauschbar mit der Windows/Mac-Version.'),
      h('label', {class: 'check'}, inc, 'Passwörter und eingebettete SSH-Schlüssel mitexportieren (verschlüsselt)'), h('br'), pair.el),
    buttons: [{label: 'Abbrechen'}, {label: 'Exportieren …', kind: 'suggested', default: true, action: () => {
      if (inc.checked && (pair.a.value.length < 8 || pair.a.value !== pair.b.value)) { toast(pair.a.value.length < 8 ? 'Mindestens 8 Zeichen' : 'Die Passwörter stimmen nicht überein'); return false; }
      return {secrets: inc.checked, password: pair.a.value};
    }}]}));
  if (!ok) return;
  const stamp = new Date().toISOString().slice(0, 10);
  const f = await dlg.save({defaultPath: `c-connect-${stamp}.vmexport`, filters: [{name: 'C-Connect', extensions: ['vmexport']}]});
  if (!f) return;
  try { await withUnlock(() => invoke('export_config', {path: f, data: S.data, includeSecrets: ok.secrets, password: ok.secrets ? ok.password : null})); toast('Exportiert: ' + f); }
  catch (e) { alertBox('Export fehlgeschlagen', String(e)); }
}
async function exportJson() {
  const f = await dlg.save({defaultPath: 'verbindungen.json', filters: [{name: 'JSON', extensions: ['json']}]});
  if (!f) return;
  try { await invoke('export_json', {path: f, data: S.data}); toast('Exportiert: ' + f); }
  catch (e) { alertBox('Export fehlgeschlagen', String(e)); }
}

// ---------- Schnellverbindung (ad hoc, ohne Eintrag in der Seitenleiste) ----------
// Adresse wie „benutzer@host:port“, „[fe80::1]:22“, „DOMÄNE\benutzer@host“ oder eine URL.
function parseQuickAddress(type, text) {
  let t = text.trim();
  if (!t) return null;
  if (type === 'web') { const u = normalizeWebUrl(t); return u ? {host: u, port: 443} : null; }
  if (type === 'teamviewer') { const d = t.replace(/\D/g, ''); return d.length >= 6 && !/[^\d -]/.test(t) ? {host: d, port: 5938} : null; }
  t = t.replace(/^(ssh|sftp|scp|rdp|vnc):\/\//i, '').replace(/\/+$/, '');
  let user = '', domain = '';
  const at = t.lastIndexOf('@');
  if (at >= 0) { user = t.slice(0, at); t = t.slice(at + 1); }
  const bs = user.indexOf('\\');
  if (bs > 0) { domain = user.slice(0, bs); user = user.slice(bs + 1); }
  let host = t, port = DEFAULT_PORTS[type] || 22;
  let m = t.match(/^\[([^\]]+)\](?::(\d+))?$/);           // [IPv6]:port
  if (m) { host = m[1]; if (m[2]) port = +m[2]; }
  else if ((m = t.match(/^([^:]+):(\d+)$/))) { host = m[1]; port = +m[2]; }
  if (!host || /[\s\/@]/.test(host) || port < 1 || port > 65535) return null;
  return {host, port, user, domain};
}
function quickConnectDialog() {
  const types = connTypes();
  const last = localStorage.getItem('vm.quickType');
  const typeSel = selectEl(types, types.some(([k]) => k === last) ? last : 'ssh', () => update());
  const addr = h('input', {value: localStorage.getItem('vm.quickAddr.' + typeSel.value) || '', spellcheck: false, autocapitalize: 'off', autocorrect: 'off'});
  const credSel = h('select', {}, h('option', {value: ''}, 'Keiner – Agent bzw. Passwortabfrage'),
    ...credOptionEls(c => `${c.name}${c.user ? ' · ' + c.user : ''}${c.hasKey ? ' · mit SSH-Schlüssel' : ''}`));
  const keep = h('input', {type: 'checkbox'});
  const addrRow = row('Adresse', ' ', addr);
  const credRow = row('Zugang aus dem Tresor', 'Optional – Benutzer und Passwort bzw. Schlüssel kommen aus dem Zugang', credSel);
  const keepRow = row('In der Seitenleiste speichern', 'Sonst bleibt die Verbindung nur in diesem Tab', h('label', {class: 'switch'}, keep, h('span')));
  const hints = {
    ssh: ['benutzer@host:port', 'z. B. root@192.168.1.10 oder admin@server.local:2222'],
    sftp: ['benutzer@host:port', 'Dateien über SFTP, z. B. root@nas.local'],
    rdp: ['DOMÄNE\\benutzer@host:port', 'z. B. administrator@192.168.1.20 – Passwort wird beim Verbinden abgefragt'],
    vnc: ['host:port', 'z. B. 192.168.1.30:5901 – Passwort wird beim Verbinden abgefragt'],
    web: ['https://host:port', 'z. B. https://192.168.1.10:8006'],
    teamviewer: ['TeamViewer-ID', 'z. B. 123 456 789'],
    shell: ['', ''],
  };
  function update() {
    const k = typeSel.value, hint = hints[k] || ['', ''];
    addr.placeholder = hint[0];
    addrRow.querySelector('.s').textContent = hint[1];
    addrRow.classList.toggle('hidden', k === 'shell');
    credRow.classList.toggle('hidden', ['web', 'teamviewer', 'shell'].includes(k) || !credentials().length);
    addr.classList.remove('error');
  }
  typeSel.addEventListener('change', () => { addr.value = localStorage.getItem('vm.quickAddr.' + typeSel.value) || ''; addr.focus(); addr.select(); });
  update();
  const body = h('div', {}, h('p', {class: 'desc'}, 'Einmalig verbinden, ohne vorher eine Verbindung anzulegen.'),
    group(null, null, row('Protokoll', null, typeSel), addrRow, credRow, keepRow));
  openModal({title: 'Schnellverbindung', cls: 'mid', body, buttons: [{label: 'Abbrechen'}, {label: 'Verbinden', kind: 'suggested', default: true, action: async () => {
    const k = typeSel.value;
    let conn;
    if (k === 'shell') conn = {type: 'shell', name: 'Lokale Shell', host: ''};
    else {
      const a = parseQuickAddress(k, addr.value);
      if (!a) { addr.classList.add('error'); addr.focus(); toast(addr.value.trim() ? 'Adresse nicht lesbar – ' + hints[k][0] : 'Bitte eine Adresse angeben.'); return false; }
      const nm = k === 'web' ? a.host.replace(/^https?:\/\//, '').replace(/\/$/, '') : k === 'teamviewer' ? 'TeamViewer ' + formatTvId(a.host)
        : `${a.user ? a.user + '@' : ''}${a.host}${a.port !== DEFAULT_PORTS[k] ? ':' + a.port : ''}`;
      conn = {type: k, name: nm, host: a.host, port: a.port, user: a.user || ''};
      if (a.domain) conn.domain = a.domain;
      if (['ssh', 'sftp'].includes(k)) conn.keyMode = 'none';
      const c = credSel.value && !credRow.classList.contains('hidden') ? credSel.value : '';
      conn.cred = c || 'own';
      localStorage.setItem('vm.quickAddr.' + k, addr.value.trim());
    }
    localStorage.setItem('vm.quickType', k);
    if (keep.checked) {
      conn.id = uid();
      const folder = Tree.targetFolder();
      folder.children = folder.children || [];
      folder.children.push(conn);
      if (folder !== S.data) S.expanded.add(nodeKey(folder));
      await saveData();
      S.selected = nodeKey(conn); renderTree(); updateOverview();
    } else {
      conn.id = 'adhoc-' + uid().slice(0, 16);
      conn.adhoc = true;
    }
    setTimeout(() => App.connect(conn), 30);
  }}]});
  setTimeout(() => { addr.focus(); addr.select(); }, 60);
}

function shortcutsDialog() {
  const rowsK = [['Strg+Umschalt+N', 'Neue SSH-Verbindung'], ['Strg+Umschalt+R', 'Neue RDP-Verbindung'], ['Strg+Umschalt+A', 'Schnellverbindung (ad hoc)'], ['Strg+Enter', 'Verbinden'],
    ['F2', 'Bearbeiten (Seitenleiste)'], ['Entf', 'Löschen (Seitenleiste)'], ['Strg+Umschalt+W', 'Tab schließen'],
    ['Strg+Bild↑/↓', 'Tab wechseln'], ['Strg+C (bei Markierung), Strg+Umschalt+C', 'Im Terminal kopieren'],
    [S.platform === 'windows' ? 'Strg+V, Strg+Umschalt+V' : 'Strg+Umschalt+V, Umschalt+Einfg', 'Im Terminal einfügen'],
    ['Strg+Klick auf Link', 'Link aus dem Terminal im Browser öffnen'], ['Rechtsklick im Terminal', 'Kopieren, Einfügen, Link öffnen'],
    ['Strg+Umschalt+F', 'Dateibereich (SFTP) im SSH-Tab ein-/ausblenden'], ['Strg+Umschalt+B', 'Mehrfacheingabe ein/aus (in mehreren Terminal-Tabs gleichzeitig schreiben)'], ...Plugins.shortcutRows(), ['Strg+,', 'Einstellungen'],
    ['F9', 'Seitenleiste ein/aus'], ['Strg+Alt+Enter / F11', 'Vollbild für RDP/VNC im Tab'],
    ['Linker Fensterrand', 'Leiste einblenden (bei automatischem Ausblenden)']];
  openModal({title: 'Tastenkürzel', cls: 'mid', body: h('table', {class: 'kbd-table'}, ...rowsK.map(([k, v]) => h('tr', {}, h('td', {}, h('b', {}, k)), h('td', {}, v))))});
}
function aboutDialog() {
  openModal({title: 'Über', alert: true, body: h('div', {}, h('img', {src: tileUrl('server', accentColor()), style: {width: '64px'}}),
    h('h2', {}, 'C-Connect'), h('p', {}, `Version ${S.version} · Rust + Tauri\nSSH-, SFTP-, RDP-, VNC-, TeamViewer- und Web-Verbindungen verwalten.\nLäuft unter Linux, Windows und macOS.`))});
}
