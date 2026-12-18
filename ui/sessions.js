'use strict';
// Sitzungen in Tabs: SSH (+ Dateien), SFTP, RDP/VNC im Tab, externe Programme, TeamViewer, Web

class Tab {
  // id: beim Umzug in ein anderes Fenster behält der Tab seine Kennung (Sitzungen im Programmkern)
  constructor(conn, title, id) {
    this.id = id || 't' + uid().slice(0, 16);
    this.conn = conn;
    this.title = title || conn.name;
    this.pane = h('div', {class: 'pane'});
    this.loading = false; this.offline = false;
  }
  setLoading(v) { this.loading = v; Tabs.renderBar(); }
  setOffline(v) { this.offline = v; Tabs.renderBar(); }
  activate() {} deactivate() {} close() {}
  subtitle() { return describe(this.conn); }
  // Umzug in ein anderes Fenster: handoff() liefert, was das neue Fenster braucht,
  // release() räumt hier auf, ohne die Sitzung zu beenden; resume(), falls der Umzug scheitert.
  async handoff() { return {}; }
  release() { this.close(); }
  resume() {}
}

// ---------- Terminal-Inhalt für den Umzug in ein anderes Fenster ----------
// Gibt Verlauf und Bildschirm samt Farben, Cursor und Terminal-Modi als Escape-Folgen aus.
function termSnapshot(term) {
  const sgrOf = c => {
    let s = '';
    if (c.isBold()) s += ';1';
    if (c.isDim()) s += ';2';
    if (c.isItalic()) s += ';3';
    if (c.isUnderline()) s += ';4';
    if (c.isBlink && c.isBlink()) s += ';5';
    if (c.isInverse()) s += ';7';
    if (c.isInvisible()) s += ';8';
    if (c.isStrikethrough && c.isStrikethrough()) s += ';9';
    const col = (rgb, pal, v, base) => rgb ? `;${base};2;${v >> 16 & 255};${v >> 8 & 255};${v & 255}` : pal ? `;${base};5;${v}` : '';
    s += col(c.isFgRGB(), c.isFgPalette(), c.getFgColor(), 38);
    s += col(c.isBgRGB(), c.isBgPalette(), c.getBgColor(), 48);
    return s;
  };
  const ser = buf => {
    const cell = buf.getNullCell(), rows = [];
    for (let y = 0; y < buf.length; y++) {
      const line = buf.getLine(y);
      if (!line) { rows.push(''); continue; }
      let end = line.length;
      while (end > 0) {
        const c = line.getCell(end - 1, cell);
        if (c && !c.getChars().trim() && c.isBgDefault() && !c.isInverse()) end--; else break;
      }
      let out = '', last = '';
      for (let x = 0; x < end; x++) {
        const c = line.getCell(x, cell);
        if (!c || c.getWidth() === 0) continue;
        const sgr = sgrOf(c);
        if (sgr !== last) { out += `\x1b[0${sgr}m`; last = sgr; }
        out += c.getChars() || ' ';
      }
      rows.push(last ? out + '\x1b[0m' : out);
    }
    return rows.join('\r\n');
  };
  const b = term.buffer, alt = b.active.type === 'alternate';
  let s = ser(b.normal);
  if (alt) s += '\x1b[?1049h\x1b[H' + ser(b.alternate);
  s += `\x1b[${b.active.cursorY + 1};${b.active.cursorX + 1}H`;
  const m = term.modes;
  if (m.applicationCursorKeysMode) s += '\x1b[?1h';
  if (m.applicationKeypadMode) s += '\x1b=';
  if (m.bracketedPasteMode) s += '\x1b[?2004h';
  if (m.sendFocusMode) s += '\x1b[?1004h';
  if (m.insertMode) s += '\x1b[4h';
  if (!m.wraparoundMode) s += '\x1b[?7l';
  const mouse = {x10: 9, vt200: 1000, drag: 1002, any: 1003}[m.mouseTrackingMode];
  if (mouse) s += `\x1b[?${mouse}h\x1b[?1006h`;
  return s;
}

function statusPage({icon, title, text, buttons = [], log}) {
  const p = h('div', {class: 'status-page'},
    icon ? (typeof icon === 'string' ? h('img', {class: 'big', src: icon}) : icon) : null,
    h('h1', {}, title || ''), text ? h('p', {}, text) : null,
    h('div', {class: 'btns'}, ...buttons.map(b => h('button', {class: 'big ' + (b.kind || ''), onclick: b.action}, b.label))),
    log ? h('details', {}, h('summary', {}, 'Protokoll'), log) : null);
  return p;
}
function connIconUrl(conn) {
  if (conn.icon && conn.icon.startsWith('custom:') && S.icons[conn.icon.slice(7)]) return S.icons[conn.icon.slice(7)];
  return tileUrl(conn.icon && SVG_ICONS[conn.icon] ? conn.icon : conn.type, Tree.colorOf(conn));
}

// ---------- Mehrfacheingabe ----------
const Broadcast = {
  enabled: false, tabs: new Set(),
  register(t) { t.bcMember = true; this.tabs.add(t); this.refresh(); },
  unregister(t) { this.tabs.delete(t); this.refresh(); },
  send(src, data) {
    if (!this.enabled || !src.bcMember) return;
    for (const t of this.tabs) if (t !== src && t.bcMember && t.running) invoke('ssh_input', {tab: t.id, data});
  },
  members() { return [...this.tabs].filter(t => t.bcMember); },
  setEnabled(v) {
    this.enabled = v; this.refresh();
    toast(v ? `Mehrfacheingabe an – Eingaben gehen an ${this.members().filter(t => t.running).length} Terminal-Tab(s) (orange umrandet)` : 'Mehrfacheingabe aus', 3000);
  },
  refresh() {
    for (const t of this.tabs) t.termWrap.classList.toggle('broadcast-member', this.enabled && t.bcMember);
    // Symbol der Mehrfacheingabe in der Kopfleiste und das Plugin „Befehle“ (sein Hinweis hängt davon ab)
    if (typeof App !== 'undefined') App.updateBcBtn();
    if (typeof Plugins !== 'undefined') Plugins.refreshBar();
  },
  popover(anchor) {
    const sw = switchEl(this.enabled, v => { this.setEnabled(v); });
    const list = h('div', {class: 'bc-list'});
    const tabs = [...this.tabs].sort((a, b) => Tabs.list.indexOf(a) - Tabs.list.indexOf(b));
    if (!tabs.length) list.append(h('div', {class: 'dim'}, 'Keine Terminal-Tabs offen'));
    for (const t of tabs) {
      const cb = h('input', {type: 'checkbox', checked: t.bcMember, onchange: () => { t.bcMember = cb.checked; this.refresh(); }});
      list.append(h('label', {class: 'check'}, cb, `Tab ${Tabs.list.indexOf(t)}: ${t.title}${t.running ? '' : ' (getrennt)'}`));
    }
    popoverPanel(anchor, h('div', {style: {display: 'grid', gap: '8px', minWidth: '280px'}},
      h('div', {style: {display: 'flex', alignItems: 'center', gap: '12px'}}, h('b', {style: {flex: 1}}, 'Mehrfacheingabe'), sw),
      h('div', {class: 'dim small'}, 'Was du in einem angehakten Tab tippst,\ngeht auch an alle anderen angehakten Tabs.'),
      h('hr', {style: {border: 0, borderTop: '1px solid var(--border)', width: '100%'}}), list));
  },
};

// ---------- Rückfragen der SSH-Verbindung ----------
async function handlePrompt(tab, ev) {
  if (ev.type === 'hostKey') {
    const ok = await hostKeyDialog(ev);
    invoke('answer', {tab: tab.id, kind: 'hostkey', value: ok});
    return true;
  }
  if (ev.type === 'needPassword') {
    const pw = await promptBox(tab.conn.name, ev.prompt, {password: true, okLabel: 'Anmelden'});
    invoke('answer', {tab: tab.id, kind: 'password', value: pw});
    return true;
  }
  if (ev.type === 'needLogin') {
    // ohne eingetragenen Benutzer: Benutzer und Passwort zusammen; beim erneuten Verbinden ist der letzte Benutzer vorbelegt
    const r = await loginBox(tab.conn.name, ev.prompt, {user: tab.loginUser || ev.user, password: ev.password});
    if (r) tab.loginUser = r.user;
    invoke('answer', {tab: tab.id, kind: 'login', value: r});
    return true;
  }
  return false;
}

// ---------- SSH ----------
// iPadOS/Android: Tasten, die der Bildschirmtastatur fehlen. Strg und Alt rasten ein und gelten für
// den nächsten Tastendruck – auch von der Bildschirmtastatur (apply() in onData).
function termKeyBar(tab) {
  const mods = {ctrl: false, alt: false}, btns = {};
  const sync = () => { btns.ctrl.classList.toggle('on', mods.ctrl); btns.alt.classList.toggle('on', mods.alt); };
  const arrow = k => (tab.term.modes && tab.term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + k;
  const apply = d => {
    if (mods.ctrl && d.length === 1) {
      const c = d.toUpperCase().charCodeAt(0);
      if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64);
      else if (d === ' ') d = '\x00';
      else if (d === '?') d = '\x7f';
    }
    if (mods.alt) d = '\x1b' + d;
    if (mods.ctrl || mods.alt) { mods.ctrl = mods.alt = false; sync(); }
    return d;
  };
  const send = d => tab.send(apply(d), true);
  const key = (id, label, fn, title) => {
    const b = h('button', {class: 'tk', title: title || null, 'aria-label': title || null}, label);
    // pointerdown statt click: das Terminal behält den Fokus, die Bildschirmtastatur bleibt offen
    b.addEventListener('pointerdown', e => { e.preventDefault(); fn(); });
    btns[id] = b; return b;
  };
  const el = h('div', {class: 'term-keys'},
    key('esc', 'Esc', () => send('\x1b')), key('tab', 'Tab', () => send('\t')),
    key('ctrl', 'Strg', () => { mods.ctrl = !mods.ctrl; sync(); }, 'Strg für die nächste Taste'),
    key('alt', 'Alt', () => { mods.alt = !mods.alt; sync(); }, 'Alt für die nächste Taste'),
    h('span', {class: 'tk-sep'}),
    key('left', '←', () => send(arrow('D')), 'Pfeil links'), key('up', '↑', () => send(arrow('A')), 'Pfeil hoch'),
    key('down', '↓', () => send(arrow('B')), 'Pfeil runter'), key('right', '→', () => send(arrow('C')), 'Pfeil rechts'),
    h('span', {class: 'tk-sep'}),
    ...['~', '|', '/', '-'].map(c => key('c' + c, c, () => send(c))),
    h('span', {class: 'spacer'}),
    key('paste', ico('paste'), () => tab.pasteClipboard(), 'Einfügen'),
    key('kbd', ico('keyboard'), () => tab.term.focus(), 'Tastatur einblenden'));
  return {el, apply};
}

