// Vergabe bearbeiten und LC-Kommentare anzeigen. Gemeinsam für Lootseite und LC-Bereich.
import { CLASSES as CLASS_KEYS, RESPONSES } from './council.js';
import { SLOTS, raidDay } from './loot.js';
import { $, className, day, h } from './ui.js';

const options = (list) => list.map(([value, label = value]) => h('option', { value }, label));
const originalOf = (state, id) => state.loot.find((entry) => entry.id === id) ?? state.edits.added[id];

// Kommentar des LC als Hinweis: mit der Maus, per Tastatur und per Tippen lesbar.
export function changeBadge(entry, state) {
  if (!entry.edited) return null;
  const { note, by, at } = entry.change ?? {};
  const before = originalOf(state, entry.id);
  const was = ['player', 'response', 'slot'].filter((key) => before && before[key] !== entry[key]).map((key) => before[key]);
  const lines = [
    note || 'Ohne Kommentar',
    was.length ? `Vorher: ${was.join(', ')}` : '',
    [by, at && day(at.slice(0, 10), { day: '2-digit', month: '2-digit', year: 'numeric' })].filter(Boolean).join(', '),
  ].filter(Boolean);
  const label = entry.hidden ? 'ausgeblendet' : entry.manual ? 'nachgetragen' : was.length || !note ? 'vom LC angepasst' : 'LC-Kommentar';
  const el = h('button', { type: 'button', class: 'changed', 'aria-label': `${label}: ${lines.join('. ')}` }, label);
  el.lines = lines;
  return el;
}

const bubble = h('div', { class: 'tip', hidden: '' });
document.body.append(bubble);
function showBubble(event) {
  const el = event.target.closest?.('.changed');
  bubble.hidden = !el;
  if (!el) return;
  const [note, ...rest] = el.lines;
  bubble.replaceChildren(note, ...rest.map((line) => h('small', {}, line)));
  const box = el.getBoundingClientRect();
  const above = box.top - bubble.offsetHeight - 8;
  bubble.style.left = `${Math.max(8, Math.min(box.left, innerWidth - bubble.offsetWidth - 8))}px`;
  bubble.style.top = `${above > 8 ? above : box.bottom + 8}px`;
}
for (const type of ['pointerover', 'focusin', 'click']) document.addEventListener(type, showBubble);
for (const type of ['scroll', 'keydown']) addEventListener(type, () => { bubble.hidden = true; }, { passive: true });

const DIALOG = `
<form id="edit-form">
  <h2 id="edit-title"></h2>
  <p id="edit-info" class="note"></p>
  <div id="manual-fields" class="fields">
    <label class="wide">Item <input id="e-item" maxlength="80"></label>
    <label>Item-ID (Wowhead) <input id="e-itemID" inputmode="numeric" pattern="[0-9]*"></label>
    <label>Raidtag <input id="e-date" type="date"></label>
    <label>Boss <input id="e-boss" maxlength="80" list="bosses"></label>
    <label>Instanz <input id="e-instance" maxlength="80" list="instance-names"></label>
  </div>
  <div class="fields">
    <label>Antwort <select id="e-response"></select></label>
    <label>Spieler <input id="e-player" maxlength="60" list="player-names" autocomplete="off" required></label>
    <label>Klasse <select id="e-class"></select></label>
    <label>Slot <select id="e-slot"></select></label>
    <label>Raidgruppe <select id="e-raid"></select></label>
    <label class="wide">Kommentar, auf der Lootseite für alle sichtbar
      <input id="e-note" maxlength="200" required autocomplete="off" placeholder="z. B. Def-Item, ist aber Main Retri"></label>
  </div>
  <label class="check" id="hidden-row"><input id="e-hidden" type="checkbox"> Auf der Lootseite ausblenden</label>
  <p id="edit-msg" class="bad" role="status"></p>
  <div class="row"><button id="edit-save" class="primary"></button><button type="button" id="edit-reset">Original wiederherstellen</button>
    <button type="button" id="edit-delete">Löschen</button><button type="button" id="edit-close">Abbrechen</button></div>
</form>
<datalist id="player-names"></datalist><datalist id="bosses"></datalist><datalist id="instance-names"></datalist>`;

