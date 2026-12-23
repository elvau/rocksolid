import { changeBadge, createEditor } from './edit.js';
import { COUNTED, SLOTS, applyEdits, assignRaids, byPlayer, instanceName, instances, kindOf, merge, parse, raidDay, sortPlayers } from './loot.js';
import { $, KIND_LABEL, KIND_ORDER, classColor, className, day, fillSelect, groupBy, h, itemLink, load, pip, plural, wowhead } from './ui.js';

const DAYS_SHOWN = 8;
// Live-Stand vom Server. Antwortet er nicht, gilt die tägliche Sicherung im Repo. GitHub Pages holt sie direkt aus
// dem Repo, weil die Sicherung dort keine neue Veröffentlichung auslöst.
const ON_GITHUB = location.hostname.endsWith('.github.io');
const SERVER = ON_GITHUB ? 'https://rocksolid-byd.pages.dev/' : '';
const LIVE = `${SERVER}api/loot`;
const BACKUP = ON_GITHUB ? 'https://raw.githubusercontent.com/elvau/rocksolid/main/data/' : 'data/';

let all = []; // mit Korrekturen und Raid-Zuordnung
let entries = []; // davon die gewählte Instanz
let names = []; // alle Instanzen, wichtigste zuerst
let instance = ''; // leer = alle
let config = { teams: [], overrides: {} };
let raid = '';
let sort = { key: 'total', dir: -1 };
let allDays = false;
let live = true;
let state; // { loot, edits, raids } wie vom Server
let me = null; // { name, council }, wenn angemeldet
const open = new Set();

const teamName = (id) => config.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';
// Slot-Kärtchen. Hover zeigt das Item, Klick klappt wie der Rest der Zeile die Details auf.
function chip(kind, entry) {
  const el = h('a', { class: `chip ${kind}`, href: wowhead(entry), tabindex: '-1' }, pip(kind), entry.slot);
  el.entry = entry;
  return el;
}

function chips(row) {
  const sorted = row.items
    .map((entry) => [kindOf(entry), entry])
    .sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]));
  const box = h('div', { class: 'chips' });
  let counted = false;
  for (const [kind, entry] of sorted) {
    const el = chip(kind, entry);
    if (COUNTED.includes(kind)) counted = true;
    else if (counted) {
      el.classList.add('gap');
      counted = false;
    }
    box.append(el);
  }
  return box;
}

function filtered() {
  const text = $('f-text').value.trim().toLocaleLowerCase('de');
  return entries.filter((entry) =>
    (!raid || entry.raid === (raid === 'offen' ? '' : raid)) &&
    (!$('f-day').value || raidDay(entry) === $('f-day').value) &&
    (!$('f-class').value || entry.class === $('f-class').value) &&
    (!$('f-slot').value || entry.slot === $('f-slot').value) &&
    (!text || `${entry.player}\n${entry.item}`.toLocaleLowerCase('de').includes(text)));
}

