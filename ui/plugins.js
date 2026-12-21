'use strict';
// Plugins: eingebaute Zusatzfunktionen, die sich unter Einstellungen › Plugins installieren und wieder
// entfernen lassen. Installierte erscheinen als Symbol in der Plugin-Leiste (#pluginbar) in der
// Kopfleiste neben dem Titel (die Befehlspalette als Suchfeld #search-box); ihre Tastenkürzel, Menüeinträge und Einstellungsseiten gibt es nur, solange sie installiert sind.
// Es wird kein Code nachgeladen (CSP: script-src 'self'): Alle Plugins sind Teil des Programms,
// „Installieren“ schaltet sie frei, „Entfernen“ blendet sie aus. Ihre Daten (Zugänge, Befehlsgruppen,
// IPAM) bleiben dabei erhalten.
// Zustand: S.settings.plugins = {id: true|false} (reist mit der Sync-Datei); fehlt ein Eintrag, gilt
// `default` – was es vor dem Plugin-Store schon gab, ist vorinstalliert, damit nichts verschwindet.
//
// Felder eines Plugins:
//   id, name, label (kurz, für die Leiste), icon (UI_ICONS), color (Kachel), default, key (Anzeige),
//   code (KeyboardEvent.code für Strg+Umschalt+…) und keyText (Tastenkürzel-Übersicht), shortcut()? (statt
//   run beim Kürzel), summary, features[], note?, page? ([id, Titel, Symbol]
//   einer Einstellungsseite), run(anchor), look()? → {icon?, title?, on?, off?} (Zustand in der Leiste),
//   actions()? → Einträge für die Befehlspalette, uninstall()? (aufräumen beim Entfernen),
//   field? (kein Symbol, sondern das Suchfeld in der Kopfleiste).

