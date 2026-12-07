import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCost, pay, autoTapPlan, parseAdd } from '../web/engine/mana.js';
import { analyze, typeMatch, cardMatch } from '../web/engine/cards.js';
import { parseDeck, validate, guessCommanders, key } from '../web/engine/deck.js';
import { effectSteps } from '../web/engine/effects.js';
import { normalize } from '../web/engine/scryfall.js';
import { db } from './fixtures.js';

const info = name => analyze(db[key(name)].faces[0], db[key(name)]);

test('mana costs and payment', () => {
  assert.deepEqual(parseCost('{2}{G}{W/U}{B/P}'), ['2', 'G', 'W/U', 'B/P']);
  const pool = { W: 0, U: 1, B: 0, R: 0, G: 2, C: 1 };
  assert.deepEqual(pay(pool, parseCost('{1}{G}{G}')).pool, { W: 0, U: 1, B: 0, R: 0, G: 0, C: 0 });
  assert.equal(pay(pool, parseCost('{R}')).need, 'R');
  assert.equal(pay(pool, parseCost('{W/U}{G}')).ok, true);
  assert.equal(pay(pool, parseCost('{R/P}')).life, 2);
  assert.equal(pay(pool, parseCost('{X}{G}'), 4).need, 'generic');
  assert.deepEqual(parseAdd('{R} or {G}'), [['R'], ['G']]);
  assert.deepEqual(parseAdd('{W}, {U}, or {B}'), [['W'], ['U'], ['B']]);
  assert.deepEqual(parseAdd("one mana of any color in your commander's color identity", ['R']), [['R']]);
  assert.equal(parseAdd('{G} for each Elf you control'), null);
});

test('auto-tap prefers specific sources', () => {
  const empty = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const sources = [
    { id: 'tower', options: [['W'], ['U'], ['B'], ['R'], ['G']] },
    { id: 'forest', options: [['G']] },
    { id: 'ring', options: [['C', 'C']] },
  ];
  const plan = autoTapPlan(empty, parseCost('{2}{G}'), 0, sources);
  assert.deepEqual(plan.map(p => p.id).sort(), ['forest', 'ring']);
  assert.equal(autoTapPlan(empty, parseCost('{R}{R}'), 0, sources), null);
});

test('oracle analysis: Mana Vault', () => {
  const a = info('Mana Vault');
  assert.equal(a.noUntap, true);
  assert.deepEqual(a.mana[0].cost.tap, true);
  assert.deepEqual(parseAdd(a.mana[0].add), [['C', 'C', 'C']]);
  const [up, dr] = a.triggers;
  assert.equal(up.step, 'upkeep');
  assert.equal(up.effect, 'You may pay {4}. If you do, untap ~.');
  assert.equal(dr.step, 'draw');
  assert.equal(dr.cond, '~ is tapped');
  assert.deepEqual(effectSteps(dr.effect, 'x'), [{ op: 'life', n: -1, src: 'x' }]);
  const [mp] = effectSteps(up.effect, 'x');
  assert.equal(mp.op, 'mayPay');
  assert.equal(mp.then[0].op, 'untapSelf');
});

