// Server für Lootseite, LC-Bereich und Loot-Sync. Läuft als Cloudflare Pages Function, Daten liegen in D1.
//
//   GET  loot                      öffentlich: der aktuelle Stand
//   GET  addon                     öffentlich: derselbe Stand für Loot-Sync und Addon, siehe forAddon
//   POST sync                      Loot-Sync, mit eigenem Schlüssel. Kann nur Vergaben einliefern.
//   GET  login, callback           Anmeldung über Discord, für alle auf dem Gilden-Discord
//   GET  me                        wer angemeldet ist und ob mit LC-Rolle
//   GET, POST mine                 eigener Charakter und eigene BiS-Liste, für alle Angemeldeten
//   alles andere                   nur mit LC-Rolle
//
// Einstellungen im Cloudflare-Projekt (nur "Production"), siehe README:
//   DB  (D1-Datenbank),  DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_GUILD_ID,
//   DISCORD_ROLE_ID  (mehrere mit Komma),  SESSION_SECRET
import { FILES, OWN_OPS, normalize } from '../../council.js';
import { forAddon, merge } from '../../loot.js';
import { Conflict, Invalid, NotReady, change, createKey, history, listKeys, read, revokeKey, setup, useKey } from '../../store.js';

const SETTINGS = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID', 'DISCORD_ROLE_ID', 'SESSION_SECRET'];
const MAX_BODY = 3_000_000;
const ROLE_CACHE_MS = 60_000;
const USER_AGENT = 'DiscordBot (loot-council, 1.0)'; // Format, das Discord verlangt; GitHub ist es egal

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const cookie = (name, value, maxAge) => `__Host-${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request, name) =>
  request.headers.get('cookie')?.split(/;\s*/).find((part) => part.startsWith(`__Host-${name}=`))?.slice(name.length + 8);
const redirect = (location, ...cookies) => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const value of cookies) headers.append('set-cookie', value);
  return new Response(null, { status: 302, headers });
};

const toBase64 = (bytes) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const fromBase64 = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const urlSafe = (value) => value.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const randomToken = () => urlSafe(toBase64(crypto.getRandomValues(new Uint8Array(24))));

// Die Sitzung steckt verschlüsselt und fälschungssicher (AES-GCM) im Cookie, der Server speichert nichts.
async function sessionKey(env) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(session, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sessionKey(env), new TextEncoder().encode(JSON.stringify(session)));
  return urlSafe(toBase64(new Uint8Array([...iv, ...new Uint8Array(data)])));
}
async function unseal(value, env) {
  try {
    const bytes = fromBase64(value.replaceAll('-', '+').replaceAll('_', '/'));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await sessionKey(env), bytes.slice(12));
    const session = JSON.parse(new TextDecoder().decode(plain));
    return session.exp > Date.now() ? session : null;
  } catch {
    return null;
  }
}

// Fragt Discord nach Server-Mitgliedschaft und Rolle. Wer die Rolle verliert, ist nach spätestens
// einer Minute draußen, auch mit laufender Sitzung.
const roleCache = new Map();
async function guildMember(token, env) {
  const cached = roleCache.get(token);
  if (cached && cached.until > Date.now()) return cached.member;
  const response = await fetch(`${env.DISCORD_API ?? 'https://discord.com/api/v10'}/users/@me/guilds/${env.DISCORD_GUILD_ID}/member`, {
    headers: { authorization: `Bearer ${token}`, 'user-agent': USER_AGENT },
  });
  if (response.status === 429) throw new HttpError(503, 'Discord bremst gerade. Bitte in ein paar Sekunden noch einmal.');
  if (response.status >= 500) throw new HttpError(502, 'Discord antwortet gerade nicht.');
  let member = null;
  if (response.ok) {
    const data = await response.json();
    const allowed = env.DISCORD_ROLE_ID.split(',').map((id) => id.trim()).filter(Boolean);
    const name = data.nick || data.user?.global_name || data.user?.username || '';
    member = {
      name: name.replace(/[\p{Cc}<>@]/gu, '').trim().slice(0, 40) || 'Ohne Namen',
      discord: String(data.user?.id ?? ''),
      council: Boolean(data.roles?.some((id) => allowed.includes(id))),
    };
  }
  if (roleCache.size > 500) roleCache.clear();
  roleCache.set(token, { member, until: Date.now() + ROLE_CACHE_MS });
  return member;
}

async function signedIn(request, env) {
  const value = readCookie(request, 'lc');
  const session = value && (await unseal(value, env));
  return session ? { member: await guildMember(session.token, env) } : null;
}
async function requireCouncil(request, env) {
  const session = await signedIn(request, env);
  if (!session) throw new HttpError(401, 'Bitte anmelden.');
  if (!session.member?.council) throw new HttpError(403, 'Dein Discord-Konto hat die LC-Rolle nicht (mehr).');
  return session.member;
}

const PAGES = { loot: '/', bis: '/bis' };
function login(url, env) {
  // Merkt sich, von welcher Seite die Anmeldung kam. Andere Ziele als die in PAGES gibt es nicht.
  const page = url.searchParams.get('seite');
  const state = randomToken() + (Object.hasOwn(PAGES, page) ? `.${page}` : '');
  const target = new URL(env.DISCORD_AUTHORIZE ?? 'https://discord.com/oauth2/authorize');
  target.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID, response_type: 'code', scope: 'guilds.members.read',
    redirect_uri: `${url.origin}/api/callback`, state,
  });
  return redirect(target.href, cookie('state', state, 600));
}

async function callback(request, url, env) {
  const state = readCookie(request, 'state');
  const page = PAGES[state?.split('.')[1]];
  const back = (reason) => redirect(page ? `${page}?login=${reason}` : `/admin.html#${reason}`, cookie('state', '', 0));
  const code = url.searchParams.get('code');
  if (!code || !state || state !== url.searchParams.get('state')) return back('abgebrochen');

  const response = await fetch(`${env.DISCORD_API ?? 'https://discord.com/api/v10'}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': USER_AGENT },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/api/callback`,
    }),
  });
  if (!response.ok) return back('abgebrochen');
  const { access_token: token, expires_in: seconds } = await response.json();
  if (!(await guildMember(token, env))) return back('kein-mitglied');
  const maxAge = Math.min(Number(seconds) || 0, 7 * 86400);
  return redirect(page ?? '/admin.html', cookie('state', '', 0), cookie('lc', await seal({ token, exp: Date.now() + maxAge * 1000 }, env), maxAge));
}

