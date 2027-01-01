import test from 'node:test';
import assert from 'node:assert/strict';
import { SPECS, TARGETS, compare, isPreRaid, listFor, mainSpec } from './bis.js';
import { applyOps, normalize } from './council.js';
import { addReport, parseGear, readArmory } from './sync/bis.mjs';

const items = {
  1: { name: 'Krone', slot: 'Kopf', zone: 'Hyjal', raid: 1, set: 1 }, 2: { name: 'Ring', slot: 'Finger', zone: 'Hyjal', raid: 1 },
  3: { name: 'Gürtel', slot: 'Taille', zone: 'Handwerk' }, 4: { name: 'Neuer Gürtel', slot: 'Taille', zone: 'Hyjal', raid: 1 },
};
const wowsims = { lists: { 'shaman-enhancement': { bis: { Kopf: 1, Taille: 3, 'Finger 1': 2, 'Finger 2': 2 } } } };
const empty = { lists: {}, players: {} };
const gear = (over) => ({ players: { A: { class: 'SHAMAN', seen: '2026-12-20T21:00', days: { '2026-12-20': { Enhancement: 5, Restoration: 1 } }, worn: { Taille: 9 }, items: [2, 9], ...over } } });
const award = (over) => ({ player: 'A', class: 'SHAMAN', itemID: 7, slot: 'Hände', raid: 'a', ...over });
const run = (over) => compare({ gear: gear(), items, wowsims, bis: empty, awards: [award()], isToken: (id) => id === 100, ...over })[0];
const states = (raider) => Object.fromEntries(raider.slots.map(({ slot, state }) => [slot, state]));
const stamp = { by: 'Micky', at: '2026-12-23T20:00' };
const start = () => normalize({ loot: [] });
const save = (op, state = start()) => applyOps(state, [op], stamp).state;

test('Vergleich: getragen, vergeben, fehlt, zweimal derselbe Ring', () => {
  assert.deepEqual(states(run()), { Kopf: '', Taille: '', 'Finger 1': 'worn', 'Finger 2': '' });
  const raider = run({ gear: gear({ items: [2, 2] }), awards: [award({ itemID: 3, slot: 'Taille' })] });
  assert.deepEqual(states(raider), { Kopf: '', Taille: 'won', 'Finger 1': 'worn', 'Finger 2': 'worn' });
  assert.equal(raider.have, 3);
});

test('Tier-Token zählt nur für das Setteil im selben Slot', () => {
  assert.equal(states(run({ awards: [award({ itemID: 100, slot: 'Kopf' })] })).Kopf, 'won');
  assert.equal(states(run({ awards: [award({ itemID: 100, slot: 'Brust' })] })).Kopf, '');
  assert.equal(states(run({ awards: [award({ itemID: 7, slot: 'Kopf' })] })).Kopf, '');
});

test('Wer ohne Loot nur selten dabei war, fehlt', () => {
  const days = (n) => gear({ days: Object.fromEntries([...Array(n)].map((_, i) => [`2026-12-1${i}`, { Enhancement: 1 }])) });
  assert.equal(run({ gear: days(2), awards: [] }), undefined);
  assert.equal(run({ gear: days(3), awards: [] }).name, 'A');
});

test('Mainspec aus den Logs, vom LC überschrieben', () => {
  assert.equal(mainSpec('A', gear().players.A, empty), 'shaman-enhancement');
  const { bis } = save({ type: 'bisPlayer', player: 'A', spec: 'shaman-restoration', note: 'wechselt' });
  assert.equal(mainSpec('A', gear().players.A, bis), 'shaman-restoration');
  assert.equal(mainSpec('B', undefined, empty), '');
});

test('LC-Änderung liegt über WoWSims und übersteht ein Update', () => {
  const { bis } = save({ type: 'bisList', spec: 'shaman-enhancement', variant: 'bis', slots: { Taille: 4, Kopf: 0 }, note: 'Besser' });
  assert.deepEqual(listFor('shaman-enhancement', wowsims, bis).slots, { Taille: 4, 'Finger 1': 2, 'Finger 2': 2 });
  const update = { lists: { 'shaman-enhancement': { bis: { Kopf: 1, Taille: 5, 'Finger 1': 6 } } } };
  assert.deepEqual(listFor('shaman-enhancement', update, bis).slots, { Taille: 4, 'Finger 1': 6 });
  const reset = save({ type: 'bisList', spec: 'shaman-enhancement' }, { ...start(), bis });
  assert.deepEqual(reset.bis.lists, {});
});

