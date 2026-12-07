// Live check against the real Scryfall API (run in CI): card lookup and oracle parsing of real texts.
import assert from 'node:assert/strict';
import { fetchCards } from '../web/engine/scryfall.js';
import { analyze, unhandled } from '../web/engine/cards.js';
import { parseAdd } from '../web/engine/mana.js';
import { effectSteps } from '../web/engine/effects.js';
import { key } from '../web/engine/deck.js';

// round 4: these must run without any "manual" step with today's oracle texts
const AUTO = ['Chrome Mox', 'Mox Diamond', 'Brainstorm', 'Doubling Season', 'Blasphemous Act', 'Sylvan Library', "Jeska's Will", "Urza's Saga",
  'Nykthos, Shrine to Nyx', 'Animate Dead', 'Panharmonicon', 'Phyrexian Metamorph', 'Laboratory Maniac', 'Cabal Ritual', 'Pact of Negation', 'Exotic Orchard'];
const ua = (url, o = {}) => fetch(url, { ...o, headers: { ...o.headers, 'User-Agent': 'MagicDeckTester-CI/1.0' } });
const names = ['Mana Vault', 'Sol Ring', 'Command Tower', 'Stomping Ground', 'Rootbound Crag', 'Evolving Wilds', 'Phyrexian Arena',
  'Impact Tremors', 'Delver of Secrets', 'Fire // Ice', 'Bonecrusher Giant', 'Valakut Awakening', 'Krenko, Mob Boss', 'Grim Monolith',
  'Rampant Growth', 'Llanowar Elves', 'Ruby Medallion', 'Goblin Chieftain', 'Bonesplitter', 'Rancor', 'Thalia, Guardian of Thraben',
  'Glorious Anthem', 'Faithless Looting', 'Cathartic Reunion', "Krenko's Command", 'Raise Dead', 'Wrath of God', 'Night\'s Whisper', "Kolaghan's Command",
  'Jaws, Relentless Predator', 'Hero of Bladehold', 'Thriving Bluff', 'Definitely Not A Card Name 123', ...AUTO];
const { found, missing } = await fetchCards(names, ua);
assert.deepEqual(missing, ['Definitely Not A Card Name 123']);
const a = n => { const c = found[key(n)]; assert.ok(c, n); return analyze(c.faces[0], c); };

