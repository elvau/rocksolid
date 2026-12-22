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
    slot: String(raw.slot ?? raw.equipLoc ?? ''),
    type: String(raw.type ?? raw.subType ?? ''),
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
    if (!old) stats.added++;
    else if (JSON.stringify(old) !== JSON.stringify(entry)) stats.updated++;
    byId.set(entry.id, entry);
  }
  const when = (entry) => `${entry.date} ${entry.time}`;
  const entries = [...byId.values()].sort(
    (a, b) => when(b).localeCompare(when(a)) || b.id.localeCompare(a.id),
  );
  return { entries, stats };
}

// Loot nach Mitternacht gehört noch zum Raid des Vorabends (Grenze 6 Uhr).
export function raidDay({ date, time }) {
  if (!time || Number(time.slice(0, 2)) >= 6) return date;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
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
