'use strict';
// Die Oberfläche arbeitet mit Namen und IDs. Der Rust-Kern übernimmt das
// Passwort erst beim Speichern direkt in den lokalen Zugang.
const Bitwarden = {
  current: null,
  call(action, data = {}) { return invoke('bitwarden', {action, data}); },
  close() { this.current?.close(); },

  open(pick = null) {
    if (isMobile()) return alertBox('Bitwarden', 'Die Bitwarden CLI benötigt ein Desktop-System.');
    if (this.current) return;
    let closed = false, busy = false, timer, entries = [];
    const panel = h('div');
    const status = h('p', {class: 'desc', role: 'status'});
    const body = h('div', {}, panel, status);
    const modal = this.current = openModal({title: pick ? 'Bitwarden · Login auswählen' : 'Bitwarden', cls: 'mid', body,
      buttons: [{label: 'Sperren und schließen'}],
      onClose: result => {
        closed = true; clearTimeout(timer); this.current = null;
        entries = []; clear(panel);
        if (result !== 'transfer') this.call('lock').catch(() => {});
      }});
    async function task(label, fn) {
      if (busy || closed) return;
      busy = true; panel.inert = true; status.textContent = label;
      try { await fn(); status.textContent = ''; }
      catch (e) { status.textContent = String(e); }
      finally { busy = false; panel.inert = false; }
    }
    const button = (text, fn, cls = '') => h('button', {class: cls, onclick: fn}, text);
    const search = h('input', {type: 'search', placeholder: 'Name oder Benutzer suchen', oninput: render});
    const results = h('div', {class: 'rows bw-results'});
    const count = h('p', {class: 'desc'});
    function render() {
      const q = search.value.trim().toLowerCase();
      const hits = entries.filter(i => [i.name,i.user].some(v => v?.toLowerCase().includes(q)));
      count.textContent = hits.length + ' von ' + entries.length + ' persönlichen Logins';
      clear(results);
      if (!hits.length) results.append(row('Keine Treffer', 'Suche ändern oder Tresor synchronisieren.'));
      for (const i of hits) {
        const use = button(pick ? 'Auswählen' : 'Übernehmen …', () => {
          if (pick) { pick(i); modal.close('transfer'); }
          else credentialDialog(null, {bitwarden: i});
        }, 'suggested');
        use.disabled = !i.hasPassword;
        if (!i.hasPassword) use.title = 'Kein Passwort hinterlegt';
        results.append(row((i.favorite ? '★ ' : '') + i.name, i.user || 'Ohne Benutzer',
          pick ? null : button('Bearbeiten', () => edit(i)),
          pick ? null : button('Papierkorb', async () => {
            if (!await confirmBox('In Bitwarden löschen?', '„' + i.name + '“ wird in den Bitwarden-Papierkorb verschoben. Lokale Kopien bleiben bestehen.', 'Verschieben', true)) return;
            task('Verschiebe …', async () => { await Bitwarden.call('trash', i); await load(); });
          }), use));
      }
    }
    async function load(sync = false) {
      const items = await Bitwarden.call(sync ? 'sync' : 'list');
      if (closed) return;
      entries = items.sort((a,b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'de'));
      render();
    }
    async function edit(i) {
      const name = h('input', {value: i?.name || ''});
      const user = h('input', {value: i?.user || ''});
      const pw = h('input', {type: 'password', autocomplete: 'new-password', placeholder: i ? 'Leer = unverändert' : 'Passwort'});
      const generate = button('Erzeugen', async () => {
        if (pw.value && !await confirmBox('Eingabe ersetzen?', 'Ein neues Passwort mit 24 Zeichen erzeugen?', 'Erzeugen')) return;
        try { pw.value = await Bitwarden.call('generate'); toast('Passwort erzeugt'); }
        catch (e) { alertBox('Bitwarden', String(e)); }
      });
      const ok = await new Promise(resolve => openModal({title: i ? 'Bitwarden · Login bearbeiten' : 'Bitwarden · Neuer Login',
        body: group(null, 'Speichert im persönlichen Bitwarden-Tresor. Lokale Kopien bleiben unverändert.',
          row('Name', null, name), row('Benutzer', null, user), row('Passwort', null, pw, generate)),
        buttons: [{label: 'Abbrechen'}, {label: 'In Bitwarden speichern', kind: 'suggested', action: () => {
          if (!name.value.trim() || (!i && !pw.value)) { toast('Name und Passwort erforderlich'); return false; }
          return true;
        }}], onClose: resolve}));
      if (!ok || closed) { pw.value = ''; return; }
      task('Speichere …', async () => {
        const request = Bitwarden.call(i ? 'edit' : 'create', {...i, name: name.value.trim(), user: user.value, password: pw.value});
        pw.value = ''; await request; toast('In Bitwarden gespeichert'); await load();
      });
    }
    function unlocked() {
      timer = setTimeout(() => { modal.close(); toast('Bitwarden gesperrt'); }, 300000);
      clear(panel).append(h('div', {class: 'bw-tools'}, search,
        button('Synchronisieren', () => task('Synchronisiere …', () => load(true))),
        pick ? null : button('Neuer Login', () => edit(), 'suggested')),
        count, results, h('p', {class: 'desc'}, 'Automatische Sperre nach 5 Minuten. Die Übernahme erstellt eine separate Kopie in C-Connect.'));
      setTimeout(() => search.focus(), 0);
    }
    const setup = () => task('Prüfe Bitwarden CLI …', async () => {
      clear(panel).append(group('Einrichtung', 'Die offizielle Bitwarden CLI (bw) installieren. Im Terminal „bw login --quiet“ ausführen und die Anmeldung einschließlich Zwei-Faktor-Bestätigung abschließen. Für EU-Konten vorher „bw config server https://vault.bitwarden.eu“ ausführen.',
        row('Anmeldung abgeschlossen?', null, button('Erneut prüfen', setup))));
      const info = await Bitwarden.call('status');
      if (closed) return;
      if (info.status === 'unauthenticated') {
        panel.append(h('p', {class: 'desc'}, 'Terminalbefehl für diesen Rechner\n"' + info.path + '" login --quiet'));
        return;
      }
      const password = h('input', {type: 'password', autocomplete: 'off', placeholder: 'Bitwarden-Master-Passwort'});
      const unlock = () => task('Entsperre …', async () => {
        const request = Bitwarden.call('unlock', {password: password.value});
        password.value = ''; await request;
        if (closed) return;
        unlocked(); await load();
      });
      password.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); unlock(); } };
      clear(panel).append(group(info.email || 'Bitwarden', (info.server || 'https://vault.bitwarden.com') +
        '\nEntsperren ersetzt vorherige CLI-Sitzungen. Beim Schließen verwirft C-Connect den Sitzungsschlüssel.',
        row('Master-Passwort', null, password), row('Persönlicher Tresor', null, button('Entsperren', unlock, 'suggested'))));
      setTimeout(() => password.focus(), 0);
    });
    setup();
  },
};
