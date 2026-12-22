// Coverage: how many Commander-legal cards run fully automatically (Forge scripts, old Oracle parser, combined),
// ranked by EDHREC (Scryfall), and which Forge features are missing.
// Usage: node tools/coverage.mjs [--bulk oracle-cards.jsonl(.gz)] [--top 40] [--decks] [--cards 50] [--feature api:Dig]
//   --decks    missing features of the cards in web/decks/ only
//   --cards N  the N highest-ranked cards that are not fully automatic, with what they miss
//   --feature  cards (by rank) that need this feature
//   --greedy N order of N building blocks (feature families: api:X with its params) that unlock the most cards together
//   --within K only the K highest-ranked cards (with --greedy, --cards)
// Without --bulk it downloads Scryfall's "Oracle Cards" once into tools/.cache/ (in cloud sessions: NODE_USE_ENV_PROXY=1).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { indexScripts } from '../web/core/forge/parse.js';
import { scriptFeatures, typeWords, missing } from '../web/core/forge/features.js';
import { normalize } from '../web/engine/scryfall.js';
import { analyze, unhandled } from '../web/engine/cards.js';
import { parseDeck, key } from '../web/engine/deck.js';
import '../web/core/game.js'; // loads the engine, whose modules register what they implement

const opt = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? d : process.argv[i + 1] ?? true; };
const has = name => process.argv.includes(`--${name}`);

async function bulkFile() {
  if (opt('bulk')) return opt('bulk');
  const dir = new URL('./.cache/', import.meta.url), file = new URL('oracle-cards.jsonl.gz', dir);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const ua = { 'User-Agent': 'magic-deck-tester-tools/1.0', Accept: 'application/json' };
  const list = await (await fetch('https://api.scryfall.com/bulk-data', { headers: ua })).json();
  const url = list.data.find(d => d.type === 'oracle_cards').jsonl_download_uri;
  console.error(`Lade ${url} …`);
  writeFileSync(file, Buffer.from(await (await fetch(url, { headers: ua })).arrayBuffer()));
  return file;
}

const raw = readFileSync(await bulkFile());
const lines = (raw[0] === 0x1f ? gunzipSync(raw) : raw).toString().trim();
const all = (lines.startsWith('[') ? JSON.parse(lines) : lines.split('\n').map(l => JSON.parse(l)));
const cards = all.filter(c => c.legalities?.commander === 'legal' && !['token', 'emblem', 'art_series', 'double_faced_token'].includes(c.layout))
  .sort((a, b) => (a.edhrec_rank ?? 1e9) - (b.edhrec_rank ?? 1e9));

const text = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
const scripts = indexScripts(text), types = typeWords(`${text}\n${readFileSync(new URL('../web/forge/tokens.txt', import.meta.url), 'utf8')}`); // token types too (Army), as db.js knows them
const rows = cards.map((c, i) => {
  const script = scripts.get(key(c.name)) || scripts.get(key(c.card_faces?.[0].name || ''));
  const miss = script ? missing(scriptFeatures(script, types)) : ['(kein Forge-Skript)'];
  const n = normalize(c), oracle = n.faces.every(f => !unhandled(analyze(f, n)).length);
  return { rank: i + 1, name: c.name, miss, forge: !miss.length, oracle };
});

const pct = (k, n) => `${(100 * k / n).toFixed(1)} %`.padStart(8);
const line = (label, rs) => console.log(`${label.padEnd(14)}${String(rs.length).padStart(6)}${pct(rs.filter(r => r.forge).length, rs.length)}${pct(rs.filter(r => r.oracle).length, rs.length)}${pct(rs.filter(r => r.forge || r.oracle).length, rs.length)}`);
const deckNames = new Set(JSON.parse(readFileSync(new URL('../web/decks/index.json', import.meta.url), 'utf8'))
  .flatMap(({ file }) => parseDeck(readFileSync(new URL(`../web/decks/${file}`, import.meta.url), 'utf8')).map(e => key(e.name))));
const deckRows = rows.filter(r => deckNames.has(key(r.name)) || deckNames.has(key(r.name.split(' // ')[0])));

console.log(`Forge ${readFileSync(new URL('../web/forge/VERSION', import.meta.url), 'utf8').split('\n')[0].split(' ').slice(1).join(' ')}, Scryfall ${cards.length} Commander-legale Karten\n`);
console.log(`${''.padEnd(14)}${'Karten'.padStart(6)}${'Forge'.padStart(8)}${'Oracle'.padStart(8)}${'beides'.padStart(8)}`);
for (const n of [100, 1000, 5000]) line(`Top ${n}`, rows.slice(0, n));
line('alle', rows);
line('web/decks', deckRows);

const base = has('decks') ? deckRows : opt('within') ? rows.slice(0, +opt('within')) : rows, freq = new Map(), only = new Map();
for (const r of base) {
  for (const f of r.miss) freq.set(f, (freq.get(f) || 0) + 1);
  if (r.miss.length === 1) only.set(r.miss[0], (only.get(r.miss[0]) || 0) + 1);
}
const top = +opt('top', 40);
console.log(`\nFehlende Bausteine${has('decks') ? ' (web/decks)' : ''}: ${freq.size}. Häufigste (Karten, die ihn brauchen / die er allein freischaltet):`);
console.log([...freq].sort((a, b) => b[1] - a[1]).slice(0, top).map(([f, n]) => `${f} ${n}/${only.get(f) || 0}`).join('  '));
console.log(`\nSchalten allein die meisten Karten frei:`);
console.log([...only].sort((a, b) => b[1] - a[1]).slice(0, top).map(([f, n]) => `${f} ${n}`).join('  '));
if (opt('cards')) for (const r of base.filter(r => !r.forge).slice(0, +opt('cards'))) console.log(`${r.rank}. ${r.name}: ${r.miss.join(' ')}`);
if (opt('feature')) console.log(base.filter(r => r.miss.includes(opt('feature'))).map(r => `${r.rank}. ${r.name}`).join('\n'));
if (opt('greedy')) { // each step: the family that completes the most cards now (ties: most partial credit 1/|missing|)
  const fam = f => f.replace(/^(api|static|trig|repl|kw):([^.]+)\..*$/, '$1:$2');
  let rest = base.filter(r => !r.forge).map(r => new Set(r.miss.map(fam))), done = base.length - rest.length;
  console.log(`\nPakete in gieriger Reihenfolge (${base.length} Karten, ${done} voll):`);
  for (let i = 0; i < +opt('greedy') && rest.length; i++) {
    const score = new Map();
    for (const m of rest) for (const f of m) { const x = score.get(f) || [0, 0]; x[0] += m.size === 1 ? 1 : 0; x[1] += 1 / m.size; score.set(f, x); }
    const [f, [n]] = [...score].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1])[0];
    rest = rest.map(m => (m.delete(f), m)).filter(m => m.size);
    done = base.length - rest.length;
    console.log(`${String(i + 1).padStart(3)}. ${f} +${n} → ${(100 * done / base.length).toFixed(1)} %`);
  }
}
