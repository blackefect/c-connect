'use strict';
// Hauptfenster: Verbindungsbaum, Tabs, Kopfleiste, Tastenkürzel, Start

// ---------- Verbindungsbaum ----------
const Tree = {
  colors: new WeakMap(),
  colorOf(node) { return this.colors.get(node) || node.color || accentColor(); },
  render() {
    const root = clear($('#tree'));
    const build = (folder, parentColor, container) => {
      for (const n of folder.children || []) {
        const color = n.color || parentColor || accentColor();
        this.colors.set(n, color);
        const key = nodeKey(n), isF = n.type === 'folder', open = S.expanded.has(key);
        const el = h('div', {class: 'node' + (S.selected === key ? ' sel' : ''), draggable: true, role: 'treeitem', 'data-key': key,
            title: isF ? describe(n) : `${n.name}\n${describe(n)}`},
          h('span', {class: 'tw' + (open ? ' open' : ''), onclick: e => { e.stopPropagation(); this.toggle(key); }}, isF ? ico('chevron') : ''),
          nodeIcon(n, color),
          h('div', {class: 'nl'}, h('div', {class: 'nn'}, n.name || '(ohne Namen)')),
          !isF && OwnPw.has(n) ? h('span', {class: 'own-pw', title: 'Eigenes Passwort in der Verbindung gespeichert\n(nicht geerbt, kein Zugang aus dem Tresor)'}, ico('key')) : null);
        el.addEventListener('click', () => this.select(key));
        el.addEventListener('dblclick', () => isF ? this.toggle(key) : App.connect(n));
        el.addEventListener('contextmenu', e => { e.preventDefault(); this.select(key); this.contextMenu(n, e.clientX, e.clientY); });
        el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-vm', key); e.dataTransfer.effectAllowed = 'move'; });
        el.addEventListener('dragover', e => {
          e.preventDefault();
          const r = el.getBoundingClientRect(), into = isF && e.clientY > r.top + r.height * 0.3 && e.clientY < r.bottom - r.height * 0.3;
          el.classList.toggle('drop-into', into); el.classList.toggle('drop-before', !into);
        });
        el.addEventListener('dragleave', () => el.classList.remove('drop-into', 'drop-before'));
        el.addEventListener('drop', e => {
          e.preventDefault();
          const into = el.classList.contains('drop-into');
          el.classList.remove('drop-into', 'drop-before');
          this.move(e.dataTransfer.getData('text/x-vm'), key, into);
        });
        container.append(el);
        if (isF && open) { const c = h('div', {class: 'children'}); container.append(c); build(n, color, c); }
      }
    };
    build(S.data, null, root);
    root.ondragover = e => e.preventDefault();
    root.ondrop = e => { if (e.target === root) { e.preventDefault(); this.move(e.dataTransfer.getData('text/x-vm'), null, true); } };
    $('#btn-connect').disabled = $('#btn-edit').disabled = $('#btn-delete').disabled = !this.selectedNode();
    OwnPw.refreshSoon();
  },
  toggle(key) { S.expanded.has(key) ? S.expanded.delete(key) : S.expanded.add(key); this.render(); },
  select(key) { S.selected = key; this.render(); updateOverview(); $('#tree').focus({preventScroll: true}); },
  selectedNode() { const f = S.selected && findNode(S.selected); return f ? f.node : null; },
  targetFolder() {
    const f = S.selected && findNode(S.selected);
    if (!f) return S.data;
    return f.node.type === 'folder' ? f.node : (f.parent || S.data);
  },
  move(srcKey, dstKey, into) {
    if (!srcKey || srcKey === dstKey) return;
    const src = findNode(srcKey);
    if (!src) return;
    const dst = dstKey ? findNode(dstKey) : {node: S.data, parent: null};
    // nicht in sich selbst verschieben
    if (src.node.type === 'folder') { let bad = false; walk(src.node, c => { if (nodeKey(c) === dstKey) bad = true; }); if (bad) return; }
    const from = src.parent || S.data;
    from.children.splice(from.children.indexOf(src.node), 1);
    if (into) { dst.node.children = dst.node.children || []; dst.node.children.push(src.node); if (dstKey) S.expanded.add(dstKey); }
    else { const p = dst.parent || S.data; p.children.splice(p.children.indexOf(dst.node), 0, src.node); }
    saveData(); this.render();
  },
  contextMenu(n, x, y) {
    const isF = n.type === 'folder';
    popupMenu(null, [
      isF ? null : {label: 'Verbinden', icon: 'play', key: 'Strg+Enter', action: () => App.connect(n)},
      !isF && ['ssh', 'sftp'].includes(n.type) ? {label: 'Dateien öffnen', icon: 'files', action: () => App.openFiles(n)} : null,
      !isF && !isMobile() && ['rdp', 'vnc'].includes(n.type) ? {label: 'In eigenem Fenster öffnen', icon: 'next', action: () => App.connect(n, true)} : null,
      ...ipamTreeItems(n),
      ...sshKeyTreeItems(n),
      {label: 'Bearbeiten …', icon: 'edit', key: 'F2', action: () => App.edit()},
      isF ? null : {label: 'Duplizieren', icon: 'copy', action: () => App.duplicate()},
      '-',
      {label: 'Neue Verbindung hier …', icon: 'plus', action: () => App.newConnection('ssh')},
      {label: 'Schnellverbindung …', icon: 'bolt', key: 'Strg+Umschalt+A', action: () => quickConnectDialog()},
      {label: 'Neuer Ordner hier …', icon: 'folderplus', action: () => App.newConnection('folder')},
      '-',
      {label: 'Löschen …', icon: 'trash', key: 'Entf', action: () => App.remove()},
    ], {x, y});
  },
};
function renderTree() { Tree.render(); }

