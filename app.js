import { COUNTED, SLOTS, assignRaids, byPlayer, kindOf, merge, parse, raidDay, sortPlayers } from './loot.js';

const KIND_LABEL = { bis: 'BiS', major: 'Major', minor: 'Minor', off: 'Offspec/PVP', other: 'Sonstige' };
const KIND_ORDER = Object.keys(KIND_LABEL);
const CLASSES = {
  DRUID: ['Druide', '#ff8a2b'], HUNTER: ['Jäger', '#aad372'], MAGE: ['Magier', '#3fc7eb'],
  PALADIN: ['Paladin', '#f48cba'], PRIEST: ['Priester', '#ffffff'], ROGUE: ['Schurke', '#fff468'],
  SHAMAN: ['Schamane', '#5a9dff'], WARLOCK: ['Hexenmeister', '#a3a4f5'], WARRIOR: ['Krieger', '#d0a982'],
};
const DAYS_SHOWN = 8;

const $ = (id) => document.getElementById(id);
const className = (key) => CLASSES[key]?.[0] ?? key;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const day = (iso, options = { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', options);

// Text landet immer als Textknoten im DOM, nie als HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((child) => child != null));
  return el;
}

let stored = []; // Inhalt von loot.json
let entries = []; // dasselbe mit Raid-Zuordnung, ohne ausgeblendete Gruppen
let groups = [];
let config = { teams: [], overrides: {} };
let raid = '';
let sort = { key: 'total', dir: -1 };
let allDays = false;
const open = new Set();

const classColor = (key) => `--c:${CLASSES[key]?.[1] ?? '#eef4ee'}`;
const teamName = (id) => config.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';
const wowhead = (entry) => `https://www.wowhead.com/forever/item=${entry.itemID}`;
const itemLink = (entry) =>
  entry.itemID ? h('a', { href: wowhead(entry), target: '_blank', rel: 'noopener' }, entry.item) : entry.item;

const pip = (kind) => h('i', { class: `pip ${kind}`, title: KIND_LABEL[kind] });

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
    (!$('f-instance').value || entry.instance === $('f-instance').value) &&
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
        h('span', { class: 'boss-name' }, `${entry.boss} · ${entry.response}`),
        h('time', { datetime: raidDay(entry) }, day(raidDay(entry), { day: '2-digit', month: '2-digit', year: '2-digit' }))))))) ];
  }));
  if (!rows.length) body.append(h('tr', {}, h('td', { class: 'empty', colspan: counted.length + 5 }, 'Kein Loot für diese Filter.')));

  $('notes').textContent = [
    'Gesamt zählt nur BiS, Major und Minor; Offspec/PVP beeinflusst die Reihenfolge nicht.',
    has('other') ? 'Sonstige sind Vergaben ohne verwertbare Antwort, etwa wenn der Spieler offline war. Auch sie zählen nicht.' : '',
    'Wer noch nichts bekommen hat, steht nicht im Export und fehlt deshalb hier.',
  ].filter(Boolean).join(' ');
}

function groupBy(list, key) {
  const groups = new Map();
  for (const entry of list) {
    const k = key(entry);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(entry);
  }
  return [...groups];
}

function renderDays(list) {
  const days = groupBy(list, (entry) => `${raidDay(entry)}|${entry.raid}`);
  const shown = allDays ? days : days.slice(0, DAYS_SHOWN);
  $('days').replaceChildren(...shown.map(([, loot]) => h('article', { class: 'day' },
    h('h3', {}, day(raidDay(loot[0]), { weekday: 'short', day: 'numeric', month: 'long' }),
      h('small', { class: 'team' }, teamName(loot[0].raid)),
      h('small', {}, plural(loot.length, 'Item', 'Items')),
      h('small', {}, groupBy(loot, (entry) => entry.instance).map(([name]) => name).join(', '))),
    h('div', { class: 'bosses' }, ...groupBy(loot, (entry) => entry.boss).map(([boss, drops]) => h('div', { class: 'boss' },
      h('h4', {}, boss || 'Unbekannter Boss'),
      h('ul', {}, ...drops.map((entry) => h('li', {},
        pip(kindOf(entry)), h('div', {}, itemLink(entry), ' ', h('small', {}, entry.slot)),
        h('b', { style: classColor(entry.class) }, entry.player))))))))));
  if (!days.length) $('days').append(h('p', { class: 'empty' }, 'Kein Loot für diese Filter.'));
  $('more').hidden = shown.length === days.length;
}

function renderRaids() {
  const options = [['', 'Alle Raids'], ...config.teams.map((team) => [team.id, team.name])];
  if (entries.some((entry) => !entry.raid)) options.push(['offen', 'Nicht zugeordnet']);
  if (!options.some(([id]) => id === raid)) raid = '';
  $('raids').replaceChildren(...options.map(([id, label]) =>
    h('a', { href: `#${id || 'alle'}`, 'aria-current': id === raid ? 'true' : null }, label)));
}

function render() {
  const list = filtered();
  renderRaids();
  renderPlayers(list);
  renderDays(list);
  // Wowhead färbt die Links nach Qualität und setzt Icons davor. Hover funktioniert auch ohne diesen Aufruf.
  window.$WowheadPower?.refreshLinks?.();
}

