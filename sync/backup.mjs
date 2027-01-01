// Holt den öffentlichen Stand von der Lootseite und schreibt ihn nach data/*.json.
// Bricht lieber ab, als eine gute Sicherung mit einem leeren oder geschrumpften Stand zu überschreiben.
import { readFile, writeFile } from 'node:fs/promises';
import { SERVER } from '../config.js';
import { FILES } from '../council.js';

const SITE = process.env.SITE ?? SERVER;
const file = (name) => new URL(`../${FILES[name][0]}`, import.meta.url);

const response = await fetch(`${SITE}/api/loot`, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`Lootseite antwortet mit HTTP ${response.status}. Nichts gesichert.`);
const state = await response.json();
if (!Array.isArray(state.loot) || !state.edits?.awards || !state.edits.added || !state.raids?.teams?.length || !state.bis?.lists) {
  throw new Error('Unerwartete Daten. Nichts gesichert.');
}
const before = JSON.parse(await readFile(file('loot'), 'utf8')).length;
if (state.loot.length < before * 0.9) {
  throw new Error(`Nur ${state.loot.length} statt bisher ${before} Vergaben. Nichts gesichert, bitte prüfen.`);
}
for (const [name, [, format]] of Object.entries(FILES)) await writeFile(file(name), format(state[name]));
console.log(`Gesichert: ${state.loot.length} Vergaben, ${Object.keys(state.edits.awards).length} Korrekturen.`);