// Verbindungen mit eigenem, in der Verbindung selbst gespeichertem Passwort (kein Zugang, keine
// Vererbung). Ist der eigene Tresor gesperrt, gilt der zuletzt bekannte Stand (lokal gemerkt).
const OwnPw = {
  ids: new Set(JSON.parse(localStorage.getItem('vm.ownPw') || '[]')),
  has(conn) { return !effectiveCred(conn) && this.ids.has(conn.id); },
  refreshSoon() { clearTimeout(this.t); this.t = setTimeout(() => this.refresh(), 300); },
  async refresh() {
    const ids = connections().filter(c => c.id && !['web', 'shell'].includes(c.type) && !effectiveCred(c)).map(c => c.id);
    let have;
    try { have = await invoke('secrets_present', {ids}); } catch { return; }
    if (!have) return;
    const next = new Set(have);
    if (next.size === this.ids.size && [...next].every(i => this.ids.has(i))) return;
    this.ids = next;
    localStorage.setItem('vm.ownPw', JSON.stringify(have));
    Tree.render(); updateOverview();
  },
};
// Anmeldung einer Verbindung in einem Satz (für die Übersicht)
function loginSummary(n) {
  if (n.type === 'web') { const w = webCredOf(n); return w ? `Füllt Zugang „${w.name}“ aus dem Tresor automatisch aus` : ''; }
  const e = effectiveCred(n);
  // Schlüssel aus der Schlüsselverwaltung (ein Schlüssel im Zugang hat Vorrang)
  const k = ['ssh', 'sftp'].includes(n.type) && n.keyMode === 'library' && !(e && e.cred.hasKey) ? sshKeyById(n.keyRef) : null;
  const key = k ? ` · SSH-Schlüssel „${k.name}“` : '';
  if (e) return `Anmeldung über Zugang „${e.cred.name}“` + (e.from ? ` (geerbt von Ordner „${e.from.name}“)` : '') + key;
  if (n.cred === 'none') return 'Keine Zugangsdaten gespeichert' + (k ? ` – Anmeldung mit SSH-Schlüssel „${k.name}“` : ['ssh', 'sftp'].includes(n.type) ? ' – Anmeldung mit SSH-Schlüssel bzw. Agent' : '');
  if (OwnPw.has(n)) return 'Eigenes Passwort in dieser Verbindung gespeichert' + key;
  return k ? `Anmeldung mit SSH-Schlüssel „${k.name}“` : '';
}

