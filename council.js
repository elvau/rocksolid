// Änderungen des Loot Council. Dieselbe Funktion läuft im Browser (Vorschau) und auf dem Server
// (Prüfung und Speichern). Der Server vertraut dem Browser nicht, deshalb wird hier alles geprüft.
import { SPECS, TARGETS } from './bis.js';
import { SLOTS, kindOf, merge } from './loot.js';
import { className } from './ui.js';

export const CLASSES = ['DRUID', 'HUNTER', 'MAGE', 'PALADIN', 'PRIEST', 'ROGUE', 'SHAMAN', 'WARLOCK', 'WARRIOR'];
export const RESPONSES = ['BiS', 'Major Upgrade', 'Minor Upgrade', 'Offspec/PVP'];
const RESERVED = ['ignore', 'offen', 'alle'];

const fail = (message) => { throw new Error(message); };
const text = (value, label, max = 80) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\p{Cc}<>]/u.test(value)) {
    fail(`${label} fehlt oder ist ungültig.`);
  }
  return value.trim();
};
const oneOf = (value, list, label) => (list.includes(value) ? value : fail(`${label} ist ungültig.`));
const validId = (id) => (/^(\d+|m)-\d+$/.test(id) ? id : fail('Unbekannte Vergabe.'));

// Kommentare landen immer als Textknoten auf der Seite, deshalb sind hier auch < und > erlaubt ("Retri > Prot").
const comment = (value) => {
  if (typeof value !== 'string' || !value.trim()) fail('Bitte einen Kommentar angeben.');
  if (value.length > 200 || /\p{Cc}/u.test(value)) fail('Der Kommentar ist zu lang oder enthält ungültige Zeichen.');
  return value.trim();
};

const FIELDS = {
  player: (v) => text(v, 'Spieler', 60),
  class: (v) => oneOf(v, CLASSES, 'Klasse'),
  response: (v) => (kindOf({ response: text(v, 'Antwort') }) ? v.trim() : fail('Antwort ist ungültig.')),
  slot: (v) => oneOf(v, SLOTS, 'Slot'),
  raid: (v, raids) => oneOf(v, raids.teams.map((team) => team.id), 'Raidgruppe'),
};

