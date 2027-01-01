// Reine Logik der BiS-Übersicht, ohne DOM: Specs, gültige Liste, Vergleich mit dem Besitz.

// Die Plätze einer Liste, in der Reihenfolge von WoWSims.
export const TARGETS = ['Kopf', 'Hals', 'Schulter', 'Rücken', 'Brust', 'Handgelenk', 'Hände', 'Taille', 'Beine', 'Füße',
  'Finger 1', 'Finger 2', 'Schmuck 1', 'Schmuck 2', 'Waffenhand', 'Schildhand', 'Distanz'];

// Je Spec die Listen bei WoWSims: [Kürzel, Name, Datei unter ui/specs]. Die erste gilt, bis das LC eine andere wählt.
// Ohne Liste (Heiler) füllt das LC sie selbst. Zieht WoWSims eine Datei um, meldet das die Action "BiS-Daten", und die Liste bleibt auf dem letzten Stand.
const HUNTER = [
  ['turret', 'Turret', 'hunter/dps/gear_sets/bis_turret.gear.siml'],
  ['weave', 'Weave', 'hunter/dps/gear_sets/bis_weave.gear.siml'],
  ['melee', 'Melee', 'hunter/dps/gear_sets/bis_melee.gear.siml'],
];
const spec = (cls, log, name, ...variants) => ({ class: cls, log, name, variants });
export const SPECS = {
  'druid-balance': spec('DRUID', 'Balance', 'Gleichgewicht', ['bis', 'BiS', 'druid/balance/defaults.siml']),
  'druid-feral': spec('DRUID', 'Feral', 'Wildheit', ['phase1', 'Phase 1', 'druid/feralcat/gear_sets/phase_1.gear.siml'], ['cat', 'Pre-Raid', 'druid/feralcat/gear_sets/cat.gear.siml']),
  'druid-guardian': spec('DRUID', 'Guardian', 'Wächter', ['bear', 'Bär', 'druid/feralbear/gear_sets/bear.gear.siml'], ['hybrid', 'Hybrid', 'druid/feralbear/gear_sets/hybrid.gear.siml']),
  'druid-restoration': spec('DRUID', 'Restoration', 'Wiederherstellung'),
  'hunter-beastmastery': spec('HUNTER', 'BeastMastery', 'Tierherrschaft', ...HUNTER),
  'hunter-marksmanship': spec('HUNTER', 'Marksmanship', 'Treffsicherheit', ...HUNTER),
  'hunter-survival': spec('HUNTER', 'Survival', 'Überleben', ...HUNTER),
  'mage-arcane': spec('MAGE', 'Arcane', 'Arkan', ['bis', 'BiS', 'mage/dps/gear_sets/raidArcane.gear.json']),
  'mage-fire': spec('MAGE', 'Fire', 'Feuer', ['bis', 'BiS', 'mage/dps/gear_sets/raidFire.gear.json']),
  'mage-frost': spec('MAGE', 'Frost', 'Frost', ['bis', 'BiS', 'mage/dps/gear_sets/raidFrost.gear.json']),
  'paladin-holy': spec('PALADIN', 'Holy', 'Heilig'),
  'paladin-protection': spec('PALADIN', 'Protection', 'Schutz', ['balanced', 'Ausgewogen', 'paladin/protection/gear_sets/balanced_bis.gear.siml'], ['offensive', 'Offensiv, Pre-Raid', 'paladin/protection/gear_sets/offensive_prebis.gear.siml']),
  'paladin-retribution': spec('PALADIN', 'Retribution', 'Vergeltung', ['bis', 'BiS', 'paladin/retribution/gear_sets/p1_unsealed_wrath.gear.siml']),
  'priest-discipline': spec('PRIEST', 'Discipline', 'Disziplin'),
  'priest-holy': spec('PRIEST', 'Holy', 'Heilig'),
  'priest-shadow': spec('PRIEST', 'Shadow', 'Schatten', ['bis', 'BiS', 'priest/dps/defaults.siml']),
  'rogue-assassination': spec('ROGUE', 'Assassination', 'Meucheln', ['muti', 'Mutilate', 'rogue/dps/gear_sets/muti/muti.gear.json']),
  'rogue-combat': spec('ROGUE', 'Combat', 'Kampf', ['sinister', 'Sinister Strike', 'rogue/dps/gear_sets/sinister/sinister_ar.gear.json']),
  'rogue-subtlety': spec('ROGUE', 'Subtlety', 'Täuschung', ['hemo', 'Hemorrhage', 'rogue/dps/gear_sets/hemo/hemo.gear.json'], ['backstab', 'Backstab', 'rogue/dps/gear_sets/backstab/backstab.gear.json']),
  'shaman-elemental': spec('SHAMAN', 'Elemental', 'Elementar', ['bis', 'BiS', 'shaman/elemental/defaults.siml']),
  'shaman-enhancement': spec('SHAMAN', 'Enhancement', 'Verstärkung', ['bis', 'BiS', 'shaman/enhancement/defaults.siml']),
  'shaman-restoration': spec('SHAMAN', 'Restoration', 'Wiederherstellung'),
  'warlock-affliction': spec('WARLOCK', 'Affliction', 'Gebrechen', ['bis', 'BiS', 'warlock/dps/gear_sets/aff_wrack.gear.json']),
  'warlock-demonology': spec('WARLOCK', 'Demonology', 'Dämonologie', ['fire', 'Fire Brand', 'warlock/dps/gear_sets/demo_fire_brand.gear.json'], ['shadow', 'Shadow Brand', 'warlock/dps/gear_sets/demo_shadow_brand.gear.json']),
  'warlock-destruction': spec('WARLOCK', 'Destruction', 'Zerstörung', ['bis', 'BiS', 'warlock/dps/gear_sets/destro.gear.json']),
  'warrior-arms': spec('WARRIOR', 'Arms', 'Waffen', ['bis', 'BiS', 'warrior/dps/gear_sets/bis_arms.gear.json']),
  'warrior-fury': spec('WARRIOR', 'Fury', 'Furor', ['1h', 'Einhand', 'warrior/dps/gear_sets/bis_fury.gear.json'], ['2h', 'Zweihand', 'warrior/dps/gear_sets/bis_fury_2h.gear.json']),
  'warrior-protection': spec('WARRIOR', 'Protection', 'Schutz', ['balanced', 'Ausgewogen', 'warrior/protection/gear_sets/bis_balanced.gear.json'], ['offensive', 'Offensiv', 'warrior/protection/gear_sets/bis_offensive.gear.json']),
};