let failed = 0;
const check = (name, fn) => {
  try { fn(); } catch (e) {
    failed++;
    console.error(`✖ ${name}: ${e.message.split('\n')[0]}\n  oracle: ${JSON.stringify(found[key(name)]?.faces.map(f => f.text))}`);
  }
};
check('Mana Vault', () => {
  const vault = a('Mana Vault');
  assert.equal(vault.noUntap, true);
  assert.deepEqual(vault.triggers.map(t => t.step), ['upkeep', 'draw']);
  assert.equal(effectSteps(vault.triggers[0].effect)[0].op, 'mayPay');
  assert.deepEqual(effectSteps(vault.triggers[1].effect).map(s => s.op), ['life']);
  assert.equal(vault.triggers[1].cond, '~ is tapped');
});
for (const n of AUTO) check(n, () => assert.deepEqual(found[key(n)].faces.flatMap(f => unhandled(analyze(f, found[key(n)]))), []));
check('Sol Ring', () => assert.deepEqual(parseAdd(a('Sol Ring').mana[0].add), [['C', 'C']]));
check('Command Tower', () => assert.equal(parseAdd(a('Command Tower').mana[0].add, ['R']).length, 1));
check('Stomping Ground', () => assert.deepEqual(a('Stomping Ground').entersTapped, { payLife: 2 }));
check('Rootbound Crag', () => assert.match(a('Rootbound Crag').entersTapped.unless, /Mountain or a Forest/));
check('Evolving Wilds', () => assert.equal(effectSteps(a('Evolving Wilds').abilities[0].effect)[0].op, 'search'));
check('Phyrexian Arena', () => assert.deepEqual(effectSteps(a('Phyrexian Arena').triggers[0].effect).map(s => s.op), ['draw', 'life']));
check('Impact Tremors', () => {
  assert.equal(a('Impact Tremors').triggers[0].ev, 'enter');
  assert.equal(effectSteps(a('Impact Tremors').triggers[0].effect)[0].op, 'opp');
});
check('Delver of Secrets', () => { assert.equal(found[key('Delver of Secrets')].faces.length, 2); assert.ok(found[key('Delver of Secrets')].faces[1].image); });
check('Fire // Ice', () => assert.equal(found[key('Fire // Ice')].faces.length, 2));
check('Bonecrusher Giant', () => assert.equal(found[key('Bonecrusher Giant')].layout, 'adventure'));
check('Valakut Awakening', () => assert.equal(found[key('Valakut Awakening')].layout, 'modal_dfc'));
check('Grim Monolith', () => assert.ok(a('Grim Monolith').noUntap));
check('Rampant Growth', () => assert.equal(effectSteps(a('Rampant Growth').spellText)[0].op, 'search'));
check('Llanowar Elves', () => assert.deepEqual(a('Llanowar Elves').mana[0].cost.tap, true));
check('Ruby Medallion', () => assert.deepEqual(a('Ruby Medallion').reductions, [{ filter: 'Red', n: 1 }]));
check('Thalia, Guardian of Thraben', () => assert.equal(a('Thalia, Guardian of Thraben').reductions[0].n, -1));
check('Goblin Chieftain', () => assert.deepEqual(a('Goblin Chieftain').statics.map(s => [s.p, s.t, s.kw]), [[1, 1, ['haste']]]));
check('Bonesplitter', () => assert.equal(a('Bonesplitter').statics[0].who, 'attached'));
check('Rancor', () => { assert.equal(a('Rancor').enchant, 'creature'); assert.deepEqual(a('Rancor').statics[0].kw, ['trample']); });
check('Glorious Anthem', () => assert.equal(a('Glorious Anthem').statics[0].p, 1));
const ops = n => effectSteps(a(n).spellText).map(s => s.op);
check('Faithless Looting', () => assert.deepEqual(ops('Faithless Looting'), ['draw', 'pick']));
check('Cathartic Reunion', () => assert.deepEqual(ops('Cathartic Reunion'), ['pick', 'draw']));
check("Krenko's Command", () => assert.deepEqual(ops("Krenko's Command"), ['token']));
check("Kolaghan's Command", () => assert.deepEqual(effectSteps(a("Kolaghan's Command").spellText)[0].steps.map(s => s[0].op), ['pick', 'info', 'info', 'opp']));
check('Raise Dead', () => assert.deepEqual(ops('Raise Dead'), ['pick']));
check('Wrath of God', () => assert.deepEqual(ops('Wrath of God'), ['wipe']));
check("Night's Whisper", () => assert.deepEqual(ops("Night's Whisper"), ['draw', 'life']));
check('Krenko, Mob Boss', () => assert.deepEqual(effectSteps(a('Krenko, Mob Boss').abilities[0].effect)[0].per, { k: 'bf', filter: 'Goblins' }));
check('Jaws, Relentless Predator', () => {
  const [dmg, art] = a('Jaws, Relentless Predator').triggers;
  assert.deepEqual(dmg && [dmg.ev, effectSteps(dmg.effect.replace('that many', '3'))[0].op], ['combatDamage', 'token']);
  assert.ok(['toGrave', 'sacrifice'].includes(art?.ev), 'artifact trigger');
});
check('Hero of Bladehold', () => assert.equal(effectSteps(a('Hero of Bladehold').triggers[0].effect)[0].attacking, true));
check('Thriving Bluff', () => assert.deepEqual(a('Thriving Bluff').entersTapped, { always: true }));
if (failed) process.exit(1);
console.log(`Scryfall live check ok (${Object.keys(found).length} cards)`);