// ---------- Tabs ----------
const Tabs = {
  list: [], active: null, overview: null,
  init() {
    this.overview = {id: 'overview', kind: 'overview', pane: h('div', {class: 'pane'}), title: 'Übersicht',
      activate() {}, deactivate() {}, close() {}, subtitle: () => ''};
    this.list.push(this.overview);
    $('#content').append(this.overview.pane);
    this.activate(this.overview);
  },
  byId(id) { return this.list.find(t => t.id === id); },
  add(tab) {
    this.list.push(tab);
    $('#content').append(tab.pane);
    this.activate(tab);
    if (S.settings.autohide) App.hideSidebar();
    this.reportSessions();
    return tab;
  },
  // Android: offene Verbindungen melden – solange welche offen sind, hält ein Vordergrunddienst
  // (Benachrichtigung) sie im Hintergrund am Leben, sonst kappt Android die Netzverbindungen
  reportSessions() {
    if (S.platform !== 'android') return;
    const n = this.list.filter(t => t !== this.overview).length;
    if (n === this.reported) return;
    this.reported = n;
    invoke('mobile_sessions', {count: n}).catch(e => console.warn('mobile_sessions', e));
  },
  activate(tab) {
    if (this.active && this.active !== tab) { this.active.pane.classList.remove('active'); this.active.deactivate(); }
    this.active = tab;
    tab.pane.classList.add('active');
    this.renderBar();
    App.relayout();
    $('#title').textContent = tab === this.overview ? 'C-Connect' : tab.title;
    $('#subtitle').textContent = tab === this.overview ? '' : tab.subtitle();
    $('#webfill-btn').classList.toggle('hidden', tab.kind !== 'web');
    App.updateFilesBtn();
    Plugins.refreshBar();
    tab.activate();
  },
  close(tab) {
    if (tab === this.overview) return;
    const i = this.list.indexOf(tab);
    tab.close(); tab.pane.remove();
    this.list.splice(i, 1);
    if (this.active === tab) { this.active = null; this.activate(this.list[Math.min(i, this.list.length - 1)]); }
    else this.renderBar();
    Broadcast.refresh();
    this.reportSessions();
  },
  step(d) { const i = this.list.indexOf(this.active); this.activate(this.list[(i + d + this.list.length) % this.list.length]); },
  // Tab aus diesem Fenster entfernen, ohne die Sitzung zu beenden (Umzug in ein anderes Fenster)
  remove(tab) {
    const i = this.list.indexOf(tab);
    if (i < 0) return;
    tab.release(); tab.pane.remove();
    this.list.splice(i, 1);
    if (this.active === tab) { this.active = null; this.activate(this.list[Math.min(i, this.list.length - 1)]); }
    else this.renderBar();
    Broadcast.refresh();
  },
  // Tab in ein neues Fenster herauslösen; sx/sy = Mausposition auf dem Bildschirm
  async detach(tab, sx, sy) {
    if (tab === this.overview || this.detaching) return;
    this.detaching = true;
    try {
      let d;
      try { d = await tab.handoff(); } catch (e) { toast(e.message || String(e), 4000); return; }
      Object.assign(d, {kind: tab.kind, id: tab.id, conn: tab.conn, title: tab.title});
      try {
        await invoke('tab_detach', {desc: d, x: Math.round(sx - 160), y: Math.round(sy - 20), w: innerWidth, h: innerHeight});
      } catch (e) { tab.resume(); toast(String(e), 5000); return; }
      this.remove(tab);
    } finally { this.detaching = false; }
  },
  // im neuen Fenster: herausgelösten Tab übernehmen
  adopt(d) {
    const conn = d.conn;
    const t = d.kind === 'ssh' ? new SshTab(conn, d)
      : d.kind === 'sftp' ? new SftpTab(conn, d)
      : d.kind === 'web' ? new WebTab(conn, d.url, d.title, d)
      : d.kind === 'guac' ? new GuacTab(conn, d.password)
      : d.kind === 'ipam' ? new IpamTab(d)
      : null;
    if (t) this.add(t);
  },
  // Tabs mit der Maus umsortieren; weit genug aus der Leiste gezogen → eigenes Fenster
  dragStart(e, t, el) {
    if (e.button !== 0 || t === this.overview || e.target.closest('.tx')) return;
    const bar = $('#tabbar'), sx = e.clientX, sy = e.clientY;
    const tabEls = () => [...bar.querySelectorAll('.tab:not(.overview)')];
    let drag = null;
    const clearMarks = () => { for (const x of tabEls()) x.classList.remove('drop-before', 'drop-after'); };
    const move = ev => {
      if (!drag) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        const r = el.getBoundingClientRect();
        drag = {ghost: el.cloneNode(true), dx: sx - r.left, dy: sy - r.top, out: false, index: null};
        drag.ghost.classList.add('tab-ghost');
        Object.assign(drag.ghost.style, {width: r.width + 'px', height: r.height + 'px'});
        document.body.append(drag.ghost);
        el.classList.add('drag-src');
        this.dragging = true;
        try { el.setPointerCapture(e.pointerId); } catch {}
      }
      drag.ghost.style.left = (ev.clientX - drag.dx) + 'px';
      drag.ghost.style.top = (ev.clientY - drag.dy) + 'px';
      const br = bar.getBoundingClientRect();
      // aus der Leiste gezogen → eigenes Fenster (nur am Desktop; iPadOS/Android haben ein Fenster)
      drag.out = !isMobile() && (ev.clientY < br.top - 40 || ev.clientY > br.bottom + 40 || ev.clientX < 0 || ev.clientX > innerWidth);
      drag.ghost.classList.toggle('out', drag.out);
      clearMarks(); drag.index = null;
      if (drag.out) return;
      // Einfügestelle: vor dem ersten Tab, dessen Mitte rechts vom Mauszeiger liegt
      const els = tabEls();
      let i = els.findIndex(x => { const r = x.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
      if (i < 0) { i = els.length; if (els.length) els[els.length - 1].classList.add('drop-after'); }
      else els[i].classList.add('drop-before');
      drag.index = i;
    };
    const up = ev => {
      removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
      if (!drag) return;
      drag.ghost.remove(); el.classList.remove('drag-src'); clearMarks();
      this.dragging = false;
      this.noClick = true; setTimeout(() => { this.noClick = false; }, 0);
      if (drag.out && ev.type === 'pointerup') { this.renderBar(); this.detach(t, ev.screenX, ev.screenY); return; }
      if (drag.index !== null) {
        const order = tabEls().map(x => this.byId(x.dataset.id)).filter(Boolean);
        const from = order.indexOf(t);
        let to = drag.index;
        if (from >= 0) { order.splice(from, 1); if (to > from) to--; }
        order.splice(to, 0, t);
        this.list = [this.overview, ...order, ...this.list.filter(x => x !== this.overview && !order.includes(x))];
      }
      this.renderBar();
    };
    addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  },
  renderBar() {
    if (this.dragging) return;   // nach dem Ziehen wird ohnehin neu gezeichnet
    const bar = clear($('#tabbar'));
    bar.classList.toggle('single', this.list.length === 1);
    for (const t of this.list) {
      const ov = t === this.overview;
      const el = h('div', {class: `tab${t === this.active ? ' active' : ''}${ov ? ' overview' : ' kind-' + t.kind}${t.offline ? ' offline' : ''}${t.loading ? ' loading' : ''}`,
        'data-id': t.id,
        title: ov ? 'Übersicht' : `${t.title}\n${t.subtitle()}\nZiehen: Reihenfolge ändern · aus der Leiste ziehen: eigenes Fenster`,
        onclick: () => { if (!this.noClick) this.activate(t); },
        onauxclick: e => { if (e.button === 1) this.close(t); }},
        ov ? ico('home') : h('img', {class: 'ti', src: connIconUrl(t.conn)}),
        ov ? null : h('span', {class: 'tt'}, t.title),
        ov ? null : h('button', {class: 'tx', title: 'Tab schließen (Strg+Umschalt+W)', onclick: e => { e.stopPropagation(); this.close(t); }}, ico('x')));
      if (!ov) el.addEventListener('pointerdown', e => this.dragStart(e, t, el));
      bar.append(el);
    }
  },
};

function updateOverview() {
  const p = clear(Tabs.overview.pane);
  const n = Tree.selectedNode();
  if (!n) {
    p.append(statusPage({icon: tileUrl('server', accentColor()), title: 'C-Connect',
      text: `${connections().length} gespeicherte Verbindungen.\nLinks eine Verbindung wählen und mit ${isMobile() ? 'doppeltem Tippen' : 'Doppelklick'} verbinden, oder über + eine neue anlegen.`}));
    return;
  }
  const btns = [];
  if (n.type !== 'folder') btns.push({label: 'Verbinden', kind: 'suggested', action: () => App.connect(n)});
  if (['ssh', 'sftp'].includes(n.type)) btns.push({label: 'Dateien', action: () => App.openFiles(n)});
  btns.push({label: 'Bearbeiten', action: () => App.edit()});
  const login = n.type === 'folder' ? '' : loginSummary(n);
  const page = statusPage({icon: n.type === 'folder' ? svgUrl(n.icon && SVG_ICONS[n.icon] ? n.icon : 'folder', Tree.colorOf(n)) : connIconUrl(n), title: n.name, text: describe(n), buttons: btns});
  if (login) page.querySelector('.btns').before(h('div', {class: 'login-chip' + (OwnPw.has(n) ? ' own' : '')}, ico('key'), h('span', {}, login)));
  const ip = n.type === 'folder' ? null : ipamChip(n);
  if (ip) page.querySelector('.btns').before(ip);
  p.append(page);
}

// ---------- Programm ----------
const App = {
  immersiveTab: null,
  async connect(conn, forceWindow = false) {
    if (!conn || conn.type === 'folder') return;
    const t = conn.type;
    if (t === 'ssh' || t === 'shell') return Tabs.add(new SshTab(conn));
    if (t === 'sftp') return Tabs.add(new SftpTab(conn));
    // iPadOS/Android: keine eingebetteten Webansichten – die Seite öffnet im Browser
    if (t === 'web' && isMobile()) return openExternalUrl(/^[a-z]+:\/\//i.test(conn.host) ? conn.host : 'https://' + conn.host);
    if (t === 'web') return Tabs.add(new WebTab(conn));
    if (t === 'teamviewer') return Tabs.add(new ExtTab(conn, null));
    if (t === 'rdp' || t === 'vnc') {
      let pw = null;
      try { if (!await withUnlock(() => invoke('secret_has', {id: secretId(conn)}))) {
        pw = await promptBox(`Passwort für ${conn.name}`, `${effConn(conn).user || 'Benutzer'} @ ${conn.host}`, {password: true, okLabel: 'Verbinden'});
        if (pw === null) return;
      } } catch (e) { return toast(String(e)); }
      const embedded = isMobile() || (t === 'rdp' ? S.settings.rdpEmbedded !== false : S.settings.vncEmbedded !== false);
      return Tabs.add(embedded && (!forceWindow || isMobile()) ? new GuacTab(conn, pw) : new ExtTab(conn, pw));
    }
  },
  openExternal(conn, pw) { Tabs.add(new ExtTab(conn, pw)); },
  openFiles(conn) { Tabs.add(new SftpTab(Object.assign({}, conn, {type: 'sftp'}))); },
  connectSelected() { const n = Tree.selectedNode(); if (n) this.connect(n); },
  // preset: Vorbelegung (z. B. Name und Host aus dem IPAM); onCreated: nach dem Speichern
  newConnection(kind, preset = null, onCreated = null) {
    const folder = Tree.targetFolder();
    itemDialog(null, kind, folder === S.data ? null : Tree.colorOf(folder), async (result, pw) => {
      folder.children = folder.children || [];
      folder.children.push(result);
      if (folder !== S.data) S.expanded.add(nodeKey(folder));
      if (pw && result.type !== 'folder') await withUnlock(() => invoke('secret_set', {id: result.id, label: result.name, value: pw}));
      await saveData();
      S.selected = nodeKey(result); renderTree(); updateOverview();
      if (onCreated) onCreated(result);
    }, folder, preset);
  },
  edit() {
    const f = S.selected && findNode(S.selected);
    if (!f) return;
    const parentColor = f.parent && f.parent !== S.data ? Tree.colorOf(f.parent) : null;
    itemDialog(f.node, null, parentColor, async (result, pw, forget) => {
      const parent = f.parent || S.data;
      if (f.node.type === 'folder') { Object.assign(f.node, result); for (const k of ['icon', 'color', 'cred', 'cmdGroups']) if (!result[k]) delete f.node[k]; }
      else {
        parent.children[parent.children.indexOf(f.node)] = result;
        if (forget) await withUnlock(() => invoke('secret_clear', {id: result.id}));
        if (pw) await withUnlock(() => invoke('secret_set', {id: result.id, label: result.name, value: pw}));
      }
      // offene SSH-Tabs dieser Verbindung: Dateibereich und Terminal-Darstellung sofort anpassen
      for (const t of Tabs.list) if (t.setFiles && t.conn.id === result.id) {
        for (const k of ['sftpPanel', ...TERM_KEYS]) if (result[k] !== undefined) t.conn[k] = result[k]; else delete t.conn[k];
        t.setFiles(t.wantsFiles());
        App.updateFilesBtn();
        t.applyPrefs();
      }
      await saveData();
      S.selected = nodeKey(f.node.type === 'folder' ? f.node : result);
      renderTree(); updateOverview();
    }, f.parent || S.data);
  },
  async duplicate() {
    const f = S.selected && findNode(S.selected);
    if (!f || f.node.type === 'folder') return;
    const copy = JSON.parse(JSON.stringify(f.node));
    copy.id = uid(); copy.name = f.node.name + ' (Kopie)';
    const parent = f.parent || S.data;
    parent.children.splice(parent.children.indexOf(f.node) + 1, 0, copy);
    try {
      for (const [src, dst] of [[f.node.id, copy.id], ['key:' + f.node.id, 'key:' + copy.id]]) {
        const v = await withUnlock(() => invoke('secret_get', {id: src}));
        if (v) await withUnlock(() => invoke('secret_set', {id: dst, label: copy.name, value: v}));
      }
    } catch (e) { toast(String(e)); }
    await saveData(); S.selected = copy.id; renderTree(); updateOverview();
  },
  async remove() {
    const f = S.selected && findNode(S.selected);
    if (!f) return;
    const n = f.node, cnt = n.type === 'folder' ? connections(n).length : 0;
    if (!await confirmBox(`„${n.name}“ löschen?`, n.type === 'folder' ? `Der Ordner und ${cnt} Verbindung(en) darin werden gelöscht, samt gespeicherten Passwörtern.` : 'Die Verbindung und ihr gespeichertes Passwort werden gelöscht.', 'Löschen', true)) return;
    const gone = n.type === 'folder' ? connections(n) : [n];
    for (const c of gone) {
      try { await withUnlock(() => invoke('secret_clear', {id: c.id})); await withUnlock(() => invoke('secret_clear', {id: 'key:' + c.id})); } catch {}
    }
    const parent = f.parent || S.data;
    parent.children.splice(parent.children.indexOf(n), 1);
    S.selected = null;
    await saveData(); renderTree(); updateOverview();
  },

  // --- Layout ---
  applyLayout() {
    document.body.classList.toggle('autohide', !!S.settings.autohide);
    document.documentElement.style.setProperty('--sidebar-w', (S.settings.sidebarWidth || 300) + 'px');
    document.documentElement.style.setProperty('--side-anim', (S.settings.sidebarAnimation ?? 240) + 'ms');
    if (!S.settings.autohide) document.body.classList.remove('side-open');
    webEdgeWatch();
    this.relayout();
  },
  relayout() { setTimeout(() => { const t = Tabs.active; if (t && t.sendBounds) t.sendBounds(); if (t && t.refit) t.refit(); }, 180); },
  setSidebarWidth(w) {
    w = Math.max(200, Math.min(700, Math.min(w, innerWidth - 320)));
    S.settings.sidebarWidth = Math.round(w);
    document.documentElement.style.setProperty('--sidebar-w', S.settings.sidebarWidth + 'px');
    this.relayout();
  },
  toggleSidebar() {
    if (S.settings.autohide) { if (document.body.classList.contains('side-open')) this.hideSidebar(); else this.openSidebar(); }
    else document.body.classList.toggle('side-hidden');
    this.relayout();
  },
  // ausklappen; über einer Webseite erst deren Bild zeigen, damit die Seitenleiste darüber liegt
  async openSidebar() {
    if (document.body.classList.contains('side-open') || this.opening) return;
    const t = Tabs.active;
    this.opening = true;
    try { if (t && t.kind === 'web') await t.freeze(); }
    finally { this.opening = false; }
    document.body.classList.add('side-open');
  },
  // Dateibereich im aktiven SSH-Tab ein-/ausblenden (gilt nur für diesen Tab, nicht für die Verbindung)
  toggleFiles() {
    const t = Tabs.active;
    if (!t || t.kind !== 'ssh' || t.local) return;
    t.setFiles(!t.files);
    this.updateFilesBtn();
  },
  updateFilesBtn() {
    const t = Tabs.active, b = $('#files-btn');
    b.classList.toggle('hidden', !t || t.kind !== 'ssh' || !!t.local);
    b.classList.toggle('on', !!(t && t.files));
    Commands.refreshButtons();
    this.updateBcBtn();
  },
  // Mehrfacheingabe: Symbol bei den Werkzeugknöpfen, solange ein Terminal-Tab (SSH, lokale Shell) aktiv
  // ist – und solange sie eingeschaltet ist, damit sie sich von überall wieder ausschalten lässt
  updateBcBtn() {
    const b = $('#bc-btn'); if (!b) return;
    const t = Tabs.active;
    b.classList.toggle('hidden', !Broadcast.enabled && !(t && Broadcast.tabs.has(t)));
    b.classList.toggle('on', Broadcast.enabled);
    b.title = Broadcast.enabled
      ? `Mehrfacheingabe AN – ${Broadcast.members().length} Terminal-Tab(s) empfangen (Strg+Umschalt+B)`
      : 'Mehrfacheingabe: in mehreren Terminal-Tabs gleichzeitig schreiben (Strg+Umschalt+B)';
  },
  hideSidebar() { document.body.classList.remove('side-open'); },
  // Zeiten für das automatische Ein-/Ausblenden (Einstellungen › Darstellung › Seitenleiste)
  showSidebarSoon() {
    if (this.showT) return;
    const ms = S.settings.sidebarShowDelay ?? 0;
    if (ms <= 0) { this.openSidebar(); return; }
    this.showT = setTimeout(() => { this.showT = null; this.openSidebar(); }, ms);
  },
  cancelShow() { clearTimeout(this.showT); this.showT = null; },
  hideSidebarSoon() { clearTimeout(this.hideT); this.hideT = setTimeout(() => this.hideSidebar(), S.settings.sidebarHideDelay ?? 300); },
  applyTermPrefs() { for (const t of Tabs.list) if (t.applyPrefs) t.applyPrefs(); },

  // --- Vollbild für RDP/VNC im Tab ---
  async enterImmersive(tab) {
    this.immersiveTab = tab;
    document.body.classList.add('immersive');
    $('#immersive-title').textContent = tab.title;
    try { await TAURI.window.getCurrentWindow().setFullscreen(true); } catch {}
    toast('Vollbild verlassen: Strg+Alt+Enter oder Maus an den oberen Rand', 3500);
    setTimeout(() => tab.onResize && tab.onResize(), 300);
  },
  async leaveImmersive() {
    const tab = this.immersiveTab;
    this.immersiveTab = null;
    document.body.classList.remove('immersive');
    try { await TAURI.window.getCurrentWindow().setFullscreen(false); } catch {}
    setTimeout(() => tab && tab.onResize && tab.onResize(), 300);
  },
  toggleImmersive(tab) { this.immersiveTab ? this.leaveImmersive() : this.enterImmersive(tab); },

  menu() {
    popupMenu($('#menu-btn'), [
      {label: 'Einstellungen', key: 'Strg+,', action: () => openPreferences()},
      {label: 'Plugins verwalten …', action: () => openPreferences('plugins')},
      {label: 'Synchronisation', action: () => openPreferences('sync')},
      ...(Plugins.installed().length ? ['-', {header: 'Plugins'}, ...Plugins.installed().map(p => ({label: p.name, key: p.key, action: () => Plugins.open(p)}))] : []),
      '-',
      {label: 'Tastenkürzel', action: shortcutsDialog},
      {label: 'Über', action: aboutDialog},
    ]);
  },
  addMenu() {
    popupMenu($('#add-btn'), [
      {label: 'Schnellverbindung …', icon: 'bolt', key: 'Strg+Umschalt+A', action: () => quickConnectDialog()},
      '-',
      {label: 'Neue SSH-Verbindung', icon: 'plus', key: 'Strg+Umschalt+N', action: () => this.newConnection('ssh')},
      {label: 'Neue RDP-Verbindung', icon: 'plus', key: 'Strg+Umschalt+R', action: () => this.newConnection('rdp')},
      {label: 'Neue VNC-Verbindung', icon: 'plus', action: () => this.newConnection('vnc')},
      {label: 'Neue SFTP-Verbindung', icon: 'plus', action: () => this.newConnection('sftp')},
      isMobile() ? null : {label: 'Neue TeamViewer-Verbindung', icon: 'plus', action: () => this.newConnection('teamviewer')},
      {label: 'Neue Web-Oberfläche', icon: 'plus', action: () => this.newConnection('web')},
      isMobile() ? null : {label: 'Neue lokale Shell', icon: 'plus', action: () => this.newConnection('shell')},
      '-',
      {label: 'Neuer Ordner', icon: 'folderplus', action: () => this.newConnection('folder')},
    ]);
    const r = $('#add-btn').getBoundingClientRect();
    const pop = document.querySelector('.popover:last-of-type');
    if (pop) pop.style.left = r.left + 'px';
  },
};

// ---------- Fenster ohne Titelleiste ----------
// Die Kopfleiste übernimmt Verschieben (ziehen) und Maximieren (Doppelklick).
// Linux/Windows: eigene Fensterknöpfe rechts wie in einer GTK-Kopfleiste;
// macOS: die Ampelknöpfe des Systems bleiben links erhalten.
const Win = {
  w: null,
  init() {
    // iPadOS/Android: das System verwaltet das Fenster (kein Ziehen, keine Fensterknöpfe)
    if (isMobile()) { $('#wc').remove(); $('#resize').remove(); return; }
    this.w = TAURI.window.getCurrentWindow();
    const mac = S.platform === 'macos', wc = $('#wc');
    document.body.classList.toggle('mac', mac);
    if (mac) { wc.className = 'wc-native'; clear(wc); $('#wc-left').append(wc); }
    else {
      $('.wc-min', wc).append(captionIcon('winmin')); $('.wc-max', wc).append(captionIcon('winmax')); $('.wc-close', wc).append(captionIcon('x'));
      $('.wc-close', wc).onclick = () => this.w.close();
      $('.wc-min', wc).onclick = () => this.w.minimize();
      $('.wc-max', wc).onclick = () => this.w.toggleMaximize();
      $('#wc-right').append(wc);
      for (const d of document.querySelectorAll('#resize > div'))
        d.addEventListener('mousedown', e => { if (e.button === 0) { e.preventDefault(); this.w.startResizeDragging(d.dataset.d); } });
    }
    for (const el of [$('#side-head'), $('#header'), $('#tabbar')]) {
      el.addEventListener('mousedown', e => {
        if (e.button !== 0 || e.target.closest('button, input, select, .tab, #wc, #search-box')) return;
        e.preventDefault();
        if (e.detail === 2) this.w.toggleMaximize(); else this.w.startDragging();
      });
    }
    const upd = async () => {
      let m = false; try { m = await this.w.isMaximized(); } catch {}
      document.body.classList.toggle('maximized', m);
      const b = $('.wc-max', wc);
      if (b) { clear(b).append(captionIcon(m ? 'winrestore' : 'winmax')); b.title = m ? 'Wiederherstellen' : 'Maximieren'; }
    };
    this.w.onResized(upd); upd();
    this.w.onFocusChanged(({payload}) => document.body.classList.toggle('blurred', !payload));
  },
};

// ---------- Tastenkürzel ----------
document.addEventListener('keydown', e => {
  const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.closest('.xterm');
  const inModal = !!document.querySelector('.modal-back');
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.altKey && k === 'Enter' && Tabs.active && Tabs.active.kind === 'guac') { e.preventDefault(); App.toggleImmersive(Tabs.active); return; }
  if (k === 'F11' && Tabs.active && Tabs.active.kind === 'guac') { e.preventDefault(); App.toggleImmersive(Tabs.active); return; }
  if (inModal) return;
  if (ctrl && e.shiftKey && e.code === 'KeyN') { e.preventDefault(); App.newConnection('ssh'); }
  else if (ctrl && e.shiftKey && e.code === 'KeyR') { e.preventDefault(); App.newConnection('rdp'); }
  else if (ctrl && e.shiftKey && e.code === 'KeyA') { e.preventDefault(); quickConnectDialog(); }
  else if (ctrl && e.shiftKey && e.code === 'KeyW') { e.preventDefault(); Tabs.close(Tabs.active); }
  else if (ctrl && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); App.toggleFiles(); }
  else if (ctrl && e.shiftKey && e.code === 'KeyB') { e.preventDefault(); Broadcast.setEnabled(!Broadcast.enabled); }
  else if (ctrl && e.shiftKey && !e.altKey && Plugins.shortcut(e)) { /* Kürzel eines installierten Plugins */ }
  else if (ctrl && e.code === 'Comma') { e.preventDefault(); openPreferences(); }
  else if (ctrl && k === 'PageDown') { e.preventDefault(); Tabs.step(1); }
  else if (ctrl && k === 'PageUp') { e.preventDefault(); Tabs.step(-1); }
  else if (ctrl && k === 'Enter' && !inField) { e.preventDefault(); App.connectSelected(); }
  else if (k === 'F9') { e.preventDefault(); App.toggleSidebar(); }
  else if (!inField && document.activeElement && document.activeElement.closest('#sidebar')) {
    if (k === 'Delete') { e.preventDefault(); App.remove(); }
    else if (k === 'F2') { e.preventDefault(); App.edit(); }
    else if (k === 'Enter') { e.preventDefault(); App.connectSelected(); }
  }
}, true);