class SshTab extends Tab {
  constructor(conn, adopt = null) {
    super(conn, null, adopt && adopt.id);
    this.kind = 'ssh'; this.running = false;
    this.local = conn.type === 'shell';   // lokale Shell: gleicher Terminal-Tab, ohne SSH und Dateibereich
    this.termWrap = h('div', {class: 'term-wrap'});
    const tp = termPrefs(conn);
    this.termWrap.style.setProperty('--term-bg', tp.theme.bg);
    this.term = new Terminal({fontFamily: tp.fontFamily, fontSize: tp.fontSize, lineHeight: tp.lineHeight, scrollback: tp.scrollback,
      theme: xtermTheme(tp.theme), cursorStyle: tp.cursorStyle, cursorBlink: tp.cursorBlink, allowTransparency: false,
      // Links per OSC 8 (z. B. von ls --hyperlink): mit Strg+Klick im Standardbrowser öffnen
      linkHandler: {activate: (e, uri) => this.openLink(e, uri), hover: (e, uri) => this.hoverLink(uri), leave: () => this.hoverLink(null)}});
    this.fit = new FitAddon.FitAddon(); this.term.loadAddon(this.fit);
    this.files = null;
    // iPadOS/Android: Tastenleiste unter dem Terminal (Esc, Strg, Pfeile … fehlen der Bildschirmtastatur)
    this.keyBar = isMobile() ? termKeyBar(this) : null;
    this.split = h('div', {class: 'ssh-split'}, this.keyBar ? h('div', {class: 'term-col'}, this.termWrap, this.keyBar.el) : this.termWrap);
    this.pane.append(this.split);
    this.setFiles(this.wantsFiles());
    this.term.open(this.termWrap);
    this.term.onData(d => this.send(this.keyBar ? this.keyBar.apply(d) : d, true));
    this.term.onResize(({cols, rows}) => { if (this.running) invoke('ssh_resize', {tab: this.id, cols, rows}); });
    // Web-Adressen im Text erkennen; Strg+Klick (macOS: Cmd+Klick) öffnet sie im Standardbrowser
    this.term.registerLinkProvider(termLinkProvider(this.term, {
      activate: (e, url) => this.openLink(e, url), hover: url => this.hoverLink(url), leave: () => this.hoverLink(null)}));
    // Markieren kopiert auf Wunsch sofort (wie PuTTY); Rechtsklick öffnet ein Menü
    this.term.onSelectionChange(() => {
      if (S.settings.copyOnSelect && this.term.hasSelection()) copyText(this.term.getSelection());
    });
    this.termWrap.addEventListener('contextmenu', e => { e.preventDefault(); this.contextMenu(e.clientX, e.clientY); });
    const win = S.platform === 'windows', mac = isApple();
    this.term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true;
      const sel = this.term.hasSelection();
      // Kopieren: Strg+Umschalt+C, Strg+Einfg – und Strg+C, solange Text markiert ist (sonst Abbruch wie gewohnt)
      if ((e.ctrlKey && e.shiftKey && e.code === 'KeyC') || (e.ctrlKey && !e.shiftKey && e.code === 'Insert')
          || (sel && e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyC') || (mac && e.metaKey && e.code === 'KeyC')) {
        e.preventDefault(); this.copySelection(); return false;
      }
      // Einfügen: Strg+Umschalt+V, Umschalt+Einfg – unter Windows auch Strg+V (wie im Windows-Terminal)
      if ((e.ctrlKey && e.shiftKey && e.code === 'KeyV') || (e.shiftKey && !e.ctrlKey && e.code === 'Insert')
          || (win && e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyV') || (mac && e.metaKey && e.code === 'KeyV')) {
        e.preventDefault(); this.pasteClipboard(); return false;
      }
      if (e.ctrlKey && e.shiftKey && ['KeyW', 'KeyB', 'KeyN', 'KeyR', 'KeyA', 'KeyF'].includes(e.code)) return false;
      if (e.ctrlKey && ['PageUp', 'PageDown', 'Comma'].includes(e.code)) return false;
      return true;
    });
    new ResizeObserver(() => this.refit()).observe(this.termWrap);
    this.onTheme = () => this.applyPrefs();
    document.addEventListener('themechange', this.onTheme);
    Broadcast.register(this);
    if (adopt) this.adopt(adopt); else this.start();
  }
  // ---- Umzug in ein anderes Fenster ----
  async handoff() {
    if (this.connecting) throw new Error('Die Verbindung wird gerade aufgebaut – bitte kurz warten.');
    const d = {files: !!this.files, filesState: this.files ? this.files.state() : null};
    // Ausgabe im Programmkern zurückhalten, letzte Ausgabe noch ins Terminal schreiben, dann Inhalt sichern
    if (this.running) this.holding = await invoke('term_hold', {tab: this.id});
    d.running = !!this.holding;
    await new Promise(r => setTimeout(r, 60));
    await new Promise(r => this.term.write('', r));
    d.snapshot = termSnapshot(this.term);
    return d;
  }
  resume() {
    if (!this.holding) return;
    this.holding = false;
    const ch = new Channel();
    ch.onmessage = ev => this.onEvent(ev);
    invoke('term_attach', {tab: this.id, events: ch});
  }
  release() {
    this.disposed = true;
    Broadcast.unregister(this);
    document.removeEventListener('themechange', this.onTheme);
    this.term.dispose();
    if (this.files) this.files.closed = true;
  }
  async adopt(d) {
    if (d.files !== !!this.files) this.setFiles(d.files);
    // erst einpassen (richtige Spaltenzahl), dann den bisherigen Inhalt schreiben
    await new Promise(r => setTimeout(r, 120));
    this.refit();
    this.term.write(d.snapshot || '');
    if (!d.running) { this.setOffline(true); this.showEndPrompt('', false); if (this.files) this.files.detach('Die Sitzung ist beendet.'); return; }
    const ch = new Channel();
    ch.onmessage = ev => this.onEvent(ev);
    this.running = true;
    let ok = false;
    try { ok = await invoke('term_attach', {tab: this.id, events: ch}); } catch {}
    if (!ok) { this.ended('Die Sitzung wurde während des Umzugs beendet.', false); return; }
    invoke('ssh_resize', {tab: this.id, cols: this.term.cols, rows: this.term.rows});
    if (this.files) d.filesState && d.filesState.ready ? this.files.adoptState(d.filesState) : this.files.attachShared();
    Broadcast.refresh();
  }
  async copySelection() {
    const t = this.term.getSelection();
    if (t && await copyText(t)) this.term.clearSelection();
    this.term.focus();
  }
  async pasteClipboard() { const t = await pasteText(); if (t) this.term.paste(t); this.term.focus(); }
  openLink(e, url) {
    // Touch (iPadOS/Android): Tippen genügt, eine Taste zum Festhalten gibt es dort meist nicht
    if (isMobile() || (isApple() ? e.metaKey : e.ctrlKey)) openExternalUrl(url);
    else toast(`${cmdKey()}+Klick öffnet den Link im Browser`, 2500);
  }
  hoverLink(url) {
    this.linkUnderMouse = url;
    this.termWrap.title = url && !isMobile() ? `${url}\n${cmdKey()}+Klick: im Browser öffnen` : '';
  }
  contextMenu(x, y) {
    const link = this.linkUnderMouse, sel = this.term.hasSelection();
    popupMenu(null, [
      link ? {label: 'Link öffnen', icon: 'extlink', action: () => openExternalUrl(link)} : null,
      link ? {label: 'Link kopieren', icon: 'copy', action: () => copyText(link)} : null,
      link ? '-' : null,
      sel ? {label: 'Kopieren', icon: 'copy', key: isApple() ? 'Cmd+C' : 'Strg+C', action: () => this.copySelection()} : null,
      {label: 'Einfügen', icon: 'paste', key: S.platform === 'windows' ? 'Strg+V' : isApple() ? 'Cmd+V' : 'Strg+Umschalt+V', action: () => this.pasteClipboard()},
      {label: 'Alles auswählen', icon: 'selectall', action: () => { this.term.selectAll(); this.term.focus(); }},
      '-',
      {label: 'Terminal leeren', icon: 'trash', action: () => { this.term.clear(); this.term.focus(); }},
      this.local ? null : '-',
      this.local ? null : {label: this.files ? 'Dateibereich schließen' : 'Dateibereich öffnen', icon: 'files', key: isApple() ? 'Cmd+Umschalt+F' : 'Strg+Umschalt+F', action: () => { Tabs.active === this ? App.toggleFiles() : this.setFiles(!this.files); }},
    ], {x, y});
  }
  // Dateibereich (SFTP über dieselbe Anmeldung): je Verbindung „immer“/„nie“, sonst laut Einstellungen
  wantsFiles() {
    if (this.local) return false;
    const p = this.conn.sftpPanel;
    return p === 'on' ? true : p === 'off' ? false : S.settings.sftpWithSsh !== false;
  }
  setFiles(on) {
    if (on && !this.files) {
      this.files = new FilesPanel(this, this.conn, {compact: true, shared: true});
      this.split.prepend(this.files.wrap);
      if (this.running) this.files.attachShared();
      else if (this.offline) this.files.detach('Die Sitzung ist beendet. „Neu verbinden“ im Terminal verbindet auch die Dateien wieder.');
    } else if (!on && this.files) {
      this.files.close(); this.files.wrap.remove(); this.files = null;
    }
    setTimeout(() => this.refit(), 30);
  }
  refit() { if (this.pane.classList.contains('active') && this.termWrap.offsetWidth) try { this.fit.fit(); } catch {} }
  // allgemeine Terminal-Einstellungen bzw. die eigenen Werte der Verbindung übernehmen
  applyPrefs() {
    const tp = termPrefs(this.conn), o = this.term.options;
    o.theme = xtermTheme(tp.theme);
    this.termWrap.style.setProperty('--term-bg', tp.theme.bg);
    o.fontFamily = tp.fontFamily; o.fontSize = tp.fontSize; o.lineHeight = tp.lineHeight;
    o.cursorStyle = tp.cursorStyle; o.cursorBlink = tp.cursorBlink; o.scrollback = tp.scrollback;
    this.refit();
  }
  async start() {
    this.hideEndPrompt();
    this.term.reset(); this.refit();
    this.setLoading(true); this.setOffline(false);
    const ch = new Channel();
    ch.onmessage = ev => this.onEvent(ev);
    this.running = false; this.connecting = true;
    try {
      if (this.local) await invoke('shell_open', {tab: this.id, conn: this.conn, cols: this.term.cols, rows: this.term.rows, events: freshChannel(ch)});
      else await withUnlock(() => invoke('ssh_open', {tab: this.id, conn: effConn(this.conn), cols: this.term.cols, rows: this.term.rows, events: freshChannel(ch)}));
    } catch (e) { this.ended(String(e), true); }
  }
  async onEvent(ev) {
    if (await handlePrompt(this, ev)) return;
    switch (ev.type) {
      case 'status': this.term.write(`\x1b[2m${ev.text}\x1b[0m\r\n`); break;
      case 'connected':
        this.running = true; this.connecting = false; this.setLoading(false); this.setOffline(false);
        this.term.reset(); this.refit(); invoke('ssh_resize', {tab: this.id, cols: this.term.cols, rows: this.term.rows});
        if (this.files) this.files.attachShared();
        Broadcast.refresh();
        break;
      case 'data': this.term.write(b64ToBytes(ev.b64)); break;
      case 'closed': this.ended(ev.reason, false); break;
      case 'error': this.ended(ev.message, true); break;
    }
  }
  ended(msg, error) {
    if (this.disposed) return;
    this.running = false; this.connecting = false;
    this.setLoading(false); this.setOffline(true);
    this.term.write(`\r\n\x1b[${error ? '31' : '2'}m${msg.replace(/\n/g, '\r\n')}\x1b[0m\r\n\x1b[2m── ${this.local ? 'Shell' : 'Verbindung'} beendet ──\x1b[0m\r\n`);
    this.showEndPrompt(msg, error);
    if (this.files) this.files.detach(error ? msg : 'Die Sitzung ist beendet. „Neu verbinden“ im Terminal verbindet auch die Dateien wieder.');
    Broadcast.refresh();
  }
  // Rückfrage nach dem Ende der Verbindung: neu verbinden oder Tab schließen
  showEndPrompt(msg, error) {
    this.hideEndPrompt();
    const again = h('button', {class: 'suggested', onclick: () => this.start()}, this.local ? 'Neu starten' : 'Neu verbinden', h('kbd', {}, 'Enter'));
    const close = h('button', {onclick: () => Tabs.close(this)}, 'Tab schließen', h('kbd', {}, 'Esc'));
    const reason = (msg || '').trim();
    this.endPrompt = h('div', {class: 'ssh-ended' + (error ? ' error' : '')},
      h('div', {class: 'card'},
        h('div', {class: 't'}, this.local ? (error ? 'Shell konnte nicht gestartet werden' : 'Shell beendet') : error ? 'Verbindung fehlgeschlagen' : 'Verbindung beendet'),
        reason && !/^(verbindung|shell) beendet\.?$/i.test(reason) ? h('div', {class: 'r'}, reason) : null,
        h('div', {class: 's'}, this.local ? '„Neu starten“ öffnet eine neue Shell in diesem Tab. „Tab schließen“ schließt diesen Tab.' : error
          ? '„Neu verbinden“ versucht es noch einmal – z. B. nachdem der Server wieder erreichbar ist. „Tab schließen“ schließt diesen Tab.'
          : '„Neu verbinden“ baut die Sitzung mit denselben Zugangsdaten wieder auf' + (this.files ? ', auch der Dateibereich verbindet sich mit' : '') + '. „Tab schließen“ schließt diesen Tab.'),
        h('div', {class: 'btns'}, close, again)));
    this.termWrap.append(this.endPrompt);
    if (Tabs.active === this) setTimeout(() => this.term.focus(), 20);
  }
  hideEndPrompt() { if (this.endPrompt) { this.endPrompt.remove(); this.endPrompt = null; } }
  send(data, fromUser) {
    if (!this.running) {
      if (this.connecting) return;
      if (data === '\r' || data === '\n') this.start();
      else if (data === '\x1b' && this.endPrompt) Tabs.close(this);
      return;
    }
    invoke('ssh_input', {tab: this.id, data});
    if (fromUser) Broadcast.send(this, data);
  }
  activate() { setTimeout(() => { this.refit(); this.term.focus(); }, 20); }
  close() {
    this.disposed = true;
    invoke('ssh_close', {tab: this.id});
    Broadcast.unregister(this);
    document.removeEventListener('themechange', this.onTheme);
    this.term.dispose();
    if (this.files) this.files.close();
  }
}

