// Cost changes (601.2f): reductions, alternative costs, delve, "as though it had flash", combat restrictions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, passRound, answer } from './core-helpers.js';
import { act, legalActions } from '../web/core/game.js';

const lands = (name, n) => Array(n).fill(name);
const offered = (s, name, extra = {}) => legalActions(s, 0).find(a => a.label.startsWith(name) && Object.entries(extra).every(([k, v]) => a[k] === v));

test('costs: "Goblin spells you cast cost {1} less" (Goblin Warchief)', () => {
  const s = table([{ hand: ['Goblin King'], battlefield: ['Goblin Warchief', ...lands('Mountain', 2)] }, {}]);
  assert.ok(offered(s, 'Goblin King'), '{1}{R}{R} for {R}{R}');
  const t = table([{ hand: ['Goblin King'], battlefield: lands('Mountain', 2) }, {}]);
  assert.ok(!offered(t, 'Goblin King'));
});

test('costs: equip costs less (Auriok Steelshaper)', () => {
  let s = table([{ battlefield: ['Auriok Steelshaper', 'Bonesplitter'] }, {}]);
  const eq = legalActions(s, 0).find(a => a.ab === 'K:Equip:1');
  assert.ok(eq, 'equip {1} for {0}');
  s = act(s, 0, eq);
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Bonesplitter')].attachedTo, find(s, 'Auriok Steelshaper'));
});

test('costs: alternative cost: Force of Will (1 life, exile a blue card)', () => {
  let s = table([{ hand: ['Force of Will', 'Preordain', 'Mountain'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  s = answer(s, ['p0']);
  s = act(s, 1, { type: 'pass' });
  const fow = legalActions(s, 0).find(a => a.label.startsWith('Force of Will') && a.alt);
  assert.ok(fow, 'castable without mana');
  s = act(s, 0, fow);
  assert.equal(s.players[0].life, 39);
  assert.ok(find(s, 'Preordain', 'exile'), 'the only other blue card');
  s = passRound(s);
  assert.equal(s.stack.length, 0);
  assert.equal(s.players[0].life, 39, 'the Bolt was countered');
});

test('costs: "if you control a commander, cast it without paying its mana cost" (Fierce Guardianship)', () => {
  const s = table([{ hand: ['Fierce Guardianship'], battlefield: ['Goblin King'] }, { battlefield: ['Mountain'], hand: ['Lightning Bolt'] }], { active: 1 });
  let t = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  t = answer(t, ['p0']);
  t = act(t, 1, { type: 'pass' });
  assert.ok(!offered(t, 'Fierce Guardianship'), 'no commander');
  t.cards[t.objs[find(t, 'Goblin King')].card].commander = true;
  assert.ok(offered(t, 'Fierce Guardianship', { alt: 'S0' }));
});

test('costs: delve pays generic mana by exiling cards from the graveyard (Treasure Cruise)', () => {
  let s = table([{ hand: ['Treasure Cruise'], battlefield: ['Island'], graveyard: lands('Wastes', 7), library: lands('Forest', 3) }, {}]);
  assert.ok(offered(s, 'Treasure Cruise'));
  s = act(s, 0, { type: 'cast', id: find(s, 'Treasure Cruise') });
  assert.equal(s.decision.ask.max, 7);
  s = answer(s, s.decision.ask.default);
  assert.equal(s.exile.length, 7);
  s = passRound(s);
  assert.equal(s.players[0].hand.length, 3);
});

test('costs: cast equipment as though it had flash (Sigarda\'s Aid)', () => {
  const s = table([{ hand: ['Bonesplitter'], battlefield: ["Sigarda's Aid", 'Mountain'] }, {}], { active: 1 });
  s.turn.priority = 0;
  assert.ok(offered(s, 'Bonesplitter'));
});

test('combat: "can\'t block" and "attacks each combat if able"', () => {
  let s = table([{ battlefield: ['Goblin Rabblemaster', 'Raging Goblin'] }, { battlefield: ['Bloodghast'] }], { step: 'begincombat' });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'attackers');
  const must = s.decision.ask.options.filter(o => o.must).map(o => o.id);
  assert.deepEqual(must, [find(s, 'Raging Goblin')], 'other Goblins must attack, the Rabblemaster itself not');
  assert.throws(() => answer(s, []), /falls möglich/);
  s = answer(s, s.decision.ask.default);
  while (s.turn.step !== 'blockers' && !s.decision) s = passRound(s);
  assert.ok(!s.decision || s.decision.ask.kind !== 'blockers', 'Bloodghast can\'t block: nothing to ask');
});