// iPadOS: langes Drücken öffnet das Kontextmenü wie ein Rechtsklick (WebKit meldet dort kein
// „contextmenu“; Android tut es selbst). Der Tipp danach löst keinen Klick mehr aus.
function longPressMenus() {
  let timer = null, sx = 0, sy = 0, fired = false;
  document.addEventListener('touchstart', e => {
    clearTimeout(timer); fired = false;
    if (e.touches.length !== 1) return;
    const p = e.touches[0], target = e.target;
    sx = p.clientX; sy = p.clientY;
    timer = setTimeout(() => {
      fired = true;
      target.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: sx, clientY: sy, button: 2}));
    }, 500);
  }, {passive: true});
  document.addEventListener('touchmove', e => {
    const p = e.touches[0];
    if (p && Math.hypot(p.clientX - sx, p.clientY - sy) > 10) clearTimeout(timer);
  }, {passive: true});
  document.addEventListener('touchend', e => { clearTimeout(timer); if (fired) { e.preventDefault(); fired = false; } });
  document.addEventListener('touchcancel', () => clearTimeout(timer));
}

// Android: die Zurück-Taste schließt wie Esc Dialoge, Menüs und die Befehlspalette. Ohne eigene
// Behandlung beendete sie die App samt allen Verbindungen.
function androidBack() {
  const app = window.__TAURI__ && window.__TAURI__.app;
  if (!app || !app.onBackButtonPress) return;
  app.onBackButtonPress(() => {
    // an body, nicht an document (der Kürzel-Handler ruft e.target.closest)
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true}));
  }).catch(e => console.warn('Zurück-Taste', e));
}

