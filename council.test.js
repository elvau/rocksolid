import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, normalize } from './council.js';
import { applyEdits, assignRaids, merge } from './loot.js';

const raw = (id, over) => ({
  id, player: 'A', class: 'MAGE', date: '2026/12/20', time: '21:00:00', itemID: 1, itemName: 'Ding',
  response: 'Major Upgrade', equipLoc: 'Head', owner: 'LeadA', ...over,
});
const start = () => normalize({
  loot: merge([], [raw('1-0'), raw('1-1', { player: 'B', response: 'Offline or RCLootCouncil not installed' })]).entries,
  raids: { teams: [{ id: 'a', name: 'A', owners: ['LeadA'] }, { id: 'b', name: 'B', owners: ['LeadB'] }] },
});
const stamp = { by: 'Micky', at: '2026-12-22T20:00' };
// Korrekturen und Nachträge brauchen einen Kommentar. Wo er nicht zum Test gehört, ergänzt ihn withNote.
const withNote = (op) => (['add', 'remove'].includes(op?.type) || Object.keys(op?.patch ?? {}).length ? { note: 'Grund', ...op } : op);
const run = (ops, state = start()) => applyOps(state, ops.map(withNote), stamp).state;
const shown = (state) => assignRaids(applyEdits(state.loot, state.edits), state.raids).entries;
const manual = { player: 'C', class: 'ROGUE', date: '2026-12-20', item: 'Dolch', itemID: '5', response: 'BiS', slot: 'Einhand', raid: 'b' };

test('Korrektur speichert nur Abweichungen und lässt das Original unberührt', () => {
  const state = run([{ type: 'award', id: '1-1', patch: { player: 'B', class: 'MAGE', response: 'BiS', slot: 'Kopf', raid: 'b' } }]);
  assert.deepEqual(state.edits.awards['1-1'], { response: 'BiS', raid: 'b', note: 'Grund', ...stamp });
  assert.match(state.loot.find((e) => e.id === '1-1').response, /Offline/);
  const entry = shown(state).find((e) => e.id === '1-1');
  assert.deepEqual([entry.response, entry.raid, entry.edited, entry.change, entry.note], ['BiS', 'b', true, { ...stamp, note: 'Grund' }, undefined]);
  assert.deepEqual(run([{ type: 'award', id: '1-1', patch: {} }], state).edits.awards, {});
});

test('Korrektur übersteht einen späteren Import derselben Vergabe', () => {
  const state = run([{ type: 'award', id: '1-0', patch: { player: 'Z' } }, { type: 'import', list: [raw('1-0', { response: 'Minor Upgrade' })] }]);
  const entry = shown(state).find((e) => e.id === '1-0');
  assert.deepEqual([entry.player, entry.response], ['Z', 'Minor Upgrade']);
});

test('Nachtragen und Löschen', () => {
  let state = run([{ type: 'remove', id: '1-0' }, { type: 'add', id: 'm-1797800000000', entry: manual }]);
  assert.deepEqual(shown(state).map((e) => [e.player, e.raid]), [['B', 'a'], ['C', 'b']].sort());
  state = run([{ type: 'remove', id: 'm-1797800000000' }], state);
  assert.deepEqual(shown(state).map((e) => e.player), ['B']);
  state = run([{ type: 'add', id: 'm-1797800000000', entry: manual }], state);
  assert.deepEqual(shown(state).map((e) => e.player).sort(), ['B', 'C']);
});

