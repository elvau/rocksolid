import test from 'node:test';
import assert from 'node:assert/strict';
import { byPlayer, kindOf, merge, parse, raidDay, sortPlayers } from './loot.js';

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
