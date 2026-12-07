// Card data (Scryfall, normalized) for every card of the decks in web/decks/, so tests run offline.
// Usage: node tools/test-cards.mjs   (fetches only what test/data/cards.json is missing, drops what no deck uses)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseDeck, key } from '../web/engine/deck.js';
import { fetchCards } from '../web/engine/scryfall.js';

const OUT = new URL('../test/data/cards.json', import.meta.url);
const dir = new URL('../web/decks/', import.meta.url);
const names = [...new Set(JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  .flatMap(({ file }) => parseDeck(readFileSync(new URL(file, dir), 'utf8')).map(e => e.name)))];
const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const need = names.filter(n => !old[key(n)]);
const { found, missing } = need.length ? await fetchCards(need, (url, o) => fetch(url, { ...o, headers: { ...o?.headers, 'User-Agent': 'magic-deck-tester-tools/1.0' } })) : { found: {}, missing: [] };
const all = { ...old, ...found }, out = {};
for (const n of names.map(key).sort()) if (all[n]) out[n] = all[n];
writeFileSync(OUT, `{\n${Object.entries(out).map(([k, c]) => `${JSON.stringify(k)}:${JSON.stringify(c)}`).join(',\n')}\n}\n`); // one card per line
console.log(`${Object.keys(out).length} Karten in test/data/cards.json (${need.length - missing.length} neu geladen)`);
if (missing.length) { console.error(`Scryfall kennt nicht: ${missing.join(', ')}`); process.exit(1); }