// ---------- Dateien (SFTP) ----------
class FilesPanel {
  constructor(owner, conn, {compact = false, shared = false} = {}) {
    this.owner = owner; this.conn = conn; this.shared = shared; this.ready = false;
    this.path = '/'; this.home = '/'; this.history = []; this.showHidden = false; this.entries = []; this.selected = null;
    const btn = (icon, title, fn) => h('button', {class: 'icon', title, onclick: fn}, ico(icon));
    this.pathIn = h('input', {class: 'fpath mono', onkeydown: e => { if (e.key === 'Enter') this.navigate(this.pathIn.value); }});
    this.tbody = h('tbody');
    this.list = h('div', {class: 'flist'}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Größe'), h('th', {}, 'Geändert'), h('th', {}, 'Rechte'))), this.tbody));
    this.prev = h('div', {class: 'fprev'});
    this.statusLine = h('div', {class: 'fstatus'});
    this.el = h('div', {class: 'files' + (compact ? ' compact' : '')},
      h('div', {class: 'ftool'}, btn('back', 'Zurück', () => this.back()), btn('up', 'Übergeordneter Ordner', () => this.navigate(parentPath(this.path))),
        btn('home', 'Persönlicher Ordner', () => this.navigate(this.home)), compact ? null : this.pathIn,
        btn('refresh', 'Neu laden', () => this.navigate(this.path, false)), btn('eye', 'Versteckte Dateien zeigen', () => { this.showHidden = !this.showHidden; this.render(); }),
        btn('folderplus', 'Neuer Ordner', () => this.mkdir()), btn('upload', 'Hochladen …', () => this.upload()),
        btn('download', 'Herunterladen …', () => this.download()), btn('edit', 'Umbenennen …', () => this.rename()),
        btn('trash', 'Löschen …', () => this.remove())),
      h('div', {class: 'fbody'}, this.list, this.prev), this.statusLine);
    this.msg = h('div', {class: 'status-page'});
    this.wrap = h('div', {class: compact ? 'ssh-files' : 'files-full', style: compact ? {} : {flex: 1, display: 'flex'}}, this.msg);
    if (compact) {
      const g = h('div', {class: 'vgrip'});
      g.addEventListener('mousedown', e => {
        const start = e.clientX, w = this.wrap.offsetWidth;
        const mv = ev => { this.wrap.style.width = Math.max(220, Math.min(900, w + ev.clientX - start)) + 'px'; };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); owner.refit && owner.refit(); };
        addEventListener('mousemove', mv); addEventListener('mouseup', up);
      });
      this.wrap.append(g);
    }
    this.showMsg(shared ? 'Wartet auf die Anmeldung im Terminal …' : 'Verbinde …');
  }
  get tab() { return this.owner.id; }
  showMsg(text, buttons = []) {
    this.ready = false;
    clear(this.msg).append(h('p', {}, text), h('div', {class: 'btns'}, ...buttons.map(b => h('button', {class: 'big ' + (b.kind || ''), onclick: b.action}, b.label))));
    if (this.el.parentNode === this.wrap) this.el.remove();
    if (this.msg.parentNode !== this.wrap) this.wrap.prepend(this.msg);
  }
  showBrowser() { this.ready = true; this.msg.remove(); this.wrap.prepend(this.el); }
  async attachShared() {
    try {
      this.home = await invoke('sftp_open_shared', {tab: this.tab});
      if (this.closed) return invoke('sftp_close', {tab: this.tab});   // inzwischen abgeschaltet
      this.showBrowser(); this.navigate(this.home);
    }
    catch (e) { this.showMsg('Dateien nicht verfügbar: ' + e); }
  }
  async connectOwn() {
    this.showMsg('Verbinde …');
    this.owner.setLoading(true);
    const ch = new Channel();
    ch.onmessage = async ev => {
      if (await handlePrompt(this.owner, ev)) return;
      if (ev.type === 'status') this.showMsg(ev.text);
    };
    try {
      this.home = await withUnlock(() => invoke('sftp_connect', {tab: this.tab, conn: effConn(this.conn), events: freshChannel(ch)}));
      this.owner.setOffline(false); this.showBrowser(); this.navigate(this.home);
    } catch (e) {
      this.owner.setOffline(true);
      this.showMsg(String(e), [{label: 'Erneut verbinden', kind: 'suggested', action: () => this.connectOwn()}]);
    }
    this.owner.setLoading(false);
  }
  detach(text) { this.showMsg(text); }
  state() { return {ready: this.ready, home: this.home, path: this.path, showHidden: this.showHidden}; }
  // Sitzung im Programmkern besteht weiter: nur Anzeige wiederherstellen
  adoptState(st) {
    this.home = st.home; this.showHidden = !!st.showHidden;
    this.showBrowser(); this.navigate(st.path || st.home, false);
  }
  async navigate(path, remember = true) {
    try {
      const res = await invoke('sftp_list', {tab: this.tab, path});
      if (remember && res.path !== this.path) this.history.push(this.path);
      const keep = res.path === this.path && this.selected ? this.selected.name : null;
      this.path = res.path; this.entries = res.entries;
      this.selected = keep ? this.entries.find(x => x.name === keep) || null : null;
      this.pathIn.value = this.path; this.render();
    } catch (e) { toast(String(e)); }
  }
  back() { const p = this.history.pop(); if (p) this.navigate(p, false); }
  render() {
    clear(this.tbody);
    const vis = this.entries.filter(e => this.showHidden || !e.name.startsWith('.'));
    for (const e of vis) {
      const tr = h('tr', {class: this.selected === e ? 'sel' : '', onclick: () => { this.selected = e; this.render(); if (!e.dir) this.preview(e); },
        ondblclick: () => { if (e.dir) this.navigate(joinPath(this.path, e.name)); }},
        h('td', {class: 'n'}, h('img', {src: e.dir ? svgUrl('folder', accentColor()) : FILE_ICON(), style: {width: '14px', verticalAlign: '-2px', marginRight: '6px'}}), e.name + (e.link ? ' →' : '')),
        h('td', {class: 'dim'}, e.dir ? '' : humanSize(e.size)),
        h('td', {class: 'dim'}, e.mtime ? new Date(e.mtime * 1000).toLocaleString('de-DE', {dateStyle: 'short', timeStyle: 'short'}) : ''),
        h('td', {class: 'dim mono'}, e.perm ? modeString(e.perm) : ''));
      this.tbody.append(tr);
    }
    const hidden = this.entries.length - vis.length;
    const dirs = vis.filter(e => e.dir).length;
    this.statusLine.textContent = `${this.path} · ${dirs} Ordner, ${vis.length - dirs} Dateien` + (hidden ? ` · ${hidden} versteckt` : '');
    if (!this.selected || this.selected.dir) clear(this.prev).append(h('div', {class: 'status-page'}, h('img', {class: 'big', src: FILE_ICON(), style: {opacity: .5, width: '64px', height: '64px'}}), h('b', {}, 'Vorschau'), h('p', {}, 'Eine Datei auswählen, um sie hier anzusehen. Textdateien lassen sich direkt bearbeiten.')));
  }
  async preview(e) {
    const path = joinPath(this.path, e.name);
    clear(this.prev).append(h('div', {class: 'status-page'}, h('p', {}, 'Lade …')));
    try {
      const p = await invoke('sftp_preview', {tab: this.tab, path});
      clear(this.prev);
      if (p.kind === 'text') {
        const ta = h('textarea', {value: p.text, spellcheck: false});
        const save = h('button', {class: 'suggested', disabled: true, onclick: async () => {
          try { await invoke('sftp_write_text', {tab: this.tab, path, text: ta.value}); save.disabled = true; toast('Gespeichert: ' + e.name); }
          catch (err) { alertBox('Speichern fehlgeschlagen', String(err)); }
        }}, 'Speichern');
        ta.addEventListener('input', () => { save.disabled = false; });
        ta.addEventListener('keydown', ev => { if (ev.ctrlKey && ev.key === 's') { ev.preventDefault(); save.click(); } });
        this.prev.append(h('div', {class: 'ftool'}, h('span', {class: 'dim small', style: {flex: 1}}, e.name), save), ta);
      } else if (p.kind === 'image') this.prev.append(h('img', {src: p.url}));
      else this.prev.append(h('div', {class: 'status-page'}, h('p', {}, p.kind === 'toolarge' ? `Zu groß für die Vorschau (${humanSize(p.size)}).` : `Binärdatei (${humanSize(p.size)}) – keine Vorschau.`)));
    } catch (err) { clear(this.prev).append(h('div', {class: 'status-page'}, h('p', {}, String(err)))); }
  }
  async mkdir() {
    const n = await promptBox('Neuer Ordner', 'Name des Ordners', {okLabel: 'Anlegen'});
    if (!n) return;
    try { await invoke('sftp_mkdir', {tab: this.tab, path: joinPath(this.path, n)}); this.navigate(this.path, false); }
    catch (e) { alertBox('Fehler', String(e)); }
  }
  async upload() {
    const files = await dlg.open({multiple: true});
    if (!files) return;
    for (const f of [].concat(files)) {
      this.statusLine.textContent = shownPath(f) ? 'Lade hoch: ' + f : 'Lade hoch …';
      try { await invoke('sftp_upload', {tab: this.tab, local: f, remoteDir: this.path}); }
      catch (e) { alertBox('Hochladen fehlgeschlagen', String(e)); }
    }
    toast('Hochgeladen'); this.navigate(this.path, false);
  }
  async download() {
    const e = this.selected;
    if (!e || e.dir) return toast('Bitte zuerst eine Datei auswählen');
    const target = await dlg.save({defaultPath: e.name});
    if (!target) return;
    this.statusLine.textContent = 'Lade herunter: ' + e.name;
    try { const n = await invoke('sftp_download', {tab: this.tab, remote: joinPath(this.path, e.name), local: target}); toast(`Heruntergeladen: ${e.name} (${humanSize(n)})`); }
    catch (err) { alertBox('Herunterladen fehlgeschlagen', String(err)); }
    this.render();
  }
  async rename() {
    const e = this.selected;
    if (!e) return toast('Bitte zuerst einen Eintrag auswählen');
    const n = await promptBox('Umbenennen', null, {value: e.name, okLabel: 'Umbenennen'});
    if (!n || n === e.name) return;
    try { await invoke('sftp_rename', {tab: this.tab, from: joinPath(this.path, e.name), to: joinPath(this.path, n)}); this.navigate(this.path, false); }
    catch (err) { alertBox('Fehler', String(err)); }
  }
  async remove() {
    const e = this.selected;
    if (!e) return toast('Bitte zuerst einen Eintrag auswählen');
    if (!await confirmBox(`„${e.name}“ löschen?`, e.dir ? 'Der Ordner wird mit allem Inhalt gelöscht.' : 'Die Datei wird gelöscht.', 'Löschen', true)) return;
    try { await invoke('sftp_delete', {tab: this.tab, path: joinPath(this.path, e.name), dir: e.dir && !e.link}); this.navigate(this.path, false); }
    catch (err) { alertBox('Löschen fehlgeschlagen', String(err)); }
  }
  close() { this.closed = true; invoke('sftp_close', {tab: this.tab}); }
}

