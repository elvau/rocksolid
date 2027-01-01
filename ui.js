// Gemeinsame Bausteine für alle Seiten. Auch der Server lädt diese Datei, also nichts beim Laden ausführen.

export const KIND_LABEL = { bis: 'BiS', major: 'Major', minor: 'Minor', off: 'Offspec/PVP', other: 'Sonstige' };
export const KIND_ORDER = Object.keys(KIND_LABEL);
export const CLASSES = {
  DRUID: ['Druide', '#ff8a2b'], HUNTER: ['Jäger', '#aad372'], MAGE: ['Magier', '#3fc7eb'],
  PALADIN: ['Paladin', '#f48cba'], PRIEST: ['Priester', '#ffffff'], ROGUE: ['Schurke', '#fff468'],
  SHAMAN: ['Schamane', '#5a9dff'], WARLOCK: ['Hexenmeister', '#a3a4f5'], WARRIOR: ['Krieger', '#d0a982'],
};

export const $ = (id) => document.getElementById(id);
export const className = (key) => CLASSES[key]?.[0] ?? key;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const day = (iso, options = { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', options);

// Text landet immer als Textknoten im DOM, nie als HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((child) => child != null && child !== false));
  return el;
}

export const classColor = (key) => `--c:${CLASSES[key]?.[1] ?? '#a3aca5'}`;
export const wowhead = (entry) => `https://www.wowhead.com/forever/item=${entry.itemID}`;
export const armoryUrl = (base, name) => `${base}${encodeURIComponent(name.toLowerCase().replaceAll(' ', '-'))}`;
export const itemLink = (entry) =>
  entry.itemID ? h('a', { href: wowhead(entry), target: '_blank', rel: 'noopener' }, entry.item) : entry.item;

const PENCIL = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 13.5l.7-3L10.7 3 13 5.3l-7.5 7.5z"/></svg>';
export const pencil = () => document.createRange().createContextualFragment(PENCIL);
export const pip = (kind) => h('i', { class: `pip ${kind}`, title: KIND_LABEL[kind] });

export function groupBy(list, key) {
  const groups = new Map();
  for (const entry of list) {
    const k = key(entry);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(entry);
  }
  return [...groups];
}

export const load = async (path) => {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.text();
};
export function fillSelect(id, options) {
  const select = $(id);
  const value = select.value;
  select.replaceChildren(h('option', { value: '' }, 'Alle'), ...options.map(([v, label]) => h('option', { value: v }, label)));
  select.value = options.some(([v]) => v === value) ? value : '';
}
