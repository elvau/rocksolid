import { WCL_GUILD } from './config.js';
import { SPECS, TARGETS, compare, isPreRaid, listFor } from './bis.js';
import { applyEdits, assignRaids, isToken } from './loot.js';
import { $, CLASSES, classColor, className, day, fillSelect, groupBy, h, itemLink, plural, wowhead } from './ui.js';
import { account, loadFile, loadRequests, loadState, restoreView, save } from './session.js';

let live = true;
let state; // { loot, edits, raids, bis } wie vom Server
let files; // { gear, items, wowsims } aus data/
let raiders = [];
let me = null; // { name, council }, wenn angemeldet
let requests = {}; // { mine, members }: eigene Anfrage, für das LC auch die der anderen
let editing = false; // BiS-Liste gerade in Bearbeitung
const open = new Set();

const specName = (spec) => `${SPECS[spec].name}-${className(SPECS[spec].class)}`;
const teamName = (id) => state.raids.teams.find((team) => team.id === id)?.name ?? 'Nicht zugeordnet';
const link = (id) => itemLink({ itemID: id, item: files.items[id]?.name ?? `Item ${id}` });
const source = (item) => [item?.boss, item?.zone].filter(Boolean).join(' · ') || 'Herkunft unbekannt';
const canEdit = () => Boolean(me?.council && live);
const date = (at) => day(at.slice(0, 10), { day: '2-digit', month: '2-digit', year: 'numeric' });
const stamp = ({ note, by, at }) => `${note} (${by}, ${date(at)})`;
const ownInfo = (own) => `${own.note} (eingereicht am ${date(own.at)}, freigegeben von ${own.ok})`;

function setState(next) {
  state = next;
  const awards = assignRaids(applyEdits(state.loot, state.edits), state.raids).entries;
  raiders = compare({ ...files, bis: state.bis, awards, isToken });
}

async function submit(op, message, path) {
  message.textContent = '';
  try {
    const { mine, members, ...next } = await save(op, path);
    requests = { mine, members };
    setState(next);
    editing = false;
    render();
  } catch (error) {
    message.textContent = error.message;
  }
}

// ---- Spieler ----

const STATE = { worn: 'hat', won: 'bekommen', '': 'fehlt' };