// source() liefert { state, awards }. submit(op) übernimmt die Änderung und wirft bei einem Fehler.
// Gibt open(vergabe) zurück; open(null, vorgaben) trägt eine neue nach.
export function createEditor({ source, submit, action }) {
  const dialog = h('dialog', { id: 'edit', 'aria-labelledby': 'edit-title' });
  dialog.innerHTML = DIALOG; // fester Text, keine Daten
  document.body.append(dialog);
  $('edit-save').textContent = action;
  let editing = null;

  function open(entry, preset = {}) {
    const { state, awards } = source();
    const manual = !entry || entry.manual;
    editing = entry ? { id: entry.id, manual } : { id: `m-${Date.now()}`, manual };
    const value = entry ?? {
      player: '', class: 'DRUID', response: 'Major Upgrade', slot: 'Kopf', date: awards[0] ? raidDay(awards[0]) : '',
      raid: '', item: '', itemID: '', boss: '', instance: awards[0]?.instance ?? '', ...preset,
    };
    const before = entry && originalOf(state, entry.id);
    const edit = entry && state.edits.awards[entry.id];

    $('edit-title').textContent = entry ? entry.item : 'Vergabe nachtragen';
    $('edit-info').textContent = entry && !manual
      ? `${day(entry.date)}${entry.time ? `, ${entry.time} Uhr` : ''} · ${entry.boss} · im Addon: ${before.player}, ${before.response}` : '';
    $('manual-fields').hidden = !manual;
    $('hidden-row').hidden = manual;
    $('edit-reset').hidden = manual || !entry.edited;
    $('edit-delete').hidden = !manual || !entry;
    $('edit-msg').textContent = '';

    const names = (id, key) => $(id).replaceChildren(...options([...new Set(awards.map((e) => e[key]))].filter(Boolean).sort().map((v) => [v])));
    names('player-names', 'player');
    names('bosses', 'boss');
    names('instance-names', 'instance');
    $('e-class').replaceChildren(...options(CLASS_KEYS.map((key) => [key, className(key)])));
    $('e-slot').replaceChildren(...options(SLOTS.map((slot) => [slot])));
    $('e-response').replaceChildren(...options([...new Set([...RESPONSES, before?.response, value.response].filter(Boolean))].map((r) => [r])));
    $('e-raid').replaceChildren(...options([...(manual ? [] : [['', 'Automatisch']]), ...state.raids.teams.map((team) => [team.id, team.name])]));
    for (const key of ['player', 'class', 'response', 'slot', 'item', 'itemID', 'date', 'boss', 'instance']) $(`e-${key}`).value = value[key] ?? '';
    $('e-raid').value = manual ? value.raid : (edit?.raid ?? '');
    if ($('e-raid').selectedIndex < 0) $('e-raid').selectedIndex = 0;
    $('e-note').value = edit?.note ?? '';
    $('e-hidden').checked = Boolean(entry?.hidden);
    $('e-item').required = $('e-date').required = $('e-instance').required = manual;
    dialog.showModal();
    if (entry) $('e-response').focus();
  }

  async function finish(op) {
    const buttons = [...dialog.querySelectorAll('button')];
    for (const button of buttons) button.disabled = true;
    $('edit-msg').textContent = '';
    try {
      await submit(op);
      dialog.close();
    } catch (error) {
      $('edit-msg').textContent = error.message;
    }
    for (const button of buttons) button.disabled = false;
  }

  $('e-player').addEventListener('change', () => {
    const known = source().awards.find((entry) => entry.player === $('e-player').value.trim());
    if (known) $('e-class').value = known.class;
  });
  $('edit-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = (key) => $(`e-${key}`).value.trim();
    const pick = (...keys) => Object.fromEntries(keys.map((key) => [key, value(key)]));
    const fields = pick('player', 'class', 'response', 'slot');
    const note = value('note');
    if (editing.manual) {
      finish({ type: 'add', id: editing.id, note, entry: { ...fields, ...pick('item', 'itemID', 'date', 'boss', 'instance', 'raid') } });
    } else {
      finish({ type: 'award', id: editing.id, note, patch: { ...fields, ...(value('raid') && { raid: value('raid') }), ...($('e-hidden').checked && { hidden: true }) } });
    }
  });
  $('edit-reset').addEventListener('click', () => finish({ type: 'award', id: editing.id, patch: {} }));
  $('edit-delete').addEventListener('click', () => finish({ type: 'remove', id: editing.id }));
  $('edit-close').addEventListener('click', () => dialog.close());
  // Die Liste wurde neu aufgebaut, sonst ginge der Tastaturfokus verloren.
  dialog.addEventListener('close', () => document.querySelector(`[data-edit="${editing.id}"]`)?.focus({ preventScroll: true }));
  return open;
}
