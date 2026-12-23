import { SPECS, TARGETS, compare, isPreRaid, listFor } from './bis.js';
import { applyEdits, assignRaids, isToken } from './loot.js';
import { $, CLASSES, classColor, className, day, fillSelect, groupBy, h, itemLink, plural } from './ui.js';
import { account, loadFile, loadState, restoreView, save } from './session.js';

let live = true;
let state; // { loot, edits, raids, bis } wie vom Server
let files; // { gear, items, wowsims } aus data/
let raiders = [];
let me = null; // { name, council }, wenn angemeldet
let editing = false; // BiS-Liste gerade in Bearbeitung
const open = new Set();

const specName = (spec) => `${SPECS[spec].name}-${className(SPECS[spec].class)}`;
const teamName = (id) => state.raids.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';
const link = (id) => itemLink({ itemID: id, item: files.items[id]?.name ?? `Item ${id}` });
const source = (item) => [item?.boss, item?.zone].filter(Boolean).join(' · ') || 'Herkunft unbekannt';
const canEdit = () => Boolean(me?.council && live);
const stamp = ({ note, by, at }) => `${note} (${by}, ${day(at.slice(0, 10), { day: '2-digit', month: '2-digit', year: 'numeric' })})`;

function setState(next) {
  state = next;
  const awards = assignRaids(applyEdits(state.loot, state.edits), state.raids).entries;
  raiders = compare({ ...files, bis: state.bis, awards, isToken });
}

async function submit(op, message) {
  message.textContent = '';
  try {
    setState(await save(op));
    editing = false;
    render();
  } catch (error) {
    message.textContent = error.message;
  }
}

// ---- Spieler ----

const STATE = { worn: 'hat', won: 'bekommen', '': 'fehlt' };

function slotRow({ slot, id, item, state: status, worn }) {
  return h('li', { class: status ? 'has' : 'missing' },
    h('span', { class: 'slot' }, slot), h('div', {}, link(id), h('small', {}, source(item))),
    h('span', { class: 'status', title: status === 'won' ? 'Laut Lootliste bekommen, im Log noch nicht getragen' : null }, STATE[status]),
    h('small', { class: 'worn' }, ...(status === 'worn' || !worn || worn === id ? [] : ['trägt ', link(worn)])));
}

function specForm(raider) {
  const fixed = state.bis.players[raider.name];
  const message = h('p', { class: 'bad', role: 'status' });
  const select = h('select', {}, h('option', { value: '' }, 'Automatisch nach den Logs'),
    ...Object.keys(SPECS).filter((spec) => SPECS[spec].class === raider.class).map((spec) => h('option', { value: spec }, SPECS[spec].name)));
  select.value = fixed?.spec ?? '';
  const note = h('input', { type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'z. B. wechselt auf Heiler' });
  note.value = fixed?.note ?? '';
  const need = () => { note.required = Boolean(select.value); };
  select.addEventListener('change', need);
  need();
  return h('form', { class: 'spec-form', onsubmit: (event) => {
    event.preventDefault();
    submit({ type: 'bisPlayer', player: raider.name, spec: select.value, note: note.value.trim() }, message);
  } }, h('label', {}, 'Mainspec ', select), h('label', { class: 'grow' }, 'Kommentar, für alle sichtbar ', note), h('button', {}, 'Speichern'), message);
}

