'use strict';
// Befehlspalette (Plugin „Befehlspalette“, Strg+Umschalt+K): Verbindungen, offene Tabs und Aktionen
// per Tastatur suchen und ausführen. „>“ am Anfang sucht nur Aktionen, „@“ nur Verbindungen.
// Aktionen kommen aus dem Programm selbst und aus den installierten Plugins (Plugins.actions()).
// Normalfall: Suchfeld in der Kopfleiste (#search-field), die Treffer klappen darunter auf. Ist das Feld
// nicht sichtbar (z. B. in einem Dialog), erscheint die Palette wie früher als Fenster in der Mitte.

// ---------- Unscharfe Suche ----------
// Gefaltet: klein, ohne Akzente/Umlaut-Punkte; jedes Zeichen bleibt eine Stelle (Treffer-Indizes passen).
const CP_SEP = /[\s\-_.\/\\:@·›()[\],|]/;
function cpFold(s) { let o = ''; for (const c of String(s || '')) o += c.normalize('NFD')[0].toLowerCase(); return o; }
const cpStart = (t, i) => i === 0 || CP_SEP.test(t[i - 1]);
// q: gefaltetes Suchwort (ohne Leerzeichen). Liefert {score, hits} oder null.
function cpMatch(q, text) {
  const t = cpFold(text);
  if (!q) return {score: 0, hits: []};
  let i = t.indexOf(q);
  if (i >= 0) {
    for (let j = i; j >= 0; j = t.indexOf(q, j + 1)) if (cpStart(t, j)) { i = j; break; }   // lieber am Wortanfang
    const hits = Array.from({length: q.length}, (_, k) => i + k);
    return {score: 100 + (i === 0 ? 40 : cpStart(t, i) ? 25 : 0) + (q.length === t.length ? 30 : 0) - Math.min(i, 40) * .5, hits};
  }
  // Teilfolge: alle Buchstaben der Reihe nach. Erst prüfen, ob es überhaupt geht (nächstes Vorkommen) …
  let pos = 0;
  for (const c of q) { pos = t.indexOf(c, pos); if (pos < 0) return null; pos++; }
  // … dann Wortanfänge und zusammenhängende Treffer bevorzugen, solange der Rest noch passt
  const fits = (from, rest) => { let p = from; for (const c of rest) { p = t.indexOf(c, p); if (p < 0) return false; p++; } return true; };
  const hits = []; let score = 0; pos = 0;
  for (let n = 0; n < q.length; n++) {
    const c = q[n], near = t.indexOf(c, pos), prev = hits[hits.length - 1];
    let k = near;
    if (!(hits.length && near === prev + 1)) {
      for (let x = near; x >= 0; x = t.indexOf(c, x + 1)) if (cpStart(t, x)) { if (fits(x + 1, q.slice(n + 1))) k = x; break; }
    }
    score += 4 + (cpStart(t, k) ? 6 : 0) + (hits.length && k === prev + 1 ? 5 : 0);
    hits.push(k); pos = k + 1;
  }
  // Zufallstreffer quer durch lange Texte verwerfen: weit verstreut und kaum an Wortanfängen
  const good = hits.filter((k, n) => cpStart(t, k) || (n && k === hits[n - 1] + 1)).length;
  if (good < hits.length - 1 && hits[hits.length - 1] - hits[0] + 1 > q.length * 2.5) return null;
  return {score: Math.max(1, Math.min(90, score) - (hits[hits.length - 1] - hits[0] - q.length + 1) * .4), hits};
}
// Eintrag gegen alle Wörter der Anfrage: jedes Wort muss im Titel oder im Untertitel vorkommen
function cpScore(words, it) {
  let score = 0; const hits = new Set();
  for (const w of words) {
    const a = cpMatch(w, it.label), b = cpMatch(w, it.sub || '');
    const sa = a ? a.score : -1, sb = b ? b.score * .55 : -1;
    if (sa < 0 && sb < 0) return null;
    if (sa >= sb) { score += sa; a.hits.forEach(x => hits.add(x)); } else score += sb;
  }
  return {score: score + (it.boost || 0), hits};
}