const specOf = (cls, log) => Object.keys(SPECS).find((key) => SPECS[key].class === cls && SPECS[key].log === log);

// Die gültige Liste einer Spec: WoWSims in der gewählten Variante, darüber die Änderungen des LC.
//   bis.lists: { spec: { variant, slots: { slot: itemID, 0 = leer }, note, by, at } }   nur Abweichungen
// Mit player zusätzlich dessen freigegebene eigene Liste, sofern sie zu dieser Spec gehört.
//   bis.own: { player: { spec, slots, note, at, ok } }   ok = wer vom LC freigegeben hat
export function listFor(spec, wowsims, bis, player = '') {
  const { variants } = SPECS[spec];
  const change = bis?.lists?.[spec];
  const [variant = '', name = ''] = variants.find(([id]) => id === change?.variant) ?? variants[0] ?? [];
  const own = bis?.own?.[player]?.spec === spec ? bis.own[player] : undefined;
  const base = wowsims.lists[spec]?.[variant] ?? {};
  const slots = Object.fromEntries(Object.entries({ ...base, ...change?.slots, ...own?.slots }).filter(([, id]) => id));
  return { spec, variant, name, base, slots, change, own };
}

// Gilt eine Liste ohne ein einziges Raid-Item, ist sie bei WoWSims noch auf dem Stand vor dem Raid.
export const isPreRaid = (slots, items) => Object.keys(slots).length > 0 && !Object.values(slots).some((id) => items[id]?.raid);

// Mainspec: vom LC festgelegt, sonst die in den Logs der letzten vier Wochen meistgespielte.
export function mainSpec(name, player, bis) {
  const fixed = bis?.players?.[name]?.spec;
  if (SPECS[fixed]) return fixed;
  const played = {};
  for (const specs of Object.values(player?.days ?? {})) {
    for (const [log, count] of Object.entries(specs)) played[log] = (played[log] ?? 0) + count;
  }
  const [log] = Object.entries(played).sort((a, b) => b[1] - a[1])[0] ?? [];
  return specOf(player?.class, log) ?? '';
}

const MIN_DAYS = 3; // Wer noch keinen Loot hat, erscheint ab so vielen Raidtagen. Gelegentliche Aushilfen nicht.
const count = (list, value) => list.filter((entry) => entry === value).length;

// Vergleicht jeden Raider mit seiner Liste. awards: Vergaben mit Korrekturen und Raidgruppe.
// Ein Item gilt als vorhanden, wenn es im Log getragen oder vom LC vergeben wurde. Tier-Token stehen in der
// Vergabe unter eigener ID, zählen also für das Setteil im selben Slot.
export function compare({ gear, items, wowsims, bis, awards, isToken }) {
  const won = Map.groupBy(awards, (entry) => entry.player);
  const names = new Set([...won.keys(), ...Object.keys(gear.players)
    .filter((name) => Object.keys(gear.players[name].days).length >= MIN_DAYS)]);
  return [...names].map((name) => {
    const player = gear.players[name];
    const loot = won.get(name) ?? [];
    const spec = mainSpec(name, player, bis);
    const list = spec && listFor(spec, wowsims, bis, name);
    const received = loot.map((entry) => entry.itemID);
    const used = [];
    const slots = !list ? [] : TARGETS.filter((slot) => list.slots[slot]).map((slot) => {
      const id = list.slots[slot];
      const item = items[id];
      used.push(id);
      const need = count(used, id); // 2 beim zweiten gleichen Ring
      const token = item?.set && item.raid && loot.some((entry) => isToken(entry.itemID) && entry.slot === item.slot);
      const state = count(player?.items ?? [], id) >= need ? 'worn' : count(received, id) >= need || token ? 'won' : '';
      return { slot, id, item, state, worn: player?.worn[slot] };
    });
    const raids = Object.entries(Object.groupBy(loot.filter((entry) => entry.raid), (entry) => entry.raid));
    return {
      name, class: player?.class ?? loot[0].class, spec, list, slots,
      have: slots.filter((slot) => slot.state).length,
      seen: player?.seen ?? '', loot, raid: raids.sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? '',
    };
  });
}
