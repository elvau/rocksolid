import { COUNTED, byPlayer, kindOf, merge, parse, raidDay, sortPlayers } from './loot.js';

const KIND_LABEL = { bis: 'BiS', major: 'Major', minor: 'Minor', off: 'Offspec/PVP', other: 'Sonstige' };
const KIND_ORDER = Object.keys(KIND_LABEL);
const CLASSES = {
  DRUID: ['Druide', '#ff8a2b'], HUNTER: ['Jäger', '#aad372'], MAGE: ['Magier', '#3fc7eb'],
  PALADIN: ['Paladin', '#f48cba'], PRIEST: ['Priester', '#ffffff'], ROGUE: ['Schurke', '#fff468'],
  SHAMAN: ['Schamane', '#5a9dff'], WARLOCK: ['Hexenmeister', '#a3a4f5'], WARRIOR: ['Krieger', '#d0a982'],
};
const SLOTS = {
  Head: 'Kopf', Neck: 'Hals', Shoulder: 'Schulter', Back: 'Rücken', Chest: 'Brust', Wrist: 'Handgelenk',
  Hands: 'Hände', Waist: 'Taille', Legs: 'Beine', Feet: 'Füße', Finger: 'Finger', Trinket: 'Schmuck',
  'Main Hand': 'Waffenhand', 'One-Hand': 'Einhand', 'Two-Hand': 'Zweihand', 'Off Hand': 'Schildhand',
  'Held In Off-hand': 'Nebenhand', Ranged: 'Distanz', Bag: 'Tasche',
};
const TYPES = { 'Armor Token': 'Setteil', Quest: 'Quest' };
const DAYS_SHOWN = 8;

const $ = (id) => document.getElementById(id);
const className = (key) => CLASSES[key]?.[0] ?? key;
const slotName = (entry) => SLOTS[entry.slot] ?? TYPES[entry.type] ?? (entry.slot || entry.type);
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

let entries = [];
let sort = { key: 'total', dir: -1 };
let allDays = false;
const open = new Set();

const classColor = (key) => `--c:${CLASSES[key]?.[1] ?? '#eef4ee'}`;
const itemLink = (entry) =>
  entry.itemID
    ? h('a', { href: `https://www.wowhead.com/forever/item=${entry.itemID}`, target: '_blank', rel: 'noopener' }, entry.item)
    : entry.item;

function pip(kind, entry) {
  const el = h('i', { class: `pip ${kind}` });
  if (entry) el.entry = entry;
  return el;
}