// ---------- Einträge ----------
function cpFolderPaths() {
  const paths = new Map();
  const rec = (folder, path) => {
    for (const c of folder.children || []) {
      if (c.type === 'folder') rec(c, [...path, c.name]);
      else paths.set(c, path);
    }
  };
  rec(S.data, []);
  return paths;
}
function cpReveal(c) {
  const chain = [];
  const rec = (folder, path) => {
    for (const x of folder.children || []) {
      if (x === c) { chain.push(...path); return true; }
      if (x.type === 'folder' && rec(x, [...path, x])) return true;
    }
    return false;
  };
  rec(S.data, []);
  for (const f of chain) S.expanded.add(nodeKey(f));
  S.selected = nodeKey(c);
  Tabs.activate(Tabs.overview);
  renderTree(); updateOverview();
}
function cpItems() {
  const tabs = Tabs.list.filter(t => t !== Tabs.overview).map(t => ({
    kind: 'tab', group: 'Offene Tabs', label: t.title, sub: t.subtitle ? t.subtitle() : '',
    img: t.conn ? connIconUrl(t.conn) : null, tag: t === Tabs.active ? 'Aktiv' : 'Tab', boost: 6, run: () => Tabs.activate(t)}));
  const paths = cpFolderPaths();
  const conns = connections().map(c => {
    const path = paths.get(c) || [];
    return {kind: 'conn', group: 'Verbindungen', label: c.name || c.host || '(ohne Namen)',
      sub: [path.join(' › '), describe(c)].filter(Boolean).join(' · '), img: connIconUrl(c), tag: 'Verbinden', boost: 3,
      run: () => App.connect(c), alt: {label: 'bearbeiten', run: () => { cpReveal(c); App.edit(); }}};
  });
  const act = (label, icon, run, key, sub) => ({kind: 'action', group: 'Aktionen', label, icon, run, key, sub, tag: 'Aktion'});
  const neu = [['ssh', 'Neue SSH-Verbindung', 'Strg+Umschalt+N'], ['rdp', 'Neue RDP-Verbindung', 'Strg+Umschalt+R'], ['vnc', 'Neue VNC-Verbindung'],
    ['sftp', 'Neue SFTP-Verbindung'], ['web', 'Neue Web-Oberfläche'], ['shell', 'Neue lokale Shell'], ['teamviewer', 'Neue TeamViewer-Verbindung'], ['folder', 'Neuer Ordner']]
    .filter(([k]) => k === 'folder' || connTypes().some(([t]) => t === k))
    .map(([k, l, key]) => act(l, k === 'folder' ? 'folderplus' : 'plus', () => App.newConnection(k), key));
  // Reihenfolge: Wichtiges zuerst (ohne Suchwort erscheinen nur die ersten zwölf)
  const actions = [
    act('Schnellverbindung', 'bolt', () => quickConnectDialog(), 'Strg+Umschalt+A'),
    Broadcast.tabs.size ? act(Broadcast.enabled ? 'Mehrfacheingabe ausschalten' : 'Mehrfacheingabe einschalten', 'keyboard',
      () => Broadcast.setEnabled(!Broadcast.enabled), 'Strg+Umschalt+B', 'In mehreren Terminal-Tabs gleichzeitig schreiben') : null,
    ...Plugins.actions().map(a => Object.assign({kind: 'action', group: 'Aktionen', tag: 'Plugin'}, a)),
    Tabs.active && Tabs.active !== Tabs.overview ? act('Tab schließen', 'x', () => Tabs.close(Tabs.active), 'Strg+Umschalt+W', Tabs.active.title) : null,
    ...neu.slice(0, 2),
    act('Einstellungen', 'gear', () => openPreferences(), 'Strg+,'),
    act('Seitenleiste ein/aus', 'sidebar', () => App.toggleSidebar(), 'F9'),
    ...neu.slice(2),
    ...prefsPages().map(([id, l, i]) => act(`Einstellungen: ${l}`, i, () => openPreferences(id))),
    act('Plugins verwalten', 'puzzle', () => openPreferences('plugins')),
    act('Tastenkürzel', 'keyboard', () => shortcutsDialog()),
    act('Über C-Connect', 'home', () => aboutDialog()),
    ...orderedThemes().map(([k, t]) => act(`Theme: ${t.name}`, 'appearance', () => { setSetting('theme', k); applyTheme(); },
      null, k === (S.settings.theme || 'system') ? 'aktuell' : null)),
  ].filter(Boolean);
  return {tabs, conns, actions};
}

