import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/[[path]].js';
import { change, read } from './store.js';

// Nachbau der D1-Schnittstelle auf SQLite, derselben Datenbank, die D1 benutzt.
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  const db = { rowsRead: 0, beforeBatch: null };
  const run = ({ sql, args }) => {
    const statement = sqlite.prepare(sql);
    if (/^(SELECT|UPDATE.*RETURNING)/s.test(sql)) {
      const results = statement.all(...args);
      db.rowsRead += results.length;
      return { results, meta: {} };
    }
    return { results: [], meta: { changes: Number(statement.run(...args).changes) } };
  };
  db.prepare = (sql, args = []) => ({
    sql, args,
    bind: (...values) => db.prepare(sql, values),
    all: async () => run({ sql, args }),
    first: async (column) => run({ sql, args }).results[0]?.[column] ?? null,
  });
  db.batch = async (statements) => {
    const hook = statements.some(({ sql }) => sql.startsWith('UPDATE meta')) && db.beforeBatch;
    if (hook) { db.beforeBatch = null; await hook(); }
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(run);
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  };
  return db;
}

const settings = {
  DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'secret', DISCORD_GUILD_ID: 'g', DISCORD_ROLE_ID: 'r1, r2',
  SESSION_SECRET: 'x'.repeat(40),
};
const ORIGIN = 'https://loot.example';
const entry = { id: '1-0', player: 'A', class: 'MAGE', date: '2026-12-20', time: '21:00', itemID: 1, item: 'Ding', response: 'Major Upgrade', instance: '', boss: '', slot: 'Kopf', owner: 'L' };

let env, roles, files, nick, tokenCount = 0;
test.beforeEach(() => {
  roles = ['r2'];
  nick = 'Micky @here';
  files = {
    'data/loot.json': [entry],
    'data/edits.json': { added: {}, awards: { '1-0': { response: 'Minor Upgrade', by: 'Lilly', at: '2026-12-21T10:00' } } },
    'data/bis.json': { lists: {}, players: {}, own: {} },
    'data/raids.json': { teams: [{ id: 'a', name: 'A', owners: ['L'] }], overrides: { '2026-12-20|L': 'a' } },
  };
  const ASSETS = { fetch: async (url) => Response.json(files[url.pathname.slice(1)]) };
  env = { ...settings, DB: fakeD1(), ASSETS };
});
globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.pathname.endsWith('/oauth2/token')) return Response.json({ access_token: `tok${++tokenCount}`, expires_in: 604800 });
  if (url.pathname.endsWith('/member')) return roles ? Response.json({ nick, roles, user: { id: '42' } }) : Response.json({}, { status: 404 });
  throw new Error(`Unerwarteter Aufruf: ${input}`);
};

const call = (method, path, { cookie, body, origin = ORIGIN, with: extra, headers } = {}) => onRequest({
  env: { ...env, ...extra },
  request: new Request(`${ORIGIN}/api/${path}`, {
    method, body: body && JSON.stringify(body), headers: { ...(cookie && { cookie }), ...(method === 'POST' && origin && { origin }), ...headers },
  }),
});
async function signIn() {
  const start = await call('GET', 'login');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const done = await call('GET', `callback?code=c&state=${state}`, { cookie: `__Host-state=${state}` });
  return { done, cookie: done.headers.getSetCookie().find((c) => c.startsWith('__Host-lc='))?.split(';')[0] };
}
async function ready() {
  const { cookie } = await signIn();
  assert.equal((await call('POST', 'setup', { cookie, body: {} })).status, 200);
  return cookie;
}
const publicState = async () => (await call('GET', 'loot')).json();
const save = (cookie, ops) => call('POST', 'save', { cookie, body: { ops } });
const ops = [{ type: 'award', id: '1-0', patch: { response: 'BiS' }, note: 'Grund' }];
async function newKey(cookie, name = 'PC Micky') {
  return (await (await call('POST', 'keys', { cookie, body: { name } })).json()).key;
}
const send = (key, list) => call('POST', 'sync', { origin: null, body: list, headers: { authorization: `Bearer ${key}` } });

test('Einrichten übernimmt die Dateien vollständig, aber nur einmal', async () => {
  const { cookie } = await signIn();
  for (const path of ['loot', 'data']) {
    const response = await call('GET', path, { cookie });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).setup, true);
  }
  const done = await call('POST', 'setup', { cookie, body: {} });
  assert.equal((await done.json()).done, 'Vergaben 1, Korrekturen 1, Raidgruppen 1');
  assert.deepEqual(await publicState(), { loot: files['data/loot.json'], edits: files['data/edits.json'], raids: files['data/raids.json'], bis: files['data/bis.json'] });

  await save(cookie, ops);
  assert.equal((await call('POST', 'setup', { cookie, body: {} })).status, 409);
  assert.equal((await publicState()).edits.awards['1-0'].response, 'BiS');
});

