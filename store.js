// Alle Daten in Cloudflare D1. Jede Vergabe, jede Korrektur und jeder zugeordnete Raidtag ist eine eigene Zeile,
// deshalb schreibt ein Speichern nur, was sich wirklich geändert hat.
//
// meta.version wechselt bei jeder Änderung. Alle Schreibbefehle gelten nur, solange die Version noch die gelesene
// ist. So kann niemand den Stand eines anderen überschreiben. Leere Version = noch nicht eingerichtet.
import { applyOps, normalize } from './council.js';
import { newestFirst } from './loot.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), version TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, name TEXT NOT NULL, discord TEXT NOT NULL, text TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sync_keys (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, used TEXT NOT NULL)',
  "INSERT OR IGNORE INTO meta (id, version) VALUES (1, '')",
];
const CURRENT = '(SELECT version FROM meta)';
const CHUNK = 1000; // Zeilen je Befehl, D1 erlaubt höchstens 2 MB je Wert

export class NotReady extends Error {}
export class Conflict extends Error {}
export class Invalid extends Error {}

// Fertige Zeilen der Vergaben. Der Gratis-Tarif erlaubt wenig Rechenzeit, und die meisten ändern sich nie.
const lootRecords = new WeakMap();
function lootRecord(entry) {
  if (!lootRecords.has(entry)) lootRecords.set(entry, [`loot\n${entry.id}`, ['loot', entry.id, JSON.stringify(entry)]]);
  return lootRecords.get(entry);
}

function toRecords({ loot, edits, raids, bis, members }) {
  return new Map([...loot.map(lootRecord), ...[
    ...Object.entries(edits.added).map(([id, entry]) => ['added', id, entry]),
    ...Object.entries(edits.awards).map(([id, edit]) => ['award', id, edit]),
    ...Object.entries(raids.overrides).map(([key, raid]) => ['day', key, raid]),
    ['raids', 'teams', raids.teams],
    ...Object.entries(bis.lists).map(([spec, list]) => ['bis-list', spec, list]),
    ...Object.entries(bis.players).map(([name, player]) => ['bis-player', name, player]),
    ...Object.entries(bis.own).map(([name, list]) => ['bis-own', name, list]),
    ...Object.entries(members).map(([id, member]) => ['member', id, member]),
  ].map(([kind, id, value]) => [`${kind}\n${id}`, [kind, id, JSON.stringify(value)]])]);
}

function toState(records) {
  const pick = (wanted) => [...records.values()].filter(([kind]) => kind === wanted).map(([, id, data]) => [id, JSON.parse(data)]);
  return normalize({
    loot: pick('loot').map(([, entry]) => entry).sort(newestFirst),
    edits: { added: Object.fromEntries(pick('added')), awards: Object.fromEntries(pick('award')) },
    raids: { teams: pick('raids')[0]?.[1], overrides: Object.fromEntries(pick('day')) },
    bis: { lists: Object.fromEntries(pick('bis-list')), players: Object.fromEntries(pick('bis-player')), own: Object.fromEntries(pick('bis-own')) },
    members: Object.fromEntries(pick('member')),
  });
}

// Solange die Version gleich bleibt, kostet ein Aufruf eine gelesene Zeile statt aller.
let cache = { version: '' };

async function load(db) {
  try {
    const now = await db.prepare('SELECT version FROM meta').first('version');
    if (!now) throw new NotReady();
    if (now === cache.version) return cache;
    const [meta, rows] = await db.batch([db.prepare('SELECT version FROM meta'), db.prepare('SELECT kind, id, data FROM records')]);
    const records = new Map(rows.results.map(({ kind, id, data }) => [`${kind}\n${id}`, [kind, id, data]]));
    cache = { version: meta.results[0].version, records, state: toState(records) };
    return cache;
  } catch (error) {
    if (/no such table/i.test(error.message)) throw new NotReady();
    throw error;
  }
}

export async function read(db) {
  const { version, state } = await load(db);
  return { version, state };
}