const PLUGINS = [
  {
    id: 'bitwarden', name: 'Bitwarden', label: 'Bitwarden', icon: 'lock', color: '#175ddc', default: false,
    summary: 'Persönliche Bitwarden-Logins verwalten und in C-Connect übernehmen.',
    features: ['Tresor durchsuchen und synchronisieren', 'Logins anlegen, bearbeiten und in den Papierkorb verschieben',
      'Passwort direkt in einen neuen oder bestehenden Zugang übernehmen'],
    note: 'Benötigt die offizielle Bitwarden CLI auf dem Desktop. Übernommene Kopien bleiben beim Entfernen erhalten.',
    run: () => Bitwarden.open(),
    actions: () => [{label: 'Bitwarden öffnen', icon: 'lock', run: () => Bitwarden.open()}],
    uninstall: () => Bitwarden.close(),
  },
  {
    id: 'vault', name: 'Passwortmanager', label: 'Passwörter', icon: 'key', color: '#e09b00', default: true,
    key: 'Strg+Umschalt+P', code: 'KeyP', keyText: 'Passworttresor öffnen',
    summary: 'Zugänge und gespeicherte Passwörter an einem Ort verwalten.',
    features: ['Zugänge (Benutzer, Passwort, SSH-Schlüssel) anlegen und Verbindungen zuweisen',
      'Gespeicherte Passwörter aller Verbindungen durchsuchen und ändern',
      'Eigener Tresor: Sperrzustand in der Leiste, sperren und entsperren'],
    note: 'Ohne das Plugin funktionieren gespeicherte Passwörter weiter – es fehlt nur die Verwaltung.',
    run: () => openVaultManager(),
    look() {
      const own = S.vault && S.vault.backend === 'vault';
      if (!own) return {icon: 'key', title: 'Passworttresor öffnen (Strg+Umschalt+P)'};
      const auto = S.vault.autoLock ? ` · sperrt nach ${S.vault.autoLock} Min. ohne Zugriff` : '';
      return S.vault.unlocked
        ? {icon: 'unlock', title: `Passworttresor öffnen – entsperrt${S.vault.count != null ? ` (${S.vault.count} Einträge)` : ''}${auto} (Strg+Umschalt+P)`}
        : {icon: 'lock', title: 'Passworttresor öffnen – gesperrt (Strg+Umschalt+P)'};
    },
    actions: () => [{label: 'Passworttresor öffnen', icon: 'key', key: 'Strg+Umschalt+P', run: () => openVaultManager()}],
  },
  {
    id: 'commands', name: 'Befehle', label: 'Befehle', icon: 'cmds', color: '#5e5ce6', default: true,
    summary: 'Vorbereitete Befehle für SSH-Tabs und „System aktualisieren“ mit einem Klick.',
    features: ['Befehlsgruppen anlegen und Verbindungen oder ganzen Ordnern zuweisen',
      '„System aktualisieren“ erkennt die Paketverwaltung des Hosts',
      'Mit der Mehrfacheingabe in mehreren Tabs zugleich ausführen'],
    page: ['cmds', 'Befehle', 'cmds'],
    run: anchor => Commands.menu(anchor),
    look() {
      const t = Tabs.active;
      if (!Commands.available(t)) return {off: true, title: 'Befehle – verfügbar in SSH-Tabs und lokalen Shells'};
      return {title: 'Befehle: System aktualisieren und Befehle der zugewiesenen Gruppen' +
        (Broadcast.enabled && t.bcMember ? '\nMehrfacheingabe an: in allen angehakten Tabs' : '')};
    },
    actions() {
      const t = Tabs.active, out = [{label: 'Befehlsgruppen verwalten', icon: 'gear', run: () => openPreferences('cmds')}];
      if (!Commands.available(t)) return out;
      const up = updateCommandOf(t.conn);
      out.unshift({label: 'System aktualisieren', sub: `${t.title} · ${up.auto ? 'automatisch erkannt' : up.name}`, icon: 'sysupdate', run: () => Commands.update(t)});
      for (const g of cmdGroupsOf(t.conn))
        for (const c of (g.commands || []).filter(c => c.cmd.trim()))
          out.push({label: c.name || c.cmd, sub: `Befehl · ${g.name} · ${t.title}`, icon: 'play', run: () => Commands.run(t, c)});
      return out;
    },
  },
  {
    id: 'palette', name: 'Befehlspalette', label: 'Suchen', icon: 'search', color: '#0a84ff', default: false, field: true,
    key: 'Strg+Umschalt+K', code: 'KeyK', keyText: 'Befehlspalette: Verbindungen, Tabs und Aktionen suchen',
    summary: 'Suchfeld in der Kopfleiste: Verbindungen, offene Tabs und Aktionen finden und ausführen.',
    features: ['Unscharfe Suche über Namen, Hosts und Ordner', 'Aktionen und Einstellungen ohne Maus erreichen',
      'Mit „>“ nur Aktionen, mit „@“ nur Verbindungen suchen'],
    run: () => Palette.open(),
    look: () => ({title: 'Befehlspalette: Verbindungen, Tabs und Aktionen suchen (Strg+Umschalt+K)'}),
    actions: () => [],   // nicht sich selbst anbieten
  },
  {
    id: 'sshkeys', name: 'SSH-Schlüssel', label: 'Schlüssel', icon: 'sshkey', color: '#af52de', default: false,
    key: 'Strg+Umschalt+S', code: 'KeyS', keyText: 'SSH-Schlüssel verwalten',
    summary: 'SSH-Schlüssel erzeugen, importieren, auf Server übertragen und Verbindungen zuweisen.',
    features: ['Schlüsselbibliothek: Ed25519, ECDSA und RSA erzeugen oder vorhandene importieren, Passphrase ändern',
      'Öffentlichen Schlüssel kopieren und auf mehrere Server zugleich übertragen (wie ssh-copy-id)',
      'Ein Schlüssel für beliebig viele Verbindungen; Übersicht über ~/.ssh, eingebettete und Agent-Schlüssel',
      'Bekannte Hosts (known_hosts) durchsuchen, auch gehashte, und veraltete Host-Schlüssel entfernen'],
    note: 'Die privaten Schlüssel liegen im Speicher für Zugangsdaten; Verbindungen melden sich auch ohne das Plugin weiter damit an.',
    page: ['sshkeys', 'SSH-Schlüssel', 'sshkey'],
    run: () => openPreferences('sshkeys'),
    look() {
      const n = sshKeys().length;
      return {title: `SSH-Schlüssel verwalten${n ? ` – ${n} in der Bibliothek` : ''} (Strg+Umschalt+S)`};
    },
    actions: () => [
      {label: 'SSH-Schlüssel verwalten', icon: 'sshkey', key: 'Strg+Umschalt+S', run: () => openPreferences('sshkeys')},
      {label: 'Neuer SSH-Schlüssel', icon: 'plus', run: () => sshKeyNewDialog()},
      ...sshKeys().filter(k => k.public).map(k => ({label: `Öffentlichen Schlüssel kopieren: ${k.name}`, sub: `${k.label || 'Schlüssel'} · ${k.fingerprint}`,
        icon: 'copy', run: () => SshKeys.copyPublic(k.public)})),
    ],
  },
  {
    id: 'ipam', name: 'IPAM', label: 'IPAM', icon: 'network', color: '#30b35a', default: false,
    key: 'Strg+Umschalt+I', code: 'KeyI', keyText: 'IPAM öffnen',
    summary: 'Netze, VLANs und IP-Adressen verwalten und Netze nach Geräten durchsuchen.',
    features: ['Netze mit Unternetzen, Belegung und Adresskarte', 'Netzscan ohne Administratorrechte, MAC-Adressen und Namen',
      'Verbindungen direkt aus einer Adresse anlegen; CSV-Import und -Export'],
    note: 'Die Daten liegen bei den Verbindungen und reisen mit Export und Sync-Datei.',
    page: ['ipam', 'IPAM', 'network'],
    run: () => Ipam.open(),
    look: () => ({title: 'IPAM: Netze und IP-Adressen (Strg+Umschalt+I)'}),
    actions: () => [{label: 'IPAM öffnen', icon: 'network', key: 'Strg+Umschalt+I', run: () => Ipam.open()},
      {label: 'IPAM: Netz anlegen', icon: 'plus', run: () => ipamSubnetDialog(null, Ipam.open())}],
    uninstall() {
      if (IpamScan.run) IpamScan.stop();
      const t = Ipam.tab(); if (t) Tabs.close(t);
    },
  },
];