test('Mit LC-Rolle: anmelden, laden, speichern, Verlauf', async () => {
  const { done } = await signIn();
  assert.equal(done.headers.get('location'), '/admin.html');
  assert.match(done.headers.getSetCookie().join(), /__Host-lc=[^;]+; Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax/);
  const cookie = await ready();
  assert.equal((await (await call('GET', 'data', { cookie })).json()).me, 'Micky here');
  const saved = await save(cookie, ops);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).edits.awards['1-0'].by, 'Micky here');
  assert.equal((await publicState()).edits.awards['1-0'].response, 'BiS');
  assert.deepEqual((await (await call('GET', 'history', { cookie })).json()).map((row) => [row.name, row.text]), [
    ['Micky here', 'Ding (A) geändert, Major Upgrade zu BiS: Grund'],
    ['Micky here', 'Datenbank eingerichtet: Vergaben 1, Korrekturen 1, Raidgruppen 1'],
  ]);
});

test('Alle Änderungsarten kommen in der Datenbank an, auch Löschen', async () => {
  const cookie = await ready();
  const manual = { player: 'B', class: 'PRIEST', date: '2026-12-21', itemID: 5, item: 'Stab', response: 'BiS', slot: 'Zweihand', raid: 'a' };
  await save(cookie, [
    { type: 'add', id: 'm-1797284989000', entry: manual, note: 'Vergessen' },
    { type: 'award', id: '1-0', patch: {} },
    { type: 'group', key: '2026-12-20|L', raid: '' },
    { type: 'group', key: '2026-12-21|X', raid: 'ignore' },
    { type: 'teams', teams: [{ id: 'a', name: 'Neu', owners: ['L'] }] },
  ]);
  let state = await publicState();
  assert.equal(state.edits.added['m-1797284989000'].item, 'Stab');
  assert.deepEqual(Object.keys(state.edits.awards), ['m-1797284989000']);
  assert.deepEqual(state.raids, { teams: [{ id: 'a', name: 'Neu', owners: ['L'] }], overrides: { '2026-12-21|X': 'ignore' } });
  await save(cookie, [{ type: 'remove', id: 'm-1797284989000', note: 'Doppelt' }]);
  state = await publicState();
  const { hidden, note, by } = state.edits.awards['m-1797284989000'];
  assert.deepEqual([hidden, note, by], [true, 'Doppelt', 'Micky here']);
});

test('Gleichzeitiges Speichern verliert nichts', async () => {
  const cookie = await ready();
  const other = { type: 'group', key: '2026-12-22|Y', raid: 'a' };
  env.DB.beforeBatch = () => change(env.DB, [other], { name: 'Lilly', discord: '7' });
  assert.equal((await save(cookie, ops)).status, 200);
  const state = await publicState();
  assert.equal(state.edits.awards['1-0'].response, 'BiS');
  assert.equal(state.raids.overrides['2026-12-22|Y'], 'a');
});

test('Unveränderter Stand kostet eine Zeile und keine Übertragung', async () => {
  const cookie = await ready();
  const first = await call('GET', 'loot');
  assert.equal(first.headers.get('access-control-allow-origin'), '*');
  env.DB.rowsRead = 0;
  // Cloudflare schwächt den ETag beim Komprimieren ab.
  const again = await call('GET', 'loot', { headers: { 'if-none-match': `W/${first.headers.get('etag')}` } });
  assert.equal(again.status, 304);
  assert.equal(env.DB.rowsRead, 1);
  await save(cookie, ops);
  assert.equal((await call('GET', 'loot', { headers: { 'if-none-match': first.headers.get('etag') } })).status, 200);
});

test('Loot-Sync: neu, geändert, zu Disenchant geworden, unverändert', async () => {
  const cookie = await ready();
  const key = await newKey(cookie);
  const raw = (id, more) => ({ ...entry, id, slot: 'INVTYPE_HEAD', isAwardReason: false, ...more });
  assert.deepEqual(await (await send(key, [raw('1-0'), raw('2-0')])).json(), { added: 1, changed: 0, removed: 0, total: 2 });
  assert.deepEqual(await (await send(key, [raw('1-0', { player: 'C' }), raw('2-0', { isAwardReason: true })])).json(),
    { added: 0, changed: 1, removed: 1, total: 1 });
  const { version } = await read(env.DB);
  assert.deepEqual(await (await send(key, [raw('1-0', { player: 'C' })])).json(), { added: 0, changed: 0, removed: 0, total: 1 });
  assert.equal((await read(env.DB)).version, version);
  const state = await publicState();
  assert.equal(state.loot[0].player, 'C');
  assert.equal(state.edits.awards['1-0'].response, 'Minor Upgrade', 'Korrekturen des LC bleiben');
  const log = await (await call('GET', 'history', { cookie })).json();
  assert.deepEqual([log[0].name, log[0].text], ['Loot-Sync PC Micky', '0 neu, 1 geändert, 1 entfernt']);
});