function renderPlayers(list) {
  // BiS und Sonstige bekommen erst eine Spalte bzw. Legende, wenn es sie in den Daten gibt.
  const has = (kind) => entries.some((entry) => kindOf(entry) === kind);
  const counted = COUNTED.filter((kind) => kind !== 'bis' || has('bis'));
  const count = (kind) => list.filter((entry) => kindOf(entry) === kind).length;

  $('legend').replaceChildren(
    ...KIND_ORDER.filter((kind) => counted.includes(kind) || kind === 'off' || has(kind))
      .map((kind) => h('li', {}, pip(kind), `${count(kind)} ${KIND_LABEL[kind]}`)));

  const header = (key, label, cls) => {
    const active = sort.key === key;
    return h('th', { scope: 'col', class: cls, 'aria-sort': active ? (sort.dir < 0 ? 'descending' : 'ascending') : null },
      h('button', {
        type: 'button', id: `sort-${key}`,
        onclick: () => {
          sort = { key, dir: active ? -sort.dir : key === 'player' ? 1 : -1 };
          render();
          $(`sort-${key}`).focus();
        },
      }, label, active ? (sort.dir < 0 ? ' ▾' : ' ▴') : ''));
  };
  $('players').tHead.replaceChildren(h('tr', {},
    header('player', 'Spieler'),
    h('th', { scope: 'col', class: 'c-pips' }, h('span', {}, 'Slots')),
    header('total', 'Gesamt', 'num'),
    ...counted.map((kind) => header(kind, KIND_LABEL[kind], 'num')),
    h('th', { scope: 'col', class: 'num' }, h('span', { title: 'Zählt nicht zur Sortierung' }, 'Offspec')),
    header('last', 'Letzter Loot', 'num c-last')));

  const rows = sortPlayers(byPlayer(list), sort.key, sort.dir);
  const body = $('players').tBodies[0];
  $('players').style.setProperty('--n', counted.length + 2);
  body.replaceChildren(...rows.flatMap((row) => {
    const isOpen = open.has(row.player);
    const toggle = () => {
      if (!open.delete(row.player)) open.add(row.player);
      render();
      [...body.querySelectorAll('.who')].find((el) => el.dataset.player === row.player)?.focus({ preventScroll: true });
    };
    const num = (n, cls = '') => h('td', { class: `num ${cls} ${n ? '' : 'zero'}` }, String(n));
    const line = h('tr', {
      class: `row-player ${isOpen ? 'open' : ''}`,
      onclick: (event) => {
        if (event.target.closest('.chip')) event.preventDefault();
        toggle();
      },
    },
      h('td', {}, h('button', { type: 'button', class: 'who', style: classColor(row.class), 'aria-expanded': String(isOpen), 'data-player': row.player },
        h('span', {}, row.player, ' ', h('small', {}, className(row.class))))),
      h('td', { class: 'c-pips' }, chips(row)),
      num(row.total, 'total'),
      ...counted.map((kind) => num(row[kind])),
      num(row.off, 'muted'),
      h('td', { class: 'num c-last muted' }, row.last ? day(row.last) : '–'));
    if (!isOpen) return [line];
    return [line, h('tr', { class: 'detail' }, h('td', { colspan: counted.length + 5 },
      h('ul', { class: 'items' }, ...row.items.map((entry) => h('li', {},
        pip(kindOf(entry)), h('span', { class: 'slot' }, entry.slot), h('div', {}, itemLink(entry)),
        h('span', { class: 'boss-name' }, [entry.boss, entry.response].filter(Boolean).join(' · '), ' ', changeBadge(entry, state)),
        h('time', { datetime: raidDay(entry) }, day(raidDay(entry), { day: '2-digit', month: '2-digit', year: '2-digit' })),
        editButton(entry, 'Bearbeiten'))))))];
  }));
  if (!rows.length) body.append(h('tr', {}, h('td', { class: 'empty', colspan: counted.length + 5 }, 'Kein Loot für diese Filter.')));

  $('notes').textContent = [
    'Gesamt zählt nur BiS, Major und Minor; Offspec/PVP beeinflusst die Reihenfolge nicht.',
    has('other') ? 'Sonstige sind Vergaben ohne verwertbare Antwort, etwa wenn der Spieler offline war. Auch sie zählen nicht.' : '',
    'Wer noch nichts bekommen hat, steht nicht im Export und fehlt deshalb hier.',
  ].filter(Boolean).join(' ');
}

// Nur für Angemeldete mit LC-Rolle. Der Server prüft das bei jedem Speichern noch einmal.
const editButton = (entry, label) => (me?.council && live
  ? h('button', { type: 'button', class: 'edit', 'data-edit': entry.id, 'aria-label': `${entry.item} für ${entry.player} bearbeiten`, onclick: () => openEdit(entry) }, label) : null);