// ---------- Fenster ----------
const Palette = {
  el: null,
  field() { const f = $('#search-field'); return f && f.offsetParent ? f : null; },
  // Suchfeld der Kopfleiste: Fokus, Klick oder Tippen klappt die Treffer auf
  bindField() {
    const f = $('#search-field'); if (!f) return;
    f.parentElement.prepend(ico('search'));
    const show = e => { if (!this.el) this.open(f.value, e && e.relatedTarget); };
    f.addEventListener('focus', show);
    f.addEventListener('mousedown', () => { if (document.activeElement === f) show(); });
    f.addEventListener('input', () => show());
  },
  open(initial = '', prev = null) {
    if (this.el) { this.el.input.focus(); return; }
    const field = document.querySelector('.modal-back') ? null : this.field();
    overlayOpened();
    const prevFocus = prev || (document.activeElement !== field ? document.activeElement : null);
    const src = cpItems();
    const list = h('div', {class: 'cp-list', role: 'listbox'});
    const foot = h('div', {class: 'cp-foot'});
    const ac = new AbortController(), sig = {signal: ac.signal};
    let input, box, back = null;
    if (field) {
      // aufgeklappt unter dem Suchfeld, rechtsbündig mit ihm
      input = field;
      if (initial && input.value !== initial) input.value = initial;
      box = h('div', {class: 'cp cp-drop', role: 'dialog'}, list, foot);
      const place = () => {
        const r = field.parentElement.getBoundingClientRect(), w = Math.min(620, innerWidth - 16);
        Object.assign(box.style, {width: w + 'px', top: (r.bottom + 8) + 'px',
          left: Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px', maxHeight: Math.max(200, innerHeight - r.bottom - 24) + 'px'});
      };
      place();
      addEventListener('resize', place, sig);
      document.addEventListener('mousedown', e => {
        if (!box.contains(e.target) && !field.parentElement.contains(e.target)) close(false);
      }, {capture: true, signal: ac.signal});
    } else {
      input = h('input', {type: 'text', class: 'cp-input', value: initial, spellcheck: false, autocapitalize: 'off',
        placeholder: 'Verbindung, Tab oder Aktion suchen …'});
      box = h('div', {class: 'cp', role: 'dialog'}, h('div', {class: 'cp-head'}, ico('search'), input), list, foot);
      back = h('div', {class: 'modal-back cp-back'}, box);
      back.addEventListener('mousedown', e => { if (e.target === back) close(); });
    }
    let shown = [], sel = 0, closed = false;

    const close = (refocus = true) => {
      if (closed) return; closed = true;
      ac.abort();
      (back || box).remove(); overlayClosed(); this.el = null;
      if (field) { field.value = ''; if (document.activeElement === field) field.blur(); }
      if (refocus && prevFocus && document.contains(prevFocus)) try { prevFocus.focus(); } catch {}
    };
    const runItem = (it, alt = false) => {
      if (!it) return;
      const fn = alt && it.alt ? it.alt.run : it.run;
      close(false);
      setTimeout(() => { try { fn(); } catch (e) { toast(String(e)); } }, 0);
    };
    const label = (it, hits) => {
      if (!hits || !hits.size) return it.label;
      const out = []; let i = 0, buf = '', on = false;
      for (const c of it.label) {
        const hit = hits.has(i++);
        if (hit !== on && buf) { out.push(on ? h('b', {}, buf) : buf); buf = ''; }
        on = hit; buf += c;
      }
      if (buf) out.push(on ? h('b', {}, buf) : buf);
      return out;
    };
    const select = (i, scroll = true) => {
      if (!shown.length) return;
      sel = (i + shown.length) % shown.length;
      list.querySelectorAll('.cp-item').forEach((e, k) => e.classList.toggle('sel', k === sel));
      const it = shown[sel];
      clear(foot).append(...[h('span', {}, h('kbd', {}, '↑↓'), ' auswählen'), h('span', {}, h('kbd', {}, '↵'), ' ' + (it.kind === 'conn' ? 'verbinden' : it.kind === 'tab' ? 'wechseln' : 'ausführen')),
        it.alt ? h('span', {}, h('kbd', {}, '⇧↵'), ' ' + it.alt.label) : null, h('span', {}, h('kbd', {}, 'Esc'), ' schließen'),
        h('span', {class: 'spacer'}), h('span', {}, h('kbd', {}, '>'), ' Aktionen'), h('span', {}, h('kbd', {}, '@'), ' Verbindungen')].filter(Boolean));
      if (scroll) { const e = list.querySelectorAll('.cp-item')[sel]; if (e) e.scrollIntoView({block: 'nearest'}); }
    };
    const render = () => {
      let q = input.value.trim(), pool;
      if (q.startsWith('>')) { pool = src.actions; q = q.slice(1).trim(); }
      else if (q.startsWith('@')) { pool = src.conns; q = q.slice(1).trim(); }
      else pool = [...src.tabs, ...src.conns, ...src.actions];
      const words = cpFold(q).split(/\s+/).filter(Boolean);
      clear(list); shown = [];
      let rows;
      if (!words.length) {
        // ohne Suchwort: nach Gruppen, Verbindungen gekürzt
        const groups = new Map();
        for (const it of pool) { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); }
        rows = [];
        for (const [g, items] of groups) {
          const lim = g === 'Verbindungen' && pool !== src.conns ? 8 : g === 'Aktionen' && pool !== src.actions ? 12 : 200;
          rows.push({head: g, more: items.length > lim ? items.length - lim : 0});
          for (const it of items.slice(0, lim)) rows.push({it});
        }
      } else {
        rows = pool.map((it, n) => { const m = cpScore(words, it); return m && {it, m, n}; }).filter(Boolean)
          .sort((a, b) => b.m.score - a.m.score || a.n - b.n).slice(0, 60);
      }
      for (const r of rows) {
        if (r.head) { list.append(h('div', {class: 'cp-sec'}, r.head, r.more ? h('span', {class: 'dim'}, ` · ${r.more} weitere – tippen zum Suchen`) : null)); continue; }
        const it = r.it, idx = shown.length;
        shown.push(it);
        list.append(h('div', {class: 'cp-item', role: 'option',
          onmousemove: () => { if (sel !== idx) select(idx, false); },
          onclick: e => runItem(it, e.shiftKey)},
          h('span', {class: 'cp-ic'}, it.img ? h('img', {src: it.img, alt: ''}) : ico(it.icon || 'play')),
          h('div', {class: 'cp-l'}, h('div', {class: 't'}, label(it, r.m && r.m.hits)), it.sub ? h('div', {class: 's'}, it.sub) : null),
          it.key ? h('kbd', {}, it.key) : null,
          h('span', {class: 'cp-tag'}, it.tag || '')));
      }
      if (!shown.length) {
        list.append(h('div', {class: 'cp-empty dim'}, words.length ? `Nichts gefunden für „${q}“.` : 'Keine Einträge.'));
        clear(foot).append(h('span', {}, h('kbd', {}, 'Esc'), ' schließen'));
      }
      select(0);
    };
    input.addEventListener('input', render, sig);
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
      else if (e.key === 'PageDown') { e.preventDefault(); select(Math.min(shown.length - 1, sel + 8)); }
      else if (e.key === 'PageUp') { e.preventDefault(); select(Math.max(0, sel - 8)); }
      else if (e.key === 'Enter') { e.preventDefault(); runItem(shown[sel], e.shiftKey); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') e.preventDefault();
    }, sig);
    $('#overlays').append(back || box);
    this.el = {back, input, close};
    render();
    if (field) { if (document.activeElement !== field) field.focus(); }
    else setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 20);
  },
  close() { if (this.el) this.el.close(); },
};