function slotRow({ slot, id, item, state: status, worn }, own) {
  return h('li', { class: status ? 'has' : 'missing' },
    h('span', { class: 'slot' }, slot), h('div', {}, link(id), h('small', {}, source(item), own?.slots[slot] !== undefined && ' · eigene Wahl')),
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
    const chips = missing.map(({ slot, id }) => h('a', { class: 'chip', href: wowhead({ itemID: id }), target: '_blank', rel: 'noopener', tabindex: '-1' }, slot));
    return h('li', { class: isOpen ? 'open' : null },
      h('div', { class: 'row-raider', onclick: (event) => { if (!event.target.closest('a')) toggle(); } },
        h('button', { type: 'button', class: 'who', style: classColor(raider.class), 'aria-expanded': String(isOpen), 'data-player': raider.name },
          h('span', {}, raider.name, ' ', h('small', {}, raider.spec ? SPECS[raider.spec].name : className(raider.class), raider.list?.own && ', eigene Liste'))),
        total ? h('div', { class: 'progress' }, h('b', {}, `${raider.have} von ${total}`), h('progress', { max: total, value: raider.have, 'aria-label': `${raider.name}: BiS-Slots` })) : h('span', { class: 'none' }, 'Noch keine BiS-Liste'),
        h('div', { class: 'chips' }, ...(isPreRaid(raider.list?.slots ?? {}, files.items) ? [h('small', {}, 'Nur Pre-Raid-Liste')] : chips.length ? [h('small', {}, 'Fehlt aus Raids:'), ...chips] : []))),
      isOpen && h('div', { class: 'detail' },
        h('p', { class: 'note' }, [
          raider.spec ? `Mainspec ${SPECS[raider.spec].name}${fixed ? `, vom LC festgelegt: ${stamp(fixed)}` : ' nach den Logs der letzten vier Wochen'}.` : 'In den Logs der letzten vier Wochen nicht dabei.',
          raider.seen ? `Zuletzt im Log am ${day(raider.seen.slice(0, 10))}.` : '',
        ].filter(Boolean).join(' '), ' ', raider.spec && h('a', { href: `#listen/${raider.spec}` }, 'Zur BiS-Liste')),
        raider.list?.own && h('p', { class: 'note' }, `Eigene Liste: ${ownInfo(raider.list.own)}`),
        h('ul', { class: 'slots' }, ...raider.slots.map((slot) => slotRow(slot, raider.list.own))),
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

// spec, slots: Vorbelegung, variant: gewählte Ausgangsliste, base(variant): womit verglichen wird,
// send({ variant, slots, note }, message): slots enthält nur die Abweichungen von base.
function renderEditor({ spec, slots: start, variant: chosen, base, note: text = '', hint, action, send, extra }) {
  const message = h('p', { class: 'bad', role: 'status' });
  const { variants } = SPECS[spec];
  const inputs = {};
  const fill = (slots) => { for (const slot of TARGETS) inputs[slot].value = label(slots[slot]); };
  const variant = h('select', { onchange: () => variant.value && fill(files.wowsims.lists[spec][variant.value]) },
    !chosen && h('option', { value: '' }, 'Nicht ändern'), ...variants.map(([id, name]) => h('option', { value: id }, name)));
  variant.value = chosen ?? '';
  const note = h('input', { type: 'text', maxlength: '200', required: '', autocomplete: 'off', placeholder: hint });
  note.value = text;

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
  fill(start);

  return h('form', { class: 'editor', onsubmit: (event) => {
    event.preventDefault();
    try {
      const before = base(variant.value);
      const slots = {};
      for (const slot of TARGETS) {
        const id = readItem(inputs[slot].value, slot);
        if (id !== (before[slot] ?? 0)) slots[slot] = id;
      }
      send({ variant: variant.value, slots, note: note.value.trim() }, message);
    } catch (error) {
      message.textContent = error.message;
    }
  } },
  variants.length > 1 && h('label', {}, 'Ausgangsliste von WoWSims, füllt alle Slots neu', variant),
  h('div', { class: 'fields' }, ...fields, h('label', { class: 'wide' }, 'Kommentar, für alle sichtbar', note)),
  message,
  h('div', { class: 'row' }, h('button', { class: 'primary' }, action),
    h('button', { type: 'button', onclick: () => { editing = false; render(); } }, 'Abbrechen'), extra?.(message)),
  ...lists);
}

const listEditor = (list) => renderEditor({
  spec: list.spec, slots: list.slots, variant: list.variant, note: list.change?.note, hint: 'z. B. nach Wowhead-Liste vom 23.12.', action: 'Speichern',
  base: (variant) => files.wowsims.lists[list.spec]?.[variant] ?? {},
  send: (change, message) => submit({ type: 'bisList', spec: list.spec, ...change }, message),
  extra: (message) => list.change && h('button', { type: 'button', class: 'danger', onclick: () => submit({ type: 'bisList', spec: list.spec }, message) }, 'LC-Änderungen verwerfen'),
});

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
    players.length > 0 && h('p', { class: 'note' }, `Gilt für ${players.map((raider) => raider.name + (raider.list.own ? ' (mit eigener Liste)' : '')).join(', ')}.`),
    editing && canEdit() ? listEditor(list) : h('ul', { class: 'slots' }, ...filled.map((slot) => {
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

// ---- Meine Liste ----

// Zeigt, was eine eigene Liste an der Standardliste ändert.
function differences({ spec, slots }) {
  const standard = listFor(spec, files.wowsims, state.bis).slots;
  const item = (id) => (id ? link(id) : 'leer');
  return h('ul', { class: 'slots' }, ...TARGETS.filter((slot) => slots[slot] !== undefined).map((slot) => h('li', {},
    h('span', { class: 'slot' }, slot), h('div', {}, item(slots[slot]), slots[slot] > 0 && h('small', {}, source(files.items[slots[slot]]))),
    h('span', { class: 'status' }, 'statt'), h('small', { class: 'worn' }, item(standard[slot])))));
}

function claimForm() {
  const message = h('p', { class: 'bad', role: 'status' });
  const names = raiders.map((raider) => raider.name).sort((a, b) => a.localeCompare(b, 'de'));
  const select = h('select', { required: '' }, h('option', { value: '' }, 'Bitte wählen'), ...names.map((name) => h('option', { value: name }, name)));
  if (names.includes(me.name)) select.value = me.name;
  return h('form', { class: 'spec-form', onsubmit: (event) => {
    event.preventDefault();
    submit({ type: 'claim', player: select.value }, message, 'mine');
  } }, h('label', {}, 'Mein Charakter ', select), h('button', { class: 'primary' }, 'Das bin ich'), message);
}

function renderMine() {
  const { mine } = requests;
  const box = $('mine');
  if (!me) return box.replaceChildren(h('p', { class: 'note' }, 'Weichst du von der BiS-Liste deiner Spec ab, etwa wegen PvP-Rang oder Beruf? Melde dich oben mit Discord an und reiche deine eigene Liste ein. Sie gilt, sobald das LC sie freigibt.'));
  if (!live || mine === undefined) return box.replaceChildren(h('p', { class: 'note' }, 'Die Daten sind gerade nicht erreichbar. Bitte später noch einmal versuchen.'));
  const reply = mine?.reply && h('p', { class: 'note warn' }, `Antwort vom LC: ${mine.reply}`);
  if (!mine?.player) {
    return box.replaceChildren(h('h2', {}, 'Welcher Charakter bist du?'), ...[reply].filter(Boolean),
      h('p', { class: 'note' }, 'Das LC bestätigt deine Wahl einmal. Die Liste kannst du gleich danach einreichen.'), claimForm());
  }
  const raider = raiders.find(({ name }) => name === mine.player);
  const spec = raider?.spec;
  const own = spec && raider.list.own;
  const wanted = mine.list ?? own;
  const message = h('p', { class: 'bad', role: 'status' });
  const button = (text, onclick, cls) => h('button', { type: 'button', class: cls, onclick }, text);
  const standard = spec && listFor(spec, files.wowsims, state.bis).slots;
  const change = () => { requests = { ...requests, mine: { ...mine, player: '' } }; render(); };
  return box.replaceChildren(...[
    h('div', { class: 'head' }, h('h2', {}, mine.player, spec && ` (${specName(spec)})`),
      spec && !editing && button(wanted ? 'Eigene Liste bearbeiten' : 'Eigene Liste anlegen', () => { editing = true; render(); }, 'primary')),
    reply,
    !mine.ok && h('p', { class: 'note' }, 'Das LC muss noch bestätigen, dass das dein Charakter ist.'),
    !spec && h('p', { class: 'note' }, 'Für diesen Charakter ist noch keine Spec bekannt. Das LC kann sie in der Spielerliste festlegen.'),
    mine.list && h('p', { class: 'note warn' }, `Wartet auf Freigabe durch das LC: ${mine.list.note} (${date(mine.list.at)})${own ? '. Bis dahin gilt deine bisherige eigene Liste.' : '. Bis dahin gilt die Standardliste.'}`),
    !mine.list && own && h('p', { class: 'note' }, `Deine eigene Liste gilt: ${ownInfo(own)}`),
    spec && !wanted && !editing && h('p', { class: 'note' }, 'Für dich gilt die Standardliste deiner Spec. In einer eigenen Liste tauschst du nur die Slots, die bei dir anders sind.'),
    spec && editing && renderEditor({
      spec, slots: { ...standard, ...(wanted?.spec === spec && wanted.slots) }, base: () => standard, note: wanted?.note,
      hint: 'z. B. PvP-Rang 12 bis Februar, Schneider', action: 'Zur Freigabe schicken',
      send: ({ slots, note }, error) => {
        if (Object.keys(slots).length) submit({ type: 'ownList', spec, slots, note }, error, 'mine');
        else error.textContent = 'Deine Liste ist gleich der Standardliste. Bitte mindestens einen Slot ändern.';
      },
    }),
    !editing && wanted && differences(wanted),
    !editing && h('div', { class: 'row' },
      wanted && button('Zurück zur Standardliste', () => submit({ type: 'ownList', spec, slots: {} }, message, 'mine')),
      button('Anderer Charakter', change)),
    message,
  ].filter(Boolean));
}

// ---- Anfragen an das LC ----

function requestRow(title, details, accept, refuse, op, needNote = 'Begründung, sieht der Spieler') {
  const message = h('p', { class: 'bad', role: 'status' });
  const note = h('input', { type: 'text', maxlength: '200', required: '', autocomplete: 'off' });
  return h('li', {}, h('h3', {}, title), ...details,
    h('form', { class: 'spec-form', onsubmit: (event) => { event.preventDefault(); submit({ ...op, note: note.value.trim() }, message); } },
      accept && h('button', { type: 'button', class: 'primary', onclick: () => submit({ ...op, ok: true }, message) }, accept),
      h('label', { class: 'grow' }, needNote, note), h('button', {}, refuse), message));
}

function renderRequests() {
  const all = Object.entries(requests.members ?? {}).filter(([, member]) => member.player);
  const waiting = all.filter(([, member]) => member.list || !member.ok);
  const own = Object.entries(state.bis.own);
  const known = all.filter(([, member]) => member.ok);
  const part = (title, rows, empty) => [h('h2', {}, title), rows.length ? h('ul', { class: 'requests' }, ...rows) : h('p', { class: 'note' }, empty)];
  $('requests').replaceChildren(
    ...part('Wartet auf euch', waiting.map(([id, member]) => {
      const claim = member.ok ? '' : `Discord-Name: ${member.name}. Mit der Freigabe bestätigt ihr auch, dass ${member.player} zu diesem Konto gehört.`;
      if (!member.list) return requestRow(member.player, [h('p', { class: 'note' }, `${member.name} (Discord) möchte ${member.player} zugeordnet werden.`)], 'Bestätigen', 'Ablehnen', { type: 'member', id });
      return requestRow(`${member.player}, ${specName(member.list.spec)}`, [
        h('p', { class: 'note' }, `Begründung: ${member.list.note} (${date(member.list.at)})`), claim && h('p', { class: 'note' }, claim), differences(member.list),
      ].filter(Boolean), 'Freigeben', 'Ablehnen', { type: 'memberList', id, seen: JSON.stringify(member.list) });
    }), 'Keine offenen Anfragen.'),
    ...part('Freigegebene eigene Listen', own.map(([player, list]) => requestRow(`${player}, ${specName(list.spec)}`,
      [h('p', { class: 'note' }, ownInfo(list)), differences(list)], '', 'Entfernen', { type: 'bisOwn', player })), 'Noch keine.'),
    ...part('Zugeordnete Charaktere', known.map(([id, member]) => requestRow(member.player,
      [h('p', { class: 'note' }, `Discord-Name: ${member.name}, bestätigt von ${member.ok}`)], '', 'Zuordnung lösen', { type: 'member', id })), 'Noch keine.'));
}

// ---- Rahmen ----

function render() {
  const [view, spec] = location.hash.slice(1).split('/');
  const current = ['items', 'listen', 'meine'].includes(view) || (view === 'anfragen' && me?.council) ? view : 'spieler';
  for (const name of ['spieler', 'items', 'listen', 'meine', 'anfragen']) $(`view-${name}`).hidden = name !== current;
  for (const el of $('views').children) {
    if (el.hash === `#${current}`) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  }
  $('filters').hidden = !['spieler', 'items'].includes(current);
  const waiting = Object.values(requests.members ?? {}).filter((member) => member.player && (member.list || !member.ok)).length;
  $('nav-anfragen').hidden = !me?.council;
  $('nav-anfragen').textContent = waiting ? `Anfragen (${waiting})` : 'Anfragen';

  const text = $('f-text').value.trim().toLocaleLowerCase('de');
  const list = raiders.filter((raider) =>
    (!$('f-raid').value || raider.raid === ($('f-raid').value === 'offen' ? '' : $('f-raid').value)) &&
    (!$('f-class').value || raider.class === $('f-class').value));
  if (current === 'items') renderItems(list, text);
  else if (current === 'meine') renderMine();
  else if (current === 'anfragen') renderRequests();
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

$('logs').href = `https://forever.warcraftlogs.com/guild/id/${WCL_GUILD}`;
restoreView();
account('bis').then(async (member) => {
  me = member;
  if (me) requests = await loadRequests().catch(() => ({}));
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
  $('stand').textContent = `Ausrüstung aus den Logs und vergebener Loot im Vergleich zur BiS-Liste der Mainspec. Letzter Log: ${newest ? day(newest.slice(0, 10)) : 'keiner'}. Taschen und Bank stehen nicht im Log.${live ? '' : ' Live-Daten gerade nicht erreichbar, das ist die letzte Sicherung.'}`;
  render();
} catch (error) {
  $('stand').textContent = `Daten konnten nicht geladen werden (${error.message})`;
}