test('oracle analysis: lands, triggers, abilities', () => {
  assert.deepEqual(info('Forest').mana[0].options, [['G']]);
  assert.deepEqual(info('Stomping Ground').entersTapped, { payLife: 2 });
  assert.deepEqual(info('Stomping Ground').mana[0].options, [['R'], ['G']]);
  assert.deepEqual(info('Rootbound Crag').entersTapped, { unless: 'you control a Mountain or a Forest' });
  const ew = info('Evolving Wilds').abilities[0];
  assert.equal(ew.cost.sacSelf, true);
  assert.equal(effectSteps(ew.effect)[0].op, 'search');
  assert.deepEqual(info('Impact Tremors').triggers[0], { ev: 'enter', self: false, attached: false, filter: 'creature you control', batch: false, raw: info('Impact Tremors').triggers[0].raw, effect: '~ deals 1 damage to each opponent.' });
  assert.equal(info('Goblin Instigator').triggers[0].self, true);
  assert.deepEqual(effectSteps('Create a 1/1 red Goblin creature token.')[0].creature.typeLine, 'Token Creature — Goblin');
  assert.deepEqual(effectSteps('You draw a card and you lose 1 life.').map(s => s.op), ['draw', 'life']);
  assert.deepEqual(effectSteps(info('Phyrexian Arena').triggers[0].effect).map(s => s.op), ['draw', 'life']);
  assert.deepEqual(effectSteps('~ deals 3 damage to any target.')[0], { op: 'opp', n: 3, one: true, dmg: true, src: undefined });
  assert.equal(effectSteps('Exchange control of two target creatures.')[0].op, 'manual');
  assert.deepEqual(effectSteps('Destroy target creature.')[0], { op: 'hit', act: 'destroy', filter: 'creature', n: 1, label: 'Entfernen', upTo: false, src: undefined }, 'removal: other seats at a table, nothing solo');
  assert.deepEqual(effectSteps('Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.')[0].per, { k: 'bf', filter: 'Goblins' });
  const [mode] = effectSteps(info("Kolaghan's Command").spellText);
  assert.deepEqual([mode.op, mode.n, mode.steps.map(s => s[0].op)], ['mode', 2, ['pick', 'oppDo', 'hit', 'opp']], 'modes stay with their "Choose two" line');
});

test('oracle analysis: enters tapped with more text, "enters or attacks", sacrifice/graveyard triggers', () => {
  assert.deepEqual(info('Thriving Bluff').entersTapped, { always: true });
  const both = analyze({ name: 'X', typeLine: 'Creature', text: 'Whenever this creature enters or attacks, draw a card.' }).triggers;
  assert.deepEqual(both.map(t => [t.ev, t.self, t.effect]), [['enter', true, 'Draw a card.'], ['attack', true, 'Draw a card.']]);
  assert.deepEqual(info('Jaws, Relentless Predator').triggers.map(t => [t.ev, t.filter]), [['combatDamage', ''], ['toGrave', 'noncreature artifact']]);
  const tr = text => analyze({ name: 'X', typeLine: 'Enchantment', text }).triggers[0];
  assert.deepEqual([tr('Whenever you sacrifice a permanent, draw a card.').ev, tr('Whenever you sacrifice a permanent, draw a card.').filter], ['sacrifice', 'permanent']);
  assert.equal(tr('Whenever a creature you control is put into a graveyard from the battlefield, scry 1.').ev, 'toGrave');
  assert.equal(tr('Whenever you discard a card, draw a card.').ev, 'discard');
  assert.equal(effectSteps(info('Hero of Bladehold').triggers[0].effect)[0].attacking, true);
});

test('type filters', () => {
  assert.ok(typeMatch('Basic Land — Forest', 'basic land'));
  assert.ok(!typeMatch('Land — Mountain Forest', 'basic land'));
  assert.ok(typeMatch('Land — Mountain Forest', 'Forest or Island'));
  assert.ok(!typeMatch('Creature — Elf', 'noncreature '));
  assert.ok(typeMatch('Instant', 'an instant or sorcery '));
  assert.equal(typeMatch('Token Creature — Goblin', 'nontoken creature', true), false);
  assert.ok(typeMatch('Creature — Goblin Warrior', 'another Goblin you control'));
});

test('decklist parsing (Moxfield / Archidekt / plain)', () => {
  const d = parseDeck(`Commander
1 Krenko, Mob Boss (DDN) 1 *F*

Deck
1x Sol Ring (C21) 263 [Ramp]
Mana Vault
30 Mountain
1 Krenko’s Command

Sideboard
1 Lightning Bolt`);
  assert.deepEqual(d.map(e => [e.qty, e.name, e.commander]), [
    [1, 'Krenko, Mob Boss', true], [1, 'Sol Ring', false], [1, 'Mana Vault', false], [30, 'Mountain', false], [1, "Krenko's Command", false],
  ]);
  assert.equal(parseDeck('1 Atraxa, Praetors\' Voice *CMDR*')[0].commander, true);
});