function renderDays(list) {
  const days = groupBy(list, (entry) => `${raidDay(entry)}|${entry.raid}`);
  const shown = allDays ? days : days.slice(0, DAYS_SHOWN);
  $('days').replaceChildren(...shown.map(([, loot]) => h('article', { class: 'day' },
    h('h3', {}, day(raidDay(loot[0]), { weekday: 'short', day: 'numeric', month: 'long' }),
      h('small', { class: 'team' }, teamName(loot[0].raid)),
      h('small', {}, plural(loot.length, 'Item', 'Items')),
      instance ? null : h('small', {}, groupBy(loot, instanceName).map(([name]) => name).join(', '))),
    h('div', { class: 'bosses' }, ...groupBy(loot, (entry) => entry.boss).map(([boss, drops]) => h('div', { class: 'boss' },
      h('h4', {}, boss || 'Unbekannter Boss'),
      h('ul', {}, ...drops.map((entry) => h('li', {},
        pip(kindOf(entry)), h('div', {}, itemLink(entry), ' ', h('small', {}, entry.slot), ' ', changeBadge(entry, state)),
        h('b', { style: classColor(entry.class) }, entry.player), editButton(entry, '✎'))))))))));
  if (!days.length) $('days').append(h('p', { class: 'empty' }, 'Kein Loot für diese Filter.'));
  $('more').hidden = shown.length === days.length;
}

// Raid und Instanz stehen in der Adresse, damit man sie direkt verlinken kann, z. B. #do-so/onyxias-lair.
const slug = (name) => name.toLowerCase().replaceAll("'", '').replace(/[^a-z0-9]+/g, '-');
const link = (raidId, name) => `#${raidId || 'alle'}${name === names[0] ? '' : `/${slug(name) || 'alle'}`}`;

function renderInstances() {
  const block = (name, count) => h('a', { href: link(raid, name), 'aria-current': name === instance ? 'true' : null },
    name || 'Alle Raids', h('small', {}, plural(count, 'Item', 'Items')));
  $('instances').replaceChildren(
    ...names.map((name) => block(name, all.filter((entry) => instanceName(entry) === name).length)),
    ...(names.length > 1 ? [block('', all.length)] : []));
}

function renderRaids() {
  const options = [['', 'Alle Raidgruppen'], ...config.teams.map((team) => [team.id, team.name])];
  if (entries.some((entry) => !entry.raid)) options.push(['offen', 'Nicht zugeordnet']);
  if (!options.some(([id]) => id === raid)) raid = '';
  $('raids').replaceChildren(...options.map(([id, label]) =>
    h('a', { href: link(id, instance), 'aria-current': id === raid ? 'true' : null }, label)));
}

function render() {
  renderRaids(); // setzt einen Raid zurück, den es in dieser Instanz nicht gibt
  renderInstances();
  const list = filtered();
  renderPlayers(list);
  renderDays(list);
  // Wowhead färbt die Links nach Qualität und setzt Icons davor. Hover funktioniert auch ohne diesen Aufruf.
  window.$WowheadPower?.refreshLinks?.();
}