class SftpTab extends Tab {
  constructor(conn, adopt = null) {
    super(conn, null, adopt && adopt.id);
    this.kind = 'sftp';
    this.files = new FilesPanel(this, conn, {compact: false});
    this.pane.append(this.files.wrap);
    if (adopt && adopt.filesState && adopt.filesState.ready) this.files.adoptState(adopt.filesState);
    else this.files.connectOwn();
  }
  close() { this.files.close(); }
  async handoff() { return {filesState: this.files.state()}; }
  release() { this.files.closed = true; }
}

// ---------- RDP/VNC im Tab (eingebautes Modul vm-remote, Guacamole-Protokoll) ----------
// Cmd+Taste, die unter macOS als Strg+Taste an den RDP-Server geht (Keysyms a c f s v x y z)
const CMD_AS_CTRL = new Set([0x61, 0x63, 0x66, 0x73, 0x76, 0x78, 0x79, 0x7a]);
// iPadOS/Android: Fingerbedienung im RDP-/VNC-Tab. Guacamole verwirft Mausereignisse, die aus
// Touch-Eingaben stammen, daher eigene Gesten (der Zeiger springt an die berührte Stelle):
// Tippen = Linksklick (zweimal kurz hintereinander = Doppelklick an derselben Stelle), langes Drücken =
// Rechtsklick, Ziehen = mit gedrückter linker Taste ziehen, zwei Finger: Tippen = Rechtsklick,
// Wischen = Mausrad.
function guacTouch(tab) {
  const box = tab.box;
  let g = null, last = null;   // laufende Geste, letzter Tipp (für Doppelklicks)
  const pos = t => {
    const el = tab.display && tab.display.getElement(); if (!el) return null;
    const r = el.getBoundingClientRect();
    return {x: Math.max(0, Math.min(r.width - 1, t.clientX - r.left)), y: Math.max(0, Math.min(r.height - 1, t.clientY - r.top))};
  };
  const send = (p, btn) => { if (tab.client && p) tab.client.sendMouseState(new Guacamole.Mouse.State(Object.assign({x: p.x, y: p.y}, btn)), true); };
  const click = (p, b) => { send(p); send(p, {[b]: true}); send(p); };
  const midY = ts => (ts[0].clientY + ts[1].clientY) / 2;
  box.addEventListener('touchstart', e => {
    e.preventDefault();   // keine nachgebildeten Mausereignisse, kein Verschieben der Seite
    if (e.touches.length === 1) {
      const t = e.touches[0], p = pos(t); if (!p) return;
      g = {n: 1, p, x: t.clientX, y: t.clientY, drag: false, done: false, t: Date.now()};
      send(p);
      g.timer = setTimeout(() => { if (g && g.n === 1 && !g.drag) { click(g.p, 'right'); g.done = true; } }, 550);
    } else if (g && g.n === 1) {
      clearTimeout(g.timer);
      if (g.drag) send(g.p);   // linke Taste wieder loslassen
      g = {n: 2, p: g.p, y: midY(e.touches), acc: 0, scrolled: false, t: g.t, done: g.done || g.drag};
    }
  }, {passive: false});
  box.addEventListener('touchmove', e => {
    e.preventDefault(); if (!g) return;
    if (g.n === 1 && e.touches.length === 1) {
      const t = e.touches[0], p = pos(t); if (!p) return;
      if (!g.drag && !g.done && Math.hypot(t.clientX - g.x, t.clientY - g.y) > 10) { clearTimeout(g.timer); g.drag = true; send(g.p, {left: true}); }
      if (g.drag) { g.p = p; send(p, {left: true}); }
    } else if (g.n === 2 && e.touches.length >= 2) {
      const y = midY(e.touches); g.acc += y - g.y; g.y = y;
      while (Math.abs(g.acc) >= 30) {
        const b = g.acc < 0 ? 'down' : 'up';   // Finger nach oben = Inhalt nach unten (wie am Tablet gewohnt)
        send(g.p, {[b]: true}); send(g.p); g.acc += g.acc < 0 ? 30 : -30; g.scrolled = true;
      }
    }
  }, {passive: false});
  box.addEventListener('touchend', e => {
    e.preventDefault(); if (!g || e.touches.length) return;   // erst wenn alle Finger weg sind
    clearTimeout(g.timer);
    if (g.n === 1) {
      if (g.drag) send(g.p);
      else if (!g.done) {
        const now = Date.now();
        // zweiter Tipp kurz danach in der Nähe: an derselben Stelle klicken (Doppelklick)
        if (last && now - last.t < 450 && Math.hypot(g.x - last.x, g.y - last.y) < 24) g.p = last.p;
        click(g.p, 'left'); last = {t: now, x: g.x, y: g.y, p: g.p};
      }
    } else if (!g.scrolled && !g.done && Date.now() - g.t < 400) click(g.p, 'right');
    g = null;
  }, {passive: false});
  box.addEventListener('touchcancel', () => { if (g) { clearTimeout(g.timer); if (g.drag) send(g.p); } g = null; });
}

