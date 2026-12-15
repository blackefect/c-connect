'use strict';
// Befehlsgruppen: vorkonfigurierte Befehle für SSH-Tabs.
// Befehlsmenü in der Kopfleiste: „System aktualisieren“ und alle Befehle der Gruppen, die der
// Verbindung (oder einem Ordner darüber) zugewiesen sind. Verwaltet in Einstellungen › Befehle.
//   S.data.cmdGroups = [{id, name, update?: <Befehls-ID>, commands: [{id, name, cmd, confirm?}]}]
//   an Verbindung oder Ordner: cmdGroups = [Gruppen-IDs]; Verbindungen erben die Gruppen
//   aller übergeordneten Ordner (zusätzlich zu den eigenen)
// Liegt in S.data (wandert mit Sync-Datei und Export).

// Ohne eigenen Update-Befehl: Paketverwaltung erkennen. Läuft in sh, damit die Login-Shell
// (bash, zsh, fish …) egal ist; innerhalb der einfachen Anführungszeichen keine weiteren.
const AUTO_UPDATE = "sh -c 'if [ \"$(id -u)\" -eq 0 ]; then S=; else S=sudo; fi; " +
  'if command -v apt-get >/dev/null 2>&1; then $S apt-get update && $S apt-get -y full-upgrade; ' +
  'elif command -v dnf >/dev/null 2>&1; then $S dnf -y upgrade; ' +
  'elif command -v yum >/dev/null 2>&1; then $S yum -y update; ' +
  'elif command -v pacman >/dev/null 2>&1; then $S pacman -Syu --noconfirm; ' +
  'elif command -v zypper >/dev/null 2>&1; then $S zypper refresh && $S zypper -n update; ' +
  'elif command -v apk >/dev/null 2>&1; then $S apk update && $S apk upgrade; ' +
  'elif command -v brew >/dev/null 2>&1; then brew update && brew upgrade; ' +
  "else echo \"Keine bekannte Paketverwaltung gefunden.\"; fi'";

// Vorlagen für den Verwaltungsdialog (werden als neue Gruppe kopiert)
const CMD_TEMPLATES = [
  {name: 'Debian / Ubuntu', update: 0, commands: [
    ['System aktualisieren', 'sudo apt update && sudo apt full-upgrade -y'],
    ['Nicht mehr benötigte Pakete entfernen', 'sudo apt autoremove -y && sudo apt clean'],
    ['Neustart nötig?', '[ -f /var/run/reboot-required ] && cat /var/run/reboot-required* || echo "Kein Neustart nötig."'],
    ['Aktualisierbare Pakete anzeigen', 'apt list --upgradable']]},
  {name: 'Fedora / RHEL', update: 0, commands: [
    ['System aktualisieren', 'sudo dnf upgrade -y'],
    ['Nicht mehr benötigte Pakete entfernen', 'sudo dnf autoremove -y'],
    ['Neustart nötig?', 'sudo dnf needs-restarting -r']]},
  {name: 'Arch / Manjaro', update: 0, commands: [
    ['System aktualisieren', 'sudo pacman -Syu --noconfirm'],
    ['Verwaiste Pakete anzeigen', 'pacman -Qdt']]},
  {name: 'openSUSE', update: 0, commands: [
    ['System aktualisieren', 'sudo zypper refresh && sudo zypper -n update']]},
  {name: 'Alpine', update: 0, commands: [
    ['System aktualisieren', 'apk update && apk upgrade']]},
  {name: 'Docker', commands: [
    ['Laufende Container', 'docker ps'],
    ['Compose: Images holen und neu starten', 'docker compose pull && docker compose up -d'],
    ['Aufräumen (ungenutzte Images, Netze)', 'docker system prune -f', true]]},
  {name: 'Systemzustand', commands: [
    ['Speicherplatz', 'df -h'],
    ['Laufzeit und Last', 'uptime'],
    ['Dienste mit Fehlern', 'systemctl --failed'],
    ['Neu starten', 'sudo reboot', true]]},
];

