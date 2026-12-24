// Forge card scripts in web/forge/: every script parses, lookups by Scryfall name work, features are found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseScript, indexScripts, indexTokens, params } from '../web/core/forge/parse.js';
import { scriptParts, scriptFeatures, typeWords } from '../web/core/forge/features.js';
import { parseDeck, key } from '../web/engine/deck.js';

const text = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
const scripts = indexScripts(text), tokens = indexTokens(readFileSync(new URL('../web/forge/tokens.txt', import.meta.url), 'utf8'));
const types = typeWords(text);
const HEAD = { abilities: /^(?:SP|AB|DB|ST)$/, triggers: /^Mode$/, statics: /^Mode$/, replacements: /^Event$/ };

test('forge: every script parses into faces with name and types; ability lines start with their kind', () => {
  const bad = [];
  for (const block of text.split('\n\n')) {
    const s = parseScript(block);
    for (const f of s.faces) {
      if (!f.name || !f.types.length) bad.push(`${s.name}: Name/Types fehlt`);
      for (const [list, re] of Object.entries(HEAD)) for (const p of f[list]) if (!re.test(Object.keys(p)[0])) bad.push(`${s.name}: ${list} ${JSON.stringify(p).slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad.slice(0, 20), []);
  assert.ok(scripts.size > 34000);
});

test('forge: params keep the first key; values are trimmed', () => {
  assert.deepEqual(params('SP$ Draw | NumCards$ 2 | SpellDescription$ Draw two cards.'), { SP: 'Draw', NumCards: '2', SpellDescription: 'Draw two cards.' });
});

test('forge: lookup by Scryfall name, also for two-faced and split cards', () => {
  const delver = parseScript(scripts.get(key('Delver of Secrets // Insectile Aberration')));
  assert.equal(delver.mode, 'DoubleFaced');
  assert.deepEqual(delver.faces.map(f => f.name), ['Delver of Secrets', 'Insectile Aberration']);
  assert.equal(scripts.get(key('Delver of Secrets')), scripts.get(key('Delver of Secrets // Insectile Aberration')));
  assert.deepEqual(parseScript(scripts.get(key('Wear // Tear'))).faces.map(f => f.name), ['Wear', 'Tear']);
  assert.equal(parseScript(scripts.get(key('Bind'))).name, 'Bind', 'a split card does not hide the card with its front name');
  assert.match(tokens.get('r_1_1_goblin'), /^Name:Goblin Token$/m);
});

test('forge: every card of the bundled decks has a script', () => {
  const dir = new URL('../web/decks/', import.meta.url);
  const names = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).flatMap(({ file }) => parseDeck(readFileSync(new URL(file, dir), 'utf8')).map(e => e.name));
  assert.deepEqual(names.filter(n => !scripts.has(key(n))), []);
});

test('forge: features of a card, per top-level part', () => {
  assert.deepEqual([...scriptFeatures(scripts.get(key('Lightning Bolt')), types)].sort(), ['api:DealDamage', 'api:DealDamage.NumDmg', 'api:DealDamage.ValidTgts']);
  const krenko = scriptFeatures(scripts.get(key('Krenko, Mob Boss')), types);
  for (const f of ['api:Token', 'api:Token.TokenAmount', 'count:Valid', 'valid:YouCtrl', 'cost:T']) assert.ok(krenko.has(f), f);
  assert.ok(!krenko.has('valid:Goblin'), 'subtypes are types, not properties');
  const aegar = scriptFeatures(scripts.get(key('Aegar, the Freezing Flame')), types);
  assert.ok(!scriptFeatures(scripts.get(key('Emrakul, the Exigent Doom')), types).has('trig:Continuous'), 'ValidTgts$ Land is a type, not SVar:Land');
  assert.ok(aegar.has('valid:DamagedBy') && ![...aegar].some(f => f.includes(';')), 'DamagedByGiant.YouCtrl;Wizard.YouCtrl: a list of source Valids');
  const tithe = scriptParts(scripts.get(key('Smothering Tithe')), types);
  assert.deepEqual(tithe.map(p => p.id), ['T0']);
  assert.ok(tithe[0].feats.has('api:Token.UnlessCost'), 'sub-abilities behind Execute$ belong to the trigger');
});