function fillSelect(id, options) {
  const select = $(id);
  const value = select.value;
  select.replaceChildren(h('option', { value: '' }, 'Alle'), ...options.map(([v, label]) => h('option', { value: v }, label)));
  select.value = options.some(([v]) => v === value) ? value : '';
}

function setEntries(next) {
  stored = next;
  ({ entries, groups } = assignRaids(stored, config));
  const unique = (key) => [...new Set(entries.map(key))].filter(Boolean);
  const days = unique(raidDay).sort().reverse();
  fillSelect('f-day', days.map((d) => [d, day(d)]));
  fillSelect('f-instance', unique((e) => e.instance).sort().map((name) => [name, name]));
  fillSelect('f-class', unique((e) => e.class).map((key) => [key, className(key)]).sort((a, b) => a[1].localeCompare(b[1], 'de')));
  fillSelect('f-slot', SLOTS.filter((slot) => entries.some((e) => e.slot === slot)).map((slot) => [slot, slot]));
  $('stand').textContent = days.length
    ? `${plural(days.length, 'Raidtag', 'Raidtage')}, zuletzt ${day(days[0], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
    : 'Noch kein Loot eingetragen';
  render();
}

// Filter
$('filters').addEventListener('input', render);
$('filters').addEventListener('submit', (event) => event.preventDefault());
$('filters').addEventListener('reset', () => setTimeout(render));
$('more').addEventListener('click', () => { allDays = true; render(); });

// Raid-Auswahl steht in der Adresse, damit man z. B. #do-so direkt verlinken kann.
const readHash = () => { raid = location.hash.slice(1).replace(/^alle$/, ''); };
addEventListener('hashchange', () => { readHash(); render(); });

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

// Import
const say = (text, bad = false) => {
  $('import-msg').textContent = text;
  $('import-msg').classList.toggle('bad', bad);
};
$('open-import').addEventListener('click', () => $('import').showModal());
$('import-close').addEventListener('click', () => $('import').close());
$('import-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (file) $('import-text').value = await file.text();
});
$('import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const base = $('import-replace').checked ? [] : stored;
    const { entries: next, stats } = merge(base, parse($('import-text').value));
    setEntries(next);
    say(`${stats.added} neu, ${stats.updated} geändert, ${stats.junk} aussortiert (Disenchant, Vendor usw.). Insgesamt ${plural(next.length, 'Item', 'Items')}.`);
    $('publish').hidden = false;
  } catch (error) {
    say(error.message, true);
  }
});
const lootText = () => `[\n${stored.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`;
async function copy(text, button) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Kopiert';
  } catch {
    button.textContent = 'Kopieren nicht erlaubt';
  }
  setTimeout(() => { button.textContent = label; }, 2500);
}
$('copy').addEventListener('click', (event) => copy(lootText(), event.currentTarget));

// Raids zuordnen
const HOW = { lead: 'Lootmeister', roster: 'an den Spielern erkannt', only: 'einziger Raid an dem Tag', manual: 'von Hand' };
function renderAssign() {
  $('assign-list').replaceChildren(...groups.map((group) => {
    const auto = assignRaids(stored, { ...config, overrides: { ...config.overrides, [group.key]: undefined } })
      .groups.find((g) => g.key === group.key);
    const select = h('select', { 'aria-label': `Raid für ${group.key}` },
      h('option', { value: '' }, `Automatisch: ${teamName(auto.raid)}`),
      ...config.teams.map((team) => h('option', { value: team.id }, team.name)),
      h('option', { value: 'ignore' }, 'Nicht unsere Gilde, ausblenden'));
    select.value = config.overrides[group.key] ?? '';
    select.addEventListener('change', () => {
      if (select.value) config.overrides[group.key] = select.value;
      else delete config.overrides[group.key];
      setEntries(stored);
      renderAssign();
      $('assign-publish').hidden = false;
    });
    return h('li', { class: group.raid ? '' : 'open' },
      h('div', {}, h('b', {}, day(group.day)), h('small', {},
        `${group.lead === '*' ? 'ohne Lootmeister' : group.lead} · ${plural(group.entries.length, 'Item', 'Items')} · ${HOW[group.how] ?? 'noch offen'}`)),
      select);
  }));
}
$('open-assign').addEventListener('click', () => { renderAssign(); $('assign').showModal(); });
$('assign-close').addEventListener('click', () => $('assign').close());
$('copy-raids').addEventListener('click', (event) => copy(`${JSON.stringify(config, null, 2)}\n`, event.currentTarget));

const load = async (path) => {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.text();
};
try {
  const [loot, raids] = await Promise.all([load('data/loot.json'), load('data/raids.json')]);
  config = { overrides: {}, ...JSON.parse(raids) };
  readHash();
  // merge() räumt auch dann auf, wenn jemand den rohen Export als loot.json hochlädt.
  setEntries(merge([], parse(loot)).entries);
} catch (error) {
  $('stand').textContent = `Lootdaten konnten nicht geladen werden (${error.message})`;
}
