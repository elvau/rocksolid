import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from './functions/api/[[path]].js';

const env = {
  DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'secret', DISCORD_GUILD_ID: 'g', DISCORD_ROLE_ID: 'r1, r2',
  SESSION_SECRET: 'x'.repeat(40), GITHUB_TOKEN: 'gh',
};
const ORIGIN = 'https://loot.example';
const loot = [{ id: '1-0', player: 'A', class: 'MAGE', date: '2026-12-20', time: '21:00', itemID: 1, item: 'Ding', response: 'Major Upgrade', instance: '', boss: '', slot: 'Kopf', owner: 'L' }];

let roles, files, puts, conflicts, tokenCount = 0;
test.beforeEach(() => {
  roles = ['r2'];
  puts = [];
  conflicts = 0;
  files = { 'data/loot.json': JSON.stringify(loot), 'data/edits.json': '{}', 'data/raids.json': '{"teams":[{"id":"a","name":"A","owners":["L"]}],"overrides":{}}' };
});
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.pathname.endsWith('/oauth2/token')) return reply({ access_token: `tok${++tokenCount}`, expires_in: 604800 });
  if (url.pathname.endsWith('/member')) return roles ? reply({ nick: 'Micky @here', roles }) : reply({}, 404);
  const path = url.pathname.split('/contents/')[1];
  if (init.method !== 'PUT') return reply({ sha: `sha-${files[path].length}`, content: Buffer.from(files[path]).toString('base64') });
  if (conflicts-- > 0) return reply({}, 409);
  const body = JSON.parse(init.body);
  files[path] = Buffer.from(body.content, 'base64').toString();
  puts.push({ path, message: body.message });
  return reply({});
};

const call = (method, path, { cookie, body, origin = ORIGIN, settings = env } = {}) => onRequest({
  env: settings,
  request: new Request(`${ORIGIN}/api/${path}`, {
    method, body: body && JSON.stringify(body), headers: { ...(cookie && { cookie }), ...(method === 'POST' && origin && { origin }) },
  }),
});
async function signIn() {
  const start = await call('GET', 'login');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const done = await call('GET', `callback?code=c&state=${state}`, { cookie: `__Host-state=${state}` });
  return { done, cookie: done.headers.getSetCookie().find((c) => c.startsWith('__Host-lc='))?.split(';')[0] };
}
const ops = [{ type: 'award', id: '1-0', patch: { response: 'BiS' } }];

test('Mit LC-Rolle: anmelden, laden, speichern', async () => {
  const { cookie, done } = await signIn();
  assert.equal(done.headers.get('location'), '/admin.html');
  assert.match(done.headers.getSetCookie().join(), /__Host-lc=[^;]+; Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await (await call('GET', 'data', { cookie })).json()).me, 'Micky here');
  const saved = await call('POST', 'save', { cookie, body: { ops } });
  assert.equal(saved.status, 200);
  assert.deepEqual(puts.map((p) => p.path), ['data/edits.json']);
  assert.equal(JSON.parse(files['data/edits.json']).awards['1-0'].response, 'BiS');
  assert.ok(!puts[0].message.includes('@'));
});

test('Ohne Rolle oder ohne Mitgliedschaft gibt es keine Sitzung', async () => {
  for (const value of [['andere'], [], null]) {
    roles = value;
    const { cookie, done } = await signIn();
    assert.equal(done.headers.get('location'), '/admin.html#keine-rolle');
    assert.equal(cookie, undefined);
  }
});

test('Entzogene Rolle sperrt die laufende Sitzung', async (t) => {
  const { cookie } = await signIn();
  roles = [];
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  assert.equal((await call('POST', 'save', { cookie, body: { ops } })).status, 403);
  assert.equal(puts.length, 0);
});

test('Kein, verfälschter, fremder oder abgelaufener Cookie wird abgewiesen', async (t) => {
  const { cookie } = await signIn();
  const flipped = cookie.slice(0, -3) + (cookie.at(-3) === 'A' ? 'B' : 'A') + cookie.slice(-2);
  for (const value of [undefined, '__Host-lc=abc', flipped]) assert.equal((await call('GET', 'data', { cookie: value })).status, 401);
  assert.equal((await call('GET', 'data', { cookie, settings: { ...env, SESSION_SECRET: 'anders' } })).status, 401);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 86400_000 });
  assert.equal((await call('GET', 'data', { cookie })).status, 401);
});

test('Anfragen von fremden Seiten und falscher Login-Status scheitern', async () => {
  const { cookie } = await signIn();
  for (const origin of ['https://evil.example', null]) {
    assert.equal((await call('POST', 'save', { cookie, origin, body: { ops } })).status, 403);
  }
  const forged = await call('GET', 'callback?code=c&state=x', { cookie: '__Host-state=y' });
  assert.equal(forged.headers.get('location'), '/admin.html#abgebrochen');
  assert.equal(puts.length, 0);
});

test('Konflikt wird wiederholt, Ungültiges und leere Dateien ändern nichts', async () => {
  const { cookie } = await signIn();
  conflicts = 2;
  assert.equal((await call('POST', 'save', { cookie, body: { ops } })).status, 200);
  assert.equal(puts.length, 1);
  assert.equal((await call('POST', 'save', { cookie, body: { ops: [{ type: 'award', id: '9-9', patch: {} }] } })).status, 400);
  files['data/loot.json'] = '';
  assert.equal((await call('POST', 'save', { cookie, body: { ops } })).status, 502);
  assert.equal(puts.length, 1);
});

test('Fehlende Einstellungen werden benannt, ohne Werte zu verraten', async () => {
  const response = await call('GET', 'data', { settings: { ...env, GITHUB_TOKEN: '' } });
  const { error } = await response.json();
  assert.equal(response.status, 500);
  assert.match(error, /GITHUB_TOKEN/);
  assert.ok(!error.includes('secret'));
});
