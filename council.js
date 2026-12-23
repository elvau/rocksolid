// Änderungen des Loot Council. Dieselbe Funktion läuft im Browser (Vorschau) und auf dem Server
// (Prüfung und Speichern). Der Server vertraut dem Browser nicht, deshalb wird hier alles geprüft.
import { SLOTS, kindOf, merge } from './loot.js';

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

const FIELDS = {
  player: (v) => text(v, 'Spieler', 60),
  class: (v) => oneOf(v, CLASSES, 'Klasse'),
  response: (v) => (kindOf({ response: text(v, 'Antwort') }) ? v.trim() : fail('Antwort ist ungültig.')),
  slot: (v) => oneOf(v, SLOTS, 'Slot'),
  raid: (v, raids) => oneOf(v, raids.teams.map((team) => team.id), 'Raid'),
  hidden: (v) => (v === true ? true : fail('Ungültiger Wert für Ausblenden.')),
};

const OPS = {
  // Korrektur einer Vergabe. patch enthält nur Abweichungen vom Original; leer = Original wiederherstellen.
  award(state, { id, patch }, stamp) {
    validId(id);
    const original = state.loot.find((entry) => entry.id === id) ?? state.edits.added[id] ?? fail('Unbekannte Vergabe.');
    const clean = {};
    for (const [key, check] of Object.entries(FIELDS)) {
      if (patch?.[key] === undefined) continue;
      const value = check(patch[key], state.raids);
      if (value !== original[key]) clean[key] = value;
    }
    if (Object.keys(clean).length) state.edits.awards[id] = { ...clean, ...stamp };
    else delete state.edits.awards[id];
    return `${original.item} (${clean.player ?? original.player}) ${Object.keys(clean).length ? 'geändert' : 'zurückgesetzt'}`;
  },

  add(state, { id, entry }, stamp) {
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
    state.edits.awards[id] = { raid: FIELDS.raid(entry.raid, state.raids), ...stamp };
    return `${state.edits.added[id].item} (${state.edits.added[id].player}) nachgetragen`;
  },

  // Nur von Hand Nachgetragenes lässt sich löschen. Alles aus dem Addon wird ausgeblendet.
  remove(state, { id }) {
    const entry = state.edits.added[validId(id)];
    if (!entry) return 'Bereits gelöscht';
    delete state.edits.added[id];
    delete state.edits.awards[id];
    return `${entry.item} (${entry.player}) gelöscht`;
  },

  // Ein Raidtag eines Lootmeisters gehört zu einem Raid. Leer = wieder automatisch.
  group(state, { key, raid }) {
    if (!/^\d{4}-\d\d-\d\d\|[^\p{Cc}<>]{1,60}$/u.test(key)) fail('Raidtag ist ungültig.');
    if (raid) state.raids.overrides[key] = oneOf(raid, ['ignore', ...state.raids.teams.map((team) => team.id)], 'Raid');
    else delete state.raids.overrides[key];
    return `Raidtag ${key.replace('|', ', ')} zugeordnet`;
  },

  // Loot aus dieser Instanz bleibt sichtbar, zählt aber nicht (extra) oder wieder normal.
  instance(state, { name, extra }) {
    text(name, 'Instanz');
    const others = state.raids.extra.filter((other) => other !== name);
    state.raids.extra = extra === true ? [...others, name].sort() : others;
    return `${name} ${extra === true ? 'zählt nicht mehr' : 'zählt wieder'}`;
  },

  teams(state, { teams }) {
    if (!Array.isArray(teams) || !teams.length || teams.length > 6) fail('Es braucht einen bis sechs Raids.');
    const clean = teams.map((team) => ({
      id: /^[a-z0-9-]{1,30}$/.test(team?.id) && !RESERVED.includes(team.id) ? team.id : fail('Raid-Kürzel ist ungültig.'),
      name: text(team.name, 'Raidname', 40),
      owners: Array.isArray(team.owners) && team.owners.length <= 10
        ? team.owners.map((owner) => text(owner, 'Lootmeister', 60)) : fail('Lootmeister sind ungültig.'),
    }));
    const unique = (list) => new Set(list).size === list.length;
    if (!unique(clean.map((team) => team.id))) fail('Zwei Raids haben dasselbe Kürzel.');
    if (!unique(clean.flatMap((team) => team.owners))) fail('Ein Lootmeister kann nur einem Raid fest zugeordnet sein.');
    state.raids.teams = clean;
    return 'Raids angepasst';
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
  const next = normalize(structuredClone(state));
  const summary = ops.map((op) => (Object.hasOwn(OPS, op?.type) ? OPS[op.type](next, op, stamp) : fail('Unbekannte Änderung.')));
  return { state: next, summary };
}

export function normalize({ loot, edits, raids }) {
  return {
    loot,
    edits: { added: edits?.added ?? {}, awards: edits?.awards ?? {} },
    raids: { teams: raids?.teams ?? [], overrides: raids?.overrides ?? {}, extra: raids?.extra ?? [] },
  };
}

// Dateiinhalte, wie sie im Repo liegen. Eine Vergabe pro Zeile, darauf verlässt sich auch Loot-Sync.
export const FILES = {
  loot: ['data/loot.json', (loot) => `[\n${loot.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`],
  edits: ['data/edits.json', (edits) => `${JSON.stringify(edits, null, 1)}\n`],
  raids: ['data/raids.json', (raids) => `${JSON.stringify(raids, null, 2)}\n`],
};