function renderPlayers(list) {
  // Erst wer sich mit einer Raid-Liste vergleichen lässt, dann Pre-Raid-Listen, zuletzt ohne Liste.
  const rank = (raider) => (!raider.slots.length ? 2 : Number(isPreRaid(raider.list.slots, files.items)));
  const rows = list.sort((a, b) => rank(a) - rank(b)
    || b.have / (b.slots.length || 1) - a.have / (a.slots.length || 1) || a.name.localeCompare(b.name, 'de'));
  $('players').replaceChildren(...rows.map((raider) => {
    const total = raider.slots.length;
    const isOpen = open.has(raider.name);
    const missing = raider.slots.filter((slot) => !slot.state && slot.item?.raid);
    const fixed = state.bis.players[raider.name];
    const toggle = () => {
      if (!open.delete(raider.name)) open.add(raider.name);
      render();
      [...document.querySelectorAll('.who')].find((el) => el.dataset.player === raider.name)?.focus({ preventScroll: true });
    };
    const chips = missing.map(({ slot, id }) => h('a', { class: 'chip', href: `https://www.wowhead.com/forever/item=${id}`, target: '_blank', rel: 'noopener', tabindex: '-1' }, slot));
    return h('li', { class: isOpen ? 'open' : null },
      h('div', { class: 'row-raider', onclick: (event) => { if (!event.target.closest('a')) toggle(); } },
        h('button', { type: 'button', class: 'who', style: classColor(raider.class), 'aria-expanded': String(isOpen), 'data-player': raider.name },
          h('span', {}, raider.name, ' ', h('small', {}, raider.spec ? SPECS[raider.spec].name : className(raider.class)))),
        total ? h('div', { class: 'progress' }, h('b', {}, `${raider.have} von ${total}`), h('progress', { max: total, value: raider.have, 'aria-label': `${raider.name}: BiS-Slots` })) : h('span', { class: 'none' }, 'Noch keine BiS-Liste'),
        h('div', { class: 'chips' }, ...(isPreRaid(raider.list?.slots ?? {}, files.items) ? [h('small', {}, 'Nur Pre-Raid-Liste')] : chips.length ? [h('small', {}, 'Fehlt aus Raids:'), ...chips] : []))),
      isOpen && h('div', { class: 'detail' },
        h('p', { class: 'note' }, [
          raider.spec ? `Mainspec ${SPECS[raider.spec].name}${fixed ? `, vom LC festgelegt: ${stamp(fixed)}` : ' nach den Logs der letzten vier Wochen'}.` : 'In den Logs der letzten vier Wochen nicht dabei.',
          raider.seen ? `Zuletzt im Log am ${day(raider.seen.slice(0, 10))}.` : '',
        ].filter(Boolean).join(' '), ' ', raider.spec && h('a', { href: `#listen/${raider.spec}` }, 'Zur BiS-Liste')),
        h('ul', { class: 'slots' }, ...raider.slots.map(slotRow)),
        canEdit() && specForm(raider)));
  }));
  if (!rows.length) $('players').append(h('li', { class: 'empty' }, 'Kein Spieler für diese Filter.'));
}

// ---- Items: wer braucht was? ----

function renderItems(list, text) {
  const needs = list.flatMap((raider) => raider.slots.filter((slot) => !slot.state && slot.item?.raid).map((slot) => ({ ...slot, raider })))
    .filter(({ item, raider }) => !text || `${item.name}\n${item.boss ?? ''}\n${raider.name}`.toLocaleLowerCase('de').includes(text));
  const most = (groups) => groups.sort((a, b) => b[1].length - a[1].length);
  $('items').replaceChildren(...most(groupBy(needs, ({ item }) => item.zone)).map(([zone, inZone]) => h('article', { class: 'zone' },
    h('h2', {}, zone),
    h('div', { class: 'bosses' }, ...most(groupBy(inZone, ({ item }) => item.boss ?? 'Unbekannter Boss')).map(([boss, drops]) => h('div', { class: 'boss' },
      h('h3', {}, boss),
      h('ul', {}, ...most(groupBy(drops, ({ id }) => id)).map(([id, wanted]) => h('li', {},
        h('div', {}, link(id), ' ', h('small', {}, wanted[0].item.slot)),
        h('p', {}, ...wanted.sort((a, b) => a.raider.loot.length - b.raider.loot.length || a.raider.name.localeCompare(b.raider.name, 'de'))
          .map(({ raider }) => h('span', { style: classColor(raider.class), title: `${raider.name}, ${SPECS[raider.spec].name}: bisher ${plural(raider.loot.length, 'Item', 'Items')} bekommen` },
            raider.name, h('small', {}, ` ${raider.loot.length}`)))))))))))));
  if (needs.length) $('items').prepend(h('p', { class: 'note' }, 'Wem fehlt welches BiS-Item aus den Raids? Die Zahl zeigt, wie viele Items der Spieler schon bekommen hat. Wer am wenigsten hat, steht vorn.'));
  else $('items').append(h('p', { class: 'empty' }, 'Für diese Filter fehlt nichts.'));
}

// ---- BiS-Listen ----

const label = (id) => (id ? `${files.items[id]?.name ?? 'Item'} [${id}]` : '');
const fits = { 'Finger 1': ['Finger'], 'Finger 2': ['Finger'], 'Schmuck 1': ['Schmuck'], 'Schmuck 2': ['Schmuck'],
  Waffenhand: ['Waffenhand', 'Einhand', 'Zweihand'], Schildhand: ['Schildhand', 'Einhand'] };

