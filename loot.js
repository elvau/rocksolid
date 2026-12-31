// Reine Datenlogik, ohne DOM: Export einlesen, aufräumen, zusammenführen, zählen.

// Welche RCLootCouncil-Antwort zählt als was? Die erste passende Zeile gewinnt.
// Neue Buttons im Addon (z. B. "BiS") hier ergänzen, falls sie anders heißen.
const KINDS = [
  ['bis', /\bbis\b|best in slot/i],
  ['major', /major/i],
  ['minor', /minor/i],
  ['off', /off-?\s?spec|pvp/i],
];

// Wird komplett entfernt. Zusätzlich fliegt alles raus, was im Addon
// als "Award Reason" vergeben wurde (isAwardReason).
const JUNK = /disenchant|entzauber|vendor|händler|verkauf|bank\b|^(auto)?\s?pass$/i;

export const COUNTED = ['bis', 'major', 'minor'];

// Anzeigename: alle Schreibweisen aus Export (englischer Client) und Sync-Addon (INVTYPE_*).
const SLOT_NAMES = {
  Kopf: ['Head', 'INVTYPE_HEAD'],
  Hals: ['Neck', 'INVTYPE_NECK'],
  Schulter: ['Shoulder', 'INVTYPE_SHOULDER'],
  Rücken: ['Back', 'INVTYPE_CLOAK'],
  Brust: ['Chest', 'INVTYPE_CHEST', 'INVTYPE_ROBE'],
  Handgelenk: ['Wrist', 'INVTYPE_WRIST'],
  Hände: ['Hands', 'INVTYPE_HAND'],
  Taille: ['Waist', 'INVTYPE_WAIST'],
  Beine: ['Legs', 'INVTYPE_LEGS'],
  Füße: ['Feet', 'INVTYPE_FEET'],
  Finger: ['INVTYPE_FINGER'],
  Schmuck: ['Trinket', 'INVTYPE_TRINKET'],
  Waffenhand: ['Main Hand', 'INVTYPE_WEAPONMAINHAND'],
  Einhand: ['One-Hand', 'INVTYPE_WEAPON'],
  Zweihand: ['Two-Hand', 'INVTYPE_2HWEAPON'],
  Schildhand: ['Off Hand', 'INVTYPE_WEAPONOFFHAND', 'INVTYPE_SHIELD'],
  Nebenhand: ['Held In Off-hand', 'INVTYPE_HOLDABLE'],
  Distanz: ['Ranged', 'INVTYPE_RANGED', 'INVTYPE_RANGEDRIGHT', 'INVTYPE_THROWN'],
  Relikt: ['Relic', 'INVTYPE_RELIC'],
  Tasche: ['Bag', 'INVTYPE_BAG'],
  Quest: [],
  Sonstiges: [],
};
export const SLOTS = Object.keys(SLOT_NAMES);
const SLOT_BY_RAW = new Map(SLOTS.flatMap((slot) => [slot, ...SLOT_NAMES[slot]].map((raw) => [raw, slot])));

// Setteile haben im Spiel keinen Slot. Liste aus RCLootCouncil (Utils/tokenData.lua, Abschnitt Forever).
const TOKEN_SLOTS = {
  Brust: [279024, 279025, 279026],
  Schulter: [279028, 279029, 279030],
  Kopf: [279031, 279032, 279033],
  Hände: [279034, 279035, 279036],
  Beine: [279037, 279038, 279039],
  Füße: [279040, 279041, 279042],
};
const SLOT_BY_TOKEN = new Map(Object.entries(TOKEN_SLOTS).flatMap(([slot, ids]) => ids.map((id) => [id, slot])));
export const isToken = (itemID) => SLOT_BY_TOKEN.has(itemID);
const QUEST_ITEMS = new Set([18422, 18423]); // Kopf von Onyxia

function slotOf(raw) {
  const id = Number(raw.itemID);
  if (SLOT_BY_TOKEN.has(id)) return SLOT_BY_TOKEN.get(id);
  if (QUEST_ITEMS.has(id) || raw.subType === 'Quest') return 'Quest';
  return SLOT_BY_RAW.get(raw.slot ?? raw.equipLoc) ?? 'Sonstiges';
}