test('commander validation', () => {
  const entries = [{ qty: 1, name: 'Krenko, Mob Boss' }, { qty: 2, name: 'Sol Ring' }, { qty: 97, name: 'Mountain' }, { qty: 1, name: 'Divination' }, { qty: 1, name: 'Black Lotus' }];
  const w = validate(entries, db, ['Krenko, Mob Boss']);
  assert.ok(w.some(x => x.includes('102 Karten')));
  assert.ok(w.some(x => x.includes('Sol Ring: 2 Kopien')));
  assert.ok(w.some(x => x.includes('Divination liegt außerhalb')));
  assert.ok(w.some(x => x.includes('Black Lotus ist im Commander-Format gebannt')));
  assert.ok(!w.some(x => x.includes('Mountain')));
});

test('scryfall normalize: double-faced card', () => {
  const n = normalize({
    name: 'A // B', layout: 'modal_dfc', cmc: 3, color_identity: ['R'], keywords: [], legalities: { commander: 'legal' },
    card_faces: [{ name: 'A', mana_cost: '{2}{R}', type_line: 'Instant', oracle_text: 'x', image_uris: { normal: 'a.jpg' } },
      { name: 'B', mana_cost: '', type_line: 'Land', oracle_text: '{T}: Add {R}.', image_uris: { normal: 'b.jpg' } }],
  });
  assert.equal(n.faces[1].image, 'b.jpg');
  assert.equal(n.faces[0].manaCost, '{2}{R}');
});

test('oracle analysis: cost reductions and static bonuses', () => {
  assert.deepEqual(info('Ruby Medallion').reductions, [{ filter: 'Red', n: 1 }]);
  assert.deepEqual(info('Thalia, Guardian of Thraben').reductions, [{ filter: 'Noncreature', n: -1 }]);
  assert.deepEqual(analyze({ name: 'K', typeLine: 'Creature', text: 'Creature spells you cast with mana value 6 or greater cost {2} less to cast.' }).reductions, []);
  const [lord] = info('Goblin Chieftain').statics;
  assert.deepEqual([lord.who, lord.other, lord.p, lord.t, lord.kw], ['filter', true, 1, 1, ['haste']]);
  assert.deepEqual(info('Rancor').statics[0], { who: 'attached', p: 2, t: 0, kw: ['trample'] });
  assert.equal(info('Rancor').enchant, 'creature');
  const st = t => analyze({ name: 'X', typeLine: 'Enchantment', text: t }).statics;
  assert.equal(st('Creatures you control get +1/+1.')[0].who, 'filter');
  assert.deepEqual(st('Creatures your opponents control get -1/-1.'), []);
  assert.deepEqual(st('Creatures you control get +1/+1 for each Forest you control.')[0].per, { k: 'bf', filter: 'Forest' });
  assert.deepEqual(st('Creatures you control have "{T}: Add {G}."'), []);
  assert.ok(cardMatch('Creature — Goblin', ['R'], 'a red '));
  assert.ok(!cardMatch('Instant', ['U'], 'Red '));
  assert.ok(cardMatch('Sorcery', ['U', 'R'], 'multicolored '));
});

test('decklist: section headers with counts, commander guess for MTGO lists', () => {
  const d = parseDeck('Commander (1)\n1 Krenko, Mob Boss\n\nCreatures (2)\n1 Goblin Instigator\n1 Raging Goblin\n\nSideboard (1)\n1 Lightning Bolt');
  assert.deepEqual(d.map(e => [e.name, e.commander]), [['Krenko, Mob Boss', true], ['Goblin Instigator', false], ['Raging Goblin', false]]);
  const mtgo = parseDeck('1 Sol Ring\n30 Mountain\n\n1 Krenko, Mob Boss');
  assert.ok(mtgo.every(e => !e.commander));
  assert.deepEqual(guessCommanders(mtgo, db), ['Krenko, Mob Boss']);
  assert.deepEqual(guessCommanders(parseDeck('1 Sol Ring\n1 Krenko, Mob Boss'), db), []);
});
