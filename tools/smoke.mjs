// Smoke test: the N highest-ranked cards the engine marks as fully supported, each put into one standard situation
// (lands of every color, creatures and cards in graveyards on both sides) and cast or played, then each of its
// activated abilities once. Lists cards that are not offered, are refused, throw, or log an unsupported part.
// Finds "supported" cards that never work (Animate Dead could not be cast). Some findings are fine: a card whose
// condition the situation doesn't meet ("cast only during combat", "counter target spell").
// usage: node tools/smoke.mjs [N=1000] [--from K] [--only "Name"]   (needs tools/.cache/oracle-cards.jsonl.gz, see coverage.mjs)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { def } from '../web/core/db.js';
import { indexScripts } from '../web/core/forge/parse.js';
import { scriptFeatures, typeWords, missing } from '../web/core/forge/features.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { Illegal } from '../web/core/ask.js';
import { invariants } from '../web/core/invariants.js';
import { key } from '../web/engine/deck.js';
import { table, find } from '../test/core-helpers.js';

const args = process.argv.slice(2), flag = k => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
const only = flag('--only'), from = +flag('--from') || 0, [n = 1000] = args.map(Number);
const cardsText = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
const scripts = indexScripts(cardsText), types = typeWords(cardsText);
const ranked = gunzipSync(readFileSync(new URL('./.cache/oracle-cards.jsonl.gz', import.meta.url))).toString().split('\n').filter(Boolean).map(l => JSON.parse(l))
  .filter(c => c.legalities?.commander === 'legal').sort((a, b) => (a.edhrec_rank ?? 1e9) - (b.edhrec_rank ?? 1e9)).map(c => c.name);
const names = only ? [only] : ranked.slice(from, from + n);

const LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].flatMap(l => Array(6).fill(l));
const situation = name => table([
  { hand: [name, 'Lightning Bolt', 'Island'], battlefield: [...LANDS, 'Sol Ring', 'Grizzly Bears', 'Ornithopter'], graveyard: ['Grizzly Bears', 'Hill Giant', 'Shock', 'Forest'], library: Array(10).fill(['Island', 'Grizzly Bears', 'Shock']).flat() },
  { hand: ['Shock', 'Island'], battlefield: ['Hill Giant', 'Ornithopter', 'Glorious Anthem', 'Plains'], graveyard: ['Hill Giant', 'Lightning Bolt'], library: Array(20).fill('Island') },
  { battlefield: ['Grizzly Bears', 'Swamp'], graveyard: ['Llanowar Elves'], library: Array(20).fill('Forest') },
]);

/** Answer and pass until the stack is empty; returns [state, problem or null]. */
function settle(s) {
  for (let i = 0; i < 3000; i++) {
    if (!s.decision && !s.stack.length) return [s, null];
    s = s.decision ? answerDefault(s) : act(s, s.turn.priority, { type: 'pass' });
  }
  return [s, 'hängt (Stapel oder Entscheidung bleibt)'];
}
const logged = (before, s) => s.log.slice(Math.max(0, before - (s.log.length > 299 ? 1 : 0))).filter(l => /^Nicht automatisch|nicht unterstützt|⚠/.test(l));

const found = [];
let tried = 0;
for (const name of names) {
  const block = scripts.get(key(name));
  if (!block || missing(scriptFeatures(block, types)).length) continue;
  const f = def(key(name))?.faces[0];
  if (!f) continue;
  tried++;
  const report = msg => found.push(`${name}: ${msg}`);
  try {
    let s = situation(name);
    const id = s.players[0].hand[0];
    const a = legalActions(s, 0).find(x => x.id === id && !x.manual && (x.type === 'cast' || x.type === 'play'));
    // spells that only target the stack (counterspells, redirects) have nothing to aim at here
    if (!a) { if ((f.cost != null || f.types.includes('Land')) && !/TgtZone\$ ?Stack|TargetType\$ ?(Spell|Activated|Triggered)/.test(block)) report('nicht angeboten'); continue; }
    const before = s.log.length;
    try { s = act(s, 0, a); } catch (e) { if (e instanceof Illegal) { report(`abgelehnt: ${e.message}`); continue; } throw e; }
    let problem;
    [s, problem] = settle(s);
    if (problem) report(problem);
    for (const l of logged(before, s)) report(l);
    for (const bad of invariants(s)) report(`Invariante: ${bad}`);
    const perm = s.battlefield.find(x => s.objs[x].card === s.objs[id]?.card || def(s.objs[x].def)?.name === f.name && s.objs[x].ctrl === 0);
    if (perm == null) continue;
    for (const ab of legalActions(s, 0).filter(x => x.type === 'activate' && x.id === perm && !x.manual && !x.mana)) {
      const mark = s.log.length;
      try {
        const [t, p2] = settle(act(s, 0, ab));
        if (p2) report(`${ab.label}: ${p2}`);
        for (const l of logged(mark, t)) report(`${ab.label}: ${l}`);
      } catch (e) { report(e instanceof Illegal ? `${ab.label}: abgelehnt: ${e.message}` : `${ab.label}: Ausnahme: ${e.message}`); }
    }
  } catch (e) { report(`Ausnahme: ${e.message} @ ${(e.stack || '').split('\n')[1]?.trim()}`); }
}
console.log(`${tried} voll unterstützte Karten geprüft, ${found.length} Auffälligkeiten:`);
for (const l of found) console.log(`  ${l}`);