test('Loot-Sync bringt Gelöschtes nicht zurück', async () => {
  const cookie = await ready();
  const key = await newKey(cookie);
  await save(cookie, [{ type: 'remove', id: '1-0', note: 'Ging zum DE' }]);
  const raw = (more) => ({ ...entry, id: '1-0', slot: 'INVTYPE_HEAD', isAwardReason: false, ...more });
  for (const more of [{}, { player: 'C' }, { isAwardReason: true }, {}]) {
    await send(key, [raw(more)]);
    const { hidden, note } = (await publicState()).edits.awards['1-0'];
    assert.deepEqual([hidden, note], [true, 'Ging zum DE']);
  }
});

test('Sync-Schlüssel: nur Loot, nur gültig, sperrbar, nie wieder lesbar', async () => {
  const cookie = await ready();
  const key = await newKey(cookie);
  assert.match(key, /^rsk_[\w-]{32}$/);
  for (const wrong of ['', 'rsk_', `${key}x`, key.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), "' OR 1=1 --"]) {
    assert.equal((await send(wrong, [entry])).status, 401);
  }
  for (const [method, path] of [['POST', 'save'], ['GET', 'data'], ['GET', 'keys'], ['GET', 'history'], ['POST', 'keys'], ['POST', 'revoke'], ['POST', 'setup']]) {
    const response = await call(method, path, { headers: { authorization: `Bearer ${key}` }, ...(method === 'POST' && { body: { ops } }) });
    assert.equal(response.status, 401, path);
  }
  assert.equal((await send(key, [{ id: '1' }])).status, 400);
  assert.equal((await send(key, { type: 'teams' })).status, 400);

  const list = await (await call('GET', 'keys', { cookie })).json();
  assert.ok(list[0].used);
  assert.ok(!JSON.stringify(list).includes(key) && !('hash' in list[0]));
  assert.deepEqual(await (await call('POST', 'revoke', { cookie, body: { id: list[0].id } })).json(), []);
  assert.equal((await send(key, [entry])).status, 401);
});

test('Ohne LC-Rolle: anmelden ja, ändern nein', async () => {
  await ready();
  for (const value of [['andere'], []]) {
    roles = value;
    const { cookie } = await signIn();
    assert.deepEqual(await (await call('GET', 'me', { cookie })).json(), { name: 'Micky here', council: false });
    for (const [method, path] of [['GET', 'data'], ['GET', 'keys'], ['GET', 'history'], ['POST', 'save'], ['POST', 'keys'], ['POST', 'revoke'], ['POST', 'setup']]) {
      assert.equal((await call(method, path, { cookie, ...(method === 'POST' && { body: { ops } }) })).status, 403, path);
    }
  }
  assert.equal((await publicState()).edits.awards['1-0'].response, 'Minor Upgrade');
});

test('Nicht auf dem Gilden-Discord: keine Sitzung', async () => {
  roles = null;
  const { cookie, done } = await signIn();
  assert.equal(done.headers.get('location'), '/admin.html#kein-mitglied');
  assert.equal(cookie, undefined);
});

test('Anmeldung führt auf die Seite zurück, von der sie kam, und nirgends sonst hin', async () => {
  const from = async (query) => {
    const state = new URL((await call('GET', `login${query}`)).headers.get('location')).searchParams.get('state');
    return (await call('GET', `callback?code=c&state=${state}`, { cookie: `__Host-state=${state}` })).headers.get('location');
  };
  assert.equal(await from('?seite=loot'), '/');
  assert.equal(await from(''), '/admin.html');
  assert.equal(await from('?seite=https://evil.example'), '/admin.html');
  roles = null;
  assert.equal(await from('?seite=loot'), '/?login=kein-mitglied');
});

test('Wer bin ich', async () => {
  assert.equal(await (await call('GET', 'me')).json(), null);
  const { cookie } = await signIn();
  assert.deepEqual(await (await call('GET', 'me', { cookie })).json(), { name: 'Micky here', council: true });
});

test('Entzogene Rolle sperrt die laufende Sitzung', async (t) => {
  const cookie = await ready();
  roles = [];
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  assert.equal((await save(cookie, ops)).status, 403);
  assert.equal((await publicState()).edits.awards['1-0'].response, 'Minor Upgrade');
});

