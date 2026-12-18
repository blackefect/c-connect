'use strict';
// Grundbausteine: Tauri-Anbindung, DOM, Symbole, Themes, Daten-Helfer

const TAURI = window.__TAURI__;
// Nach Änderungen an Passwörtern die Anzeige „eigenes Passwort“ im Baum auffrischen
const SECRET_CMDS = new Set(['secret_set', 'secret_clear', 'vault_unlock', 'store_switch', 'vault_import']);
const invoke = (cmd, args) => {
  const p = TAURI.core.invoke(cmd, args);
  if (SECRET_CMDS.has(cmd)) p.then(() => { if (typeof OwnPw !== 'undefined') OwnPw.refreshSoon(); }, () => {});
  return p;
};
const Channel = TAURI.core.Channel;
const listen = (ev, cb) => TAURI.event.listen(ev, cb);
// Neuer Kanal mit demselben Empfänger. Wichtig bei Wiederholungen (z. B. nach dem
// Entsperren des Tresors): ein Kanal ist nach dem ersten Aufruf verbraucht.
function freshChannel(ch) { const c = new Channel(); c.onmessage = ch.onmessage; return c; }
const dlg = TAURI.dialog;
const clip = TAURI.clipboardManager;

// ---------- Zwischenablage und Links (Terminal) ----------
async function copyText(text) {
  if (!text) return false;
  try { await clip.writeText(text); return true; } catch (e) {
    try { await navigator.clipboard.writeText(text); return true; } catch { toast('Kopieren fehlgeschlagen: ' + e); return false; }
  }
}
async function pasteText() {
  try { return (await clip.readText()) || ''; } catch { try { return await navigator.clipboard.readText(); } catch { return ''; } }
}
// Nur Web-Adressen öffnen (http, https), immer im Standardbrowser des Systems
function openExternalUrl(url) {
  let u = String(url || '').trim();
  if (/^www\./i.test(u)) u = 'https://' + u;
  if (!/^https?:\/\//i.test(u)) { toast('Nur Web-Adressen (http/https) werden geöffnet.'); return; }
  TAURI.opener.openUrl(u).catch(e => toast('Link konnte nicht geöffnet werden: ' + e));
}
// Satzzeichen am Ende gehören meist nicht zur Adresse; schließende Klammern nur, wenn sie offen sind
function trimUrl(u) {
  for (;;) {
    const c = u.slice(-1);
    if ('.,;:!?\'"'.includes(c)) { u = u.slice(0, -1); continue; }
    const pairs = {')': '(', ']': '[', '}': '{', '>': '<'};
    if (pairs[c] && u.split(pairs[c]).length - 1 < u.split(c).length - 1) { u = u.slice(0, -1); continue; }
    return u;
  }
}
// Link-Erkennung für xterm.js: findet Web-Adressen auch über umbrochene Zeilen hinweg
function termLinkProvider(term, handlers) {
  const RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
  return {
    provideLinks(y, callback) {
      const buf = term.buffer.active;
      let first = y - 1;
      while (first > 0 && buf.getLine(first) && buf.getLine(first).isWrapped) first--;
      let text = ''; const pos = [];
      for (let i = first; ; i++) {
        const line = buf.getLine(i);
        if (!line || (i > first && !line.isWrapped)) break;
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x);
          if (!cell || cell.getWidth() === 0) continue;
          const ch = cell.getChars() || ' ';
          for (const c of ch) { text += c; pos.push({x: x + 1, y: i + 1}); }
        }
        if (i - first > 50) break;
      }
      const links = [];
      for (const m of text.matchAll(RE)) {
        const url = trimUrl(m[0]);
        if (url.length < 8) continue;
        const start = pos[m.index], end = pos[m.index + url.length - 1];
        if (!start || !end || end.y < y || start.y > y) continue;
        links.push({range: {start, end}, text: url, decorations: {underline: true, pointerCursor: true},
          activate: (e, t) => handlers.activate(e, t), hover: (e, t) => handlers.hover(t), leave: () => handlers.leave()});
      }
      callback(links.length ? links : undefined);
    },
  };
}

