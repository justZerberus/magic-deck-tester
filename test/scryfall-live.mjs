// Live check against the real Scryfall API (run in CI): card lookup and oracle parsing of real texts.
import assert from 'node:assert/strict';
import { fetchCards } from '../web/engine/scryfall.js';
import { analyze } from '../web/engine/cards.js';
import { parseAdd } from '../web/engine/mana.js';
import { effectSteps } from '../web/engine/effects.js';
import { key } from '../web/engine/deck.js';

const ua = (url, o = {}) => fetch(url, { ...o, headers: { ...o.headers, 'User-Agent': 'MagicDeckTester-CI/1.0' } });
const names = ['Mana Vault', 'Sol Ring', 'Command Tower', 'Stomping Ground', 'Rootbound Crag', 'Evolving Wilds', 'Phyrexian Arena',
  'Impact Tremors', 'Delver of Secrets', 'Fire // Ice', 'Bonecrusher Giant', 'Valakut Awakening', 'Krenko, Mob Boss', 'Grim Monolith',
  'Rampant Growth', 'Llanowar Elves', 'Definitely Not A Card Name 123'];
const { found, missing } = await fetchCards(names, ua);
assert.deepEqual(missing, ['Definitely Not A Card Name 123']);
const a = n => { const c = found[key(n)]; assert.ok(c, n); return analyze(c.faces[0], c); };

const vault = a('Mana Vault');
assert.equal(vault.noUntap, true);
assert.deepEqual(vault.triggers.map(t => t.step), ['upkeep', 'draw']);
assert.equal(effectSteps(vault.triggers[0].effect)[0].op, 'mayPay');
assert.deepEqual(effectSteps(vault.triggers[1].effect).map(s => s.op), ['life']);
assert.equal(vault.triggers[1].cond, '~ is tapped');
assert.deepEqual(parseAdd(a('Sol Ring').mana[0].add), [['C', 'C']]);
assert.equal(parseAdd(a('Command Tower').mana[0].add, ['R']).length, 1);
assert.deepEqual(a('Stomping Ground').entersTapped, { payLife: 2 });
assert.match(a('Rootbound Crag').entersTapped.unless, /Mountain or a Forest/);
assert.equal(effectSteps(a('Evolving Wilds').abilities[0].effect)[0].op, 'search');
assert.deepEqual(effectSteps(a('Phyrexian Arena').triggers[0].effect).map(s => s.op), ['draw', 'life']);
assert.equal(a('Impact Tremors').triggers[0].ev, 'enter');
assert.equal(effectSteps(a('Impact Tremors').triggers[0].effect)[0].op, 'opp');
assert.equal(found[key('Delver of Secrets')].faces.length, 2);
assert.ok(found[key('Delver of Secrets')].faces[1].image);
assert.equal(found[key('Fire // Ice')].faces.length, 2);
assert.equal(found[key('Bonecrusher Giant')].layout, 'adventure');
assert.equal(found[key('Valakut Awakening')].layout, 'modal_dfc');
assert.ok(a('Grim Monolith').noUntap);
assert.equal(effectSteps(a('Rampant Growth').spellText)[0].op, 'search');
assert.deepEqual(a('Llanowar Elves').mana[0].cost.tap, true);
console.log(`Scryfall live check ok (${Object.keys(found).length} cards)`);
