// Holt BiS-Listen und Ausrüstung und schreibt sie nach data/. Läuft jede Nacht als GitHub Action.
//   wowsims.json  BiS-Listen je Spec aus WoWSims Forever (MIT-Lizenz, https://github.com/wowsims/forever)
//   items.json    Name, Slot und Herkunft der Items, ebenfalls aus WoWSims
//   gear.json     getragene Items und gespielte Specs unserer Raider aus Warcraft Logs
//   armory.json   aktuelle Ausrüstung und Charakterbild aus Blizzards Arsenal
// Lässt sich etwas nicht vollständig lesen, bleibt die bisherige Datei stehen.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { SPECS, TARGETS } from '../bis.js';
import { armoryUrl } from '../ui.js';
import { ARMORY, WCL_GUILD } from '../config.js';

const WOWSIMS = 'https://raw.githubusercontent.com/wowsims/forever';
const KEEP_DAYS = 28; // so lange zählt ein Raidtag für die Spec
const DAY = 86_400_000;

const file = (name) => new URL(`../data/${name}.json`, import.meta.url);
const readData = async (name, empty) => {
  try { return JSON.parse(await readFile(file(name), 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return empty;
    throw error;
  }
};
// Eine Zeile je Eintrag, damit Git nur echte Änderungen zeigt.
const rows = (object) => `{\n${Object.entries(object).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}\n`;
const byKey = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)));