async function readBody(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new HttpError(413, 'Zu viele Daten auf einmal.');
  const body = await request.text();
  if (body.length > MAX_BODY) throw new HttpError(413, 'Zu viele Daten auf einmal.');
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Daten nicht lesbar.');
  }
}

// Eigene Anfrage, dazu für das LC die Anfragen aller.
const requests = ({ members }, member) => ({ mine: members[member.discord] ?? null, ...(member.council && { members }) });

async function own(request, env, member) {
  const ops = (await readBody(request))?.ops;
  if (!Array.isArray(ops) || !ops.every((op) => OWN_OPS.includes(op?.type))) throw new HttpError(403, 'Das darf nur das LC.');
  const { state } = await change(env.DB, ops, member);
  const { members, ...rest } = state;
  return json({ me: member.name, ...rest, ...requests(state, member) });
}

// Öffentlicher Stand. Hat der Browser ihn schon, kostet die Nachfrage eine gelesene Zeile und keine Übertragung.
async function publicLoot(request, env) {
  const { version, state: { members, ...state } } = await read(env.DB); // members ist nicht öffentlich
  const headers = { etag: `"${version}"`, 'cache-control': 'no-cache', 'access-control-allow-origin': '*' };
  if (request.headers.get('if-none-match')?.includes(version)) return new Response(null, { status: 304, headers });
  return new Response(JSON.stringify(state), { headers: { ...headers, 'content-type': 'application/json' } });
}

async function sync(request, env) {
  const key = /^Bearer (rsk_[\w-]{32})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const name = key && (await useKey(env.DB, key));
  if (!name) throw new HttpError(401, 'Sync-Schlüssel unbekannt oder gesperrt.');
  const list = await readBody(request);
  const count = (before, after) => {
    const loot = (records) => [...records].filter(([, [kind]]) => kind === 'loot');
    const now = loot(after);
    return {
      added: now.filter(([id]) => !before.has(id)).length,
      changed: now.filter(([id, record]) => before.has(id) && before.get(id)[2] !== record[2]).length,
      removed: loot(before).filter(([id]) => !after.has(id)).length,
      total: now.length,
    };
  };
  const { before, after } = await change(env.DB, [{ type: 'import', list }], { name: `Loot-Sync ${name}` }, (summary, from, to) => {
    const { added, changed, removed } = count(from, to);
    return `${added} neu, ${changed} geändert, ${removed} entfernt`;
  });
  return json(count(before, after));
}