// iPadOS/Android: Tastenleiste unter dem RDP-/VNC-Bild (wie beim Terminal). Strg, Alt und Win gelten
// für die nächste Taste, auch von der Bildschirmtastatur (arm() vor, release() nach der Taste).
function guacKeyBar(tab) {
  const KS = {ctrl: 0xffe3, alt: 0xffe9, win: 0xffeb};
  const mods = new Set(), btns = {};
  let armed = false;
  const sync = () => { for (const m in KS) if (btns[m]) btns[m].classList.toggle('on', mods.has(m)); };
  const arm = () => { if (armed || !mods.size || !tab.client) return; armed = true; for (const m of mods) tab.client.sendKeyEvent(1, KS[m]); };
  const release = () => {
    if (!mods.size) return;
    if (armed && tab.client) for (const m of mods) tab.client.sendKeyEvent(0, KS[m]);
    armed = false; mods.clear(); sync();
  };
  const tap = (...ks) => {
    const c = tab.client; if (!c) return;
    arm(); for (const k of ks) c.sendKeyEvent(1, k); for (const k of [...ks].reverse()) c.sendKeyEvent(0, k); release();
  };
  const key = (id, label, fn, title) => {
    const b = h('button', {class: 'tk', title: title || null, 'aria-label': title || null}, label);
    b.addEventListener('pointerdown', e => { e.preventDefault(); fn(); });   // Fokus (Bildschirmtastatur) bleibt
    btns[id] = b; return b;
  };
  const mod = (id, label) => key(id, label, () => { mods.has(id) ? mods.delete(id) : mods.add(id); sync(); }, label + ' für die nächste Taste');
  const sep = () => h('span', {class: 'tk-sep'});
  const el = h('div', {class: 'term-keys'},
    key('kbd', ico('keyboard'), () => {
      const s = tab.sink; if (!s) return;
      if (document.activeElement === s) s.blur(); else s.focus();
    }, 'Tastatur ein- oder ausblenden'),
    sep(),
    key('esc', 'Esc', () => tap(0xff1b)), key('tab', 'Tab', () => tap(0xff09)),
    mod('ctrl', 'Strg'), mod('alt', 'Alt'), mod('win', tab.isRdp() ? 'Win' : 'Super'),
    sep(),
    key('left', '←', () => tap(0xff51), 'Pfeil links'), key('up', '↑', () => tap(0xff52), 'Pfeil hoch'),
    key('down', '↓', () => tap(0xff54), 'Pfeil runter'), key('right', '→', () => tap(0xff53), 'Pfeil rechts'),
    sep(),
    key('del', 'Entf', () => tap(0xffff)),
    tab.isRdp() ? key('cad', 'Strg+Alt+Entf', () => tap(0xffe3, 0xffe9, 0xffff)) : null,
    h('span', {class: 'spacer'}),
    key('paste', ico('paste'), () => tab.paste(true), 'Zwischenablage einfügen'));
  return {el, arm, release};
}

