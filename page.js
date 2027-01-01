// Setzt den Gildennamen in Titel und Kopfzeile, auf jeder Seite.
import { GUILD } from './config.js';

document.title += ` · ${GUILD}`;
for (const el of document.querySelectorAll('[data-guild]')) el.textContent = GUILD;