function cmdGroups() { return (S.data && S.data.cmdGroups) || []; }
function cmdGroupById(id) { return cmdGroups().find(g => g.id === id) || null; }
// von Ordnern geerbte Gruppen: Map Gruppen-ID → nächster Ordner, der sie zuweist.
// node = Eintrag im Baum, oder parent = Ordner, in dem ein neuer Eintrag entsteht
function cmdInherited(node, parent) {
  const folders = parent ? (parent === S.data ? [] : [parent, ...ancestors(parent)]) : node ? ancestors(node) : [];
  const out = new Map();
  for (const f of folders) for (const id of f.cmdGroups || []) if (!out.has(id)) out.set(id, f);
  return out;
}
// wirksame Gruppen (eigene + geerbte, in der Reihenfolge der Verwaltung); gespeicherter Stand aus dem Baum
function cmdGroupsOf(conn) {
  if (!conn) return [];
  const cur = (conn.id && findNode(conn.id) || {}).node || conn;
  const ids = new Set([...(cur.cmdGroups || []), ...cmdInherited(cur).keys()]);
  return cmdGroups().filter(g => ids.has(g.id));
}
// Befehl für „System aktualisieren“: der erste als Update markierte Befehl einer zugewiesenen Gruppe, sonst Erkennung
function updateCommandOf(conn) {
  for (const g of cmdGroupsOf(conn)) {
    const c = g.update && (g.commands || []).find(x => x.id === g.update);
    if (c && c.cmd.trim()) return {name: c.name || 'System aktualisieren', cmd: c.cmd, confirm: !!c.confirm, group: g.name};
  }
  return {name: 'System aktualisieren', cmd: AUTO_UPDATE, confirm: false, group: null, auto: true};
}
// Tabs für mehrere Hosts gleichzeitig: bei eingeschalteter Mehrfacheingabe alle angehakten, sonst nur dieser
function cmdTargets(tab) {
  if (Broadcast.enabled && tab.bcMember) {
    const all = Broadcast.members().filter(t => t.running);
    if (!all.includes(tab) && tab.running) all.unshift(tab);
    return all;
  }
  return tab.running ? [tab] : [];
}
function cmdSend(tab, cmd) {
  const text = cmd.replace(/\r\n?/g, '\n').replace(/\n+$/, '').replace(/\n/g, '\r') + '\r';
  invoke('ssh_input', {tab: tab.id, data: text});
}

const Commands = {
  available(tab) { return !!tab && tab.kind === 'ssh' && !(tab.local && S.platform === 'windows'); },
  // System aktualisieren (jeder Host mit seinem eigenen Befehl)
  async update(tab = Tabs.active) {
    if (!this.available(tab)) return;
    const targets = cmdTargets(tab);
    if (!targets.length) { toast('Die Sitzung ist nicht verbunden.'); return; }
    const plan = targets.map(t => ({t, c: updateCommandOf(t.conn)}));
    if (targets.length > 1) {
      if (!await confirmBox(`${targets.length} Systeme aktualisieren?`,
        'Die Mehrfacheingabe ist an. In jedem angehakten Tab läuft der Update-Befehl seiner Verbindung:\n\n' +
        plan.map(({t, c}) => `• ${t.title}: ${c.auto ? 'automatisch erkannt' : c.name + ' (' + c.group + ')'}`).join('\n'), 'Aktualisieren')) return;
    } else if (plan[0].c.confirm && !await confirmBox(`${plan[0].c.name}?`, `Auf „${tab.title}“ wird ausgeführt:\n\n${plan[0].c.cmd}`, 'Ausführen')) return;
    for (const {t, c} of plan) cmdSend(t, c.cmd);
    tab.term.focus();
  },
  async run(tab, c) {
    const targets = cmdTargets(tab);
    if (!targets.length) { toast('Die Sitzung ist nicht verbunden.'); return; }
    if (targets.length > 1) {
      if (!await confirmBox(`„${c.name}“ in ${targets.length} Tabs ausführen?`,
        `Die Mehrfacheingabe ist an. Ausgeführt wird in: ${targets.map(t => t.title).join(', ')}\n\n${c.cmd}`, 'Ausführen')) return;
    } else if (c.confirm && !await confirmBox(`${c.name}?`, `Auf „${tab.title}“ wird ausgeführt:\n\n${c.cmd}`, 'Ausführen')) return;
    for (const t of targets) cmdSend(t, c.cmd);
    tab.term.focus();
  },
  menu(anchor, tab = Tabs.active) {
    if (!this.available(tab)) return;
    const up = updateCommandOf(tab.conn), groups = cmdGroupsOf(tab.conn);
    const items = [{label: up.auto ? 'System aktualisieren (automatisch erkannt)' : `${up.name} (${up.group})`, icon: 'sysupdate', action: () => this.update(tab)}];
    for (const g of groups) {
      const cmds = (g.commands || []).filter(c => c.cmd.trim());
      if (!cmds.length) continue;
      items.push('-', {header: g.name});
      for (const c of cmds) items.push({label: c.name || c.cmd, icon: 'play', action: () => this.run(tab, c)});
    }
    items.push('-');
    if (!groups.length) items.push({header: 'Dieser Verbindung ist keine Befehlsgruppe zugewiesen.'});
    if (!tab.conn.adhoc && findNode(tab.conn.id)) items.push({label: 'Befehlsgruppen zuweisen …', icon: 'edit', action: () => assignGroupsDialog(tab.conn)});
    items.push({label: 'Befehlsgruppen verwalten …', icon: 'gear', action: () => openPreferences('cmds')});
    popupMenu(anchor, items);
  },
  refreshButtons() {
    const t = Tabs.active, on = this.available(t);
    $('#cmd-btn').classList.toggle('hidden', !on);
    if (on) $('#cmd-btn').title = 'Befehle: System aktualisieren und Befehle der zugewiesenen Gruppen' +
      (Broadcast.enabled && t.bcMember ? '\nMehrfacheingabe an: in allen angehakten Tabs' : '');
  },
};