// "Name [123]" aus der Vorschlagsliste, eine nackte Item-ID oder ein eindeutiger Name.
function readItem(value, slot) {
  if (!value.trim()) return 0;
  const id = Number(/\[(\d+)\]\s*$/.exec(value)?.[1] ?? /^\s*(\d+)\s*$/.exec(value)?.[1]);
  if (id) return id;
  const same = Object.keys(files.items).filter((key) => files.items[key].name.toLowerCase() === value.trim().toLowerCase());
  if (same.length === 1) return Number(same[0]);
  throw new Error(`${slot}: ${same.length ? 'Den Namen gibt es mehrfach, bitte' : 'Item nicht gefunden. Bitte'} aus der Vorschlagsliste wählen oder die Item-ID von Wowhead eintragen.`);
}

function renderEditor(list) {
  const message = h('p', { class: 'bad', role: 'status' });
  const { variants } = SPECS[list.spec];
  const inputs = {};
  const fill = (slots) => { for (const slot of TARGETS) inputs[slot].value = label(slots[slot]); };
  const variant = h('select', { onchange: () => fill(files.wowsims.lists[list.spec][variant.value]) },
    ...variants.map(([id, name]) => h('option', { value: id }, name)));
  if (list.variant) variant.value = list.variant;
  const note = h('input', { type: 'text', maxlength: '200', required: '', autocomplete: 'off', placeholder: 'z. B. nach Wowhead-Liste vom 23.12.' });
  note.value = list.change?.note ?? '';

  const lists = [];
  const fields = TARGETS.map((slot) => {
    const wanted = (fits[slot] ?? [slot]).join();
    if (!lists.some((el) => el.dataset.slots === wanted)) {
      lists.push(h('datalist', { id: `items-${lists.length}`, 'data-slots': wanted },
        ...Object.keys(files.items).filter((id) => wanted.split(',').includes(files.items[id].slot))
          .sort((a, b) => files.items[a].name.localeCompare(files.items[b].name)).map((id) => h('option', { value: label(id) }))));
    }
    inputs[slot] = h('input', { type: 'text', list: lists.find((el) => el.dataset.slots === wanted).id, autocomplete: 'off', spellcheck: 'false' });
    return h('label', {}, slot, inputs[slot]);
  });
  fill(list.slots);

  return h('form', { class: 'editor', onsubmit: (event) => {
    event.preventDefault();
    try {
      const base = files.wowsims.lists[list.spec]?.[variant.value] ?? {};
      const slots = {};
      for (const slot of TARGETS) {
        const id = readItem(inputs[slot].value, slot);
        if (id !== (base[slot] ?? 0)) slots[slot] = id;
      }
      submit({ type: 'bisList', spec: list.spec, variant: variant.value, slots, note: note.value.trim() }, message);
    } catch (error) {
      message.textContent = error.message;
    }
  } },
  variants.length > 1 && h('label', {}, 'Ausgangsliste von WoWSims, füllt alle Slots neu', variant),
  h('div', { class: 'fields' }, ...fields, h('label', { class: 'wide' }, 'Kommentar, für alle sichtbar', note)),
  message,
  h('div', { class: 'row' }, h('button', { class: 'primary' }, 'Speichern'),
    h('button', { type: 'button', onclick: () => { editing = false; render(); } }, 'Abbrechen'),
    list.change && h('button', { type: 'button', class: 'danger', onclick: () => submit({ type: 'bisList', spec: list.spec }, message) }, 'LC-Änderungen verwerfen')),
  ...lists);
}