// ---------- Start ----------
async function init() {
  const st = await invoke('load_state');
  // Optik je System; iPadOS übernimmt die macOS-Optik (ohne Ampel), Android hat eine eigene (Material 3)
  const look = st.look || st.platform;
  document.documentElement.classList.add('look-' + look);
  if (look === 'ios') document.documentElement.classList.add('look-macos');
  if (st.platform === 'ios' || st.platform === 'android') document.documentElement.classList.add('mobile');
  Object.assign(S, {data: st.data, settings: st.settings || {}, customThemes: st.customThemes || {}, platform: st.platform,
    rounded: !!st.rounded, configDir: st.configDir, vault: st.vault, bitwarden: st.bitwarden, teamviewer: st.teamviewer, version: st.version, iconNames: st.icons || [], sync: st.sync || {}});
  // Einstellung der bisherigen Version übernehmen („Monospace 11“)
  if (S.settings.terminalFont && !S.settings.terminalFontFamily) {
    const m = S.settings.terminalFont.match(/^(.*?)\s+(\d+)$/);
    S.settings.terminalFontFamily = m ? m[1] : S.settings.terminalFont;
    if (m) S.settings.terminalFontSize = +m[2];
  }
  if (isMobile()) {
    S.settings.autohide = false;   // Ein-/Ausblenden folgt der Maus am Fensterrand – auf Tablets nicht
    if (S.platform === 'ios') longPressMenus();
    if (S.platform === 'android') androidBack();
  }
  for (const n of S.iconNames) S.icons[n] = await invoke('icon_url', {name: n});
  applyTheme();
  $('#splash').classList.add('themed');
  if (S.version) $('#splash-ver').textContent = 'Version ' + S.version;

  document.documentElement.classList.toggle('rounded', S.rounded);
  Win.init();
  $('#add-btn').append(ico('plus')); $('#btn-connect').append(ico('play')); $('#btn-edit').append(ico('edit'));
  $('#btn-delete').append(ico('trash')); $('#sidebar-btn').append(ico('sidebar'));
  $('#menu-btn').append(ico('dots'));
  $('#add-btn').onclick = () => App.addMenu();
  $('#btn-connect').onclick = () => App.connectSelected();
  $('#btn-edit').onclick = () => App.edit();
  $('#btn-delete').onclick = () => App.remove();
  $('#sidebar-btn').onclick = () => App.toggleSidebar();
  $('#menu-btn').onclick = () => App.menu();
  $('#pluginbar').addEventListener('contextmenu', e => { if (!e.target.closest('.pl-btn')) { e.preventDefault(); Plugins.barMenu(e.clientX, e.clientY); } });
  $('#bc-btn').append(ico('keyboard'));
  $('#bc-btn').onclick = () => Broadcast.popover($('#bc-btn'));
  Palette.bindField();
  $('#files-btn').append(ico('files'));
  $('#files-btn').onclick = () => App.toggleFiles();
  $('#webfill-btn').append(ico('key'));
  $('#webfill-btn').onclick = () => { const t = Tabs.active; if (t && t.kind === 'web') t.fillMenu($('#webfill-btn')); };
  $('#immersive-exit').onclick = () => App.leaveImmersive();
  document.addEventListener('mousemove', e => {
    if (document.body.classList.contains('immersive')) $('#immersive-bar').classList.toggle('show', e.clientY < 8 || $('#immersive-bar').matches(':hover'));
    if (S.settings.autohide && !document.body.classList.contains('immersive')) {
      const open = document.body.classList.contains('side-open');
      if (e.clientX <= 12) { clearTimeout(App.hideT); if (!open) App.showSidebarSoon(); }
      else {
        App.cancelShow();
        if (open && e.clientX > $('#sidebar').getBoundingClientRect().right && !overlayCount && !App.dragging) App.hideSidebarSoon();
        else if (e.clientX <= $('#sidebar').getBoundingClientRect().right) clearTimeout(App.hideT);
      }
    }
  });
  // Über einer Webseite (eigene native Ansicht) kommen keine Mausbewegungen an –
  // daher auch beim Verlassen der Seitenleiste nach rechts einklappen
  $('#sidebar').addEventListener('mouseleave', e => {
    if (!S.settings.autohide || !document.body.classList.contains('side-open') || overlayCount || App.dragging) return;
    if (e.clientX <= 12) return;
    App.hideSidebarSoon();
  });
  $('#edge').addEventListener('mouseleave', () => App.cancelShow());
  $('#sidebar').addEventListener('mouseenter', () => clearTimeout(App.hideT));
  // Seitenleiste in der Breite ziehen; Doppelklick = Standardbreite
  const grip = $('#grip');
  grip.addEventListener('mousedown', e => {
    e.preventDefault(); App.dragging = true; grip.classList.add('drag');
    const mv = ev => App.setSidebarWidth(ev.clientX);
    const up = () => { App.dragging = false; grip.classList.remove('drag'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); saveSettings(); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  grip.addEventListener('dblclick', () => { App.setSidebarWidth(300); saveSettings(); });
  addEventListener('resize', () => App.relayout());
  document.addEventListener('vaultchange', () => {});

  // oberste Ordner aufgeklappt anzeigen
  for (const c of S.data.children || []) if (c.type === 'folder') S.expanded.add(nodeKey(c));
  Tabs.init();
  App.applyLayout();
  Plugins.renderBar();
  renderTree(); updateOverview(); updateVaultButton(); Broadcast.refresh();
  document.addEventListener('themechange', () => { renderTree(); Tabs.renderBar(); updateOverview(); });
  // Fenster mit herausgelöstem Tab: Tab übernehmen
  const me = TAURI.window.getCurrentWindow();
  if (me.label !== 'main') {
    try { const d = await invoke('take_handoff'); if (d) Tabs.adopt(d); }
    catch (e) { toast('Tab konnte nicht übernommen werden: ' + e, 5000); }
  }
  // Fenster schließen: Sitzungen seiner Tabs beenden (andere Fenster laufen weiter)
  me.onCloseRequested(() => {
    for (const t of [...Tabs.list]) if (t !== Tabs.overview) { try { t.close(); } catch {} }
  });
  hideSplash(me.label !== 'main');
}
// Startbildschirm: mindestens kurz zeigen (Logo-Animation), dann ausblenden und entfernen
function hideSplash(quick = false) {
  const sp = $('#splash'); if (!sp) return;
  if (quick) { sp.remove(); return; }
  setTimeout(() => {
    sp.classList.add('out');
    setTimeout(() => sp.remove(), 400);
  }, Math.max(0, 1200 - performance.now()));
}
init().catch(e => { document.body.innerHTML = `<pre style="padding:20px">Start fehlgeschlagen:\n${e}</pre>`; });
