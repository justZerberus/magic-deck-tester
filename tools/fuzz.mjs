// Fuzz test: four bots play games with random two-colour decks of cards the engine marks as fully supported;
// prints what went wrong at runtime (thrown errors, "Nicht automatisch" log lines, invariant breaks, stalled games),
// grouped by message, with the cards involved. Finds cards that are "supported" on paper but fail in play.
// usage: node tools/fuzz.mjs [games=8] [seed=1] [--cards name,name] [--only N] (--cards: put these cards into every deck, separated by ; when a name has a comma; --only: replay game N alone); FUZZ_DUMP=1: the battlefield at the end, FUZZ_STACK=1: stacks of exceptions
import { readFileSync } from 'node:fs';
import { loadForge, def } from '../web/core/db.js';
import { indexScripts } from '../web/core/forge/parse.js';
import { scriptFeatures, typeWords, missing } from '../web/core/forge/features.js';
import { newGame } from '../web/core/game.js';
import { botAction, botStep } from '../web/core/bot.js';
import { view } from '../web/core/view.js';
import { Illegal } from '../web/core/ask.js';
import { act } from '../web/core/game.js';
import { invariants } from '../web/core/invariants.js';

const args = process.argv.slice(2), flag = k => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
const cardsArg = flag('--cards') || '', forced = cardsArg.split(cardsArg.includes(';') ? ';' : ',').map(x => x.trim()).filter(Boolean), only = +flag('--only') || 0;
const [games = 8, seed0 = 1] = args.map(Number);
const cardsText = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
loadForge(cardsText, readFileSync(new URL('../web/forge/tokens.txt', import.meta.url), 'utf8'));

const PLAYABLE = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle'];
const types = typeWords(cardsText), pool = [];
for (const [k, block] of indexScripts(cardsText)) {
  if (missing(scriptFeatures(block, types)).length) continue;
  const f = def(k)?.faces[0];
  if (f && f.cost && f.types.some(t => PLAYABLE.includes(t)) && !f.types.includes('Land')) pool.push({ k, colors: f.colors });
}
console.log(`${pool.length} voll unterstützte Karten im Pool`);

let rng = seed0 >>> 0;
const rand = n => { rng = (Math.imul(rng, 1103515245) + 12345) >>> 0; return rng % n; };
const BASIC = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
function deck() {
  const cols = ['W', 'U', 'B', 'R', 'G'].sort(() => rand(3) - 1).slice(0, 2);
  const fits = pool.filter(c => c.colors.every(x => cols.includes(x)));
  const cards = forced.map(name => ({ name, qty: 1 }));
  while (cards.length < 60) cards.push({ name: fits[rand(fits.length)].k, qty: 1 });
  return [...cards, ...cols.map(c => ({ name: BASIC[c], qty: 20 }))];
}

const found = new Map(); // message -> {n, cards: Set, game}
const note = (msg, card, g) => { const m = msg.replace(/\d+/g, 'N'), e = found.get(m) || { n: 0, cards: new Set(), game: g }; e.n++; if (card) e.cards.add(card); found.set(m, e); };
const cardOf = line => line.match(/\(([^()]+)\):/)?.[1] || line.match(/Auslöser ([^:]+):/)?.[1] || line.match(/Ersatzeffekt \(([^)]+)\)/)?.[1];
const t0 = Date.now();
let casts = 0;
for (let g = 0; g < games; g++) {
  const players = [0, 1, 2, 3].map(i => ({ name: `Bot ${i + 1}`, cards: deck(), commanders: [], bot: 'hard' }));
  if (only && g + 1 !== only) continue; // the decks of earlier games are still drawn, so game N is the same
  let s = newGame({ players, seed: seed0 * 1000 + g }), last = s;
  try {
    const memos = [{}, {}, {}, {}], tg = Date.now();
    for (let i = 0; i < 20000 && !s.over && s.battlefield.length <= 400; i++) { // more permanents: a runaway board (Fuzz 130: tokens doubling each turn), every new one recomputes all statics
      if (Date.now() - tg > 300000) { note(`Partie dauert über 5 Minuten (Zug ${s.turn.n}, ${s.turn.step}, Stapel ${s.stack.length})`, null, g); break; } // a slow growth (Fuzz 169: triggers doubling each upkeep) shows up instead of blocking the run
      const seat = s.decision ? s.decision.seat : s.turn.priority, v = view(s, seat), prev = s;
      const a = botAction(v, 'hard', memos[seat]);
      if (process.env.FUZZ_TRACE) console.error(i, seat, s.turn.n, s.turn.step, JSON.stringify(a).slice(0, 200));
      const t1 = Date.now();
      try { s = act(s, seat, a); } catch (e) {
        if (!(e instanceof Illegal)) throw e;
        if (a.type !== 'answer' && a.type !== 'pass') note(`angeboten, aber abgelehnt: ${e.message}`, def(s.objs[a.id]?.def)?.name, g);
        s = botStep(s, seat, 'hard', memos[seat], v);
      }
      last = s;
      const ms = Date.now() - t1;
      if (ms > 3000) note(`langsam (${(ms / 1000).toFixed(0)} s, ${s.battlefield.length} Permanents): ${a.label || a.type}`, null, g); // a hot spot, or a loop that ended
      const from = s.log.lastIndexOf(prev.log.at(-1));
      for (const line of s.log.slice(from + 1)) {
        if (/^Nicht automatisch|nicht unterstützt/.test(line)) note(line.replace(/^Nicht automatisch: /, ''), cardOf(line), g);
        if (/ wirkt /.test(line)) casts++;
      }
      for (const bad of invariants(s)) note(`Invariante: ${bad}`, null, g);
    }
    if (!s.over && s.battlefield.length <= 400 && Date.now() - tg <= 300000) note(`kein Ende nach ${s.turn.n} Zügen (${s.turn.step})`, null, g);
  } catch (e) {
    if (process.env.FUZZ_STACK) console.error(e.stack);
    note(`Ausnahme: ${e.message} @ ${(e.stack || '').split('\n')[1]?.trim()}`, last.stack.map(id => last.objs[id]?.name || def(last.objs[id]?.def)?.name).join(', ') || null, g);
  }
  if (process.env.FUZZ_DUMP) { const b = last.battlefield.map(id => last.objs[id].name || def(last.objs[id].def)?.name), n = {}; for (const x of b) n[x] = (n[x] || 0) + 1; console.error(`Schlachtfeld (${b.length}):`, Object.entries(n).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${v}× ${k}`).join(', ')); } // what a slow game holds
  process.stdout.write(`Partie ${g + 1}/${games}: Zug ${(s.over ? s : last).turn.n}${s.over ? '' : s.battlefield.length > 400 ? ` (abgebrochen: ${s.battlefield.length} bleibende Karten)` : ' (abgebrochen)'}\n`);
}
console.log(`\n${casts} Zauber gewirkt, ${found.size} verschiedene Probleme in ${((Date.now() - t0) / 1000).toFixed(0)} s:`);
for (const [m, e] of [...found].sort((a, b) => b[1].n - a[1].n)) console.log(`${String(e.n).padStart(4)}× ${m}${e.cards.size ? `  [${[...e.cards].slice(0, 5).join('; ')}]` : ''}  (Partie ${e.game + 1})`);
