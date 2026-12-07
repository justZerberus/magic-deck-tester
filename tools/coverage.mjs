// Oracle coverage: how many of the most-played Commander cards the engine handles fully automatically.
// Usage: node tools/coverage.mjs <dir with Scryfall search pages *.json> [--lines]
import { readdirSync, readFileSync } from 'node:fs';
import { normalize } from '../web/engine/scryfall.js';
import { analyze, unhandled } from '../web/engine/cards.js';

const dir = process.argv[2];
const cards = readdirSync(dir).filter(f => f.endsWith('.json')).sort((a, b) => parseInt(a) - parseInt(b))
  .flatMap(f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).data).map(normalize);
const bad = {}, byCard = [];
let ok = 0;
cards.forEach((c, rank) => {
  const miss = c.faces.flatMap(f => unhandled(analyze(f, c)));
  if (!miss.length) ok++;
  else byCard.push(`${rank + 1}. ${c.name}: ${miss.join(' | ')}`);
  for (const m of miss) (bad[m.replace(/\d+/g, 'N')] ||= []).push(c.name);
});
console.log(`${ok}/${cards.length} cards fully automatic (${(100 * ok / cards.length).toFixed(1)}%)`);
for (const n of [100, 500, 1000]) {
  const top = cards.slice(0, n), k = top.filter(c => !byCard.some(l => l.startsWith(`${cards.indexOf(c) + 1}. `))).length;
  console.log(`  top ${n}: ${k}/${top.length}`);
}
if (process.argv.includes('--lines')) {
  for (const [t, ns] of Object.entries(bad).sort((a, b) => b[1].length - a[1].length).slice(0, +(process.argv[4] || 80))) console.log(`${ns.length}× ${t}  [${ns.slice(0, 3).join('; ')}]`);
}
if (process.argv.includes('--cards')) console.log(byCard.slice(0, +(process.argv[4] || 100)).join('\n'));