class GuacTab extends Tab {
  constructor(conn, password) {
    super(conn);
    this.kind = 'guac'; this.password = password;
    this.box = h('div', {class: 'guac', tabindex: 0});
    this.screen = h('div', {class: 'screen'});
    this.gmsg = h('div', {class: 'gmsg'}, 'Verbinde …');
    this.box.append(this.screen, this.gmsg);
    this.statusWrap = h('div', {style: {flex: 1, display: 'none'}});
    // iPadOS/Android: Tastenleiste darunter, Fingergesten statt Maus
    this.keyBar = isMobile() ? guacKeyBar(this) : null;
    this.pane.append(this.keyBar ? h('div', {class: 'term-col'}, this.box, this.keyBar.el) : this.box, this.statusWrap);
    if (isMobile()) guacTouch(this);
    this.box.addEventListener('mousedown', () => this.box.focus());
    this.box.addEventListener('focus', () => this.pushClipboard());
    new ResizeObserver(() => this.onResize()).observe(this.box);
    setTimeout(() => this.start(), 30);
  }
  start() {
    this.statusWrap.style.display = 'none'; this.box.style.display = '';
    clear(this.screen); this.gmsg.style.display = ''; this.gmsg.textContent = 'Verbinde …';
    this.setLoading(true); this.setOffline(false); this.failed = false;
    const gen = this.gen = (this.gen || 0) + 1;   // Meldungen einer älteren Sitzung ignorieren
    const ch = new Channel();
    ch.onmessage = ev => {
      if (gen !== this.gen) return;
      // vm-remote lauscht auf einem lokalen WebSocket – Bilddaten laufen direkt dorthin
      if (ev.type === 'socket') this.attach(ev.url, gen);
      else if (ev.type === 'closed') this.fail(ev.reason, false);
      else if (ev.type === 'error') this.fail(ev.message);
    };
    const [w, hgt] = this.wantSize();
    this.dpr = this.isRdp() ? (window.devicePixelRatio || 1) : 1;
    withUnlock(() => invoke('guac_open', {tab: this.id, conn: effConn(this.conn), password: this.password || null, width: w, height: hgt,
      dpi: Math.round(96 * (window.devicePixelRatio || 1)), events: freshChannel(ch)})).catch(e => this.fail(String(e)));
    this.box.focus();
  }
  attach(url, gen) {
    const G = Guacamole;
    if (this.failed || gen !== this.gen) return;
    const [base, query] = url.split('?');
    const tunnel = this.tunnel = new G.WebSocketTunnel(base);
    tunnel.receiveTimeout = 20000;
    this.gmsg.textContent = 'Verbunden – warte auf Bild …';
    const client = this.client = new G.Client(tunnel);
    const display = this.display = client.getDisplay();
    const el = display.getElement();
    this.screen.append(el);
    display.onresize = () => this.scale();
    client.onstatechange = s => { if (s === 3) { this.gmsg.style.display = 'none'; this.setLoading(false); } };
    client.onerror = st => { if (gen === this.gen) this.fail((st && (st.message || st.code)) || 'Unbekannter Fehler'); };
    client.onclipboard = (stream, mimetype) => {
      if (!/^text\//.test(mimetype)) return;
      const r = new G.StringReader(stream); let d = '';
      r.ontext = t => { d += t; }; r.onend = () => { this.lastClip = d; clip.writeText(d); };
    };
    const mouse = new G.Mouse(el);
    const send = state => client.sendMouseState(state, true);
    if (mouse.onEach) mouse.onEach(['mousedown', 'mouseup', 'mousemove'], e => send(e.state));
    else mouse.onmousedown = mouse.onmouseup = mouse.onmousemove = send;
    this.lastClip = null;   // neue Sitzung: der Server kennt die Zwischenablage noch nicht
    this.swallow = new Set(); this.cmd = null;
    const kb = this.keyboard = new G.Keyboard(this.box);
    if (this.keyBar) {
      // unsichtbares Eingabefeld für die Bildschirmtastatur (Guacamole liest auch deren Texteingaben);
      // je Sitzung neu, damit keine Empfänger älterer Sitzungen daran hängen
      if (this.sink) this.sink.remove();
      const sink = this.sink = h('textarea', {class: 'guac-sink', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off',
        spellcheck: 'false', 'aria-hidden': 'true', tabindex: -1});
      sink.addEventListener('compositionend', () => { sink.value = ''; });
      sink.addEventListener('input', e => { if (!e.isComposing) sink.value = ''; });
      this.box.append(sink);
      kb.listenTo(sink);
      // Android meldet bei manchen Tasten der Bildschirmtastatur (Rücktaste) kein passendes Loslassen:
      // nach jedem Loslassen im Feld noch gedrückte Tasten freigeben, außer Umschalt, Strg, Alt & Co.
      const MODS = new Set([0xffe1, 0xffe2, 0xffe3, 0xffe4, 0xffe5, 0xffe7, 0xffe8, 0xffe9, 0xffea, 0xffeb, 0xffec, 0xfe03]);
      sink.addEventListener('keyup', () => setTimeout(() => {
        for (const k of Object.keys(kb.pressed)) if (!MODS.has(+k)) kb.release(+k);
      }, 0));
    }
    // macOS + RDP: Cmd+Buchstabe wie Strg+Buchstabe (Kopieren, Einfügen, …), Cmd allein wie bisher
    const macCmd = isApple() && this.isRdp();
    const isCmd = ks => ks === 0xffe7 || ks === 0xffe8;
    kb.onkeydown = ks => {
      if (kb.modifiers.ctrl && kb.modifiers.alt && ks === 0xff0d) { App.toggleImmersive(this); return false; }
      this.swallow.delete(ks);   // macOS liefert bei gedrückter Cmd-Taste nicht immer ein keyup
      if (macCmd && isCmd(ks)) { this.cmd = {ks, state: 'held'}; return false; }   // erst zurückhalten
      if (this.cmd && this.cmd.state !== 'sent') {
        const lower = ks >= 0x41 && ks <= 0x5a ? ks + 0x20 : ks;
        if (CMD_AS_CTRL.has(lower)) {
          this.cmd.state = 'used'; this.swallow.add(ks);
          if (lower === 0x76) this.paste(true); else this.sendCtrl(lower);
          return false;
        }
        client.sendKeyEvent(1, this.cmd.ks); this.cmd.state = 'sent';   // andere Taste: Cmd wie bisher weitergeben
      }
      // Einfügen (Strg+V, Umschalt+Einfg): erst die Zwischenablage übertragen, dann die Tasten
      const ctrlV = kb.modifiers.ctrl && !kb.modifiers.alt && (ks === 0x76 || ks === 0x56);
      if (ctrlV || (kb.modifiers.shift && !kb.modifiers.ctrl && ks === 0xff63)) {
        this.swallow.add(ks); this.paste(false, ctrlV ? 0x76 : 0xff63); return false;
      }
      if (this.keyBar) this.keyBar.arm();
      client.sendKeyEvent(1, ks); return false;
    };
    kb.onkeyup = ks => {
      if (this.swallow.delete(ks)) return;
      if (this.cmd && isCmd(ks)) {
        const st = this.cmd.state; this.cmd = null;
        if (st === 'sent') client.sendKeyEvent(0, ks);
        else if (st === 'held') { client.sendKeyEvent(1, ks); client.sendKeyEvent(0, ks); }
        return;
      }
      client.sendKeyEvent(0, ks);
      if (this.keyBar) this.keyBar.release();
    };
    this.box.addEventListener('blur', () => { kb.reset(); this.cmd = null; this.swallow.clear(); });
    // eigene Anweisungen von vm-remote abfangen (der Client hat oninstruction gerade gesetzt)
    const orig = tunnel.oninstruction;
    tunnel.oninstruction = (op, args) => {
      if (gen !== this.gen) return;
      if (op === 'x-cursor') return this.setCursor(args);
      if (op === 'x-closed') return this.fail(args[0] || 'Die Verbindung wurde beendet.', false);
      if (op === 'x-cert') return this.onCert(args, gen);
      if (op === 'error') return this.fail(args[0] || 'Unbekannter Fehler');
      orig(op, args);
    };
    client.connect(query);
    this.box.focus();
  }
  setCursor(args) { this.cursorArgs = args; this.cursorScale = null; this.applyCursor(); }
  // Zeigerbild des Servers im selben Maßstab wie das Bild anzeigen. Der Server liefert es in
  // Desktop-Pixeln (auf Retina/HiDPI doppelt so groß), CSS-Zeiger gelten aber in CSS-Punkten –
  // daher umrechnen und auf HiDPI-Bildschirmen in voller Auflösung (image-set … 2x) ausgeben.
  applyCursor() {
    const el = this.display && this.display.getElement(), a = this.cursorArgs;
    if (!el || !a) return;
    const [mode, hx, hy, png] = a;
    if (mode !== 'image') { el.style.cursor = mode === 'hidden' ? 'none' : 'default'; return; }
    const s = this.display.getScale() || 1, dpr = window.devicePixelRatio || 1;
    if (this.cursorScale === s * dpr) return;
    this.cursorScale = s * dpr;
    const img = new Image(), args = a;
    img.onload = () => {
      if (this.cursorArgs !== args) return;   // inzwischen ein neuer Zeiger
      const cw = Math.max(1, Math.round(img.width * s)), ch = Math.max(1, Math.round(img.height * s));
      const x = Math.min(cw - 1, Math.round(+hx * s)), y = Math.min(ch - 1, Math.round(+hy * s));
      const bitmap = f => {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(cw * f)); c.height = Math.max(1, Math.round(ch * f));
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
      };
      if (dpr !== 1) {
        const url = bitmap(dpr);
        for (const fn of ['image-set', '-webkit-image-set']) {
          el.style.cursor = '';
          el.style.cursor = `${fn}(url(${url}) ${dpr}x) ${x} ${y}, default`;
          if (el.style.cursor) return;
        }
      }
      el.style.cursor = `url(${bitmap(1)}) ${x} ${y}, default`;   // ohne image-set: in CSS-Größe
    };
    img.src = 'data:image/png;base64,' + png;
  }
  isRdp() { return this.conn.type === 'rdp'; }
  // Gewünschte Desktopgröße. RDP: in echten Bildschirmpixeln (Retina/HiDPI: Tab-Größe × Pixeldichte,
  // der Server skaliert seine Oberfläche dazu passend) – so ist das Bild scharf und füllt den Tab genau.
  // Breite gerade (Vorgabe des RDP-Protokolls). VNC: der Server bestimmt die Größe, wie bisher.
  wantSize() {
    const r = this.isRdp() ? (window.devicePixelRatio || 1) : 1;
    let w = Math.round(Math.max(320, this.box.clientWidth) * r), hgt = Math.round(Math.max(240, this.box.clientHeight) * r);
    w = Math.min(8192, w - (w % 2)); hgt = Math.min(8192, hgt);
    return [w, hgt];
  }
  scale() {
    const d = this.display; if (!d) return;
    const dw = d.getWidth(), dh = d.getHeight(), bw = this.box.clientWidth, bh = this.box.clientHeight;
    if (!dw || !dh || !bw || !bh) return;
    // RDP: immer ganz einpassen (auch vergrößern, falls der Server die Größe nicht ändern kann);
    // VNC: höchstens 1:1 in Bildschirmpixeln
    const fit = Math.min(bw / dw, bh / dh);
    d.scale(this.isRdp() ? fit : Math.min(fit, 1));
    this.applyCursor();   // Zeiger im neuen Maßstab
  }
  onResize() {
    this.scale();
    clearTimeout(this.rt);
    // Bildschirmtastatur offen (iPadOS/Android): Bild nur einpassen, die Desktopgröße bleibt
    if (this.sink && document.activeElement === this.sink) return;
    this.rt = setTimeout(() => {
      if (!this.client || !this.box.clientWidth) return;
      // Pixeldichte geändert (Fenster auf anderen Bildschirm gezogen): neu verbinden für die passende Skalierung
      if (this.isRdp() && this.dpr && (window.devicePixelRatio || 1) !== this.dpr && !this.failed) { this.reconnect(); return; }
      const [w, hgt] = this.wantSize();
      this.client.sendSize(w, hgt);
    }, 250);
  }
  reconnect() {
    try { this.client && this.client.disconnect(); } catch {}
    invoke('guac_close', {tab: this.id});
    this.client = null; this.display = null;
    this.start();
  }
  // lokale Zwischenablage an den Server geben; true, wenn sie sich geändert hat und übertragen wurde
  async pushClipboard() {
    try {
      const t = await clip.readText();
      if (t && t !== this.lastClip && this.client) {
        this.lastClip = t;
        const w = new Guacamole.StringWriter(this.client.createClipboardStream('text/plain'));
        w.sendText(t); w.sendEnd();
        return true;
      }
    } catch {}
    return false;
  }
  // Strg+Taste an den Server (für Cmd+Taste unter macOS)
  sendCtrl(ks) {
    const c = this.client; if (!c) return;
    c.sendKeyEvent(1, 0xffe3); c.sendKeyEvent(1, ks); c.sendKeyEvent(0, ks); c.sendKeyEvent(0, 0xffe3);
  }
  // Einfügen: zuerst die aktuelle Zwischenablage übertragen und dem Server kurz Zeit geben, sie zu
  // übernehmen (RDP: die Formatliste läuft über einen eigenen Kanal, die Tasten über den Eingabeweg) –
  // sonst fügt er noch den alten Inhalt ein. Danach die Tasten; die gedrückte Modifikatortaste
  // ergänzen, falls der Nutzer sie inzwischen losgelassen hat.
  async paste(fromCmd, ks = 0x76) {
    if (await this.pushClipboard()) await new Promise(r => setTimeout(r, 150));
    const c = this.client, kb = this.keyboard; if (!c) return;
    if (fromCmd) { this.sendCtrl(ks); return; }
    const mod = ks === 0xff63 ? 0xffe1 : 0xffe3;
    const held = ks === 0xff63 ? kb.modifiers.shift : kb.modifiers.ctrl;
    if (!held) c.sendKeyEvent(1, mod);
    c.sendKeyEvent(1, ks); c.sendKeyEvent(0, ks);
    if (!held) c.sendKeyEvent(0, mod);
  }
  // vm-remote wartet vor der Anmeldung: Zertifikat des RDP-Servers unbekannt oder geändert
  onCert([status, fingerprint, subject, issuer], gen) {
    const changed = status === 'changed';
    this.setLoading(false);
    if (App.immersiveTab === this) App.leaveImmersive();
    const text = (changed ? '⚠ Das Zertifikat hat sich seit der letzten Verbindung GEÄNDERT. Das kann auf einen Angriff hindeuten – nur fortfahren, wenn der Server neu eingerichtet wurde oder sein Zertifikat erneuert hat.\n\n'
        : 'Dieser Server ist noch unbekannt. Bitte vor der Anmeldung sein Zertifikat bestätigen.\n\n') +
      (subject ? `Ausgestellt für: ${subject}\n` : '') + (issuer ? `Aussteller: ${issuer}\n` : '') + `SHA-256: ${fingerprint}\n\n` +
      'Windows verwendet für RDP meist ein selbst ausgestelltes Zertifikat. Vergleiche den Fingerabdruck am besten mit dem auf dem Server angezeigten.';
    const answer = async ok => {
      if (gen !== this.gen || this.failed) return;
      if (ok) {
        this.conn.rdpCert = fingerprint;
        const f = findNode(this.conn.id);
        if (f) { f.node.rdpCert = fingerprint; await saveData(); }
        this.setLoading(true);
      }
      this.statusWrap.style.display = 'none'; this.box.style.display = '';
      this.tunnel.sendMessage('x-trust', ok ? '1' : '0');
      this.box.focus();
    };
    this.box.style.display = 'none'; this.statusWrap.style.display = 'flex';
    clear(this.statusWrap).append(statusPage({icon: svgUrl('shield', changed ? '#e66100' : accentColor()), title: 'Zertifikat prüfen', text,
      buttons: [{label: 'Abbrechen', action: () => answer(false)},
                {label: changed ? 'Trotzdem verbinden' : 'Vertrauen und verbinden', kind: changed ? '' : 'suggested', action: () => answer(true)}]}));
  }
  fail(text, error = true) {
    if (this.failed) return;
    this.failed = true;
    try { this.client && this.client.disconnect(); } catch {}
    this.setLoading(false); this.setOffline(true);
    if (App.immersiveTab === this) App.leaveImmersive();
    this.box.style.display = 'none'; this.statusWrap.style.display = 'flex';
    // iPadOS/Android: kein externes RDP-/VNC-Programm, nur Schließen und Neu verbinden
    const ext = !isMobile();
    clear(this.statusWrap).append(statusPage({icon: connIconUrl(this.conn), title: this.conn.name,
      text: (text ? text + '\n\n' : '') + (ext
        ? '„Tab schließen“ schließt diesen Tab, „In eigenem Fenster öffnen“ startet die Sitzung im externen ' +
          (this.conn.type === 'vnc' ? 'VNC' : 'RDP') + '-Programm, „Neu verbinden“ öffnet sie erneut hier im Tab.'
        : '„Tab schließen“ schließt diesen Tab, „Neu verbinden“ öffnet die Sitzung erneut.'),
      buttons: [{label: 'Tab schließen', action: () => Tabs.close(this)},
                ext ? {label: 'In eigenem Fenster öffnen', action: () => App.openExternal(this.conn, this.password)} : null,
                {label: 'Neu verbinden', kind: 'suggested', action: () => this.start()}].filter(Boolean)}));
  }
  activate() {
    setTimeout(() => { this.onResize(); this.box.focus(); }, 30);
    if (S.settings.rdpFullscreen && this.box.style.display !== 'none') App.enterImmersive(this);
  }
  deactivate() { if (App.immersiveTab === this) App.leaveImmersive(); }
  close() { try { this.client && this.client.disconnect(); } catch {} invoke('guac_close', {tab: this.id}); }
  // RDP/VNC verbindet im neuen Fenster neu (der Server übernimmt die Sitzung)
  async handoff() { return {password: this.password || null}; }
}