test('Gelöschtes kommt mit dem Sync nicht zurück, auch nicht geändert', () => {
  const state = run([
    { type: 'award', id: '1-0', patch: { response: 'Offspec/PVP' } }, { type: 'remove', id: '1-0', note: 'Ging zum DE' },
    { type: 'import', list: [raw('1-0')] }, { type: 'import', list: [raw('1-0', { player: 'Neu', response: 'BiS' }), raw('2-0', { player: 'D' })] },
  ]);
  assert.deepEqual(shown(state).map((e) => e.player).sort(), ['B', 'D']);
  // Auch wenn die Vergabe im Addon zwischendurch aussortiert war.
  const again = run([{ type: 'import', list: [raw('1-0', { response: 'Disenchant' })] }, { type: 'import', list: [raw('1-0')] }], state);
  assert.deepEqual(shown(again).map((e) => e.player).sort(), ['B', 'D']);
  // Wiederherstellen behält die frühere Korrektur, solange man sie nicht ändert.
  assert.equal(state.edits.awards['1-0'].response, 'Offspec/PVP');
  const { state: back, summary } = applyOps(state, [{ type: 'award', id: '1-0', patch: { response: 'Offspec/PVP' }, note: 'Doch nicht' }], stamp);
  assert.equal(shown(back).find((e) => e.id === '1-0').response, 'Offspec/PVP');
  assert.match(summary[0], /wiederhergestellt/);
});

test('Wiederholtes Anwenden nach einem Speicherkonflikt ändert nichts mehr', () => {
  const ops = [
    { type: 'award', id: '1-0', patch: { player: 'Z' } }, { type: 'add', id: 'm-1797800000000', entry: manual },
    { type: 'group', key: '2026-12-20|LeadA', raid: 'b' }, { type: 'import', list: [raw('1-5')] },
    { type: 'add', id: 'm-1797800000001', entry: manual }, { type: 'remove', id: 'm-1797800000001' },
  ];
  const once = run(ops);
  assert.deepEqual(run(ops, once), once);
});

test('Ungültiges wird abgelehnt', () => {
  const bad = [
    { type: 'award', id: '9-9', patch: { player: 'X' } },
    { type: 'award', id: '__proto__', patch: { player: 'X' } },
    { type: 'award', id: '1-0', patch: { player: '<b>X</b>' } },
    { type: 'award', id: '1-0', patch: { response: 'Disenchant' } },
    { type: 'award', id: '1-0', patch: { class: 'toString' } },
    { type: 'award', id: '1-0', patch: { raid: 'gibtsnicht' } },
    { type: 'add', id: 'm-1797800000000', entry: { ...manual, date: '2026-13-40' } },
    { type: 'add', id: '1-0', entry: manual },
    { type: 'group', key: '__proto__', raid: 'a' },
    { type: 'teams', teams: [] },
    { type: 'teams', teams: [{ id: 'a', name: 'A', owners: ['X'] }, { id: 'b', name: 'B', owners: ['X'] }] },
    { type: 'teams', teams: [{ id: 'alle', name: 'A', owners: [] }] },
    { type: 'remove', id: '9-9' }, { type: 'constructor' }, null,
  ];
  for (const op of bad) assert.throws(() => run([op]), Error, JSON.stringify(op));
  assert.throws(() => run([]));
});

test('Korrektur und Nachtrag nur mit Kommentar', () => {
  const change = { type: 'award', id: '1-0', patch: { response: 'Offspec/PVP' } };
  const add = { type: 'add', id: 'm-1797800000000', entry: manual };
  for (const op of [change, add, { type: 'remove', id: '1-0' }]) {
    for (const note of [undefined, '', '  ', 'x'.repeat(201), 'a\nb', 5]) {
      assert.throws(() => applyOps(start(), [{ ...op, note }], stamp), /Kommentar/);
    }
  }
  const { state, summary } = applyOps(start(), [{ ...change, note: ' Def-Item, Retri > Prot ' }], stamp);
  assert.deepEqual(state.edits.awards['1-0'], { response: 'Offspec/PVP', note: 'Def-Item, Retri > Prot', ...stamp });
  assert.deepEqual(summary, ['Ding (A) geändert, Major Upgrade zu Offspec/PVP: Def-Item, Retri > Prot']);
});

test('Nur kommentieren geht auch, Zurücksetzen braucht keinen Kommentar', () => {
  const state = run([{ type: 'award', id: '1-0', patch: { response: 'Major Upgrade' }, note: 'So abgesprochen' }]);
  assert.deepEqual(state.edits.awards['1-0'], { note: 'So abgesprochen', ...stamp });
  assert.deepEqual(applyOps(state, [{ type: 'award', id: '1-0', patch: {} }], stamp).state.edits.awards, {});
});