export function kindOf(entry) {
  const response = String(entry.response ?? '');
  if (String(entry.isAwardReason) === 'true' || JUNK.test(response)) return null;
  return KINDS.find(([, pattern]) => pattern.test(response))?.[0] ?? 'other';
}

function clean(raw) {
  const date = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(raw.date ?? '');
  const item = raw.item ?? raw.itemName;
  if (!raw.id || !raw.player || !item || !date) {
    throw new Error(`Eintrag nicht lesbar: ${JSON.stringify(raw).slice(0, 120)}`);
  }
  return {
    id: String(raw.id),
    player: String(raw.player),
    class: String(raw.class ?? ''),
    date: [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-'),
    time: String(raw.time ?? '').slice(0, 5),
    itemID: Number(raw.itemID) || 0,
    item: String(item),
    response: String(raw.response ?? ''),
    instance: String(raw.instance ?? '').replace(/-(\d+) Player$/, ' ($1)'),
    boss: String(raw.boss ?? ''),
    slot: slotOf(raw),
    owner: String(raw.owner ?? ''),
  };
}

export function parse(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error('Das ist kein gültiges JSON. Im Addon das Exportformat "JSON" wählen und alles kopieren.');
  }
  if (!Array.isArray(list)) throw new Error('JSON-Liste erwartet, wie sie RCLootCouncil exportiert.');
  return list;
}

const when = (entry) => `${entry.date} ${entry.time}`;
const descending = (a, b) => (a < b ? 1 : a > b ? -1 : 0); // localeCompare wäre bei tausenden Einträgen spürbar langsam
export const newestFirst = (a, b) => descending(when(a), when(b)) || descending(a.id, b.id);

// Führt einen Export mit dem Bestand zusammen. Gleiche ID = gleiche Vergabe, der Import gewinnt.
// Wurde eine Vergabe nachträglich zu Disenchant geändert, verschwindet sie auch aus dem Bestand.
export function merge(existing, incoming) {
  const byId = new Map(existing.map((entry) => [entry.id, entry]));
  const stats = { added: 0, updated: 0, junk: 0 };
  for (const raw of incoming) {
    if (kindOf(raw) === null) {
      stats.junk++;
      byId.delete(String(raw.id));
      continue;
    }
    const entry = clean(raw);
    const old = byId.get(entry.id);
    if (old && JSON.stringify(old) === JSON.stringify(entry)) continue;
    if (old) stats.updated++;
    else stats.added++;
    byId.set(entry.id, entry);
  }
  return { entries: [...byId.values()].sort(newestFirst), stats };
}