function showInstance() {
  entries = all.filter((entry) => !instance || instanceName(entry) === instance);
  const unique = (key) => [...new Set(entries.map(key))].filter(Boolean);
  const days = unique(raidDay).sort().reverse();
  fillSelect('f-day', days.map((d) => [d, day(d)]));
  fillSelect('f-class', unique((e) => e.class).map((key) => [key, className(key)]).sort((a, b) => a[1].localeCompare(b[1], 'de')));
  fillSelect('f-slot', SLOTS.filter((slot) => entries.some((e) => e.slot === slot)).map((slot) => [slot, slot]));
  $('stand').textContent = days.length
    ? `${plural(days.length, 'Raidtag', 'Raidtage')}, zuletzt ${day(days[0], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
    : 'Noch kein Loot eingetragen';
  if (!live) $('stand').textContent += '. Live-Daten gerade nicht erreichbar, das ist die letzte Sicherung.';
  render();
}

// Filter
$('filters').addEventListener('input', render);
$('filters').addEventListener('submit', (event) => event.preventDefault());
$('filters').addEventListener('reset', () => setTimeout(render));
$('more').addEventListener('click', () => { allDays = true; render(); });

function readHash() {
  const [raidId, wanted] = location.hash.slice(1).split('/');
  raid = raidId.replace(/^alle$/, '');
  instance = wanted === 'alle' ? '' : names.find((name) => slug(name) === wanted) ?? names[0] ?? '';
  showInstance();
}
addEventListener('hashchange', readHash);

// Eigener kleiner Tooltip, falls Wowhead nicht lädt (Adblocker, offline).
document.addEventListener('pointerover', (event) => {
  const entry = window.$WowheadPower ? null : event.target.closest?.('.chip')?.entry;
  $('tip').hidden = !entry;
  if (entry) $('tip').replaceChildren(entry.item, h('small', {}, `${entry.response} · ${day(raidDay(entry))}`));
});
document.addEventListener('pointermove', (event) => {
  const tip = $('tip');
  if (tip.hidden) return;
  tip.style.left = `${Math.max(8, Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, event.clientY - tip.offsetHeight - 12)}px`;
});

async function loadData() {
  try {
    const response = await fetch(LIVE, { cache: 'no-cache', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { loot, edits, raids } = await response.json();
    return { loot: merge([], loot).entries, edits, raids };
  } catch (error) {
    console.warn('Live-Daten nicht erreichbar, nehme die Sicherung.', error);
    live = false;
    const [loot, edits, raids] = await Promise.all(['loot', 'edits', 'raids'].map((name) => load(`${BACKUP}${name}.json`)));
    // merge() räumt auch dann auf, wenn jemand den rohen Export als loot.json hochlädt.
    return { loot: merge([], parse(loot)).entries, edits: JSON.parse(edits), raids: JSON.parse(raids) };
  }
}

function setState(next) {
  state = next;
  config = { overrides: {}, ...state.raids };
  all = assignRaids(applyEdits(state.loot, state.edits), config).entries;
  names = instances(all);
}

// Anmeldung und Bearbeiten. Das Cookie gilt nur bei Cloudflare, von GitHub Pages führt der Link deshalb dorthin.
async function api(path, body) {
  const response = await fetch(`api/${path}`, body && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error('Keine Verbindung. Nichts gespeichert.'); });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Deine Anmeldung ist abgelaufen. Bitte neu anmelden, nichts wurde gespeichert.');
  if (!response.ok) throw new Error(data?.error ?? `Der Server antwortet mit HTTP ${response.status}.`);
  return data;
}

const openEdit = createEditor({
  action: 'Speichern',
  source: () => ({ state, awards: all }),
  submit: async (op) => {
    const { me: name, ...next } = await api('save', { ops: [op] });
    setState(next);
    showInstance();
  },
});

const LOGIN_ERROR = { 'kein-mitglied': 'Dein Discord-Konto ist nicht auf dem Gilden-Discord.', abgebrochen: 'Die Anmeldung hat nicht geklappt.' };
const RETURN = 'nach-anmeldung';
function renderAccount(message = '') {
  $('account').replaceChildren(...(me ? [
    h('span', {}, me.name, me.council ? ' (LC)' : ''),
    h('button', { type: 'button', onclick: async () => { await fetch('api/logout', { method: 'POST' }); location.reload(); } }, 'Abmelden'),
  ] : [
    message && h('span', { role: 'status' }, message),
    h('a', { class: 'button', href: `${SERVER}api/login?seite=loot`, onclick: () => { try { sessionStorage.setItem(RETURN, location.hash); } catch { /* siehe unten */ } } }, 'Mit Discord anmelden'),
  ].filter(Boolean)));
}
async function loadAccount() {
  const reason = new URLSearchParams(location.search).get('login');
  if (reason) history.replaceState(null, '', location.pathname + location.hash);
  if (!ON_GITHUB) me = await api('me').catch(() => null);
  renderAccount(LOGIN_ERROR[reason]);
  if (me && all.length) render();
}

// Nach der Anmeldung wieder dieselbe Raidgruppe und Instanz zeigen.
try {
  const before = sessionStorage.getItem(RETURN);
  sessionStorage.removeItem(RETURN);
  if (before && !location.hash) history.replaceState(null, '', before);
} catch { /* Speicher gesperrt: dann eben die Startansicht */ }

loadAccount();
try {
  setState(await loadData());
  readHash();
} catch (error) {
  $('stand').textContent = `Lootdaten konnten nicht geladen werden (${error.message})`;
}