const OPS = {
  // Korrektur einer Vergabe, immer mit Kommentar. patch enthält nur Abweichungen vom Original.
  // Beides leer = Original wiederherstellen. Eine gelöschte Vergabe ist danach wieder da.
  award(state, { id, patch, note }, stamp) {
    validId(id);
    const original = state.loot.find((entry) => entry.id === id) ?? state.edits.added[id] ?? fail('Unbekannte Vergabe.');
    const clean = {};
    for (const [key, check] of Object.entries(FIELDS)) {
      if (patch?.[key] === undefined) continue;
      const value = check(patch[key], state.raids);
      if (value !== original[key]) clean[key] = value;
    }
    const what = `${original.item} (${clean.player ?? original.player})`;
    const action = state.edits.awards[id]?.hidden ? 'wiederhergestellt' : Object.keys(clean).length ? 'geändert' : 'kommentiert';
    if (!Object.keys(clean).length && !note) {
      delete state.edits.awards[id];
      return `${what} zurückgesetzt`;
    }
    state.edits.awards[id] = { ...clean, note: comment(note), ...stamp };
    const changes = Object.keys(clean).map((key) => (key === 'raid' ? 'Raidgruppe' : `${original[key]} zu ${clean[key]}`));
    return `${what} ${[action, ...changes].join(', ')}: ${state.edits.awards[id].note}`;
  },

  add(state, { id, entry, note }, stamp) {
    if (!/^m-\d{10,16}$/.test(id)) fail('Vergabe konnte nicht angelegt werden.');
    const date = String(entry?.date);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) fail('Datum ist ungültig.');
    const itemID = Number(entry.itemID) || 0;
    if (!Number.isSafeInteger(itemID) || itemID < 0) fail('Item-ID ist ungültig.');
    state.edits.added[id] = {
      id,
      player: FIELDS.player(entry.player),
      class: FIELDS.class(entry.class),
      date,
      time: '',
      itemID,
      item: text(entry.item, 'Item'),
      response: FIELDS.response(entry.response),
      instance: entry.instance ? text(entry.instance, 'Instanz') : '',
      boss: entry.boss ? text(entry.boss, 'Boss') : '',
      slot: FIELDS.slot(entry.slot),
      owner: '',
    };
    state.edits.awards[id] = { raid: FIELDS.raid(entry.raid, state.raids), note: comment(note), ...stamp };
    return `${state.edits.added[id].item} (${state.edits.added[id].player}) nachgetragen: ${state.edits.awards[id].note}`;
  },

  // Löschen ist ein Vermerk (hidden) bei den Korrekturen, der Datensatz selbst bleibt. Im Addon steht die Vergabe
  // ja weiterhin, ohne den Vermerk brächte der nächste Sync sie zurück. So lässt sie sich auch wiederherstellen.
  remove(state, { id, note }, stamp) {
    validId(id);
    const original = state.loot.find((entry) => entry.id === id) ?? state.edits.added[id] ?? fail('Unbekannte Vergabe.');
    const edit = state.edits.awards[id];
    state.edits.awards[id] = { ...edit, hidden: true, note: comment(note), ...stamp };
    return `${original.item} (${edit?.player ?? original.player}) gelöscht: ${state.edits.awards[id].note}`;
  },

  // Ein Raidtag eines Lootmeisters gehört zu einem Raid. Leer = wieder automatisch.
  group(state, { key, raid }) {
    if (!/^\d{4}-\d\d-\d\d\|[^\p{Cc}<>]{1,60}$/u.test(key)) fail('Raidtag ist ungültig.');
    if (raid) state.raids.overrides[key] = oneOf(raid, ['ignore', ...state.raids.teams.map((team) => team.id)], 'Raidgruppe');
    else delete state.raids.overrides[key];
    return `Raidtag ${key.replace('|', ', ')} zugeordnet`;
  },

  teams(state, { teams }) {
    if (!Array.isArray(teams) || !teams.length || teams.length > 6) fail('Es braucht eine bis sechs Raidgruppen.');
    const clean = teams.map((team) => ({
      id: /^[a-z0-9-]{1,30}$/.test(team?.id) && !RESERVED.includes(team.id) ? team.id : fail('Raidgruppen-Kürzel ist ungültig.'),
      name: text(team.name, 'Name der Raidgruppe', 40),
      owners: Array.isArray(team.owners) && team.owners.length <= 10
        ? team.owners.map((owner) => text(owner, 'Lootmeister', 60)) : fail('Lootmeister sind ungültig.'),
    }));
    const unique = (list) => new Set(list).size === list.length;
    if (!unique(clean.map((team) => team.id))) fail('Zwei Raidgruppen haben dasselbe Kürzel.');
    if (!unique(clean.flatMap((team) => team.owners))) fail('Ein Lootmeister kann nur einer Raidgruppe fest zugeordnet sein.');
    state.raids.teams = clean;
    return 'Raidgruppen angepasst';
  },

  // BiS-Liste einer Spec: Variante von WoWSims und abweichende Slots. Ohne beides gilt wieder WoWSims allein.
  bisList(state, { spec, variant = '', slots = {}, note }, stamp) {
    if (!Object.hasOwn(SPECS, spec)) fail('Unbekannte Spec.');
    const variants = SPECS[spec].variants.map(([id]) => id);
    if (variant && !variants.includes(variant)) fail('Unbekannte Liste.');
    const clean = {};
    for (const [slot, id] of Object.entries(slots)) {
      if (!TARGETS.includes(slot) || !Number.isSafeInteger(id) || id < 0 || id > 1e7) fail('Item ist ungültig.');
      clean[slot] = id;
    }
    const what = `BiS-Liste ${className(SPECS[spec].class)} ${SPECS[spec].name}`;
    if (!note && !Object.keys(clean).length && (!variant || variant === variants[0])) {
      delete state.bis.lists[spec];
      return `${what} zurückgesetzt`;
    }
    state.bis.lists[spec] = { ...(variant && { variant }), slots: clean, note: comment(note), ...stamp };
    return `${what} geändert (${Object.keys(clean).join(', ') || 'Variante'}): ${state.bis.lists[spec].note}`;
  },

  // Mainspec eines Spielers festlegen. Leer = wieder nach den Logs.
  bisPlayer(state, { player, spec, note }, stamp) {
    const name = FIELDS.player(player);
    if (name === '__proto__') fail('Spieler ist ungültig.');
    if (!spec) {
      delete state.bis.players[name];
      return `Mainspec von ${name} wieder automatisch`;
    }
    if (!Object.hasOwn(SPECS, spec)) fail('Unbekannte Spec.');
    state.bis.players[name] = { spec, note: comment(note), ...stamp };
    return `Mainspec von ${name} ist ${SPECS[spec].name}: ${state.bis.players[name].note}`;
  },

  import(state, { list }) {
    if (!Array.isArray(list) || list.length > 5000) fail('Import ist ungültig.');
    const { entries, stats } = merge(state.loot, list);
    state.loot = entries;
    return `Import: ${stats.added} neu, ${stats.updated} geändert, ${stats.junk} aussortiert`;
  },
};

// state: { loot, edits, raids }. Gibt einen neuen Stand zurück oder wirft mit verständlicher Meldung.
export function applyOps(state, ops, stamp) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 300) fail('Keine oder zu viele Änderungen.');
  // loot wird nie verändert, nur ersetzt. Eine Kopie würde bei tausenden Vergaben unnötig Zeit kosten.
  const { loot, ...rest } = state;
  const next = normalize({ loot, ...structuredClone(rest) });
  const summary = ops.map((op) => (Object.hasOwn(OPS, op?.type) ? OPS[op.type](next, op, stamp) : fail('Unbekannte Änderung.')));
  return { state: next, summary };
}

export function normalize({ loot, edits, raids, bis }) {
  return {
    loot,
    edits: { added: edits?.added ?? {}, awards: edits?.awards ?? {} },
    raids: { teams: raids?.teams ?? [], overrides: raids?.overrides ?? {} },
    bis: { lists: bis?.lists ?? {}, players: bis?.players ?? {} },
  };
}

// Dateiinhalte der Sicherung im Repo. Eine Vergabe pro Zeile, damit Git nur echte Änderungen zeigt.
export const FILES = {
  loot: ['data/loot.json', (loot) => `[\n${loot.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`],
  edits: ['data/edits.json', (edits) => `${JSON.stringify(edits, null, 1)}\n`],
  raids: ['data/raids.json', (raids) => `${JSON.stringify(raids, null, 2)}\n`],
  bis: ['data/bis.json', (bis) => `${JSON.stringify(bis, null, 1)}\n`],
};