test('Heiler ohne Liste bei WoWSims, Pre-Raid-Listen werden erkannt', () => {
  assert.deepEqual(listFor('druid-restoration', wowsims, empty).slots, {});
  assert.equal(isPreRaid({ Taille: 3 }, items), true);
  assert.equal(isPreRaid({ Taille: 3, Kopf: 1 }, items), false);
  assert.equal(isPreRaid({}, items), false);
});

test('Ungültiges und Fehlendes wird abgelehnt', () => {
  const list = { type: 'bisList', spec: 'warrior-fury', variant: '2h', slots: {}, note: 'x' };
  const bad = [
    { ...list, note: '' }, { ...list, spec: 'gibtsnicht' }, { ...list, spec: '__proto__' }, { ...list, variant: '3h' },
    { ...list, slots: { Tasche: 1 } }, { ...list, slots: { Kopf: -1 } }, { ...list, slots: { Kopf: '<b>' } },
    { type: 'bisPlayer', player: 'A', spec: 'mage-fire' }, { type: 'bisPlayer', player: '__proto__', spec: 'mage-fire', note: 'x' },
    { type: 'bisPlayer', player: 'A', spec: 'toString', note: 'x' },
  ];
  for (const op of bad) assert.throws(() => save(op), Error, JSON.stringify(op));
  assert.equal(save(list).bis.lists['warrior-fury'].variant, '2h');
});

test('Listen von WoWSims: JSON, reine Ausrüstung und ganze Vorlage', () => {
  const names = { crown: 1, band_ilvl60: 2, belt: 3 };
  assert.deepEqual(parseGear('{"items":[{"id":1},{},{"id":5,"enchant":9}]}', names), { Kopf: 1, Schulter: 5 });
  assert.deepEqual(parseGear('siml 1\n\nhead  crown + arcanum\nfinger2 band_ilvl60\n', names), { Kopf: 1, 'Finger 2': 2 });
  assert.deepEqual(parseGear('siml 1\nspec x\n\ngear:\n  head crown\n  bonus_stats()\n\nitem_swap:\n  waist belt\n', names), { Kopf: 1 });
  assert.throws(() => parseGear('head unbekannt', names), /unbekannt/);
});

test('Logs: doppelter Log ändert nichts, Fremde bleiben draußen', () => {
  const slots = (id) => Array.from({ length: 19 }, (_, i) => ({ id: i === 0 ? id : i === 10 || i === 11 ? 2 : 0 }));
  const report = (names) => ({
    startTime: Date.parse('2026-12-20T23:30:00Z'), masterData: { actors: names.map((name, id) => ({ id, name, subType: 'Shaman' })) },
    events: { data: names.map((_, id) => ({ sourceID: id, timestamp: 1000, gear: slots(1) })) },
    playerDetails: { data: { playerDetails: { dps: names.map((name) => ({ name, type: 'Shaman', specs: [{ spec: 'Enhancement', count: 4 }] })) } } },
  });
  const players = {};
  addReport(players, report(['A', 'Neu']), new Set(['A']));
  const once = structuredClone(players);
  addReport(players, report(['A', 'Neu']), new Set(['A']));
  assert.deepEqual(players, once);
  assert.deepEqual(players.A, { class: 'SHAMAN', seen: '2026-12-20T23:30', days: { '2026-12-20': { Enhancement: 4 } }, worn: { Kopf: 1, 'Finger 1': 2, 'Finger 2': 2 }, items: [1, 2, 2] });
  addReport(players, report(['A', 'X', 'Y', 'Z']), new Set(['A']));
  assert.deepEqual(Object.keys(players), ['A', 'Neu']);
});

test('Jede Spec hat gültige Angaben', () => {
  assert.equal(TARGETS.length, 17);
  for (const [key, { class: cls, variants }] of Object.entries(SPECS)) {
    assert.equal(key.split('-')[0], cls.toLowerCase());
    assert.equal(new Set(variants.map(([id]) => id)).size, variants.length);
  }
});

const act = (state, op, discord, by = 'Discord-Name') => applyOps(state, [op], { by, at: '2026-12-23T20:00' }, discord).state;
const claim = { type: 'claim', player: 'A' };
const own = { type: 'ownList', spec: 'shaman-enhancement', slots: { Kopf: 9 }, note: 'PvP' };
const seen = (state, id) => JSON.stringify(state.members[id].list);

