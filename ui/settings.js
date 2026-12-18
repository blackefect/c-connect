'use strict';
// Einstellungsdialog, Theme-Editor, Zugangsdaten/Tresor

const PALETTE_NAMES = ['Schwarz', 'Rot', 'Grün', 'Gelb', 'Blau', 'Magenta', 'Cyan', 'Weiß'];
const THEME_FIELDS = [['bg', 'Hintergrund'], ['fg', 'Text'], ['sidebar', 'Seitenleiste'], ['card', 'Flächen (Karten, Tabs)'],
                      ['accent', 'Akzentfarbe'], ['cursor', 'Cursor im Terminal'], ['selection', 'Markierung im Terminal']];

function themeGroup(key, t) { return key.startsWith('custom:') ? 'custom' : t.dark === null || t.dark === undefined ? 'system' : t.dark ? 'dark' : 'light'; }
function orderedThemes() {
  const order = {system: 0, light: 1, dark: 2, custom: 3};
  return Object.entries(allThemes()).sort((a, b) => order[themeGroup(...a)] - order[themeGroup(...b)] || a[1].name.localeCompare(b[1].name, 'de'));
}
function fullTheme(t) {
  const f = Object.assign({}, EXAMPLE_THEME, {sidebar: '#181818', card: '#2d2d2d', accent: '#3584e4', cursor: t.fg || EXAMPLE_THEME.fg, selection: '#264f78'});
  for (const [k, v] of Object.entries(t)) if (v !== null && v !== undefined) f[k] = v;
  f.palette = [...f.palette]; f.dark = t.dark === null || t.dark === undefined ? true : !!t.dark;
  return f;
}
function setSetting(k, v) { S.settings[k] = v; saveSettings(); }

// Seiten der Einstellungen: [id, Titel, Symbol]. Installierte Plugins bringen eigene mit (hinter „Plugins“).
function prefsPages() {
  return [['look', 'Darstellung', 'appearance'], ['conns', 'Verbindungen', 'link'], ['creds', 'Zugangsdaten', 'key'],
    ['plugins', 'Plugins', 'puzzle'], ...Plugins.pages(), ['data', 'Daten', 'archive'],
    // Sync-Datei: unter iPadOS/Android (noch) nicht – Dateien liegen dort in der Sandbox der App
    isMobile() ? null : ['sync', 'Synchronisation', 'refresh']].filter(Boolean);
}