// Fehler der Oberfläche ins Programmprotokoll
window.addEventListener('error', e => invoke('ui_log', {msg: `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`}));
window.addEventListener('unhandledrejection', e => invoke('ui_log', {msg: 'Unbehandelt: ' + (e.reason && e.reason.stack || e.reason)}));
// Von der Content-Security-Policy (tauri.conf.json) Blockiertes im Log festhalten
document.addEventListener('securitypolicyviolation', e => invoke('ui_log', {msg: `CSP blockiert: ${e.violatedDirective} ${e.blockedURI || ''} (${(e.sourceFile || '').split('/').pop()}:${e.lineNumber})`}));

const S = {             // globaler Programmzustand
  data: null, settings: {}, customThemes: {}, icons: {}, iconNames: [], platform: 'linux',
  configDir: '', vault: {}, sync: {}, bitwarden: false, teamviewer: false, version: '',
  selected: null, expanded: new Set(),
};

// iPadOS und Android: eine Webansicht, keine Hilfsprogramme, Bedienung per Touch (Tablets)
const isMobile = () => S.platform === 'ios' || S.platform === 'android';
// Apple-Tastaturen: Befehlstaste statt Strg für Kopieren, Einfügen, Links
const isApple = () => S.platform === 'macos' || S.platform === 'ios';
const cmdKey = () => isApple() ? 'Cmd' : 'Strg';
// Pfad zum Anzeigen; Adressen aus der Dateiauswahl von iPadOS/Android (content://, file://) nicht
const shownPath = f => /^[a-z][a-z0-9+.-]*:\/\//i.test(f || '') ? '' : (f || '');