function renderList(spec) {
  $('spec').value = spec;
  const list = listFor(spec, files.wowsims, state.bis);
  const { variants } = SPECS[spec];
  const filled = TARGETS.filter((slot) => list.slots[slot]);
  const players = raiders.filter((raider) => raider.spec === spec);
  const changes = files.wowsims.changes.filter((change) => change.spec === spec && change.variant === list.variant);
  $('list').replaceChildren(...[
    h('div', { class: 'head' }, h('h2', {}, specName(spec), variants.length > 1 && ` (${list.name})`),
      canEdit() && !editing && h('button', { type: 'button', onclick: () => { editing = true; render(); } }, filled.length ? 'Liste bearbeiten' : 'Liste anlegen')),
    !variants.length && !filled.length && h('p', { class: 'note' }, 'WoWSims hat für diese Spec keine BiS-Liste. Das LC kann hier eine anlegen.'),
    isPreRaid(list.slots, files.items) && h('p', { class: 'note warn' }, 'Diese Liste enthält noch kein Item aus den Raids. WoWSims hat für diese Spec bisher nur eine Pre-Raid-Liste.'),
    list.change && h('p', { class: 'note' }, `Vom LC angepasst: ${stamp(list.change)}`),
    players.length > 0 && h('p', { class: 'note' }, `Gilt für ${players.map((raider) => raider.name).join(', ')}.`),
    editing && canEdit() ? renderEditor(list) : h('ul', { class: 'slots' }, ...filled.map((slot) => {
      const id = list.slots[slot];
      const own = list.change?.slots[slot] !== undefined;
      return h('li', {}, h('span', { class: 'slot' }, slot), h('div', {}, link(id), h('small', {}, source(files.items[id]))),
        h('span', { class: 'status' }, own ? 'vom LC' : ''),
        h('small', { class: 'worn' }, ...(own && list.base[slot] ? ['bei WoWSims ', link(list.base[slot])] : [])));
    })),
    changes.length > 0 && h('details', {}, h('summary', {}, 'Zuletzt bei WoWSims geändert'), h('ul', { class: 'changes' }, ...changes.slice(0, 20).map((change) =>
      h('li', {}, `${day(change.at, { day: '2-digit', month: '2-digit' })} ${change.slot}: `, change.from ? link(change.from) : 'leer', ' wurde ', change.to ? link(change.to) : 'leer')))),
  ].filter(Boolean));
}

// ---- Rahmen ----

function render() {
  const [view, spec] = location.hash.slice(1).split('/');
  const current = ['items', 'listen'].includes(view) ? view : 'spieler';
  for (const name of ['spieler', 'items', 'listen']) $(`view-${name}`).hidden = name !== current;
  for (const el of $('views').children) {
    if (el.hash === `#${current}`) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  }
  $('filters').hidden = current === 'listen';

  const text = $('f-text').value.trim().toLocaleLowerCase('de');
  const list = raiders.filter((raider) =>
    (!$('f-raid').value || raider.raid === ($('f-raid').value === 'offen' ? '' : $('f-raid').value)) &&
    (!$('f-class').value || raider.class === $('f-class').value));
  if (current === 'items') renderItems(list, text);
  else if (current === 'listen') renderList(Object.hasOwn(SPECS, spec) ? spec : Object.keys(SPECS)[0]);
  else {
    renderPlayers(list.filter((raider) => !text || [raider.name, ...raider.slots.filter((slot) => !slot.state).flatMap(({ item }) => [item?.name, item?.boss])]
      .filter(Boolean).join('\n').toLocaleLowerCase('de').includes(text)));
  }
  window.$WowheadPower?.refreshLinks?.();
}

$('filters').addEventListener('input', render);
$('filters').addEventListener('submit', (event) => event.preventDefault());
$('filters').addEventListener('reset', () => setTimeout(render));
$('spec').append(...groupBy(Object.keys(SPECS), (spec) => SPECS[spec].class).map(([cls, specs]) =>
  h('optgroup', { label: className(cls) }, ...specs.map((spec) => h('option', { value: spec }, SPECS[spec].name)))));
$('spec').addEventListener('change', () => { location.hash = `#listen/${$('spec').value}`; });
addEventListener('hashchange', () => { editing = false; if (state) render(); });

restoreView();
account('bis').then((member) => {
  me = member;
  if (me && state) render();
});
try {
  const [loaded, gear, items, wowsims] = await Promise.all([loadState(), ...['gear', 'items', 'wowsims'].map(loadFile)]);
  live = loaded.live;
  files = { gear, items, wowsims };
  setState(loaded.state);
  fillSelect('f-raid', [...state.raids.teams.map((team) => [team.id, team.name]), ['offen', teamName('')]]);
  fillSelect('f-class', Object.keys(CLASSES).map((key) => [key, className(key)]));
  const newest = Object.values(gear.players).map((player) => player.seen).sort().at(-1);
  $('stand').textContent = `Vergleicht die Ausrüstung aus den Logs und den vergebenen Loot mit der BiS-Liste der Mainspec. Letzter Log: ${newest ? day(newest.slice(0, 10)) : 'keiner'}. Taschen und Bank stehen nicht im Log.${live ? '' : ' Live-Daten gerade nicht erreichbar, das ist die letzte Sicherung.'}`;
  render();
} catch (error) {
  $('stand').textContent = `Daten konnten nicht geladen werden (${error.message})`;
}