// Ordner und Verbindungen (SSH, lokale Shell), denen man Gruppen zuweisen kann – in Baumreihenfolge,
// mit Ordnerpfad, Tiefe und den Ordnern darüber (nächster zuerst). Leere Ordner ohne passende Verbindung fallen weg.
function cmdHosts() {
  const out = [];
  const rec = (folder, path, anc, depth) => {
    let any = false;
    for (const c of folder.children || []) {
      if (c.type === 'folder') {
        const entry = {node: c, folder: true, path: path.join(' › '), anc, depth};
        const at = out.length;
        out.push(entry);
        if (rec(c, [...path, c.name], [c, ...anc], depth + 1)) any = true; else out.splice(at, 1);
      } else if (c.type === 'ssh' || c.type === 'shell') { out.push({node: c, folder: false, path: path.join(' › '), anc, depth}); any = true; }
    }
    return any;
  };
  rec(S.data, [], [], 0);
  return out;
}

// Auswahl der Gruppen für eine Verbindung – im Verbindungsdialog (eingebettet) und aus dem Menü
// inheritedFn liefert cmdInherited(…) (neu berechnet, falls die Verwaltung Ordner geändert hat)
function cmdGroupPicker(selected, inheritedFn = () => new Map()) {
  const sel = new Set(selected || []);
  const wrap = h('div', {class: 'rows'});
  function render() {
    for (const id of [...sel]) if (!cmdGroupById(id)) sel.delete(id);
    clear(wrap);
    if (!cmdGroups().length) wrap.append(row('Noch keine Befehlsgruppen angelegt', 'Unter Einstellungen › Befehle anlegen, z. B. aus einer Vorlage.'));
    const inh = inheritedFn();
    for (const g of cmdGroups()) {
      const n = (g.commands || []).length, up = g.update && (g.commands || []).find(c => c.id === g.update);
      const from = inh.get(g.id);
      const sub = `${n} Befehl${n === 1 ? '' : 'e'}${up ? ' · Update: ' + (up.name || up.cmd) : ''}` + (from ? ` · geerbt von Ordner „${from.name}“` : '');
      // geerbt: immer an (ändern im Ordner); eine eigene Zuweisung zusätzlich ist unnötig und wird entfernt
      wrap.append(row(g.name || 'Ohne Namen', sub,
        from ? switchEl(true, () => {}, true) : switchEl(sel.has(g.id), v => { v ? sel.add(g.id) : sel.delete(g.id); })));
    }
  }
  render();
  return {el: wrap, render, values: () => { const inh = inheritedFn(); return cmdGroups().map(g => g.id).filter(id => sel.has(id) && !inh.has(id)); }, set(ids) { sel.clear(); for (const i of ids || []) sel.add(i); render(); }};
}

