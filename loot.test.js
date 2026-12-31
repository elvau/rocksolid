import test from 'node:test';
import assert from 'node:assert/strict';
import { assignRaids, byPlayer, instances, kindOf, merge, parse, raidDay, sortPlayers, forAddon } from './loot.js';

const award = (over) => ({
  id: '1-1', player: 'A', class: 'MAGE', date: '2026/12/20', time: '21:00:00', itemID: 1,
  itemName: 'Ding', response: 'Major Upgrade', isAwardReason: 'false', instance: 'Hyjal Summit-20 Player', ...over,
});

test('Antworten werden richtig eingeordnet', () => {
  const kind = (response, isAwardReason = 'false') => kindOf({ response, isAwardReason });
  assert.equal(kind('BiS'), 'bis');
  assert.equal(kind('Best in Slot'), 'bis');
  assert.equal(kind('Major Upgrade'), 'major');
  assert.equal(kind('Minor Upgrade'), 'minor');
  assert.equal(kind('Offspec/PVP'), 'off');
  assert.equal(kind('Offline or RCLootCouncil not installed'), 'other');
  assert.equal(kind('Disenchant'), null);
  assert.equal(kind('Vendor'), null);
  assert.equal(kind('Gildenbank'), null);
  assert.equal(kind('Irgendwas', 'true'), null);
});

test('Import fügt hinzu, aktualisiert und räumt auf', () => {
  const first = merge([], [award(), award({ id: '1-2' }), award({ id: '1-3', response: 'Disenchant', isAwardReason: 'true' })]);
  assert.deepEqual(first.stats, { added: 2, updated: 0, junk: 1 });
  assert.equal(first.entries[0].instance, 'Hyjal Summit (20)');

  const again = merge(first.entries, [award()]);
  assert.deepEqual(again.stats, { added: 0, updated: 0, junk: 0 });

  const changed = merge(first.entries, [award({ player: 'B' }), award({ id: '1-2', response: 'Disenchant', isAwardReason: 'true' })]);
  assert.deepEqual(changed.stats, { added: 0, updated: 1, junk: 1 });
  assert.deepEqual(changed.entries.map((e) => e.player), ['B']);
});

test('Aufgeräumte Daten überstehen einen erneuten Import unverändert', () => {
  const { entries } = merge([], [award()]);
  assert.deepEqual(merge([], parse(JSON.stringify(entries))).entries, entries);
});

test('Offspec zählt nicht für Summe, letzten Loot und Reihenfolge', () => {
  const { entries } = merge([], [
    award({ id: '1', player: 'Offspec', response: 'Offspec/PVP' }),
    award({ id: '2', player: 'Offspec', response: 'Offspec/PVP' }),
    award({ id: '3', player: 'Minor', response: 'Minor Upgrade' }),
    award({ id: '4', player: 'Major' }),
  ]);
  const rows = sortPlayers(byPlayer(entries));
  assert.deepEqual(rows.map((r) => r.player), ['Major', 'Minor', 'Offspec']);
  assert.deepEqual([rows[2].total, rows[2].off, rows[2].last], [0, 2, '']);
});

test('Loot nach Mitternacht zählt zum Vorabend', () => {
  assert.equal(raidDay({ date: '2027-01-01', time: '00:15' }), '2026-12-31');
  assert.equal(raidDay({ date: '2026-12-20', time: '23:50' }), '2026-12-20');
});

test('Slots: Export, Addon-Kürzel, Setteile und bereits gespeicherte Werte', () => {
  const slot = (over) => merge([], [award(over)]).entries[0].slot;
  assert.equal(slot({ equipLoc: 'Waist' }), 'Taille');
  assert.equal(slot({ equipLoc: undefined, slot: 'INVTYPE_ROBE' }), 'Brust');
  assert.equal(slot({ equipLoc: '', itemID: 279042 }), 'Füße');
  assert.equal(slot({ slot: 'Schulter' }), 'Schulter');
  assert.equal(slot({ equipLoc: '', subType: 'Quest' }), 'Quest');
  assert.equal(slot({ equipLoc: '' }), 'Sonstiges');
});

const CONFIG = { teams: [{ id: 'a', name: 'A', owners: ['LeadA'] }, { id: 'b', name: 'B', owners: ['LeadB'] }] };
const raids = (list, config = CONFIG) => {
  const { entries } = merge([], list.map(([date, owner, player], i) => award({ id: `${i}`, date, owner, player })));
  const { groups, entries: kept } = assignRaids(entries, config);
  return { kept, of: Object.fromEntries(groups.map((g) => [g.key, `${g.raid}:${g.how}`])) };
};
const REGULAR = [
  ['2026/12/10', 'LeadA', 'P1'], ['2026/12/10', 'LeadA', 'P2'], ['2026/12/10', 'LeadA', 'P3'],
  ['2026/12/10', 'LeadB', 'Q1'], ['2026/12/10', 'LeadB', 'Q2'],
];

