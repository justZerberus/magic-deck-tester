// Valid strings with a space (an argument: "LostLifeThisTurn GE3", "Creature.Time Lord") that throw "nicht unterstützt"
// at runtime although the scanner (features.js) drops the argument. usage: node tools/valid-audit.mjs
// Triggered…/context-only Defined refs are skipped: they need a trigger's data, not a gap.
import { readFileSync } from 'node:fs';
import { table, find } from '../test/core-helpers.js';
import { valid } from '../web/core/forge/eval.js';

const txt = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
const vals = new Map();
let name = '';
for (const line of txt.split('\n')) {
  if (line.startsWith('Name:')) name = line.slice(5);
  for (const m of line.matchAll(/(?:Valid\w*|Defined|Affected|ChangeType|Choices|IsPresent)\$ ([^|]+)/g)) {
    const v = m[1].trim();
    if (v.includes(' ') && !vals.has(v)) vals.set(v, name);
  }
}
const s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]);
const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {}, remembered: [], targets: {}, chain: [] };
const out = new Map();
for (const [v, n] of vals) for (const r of ['p1', find(s, 'Hill Giant')]) {
  try { valid(s, r, v, sa); } catch (x) { if (/nicht unterstützt/.test(x.message) && !/Defined nicht unterstützt: Triggered/.test(x.message)) out.set(x.message.slice(0, 120), n); }
}
for (const [m, n] of out) console.log(`${m}  <- ${n}`);
