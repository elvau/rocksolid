import { CLASSES as CLASS_KEYS, RESPONSES, applyOps } from './council.js';
import { SLOTS, applyEdits, assignRaids, kindOf, parse, raidDay } from './loot.js';
import { $, classColor, className, day, fillSelect, h, itemLink, pip, plural } from './ui.js';

const LC_SITE = 'https://rocksolid-byd.pages.dev'; // nur hier läuft der Server
const PAGE = 60;
const DRAFT = 'lc-entwurf';
const HOW = { lead: 'Lootmeister', roster: 'an den Spielern erkannt', only: 'einzige Raidgruppe an dem Tag', manual: 'vom LC festgelegt' };

let base; // Stand auf dem Server
let ops = []; // noch nicht gespeicherte Änderungen
let state; // base + ops
let awards = []; // alle Vergaben mit Korrekturen und Raid, auch ausgeblendete
let limit = PAGE;
let editing = null;

const teamName = (id) => state.raids.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';
const original = (id) => state.loot.find((entry) => entry.id === id) ?? state.edits.added[id];
const options = (list) => list.map(([value, label = value]) => h('option', { value }, label));

// Entwurf übersteht Neuladen und erneutes Anmelden.
function storeDraft() {
  try {
    if (ops.length) sessionStorage.setItem(DRAFT, JSON.stringify(ops));
    else sessionStorage.removeItem(DRAFT);
  } catch { /* zu groß oder gesperrt: dann eben ohne Entwurf */ }
}
function loadDraft() {
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT)) ?? [];
  } catch {
    return [];
  }
}

function recompute() {
  state = ops.length ? applyOps(base, ops, { by: '', at: '' }).state : base;
  const all = applyEdits(state.loot, state.edits, { keepHidden: true });
  // Ausgeblendetes zählt für die Raid-Erkennung nicht mit, so wie auf der Lootseite.
  const visible = assignRaids(all.filter((entry) => !entry.hidden), state.raids);
  const raidOf = new Map(visible.entries.map((entry) => [entry.id, entry.raid]));
  awards = all.map((entry) => ({ ...entry, raid: raidOf.get(entry.id) ?? '', foreign: !entry.hidden && !raidOf.has(entry.id) }));
  render(visible.groups);
}

function addOp(op) {
  const next = [...ops, op];
  const { summary } = applyOps(base, next, { by: '', at: '' }); // wirft bei ungültiger Eingabe
  ops = next;
  storeDraft();
  recompute();
  return summary.at(-1);
}

function render(groups) {
  const days = [...new Set(awards.map(raidDay))].sort().reverse();
  fillSelect('f-day', days.map((d) => [d, day(d)]));
  fillSelect('f-raid', [...state.raids.teams.map((team) => [team.id, team.name]), ['offen', 'Nicht zugeordnet']]);
  const list = (id, key) => $(id).replaceChildren(...options([...new Set(awards.map(key))].filter(Boolean).sort().map((v) => [v])));
  list('player-names', (e) => e.player);
  list('bosses', (e) => e.boss);
  list('instance-names', (e) => e.instance);
  renderAwards();
  renderTeams(state.raids.teams);
  renderGroups(groups);
  $('pending').hidden = !ops.length;
  $('pending-text').textContent = `${plural(ops.length, 'Änderung', 'Änderungen')} noch nicht gespeichert`;
}

function renderAwards() {
  const text = $('f-text').value.trim().toLocaleLowerCase('de');
  const show = {
    '': () => true, other: (e) => !e.hidden && kindOf(e) === 'other', edited: (e) => e.edited || e.manual, hidden: (e) => e.hidden || e.foreign,
  }[$('f-state').value];
  const list = awards.filter((entry) => show(entry) &&
    (!$('f-raid').value || entry.raid === ($('f-raid').value === 'offen' ? '' : $('f-raid').value)) &&
    (!$('f-day').value || raidDay(entry) === $('f-day').value) &&
    (!text || `${entry.player}\n${entry.item}\n${entry.boss}`.toLocaleLowerCase('de').includes(text)));

  $('count').textContent = plural(list.length, 'Vergabe', 'Vergaben');
  $('awards').replaceChildren(...list.slice(0, limit).map((entry) => {
    const before = original(entry.id);
    const was = (key) => (entry[key] !== before[key] ? h('span', { class: 'was' }, `vorher ${before[key]}`) : null);
    const meta = state.edits.awards[entry.id];
    const tag = entry.hidden ? 'ausgeblendet' : entry.foreign ? 'fremder Raid' : entry.manual ? 'nachgetragen' : entry.edited ? 'angepasst' : '';
    return h('li', { class: entry.hidden || entry.foreign ? 'is-hidden' : '' },
      h('small', { class: 'date' }, day(raidDay(entry), { day: '2-digit', month: '2-digit', year: '2-digit' })),
      h('div', {}, h('b', { style: classColor(entry.class) }, entry.player), was('player')),
      h('div', { class: 'item' }, itemLink(entry), h('small', {}, [entry.slot, entry.boss].filter(Boolean).join(' · '))),
      h('div', {}, h('span', { class: 'answer' }, pip(kindOf(entry)), entry.response), was('response')),
      h('div', {}, entry.hidden || entry.foreign ? '' : teamName(entry.raid),
        tag && h('span', { class: 'tag', title: meta?.by ? `${meta.by}, ${meta.at.replace('T', ' ')} UTC` : null }, tag)),
      h('button', { type: 'button', 'aria-label': `${entry.item} für ${entry.player} bearbeiten`, onclick: () => openEdit(entry) }, 'Bearbeiten'));
  }));
  $('more').hidden = list.length <= limit;
}