test('Kein, verfälschter, fremder oder abgelaufener Cookie wird abgewiesen', async (t) => {
  const { cookie } = await signIn();
  const flipped = cookie.slice(0, -3) + (cookie.at(-3) === 'A' ? 'B' : 'A') + cookie.slice(-2);
  for (const value of [undefined, '__Host-lc=abc', flipped]) assert.equal((await call('GET', 'data', { cookie: value })).status, 401);
  assert.equal((await call('GET', 'data', { cookie, with: { SESSION_SECRET: 'anders' } })).status, 401);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 86400_000 });
  assert.equal((await call('GET', 'data', { cookie })).status, 401);
});

test('Anfragen von fremden Seiten und falscher Login-Status scheitern', async () => {
  const cookie = await ready();
  for (const origin of ['https://evil.example', null]) {
    for (const path of ['save', 'keys', 'revoke', 'setup', 'logout']) {
      assert.equal((await call('POST', path, { cookie, origin, body: { ops } })).status, 403);
    }
  }
  const forged = await call('GET', 'callback?code=c&state=x', { cookie: '__Host-state=y' });
  assert.equal(forged.headers.get('location'), '/admin.html#abgebrochen');
  assert.equal((await publicState()).edits.awards['1-0'].response, 'Minor Upgrade');
});

test('Ungültige Änderungen werden abgelehnt und ändern nichts', async () => {
  const cookie = await ready();
  const { version } = await read(env.DB);
  const bad = [[{ type: 'award', id: '9-9', patch: {} }], [...ops, { type: 'constructor' }], [], null, [{ type: 'import', list: [{ id: 1 }] }]];
  for (const value of bad) assert.equal((await save(cookie, value)).status, 400);
  for (const name of ['', ' ', 'x'.repeat(41), '<b>', 5]) {
    assert.equal((await call('POST', 'keys', { cookie, body: { name } })).status, 400);
  }
  assert.equal((await read(env.DB)).version, version);
});

test('Fällt die Datenbank aus, gibt es einen Fehler statt leerer Daten', async () => {
  await ready();
  const broken = { prepare: () => ({ first: async () => { throw new Error('D1_ERROR: daily row read limit'); } }) };
  const response = await call('GET', 'loot', { with: { DB: broken } });
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes('D1_ERROR'));
});

test('Fehlende Einstellungen werden benannt, ohne Werte zu verraten', async () => {
  const response = await call('GET', 'data', { with: { DISCORD_ROLE_ID: '' } });
  const { error } = await response.json();
  assert.equal(response.status, 500);
  assert.match(error, /DISCORD_ROLE_ID/);
  assert.ok(!error.includes('secret'));
  assert.equal((await call('GET', 'loot', { with: { DB: undefined } })).status, 503);
});

test('Eigene Liste: Mitglied reicht ein, LC gibt frei, nichts Privates wird öffentlich', async () => {
  const council = await ready();
  roles = ['keine'];
  nick = 'Geheimer Name';
  const { cookie } = await signIn();
  const mine = (list) => call('POST', 'mine', { cookie, body: { ops: list } });
  assert.equal((await call('GET', 'mine')).status, 401);
  assert.equal((await call('POST', 'mine', { body: { ops: [{ type: 'claim', player: 'A' }] } })).status, 401);
  assert.deepEqual(await (await call('GET', 'mine', { cookie })).json(), { mine: null });
  for (const op of [...ops, { type: 'member', id: '42', ok: true }, { type: 'bisPlayer', player: 'A' }]) assert.equal((await mine([op])).status, 403);
  assert.equal((await mine([{ type: 'claim', player: 'A' }, { type: 'ownList', spec: 'mage-fire', slots: { Kopf: 5 }, note: 'PvP' }])).status, 200);
  assert.equal((await save(cookie, [{ type: 'member', id: '42', ok: true }])).status, 403);
  assert.equal((await mine([{ type: 'claim', player: 'A' }])).headers.get('content-type'), 'application/json');
  assert.ok(!('members' in await (await call('GET', 'mine', { cookie })).json()));

  const before = await (await call('GET', 'loot')).text();
  assert.ok(!before.includes('Geheimer Name') && !before.includes('"42"') && !before.includes('PvP'));
  const { members } = await (await call('GET', 'mine', { cookie: council })).json();
  const done = await save(council, [{ type: 'memberList', id: '42', ok: true, seen: JSON.stringify(members['42'].list) }]);
  assert.equal(done.status, 200);
  const after = await publicState();
  assert.deepEqual(after.bis.own.A.slots, { Kopf: 5 });
  assert.ok(!('members' in after) && !JSON.stringify(after).includes('Geheimer Name'));
});

test('Stand für das Addon ist öffentlich und ohne Kommentare', async () => {
  const cookie = await ready();
  await save(cookie, ops);
  const response = await call('GET', 'addon');
  assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await response.text(), 'rocksolid\t1\t1\n1-0\tedit\tA\tMAGE\t2026-12-20\t21:00\t1\tDing\tBiS\t\t\tL');
});