// Schreibt den Unterschied zwischen zwei Ständen in einer Transaktion.
async function write(db, version, before, after, { name, discord = '', text }) {
  const upserts = [...after].filter(([key, [, , data]]) => before.get(key)?.[2] !== data).map(([, record]) => record);
  const deletes = [...before].filter(([key]) => !after.has(key)).map(([, [kind, id]]) => [kind, id]);
  if (!upserts.length && !deletes.length && version) return version;

  const next = crypto.randomUUID();
  const statements = [];
  for (let i = 0; i < upserts.length; i += CHUNK) {
    statements.push(db.prepare(`INSERT INTO records (kind, id, data)
      SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?1) WHERE ${CURRENT} = ?2
      ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data`).bind(JSON.stringify(upserts.slice(i, i + CHUNK)), version));
  }
  if (deletes.length) {
    statements.push(db.prepare(`DELETE FROM records WHERE ${CURRENT} = ?2
      AND (kind, id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(?1))`).bind(JSON.stringify(deletes), version));
  }
  statements.push(
    db.prepare(`INSERT INTO log (at, name, discord, text) SELECT ?1, ?2, ?3, ?4 WHERE ${CURRENT} = ?5`)
      .bind(new Date().toISOString(), name, discord, text, version),
    db.prepare('UPDATE meta SET version = ?1 WHERE version = ?2').bind(next, version),
  );
  const results = await db.batch(statements);
  if (!results.at(-1).meta.changes) throw new Conflict();
  return next;
}

// Wendet Änderungen an und speichert sie. War jemand schneller, wird auf dessen Stand noch einmal angewendet.
// Das geht gefahrlos, weil jede Änderung mit gleichem Stempel wiederholt dasselbe Ergebnis liefert.
export async function change(db, ops, author, describe = (summary) => summary.join('\n')) {
  const stamp = { by: author.name, at: new Date().toISOString().slice(0, 16) };
  for (let attempt = 0; attempt < 5; attempt++) {
    const { version, records, state } = await load(db);
    let result;
    try {
      result = applyOps(state, ops, stamp, author.discord);
    } catch (error) {
      throw new Invalid(error.message);
    }
    const after = toRecords(result.state);
    try {
      const saved = await write(db, version, records, after, { ...author, text: describe(result.summary, records, after) });
      cache = { version: saved, records: after, state: result.state };
      return { before: records, after, state: result.state };
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
    }
  }
  throw new Conflict();
}

// Legt die Tabellen an und übernimmt einmalig den Stand aus den Dateien. Bestehende Daten bleiben unberührt.
export async function setup(db, files, author) {
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  const wanted = toRecords(files);
  const count = `Vergaben ${files.loot.length}, Korrekturen ${Object.keys(files.edits.awards).length}, Raidgruppen ${files.raids.teams.length}`;
  await write(db, '', new Map(), wanted, { ...author, text: `Datenbank eingerichtet: ${count}` });
  const { records } = await load(db);
  const same = records.size === wanted.size && [...wanted].every(([key, [, , data]]) => records.get(key)?.[2] === data);
  if (!same) throw new Error('Datenbank und Dateien stimmen nach der Übernahme nicht überein.');
  return count;
}

export async function history(db) {
  return (await db.prepare('SELECT at, name, text FROM log ORDER BY id DESC LIMIT 100').all()).results;
}

// Schlüssel für Loot-Sync. Gespeichert wird nur der Hash, lesen kann den Schlüssel danach niemand mehr.
async function hashKey(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function listKeys(db) {
  return (await db.prepare('SELECT id, name, by, at, used FROM sync_keys ORDER BY at').all()).results;
}
const logKey = (db, author, text) => db.prepare('INSERT INTO log (at, name, discord, text) VALUES (?1, ?2, ?3, ?4)')
  .bind(new Date().toISOString(), author.name, author.discord, text);
export async function createKey(db, name, key, author) {
  await db.batch([
    db.prepare("INSERT INTO sync_keys (id, hash, name, by, at, used) VALUES (?1, ?2, ?3, ?4, ?5, '')")
      .bind(crypto.randomUUID(), await hashKey(key), name, author.name, new Date().toISOString()),
    logKey(db, author, `Sync-Schlüssel "${name}" erstellt`),
  ]);
}
export async function revokeKey(db, id, author) {
  const name = await db.prepare('SELECT name FROM sync_keys WHERE id = ?1').bind(id).first('name');
  if (!name) return;
  await db.batch([db.prepare('DELETE FROM sync_keys WHERE id = ?1').bind(id), logKey(db, author, `Sync-Schlüssel "${name}" gesperrt`)]);
}
export async function useKey(db, key) {
  try {
    return await db.prepare('UPDATE sync_keys SET used = ?2 WHERE hash = ?1 RETURNING name')
      .bind(await hashKey(key), new Date().toISOString()).first('name');
  } catch (error) {
    if (/no such table/i.test(error.message)) throw new NotReady();
    throw error;
  }
}