// Bearbeiten und Nachtragen
function openEdit(entry) {
  const manual = !entry || entry.manual;
  editing = entry ? { id: entry.id, manual } : { id: `m-${Date.now()}`, manual, isNew: true };
  const value = entry ?? {
    player: '', class: 'DRUID', response: 'Major Upgrade', slot: 'Kopf', date: $('f-day').value || (awards[0] ? raidDay(awards[0]) : ''),
    raid: $('f-raid').value, item: '', itemID: '', boss: '', instance: awards[0]?.instance ?? '',
  };
  const before = entry && original(entry.id);

  $('edit-title').textContent = entry ? entry.item : 'Vergabe nachtragen';
  $('edit-info').textContent = entry && !manual
    ? `${day(entry.date)}${entry.time ? `, ${entry.time} Uhr` : ''} · ${entry.boss} · im Addon: ${before.player}, ${before.response}` : '';
  $('manual-fields').hidden = !manual;
  $('hidden-row').hidden = manual;
  $('edit-reset').hidden = manual || !entry.edited;
  $('edit-delete').hidden = !manual || !entry;
  $('edit-msg').textContent = '';

  $('e-class').replaceChildren(...options(CLASS_KEYS.map((key) => [key, className(key)])));
  $('e-slot').replaceChildren(...options(SLOTS.map((slot) => [slot])));
  $('e-response').replaceChildren(...options([...new Set([...RESPONSES, before?.response, value.response].filter(Boolean))].map((r) => [r])));
  $('e-raid').replaceChildren(...options([...(manual ? [] : [['', 'Automatisch']]), ...state.raids.teams.map((team) => [team.id, team.name])]));
  for (const key of ['player', 'class', 'response', 'slot', 'item', 'itemID', 'date', 'boss', 'instance']) $(`e-${key}`).value = value[key] ?? '';
  $('e-raid').value = manual ? value.raid : (state.edits.awards[entry.id]?.raid ?? '');
  if ($('e-raid').selectedIndex < 0) $('e-raid').selectedIndex = 0;
  $('e-hidden').checked = Boolean(entry?.hidden);
  $('e-item').required = $('e-date').required = $('e-instance').required = manual;
  $('edit').showModal();
}

function finish(op) {
  try {
    addOp(op);
    $('edit').close();
  } catch (error) {
    $('edit-msg').textContent = error.message;
  }
}

$('e-player').addEventListener('change', () => {
  const known = awards.find((entry) => entry.player === $('e-player').value.trim());
  if (known) $('e-class').value = known.class;
});
$('edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = (key) => $(`e-${key}`).value.trim();
  const fields = Object.fromEntries(['player', 'class', 'response', 'slot'].map((key) => [key, value(key)]));
  if (editing.manual) {
    const more = Object.fromEntries(['item', 'itemID', 'date', 'boss', 'instance', 'raid'].map((key) => [key, value(key)]));
    finish({ type: 'add', id: editing.id, entry: { ...fields, ...more } });
  } else {
    finish({ type: 'award', id: editing.id, patch: { ...fields, ...(value('raid') && { raid: value('raid') }), ...($('e-hidden').checked && { hidden: true }) } });
  }
});
$('edit-reset').addEventListener('click', () => finish({ type: 'award', id: editing.id, patch: {} }));
$('edit-delete').addEventListener('click', () => finish({ type: 'remove', id: editing.id }));
$('edit-close').addEventListener('click', () => $('edit').close());
$('new').addEventListener('click', () => openEdit(null));