function openPreferences(page = 'look', editTheme = null, onClose = null) {
  const nav = h('nav');
  const body = h('div', {class: 'page'});
  const root = h('div', {class: 'prefs'}, nav, body);
  let current = page;
  function show(p) {
    const pages = prefsPages();
    if (!pages.some(([k]) => k === p)) p = 'plugins';   // Seite eines nicht installierten Plugins
    const keep = p === current ? body.scrollTop : 0;      // dieselbe Seite neu aufbauen: Position halten
    current = p;
    clear(nav).append(...pages.map(([k, l, i]) => h('button', {class: k === p ? 'active' : '', onclick: () => show(k)}, ico(i), h('span', {}, l))));
    body.classList.toggle('flush', p === 'cmds' || p === 'sshkeys');   // Befehlsgruppen, SSH-Schlüssel: eigene Aufteilung (Liste | Bearbeiten) über die volle Breite
    clear(body).append({look: pageLook, conns: pageConns, creds: pageCreds, plugins: () => pluginsPage(to => show(to)),
      cmds: () => cmdGroupsPage(), sshkeys: () => sshKeysPage(), ipam: () => ipamSettingsPage(() => show('ipam'), () => m.close()),
      data: pageData, sync: () => syncPage(to => show(to || 'sync'))}[p]());
    body.scrollTop = keep;
  }
  const m = openModal({title: 'Einstellungen', cls: 'wide', body: root, onClose});
  m.box.querySelector('.mbody').style.padding = '0';
  show(page);
  if (editTheme) themeEditor(editTheme === 'new' ? null : editTheme);

  // ----- Darstellung -----
  function pageLook() {
    const themeSel = h('select', {onchange: () => { setSetting('theme', themeSel.value); applyTheme(); }});
    const suffix = {system: '', light: ' · hell', dark: ' · dunkel', custom: ' · eigenes'};
    for (const [k, t] of orderedThemes()) themeSel.append(h('option', {value: k, selected: k === (S.settings.theme || 'system')}, t.name + suffix[themeGroup(k, t)]));
    const own = [h('div', {class: 'row clickable', onclick: () => themeEditor(null)}, ico('plus'), h('div', {class: 'label'}, h('div', {class: 't'}, 'Neues Theme erstellen …'), h('div', {class: 's'}, 'Farben im Editor mit Live-Vorschau wählen')), ico('next'))];
    for (const [k, t] of orderedThemes().filter(([k]) => k.startsWith('custom:'))) {
      own.push(row(t.name, t.dark ? 'dunkel' : 'hell',
        h('span', {style: {width: '18px', height: '18px', borderRadius: '50%', border: '1px solid var(--border)', background: `linear-gradient(135deg, ${t.bg} 50%, ${t.accent || t.fg} 50%)`}}),
        h('button', {class: 'icon', title: 'Bearbeiten', onclick: () => themeEditor(k)}, ico('edit')),
        h('button', {class: 'icon', title: 'Löschen', onclick: () => deleteTheme(k)}, ico('trash'))));
      own[own.length - 1].prepend(own[own.length - 1].lastChild.previousSibling.previousSibling);
    }
    const width = h('input', {type: 'number', min: 200, max: 700, step: 10, value: S.settings.sidebarWidth || 300, style: {maxWidth: '100px'},
      onchange: () => { App.setSidebarWidth(+width.value); }});
    const ms = (key, def, min, max, step) => {
      const inp = h('input', {type: 'number', min, max, step, value: S.settings[key] ?? def, style: {maxWidth: '100px'},
        onchange: () => { const v = Math.max(min, Math.min(max, Math.round(+inp.value || 0))); inp.value = v; setSetting(key, v); App.applyLayout(); }});
      return h('span', {style: {display: 'inline-flex', alignItems: 'center', gap: '6px'}}, inp, h('span', {class: 'dim small'}, 'ms'));
    };
    const autoRows = [
      row('Einblenden nach', 'Wie lange die Maus am linken Rand verweilen muss · 0 = sofort', ms('sidebarShowDelay', 0, 0, 3000, 50)),
      row('Ausblenden nach', 'Wie lange die Leiste nach dem Verlassen noch sichtbar bleibt', ms('sidebarHideDelay', 300, 0, 10000, 100)),
      row('Dauer der Animation', 'Ein- und Ausfahren · 0 = ohne Animation', ms('sidebarAnimation', 240, 0, 1000, 20))];
    const syncAuto = () => autoRows.forEach(r => r.classList.toggle('disabled', !S.settings.autohide));
    syncAuto();
    const fontFam = h('input', {value: S.settings.terminalFontFamily || 'monospace', onchange: () => { setSetting('terminalFontFamily', fontFam.value || 'monospace'); App.applyTermPrefs(); }});
    const fontSize = h('input', {type: 'number', min: 6, max: 40, value: S.settings.terminalFontSize || 14, style: {maxWidth: '90px'}, onchange: () => { setSetting('terminalFontSize', +fontSize.value || 14); App.applyTermPrefs(); }});
    const lineH = h('input', {type: 'number', min: 1, max: 2, step: 0.05, value: S.settings.terminalLineHeight || 1, style: {maxWidth: '90px'}, onchange: () => { setSetting('terminalLineHeight', Math.max(1, Math.min(2, +lineH.value || 1))); App.applyTermPrefs(); }});
    const scroll = h('input', {type: 'number', min: 1000, max: 500000, step: 1000, value: S.settings.scrollback || 10000, style: {maxWidth: '120px'}, onchange: () => { setSetting('scrollback', +scroll.value || 10000); App.applyTermPrefs(); }});
    return h('div', {},
      group('Aussehen', null, row('Theme', 'Farben für Oberfläche und Terminal', themeSel)),
      group('Eigene Themes', null, ...own),
      group('Seitenleiste', null,
        // Ausblenden folgt der Maus am Fensterrand – auf Tablets nicht sinnvoll
        isMobile() ? null : row('Automatisch ausblenden', 'Erscheint, wenn die Maus an den linken Fensterrand fährt', switchEl(!!S.settings.autohide, v => { setSetting('autohide', v); App.applyLayout(); syncAuto(); })),
        ...(isMobile() ? [] : autoRows),
        row('Breite', 'In Pixeln – auch durch Ziehen am rechten Rand der Leiste', width)),
      group('Terminal', 'Standard für alle SSH-Verbindungen, gilt sofort auch für offene Tabs. Einzelne Verbindungen können Farben, Schrift und Cursor abweichend festlegen (Verbindung bearbeiten › Terminal).',
        row('Schriftart', 'Name der Schrift, z. B. „Source Code Pro“ oder „monospace“', fontFam),
        row('Schriftgröße', null, fontSize),
        row('Zeilenhöhe', '1 = eng, 1.2 = etwas luftiger', lineH),
        row('Cursor', null, selectEl(TERM_CURSORS, S.settings.terminalCursor || 'block', v => { setSetting('terminalCursor', v); App.applyTermPrefs(); })),
        row('Cursor blinkt', null, switchEl(S.settings.terminalBlink !== false, v => { setSetting('terminalBlink', v); App.applyTermPrefs(); })),
        row('Verlauf (Scrollback)', 'Wie viele Zeilen man im Terminal zurückscrollen kann', scroll),
        row('Markierten Text sofort kopieren', 'Wie in PuTTY: Markieren genügt, ohne Strg+C. Kopieren geht sonst mit Strg+C (bei Markierung), Strg+Umschalt+C oder per Rechtsklick.',
          switchEl(!!S.settings.copyOnSelect, v => setSetting('copyOnSelect', v)))));
  }
  async function deleteTheme(key) {
    const t = allThemes()[key];
    if (!await confirmBox(`„${t.name}“ löschen?`, 'Das Theme wird endgültig entfernt.', 'Löschen', true)) return;
    await invoke('theme_delete', {stem: key.slice(7)});
    S.customThemes = await invoke('custom_themes');
    if (S.settings.theme === key) { setSetting('theme', 'system'); }
    applyTheme(); show('look'); toast(`Theme „${t.name}“ gelöscht`);
  }
  function themeEditor(key) {
    const editing = !!key;
    const st = fullTheme(editing ? allThemes()[key] : allThemes()[S.settings.theme || 'system']);
    if (!editing) { const names = new Set(Object.values(allThemes()).map(t => t.name)); let n = 2; st.name = 'Mein Theme'; while (names.has(st.name)) st.name = `Mein Theme ${n++}`; }
    const nameIn = h('input', {value: st.name});
    const pv = h('div', {class: 'tp'});
    function preview() {
      const accFg = st.dark ? st.bg : '#ffffff';
      const span = (i, txt, bold) => `<span style="color:${cssColor(st.palette[i])};${bold ? 'font-weight:bold' : ''}">${txt}</span>`;
      clear(pv).append(
        h('div', {class: 'tps', style: {background: st.sidebar, color: st.fg}}, h('b', {}, 'Verbindungen'),
          h('div', {class: 'tpc', style: {background: st.card, marginTop: '6px'}}, 'Server 1'), h('div', {style: {padding: '4px 10px'}}, 'Server 2')),
        h('div', {class: 'tpm', style: {background: st.bg, color: st.fg}},
          h('div', {style: {display: 'flex', gap: '8px'}}, h('div', {class: 'tpc', style: {background: st.card, flex: 1}}, 'Server 1'), h('div', {class: 'tpa', style: {background: st.accent, color: accFg}}, 'Verbinden')),
          h('pre', {style: {background: st.bg, color: st.fg}, html:
            `${span(10, 'test@server', 1)}:${span(12, '~', 1)}$ ls --color\n${span(12, 'Ordner', 1)}  ${span(10, 'skript.sh', 1)}  datei.txt  ${span(14, 'link', 1)}  ${span(1, 'fehler.log')}\n` +
            st.palette.slice(0, 8).map(c => `<span style="background:${cssColor(c)}">   </span>`).join('') + '  normal\n' +
            st.palette.slice(8).map(c => `<span style="background:${cssColor(c)}">   </span>`).join('') + '  hell\n' +
            `${span(10, 'test@server', 1)}:${span(12, '~', 1)}$ <span style="background:${cssColor(st.cursor)}"> </span>`})));
    }
    const colorInputs = {}, palInputs = [];
    const dark = switchEl(st.dark, v => { st.dark = v; preview(); });
    const colorRows = THEME_FIELDS.map(([f, l]) => {
      const inp = h('input', {type: 'color', value: st[f], oninput: () => { st[f] = inp.value; preview(); }});
      colorInputs[f] = inp; return row(l, null, inp);
    });
    const pal = h('div', {class: 'pal'});
    st.palette.forEach((c, i) => {
      const inp = h('input', {type: 'color', value: c, title: (i >= 8 ? 'Hell ' : '') + PALETTE_NAMES[i % 8], oninput: () => { st.palette[i] = inp.value; preview(); }});
      palInputs.push(inp); pal.append(inp);
    });
    PALETTE_NAMES.forEach(n => pal.append(h('div', {class: 'cap'}, n)));
    let baseRow = null;
    if (!editing) {
      const sel = h('select', {onchange: () => {
        const f = fullTheme(allThemes()[sel.value]);
        THEME_FIELDS.forEach(([k]) => { st[k] = f[k]; colorInputs[k].value = f[k]; });
        st.palette = [...f.palette]; palInputs.forEach((p, i) => { p.value = st.palette[i]; });
        st.dark = f.dark; dark.querySelector('input').checked = f.dark; preview();
      }});
      for (const [k, t] of orderedThemes()) sel.append(h('option', {value: k, selected: k === (S.settings.theme || 'system')}, t.name));
      baseRow = row('Farben übernehmen von', 'Als Ausgangspunkt – danach frei änderbar', sel);
    }
    const editorBody = h('div', {},
      group('Vorschau', null, h('div', {class: 'row stack'}, pv)),
      group('Allgemein', null, row('Name', null, nameIn), row('Dunkles Theme', 'Bestimmt u. a. die Schriftfarbe auf Akzentflächen', dark), baseRow),
      group('Farben', null, ...colorRows),
      group('Terminalfarben', 'Obere Reihe normal, untere Reihe hell', h('div', {class: 'row stack'}, pal)));
    preview();
    openModal({title: editing ? 'Theme bearbeiten' : 'Neues Theme', cls: 'wide', body: editorBody, buttons: [{label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', action: async () => {
      const name = nameIn.value.trim();
      if (!name) { nameIn.classList.add('error'); toast('Bitte einen Namen eingeben'); return false; }
      const theme = {name, dark: st.dark};
      THEME_FIELDS.forEach(([k]) => { theme[k] = st[k]; });
      theme.palette = [...st.palette];
      const newKey = await invoke('theme_save', {stem: editing ? key.slice(7) : null, theme});
      S.customThemes = await invoke('custom_themes');
      setSetting('theme', newKey); applyTheme(); show('look');
      toast(`Theme „${name}“ gespeichert und aktiviert`);
    }}]});
  }

  // ----- Verbindungen -----
  function pageConns() {
    return h('div', {},
      group('SSH', null,
        row('SFTP-Dateibereich neben dem Terminal', 'Standard für alle SSH-Verbindungen (einzelne Verbindungen können „immer“ oder „nie“ festlegen). Wirkt sofort, auch auf offene SSH-Tabs.',
          switchEl(S.settings.sftpWithSsh !== false, v => { setSetting('sftpWithSsh', v); for (const t of Tabs.list) if (t.setFiles) t.setFiles(t.wantsFiles()); })),
        // iPadOS/Android: kein SSH-Agent auf dem Gerät
        isMobile() ? null : row('Standard-SSH-Agent', 'Für Verbindungen ohne eigenen Schlüssel',
          selectEl([['system', S.platform === 'windows' ? 'System (OpenSSH-Agent)' : 'System ($SSH_AUTH_SOCK)'], ['bitwarden', 'Bitwarden']], S.settings.sshAgent || 'system', v => setSetting('sshAgent', v)))),
      group('RDP und VNC', isMobile() ? null : 'Beim Programmstart immer: im Tab, ohne Vollbild. Änderungen hier gelten bis zum Beenden.',
        // iPadOS/Android: immer im Tab (externe Programme gibt es dort nicht)
        isMobile() ? null : row('RDP im Tab anzeigen', 'Eingebaut – kein guacd oder Docker nötig', switchEl(S.settings.rdpEmbedded !== false, v => setSetting('rdpEmbedded', v))),
        isMobile() ? null : row('VNC im Tab anzeigen', 'Eingebaut – kein guacd oder Docker nötig', switchEl(S.settings.vncEmbedded !== false, v => setSetting('vncEmbedded', v))),
        row('RDP-Darstellung', '„Schnell“ lässt Hintergrundbild, Animationen und Fensterinhalt beim Ziehen weg – deutlich flüssiger. Gilt ab der nächsten Verbindung.',
          selectEl([['fast', 'Schnell'], ['full', 'Vollständig']], S.settings.rdpQuality || 'fast', v => setSetting('rdpQuality', v))),
        row('RDP/VNC im Vollbild öffnen', 'Verlassen mit Strg+Alt+Enter', switchEl(!!S.settings.rdpFullscreen, v => setSetting('rdpFullscreen', v)))));
  }

  // ----- Zugangsdaten -----
  function pageCreds() {
    const wrap = h('div');
    async function render() {
      S.vault = await invoke('vault_status');
      updateVaultButton();
      const v = S.vault;
      const storeSel = selectEl([['keyring', storeName()], ['vault', 'Eigener Tresor (verschlüsselte Datei)']],
        v.backend, async want => { const ok = await switchStore(want === 'vault'); if (!ok) storeSel.value = S.vault.backend; render(); });
      const lockBtn = h('button', {onclick: async () => {
        if (v.unlocked) { S.vault = await invoke('vault_lock'); updateVaultButton(); } else await unlockVault();
        render();
      }}, v.unlocked ? 'Sperren' : 'Entsperren');
      const autolock = h('input', {type: 'number', min: 0, max: 240, step: 5, value: S.settings.vaultAutoLock ?? 15, style: {maxWidth: '90px'},
        onchange: () => setSetting('vaultAutoLock', +autolock.value)});
      const needFile = el => { if (!v.exists) el.classList.add('disabled'); return el; };
      clear(wrap).append(
        group('Speicherort', 'Passwörter und eingebettete SSH-Schlüssel stehen nie in connections.json. Beim Wechsel werden vorhandene Einträge mitgenommen.',
          row('Zugangsdaten speichern in', null, storeSel)),
        group('Tresor', `AES-256-GCM-verschlüsselt, Schlüssel per scrypt aus dem Masterpasswort. Datei: ${v.file}`,
          row('Status', !v.exists ? 'Noch kein Tresor angelegt' : v.unlocked ? `Entsperrt · ${v.count} Einträge` : 'Gesperrt', v.exists ? lockBtn : null),
          needFile(h('div', {class: 'row clickable', onclick: changePw}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Masterpasswort ändern …')), ico('next'))),
          row('Automatisch sperren nach', 'Minuten ohne Zugriff · 0 = nie', autolock),
          needFile(h('div', {class: 'row clickable', onclick: exportVault}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Tresor exportieren …'), h('div', {class: 's'}, 'Bleibt mit dem Masterpasswort verschlüsselt')), ico('save'))),
          needFile(h('div', {class: 'row clickable', onclick: importVault}, h('div', {class: 'label'}, h('div', {class: 't'}, 'Tresor importieren …'), h('div', {class: 's'}, 'Einträge einer .vmvault-Datei übernehmen')), ico('upload')))),
        h('div', {class: 'group'}, h('h3', {}, 'Bitwarden'), h('p', {class: 'desc'},
          'Bitwarden wird als SSH-Agent genutzt: private Schlüssel bleiben im Bitwarden-Tresor, C-Connect sieht sie nie. ' +
          'Einstellbar je Verbindung oder als Standard unter „Verbindungen“. ' + (S.bitwarden ? 'Der Bitwarden-Agent wurde gefunden.' : 'Der Bitwarden-Agent wurde nicht gefunden (Bitwarden-Desktop → Einstellungen → „SSH-Agent aktivieren“).'))));
    }
    async function switchStore(toVault) {
      let password = null;
      if (toVault && !S.vault.exists) {
        const pair = pwPair();
        password = await new Promise(res => openModal({title: 'Tresor anlegen', alert: true, onClose: r => res(r || null),
          body: h('div', {}, h('p', {}, 'Wähle ein Masterpasswort. Ohne dieses Passwort lassen sich die Zugangsdaten nicht wiederherstellen – bitte gut merken.'), pair.el),
          buttons: [{label: 'Abbrechen', value: null}, {label: 'Übernehmen', kind: 'suggested', default: true, action: () => {
            if (pair.a.value.length < 8) { toast('Das Masterpasswort muss mindestens 8 Zeichen lang sein.'); return false; }
            if (pair.a.value !== pair.b.value) { toast('Die beiden Eingaben stimmen nicht überein.'); return false; }
            return pair.a.value;
          }}]}));
        if (!password) return false;
      }
      try {
        const n = await withUnlock(() => invoke('store_switch', {toVault, data: S.data, password}));
        setSetting('secretStore', toVault ? 'vault' : 'keyring');
        toast(toVault ? `Tresor aktiv – ${n} Einträge übernommen` : `${n} Einträge in den Systemspeicher verschoben. Die Tresordatei bleibt erhalten.`);
        return true;
      } catch (e) { alertBox('Wechsel fehlgeschlagen', String(e)); return false; }
    }
    async function changePw() {
      if (!S.vault.unlocked && !await unlockVault()) return;
      const old = h('input', {type: 'password', placeholder: 'Bisheriges Masterpasswort'});
      const pair = pwPair();
      openModal({title: 'Masterpasswort ändern', alert: true, body: h('div', {style: {display: 'grid', gap: '8px'}}, h('p', {}, 'Der Tresor wird mit dem neuen Passwort neu verschlüsselt.'), old, pair.el),
        buttons: [{label: 'Abbrechen'}, {label: 'Übernehmen', kind: 'suggested', default: true, action: async () => {
          if (pair.a.value.length < 8) { toast('Mindestens 8 Zeichen'); return false; }
          if (pair.a.value !== pair.b.value) { toast('Die beiden Eingaben stimmen nicht überein.'); return false; }
          try { await invoke('vault_change_password', {old: old.value, new: pair.a.value}); toast('Masterpasswort geändert'); }
          catch (e) { toast(String(e)); return false; }
        }}]});
    }
    async function exportVault() {
      const f = await dlg.save({defaultPath: `c-connect-tresor-${new Date().toISOString().slice(0, 10)}.vmvault`});
      if (!f) return;
      try { await invoke('vault_export', {path: f}); toast('Tresor exportiert – weiterhin mit dem Masterpasswort verschlüsselt'); }
      catch (e) { alertBox('Export fehlgeschlagen', String(e)); }
    }
    async function importVault() {
      if (!S.vault.unlocked && !await unlockVault()) return;
      const f = await dlg.open({multiple: false, filters: [{name: 'Tresor (.vmvault)', extensions: ['vmvault']}]});
      if (!f) return;
      for (;;) {
        const pw = await promptBox('Tresor importieren', `Masterpasswort der Datei eingeben. Die Einträge werden in deinen Tresor übernommen.`, {password: true, okLabel: 'Importieren'});
        if (pw === null) return;
        try { const n = await invoke('vault_import', {path: f, password: pw}); toast(`${n} Einträge importiert`); render(); return; }
        catch (e) { toast(String(e)); }
      }
    }
    render();
    return wrap;
  }

  // ----- Daten -----
  function pageData() {
    const link = (t, s, icon, fn) => h('div', {class: 'row clickable', onclick: fn}, h('div', {class: 'label'}, h('div', {class: 't'}, t), s ? h('div', {class: 's'}, s) : null), ico(icon));
    return h('div', {}, group('Konfiguration', `Gespeichert in ${S.configDir}. Passwörter liegen im Systemspeicher bzw. im Tresor (siehe „Zugangsdaten“).`,
      link('Konfiguration importieren …', '.vmexport oder Verbindungs-JSON', 'upload', () => { m.close(); importConfig(); }),
      link('Konfiguration exportieren …', 'Als .vmexport, mit der Windows/Mac-Version austauschbar', 'save', () => { m.close(); exportConfig(); }),
      link('Nur Verbindungen als JSON exportieren …', null, 'save', () => { m.close(); exportJson(); }),
      isMobile() ? null : link('Konfigurationsordner öffnen', null, 'files', () => invoke('open_path', {path: S.configDir}).catch(e => toast(String(e))))));
  }
}