// Stand aus den Dateien, die mit der Seite ausgeliefert werden.
async function readFiles(request, env) {
  const [loot, edits, raids, bis] = await Promise.all(['loot', 'edits', 'raids', 'bis'].map(async (name) => {
    const response = await env.ASSETS.fetch(new URL(`/${FILES[name][0]}`, request.url));
    if (!response.ok) throw new HttpError(502, `${FILES[name][0]} ist nicht lesbar.`);
    return response.json();
  }));
  return normalize({ loot: merge([], loot).entries, edits, raids, bis });
}

async function newKey(request, env, member) {
  const { name } = await readBody(request);
  if (typeof name !== 'string' || !/^[^\p{Cc}<>"]{1,40}$/u.test(name.trim())) throw new HttpError(400, 'Name fehlt oder ist ungültig.');
  const key = `rsk_${randomToken()}`;
  await createKey(env.DB, name.trim(), key, member);
  return json({ key, keys: await listKeys(env.DB) });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname.replace(/^\/api\//, '')}`;
  try {
    if (!env.DB) throw new HttpError(503, 'Noch nicht eingerichtet, es fehlt: DB');
    if (route === 'GET loot') return await publicLoot(request, env);
    if (route === 'GET addon') {
      return new Response(forAddon((await read(env.DB)).state), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (route === 'POST sync') return await sync(request, env);

    const missing = SETTINGS.filter((name) => !env[name]);
    if (missing.length) throw new HttpError(500, `Noch nicht eingerichtet, es fehlt: ${missing.join(', ')}`);
    if (request.method === 'POST' && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'Anfrage von fremder Seite.');
    if (route === 'GET login') return login(url, env);
    if (route === 'GET callback') return await callback(request, url, env);
    if (route === 'POST logout') return new Response(null, { status: 204, headers: { 'set-cookie': cookie('lc', '', 0) } });

    if (route === 'GET me') {
      const member = (await signedIn(request, env))?.member;
      return json(member ? { name: member.name, council: member.council } : null);
    }

    if (route === 'GET mine' || route === 'POST mine') {
      const member = (await signedIn(request, env))?.member;
      if (!member) throw new HttpError(401, 'Bitte anmelden.');
      return route === 'POST mine' ? await own(request, env, member) : json(requests((await read(env.DB)).state, member));
    }

    const member = await requireCouncil(request, env);
    switch (route) {
      case 'GET data': return json({ me: member.name, ...(await read(env.DB)).state });
      case 'POST save': {
        const { state } = await change(env.DB, (await readBody(request))?.ops, member);
        return json({ me: member.name, ...state, ...requests(state, member) });
      }
      case 'POST setup': {
        const files = await readFiles(request, env);
        try {
          return json({ done: await setup(env.DB, files, member) });
        } catch (error) {
          throw error instanceof Conflict ? new HttpError(409, 'Die Datenbank ist schon eingerichtet.') : error;
        }
      }
      case 'GET history': return json(await history(env.DB));
      case 'GET keys': return json(await listKeys(env.DB));
      case 'POST keys': return await newKey(request, env, member);
      case 'POST revoke': {
        await revokeKey(env.DB, String((await readBody(request))?.id), member);
        return json(await listKeys(env.DB));
      }
      default: throw new HttpError(404, 'Gibt es nicht.');
    }
  } catch (error) {
    if (error instanceof NotReady) return json({ error: 'Die Datenbank ist noch leer.', setup: true }, 503);
    if (error instanceof Conflict) return json({ error: 'Jemand hat gerade gleichzeitig gespeichert. Bitte noch einmal versuchen.' }, 409);
    if (error instanceof Invalid) return json({ error: error.message }, 400);
    if (!(error instanceof HttpError)) console.error(error);
    return json({ error: error instanceof HttpError ? error.message : 'Unerwarteter Fehler.' }, error.status ?? 500);
  }
}