// Raids
function teamRow(team) {
  const row = h('li', { 'data-id': team.id },
    h('label', {}, 'Name ', h('input', { class: 't-name', value: team.name, maxlength: '40', required: '' })),
    h('label', {}, 'Lootmeister ', h('input', { class: 't-owners', value: team.owners.join(', '), placeholder: 'Charaktername' })),
    h('button', { type: 'button', onclick: () => row.remove() }, 'Entfernen'));
  return row;
}
const renderTeams = (teams) => $('teams').replaceChildren(...teams.map(teamRow));
$('add-team').addEventListener('click', () => {
  $('teams').append(teamRow({ id: '', name: '', owners: [] }));
  $('teams').lastChild.querySelector('input').focus();
});
$('teams-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const used = new Set([...$('teams').children].map((row) => row.dataset.id));
  const newId = (name) => {
    const slug = name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'raid';
    let id = slug;
    for (let n = 2; used.has(id) || ['ignore', 'offen', 'alle'].includes(id); n++) id = `${slug}-${n}`;
    used.add(id);
    return id;
  };
  try {
    addOp({ type: 'teams', teams: [...$('teams').children].map((row) => {
      const name = row.querySelector('.t-name').value.trim();
      const owners = row.querySelector('.t-owners').value.split(',').map((owner) => owner.trim()).filter(Boolean);
      return { id: row.dataset.id || newId(name), name, owners };
    }) });
    $('teams-msg').textContent = '';
  } catch (error) {
    $('teams-msg').textContent = error.message;
  }
});

function renderGroups(groups) {
  const visible = applyEdits(state.loot, state.edits);
  $('groups').replaceChildren(...groups.map((group) => {
    const { [group.key]: chosen, ...others } = state.raids.overrides;
    const auto = chosen
      ? assignRaids(visible, { ...state.raids, overrides: others }).groups.find((g) => g.key === group.key).raid
      : group.raid;
    const select = h('select', { 'aria-label': `Raidgruppe für ${group.key}` }, ...options([
      ['', `Automatisch: ${teamName(auto)}`],
      ...state.raids.teams.map((team) => [team.id, team.name]),
      ['ignore', 'Nicht unsere Gilde, ausblenden'],
    ]));
    select.value = chosen ?? '';
    select.addEventListener('change', () => addOp({ type: 'group', key: group.key, raid: select.value }));
    return h('li', { class: group.raid ? '' : 'open' },
      h('div', {}, h('b', {}, day(group.day)), h('small', {},
        `${group.lead === '*' ? 'ohne Lootmeister' : group.lead} · ${plural(group.entries.length, 'Item', 'Items')} · ${HOW[group.how] ?? 'noch offen'}`)),
      select);
  }));
}

// Import
const IMPORT_FIELDS = ['id', 'player', 'class', 'date', 'time', 'itemID', 'item', 'itemName', 'response', 'isAwardReason', 'instance', 'boss', 'slot', 'equipLoc', 'subType', 'owner'];
$('import-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (file) $('import-text').value = await file.text();
});
$('import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('import-msg');
  try {
    const list = parse($('import-text').value)
      .map((raw) => Object.fromEntries(IMPORT_FIELDS.filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]])));
    message.className = '';
    message.textContent = `${addOp({ type: 'import', list })}. Jetzt unten speichern.`;
    $('import-text').value = '';
  } catch (error) {
    message.className = 'bad';
    message.textContent = error.message;
  }
});

// Server
async function api(path, body) {
  const response = await fetch(`api/${path}`, body && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const isJson = response.headers.get('content-type')?.includes('json');
  if (!isJson) throw Object.assign(new Error('Diese Adresse hat keinen LC-Server. Der LC-Bereich liegt unter ' + LC_SITE + '/admin.html'), { status: 0 });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, setup: data.setup });
  return data;
}

function gate(text, canLogin) {
  $('gate').hidden = false;
  $('app').hidden = true;
  $('pending').hidden = true;
  $('gate-text').textContent = text;
  $('login').hidden = !canLogin;
  $('setup').hidden = true;
}

function setBase({ me, ...next }) {
  base = next;
  $('me').textContent = me;
  $('logout').hidden = false;
  $('gate').hidden = true;
  $('app').hidden = false;
}

$('save').addEventListener('click', async () => {
  const button = $('save');
  button.disabled = $('undo').disabled = true;
  button.textContent = 'Speichert …';
  try {
    setBase(await api('save', { ops }));
    ops = [];
    storeDraft();
    recompute();
    $('pending').hidden = false;
    $('pending-text').textContent = 'Gespeichert. Auf der Lootseite sofort sichtbar.';
    setTimeout(() => { if (!ops.length) $('pending').hidden = true; }, 6000);
  } catch (error) {
    if (error.status === 401) gate('Deine Anmeldung ist abgelaufen. Deine Änderungen bleiben erhalten.', true);
    else $('pending-text').textContent = error.status === undefined ? 'Keine Verbindung. Nichts gespeichert.' : error.message;
  }
  button.disabled = $('undo').disabled = false;
  button.textContent = 'Speichern';
});
$('undo').addEventListener('click', () => {
  ops = ops.slice(0, -1);
  storeDraft();
  recompute();
});
$('logout').addEventListener('click', async () => {
  if (ops.length) { $('pending-text').textContent = 'Erst speichern oder zurücknehmen, dann abmelden.'; return; }
  await fetch('api/logout', { method: 'POST' });
  location.reload();
});
addEventListener('beforeunload', (event) => { if (ops.length && !$('app').hidden) event.preventDefault(); });