test('Eigene Liste gilt erst nach Freigabe und nur für diesen Spieler', () => {
  let state = act(act(start(), claim, '1'), own, '1');
  assert.deepEqual(state.bis.own, {});
  assert.equal(listFor('shaman-enhancement', wowsims, state.bis, 'A').slots.Kopf, 1);
  state = act(state, { type: 'memberList', id: '1', ok: true, seen: seen(state, '1') }, '9', 'LC');
  assert.equal(state.members['1'].ok, 'LC');
  assert.equal(listFor('shaman-enhancement', wowsims, state.bis, 'A').slots.Kopf, 9);
  assert.equal(listFor('shaman-enhancement', wowsims, state.bis, 'B').slots.Kopf, 1);
  assert.equal(listFor('shaman-elemental', wowsims, state.bis, 'A').own, undefined);
  assert.ok(!JSON.stringify(state.bis).includes('Discord-Name'));
  // Eine neue Fassung wartet wieder, bis dahin gilt die alte.
  state = act(state, { ...own, slots: { Kopf: 8 } }, '1');
  assert.equal(state.bis.own.A.slots.Kopf, 9);
  state = act(state, { type: 'ownList', slots: {} }, '1');
  assert.deepEqual([state.bis.own, state.members['1'].list], [{}, undefined]);
});

test('Freigabe gilt nur für den geprüften Stand, Ablehnen braucht eine Begründung', () => {
  const state = act(act(start(), claim, '1'), own, '1');
  const old = seen(state, '1');
  const changed = act(state, { ...own, slots: { Kopf: 7 } }, '1');
  assert.throws(() => act(changed, { type: 'memberList', id: '1', ok: true, seen: old }, '9'), /inzwischen geändert/);
  assert.throws(() => act(state, { type: 'memberList', id: '1', ok: false, seen: old }, '9'), /Kommentar/);
  const refused = act(state, { type: 'memberList', id: '1', ok: false, seen: old, note: 'Nein' }, '9');
  assert.deepEqual([refused.members['1'].reply, refused.members['1'].list, refused.bis.own], ['Nein', undefined, {}]);
});

test('Ein Charakter gehört höchstens einem Mitglied', () => {
  let state = act(act(act(start(), claim, '1'), claim, '2'), own, '2');
  // Wer nicht bestätigt ist, kann die freigegebene Liste eines anderen nicht entfernen.
  state = act(state, { type: 'member', id: '1', ok: true }, '9', 'LC');
  assert.deepEqual([state.members['1'].ok, state.members['2'].player, state.members['2'].list], ['LC', '', undefined]);
  assert.throws(() => act(state, claim, '2'), /schon jemandem zugeordnet/);
  assert.throws(() => act(state, own, '2'), /Charakter wählen/);
  assert.throws(() => act(state, own, '3'), /gibt es nicht mehr/);
  assert.throws(() => act(state, claim, ''), /nicht lesbar/);
  state = act(state, { type: 'member', id: '1', ok: false, note: 'Falsch' }, '9');
  assert.equal(act(state, claim, '2').members['2'].player, 'A');
});

test('Unbestätigte Anfrage lässt eine fremde freigegebene Liste stehen', () => {
  const state = start();
  state.bis.own.A = { spec: 'shaman-enhancement', slots: { Kopf: 9 }, note: 'x', at: '', ok: 'LC' };
  assert.ok(act(act(state, claim, '2'), { type: 'ownList', slots: {} }, '2').bis.own.A);
});

test('Arsenal: Ausrüstung, Verzauberung und Bild aus der Seite', () => {
  const page = (character) => `<script>var characterProfileInitialState = ${JSON.stringify({ character })};</script><script>x = {};</script>`;
  const character = {
    class: { enum: 'SHAMAN' }, lastUpdatedTimestamp: { iso8601: '2027-01-01T20:47:38Z' },
    gear: {
      head: { id: 1, name: 'Krone', quality: { type: 'EPIC' }, enchantments: [{ display_string: 'Verzaubert: Tempo +1%' }] },
      shirt: { id: 2, name: 'Hemd', quality: { type: 'COMMON' } },
      offhand: { id: 3, name: 'Schild', quality: { type: 'RARE' } },
    },
    render: {
      background: { url: 'https://render.worldofwarcraft.com/profile-backgrounds/v2/armory_bg_race_night_elf.jpg' },
      foreground: { url: 'https://render.worldofwarcraft.com/forever-eu/character/1/2/3-main-raw.png' },
    },
  };
  assert.deepEqual(readArmory(page(character), 'SHAMAN'), {
    at: '2027-01-01', race: 'night_elf', image: 'forever-eu/character/1/2/3',
    gear: { Kopf: [1, 'Krone', 4, 'Tempo +1%'], Schildhand: [3, 'Schild', 3] },
  });
  assert.throws(() => readArmory(page(character), 'DRUID'), /Klasse/); // gleicher Name, anderer Charakter
  assert.equal(readArmory(page({ ...character, render: { foreground: { url: 'https://anderswo.example/x.png' } } }), 'SHAMAN').image, '');
  assert.throws(() => readArmory('<html>Wartung</html>', 'SHAMAN'), /nicht lesbar/);
});
