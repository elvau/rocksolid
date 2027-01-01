import { ARMORY } from './config.js';
import { changeBadge, createEditor } from './edit.js';
import { COUNTED, SLOTS, applyEdits, assignRaids, byPlayer, instanceName, instances, kindOf, raidDay, sortPlayers } from './loot.js';
import { $, KIND_LABEL, KIND_ORDER, armoryUrl, classColor, className, day, fillSelect, groupBy, h, itemLink, pencil, pip, plural, wowhead } from './ui.js';
import { account, loadFile, loadState, restoreView, save } from './session.js';

const DAYS_SHOWN = 8;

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
let armory; // { Spieler: { at, race, image, gear } }, erst beim ersten Aufklappen geladen; null = nicht erreichbar
let armoryLoading = false;

const teamName = (id) => config.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';

// Item als Link. Hover zeigt das Item, Klick klappt wie der Rest der Zeile die Details auf.
function chip(kind, entry) {
  const el = h('a', { class: `chip ${kind}`, href: wowhead(entry), tabindex: '-1' }, entry.item);
  el.entry = entry;
  return el;
}

function chips(row) {
  const groups = groupBy(row.items, kindOf).sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]));
  return h('div', { class: 'chips' }, ...groups.map(([kind, items]) =>
    h('div', { class: 'group' }, pip(kind), h('div', {}, ...items.map((entry) => chip(kind, entry))))));
}

// Ausrüstung wie im Arsenal von Blizzard: links und rechts die Slots, dazwischen der Charakter, unten die Waffen.
const WORN = {
  left: ['Kopf', 'Hals', 'Schulter', 'Rücken', 'Brust', 'Handgelenk'],
  right: ['Hände', 'Taille', 'Beine', 'Füße', 'Finger 1', 'Finger 2', 'Schmuck 1', 'Schmuck 2'],
  weapons: ['Waffenhand', 'Schildhand', 'Distanz'],
};
const RENDER = 'https://render.worldofwarcraft.com';

async function loadArmory() {
  if (armory !== undefined || armoryLoading) return;
  armoryLoading = true;
  armory = await loadFile('armory').catch((error) => {
    console.warn('Ausrüstung nicht erreichbar.', error);
    return null;
  });
  render();
}

function gearPanel(name) {
  loadArmory();
  const player = armory?.[name];
  const source = h('a', { href: armoryUrl(ARMORY, name), target: '_blank', rel: 'noopener' }, 'Arsenal von Blizzard');
  if (!player) {
    return h('p', { class: 'note' }, ...(armory === undefined ? ['Ausrüstung wird geladen …'] : armory ? ['Noch keine Ausrüstung aus dem ', source, '.'] : ['Ausrüstung gerade nicht erreichbar.']));
  }
  const piece = (slot) => {
    const [id, item, quality, enchant] = player.gear[slot] ?? [];
    return h('li', { title: slot }, id // das Icon ergänzt Wowhead
      ? h('a', { class: `q${quality}`, href: wowhead({ itemID: id }), target: '_blank', rel: 'noopener', 'data-wh-icon-size': 'medium' }, item)
      : h('span', { class: 'none' }, `${slot} leer`), enchant && h('small', {}, enchant));
  };
  const list = (side) => h('ul', { class: side }, ...WORN[side].map(piece));
  return h('div', { class: 'armory', role: 'group', 'aria-label': `Ausrüstung von ${name}`, style: player.race && `--scene:url("${RENDER}/profile-backgrounds/v2/armory_bg_race_${player.race}.jpg")` },
    list('left'),
    player.image && h('img', { src: `${RENDER}/${player.image}-main-raw.png`, alt: '', loading: 'lazy', onerror: (event) => event.target.remove() }),
    list('right'), list('weapons'),
    h('p', { class: 'note' }, source, `, Stand ${day(player.at)}`));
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
      }, label));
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
  $('players').style.setProperty('--n', counted.length);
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
    return [line, h('tr', { class: 'detail' }, h('td', { colspan: counted.length + 5 }, h('div', { class: 'split' }, gearPanel(row.player),
      h('div', { class: 'loot' }, h('ul', { class: 'items' }, ...row.items.map((entry) => h('li', {},
        pip(kindOf(entry)), h('span', { class: 'slot' }, entry.slot), h('div', {}, itemLink(entry)),
        h('span', { class: 'boss-name' }, [entry.boss, entry.response].filter(Boolean).join(' · '), ' ', changeBadge(entry, state)),
        h('time', { datetime: raidDay(entry) }, day(raidDay(entry), { day: '2-digit', month: '2-digit', year: '2-digit' })),
        editButton(entry, 'Bearbeiten'))))))))];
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
  ? h('button', { type: 'button', class: 'edit', 'data-edit': entry.id, 'aria-label': `${entry.item} für ${entry.player} bearbeiten`, onclick: () => openEdit(entry) }, label ?? pencil()) : null);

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
        h('b', { style: classColor(entry.class) }, entry.player), editButton(entry))))))))));
  if (!days.length) $('days').append(h('p', { class: 'empty' }, 'Kein Loot für diese Filter.'));
  $('more').hidden = shown.length === days.length;
}

// Raid und Instanz stehen in der Adresse, damit man sie direkt verlinken kann, z. B. #do-so/onyxias-lair.
const slug = (name) => name.toLowerCase().replaceAll("'", '').replace(/[^a-z0-9]+/g, '-');
const link = (raidId, name) => `#${raidId || 'alle'}${name === names[0] ? '' : `/${slug(name) || 'alle'}`}`;

function renderInstances() {
  const block = (name, count) => h('a', { href: link(raid, name), 'aria-current': name === instance ? 'true' : null },
    name || 'Alle Raids', h('small', { title: plural(count, 'Item', 'Items') }, String(count)));
  $('instances').replaceChildren(
    ...(names.length > 1 ? [block('', all.length)] : []),
    ...names.map((name) => block(name, all.filter((entry) => instanceName(entry) === name).length)));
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
  if (entry) $('tip').replaceChildren(entry.item, h('small', {}, `${entry.slot} · ${entry.response} · ${day(raidDay(entry))}`));
});
document.addEventListener('pointermove', (event) => {
  const tip = $('tip');
  if (tip.hidden) return;
  tip.style.left = `${Math.max(8, Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, event.clientY - tip.offsetHeight - 12)}px`;
});

function setState(next) {
  state = next;
  config = { overrides: {}, ...state.raids };
  all = assignRaids(applyEdits(state.loot, state.edits), config).entries;
  names = instances(all);
}

const openEdit = createEditor({
  action: 'Speichern',
  source: () => ({ state, awards: all }),
  submit: async (op) => {
    setState(await save(op));
    showInstance();
  },
});

restoreView();
account('loot').then((member) => {
  me = member;
  if (me && all.length) render();
});
try {
  const loaded = await loadState();
  live = loaded.live;
  setState(loaded.state);
  readHash();
} catch (error) {
  $('stand').textContent = `Lootdaten konnten nicht geladen werden (${error.message})`;
}