test('Zwei Raids am selben Tag werden über den Lootmeister getrennt', () => {
  assert.deepEqual(raids(REGULAR).of, { '2026-12-10|LeadA': 'a:lead', '2026-12-10|LeadB': 'b:lead' });
});

test('Vertretung wird über die Spieler erkannt, auch wenn sie selbst etwas gewinnt', () => {
  const { of } = raids([...REGULAR,
    ['2026/12/17', 'Ersatz', 'P1'], ['2026/12/17', 'Ersatz', 'P2'], ['2026/12/17', 'Ersatz', 'Ersatz'],
    ['2026/12/17', 'LeadB', 'Q1']]);
  assert.equal(of['2026-12-17|Ersatz'], 'a:roster');
});

test('Gelegentliches Aushelfen im anderen Raid ändert den Stammraid nicht', () => {
  const { of } = raids([...REGULAR,
    ['2026/12/13', 'LeadA', 'P1'], ['2026/12/13', 'LeadA', 'P2'],
    ['2026/12/13', 'LeadB', 'P1'], ['2026/12/16', 'LeadB', 'Q1'], ['2026/12/16', 'LeadB', 'P2'],
    ['2026/12/13', 'LeadA', 'Q1'],
    ['2026/12/17', 'Ersatz', 'P1'], ['2026/12/17', 'Ersatz', 'P2'], ['2026/12/17', 'Ersatz', 'Q1']]);
  assert.equal(of['2026-12-17|Ersatz'], 'a:roster');
});

test('Unklare Vertretung bleibt offen und lässt sich von Hand zuordnen oder ausblenden', () => {
  const list = [...REGULAR, ['2026/12/17', 'Ersatz', 'P1'], ['2026/12/17', 'Ersatz', 'Q1']];
  const key = '2026-12-17|Ersatz';
  assert.equal(raids(list).of[key], ':');
  assert.equal(raids(list, { ...CONFIG, overrides: { [key]: 'b' } }).of[key], 'b:manual');
  assert.equal(raids(list, { ...CONFIG, overrides: { [key]: 'ignore' } }).kept.length, 5);
});

test('Persönlicher Loot ohne Lootmeister folgt dem einzigen Raid des Tages', () => {
  const { of } = raids([['2026/12/13', 'LeadA', 'P9'], ['2026/12/13', 'X', 'X'], ['2026/12/13', 'Y', 'Y']]);
  assert.equal(of['2026-12-13|*'], 'a:only');
});

test('Instanzen: Raidgröße egal, aktuell wichtigste zuerst', () => {
  const list = (n, instance, date) => Array.from({ length: n }, () => ({ instance, date, time: '21:00' }));
  assert.deepEqual(instances([
    ...list(9, 'Alt (40)', '2026-10-01'), ...list(3, 'Neu (20)', '2026-12-20'), ...list(1, 'Neu', '2026-12-16'),
    ...list(2, "Onyxia's Lair (40)", '2026-12-20'), ...list(1, '', '2026-12-20'),
  ]), ['Neu', "Onyxia's Lair", 'Ohne Instanz', 'Alt']);
  assert.deepEqual(instances([]), []);
});

test('Stand für das Addon: Korrekturen, Gelöschtes, Nachgetragenes, fremde Raids', () => {
  const entry = (id, over) => ({ id, player: 'A', class: 'MAGE', date: '2026-12-20', time: '21:00', itemID: 5, item: 'Ring', response: 'Major Upgrade', instance: 'X (40)', boss: 'B', slot: 'Finger', owner: 'L', ...over });
  const text = forAddon({
    loot: [entry('1-0'), entry('1-1', { item: 'Bö|cff\tse\n' }), entry('1-2'), entry('1-3'), entry('1-4', { owner: 'F', player: 'Z' }), entry('1-5', { owner: 'F', player: 'Y' })],
    edits: {
      added: { 'm-1766000000123': entry('m-1766000000123'), 'm-1766000000124': entry('m-1766000000124', { itemID: 0 }) },
      awards: { '1-0': { player: 'B', note: 'x' }, '1-2': { slot: 'Hals', note: 'x' }, '1-3': { hidden: true, note: 'x' } },
    },
    raids: { teams: [{ id: 'a', name: 'A', owners: ['L'] }], overrides: { '2026-12-20|F': 'ignore' } },
  });
  const [head, ...lines] = text.split('\n').map((line) => line.split('\t'));
  assert.deepEqual(head, ['rocksolid', '1', '5']);
  assert.ok(lines.every((line) => line.length === 12));
  assert.deepEqual(lines.map(([id, flag, player]) => [id, flag, player]).sort(),
    [['1-0', 'edit', 'B'], ['1-1', '', 'A'], ['1-2', '', 'A'], ['1-3', 'gone', 'A'], [`${Date.UTC(2026, 11, 20, 21) / 1000}-123`, '', 'A']].sort());
  assert.equal(lines.find(([id]) => id === '1-1')[7], 'Böcffse');
});