function assignGroupsDialog(conn) {
  const f = findNode(conn.id);
  if (!f) return;
  const node = f.node, picker = cmdGroupPicker(node.cmdGroups, () => cmdInherited(node));
  openModal({title: `Befehlsgruppen für „${node.name}“`, cls: 'mid',
    body: h('div', {}, group(null, 'Die Befehle dieser Gruppen erscheinen im SSH-Tab im Befehlsmenü. Gruppen eines Ordners gelten für alle Verbindungen darin. Ist in einer Gruppe ein Update-Befehl markiert, nutzt ihn „System aktualisieren“; sonst wird die Paketverwaltung erkannt.'),
      h('div', {class: 'group'}, h('div', {class: 'rows'}, picker.el))),
    buttons: [{label: 'Abbrechen'}, {label: 'Speichern', kind: 'suggested', default: true, action: async () => {
      const v = picker.values();
      if (v.length) node.cmdGroups = v; else delete node.cmdGroups;
      await saveData(); Commands.refreshButtons();
    }}]});
}

// ---------- Verwaltung der Befehlsgruppen (Einstellungen › Befehle) ----------
// Änderungen gelten sofort (wie die übrigen Einstellungsseiten); gespeichert wird kurz verzögert.
let cmdSaveT = null;
function cmdSaveSoon() {
  clearTimeout(cmdSaveT);
  cmdSaveT = setTimeout(() => { cmdSaveT = null; saveData(); }, 400);
}
function cmdGroupsPage(focusId = null) {
  // Arbeitsstand (darf leere Befehle enthalten, solange man tippt); Zuweisungen je Gruppe als Menge von Knoten
  const work = JSON.parse(JSON.stringify(cmdGroups()));
  const hosts = cmdHosts();
  const assigned = {};
  for (const g of work) assigned[g.id] = new Set(hosts.filter(x => (x.node.cmdGroups || []).includes(g.id)).map(x => x.node));
  // Verbindungen, für die die Gruppe gilt (direkt oder über einen Ordner)
  const viaFolder = (gid, x) => x.anc.find(f => assigned[gid].has(f)) || null;
  const effCount = gid => hosts.filter(x => !x.folder && (assigned[gid].has(x.node) || viaFolder(gid, x))).length;
  let cur = focusId && work.find(g => g.id === focusId) ? focusId : (work[0] && work[0].id);

  // Arbeitsstand in die Daten übernehmen: leere Befehle weglassen, Namen ergänzen, Zuweisungen setzen
  function commit() {
    const out = work.map(g => {
      const commands = (g.commands || []).filter(c => (c.cmd || '').trim())
        .map(c => Object.assign({}, c, {name: (c.name || '').trim() || c.cmd.trim().split('\n')[0]}));
      const o = {id: g.id, name: (g.name || '').trim() || 'Ohne Namen', commands};
      if (g.update && commands.some(c => c.id === g.update)) o.update = g.update;
      return o;
    });
    if (out.length) S.data.cmdGroups = out; else delete S.data.cmdGroups;
    // Reihenfolge wie in der Verwaltung; Zuweisungen gelöschter Gruppen fallen überall weg.
    // Eine eigene Zuweisung, die schon über einen Ordner gilt, ist doppelt und wird nicht gespeichert.
    const listed = new Map(hosts.map(x => [x.node, x]));
    walk(S.data, n => {
      const x = listed.get(n);
      if (!n.cmdGroups && !x) return;
      const v = x ? work.filter(g => assigned[g.id].has(n) && !viaFolder(g.id, x)).map(g => g.id)
        : n.cmdGroups.filter(id => work.some(g => g.id === id));
      if (v.length) n.cmdGroups = v; else delete n.cmdGroups;
    });
    cmdSaveSoon();
    Commands.refreshButtons();
  }

  const list = h('div', {class: 'cmd-list'});
  const pane = h('div', {class: 'cmd-pane'});
  const tplMenu = anchor => popupMenu(anchor, CMD_TEMPLATES.map(t => ({label: t.name, action: () => newGroup(t)})));
  const addBtn = h('button', {onclick: () => newGroup()}, ico('plus'), ' Neue Gruppe');
  const tplBtn = h('button', {onclick: () => tplMenu(tplBtn)}, ico('folderplus'), ' Aus Vorlage …');
  const root = h('div', {class: 'cmd-mgr'},
    h('div', {class: 'cmd-side'}, list, h('div', {class: 'cmd-side-btns'}, addBtn, tplBtn)), pane);

  function newGroup(tpl) {
    const g = {id: uid(), name: tpl ? tpl.name : 'Neue Gruppe', commands: []};
    if (tpl) {
      g.commands = tpl.commands.map(([name, cmd, confirm]) => Object.assign({id: uid(), name, cmd}, confirm ? {confirm: true} : {}));
      if (tpl.update !== undefined) g.update = g.commands[tpl.update].id;
    } else g.commands.push({id: uid(), name: '', cmd: ''});
    work.push(g); assigned[g.id] = new Set(); cur = g.id; render(); commit();
    setTimeout(() => { const n = pane.querySelector('input'); if (n) { n.focus(); n.select(); } }, 30);
  }
  function renderList() {
    clear(list);
    if (!work.length) list.append(h('div', {class: 'dim small', style: {padding: '10px'}}, 'Noch keine Gruppen'));
    for (const g of work) {
      const n = effCount(g.id), k = (g.commands || []).filter(c => (c.cmd || '').trim()).length;
      list.append(h('button', {class: 'cmd-item' + (g.id === cur ? ' active' : ''), onclick: () => { cur = g.id; render(); }},
        h('div', {class: 't'}, g.name || 'Ohne Namen'), h('div', {class: 's'}, `${k} Befehl${k === 1 ? '' : 'e'} · ${n} Host${n === 1 ? '' : 's'}`)));
    }
  }
  function renderPane() {
    clear(pane);
    const g = work.find(x => x.id === cur);
    if (!g) {
      pane.append(h('div', {class: 'status-page'}, h('h1', {}, 'Befehlsgruppen'),
        h('p', {}, 'Gruppen bündeln beliebig viele Befehle, z. B. für eine Distribution oder einen Dienst. Weise sie Hosts oder Ordnern zu – im SSH-Tab stehen die Befehle dann im Befehlsmenü (Knopf in der Kopfleiste) zur Auswahl.'),
        h('div', {class: 'btns'}, h('button', {class: 'big suggested', onclick: () => newGroup()}, 'Neue Gruppe'),
          h('button', {class: 'big', onclick: e => tplMenu(e.currentTarget)}, 'Aus Vorlage …'))));
      return;
    }
    const name = h('input', {value: g.name, placeholder: 'Name der Gruppe', oninput: () => { g.name = name.value; renderList(); commit(); }});
    const del = h('button', {class: 'icon', title: 'Gruppe löschen', onclick: async () => {
      if (!await confirmBox(`Gruppe „${g.name || 'Ohne Namen'}“ löschen?`, 'Die Befehle und die Zuweisungen zu Hosts und Ordnern werden entfernt.', 'Löschen', true)) return;
      work.splice(work.indexOf(g), 1); delete assigned[g.id]; cur = work[0] && work[0].id; render(); commit();
    }}, ico('trash'));
    const cmds = h('div', {class: 'rows'});
    const addCmd = () => {
      g.commands.push({id: uid(), name: '', cmd: ''}); renderCmds(); renderList();
      setTimeout(() => { const ins = cmds.querySelectorAll('.cmd-row input:not([type])'); if (ins.length) { ins[ins.length - 1].focus(); ins[ins.length - 1].scrollIntoView({block: 'nearest'}); } }, 20);
    };
    const renderCmds = () => {
      clear(cmds);
      g.commands.forEach((c, i) => {
        const nm = h('input', {value: c.name || '', placeholder: `Befehl ${i + 1}: Bezeichnung, z. B. „Dienste neu starten“`, oninput: () => { c.name = nm.value; commit(); }});
        const cmd = h('textarea', {class: 'mono', rows: Math.min(6, Math.max(1, (c.cmd || '').split('\n').length, Math.ceil((c.cmd || '').length / 75))), placeholder: 'Befehl, z. B. sudo systemctl restart nginx', spellcheck: false,
          oninput: () => { c.cmd = cmd.value; renderList(); commit(); }});
        cmd.value = c.cmd || '';
        const upd = h('input', {type: 'radio', name: 'cmd-up-' + g.id, checked: g.update === c.id, onchange: () => { g.update = c.id; commit(); }});
        const conf = h('input', {type: 'checkbox', checked: !!c.confirm, onchange: () => { if (conf.checked) c.confirm = true; else delete c.confirm; commit(); }});
        const move = (dir, icon, title) => h('button', {class: 'icon', title, disabled: !g.commands[i + dir], onclick: () => {
          [g.commands[i], g.commands[i + dir]] = [g.commands[i + dir], g.commands[i]]; renderCmds(); commit(); }}, ico(icon));
        cmds.append(h('div', {class: 'row stack cmd-row'},
          h('div', {class: 'cmd-head'}, nm, move(-1, 'up', 'Nach oben'), move(1, 'down', 'Nach unten'),
            h('button', {class: 'icon', title: 'Befehl entfernen', onclick: () => {
              g.commands.splice(i, 1); if (g.update === c.id) delete g.update; renderCmds(); renderList(); commit(); }}, ico('trash'))),
          cmd,
          h('div', {class: 'cmd-opts'},
            h('label', {class: 'check'}, upd, 'Update-Befehl (für „System aktualisieren“)'),
            h('label', {class: 'check'}, conf, 'Vor dem Ausführen nachfragen'))));
      });
      cmds.append(h('div', {class: 'row clickable', onclick: addCmd},
        ico('plus'), h('div', {class: 'label'}, h('div', {class: 't'}, 'Weiteren Befehl hinzufügen'))));
    };
    renderCmds();
    const noUpd = h('input', {type: 'radio', name: 'cmd-up-' + g.id, checked: !g.update, onchange: () => { delete g.update; commit(); }});

    // Ordner und Hosts zuweisen; ein Ordner gibt die Gruppe an alle Verbindungen darin weiter
    const match = x => { const q = filter.value.trim().toLowerCase(); return !q || `${x.node.name} ${x.node.host || ''} ${x.path}`.toLowerCase().includes(q); };
    const filter = h('input', {type: 'search', placeholder: 'Ordner und Hosts filtern …', oninput: () => renderHosts()});
    const hostRows = h('div', {class: 'cmd-hosts'});
    const renderHosts = () => {
      clear(hostRows);
      const shown = hosts.filter(match);
      if (!shown.length) hostRows.append(h('div', {class: 'dim small'}, hosts.length ? 'Keine Treffer' : 'Keine SSH-Verbindungen vorhanden'));
      for (const x of shown) {
        const via = viaFolder(g.id, x), own = assigned[g.id].has(x.node);
        const cb = h('input', {type: 'checkbox', checked: own || !!via, disabled: !!via && !own, onchange: () => {
          cb.checked ? assigned[g.id].add(x.node) : assigned[g.id].delete(x.node); renderHosts(); renderList(); commit(); }});
        const info = via ? `über Ordner „${via.name}“` : x.folder ? `Ordner · ${hosts.filter(y => !y.folder && y.anc.includes(x.node)).length} Verbindungen`
          : x.node.type === 'shell' ? 'lokale Shell' : x.node.host;
        hostRows.append(h('label', {class: 'check' + (x.folder ? ' folder' : ''), style: {paddingLeft: (filter.value.trim() ? 0 : x.depth * 18) + 'px'}},
          cb, x.folder ? ico('folder') : null, h('span', {class: 'n'}, x.node.name), h('span', {class: 'dim small'}, info)));
      }
    };
    renderHosts();
    const allBtn = (on, label) => h('button', {onclick: () => {
      for (const x of hosts) if (match(x)) on ? assigned[g.id].add(x.node) : assigned[g.id].delete(x.node);
      renderHosts(); renderList(); commit(); }}, label);

    pane.append(
      group(null, null, row('Name', null, name, del)),
      h('div', {class: 'group'},
        h('div', {class: 'cmd-ghead'}, h('h3', {}, 'Befehle'), h('button', {onclick: addCmd}, ico('plus'), ' Befehl hinzufügen')),
        h('p', {class: 'desc'}, 'Beliebig viele je Gruppe. Sie werden im Terminal so eingegeben, als hätte man sie getippt (sudo fragt dort nach dem Passwort); mehrere Zeilen laufen nacheinander. Ein Befehl kann der Update-Befehl für „System aktualisieren“ sein.'),
        cmds, h('div', {class: 'cmd-opts', style: {marginTop: '6px'}}, h('label', {class: 'check'}, noUpd, 'Kein Update-Befehl – „System aktualisieren“ erkennt die Paketverwaltung selbst'))),
      h('div', {class: 'group'}, h('h3', {}, 'Ordner und Hosts'),
        h('p', {class: 'desc'}, 'Wem diese Gruppe zugewiesen ist. Ein Ordner gibt sie an alle Verbindungen darin weiter, auch in Unterordnern und an später hinzugefügte. Auch im Dialog von Verbindung bzw. Ordner unter „Befehle“ einstellbar.'),
        h('div', {class: 'rows'}, h('div', {class: 'row'}, filter, allBtn(true, 'Alle'), allBtn(false, 'Keine')), h('div', {class: 'row stack'}, hostRows))));
  }
  function render() { renderList(); renderPane(); }
  render();
  return root;
}