async function get(url, options = {}) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), ...options }).catch((error) => ({ ok: false, status: error.message }));
    if (response.ok) return response;
    if (attempt === 3 || (response.status >= 400 && response.status < 500)) throw new Error(`${new URL(url).hostname}: ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
  }
}

// ---- WoWSims ----

// Plätze in der Reihenfolge der *.gear.json und unter ihrem Namen in den *.siml.
const SIML = ['head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hands', 'waist', 'legs', 'feet',
  'finger1', 'finger2', 'trinket1', 'trinket2', 'main_hand', 'off_hand', 'ranged'];
// ItemType der Datenbank zu Slot. 13 sind Waffen, dort entscheidet handType, 14 ist Distanz und Relikt.
const TYPES = { 1: 'Kopf', 2: 'Hals', 3: 'Schulter', 4: 'Rücken', 5: 'Brust', 6: 'Handgelenk', 7: 'Hände', 8: 'Taille', 9: 'Beine', 10: 'Füße', 11: 'Finger', 12: 'Schmuck', 14: 'Distanz' };
const HANDS = { 1: 'Waffenhand', 2: 'Einhand', 3: 'Schildhand', 4: 'Zweihand' };

export function parseGear(text, names) {
  if (text.trimStart().startsWith('{')) {
    const { items } = JSON.parse(text);
    return Object.fromEntries(items.map((item, i) => [TARGETS[i], item?.id]).filter(([, id]) => id));
  }
  // Entweder nur Ausrüstung (*.gear.siml) oder eine ganze Vorlage mit dem Abschnitt "gear:".
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^gear:/.test(line));
  const end = start < 0 ? lines.length : lines.findIndex((line, i) => i > start && /^\S/.test(line));
  const slots = {};
  for (const line of lines.slice(start + 1, end < 0 ? undefined : end)) {
    const [, slot, name] = /^\s*([a-z_0-9]+)\s+([a-z_0-9]+)/.exec(line.replace(/#.*/, '')) ?? [];
    if (!SIML.includes(slot)) continue;
    const id = names[name] ?? Number(/^item_(\d+)$/.exec(name)?.[1]);
    if (!id) throw new Error(`Unbekanntes Item "${name}"`);
    slots[TARGETS[SIML.indexOf(slot)]] = id;
  }
  return slots;
}

function describeItem(item, zones, npcs) {
  const slot = item.type === 13 ? HANDS[item.handType] : TYPES[item.type];
  const source = (item.sources ?? []).map((entry) => {
    const [kind, value] = Object.entries(entry)[0] ?? [];
    if (kind === 'drop') return { zone: zones.get(value.zoneId) ?? '', boss: npcs.get(value.npcId) ?? value.otherName ?? '', raid: value.difficulty === 2 };
    return { zone: { crafted: 'Handwerk', quest: 'Quest', soldBy: 'Händler', rep: 'Ruf', pvp: 'PvP' }[kind] ?? '', boss: value.npcName ?? '' };
  }).sort((a, b) => Number(Boolean(b.raid)) - Number(Boolean(a.raid)))[0];
  return {
    name: item.name, slot, q: item.quality, ...(source?.zone && { zone: source.zone }), ...(source?.boss && { boss: source.boss }),
    ...(source?.raid && { raid: 1 }), ...(item.setName && { set: 1 }),
  };
}

// Gibt die Fehler einzelner Listen zurück. Für sie bleibt der bisherige Stand, alle anderen werden erneuert.
async function wowsims(worn) {
  const { sha, date } = await version();
  const raw = async (path) => (await get(`${WOWSIMS}/${sha}/${path}`)).text();
  const [db, names] = (await Promise.all([raw('assets/database/db.json'), raw('sim/siml/names.json')])).map((text) => JSON.parse(text));
  const items = new Map(db.items.map((item) => [item.id, item]));

  const before = await readData('wowsims', { lists: {}, changes: [] });
  const errors = [];
  const lists = Object.fromEntries((await Promise.all(Object.entries(SPECS).filter(([, { variants }]) => variants.length)
    .map(async ([spec, { variants }]) => [spec, Object.fromEntries((await Promise.all(variants.map(async ([id, , path]) => {
      try {
        const slots = parseGear(await raw(`ui/specs/${path}`), names.items);
        const count = Object.keys(slots).length;
        const unknown = Object.values(slots).filter((item) => !items.has(item));
        if (count < 14 || unknown.length) throw new Error(`${count} Slots, unbekannt: ${unknown.join(', ') || 'keine'}`);
        return [id, slots];
      } catch (error) {
        errors.push(new Error(`WoWSims ${path}: ${error.message}`));
        return [id, before.lists[spec]?.[id]];
      }
    }))).filter(([, slots]) => slots))]))));
  const today = new Date().toISOString().slice(0, 10);
  const changes = Object.entries(lists).flatMap(([spec, variants]) => Object.entries(variants).flatMap(([id, slots]) => {
    const old = before.lists[spec]?.[id];
    return old ? TARGETS.filter((slot) => old[slot] !== slots[slot])
      .map((slot) => ({ at: today, spec, variant: id, slot, from: old[slot] ?? 0, to: slots[slot] ?? 0 })) : [];
  }));
  const used = new Set([...Object.values(lists).flatMap((variants) => Object.values(variants).flatMap(Object.values)), ...worn]);
  const zones = new Map(db.zones.map(({ id, name }) => [id, name]));
  const npcs = new Map(db.npcs.map(({ id, name }) => [id, name]));
  const wanted = db.items.filter((item) => used.has(item.id) || (item.quality >= 3 && (item.scalingOptions?.[0]?.ilvl ?? 0) >= 55));
  const described = Object.fromEntries(wanted.map((item) => [item.id, describeItem(item, zones, npcs)]).filter(([, item]) => item.slot));

  // Der Stand ändert sich dort mehrmals am Tag. Geschrieben wird nur, wenn sich eine Liste geändert hat.
  if (changes.length || JSON.stringify(before.lists) !== JSON.stringify(lists)) {
    await writeFile(file('wowsims'), rows({ sha, date, lists, changes: [...changes, ...before.changes].slice(0, 100) }));
  }
  await writeFile(file('items'), rows(described));
  console.log(`WoWSims ${sha.slice(0, 7)}: ${Object.keys(lists).length} Specs, ${wanted.length} Items, ${changes.length} Änderungen.`);
  return errors;
}

// Ein fester Stand für alle Dateien, sonst passen Listen und Itemnamen mitten in einem Update nicht zusammen.
async function version() {
  const feed = await (await get('https://github.com/wowsims/forever/commits/master.atom')).text();
  const sha = /Commit\/([0-9a-f]{40})/.exec(feed)?.[1];
  const date = /<updated>(\d{4}-\d\d-\d\d)/.exec(feed)?.[1];
  if (!sha) throw new Error('Aktueller Stand von WoWSims nicht lesbar.');
  return { sha, date };
}

// ---- Warcraft Logs ----

const RULES = 2; // erhöhen, wenn sich ändert, welche Logs und Spieler zählen

// Reihenfolge der Ausrüstung im Log. Hemd und Wappenrock zählen nicht.
const LOG = ['Kopf', 'Hals', 'Schulter', null, 'Brust', 'Taille', 'Beine', 'Füße', 'Handgelenk', 'Hände',
  'Finger 1', 'Finger 2', 'Schmuck 1', 'Schmuck 2', 'Rücken', 'Waffenhand', 'Schildhand', 'Distanz', null];
const dayOf = (time) => new Date(time - 5 * 3_600_000).toISOString().slice(0, 10); // nach Mitternacht zählt zum Vorabend

// Trägt einen Log in den Bestand ein. Doppelte Logs desselben Abends ändern nichts, weil je Tag der höchste Wert zählt.
export function addReport(players, report, known) {
  const actors = new Map(report.masterData.actors.map((actor) => [actor.id, actor]));
  const events = report.events.data.filter((event) => event.gear?.length && actors.has(event.sourceID));
  const names = new Set(events.map((event) => actors.get(event.sourceID).name));
  // In fremden Raids, in denen nur Einzelne von uns mitgelaufen sind, zählen auch nur diese.
  const ours = [...names].filter((name) => known.has(name)).length >= names.size / 2;
  if (!ours) for (const name of names) if (!known.has(name)) names.delete(name);
  const entry = (name, type) => (players[name] ??= { class: type.toUpperCase(), seen: '', days: {}, worn: {}, items: [] });

  for (const event of events.sort((a, b) => a.timestamp - b.timestamp)) {
    const actor = actors.get(event.sourceID);
    if (!names.has(actor.name)) continue;
    const player = entry(actor.name, actor.subType);
    const worn = Object.fromEntries(LOG.map((slot, i) => [slot, event.gear[i]?.id]).filter(([slot, id]) => slot && id));
    // Zwei gleiche Ringe oder Waffen stehen zweimal in der Liste.
    for (const id of new Set(Object.values(worn))) {
      const missing = Object.values(worn).filter((item) => item === id).length - player.items.filter((item) => item === id).length;
      for (let i = 0; i < missing; i++) player.items.push(id);
    }
    const at = new Date(report.startTime + event.timestamp).toISOString().slice(0, 16);
    if (at >= player.seen) Object.assign(player, { seen: at, worn });
  }
  const date = dayOf(report.startTime);
  for (const group of Object.values(report.playerDetails?.data?.playerDetails ?? {})) {
    for (const { name, type, specs } of group) {
      if (!names.has(name)) continue;
      const played = (entry(name, type).days[date] ??= {});
      for (const { spec, count } of specs) played[spec] = Math.max(played[spec] ?? 0, count);
    }
  }
  return ours;
}

async function warcraftLogs() {
  const { WCL_CLIENT_ID: id, WCL_CLIENT_SECRET: secret } = process.env;
  const saved = await readData('gear', { reports: {}, players: {} });
  const old = saved.rules === RULES ? saved : { reports: {}, players: {} }; // nach geänderten Regeln alles neu lesen
  if (!id || !secret) {
    console.log('::warning::WCL_CLIENT_ID und WCL_CLIENT_SECRET fehlen, die Ausrüstung bleibt auf dem alten Stand.');
    return saved;
  }
  const { access_token: token } = await (await get('https://www.warcraftlogs.com/oauth/token', {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials' }),
    headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
  })).json();
  const query = async (text, variables = {}) => {
    const { data, errors } = await (await get('https://forever.warcraftlogs.com/api/v2/client', {
      method: 'POST', body: JSON.stringify({ query: text, variables }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    })).json();
    if (!data) throw new Error(`Warcraft Logs: ${errors?.[0]?.message ?? 'keine Daten'}`);
    return data; // einzelne Fehler, etwa ein unbekannter Name, lassen nur dieses Feld leer
  };

  const loot = await readData('loot', []);
  // Zur Gilde zählt, wer Loot bekommen hat. Alle anderen Spieler hier würden nach und nach fremde Raids mitbringen.
  const known = new Set(loot.map((entry) => entry.player));
  const since = Date.now() - KEEP_DAYS * DAY;

  // Nicht jeder Log hängt an der Gilde, deshalb auch die letzten Logs jedes Raiders.
  const fields = 'data { code startTime endTime zone { id } }';
  const names = [...known];
  const found = await query(
    `query (${names.map((_, i) => `$n${i}: String`).join(', ')}, $guild: Int) {
      reportData { reports(guildID: $guild, limit: 25) { ${fields} } }
      characterData { ${names.map((_, i) => `c${i}: character(name: $n${i}, serverSlug: "normal", serverRegion: "eu") { recentReports(limit: 8) { ${fields} } }`).join('\n')} }
    }`, { guild: WCL_GUILD, ...Object.fromEntries(names.map((name, i) => [`n${i}`, name])) });
  const reports = new Map([found.reportData.reports, ...Object.values(found.characterData).map((character) => character?.recentReports)]
    .flatMap((page) => page?.data ?? []).filter(({ zone, startTime }) => zone?.id >= 3001 && startTime > since)
    .map((report) => [report.code, report]));
  // Neue Logs und solche, die seit dem letzten Mal gewachsen sind.
  const fresh = [...reports.values()].filter(({ code, endTime }) => old.reports[code] !== endTime).sort((a, b) => a.startTime - b.startTime);

  const { players } = structuredClone(old);
  const done = { ...old.reports };
  let ours = 0;
  for (const { code, endTime } of fresh) {
    const { report } = (await query(`query ($code: String) { reportData { report(code: $code) { startTime
      fights(killType: Kills) { id } masterData { actors(type: "Player") { id name subType } }
      events(dataType: CombatantInfo, startTime: 0, endTime: 99999999999, limit: 5000) { data } } } }`, { code })).reportData;
    if (!report?.events?.data?.length) { done[code] = endTime; continue; }
    if (report.fights.length) {
      const more = await query('query ($code: String, $ids: [Int]) { reportData { report(code: $code) { playerDetails(fightIDs: $ids) } } }',
        { code, ids: report.fights.map((fight) => fight.id) });
      report.playerDetails = more.reportData.report.playerDetails;
    }
    if (addReport(players, report, known)) ours++;
    done[code] = endTime;
  }

  const oldest = new Date(since).toISOString().slice(0, 10);
  for (const player of Object.values(players)) {
    player.days = Object.fromEntries(Object.entries(player.days).filter(([date]) => date >= oldest).sort());
    player.items.sort((a, b) => a - b);
  }
  // Aushilfen ohne Loot verschwinden, wenn sie vier Wochen nicht mehr dabei waren.
  for (const name of Object.keys(players)) if (!known.has(name) && !Object.keys(players[name].days).length) delete players[name];
  const gear = {
    reports: Object.fromEntries(Object.entries(done).filter(([, end]) => end > since - 7 * DAY).sort()),
    players: byKey(players),
  };
  await writeFile(file('gear'), `{"rules": ${RULES},
"reports": ${JSON.stringify(gear.reports)},\n"players": ${rows(gear.players)}}\n`);
  const { rateLimitData } = await query('{ rateLimitData { pointsSpentThisHour limitPerHour } }');
  console.log(`Warcraft Logs: ${reports.size} Logs, ${fresh.length} neu, davon ${ours} von uns, ${Object.keys(players).length} Spieler, ${Math.round(rateLimitData.pointsSpentThisHour)} von ${rateLimitData.limitPerHour} Punkten.`);
  return gear;
}

// ---- Arsenal ----

const WORN = { head: 'Kopf', neck: 'Hals', shoulder: 'Schulter', back: 'Rücken', chest: 'Brust', wrist: 'Handgelenk', hand: 'Hände',
  waist: 'Taille', leg: 'Beine', foot: 'Füße', leftFinger: 'Finger 1', rightFinger: 'Finger 2', leftTrinket: 'Schmuck 1',
  rightTrinket: 'Schmuck 2', weapon: 'Waffenhand', offhand: 'Schildhand', ranged: 'Distanz' };
const QUALITY = ['POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];

// Die Seite eines Charakters enthält alle Angaben als JSON.
//   { at, race, image, gear: { slot: [itemID, Name, Qualität, Verzauberung] } }
export function readArmory(html, cls) {
  const json = /var characterProfileInitialState = (\{.*?\});?\s*<\/script>/s.exec(html)?.[1];
  if (!json) throw new Error('Seite nicht lesbar');
  const { character } = JSON.parse(json);
  if (character.class.enum !== cls) throw new Error(`Klasse ${character.class.enum} statt ${cls}`);
  const gear = Object.entries(WORN).filter(([key]) => character.gear[key]).map(([key, slot]) => {
    const { id, name, quality, enchantments = [] } = character.gear[key];
    const enchant = enchantments.map((entry) => entry.display_string.replace(/^Verzaubert: /, '')).join(', ');
    return [slot, [id, name, Math.max(0, QUALITY.indexOf(quality.type)), ...(enchant ? [enchant] : [])]];
  });
  return {
    at: character.lastUpdatedTimestamp.iso8601.slice(0, 10),
    race: /armory_bg_race_([a-z_]+)\.jpg$/.exec(character.render?.background?.url)?.[1] ?? '',
    image: /\/([a-z-]+\/character\/\d+\/\d+\/\d+)-main-raw\.png$/.exec(character.render?.foreground?.url)?.[1] ?? '',
    gear: Object.fromEntries(gear),
  };
}

// Je Nacht eine Seite pro Spieler der Lootliste, höchstens vier gleichzeitig. Blizzard braucht einige Sekunden je Seite.
async function blizzard() {
  const classes = new Map((await readData('loot', [])).map((entry) => [entry.player, entry.class]));
  const before = await readData('armory', {});
  const players = {};
  const failed = [];
  let read = 0;
  const queue = [...classes];
  const worker = async () => {
    while (queue.length) {
      const [name, cls] = queue.shift();
      try {
        const response = await fetch(armoryUrl(ARMORY, name), { signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        players[name] = readArmory(await response.text(), cls);
        read++;
      } catch (error) {
        failed.push(`${name} (${error.message})`);
        if (before[name]) players[name] = before[name];
        if (!read && failed.length >= 5) queue.length = 0; // Sperrt Blizzard den Abruf, nicht weiter anklopfen.
      }
    }
  };
  await Promise.all([1, 2, 3, 4].map(worker));
  if (classes.size && !read) throw new Error(`Arsenal: ${failed.join(', ')}`);
  await writeFile(file('armory'), rows(byKey(players)));
  console.log(`Arsenal: ${read} von ${classes.size} Spielern.`);
  // Einzelne fehlen immer wieder, etwa nach einer Umbenennung.
  if (failed.length) console.log(`::warning::Arsenal, nicht gelesen: ${failed.join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // Alle Quellen unabhängig: Fällt eine aus, kommen die anderen trotzdem an, und die Action meldet den Fehler.
  const errors = [];
  let gear = await readData('gear', { players: {} });
  try { gear = await warcraftLogs(); } catch (error) { errors.push(error); }
  try { errors.push(...await wowsims(Object.values(gear.players).flatMap((player) => player.items))); } catch (error) { errors.push(error); }
  try { await blizzard(); } catch (error) { errors.push(error); }
  for (const error of errors) console.log(`::error::${error.message}`);
  process.exitCode = errors.length ? 1 : 0;
}