// ---------- DOM ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object')
      for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? e.style.setProperty(sk, sv) : (e.style[sk] = sv);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'value') e.value = v;   // Eigenschaft, nicht Attribut (wichtig für <textarea>)
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(9)) {
    if (k === null || k === undefined || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}
const $ = (sel, root = document) => root.querySelector(sel);
function clear(e) { while (e.firstChild) e.firstChild.remove(); return e; }

// ---------- Programmsymbole (Linien-Icons) ----------
const UI_ICONS = {   // schlichte Linien-Icons im Stil der macOS-SF-Symbols
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  edit: '<path d="M4.5 19.5l1-4L16 5l3 3L8.5 18.5z"/><path d="M14 7l3 3"/>',
  trash: '<path d="M4.5 6.5h15M9.5 6.5v-2h5v2M6.5 6.5l1 13h9l1-13M10.5 10v6.5M13.5 10v6.5"/>',
  dots: '<circle cx="6" cy="12" r=".9"/><circle cx="12" cy="12" r=".9"/><circle cx="18" cy="12" r=".9"/>',
  sidebar: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M9 5v14M5 8.5h2M5 11h2"/>',
  keyboard: '<rect x="2.5" y="6.5" width="19" height="11" rx="1.5"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M7.5 14h9"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="1"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  unlock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="1"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.8-1.2"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  winmin: '<path d="M7 15.5h10"/>',
  winmax: '<rect x="7" y="7" width="10" height="10" rx="1"/>',
  winrestore: '<rect x="6.5" y="9" width="8.5" height="8.5" rx="1"/><path d="M9.5 6.5h8v8"/>',
  back: '<path d="M14.5 6l-6 6 6 6"/>', next: '<path d="M9.5 6l6 6-6 6"/>',
  chevron: '<path d="M9.5 6.5l5.5 5.5-5.5 5.5"/>',
  up: '<path d="M12 19V5.5M6.5 11l5.5-5.5 5.5 5.5"/>',
  home: '<path d="M4 11l8-6.5 8 6.5M6 9.5V19.5h12V9.5"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2-4.9M19 4.5v4h-4"/>',
  eye: '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.75"/>',
  folder: '<path d="M3 6.5h6.5l2 2H21V19H3z"/>',
  folderplus: '<path d="M3 6.5h6.5l2 2H21V19H3z"/><path d="M12 11v5.5M9.25 13.75h5.5"/>',
  upload: '<path d="M12 15.5V4.5M7.5 9L12 4.5 16.5 9M5 19.5h14"/>', download: '<path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14"/>',
  files: '<path d="M3 6.5h6.5l2 2H21V19H3z"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8.5 4v4.5h6.5V4M8.5 20v-6h7v6"/>',
  key: '<circle cx="8" cy="15" r="3.75"/><path d="M10.7 12.3L19 4M16 7l2.5 2.5"/>',
  paste: '<rect x="5.5" y="5" width="13" height="15.5" rx="1.5"/><path d="M9 5V3.5h6V5M9 10.5h6M9 14h6M9 17.5h3.5"/>',
  extlink: '<path d="M13.5 4.5h6v6M19.5 4.5l-8 8"/><path d="M17.5 13.5v5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1h5"/>',
  selectall: '<rect x="4.5" y="4.5" width="15" height="15" rx="1.5" stroke-dasharray="2.5 2"/><path d="M8.5 9.5h7M8.5 12h7M8.5 14.5h4.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1"/><path d="M15.5 8.5v-4h-11v11h4"/>',
  appearance: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
  link: '<rect x="3.5" y="4.5" width="17" height="6.5" rx="1"/><rect x="3.5" y="13" width="17" height="6.5" rx="1"/><path d="M7 7.75h.01M7 16.25h.01"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4" rx=".5"/><path d="M5 8.5v11h14v-11M10 12h4"/>',
  bolt: '<path d="M13.5 3.5L5.5 13.5h6l-1 7 8-10h-6z"/>',
  down: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
  cmds: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M7 9.5l2.5 2.5L7 14.5M11.5 14.5h5"/>',
  sysupdate: '<path d="M19 12a7 7 0 1 1-2-4.9M19 4.5v4h-4"/><path d="M12 15.5v-6.5M9.5 11.5L12 9l2.5 2.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  puzzle: '<path d="M4 7.5h4.5a2.2 2.2 0 1 1 4 0H17V12a2.2 2.2 0 1 1 0 4v4.5H4z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  sshkey: '<rect x="2.5" y="7.5" width="9" height="9" rx="2"/><path d="M5.25 10.25L7 12l-1.75 1.75M11.5 12h10M18 12v3M21 12v2.5"/>',
  network: SVG_ICONS.network,
};
function ico(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i');
  s.innerHTML = UI_ICONS[name] || '';
  return s;
}

// Fensterknöpfe: unter Windows die Glyphen von Windows 11 (Segoe Fluent Icons „Chrome…“),
// 10 × 10 px mit 1-px-Linien, damit sie scharf wie die Systemknöpfe wirken
const WIN_CAPTION = {
  winmin: '<path d="M0 5.5h10"/>',
  winmax: '<rect x=".5" y=".5" width="9" height="9" rx="1.5"/>',
  winrestore: '<rect x=".5" y="2.5" width="7" height="7" rx="1.5"/><path d="M2.5 .5h5.5A1.5 1.5 0 0 1 9.5 2v5.5"/>',
  x: '<path d="M.5 .5l9 9M9.5 .5l-9 9"/>',
};
function captionIcon(name) {
  if (!document.documentElement.classList.contains('look-windows')) return ico(name);
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 10 10'); s.setAttribute('class', 'cap');
  s.innerHTML = WIN_CAPTION[name] || '';
  return s;
}

// ---------- Verbindungssymbole ----------
function svgUrl(name, color, filled) {
  const body = filled ? '<circle cx="12" cy="12" r="10"/>' : (SVG_ICONS[name] || SVG_ICONS.server);
  const attrs = filled ? `fill="${color}" stroke="none"`
    : `fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ${attrs}>${body}</svg>`);
}
// Farbige Kachel mit weißem Symbol (wie die Seitenleisten-Symbole unter macOS).
// Windows und Android: Symbol auf der Akzentfarbe in der Textfarbe für Akzentflächen (dunkler Modus:
// dunkel auf der hellen Akzentfarbe, z. B. #60cdff bzw. #a8c7fa)
function tileUrl(name, color) {
  const body = SVG_ICONS[name] || SVG_ICONS.server;
  const root = document.documentElement;
  const glyph = (root.classList.contains('look-windows') || root.classList.contains('look-android')) && color === accentColor()
    ? (getComputedStyle(root).getPropertyValue('--accent-fg').trim() || '#fff') : '#fff';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6.5" fill="${color}"/>` +
    `<g transform="translate(4.2 4.2) scale(.65)" fill="none" stroke="${glyph}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`);
}
function FILE_ICON() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--dim').trim() || '#888';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${c.startsWith('color-mix') ? '#888' : c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12.5h6M9 16h6"/></svg>`);
}
// Nur echte CSS-Farbwerte durchlassen: Theme-Farben landen in den Vorschauen als HTML, und Themes
// können aus der Sync-Datei stammen
function cssColor(v, fallback = 'transparent') {
  const c = typeof v === 'string' ? v.trim() : '';
  return /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/+-]*\)|[a-z]+)$/i.test(c) ? c : fallback;
}
function accentColor() { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3584e4'; }
function nodeIcon(node, color) {
  if (node.icon && node.icon.startsWith('custom:')) {
    const url = S.icons[node.icon.slice(7)];
    if (url) return h('img', {class: 'ni', src: url, alt: ''});
  }
  const name = node.icon && SVG_ICONS[node.icon] ? node.icon : node.type;
  // Ordner als Maske: die Farbe kommt aus CSS, so bleibt das Symbol auf der Akzent-Auswahl sichtbar
  if (node.type === 'folder')
    return h('span', {class: 'ni fm', style: {'--m': `url("${svgUrl(name, '#000')}")`, '--c': color}});
  return h('img', {class: 'ni', src: tileUrl(name, color), alt: ''});
}

// ---------- Hinweise ----------
function toast(text, ms = 4000) {
  const t = h('div', {class: 'toast'}, text);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
  return t;
}
listen('toast', e => toast(e.payload, 5000));

// ---------- Überlagerungen (Dialoge/Menüs) ----------
// Eingebettete Webseiten liegen über der Oberfläche; solange ein Dialog oder Menü
// offen ist, wird die aktive Webseite ausgeblendet.
let overlayCount = 0;
const overlayHooks = [];
function overlayOpened() { overlayCount++; overlayHooks.forEach(f => f(true)); }
function overlayClosed() { overlayCount = Math.max(0, overlayCount - 1); if (!overlayCount) overlayHooks.forEach(f => f(false)); }

// ---------- Themes ----------
function allThemes() { return Object.assign({}, BUILTIN_THEMES, S.customThemes); }
function currentTheme() { return allThemes()[S.settings.theme || 'system'] || BUILTIN_THEMES.system; }
function systemDark() { return window.matchMedia('(prefers-color-scheme: dark)').matches; }
function isDark(t) { return t.dark === null || t.dark === undefined ? systemDark() : !!t.dark; }
function applyTheme() {
  const t = currentTheme(), root = document.documentElement, dark = isDark(t);
  root.classList.toggle('dark', dark);
  const props = ['--bg', '--fg', '--side', '--card', '--accent', '--accent-fg', '--border', '--dim', '--hover', '--sel'];
  props.forEach(p => root.style.removeProperty(p));
  if (t.dark !== null && t.dark !== undefined && t.sidebar) {
    root.style.setProperty('--bg', t.bg); root.style.setProperty('--fg', t.fg);
    root.style.setProperty('--side', t.sidebar); root.style.setProperty('--card', t.card);
    root.style.setProperty('--accent', t.accent);
    root.style.setProperty('--accent-fg', dark ? t.bg : '#ffffff');
    root.style.setProperty('--border', `color-mix(in srgb, ${t.fg} 14%, transparent)`);
    root.style.setProperty('--dim', `color-mix(in srgb, ${t.fg} 62%, transparent)`);
    root.style.setProperty('--hover', `color-mix(in srgb, ${t.fg} 8%, transparent)`);
    root.style.setProperty('--sel', `color-mix(in srgb, ${t.accent} 28%, transparent)`);
  }
  root.style.setProperty('--term-bg', t.bg); root.style.setProperty('--term-fg', t.fg);
  document.dispatchEvent(new CustomEvent('themechange'));
}
function xtermTheme(t = currentTheme()) {
  const p = t.palette;
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  const o = {background: t.bg, foreground: t.fg, cursor: t.cursor || t.fg,
             selectionBackground: t.selection || 'rgba(128,128,128,.4)'};
  names.forEach((n, i) => { o[n] = p[i]; o['bright' + n[0].toUpperCase() + n.slice(1)] = p[i + 8]; });
  return o;
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

// ---------- Terminal-Einstellungen ----------
// Allgemein unter Einstellungen › Darstellung › Terminal; eine SSH-Verbindung kann einzelne Werte
// selbst festlegen (Felder term* in der Verbindung, leer = wie in den Einstellungen).
const TERM_CURSORS = [['block', 'Block'], ['underline', 'Unterstrich'], ['bar', 'Strich']];
const TERM_KEYS = ['termTheme', 'termFontFamily', 'termFontSize', 'termLineHeight', 'termCursor', 'termBlink', 'termScrollback'];
function withMono(f) { return /\bmonospace\b/i.test(f) ? f : `${f}, monospace`; }
function termPrefs(conn) {
  const c = conn || {}, s = S.settings;
  return {
    theme: (c.termTheme && allThemes()[c.termTheme]) || currentTheme(),
    // Rückfall auf monospace, falls die Schrift (z. B. über die Sync-Datei) auf diesem Rechner fehlt
    fontFamily: withMono(c.termFontFamily || s.terminalFontFamily || 'monospace'),
    fontSize: +c.termFontSize || s.terminalFontSize || 14,
    lineHeight: +c.termLineHeight || s.terminalLineHeight || 1,
    cursorStyle: c.termCursor || s.terminalCursor || 'block',
    cursorBlink: c.termBlink === 'on' ? true : c.termBlink === 'off' ? false : s.terminalBlink !== false,
    scrollback: +c.termScrollback || s.scrollback || 10000,
  };
}

// ---------- Daten ----------
const TYPES = [['ssh', 'SSH (Terminal)'], ['rdp', 'RDP'], ['vnc', 'VNC'], ['sftp', 'SFTP / SCP (Dateien)'],
               ['teamviewer', 'TeamViewer'], ['web', 'Web-Oberfläche (im Tab)'], ['shell', 'Lokale Shell (dieser Rechner)']];
// Verbindungsarten zur Auswahl: iPadOS/Android ohne lokale Shell und TeamViewer (dort startet die App
// keine Programme), Web-Oberflächen öffnen dort im Browser. `keep`: Art einer vorhandenen Verbindung bleibt wählbar.
function connTypes(keep) {
  if (!isMobile()) return TYPES;
  return TYPES.filter(([k]) => !['shell', 'teamviewer'].includes(k) || k === keep)
    .map(([k, l]) => k === 'web' ? [k, 'Web-Oberfläche (im Browser)'] : [k, l]);
}
const DEFAULT_PORTS = {ssh: 22, rdp: 3389, vnc: 5900, sftp: 22, teamviewer: 5938, web: 443};
const nodeKeys = new WeakMap();
let keyCounter = 0;
function nodeKey(n) {
  if (n.type !== 'folder' && n.id) return n.id;
  if (!nodeKeys.has(n)) nodeKeys.set(n, 'f' + (++keyCounter));
  return nodeKeys.get(n);
}
function walk(folder, fn, parent = null, depth = 0) {
  for (const c of folder.children || []) {
    if (fn(c, folder, depth) === false) return false;
    if (c.type === 'folder' && walk(c, fn, c, depth + 1) === false) return false;
  }
}
function findNode(key) {
  let found = null, parent = null;
  if (key === nodeKey(S.data)) return {node: S.data, parent: null};
  walk(S.data, (c, p) => { if (nodeKey(c) === key) { found = c; parent = p; return false; } });
  return found ? {node: found, parent} : null;
}
function connections(folder = S.data) {
  const out = [];
  walk(folder, c => { if (c.type !== 'folder') out.push(c); });
  return out;
}
function formatTvId(id) {
  let d = String(id || '').replace(/\D/g, ''), g = [];
  while (d) { g.unshift(d.slice(-3)); d = d.slice(0, -3); }
  return g.join(' ') || String(id || '');
}
function describe(n) {
  if (n.type === 'folder') { const c = connections(n).length; return `Ordner · ${c} Verbindung${c === 1 ? '' : 'en'}`; }
  if (n.type === 'teamviewer') return `TeamViewer · ID ${formatTvId(n.host)}`;
  if (n.type === 'web') return `Web · ${n.host}`;
  if (n.type === 'shell') return `Lokale Shell · ${n.command || 'Standard-Shell'}${n.cwd ? ' in ' + n.cwd : ''}`;
  return `${n.type.toUpperCase()} · ${n.user ? n.user + '@' : ''}${n.host}:${n.port || DEFAULT_PORTS[n.type]}`;
}
function normalizeWebUrl(text) {
  text = (text || '').trim();
  if (!text) return null;
  if (!text.includes('://')) text = 'https://' + text;
  try {
    const u = new URL(text);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname) return null;
    return text;
  } catch { return null; }
}
function sameWebHost(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.hostname === y.hostname && x.port === y.port; }
  catch { return false; }
}
// ---------- Zugänge (Credentials) und Vererbung ----------
// Zugänge stehen in S.data.credentials ({id, name, user, domain, note, hasKey}),
// Passwort/Schlüssel im Speicher für Zugangsdaten unter „cred:<id>“ bzw. „key:cred:<id>“.
// Ordner: cred = undefined (vom übergeordneten Ordner übernehmen) | 'none' (Vererbung unterbrechen) | <id>.
// Verbindung: cred = undefined/'inherit' (vom Ordner erben, sonst eigene Angaben) | 'own'
// | 'none' (keine Zugangsdaten: nichts erben, kein Passwort – z. B. nur SSH-Schlüssel) | <id>.
function credentials() { return (S.data && S.data.credentials) || []; }
// Schlüsselverwaltung (Plugin „SSH-Schlüssel“, ui/sshkeys.js): S.data.sshKeys, privater Schlüssel unter
// „key:lib:<id>“; Verbindungen mit keyMode 'library' und keyRef = <id>. Daten bleiben ohne Plugin erhalten.
function sshKeys() { return (S.data && S.data.sshKeys) || []; }
function sshKeyById(id) { return id ? sshKeys().find(k => k.id === id) || null : null; }
function credById(id) { return credentials().find(c => c.id === id) || null; }
// Ordner im Passworttresor (nur zur Ordnung der Zugänge, ohne Einfluss auf die Vererbung):
// S.data.credFolders = [{id, name, parent?}], am Zugang das Feld folder = <Ordner-ID> (leer = oberste Ebene).
function credFolders() { return (S.data && S.data.credFolders) || []; }
function credFolderById(id) { return id ? credFolders().find(f => f.id === id) || null : null; }
function credFolderPath(id) {   // „Kunden › Müller“
  const names = [], seen = new Set();
  for (let f = credFolderById(id); f && !seen.has(f.id); f = credFolderById(f.parent)) { seen.add(f.id); names.unshift(f.name); }
  return names.join(' › ');
}
// Ordner in Baumreihenfolge: [{folder, depth}]
function credFolderTree() {
  const out = [], all = credFolders(), byName = (a, b) => a.name.localeCompare(b.name, 'de');
  const known = new Set(all.map(f => f.id));
  (function rec(parent, depth) {
    for (const f of all.filter(f => (known.has(f.parent) ? f.parent : undefined) === parent).sort(byName)) {
      if (out.some(o => o.folder === f)) continue;
      out.push({folder: f, depth}); rec(f.id, depth + 1);
    }
  })(undefined, 0);
  return out;
}
// Auswahlliste der Zugänge, nach Ordnern gruppiert (für <select>)
function credOptionEls(label = c => `${c.name}${c.user ? ' · ' + c.user : ''}`) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  const opt = c => h('option', {value: c.id}, label(c));
  const top = credentials().filter(c => !credFolderById(c.folder)).sort(byName);
  return [...top.map(opt), ...credFolderTree().map(({folder}) => {
    const items = credentials().filter(c => c.folder === folder.id).sort(byName);
    return items.length ? h('optgroup', {label: credFolderPath(folder.id)}, ...items.map(opt)) : null;
  }).filter(Boolean)];
}
function ancestors(target) {   // Ordner oberhalb, nächster zuerst (ohne Wurzel)
  let found = null;
  (function rec(folder, trail) {
    for (const c of folder.children || []) {
      if (c === target || (target.id && c.type !== 'folder' && c.id === target.id)) { found = trail; return true; }
      if (c.type === 'folder' && rec(c, [c, ...trail])) return true;
    }
    return false;
  })(S.data, []);
  return found || [];
}
function credFromFolders(folders) {
  for (const f of folders) {
    if (f.cred === 'none') return null;
    if (f.cred) { const c = credById(f.cred); return c ? {cred: c, from: f} : null; }
  }
  return null;
}
function inheritedCred(node, parent) { return credFromFolders(parent ? (parent === S.data ? [] : [parent, ...ancestors(parent)]) : ancestors(node)); }
function effectiveCred(conn) {
  // Web-Oberflächen erben keine Zugänge; sie füllen nur einen ausdrücklich gewählten aus (webCredOf)
  if (!conn || ['folder', 'web', 'shell'].includes(conn.type) || conn.cred === 'own' || conn.cred === 'none') return null;
  if (conn.cred && conn.cred !== 'inherit') { const c = credById(conn.cred); return c ? {cred: c, from: null} : null; }
  return inheritedCred(conn);
}
// Verbindung mit den Angaben des wirksamen Zugangs (für den Programmkern)
function effConn(conn) {
  const cur = (conn.id && findNode(conn.id) || {}).node || conn;
  const e = effectiveCred(cur);
  if (!e) return conn;
  const out = Object.assign({}, conn, {credRef: e.cred.id});
  if (e.cred.user) out.user = e.cred.user;
  if (e.cred.domain) out.domain = e.cred.domain;
  if (e.cred.hasKey && ['ssh', 'sftp'].includes(conn.type)) out.keyMode = 'embedded';
  return out;
}
// Web-Oberfläche: Zugang aus dem Tresor, der beim Laden automatisch ausgefüllt wird
// (Feld webCred; ältere Einträge mit direkt gewähltem Zugang in cred werden übernommen)
function webCredOf(conn) {
  const cur = (conn && conn.id && findNode(conn.id) || {}).node || conn;
  if (!cur || cur.type !== 'web') return null;
  return credById(cur.webCred) || (cur.webCred ? null : credById(cur.cred));
}
function secretId(conn) { const e = effConn(conn); return e.credRef ? 'cred:' + e.credRef : conn.id; }
function credUsers(id) {   // Ordner und Verbindungen, die diesen Zugang direkt gewählt haben
  const out = [];
  walk(S.data, c => { if (c.cred === id) out.push(c); });
  return out;
}

function uid() { return crypto.randomUUID().replace(/-/g, ''); }
async function saveData() {
  try { await invoke('save_data', {data: S.data}); }
  catch (e) { toast('Speichern fehlgeschlagen: ' + e); }
}
async function saveSettings() {
  try { await invoke('save_settings', {settings: S.settings}); }
  catch (e) { toast('Einstellungen nicht gespeichert: ' + e); }
}
function b64ToBytes(b64) {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function humanSize(n) {
  for (const u of ['B', 'KB', 'MB', 'GB', 'TB']) { if (n < 1024 || u === 'TB') return (u === 'B' ? n : n.toFixed(1)) + ' ' + u; n /= 1024; }
}
function modeString(m) {
  const t = (m & 0o170000) === 0o040000 ? 'd' : (m & 0o170000) === 0o120000 ? 'l' : '-';
  let s = t;
  for (const sh of [6, 3, 0]) { const b = (m >> sh) & 7; s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-'); }
  return s;
}
function joinPath(dir, name) { return dir.endsWith('/') ? dir + name : dir + '/' + name; }
function parentPath(p) { if (p === '/' || !p) return '/'; const i = p.replace(/\/+$/, '').lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); }