// Pixeldichte ändert sich (Fenster auf anderen Bildschirm gezogen) – RDP-Tabs anpassen
(function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => {
    for (const t of Tabs.list) if (t.kind === 'guac' && t.client) t.onResize();
    watchDpr();
  }, {once: true});
})();

// ---------- Externe Programme / TeamViewer ----------
class ExtTab extends Tab {
  constructor(conn, password) {
    super(conn);
    this.kind = 'ext'; this.password = password; this.running = false;
    this.logEl = h('pre');
    this.wrap = h('div', {style: {flex: 1, display: 'flex'}});
    this.pane.append(this.wrap);
    this.start();
  }
  render(text) {
    const tv = this.conn.type === 'teamviewer';
    clear(this.wrap).append(statusPage({icon: connIconUrl(this.conn), title: this.conn.name, text, log: this.logEl,
      buttons: this.running ? (tv ? [] : [{label: 'Trennen', kind: 'destructive', action: () => { this.stopping = true; invoke('ext_stop', {tab: this.id}); }}])
                            : [{label: 'Tab schließen', action: () => Tabs.close(this)},
                               {label: tv ? 'Erneut öffnen' : 'Neu verbinden', kind: 'suggested', action: () => this.start()}]}));
  }
  async start() {
    this.logEl.textContent = '';
    const ch = new Channel();
    ch.onmessage = ev => this.onEvent(ev);
    this.running = true; this.setOffline(false);
    this.render('Starte …');
    try { await withUnlock(() => invoke('ext_open', {tab: this.id, conn: effConn(this.conn), password: this.password || null, fullscreen: !!S.settings.rdpFullscreen, events: freshChannel(ch)})); }
    catch (e) { this.running = false; this.render(String(e)); }
  }
  async onEvent(ev) {
    const tv = this.conn.type === 'teamviewer';
    if (ev.type === 'started') {
      this.logEl.textContent += `$ ${ev.label}\n`;
      let note = tv ? 'TeamViewer wurde mit dieser ID gestartet – die Sitzung läuft im TeamViewer-Fenster.' : 'Die Sitzung läuft in einem eigenen Fenster.';
      if (tv) {
        const pw = await withUnlock(() => invoke('secret_get', {id: secretId(this.conn)})).catch(() => null);
        if (pw) {
          await clip.writeText(pw);
          this.pwNote = 'Das gespeicherte Passwort liegt 45 Sekunden in der Zwischenablage: im TeamViewer-Fenster mit Strg+V einfügen.';
          setTimeout(async () => { try { if (await clip.readText() === pw) await clip.writeText(''); } catch {} }, 45000);
        }
      }
      this.render(note + (this.pwNote ? '\n' + this.pwNote : ''));
    } else if (ev.type === 'line') { this.logEl.textContent += ev.text + '\n'; }
    else if (ev.type === 'exited') {
      this.running = false; this.setOffline(!tv);
      this.render(tv ? (ev.code === 0 || ev.code === null ? 'An TeamViewer übergeben – die Sitzung läuft im TeamViewer-Fenster.' + (this.pwNote ? '\n' + this.pwNote : '')
                                                           : `TeamViewer wurde mit Fehlercode ${ev.code} beendet. Läuft der Dienst? „sudo systemctl enable --now teamviewerd“.`)
                     : (this.stopping ? 'Getrennt.' : ev.code === 0 || ev.code === null ? 'Die Sitzung wurde beendet.' : `Die Sitzung wurde mit Fehlercode ${ev.code} beendet. Details im Protokoll.`));
      this.stopping = false;
    } else if (ev.type === 'error') { this.running = false; this.setOffline(true); this.render(ev.message); }
  }
  close() { if (this.running && this.conn.type !== 'teamviewer') invoke('ext_stop', {tab: this.id}); }
  async handoff() { throw new Error('Externe Programme laufen in eigenen Fenstern – dieser Tab bleibt hier.'); }
}