function pips(row) {
  const sorted = row.items
    .map((entry) => [kindOf(entry), entry])
    .sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]));
  const box = h('div', { class: 'pips' });
  let counted = false;
  for (const [kind, entry] of sorted) {
    const el = pip(kind, entry);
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
    (!$('f-day').value || raidDay(entry) === $('f-day').value) &&
    (!$('f-instance').value || entry.instance === $('f-instance').value) &&
    (!$('f-class').value || entry.class === $('f-class').value) &&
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
    h('th', { scope: 'col', class: 'c-pips' }, h('span', {}, 'Items')),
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
      onclick: (event) => { if (!event.target.closest('a')) toggle(); },
    },
      h('td', {}, h('button', { type: 'button', class: 'who', style: classColor(row.class), 'aria-expanded': String(isOpen), 'data-player': row.player },
        h('span', {}, row.player, ' ', h('small', {}, className(row.class))))),
      h('td', { class: 'c-pips' }, pips(row)),
      num(row.total, 'total'),
      ...counted.map((kind) => num(row[kind])),
      num(row.off, 'muted'),
      h('td', { class: 'num c-last muted' }, row.last ? day(row.last) : '–'));
    if (!isOpen) return [line];
    return [line, h('tr', { class: 'detail' }, h('td', { colspan: counted.length + 5 },
      h('ul', { class: 'items' }, ...row.items.map((entry) => h('li', {},
        pip(kindOf(entry), entry), h('div', {}, itemLink(entry)),
        h('span', { class: 'slot' }, slotName(entry)),
        h('span', { class: 'boss-name' }, `${entry.boss} · ${entry.response}`),
        h('time', { datetime: raidDay(entry) }, day(raidDay(entry), { day: '2-digit', month: '2-digit', year: '2-digit' }))))))) ];
  }));
  if (!rows.length) body.append(h('tr', {}, h('td', { class: 'empty', colspan: counted.length + 5 }, 'Kein Loot für diese Filter.')));

  $('notes').textContent = [
    'Ein Kästchen ist ein Item. Gesamt zählt nur BiS, Major und Minor; Offspec/PVP beeinflusst die Reihenfolge nicht.',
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
  const days = groupBy(list, raidDay);
  const shown = allDays ? days : days.slice(0, DAYS_SHOWN);
  $('days').replaceChildren(...shown.map(([date, loot]) => h('article', { class: 'day' },
    h('h3', {}, day(date, { weekday: 'short', day: 'numeric', month: 'long' }),
      h('small', {}, plural(loot.length, 'Item', 'Items')),
      h('small', {}, groupBy(loot, (entry) => entry.instance).map(([name]) => name).join(', '))),
    h('div', { class: 'bosses' }, ...groupBy(loot, (entry) => entry.boss).map(([boss, drops]) => h('div', { class: 'boss' },
      h('h4', {}, boss || 'Unbekannter Boss'),
      h('ul', {}, ...drops.map((entry) => h('li', {},
        pip(kindOf(entry), entry), h('div', {}, itemLink(entry)),
        h('b', { style: classColor(entry.class) }, entry.player))))))))));
  if (!days.length) $('days').append(h('p', { class: 'empty' }, 'Kein Loot für diese Filter.'));
  $('more').hidden = shown.length === days.length;
}

function render() {
  const list = filtered();
  renderPlayers(list);
  renderDays(list);
}

function fillSelect(id, options) {
  const select = $(id);
  const value = select.value;
  select.replaceChildren(h('option', { value: '' }, 'Alle'), ...options.map(([v, label]) => h('option', { value: v }, label)));
  select.value = options.some(([v]) => v === value) ? value : '';
}

function setEntries(next) {
  entries = next;
  const unique = (key) => [...new Set(entries.map(key))].filter(Boolean);
  const days = unique(raidDay).sort().reverse();
  fillSelect('f-day', days.map((d) => [d, day(d)]));
  fillSelect('f-instance', unique((e) => e.instance).sort().map((name) => [name, name]));
  fillSelect('f-class', unique((e) => e.class).map((key) => [key, className(key)]).sort((a, b) => a[1].localeCompare(b[1], 'de')));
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

// Tooltip auf den Kästchen. Dieselben Angaben stehen in der aufgeklappten Zeile.
document.addEventListener('pointerover', (event) => {
  const entry = event.target.entry;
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
    const base = $('import-replace').checked ? [] : entries;
    const { entries: next, stats } = merge(base, parse($('import-text').value));
    setEntries(next);
    say(`${stats.added} neu, ${stats.updated} geändert, ${stats.junk} aussortiert (Disenchant, Vendor usw.). Insgesamt ${plural(next.length, 'Item', 'Items')}.`);
    $('publish').hidden = false;
  } catch (error) {
    say(error.message, true);
  }
});
$('copy').addEventListener('click', async () => {
  const text = `[\n${entries.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`;
  try {
    await navigator.clipboard.writeText(text);
    say('Kopiert. Jetzt auf GitHub einfügen.');
  } catch {
    $('import-text').value = text;
    $('import-text').select();
    say('Automatisches Kopieren ging nicht. Der Text steht oben markiert, bitte mit Strg+C kopieren.', true);
  }
});

try {
  const response = await fetch('data/loot.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  // merge() räumt auch dann auf, wenn jemand den rohen Export als loot.json hochlädt.
  setEntries(merge([], parse(await response.text())).entries);
} catch (error) {
  $('stand').textContent = `Lootdaten konnten nicht geladen werden (${error.message})`;
}
