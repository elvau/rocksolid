// Verbindung zum Server, gemeinsam für Lootseite und BiS-Übersicht: Daten laden, Anmeldung, Speichern.
import { REPO, SERVER as SITE } from './config.js';
import { normalize } from './council.js';
import { merge, parse } from './loot.js';
import { $, h, load } from './ui.js';

// Live-Stand vom Server. Antwortet er nicht, gilt die tägliche Sicherung im Repo. GitHub Pages holt sie direkt aus
// dem Repo, weil die Sicherung dort keine neue Veröffentlichung auslöst.
const ON_GITHUB = location.hostname.endsWith('.github.io');
const SERVER = ON_GITHUB ? `${SITE}/` : '';
const DATA = ON_GITHUB ? `https://raw.githubusercontent.com/${REPO}/main/data/` : 'data/';

export const loadFile = async (name) => JSON.parse(await load(`${DATA}${name}.json`));

// { live, state: { loot, edits, raids, bis } }
export async function loadState() {
  try {
    const response = await fetch(`${SERVER}api/loot`, { cache: 'no-cache', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const state = await response.json();
    return { live: true, state: { ...state, loot: merge([], state.loot).entries } };
  } catch (error) {
    console.warn('Live-Daten nicht erreichbar, nehme die Sicherung.', error);
    const [loot, edits, raids, bis] = await Promise.all([load(`${DATA}loot.json`), ...['edits', 'raids', 'bis'].map(loadFile)]);
    // merge() räumt auch dann auf, wenn jemand den rohen Export als loot.json hochlädt.
    return { live: false, state: normalize({ loot: merge([], parse(loot)).entries, edits, raids, bis }) };
  }
}

// Das Cookie gilt nur bei Cloudflare, von GitHub Pages führt der Anmeldelink deshalb dorthin.
async function api(path, body) {
  const response = await fetch(`api/${path}`, body && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error('Keine Verbindung. Nichts gespeichert.'); });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Deine Anmeldung ist abgelaufen. Bitte neu anmelden, nichts wurde gespeichert.');
  if (!response.ok) throw new Error(data?.error ?? `Der Server antwortet mit HTTP ${response.status}.`);
  return data;
}

// Speichert eine Änderung und gibt den neuen Stand zurück.
// path: "save" braucht die LC-Rolle, "mine" gilt nur für die eigene Liste.
export async function save(op, path = 'save') {
  const { me, ...state } = await api(path, { ops: [op] });
  return state;
}

// { mine, members }: eigene Anfrage, für das LC auch alle anderen.
export const loadRequests = () => api('mine');

const LOGIN_ERROR = { 'kein-mitglied': 'Dein Discord-Konto ist nicht auf dem Gilden-Discord.', abgebrochen: 'Die Anmeldung hat nicht geklappt.' };
const RETURN = 'nach-anmeldung';

// Zeigt die Anmeldung in #account. page: "loot" oder "bis", dorthin geht es nach der Anmeldung zurück.
// Gibt { name, council } zurück oder null.
export async function account(page) {
  const reason = new URLSearchParams(location.search).get('login');
  if (reason) history.replaceState(null, '', location.pathname + location.hash);
  const me = ON_GITHUB ? null : await api('me').catch(() => null);
  $('account').replaceChildren(...(me ? [
    h('span', {}, me.name, me.council ? ' (LC)' : ''),
    h('button', { type: 'button', onclick: async () => { await fetch('api/logout', { method: 'POST' }); location.reload(); } }, 'Abmelden'),
  ] : [
    LOGIN_ERROR[reason] && h('span', { role: 'status' }, LOGIN_ERROR[reason]),
    h('a', { class: 'button', href: `${SERVER}api/login?seite=${page}`, onclick: () => { try { sessionStorage.setItem(RETURN, location.hash); } catch { /* siehe restoreView */ } } }, 'Mit Discord anmelden'),
  ].filter(Boolean)));
  return me;
}

// Nach der Anmeldung wieder dieselbe Ansicht zeigen. Vor dem ersten Lesen von location.hash aufrufen.
export function restoreView() {
  try {
    const before = sessionStorage.getItem(RETURN);
    sessionStorage.removeItem(RETURN);
    if (before && !location.hash) history.replaceState(null, '', before);
  } catch { /* Speicher gesperrt: dann eben die Startansicht */ }
}