// ---------- Web-Oberflächen ----------
class WebTab extends Tab {
  constructor(conn, url, title, adopt = null) {
    super(conn, title, adopt && adopt.id);
    this.kind = 'web'; this.url = url || conn.host; this.opened = false; this.statusShown = false;
    this.adopted = !!(adopt && adopt.opened);   // Seite besteht schon und zieht aus einem anderen Fenster um
    this.host = h('div', {class: 'web-host'});
    this.statusWrap = h('div', {style: {flex: 1, display: 'none'}});
    this.pane.append(this.host, this.statusWrap);
    new ResizeObserver(() => this.sendBounds()).observe(this.host);
  }
  rect() {
    const r = this.host.getBoundingClientRect();
    // Die Webseite ist eine eigene, native Ansicht und liegt immer über der Oberfläche.
    // Normalfall (alle Systeme): Sie füllt den Tab ganz aus; den linken Rand überwacht web_edge,
    // die ausgeklappte Seitenleiste überdeckt ein Bild der Seite (freeze).
    // Rückfall, wenn kein Bild möglich ist: links einen Streifen frei lassen (dort erreicht die
    // Maus den Rand-Auslöser), bei ausgeklappter Seitenleiste rückt die Seite neben sie.
    let left = r.left;
    if (S.settings.autohide && !webOverlap() && !document.body.classList.contains('immersive')) {
      const open = document.body.classList.contains('side-open');
      left = Math.max(left, open ? 8 + $('#sidebar').offsetWidth + 8 : 12);
    }
    return [left, r.top, Math.max(1, r.right - left), r.height];
  }
  // Seitenleiste klappt aus: Bild der Seite zeigen und die native Ansicht ausblenden
  async freeze() {
    if (!webOverlap() || !this.opened || this.statusShown || this.frozen || !this.active()) return;
    this.frozen = true;
    let img = null;
    let err = null;
    try { img = await invoke('web_snapshot', {tab: this.id}); } catch (e) { err = e; }
    if (!this.frozen) return;   // inzwischen wieder eingeklappt
    if (!img && S.platform !== 'macos') {
      // Kein Bild (z. B. ältere WebView2/WebKitGTK): für diese Sitzung wie früher – Seite rückt zur Seite
      webOverlapOff = true; this.frozen = false;
      invoke('ui_log', {msg: 'Web-Standbild nicht möglich, Seitenleiste verschiebt die Seite: ' + err}).catch(() => {});
      webEdgeWatch(); this.syncVisible(); this.sendBounds();
      return;
    }
    if (img) this.host.style.backgroundImage = `url("${img}")`;
    this.syncVisible();
  }
  // Seitenleiste eingeklappt: echte Seite wieder zeigen
  thaw() {
    if (!this.frozen) return;
    this.frozen = false;
    this.syncVisible(); this.sendBounds();
    setTimeout(() => { if (!this.frozen) this.host.style.backgroundImage = ''; }, 200);
  }
  active() { return Tabs.active === this; }
  async activate() {
    webEdgeWatch();
    if (!this.opened) { this.opened = true; await (this.adopted ? this.moveHere() : this.open()); }
    this.syncVisible(); this.sendBounds();
    if (document.body.classList.contains('side-open')) this.freeze();
  }
  async open() {
    this.setLoading(true);
    const wc = webCredOf(this.conn);
    const fill = wc ? {cred: wc.id, user: wc.user || ''} : null;
    try { await withUnlock(() => invoke('web_open', {tab: this.id, url: this.url, rect: this.rect(), conn: this.conn, fill})); this.setOffline(false); }
    catch (e) { this.opened = false; this.showStatus('Die Seite konnte nicht geöffnet werden:\n' + e, [{label: 'Erneut versuchen', kind: 'suggested', action: () => { this.hideStatus(); this.activate(); }}]); }
    this.setLoading(false);
    this.syncVisible();
  }
  // Seite aus dem anderen Fenster übernehmen (ohne Neuladen)
  async moveHere() {
    this.adopted = false;
    try { await invoke('web_move', {tab: this.id}); this.setOffline(false); }
    catch (e) { this.opened = false; this.showStatus('Die Seite konnte nicht übernommen werden:\n' + e, [{label: 'Neu laden', kind: 'suggested', action: () => { this.hideStatus(); this.activate(); }}]); }
  }
  async handoff() {
    if (this.opened) await invoke('web_show', {tab: this.id, visible: false});
    return {url: this.url, opened: this.opened && !this.statusShown};
  }
  release() { if (!this.opened || this.statusShown) this.close(); }
  resume() { this.syncVisible(); }
  sendBounds() { if (this.opened && this.active() && this.host.offsetWidth) invoke('web_bounds', {tab: this.id, rect: this.rect()}); }
  syncVisible() { if (this.opened) invoke('web_show', {tab: this.id, visible: this.active() && !this.statusShown && !overlayCount && !this.frozen}); }
  deactivate() {
    this.frozen = false; this.host.style.backgroundImage = '';
    if (this.opened) invoke('web_show', {tab: this.id, visible: false});
    webEdgeWatch();
  }
  close() { invoke('web_close', {tab: this.id}); }
  // Zugang aus dem Tresor in die gerade angezeigte Seite eintragen
  fillMenu(anchor) {
    if (!this.opened || this.statusShown) { toast('Die Seite ist noch nicht geöffnet.'); return; }
    const auto = webCredOf(this.conn);
    const creds = [...credentials()].sort((a, b) => (b === auto) - (a === auto) || credFolderPath(a.folder).localeCompare(credFolderPath(b.folder), 'de') || a.name.localeCompare(b.name, 'de'));
    popupMenu(anchor, [
      ...creds.map(c => ({label: `${c.folder && credFolderPath(c.folder) ? credFolderPath(c.folder) + ' › ' : ''}${c.name}${c.user ? ' · ' + c.user : ''}${c === auto ? ' (automatisch)' : ''}`, icon: 'key', action: () => this.fill(c)})),
      creds.length ? '-' : null,
      {label: 'Neuen Zugang anlegen …', icon: 'plus', action: async () => { const c = await credentialDialog(null); if (c) this.fill(c); }},
      Plugins.on('vault') ? {label: 'Passworttresor öffnen', icon: 'lock', action: () => openVaultManager()} : null,
    ]);
  }
  async fill(c, anyHost = false) {
    try {
      const foreign = await withUnlock(() => invoke('web_fill', {tab: this.id, cred: c.id, user: c.user || '', url: this.url, anyHost}));
      if (foreign) {
        // Seite gehört nicht zur Verbindung (z. B. Weiterleitung auf eine Anmeldeseite) – nachfragen
        if (await confirmBox('Zugang auf fremder Seite eintragen?',
          `Die angezeigte Seite gehört zu „${foreign}“, nicht zu dieser Verbindung. Benutzer und Passwort von „${c.name}“ trotzdem dort eintragen?`,
          'Eintragen', true)) return this.fill(c, true);
        return;
      }
      toast(`Zugang „${c.name}“ eingetragen`);
    } catch (e) { toast('Ausfüllen fehlgeschlagen: ' + e); }
  }
  showStatus(text, buttons, title, icon) {
    this.statusShown = true; this.host.style.display = 'none'; this.statusWrap.style.display = 'flex';
    clear(this.statusWrap).append(statusPage({icon: icon || connIconUrl(this.conn), title: title || this.conn.name, text, buttons}));
    this.syncVisible();
  }
  hideStatus() { this.statusShown = false; this.host.style.display = ''; this.statusWrap.style.display = 'none'; this.syncVisible(); this.sendBounds(); }
  onTls(ev) {
    let own = false;
    try { own = new URL(ev.uri).hostname === new URL(this.conn.host).hostname; } catch {}
    const changed = own && ev.changed;
    const text = (changed ? '⚠ Das Zertifikat hat sich seit dem letzten Besuch GEÄNDERT. Das kann auf einen Angriff hindeuten – nur fortfahren, wenn das Gerät neu eingerichtet wurde.\n\n' : '') +
      `Das Zertifikat von ${ev.host} ist ${(ev.reasons.length ? ev.reasons : ['nicht vertrauenswürdig']).join(', ')}.\n\n` +
      (ev.subject ? `Ausgestellt für: ${ev.subject}\n` : '') + (ev.issuer ? `Aussteller: ${ev.issuer}\n` : '') +
      (ev.until ? `Gültig bis: ${ev.until}\n` : '') + `SHA-256: ${ev.fingerprint}\n\n` +
      'Bei Management-Oberflächen im eigenen Netz ist das oft normal. Vergleiche den Fingerabdruck am besten mit dem am Gerät angezeigten.';
    this.showStatus(text, [
      {label: 'Abbrechen', action: () => this.showStatus('Verbindung abgebrochen – dem Zertifikat wurde nicht vertraut.', [{label: 'Erneut versuchen', kind: 'suggested', action: () => { this.hideStatus(); invoke('web_close', {tab: this.id}); this.opened = false; this.activate(); }}])},
      {label: own ? 'Vertrauen und merken' : 'Diesmal vertrauen', kind: changed ? '' : 'suggested', action: async () => {
        if (own) {
          const f = findNode(this.conn.id);
          if (f) { f.node.tlsCert = ev.pem; this.conn.tlsCert = ev.pem; await saveData(); }
        }
        this.hideStatus();
        invoke('web_trust', {tab: this.id, pem: ev.pem, host: ev.host, uri: ev.uri});
      }}], 'Zertifikat prüfen', svgUrl('shield', changed ? '#e66100' : accentColor()));
  }
}
// Seitenleiste überlappt die Webseite (Bild der Seite darunter, Rand per web_edge) – auf allen
// Systemen; schlägt das Bild fehl, schaltet freeze() für diese Sitzung auf das alte Verhalten um
let webOverlapOff = false;
function webOverlap() { return !webOverlapOff; }
// Mausposition am linken Rand überwachen, solange ein Web-Tab sichtbar ist und die Seitenleiste
// automatisch ausblendet (über der nativen Ansicht kommen keine Mausereignisse an)
let webEdgeOn = null;
function webEdgeWatch() {
  const t = Tabs.active;
  const on = !!(webOverlap() && t && t.kind === 'web' && S.settings.autohide && !document.body.classList.contains('immersive'));
  if (on !== webEdgeOn) { webEdgeOn = on; invoke('web_edge', {on}).catch(() => {}); }
}
listen('web-edge', e => {
  if (!S.settings.autohide || document.body.classList.contains('immersive')) return;
  if (e.payload) { clearTimeout(App.hideT); if (!document.body.classList.contains('side-open')) App.showSidebarSoon(); }
  else App.cancelShow();
});
overlayHooks.push(open => { const t = Tabs.active; if (t && t.kind === 'web') t.syncVisible(); });
// Seitenleiste ein-/ausgeklappt, Vollbild usw.: Webseite sofort neu platzieren; nach dem
// Einklappen (Animation abwarten) die echte Seite wieder zeigen
let webThawT = null;
new MutationObserver(() => {
  webEdgeWatch();
  const t = Tabs.active;
  if (!t || t.kind !== 'web') return;
  t.sendBounds();
  clearTimeout(webThawT);
  if (t.frozen && !document.body.classList.contains('side-open'))
    webThawT = setTimeout(() => { if (Tabs.active === t && !document.body.classList.contains('side-open')) t.thaw(); }, (S.settings.sidebarAnimation ?? 240) + 20);
}).observe(document.body, {attributes: true, attributeFilter: ['class']});
listen('web-tls', e => { const t = Tabs.byId(e.payload.tab); if (t) t.onTls(e.payload); });
listen('web-popup', e => {
  const parent = Tabs.byId(e.payload.tab);
  if (!parent) return;
  Tabs.add(new WebTab(parent.conn, e.payload.url, `${parent.conn.name} – Fenster`));
});
