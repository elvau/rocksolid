// LC-Bereich: Anmeldung über Discord, Speichern über GitHub. Läuft als Cloudflare Pages Function.
//
// Einstellungen im Cloudflare-Projekt (nur "Production"), siehe README:
//   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_GUILD_ID,
//   DISCORD_ROLE_ID  (mehrere mit Komma),  SESSION_SECRET,  GITHUB_TOKEN
import { FILES, applyOps, normalize } from '../../council.js';
import { merge } from '../../loot.js';

const REPO = 'elvau/rocksolid';
const BRANCH = 'main';
const SETTINGS = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID', 'DISCORD_ROLE_ID', 'SESSION_SECRET', 'GITHUB_TOKEN'];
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
async function councilMember(token, env) {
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
    if (data.roles?.some((id) => allowed.includes(id))) {
      const name = data.nick || data.user?.global_name || data.user?.username || 'LC';
      member = { name: name.replace(/[\p{Cc}<>@]/gu, '').trim().slice(0, 40) || 'LC' };
    }
  }
  if (roleCache.size > 500) roleCache.clear();
  roleCache.set(token, { member, until: Date.now() + ROLE_CACHE_MS });
  return member;
}

async function requireCouncil(request, env) {
  const value = readCookie(request, 'lc');
  const session = value && (await unseal(value, env));
  if (!session) throw new HttpError(401, 'Bitte anmelden.');
  const member = await councilMember(session.token, env);
  if (!member) throw new HttpError(403, 'Dein Discord-Konto hat die LC-Rolle nicht (mehr).');
  return member;
}

function login(url, env) {
  const state = randomToken();
  const target = new URL(env.DISCORD_AUTHORIZE ?? 'https://discord.com/oauth2/authorize');
  target.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID, response_type: 'code', scope: 'guilds.members.read',
    redirect_uri: `${url.origin}/api/callback`, state,
  });
  return redirect(target.href, cookie('state', state, 600));
}

async function callback(request, url, env) {
  const back = (reason) => redirect(`/admin.html${reason ? `#${reason}` : ''}`, cookie('state', '', 0));
  const state = readCookie(request, 'state');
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
  if (!(await councilMember(token, env))) return back('keine-rolle');
  const maxAge = Math.min(Number(seconds) || 0, 7 * 86400);
  return redirect('/admin.html', cookie('state', '', 0), cookie('lc', await seal({ token, exp: Date.now() + maxAge * 1000 }, env), maxAge));
}

async function github(env, path, init = {}) {
  return fetch(`${env.GITHUB_API ?? 'https://api.github.com'}/repos/${REPO}/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json',
      'user-agent': USER_AGENT, 'x-github-api-version': '2022-11-28',
    },
  });
}

async function readState(env) {
  const files = await Promise.all(Object.entries(FILES).map(async ([name, [path]]) => {
    const response = await github(env, `contents/${path}?ref=${BRANCH}`);
    if (!response.ok) throw new HttpError(502, `GitHub: ${path} nicht lesbar (HTTP ${response.status}).`);
    const file = await response.json();
    // Ab 1 MB liefert GitHub keinen Inhalt mehr mit. Nie mit leerem Stand weiterarbeiten.
    if (!file.content) throw new HttpError(502, `GitHub: ${path} ist leer oder zu groß.`);
    const body = new TextDecoder().decode(fromBase64(file.content.replace(/\s/g, '')));
    return [name, { sha: file.sha, data: JSON.parse(body) }];
  }));
  const { loot, edits, raids } = Object.fromEntries(files);
  return {
    sha: { loot: loot.sha, edits: edits.sha, raids: raids.sha },
    state: normalize({ loot: merge([], loot.data).entries, edits: edits.data, raids: raids.data }),
  };
}

async function save(request, env, member) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new HttpError(413, 'Zu viele Daten auf einmal.');
  const { ops } = await request.json().catch(() => ({}));
  // Bei einem Konflikt wird alles auf den frischen Stand noch einmal angewendet. Das geht gefahrlos,
  // weil jede Änderung mit gleichem Stempel wiederholt dasselbe Ergebnis liefert.
  const stamp = { by: member.name, at: new Date().toISOString().slice(0, 16) };
  for (let attempt = 0; attempt < 4; attempt++) {
    const { sha, state } = await readState(env);
    let result;
    try {
      result = applyOps(state, ops, stamp);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    const message = `LC ${member.name}: ${result.summary.length === 1 ? result.summary[0] : `${result.summary.length} Änderungen`}\n\n${result.summary.map((line) => `- ${line}`).join('\n')}`.replaceAll('@', '');
    let conflict = false;
    for (const [name, [path, format]] of Object.entries(FILES)) {
      if (JSON.stringify(state[name]) === JSON.stringify(result.state[name])) continue;
      const response = await github(env, `contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({ message, branch: BRANCH, sha: sha[name], content: toBase64(new TextEncoder().encode(format(result.state[name]))) }),
      });
      if (response.status === 409) { conflict = true; break; }
      if (!response.ok) throw new HttpError(502, `GitHub hat nicht gespeichert (HTTP ${response.status}).`);
    }
    if (!conflict) return json({ me: member.name, ...result.state });
  }
  throw new HttpError(409, 'Jemand speichert gerade gleichzeitig. Bitte noch einmal versuchen.');
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname.replace(/^\/api\//, '')}`;
  try {
    const missing = SETTINGS.filter((name) => !env[name]);
    if (missing.length) throw new HttpError(500, `Noch nicht eingerichtet, es fehlt: ${missing.join(', ')}`);
    if (request.method === 'POST' && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'Anfrage von fremder Seite.');

    switch (route) {
      case 'GET login': return login(url, env);
      case 'GET callback': return await callback(request, url, env);
      case 'POST logout': return new Response(null, { status: 204, headers: { 'set-cookie': cookie('lc', '', 0) } });
      case 'GET data': {
        const member = await requireCouncil(request, env);
        return json({ me: member.name, ...(await readState(env)).state });
      }
      case 'POST save': return await save(request, env, await requireCouncil(request, env));
      default: throw new HttpError(404, 'Gibt es nicht.');
    }
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    return json({ error: error instanceof HttpError ? error.message : 'Unerwarteter Fehler.' }, error.status ?? 500);
  }
}