const Plugins = {
  get(id) { return PLUGINS.find(p => p.id === id) || null; },
  on(id) {
    const p = this.get(id); if (!p) return false;
    const v = (S.settings.plugins || {})[id];
    return v === undefined ? !!p.default : !!v;
  },
  installed() { return PLUGINS.filter(p => this.on(p.id)); },
  async set(id, on) {
    const p = this.get(id); if (!p || this.on(id) === on) return;
    S.settings.plugins = Object.assign({}, S.settings.plugins, {[id]: on});
    await saveSettings();
    this.apply();
    const where = p.field ? ' – das Suchfeld steht oben in der Kopfleiste' : S.settings.pluginBar !== false ? ' – das Symbol steht in der Plugin-Leiste' : '';
    toast(on ? `„${p.name}“ installiert${where}` : `„${p.name}“ entfernt`, 3000);
  },
  async remove(id) {
    const p = this.get(id); if (!p) return false;
    if (!await confirmBox(`„${p.name}“ entfernen?`, `Symbol, Tastenkürzel und Menüeinträge verschwinden.${p.note ? '\n' + p.note : ''}\nIn Einstellungen › Plugins lässt es sich jederzeit wieder installieren.`, 'Entfernen', true)) return false;
    await this.set(id, false);
    return true;
  },
  // Nach Installieren/Entfernen und nach Änderungen von außen (Sync, anderes Fenster).
  // Nicht installierte räumen auf (uninstall ist mehrfach aufrufbar), z. B. offenes IPAM schließen.
  apply() {
    for (const p of PLUGINS) if (!this.on(p.id) && p.uninstall) {
      try { p.uninstall(); } catch (e) { invoke('ui_log', {msg: `Plugin ${p.id}: ${e}`}); }
    }
    this.renderBar();
    updateOverview();
    if (typeof Ipam !== 'undefined') Ipam.rerender();
  },
  // Plugin-Tastenkürzel (Strg+Umschalt+…); true = behandelt
  shortcut(e) {
    for (const p of this.installed()) {
      if (p.code && e.code === p.code) { e.preventDefault(); p.shortcut ? p.shortcut() : this.open(p); return true; }
    }
    return false;
  },
  button(id) { return document.querySelector(`#pluginbar .pl-btn[data-id="${id}"]`); },
  lookOf(p) { try { return (p.look && p.look()) || {}; } catch { return {}; } },
  // Plugin öffnen; anchor = Knopf für Menüs und Popover (sonst der in der Leiste bzw. der Menüknopf)
  open(p, anchor = null) {
    if (typeof p === 'string') p = this.get(p);
    if (!p || !this.on(p.id)) return;
    const look = this.lookOf(p);
    if (look.off) { toast(look.title || `„${p.name}“ ist hier nicht verfügbar.`, 3000); return; }
    const b = this.button(p.id);
    p.run(anchor || (b && b.offsetParent ? b : $('#menu-btn')));
  },

  // ----- Plugin-Leiste -----
  // Beschriftungen neben den Symbolen; ohne eigene Wahl nur unter Windows (macOS und GNOME zeigen in
  // Werkzeug- bzw. Kopfleisten nur Symbole)
  labelsOn() { return S.settings.pluginLabels ?? document.documentElement.classList.contains('look-windows'); },
  toggleLabels() { setSetting('pluginLabels', !this.labelsOn()); this.renderBar(); },
  renderBar() {
    const bar = $('#pluginbar'); if (!bar) return;
    const list = this.installed().filter(p => !p.field);
    const search = $('#search-box');
    if (search) search.classList.toggle('hidden', !this.installed().some(p => p.field));
    clear(bar);
    bar.classList.toggle('hidden', !list.length || S.settings.pluginBar === false);
    bar.classList.toggle('compact', !this.labelsOn());
    for (const p of list) {
      const tile = h('span', {class: 'pl-tile'});
      const b = h('button', {class: 'pl-btn flat', 'data-id': p.id, style: {'--pc': p.color},
        onclick: () => this.open(p, b),
        oncontextmenu: e => { e.preventDefault(); this.itemMenu(p, e.clientX, e.clientY); }},
        tile, h('span', {class: 'pl-l'}, p.label));
      bar.append(b);
    }
    bar.append(h('button', {class: 'icon pl-manage', title: 'Plugins verwalten …', onclick: () => openPreferences('plugins')}, ico('puzzle')));
    this.refreshBar();
    this.fit();
  },
  // Die Leiste teilt sich die Kopfleiste mit dem Titel: Bleibt ihm mit Beschriftungen weniger als
  // TITLE_MIN, nur die Symbole zeigen. Läuft bei jeder Größenänderung von Kopfleiste und Knöpfen daneben
  // (nicht des Titels – den ändert fit() selbst, das gäbe eine ResizeObserver-Schleife).
  fit() {
    const bar = $('#pluginbar'), title = $('#title-box');
    if (!bar || !title) return;
    if (!this._ro && typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.fit());
      for (const el of [$('#header'), $('#header .tool-group'), $('#wc-left'), $('#wc-right')]) if (el) this._ro.observe(el);
    }
    bar.classList.remove('squeeze');
    if (bar.classList.contains('hidden') || bar.classList.contains('compact')) return;
    const TITLE_MIN = 150;
    // Platz für Titel und Leiste zusammen minus die volle Breite der Leiste mit Beschriftungen
    if (title.offsetWidth + bar.offsetWidth - bar.scrollWidth < TITLE_MIN) bar.classList.add('squeeze');
  },
  // Zustand der Knöpfe (Symbol, Hinweis, an/aus) auffrischen – billig, oft aufgerufen
  refreshBar() {
    for (const b of document.querySelectorAll('#pluginbar .pl-btn')) {
      const p = this.get(b.dataset.id); if (!p) continue;
      const look = this.lookOf(p);
      const icon = look.icon || p.icon;
      if (b.dataset.icon !== icon) { clear(b.firstChild).append(ico(icon)); b.dataset.icon = icon; }
      b.title = look.title || p.name;
      b.classList.toggle('on', !!look.on);
      b.classList.toggle('off', !!look.off);
    }
  },
  itemMenu(p, x, y) {
    popupMenu(null, [
      {label: `${p.name} öffnen`, icon: p.icon, key: p.key, action: () => this.open(p)},
      p.page ? {label: 'Einstellungen …', icon: 'gear', action: () => openPreferences(p.page[0])} : null,
      '-',
      {label: 'Plugins verwalten …', icon: 'puzzle', action: () => openPreferences('plugins')},
      {label: 'Beschriftungen ' + (this.labelsOn() ? 'ausblenden' : 'anzeigen'), icon: 'eye', action: () => this.toggleLabels()},
      {label: `„${p.name}“ entfernen …`, icon: 'trash', action: () => this.remove(p.id)},
    ], {x, y});
  },
  barMenu(x, y) {
    popupMenu(null, [
      {label: 'Plugins verwalten …', icon: 'puzzle', action: () => openPreferences('plugins')},
      {label: 'Beschriftungen ' + (this.labelsOn() ? 'ausblenden' : 'anzeigen'), icon: 'eye', action: () => this.toggleLabels()},
      {label: 'Plugin-Leiste ausblenden', icon: 'minus', action: () => {
        setSetting('pluginBar', false); this.renderBar();
        toast('Plugin-Leiste ausgeblendet – einblenden unter Einstellungen › Plugins', 4000);
      }},
    ], {x, y});
  },

  // Einträge für Tastenkürzel-Übersicht und Befehlspalette
  shortcutRows() { return this.installed().filter(p => p.key).map(p => [p.key, p.keyText || `${p.name} öffnen`]); },
  actions() {
    const out = [];
    for (const p of this.installed()) {
      let list = [];
      try { list = p.actions ? p.actions() : [{label: `${p.name} öffnen`, icon: p.icon, key: p.key, run: () => this.open(p)}]; } catch {}
      for (const a of list) out.push(Object.assign({plugin: p}, a));
    }
    return out;
  },
  // Einstellungsseiten installierter Plugins: [id, Titel, Symbol]
  pages() { return this.installed().filter(p => p.page).map(p => p.page); },
};