$('filters').addEventListener('input', () => { limit = PAGE; renderAwards(); });
$('filters').addEventListener('submit', (event) => event.preventDefault());
$('more').addEventListener('click', () => { limit += PAGE; renderAwards(); });

// Schlüssel für Loot-Sync und Verlauf. Beides wirkt sofort und braucht kein Speichern.
const time = (iso) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
function renderKeys(keys) {
  $('keys').replaceChildren(...keys.map((key) => h('li', {},
    h('div', {}, h('b', {}, key.name), h('small', {}, `erstellt von ${key.by}, ${key.used ? `zuletzt benutzt ${time(key.used)}` : 'noch nie benutzt'}`)),
    h('button', { type: 'button', onclick: () => {
      if (confirm(`Schlüssel "${key.name}" sperren? Loot-Sync läuft auf diesem PC dann nicht mehr.`)) keyCall('revoke', { id: key.id }).then((list) => list && renderKeys(list));
    } }, 'Sperren'))));
}
async function keyCall(path, body) {
  $('key-msg').textContent = '';
  try {
    return await api(path, body);
  } catch (error) {
    $('key-msg').textContent = error.status === undefined ? 'Keine Verbindung.' : error.message;
    return null;
  }
}
$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const result = await keyCall('keys', { name: $('key-name').value });
  if (!result) return;
  renderKeys(result.keys);
  $('key-name').value = '';
  $('key-new').hidden = false;
  $('key-value').value = result.key;
  $('key-value').focus();
  $('key-value').select();
});
async function showLog() {
  $('log-msg').textContent = '';
  try {
    $('log').replaceChildren(...(await api('history')).map((row) => h('li', {},
      h('small', {}, time(row.at)), h('b', {}, row.name), h('div', {}, row.text))));
  } catch (error) {
    $('log-msg').textContent = error.status === undefined ? 'Keine Verbindung.' : error.message;
  }
}

const TABS = ['vergaben', 'raids', 'import', 'verlauf'];
function showTab() {
  const wanted = location.hash.slice(1);
  const tab = TABS.includes(wanted) ? wanted : 'vergaben';
  if (base && tab === 'import') keyCall('keys').then((keys) => keys && renderKeys(keys));
  if (base && tab === 'verlauf') showLog();
  $('key-new').hidden = true;
  $('key-value').value = '';
  for (const name of TABS) $(`tab-${name}`).hidden = name !== tab;
  for (const link of $('tabs').children) {
    if (link.hash === `#${tab}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
}
addEventListener('hashchange', showTab);

const REASONS = {
  '#keine-rolle': 'Dein Discord-Konto hat die LC-Rolle nicht. Lass sie dir auf dem Gilden-Discord geben und melde dich neu an.',
  '#abgebrochen': 'Die Anmeldung hat nicht geklappt. Bitte noch einmal versuchen.',
};
if (location.hostname.endsWith('.github.io')) location.replace(`${LC_SITE}/admin.html`);
try {
  setBase(await api('data'));
  ops = loadDraft();
  try {
    recompute();
  } catch {
    ops = []; // Entwurf passt nicht mehr zum aktuellen Stand
    storeDraft();
    recompute();
  }
} catch (error) {
  if (error.setup) {
    gate('Die Datenbank ist verbunden, aber noch leer. Übernimm einmalig den Stand aus den bisherigen Dateien. Danach wird automatisch geprüft, ob alles angekommen ist.', false);
    $('setup').hidden = false;
  } else if (error.status === 401) gate(REASONS[location.hash] ?? 'Hier passt das Loot Council Vergaben und Raidgruppen an.', true);
  else gate(error.message, error.status === 403);
}
showTab();

$('setup').addEventListener('click', async () => {
  $('setup').disabled = true;
  try {
    const { done } = await api('setup', {});
    gate(`Übernommen und geprüft: ${done}. Seite wird neu geladen …`, false);
    setTimeout(() => location.reload(), 2500);
  } catch (error) {
    $('gate-text').textContent = error.status === undefined ? 'Keine Verbindung. Nichts übernommen.' : error.message;
    $('setup').disabled = false;
  }
});