// Loot nach Mitternacht gehört noch zum Raid des Vorabends (Grenze 6 Uhr).
export function raidDay({ date, time }) {
  if (!time || Number(time.slice(0, 2)) >= 6) return date;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

// Legt die Korrekturen des Loot Council über die Daten aus dem Addon. Sie liegen getrennt
// vom Bestand, damit der nächste Sync sie nicht überschreibt:
//   added:  { id: Vergabe }   von Hand nachgetragen
//   awards: { id: { player, class, response, slot, raid, hidden, note, by, at } }   nur geänderte Felder und Kommentar,
//           hidden = vom LC gelöscht
export function applyEdits(entries, { added = {}, awards = {} } = {}, { keepHidden = false } = {}) {
  return [...entries, ...Object.values(added)]
    .map((entry) => {
      const { raid, hidden, by, at, note, ...fields } = awards[entry.id] ?? {};
      const manual = Object.hasOwn(added, entry.id);
      const edited = Object.hasOwn(awards, entry.id);
      return { ...entry, ...fields, ...(raid && { fixedRaid: raid }), hidden: Boolean(hidden), manual, edited, ...(edited && { change: { by, at, note } }) };
    })
    .filter((entry) => keepHidden || !(entry.hidden || kindOf(entry) === null))
    .sort(newestFirst);
}

// Ordnet jede Vergabe einem Raid zu. Eine Gruppe ist alles, was ein Lootmeister an einem Raidtag
// vergeben hat. Reihenfolge der Regeln:
//   1. manuelle Zuordnung durch das LC ("2026-12-20|Name": "raid-id" oder "ignore")
//   2. der Lootmeister ist einem Raid fest zugeordnet
//   3. Vertretung: die Gewinner haben deutlich überwiegend denselben Stammraid
//   4. nur ohne Lootmeister: an dem Tag gab es überhaupt nur einen Raid
// Sonst bleibt die Gruppe offen (raid = ''). Eine Korrektur an der einzelnen Vergabe geht immer vor.
export function assignRaids(entries, { teams = [], overrides = {} } = {}) {
  const teamOf = new Map(teams.flatMap((team) => team.owners.map((owner) => [owner, team.id])));

  // Bei persönlichem Loot steht der Gewinner selbst als Owner drin. Lootmeister ist nur,
  // wer an dem Tag auch Items an andere vergeben hat.
  const leads = new Set();
  for (const entry of entries) {
    if (entry.owner && entry.owner !== entry.player) leads.add(`${raidDay(entry)}|${entry.owner}`);
  }

  const isFixed = (entry) => teams.some((team) => team.id === entry.fixedRaid);
  const groups = new Map();
  for (const entry of entries) {
    if (isFixed(entry)) continue;
    const day = raidDay(entry);
    const known = teamOf.has(entry.owner) || leads.has(`${day}|${entry.owner}`);
    const lead = known ? entry.owner : '*';
    const key = `${day}|${lead}`;
    if (!groups.has(key)) groups.set(key, { key, day, lead, entries: [], raid: '', how: '' });
    groups.get(key).entries.push(entry);
  }

  // Raidtage je Spieler und Raid. Stammraid ist der mit den meisten, bei Gleichstand keiner.
  // So verwischt gelegentliches Aushelfen im anderen Raid die Zuordnung nicht.
  const daysIn = new Map(teams.map((team) => [team.id, new Map()]));
  const countDay = (id, entry) => {
    const players = daysIn.get(id);
    if (!players) return;
    if (!players.has(entry.player)) players.set(entry.player, new Set());
    players.get(entry.player).add(raidDay(entry));
  };
  for (const entry of entries.filter(isFixed)) countDay(entry.fixedRaid, entry);
  const setRaid = (group, raid, how) => Object.assign(group, { raid, how });
  const valid = (raid) => raid === 'ignore' || daysIn.has(raid);
  for (const group of groups.values()) {
    if (valid(overrides[group.key])) setRaid(group, overrides[group.key], 'manual');
    else if (teamOf.has(group.lead)) setRaid(group, teamOf.get(group.lead), 'lead');
    for (const entry of group.entries) countDay(group.raid, entry);
  }

  const homeRaid = (player) => {
    const [first, second] = [...daysIn]
      .map(([id, players]) => [id, players.get(player)?.size ?? 0])
      .sort((a, b) => b[1] - a[1]);
    return first && first[1] > (second?.[1] ?? 0) ? first[0] : '';
  };

  for (const group of [...groups.values()].filter((g) => !g.how)) {
    const winners = [...new Set(group.entries.map((entry) => entry.player))];
    const [best, second] = teams
      .map(({ id }) => [id, winners.filter((name) => homeRaid(name) === id).length])
      .sort((a, b) => b[1] - a[1]);
    const sameDay = new Set([...groups.values()]
      .filter((g) => g.day === group.day && (g.how === 'lead' || g.how === 'manual') && g.raid !== 'ignore')
      .map((g) => g.raid));
    if (best && best[1] >= 2 && best[1] >= 2 * (second?.[1] ?? 0)) setRaid(group, best[0], 'roster');
    else if (group.lead === '*' && sameDay.size === 1) setRaid(group, [...sameDay][0], 'only');
  }

  const raidOf = new Map([...groups.values()].flatMap((group) => group.entries.map((entry) => [entry.id, group])));
  return {
    entries: entries
      .map((entry) => ({
        ...entry,
        raid: isFixed(entry) ? entry.fixedRaid : raidOf.get(entry.id).raid,
      }))
      .filter((entry) => entry.raid !== 'ignore'),
    groups: [...groups.values()].sort((a, b) => b.key.localeCompare(a.key)),
  };
}

// "Onyxia's Lair (40)" und "Onyxia's Lair" sind dieselbe Instanz.
export const instanceName = (entry) => entry.instance.replace(/ \(\d+\)$/, '') || 'Ohne Instanz';

// Vorne steht die Instanz, in der zuletzt am meisten verteilt wurde (vier Wochen bis zum jüngsten Loot).
// So rückt eine neue Raidinstanz von allein nach vorn, und kleine wie Onyxia bleiben hinten.
export function instances(entries) {
  const time = (entry) => Date.parse(raidDay(entry));
  const newest = Math.max(...entries.map(time));
  const count = new Map();
  for (const entry of entries) {
    const name = instanceName(entry);
    count.set(name, (count.get(name) ?? 0) + (newest - time(entry) <= 28 * 86400_000 ? 1 : 0));
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

export function byPlayer(entries) {
  const players = new Map();
  for (const entry of entries) {
    let row = players.get(entry.player);
    if (!row) {
      row = { player: entry.player, class: entry.class, last: '', total: 0, items: [] };
      for (const kind of [...COUNTED, 'off', 'other']) row[kind] = 0;
      players.set(entry.player, row);
    }
    const kind = kindOf(entry);
    row[kind]++;
    row.items.push(entry);
    if (COUNTED.includes(kind)) {
      row.total++;
      if (raidDay(entry) > row.last) row.last = raidDay(entry);
    }
  }
  return [...players.values()];
}

// Offspec und Sonstige gehen bewusst nie in die Reihenfolge ein.
export function sortPlayers(rows, key = 'total', dir = -1) {
  const cmp = (a, b, k) => (typeof a[k] === 'number' ? a[k] - b[k] : a[k].localeCompare(b[k], 'de'));
  return [...rows].sort((a, b) => {
    for (const k of [key, 'total', ...COUNTED]) {
      const diff = cmp(a, b, k);
      if (diff) return diff * dir;
    }
    return a.player.localeCompare(b.player, 'de');
  });
}

// Stand für das Addon: eine Zeile je Vergabe, Felder mit Tab getrennt. Die Kopfzeile nennt die Zahl der Zeilen,
// damit das Addon einen unvollständigen Stand erkennt. Zweites Feld:
//   edit = Spieler, Klasse oder Antwort vom LC geändert,  gone = vom LC gelöscht,  leer = wie im Addon des Lootmeisters
export function forAddon({ loot, edits, raids }) {
  const ours = new Set(assignRaids(applyEdits(loot, edits), raids).entries.map((entry) => entry.id));
  const lines = applyEdits(loot, edits, { keepHidden: true })
    .filter((entry) => (entry.hidden ? !entry.manual : ours.has(entry.id) && entry.itemID))
    .map((entry) => {
      const patch = edits.awards[entry.id] ?? {};
      const flag = entry.hidden ? 'gone' : !entry.manual && (patch.player || patch.class || patch.response) ? 'edit' : '';
      const time = entry.time || '20:00';
      // RCLootCouncil sortiert nach dem Zeitstempel in der ID. Nachgetragene Vergaben haben keinen.
      const id = entry.manual ? `${Date.parse(`${entry.date}T${time}Z`) / 1000}-${Number(entry.id.slice(-9))}` : entry.id;
      return [id, flag, entry.player, entry.class, entry.date, time, entry.itemID, entry.item, entry.response, entry.instance, entry.boss, entry.owner]
        .map((value) => String(value).replace(/[\p{Cc}|]/gu, '')).join('\t'); // | leitet in WoW Farben und Links ein
    });
  return [`rocksolid\t1\t${lines.length}`, ...lines].join('\n');
}