// ---------- Einstellungen › Plugins (Store) ----------
function pluginsPage(rerender) {
  const wrap = h('div', {class: 'pl-store'});
  let filter = 'all';
  function render() {
    const inst = Plugins.installed().length, all = PLUGINS.length;
    const seg = h('div', {class: 'seg'}, ...[['all', `Alle (${all})`], ['on', `Installiert (${inst})`], ['off', `Verfügbar (${all - inst})`]]
      .map(([k, l]) => h('button', {class: k === filter ? 'active' : '', onclick: () => { filter = k; render(); }}, l)));
    const list = PLUGINS.filter(p => filter === 'all' || (filter === 'on') === Plugins.on(p.id));
    const cards = h('div', {class: 'pl-cards'}, ...list.map(card));
    if (!list.length) cards.append(h('div', {class: 'dim small pl-none'}, filter === 'on' ? 'Noch kein Plugin installiert.' : 'Alle Plugins sind installiert.'));
    clear(wrap).append(
      h('div', {class: 'pl-head'},
        h('div', {}, h('h3', {}, 'Plugins'),
          h('p', {class: 'desc'}, 'Zusatzfunktionen nach Bedarf. Installierte Plugins erscheinen als Symbol in der Kopfleiste. ' +
            'Entfernen blendet ein Plugin wieder aus – seine Daten bleiben erhalten.')),
        seg),
      cards,
      group('Plugin-Leiste', null,
        row('Plugin-Leiste anzeigen', 'In der Kopfleiste neben dem Titel, sobald ein Plugin installiert ist · Rechtsklick auf ein Symbol: weitere Aktionen',
          switchEl(S.settings.pluginBar !== false, v => { setSetting('pluginBar', v); Plugins.renderBar(); })),
        row('Beschriftungen anzeigen', 'Sonst nur die Symbole. Ist das Fenster zu schmal, fallen sie von selbst weg.', switchEl(Plugins.labelsOn(), v => { setSetting('pluginLabels', v); Plugins.renderBar(); }))));
  }
  function card(p) {
    const on = Plugins.on(p.id);
    const btns = on
      ? [p.page ? h('button', {onclick: () => rerender(p.page[0])}, 'Einstellungen') : null,
         h('button', {onclick: async () => { if (await Plugins.remove(p.id)) rerender('plugins'); }}, 'Entfernen')]
      : [h('button', {class: 'suggested', onclick: async () => { await Plugins.set(p.id, true); rerender('plugins'); }}, 'Installieren')];
    return h('div', {class: 'pl-card' + (on ? ' installed' : ''), style: {'--pc': p.color}},
      h('span', {class: 'pl-tile big'}, ico(p.icon)),
      h('div', {class: 'pl-cname'},
        h('div', {class: 't'}, p.name, on ? h('span', {class: 'pl-badge'}, ico('check'), 'Installiert') : null),
        h('div', {class: 's'}, p.summary)),
      h('div', {class: 'pl-cbtns'}, ...btns),
      h('div', {class: 'pl-cmore'},
        h('ul', {class: 'pl-feat'}, ...p.features.map(f => h('li', {}, f))),
        p.key || p.note ? h('div', {class: 'pl-note dim'}, p.key ? h('kbd', {}, p.key) : null, p.note ? h('span', {}, p.note) : null) : null));
  }
  render();
  return wrap;
}
