// More effects: Animate, Effect objects, GainControl, choices, Fact or Fiction, untap up to, investigate, infect, landwalk,
// Panharmonicon, "share a land type", losing the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { ch } from '../web/core/state.js';
import { canBlock } from '../web/core/combat.js';
import { dealDamage } from '../web/core/ops.js';
import { view } from '../web/core/view.js';

const lands = (name, n) => Array(n).fill(name);
const c = (s, name, zone = 'battlefield') => ch(s, s.objs[find(s, name, zone)]);
const settle = s => { while (s.decision) s = answerDefault(s); return s; };
const resolveAll = s => { while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s); return s; };

test('effects: a manland becomes a creature until end of turn (Animate, 7b)', () => {
  let s = table([{ battlefield: ['Lumbering Falls', ...lands('Forest', 2), ...lands('Island', 2)] }, {}]);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Lumbering Falls') && a.label.includes('3/3') || (a.type === 'activate' && a.id === find(s, 'Lumbering Falls') && a.ab !== 'A0')));
  s = passRound(s);
  const f = c(s, 'Lumbering Falls');
  assert.deepEqual([f.p, f.t, f.types.includes('Creature'), f.types.includes('Land'), f.colors.sort()], [3, 3, true, true, ['G', 'U']]);
  assert.ok(f.keywords.includes('Hexproof'));
  while (s.turn.active === 0) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!c(s, 'Lumbering Falls').types.includes('Creature'), 'until end of turn');
});

test('effects: an effect object with a static ability (Explore: an additional land this turn)', () => {
  let s = table([{ hand: ['Explore', 'Forest', 'Island'], battlefield: lands('Forest', 2), library: ['Wastes'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Explore') });
  s = passRound(s);
  assert.equal(s.command.length, 1);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
  assert.ok(legalActions(s, 0).some(a => a.type === 'play'), 'a second land');
  while (s.turn.active === 0) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.command.length, 0, 'the effect ended');
});

test('effects: "can\'t be blocked this turn" as an effect on a target (Rogue\'s Passage)', () => {
  let s = table([{ battlefield: ['Rogue\'s Passage', ...lands('Wastes', 4), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, "Rogue's Passage") && a.ab !== 'A0'));
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = passRound(s);
  assert.ok(!canBlock(s, s.objs[find(s, 'Hill Giant')], s.objs[find(s, 'Grizzly Bears')]));
  assert.ok(canBlock(s, s.objs[find(s, 'Grizzly Bears')], s.objs[find(s, 'Hill Giant')]), 'only the remembered creature');
});

test('effects: gain control while the source stays (Roil Elemental)', () => {
  let s = table([{ hand: ['Forest', 'Lightning Bolt'], battlefield: ['Roil Elemental', 'Mountain'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest') });
  s = answer(s, [find(s, 'Hill Giant')]); // the target, as the trigger goes on the stack ("you may": choosing a target says yes)
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Hill Giant')].ctrl, 0);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Roil Elemental')]);
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Hill Giant')].ctrl, 1, 'back when the Elemental left');
});

test('effects: choose one of two (Tireless Provisioner: Food or Treasure)', () => {
  let s = table([{ hand: ['Forest'], battlefield: ['Tireless Provisioner'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'mode');
  s = answer(s, [1]);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Treasure'));
});

test('effects: Fact or Fiction: an opponent separates, you choose a pile', () => {
  let s = table([{ hand: ['Fact or Fiction'], battlefield: lands('Island', 4), library: ['Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Wastes'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Fact or Fiction') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'look', 'revealed: you see the five cards');
  s = answer(s, true);
  assert.equal(s.decision.seat, 1, 'the opponent separates');
  s = answer(s, [find(s, 'Forest', 'library')]);
  assert.equal(s.decision.seat, 0);
  s = answer(s, [1]);
  assert.equal(s.players[0].hand.length, 4);
  assert.ok(find(s, 'Forest', 'graveyard'));
  assert.deepEqual(s.players[0].library.map(id => s.objs[id].def), ['wastes']);
});

test('effects: Fact or Fiction with two opponents: you choose who separates', () => {
  let s = table([{ hand: ['Fact or Fiction'], battlefield: lands('Island', 4), library: ['Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Wastes'] }, {}, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Fact or Fiction') });
  s = passRound(s);
  s = answer(s, true); // the revealed cards
  assert.deepEqual([s.decision.seat, s.decision.ask.options], [0, ['p1', 'p2']]);
  s = answer(s, ['p2']);
  assert.equal(s.decision.seat, 2, 'the chosen opponent separates');
});

test('effects: look at a hand: only the looking player sees the cards (Gitaxian Probe)', () => {
  let s = table([{ hand: ['Gitaxian Probe'], battlefield: ['Island'], library: ['Forest'] }, { hand: ['Lightning Bolt', 'Mountain'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Gitaxian Probe') });
  s = answer(s, ['p1']);
  s = settle(s);
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'look');
  assert.deepEqual(s.decision.ask.options, s.players[1].hand);
  assert.ok(view(s, 0).objs[find(s, 'Lightning Bolt', 'hand')], 'the looking player sees the card');
  assert.ok(!view(s, 1).decision.ask, 'the other player gets no question');
  assert.match(s.log.at(-1), /sieht sich die Hand von .* an/);
  assert.ok(!s.log.some(l => l.includes('Lightning Bolt')), 'the public log names no card');
  s = answer(s, true);
  assert.equal(s.players[0].hand.length, 1, 'then draws a card');
});

test('effects: untap up to three lands (Frantic Search)', () => {
  let s = table([{ hand: ['Frantic Search', 'Wastes', 'Wastes'], battlefield: lands('Island', 3), library: lands('Forest', 2) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Frantic Search') });
  s = passRound(s);
  s = settle(s);
  assert.ok(s.battlefield.every(id => !s.objs[id].tapped));
});

test('effects: investigate makes a Clue (Tireless Tracker)', () => {
  let s = table([{ hand: ['Forest'], battlefield: ['Tireless Tracker'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest') });
  s = resolveAll(s);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Clue'));
});

test('effects: infect deals poison and -1/-1 counters; landwalk (702.90, 702.14)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Goblin King', 'Raging Goblin'] }, { battlefield: ['Mountain', 'Hill Giant'] }]);
  assert.ok(!canBlock(s, s.objs[find(s, 'Hill Giant')], s.objs[find(s, 'Raging Goblin')]), 'mountainwalk');
  assert.ok(canBlock(s, s.objs[find(s, 'Hill Giant')], s.objs[find(s, 'Goblin King')]), 'the King has no mountainwalk itself');
  const t = table([{ battlefield: ['Glistener Elf'] }, { battlefield: ['Hill Giant'] }]);
  dealDamage(t, find(t, 'Glistener Elf'), 'p1', 1, true);
  dealDamage(t, find(t, 'Glistener Elf'), find(t, 'Hill Giant'), 1, true);
  assert.deepEqual([t.players[1].life, t.players[1].poison, t.objs[find(t, 'Hill Giant')].counters.M1M1, t.objs[find(t, 'Hill Giant')].damage], [40, 1, 1, 0]);
});

test('effects: a creature dying makes your triggers trigger twice (Teysa Karlov)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Teysa Karlov', 'Blood Artist', 'Grizzly Bears'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = passRound(s);
  s = settle(s);
  assert.equal(s.stack.length, 2);
});

test('effects: two basic lands that share a land type (Myriad Landscape)', () => {
  let s = table([{ battlefield: ['Myriad Landscape', ...lands('Wastes', 2)], library: ['Forest', 'Island', 'Forest'] }, {}]);
  s.objs[find(s, 'Myriad Landscape')].since = -1;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Myriad Landscape')));
  s = passRound(s);
  assert.deepEqual(s.decision.ask.default.map(id => s.objs[id].def), ['forest', 'forest']);
  assert.throws(() => answer(s, [find(s, 'Forest', 'library'), find(s, 'Island', 'library')]), /Landtyp/);
});

test('effects: lose the game unless you pay (Pact of Negation)', () => {
  let s = table([{ hand: ['Pact of Negation'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, {}], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p0']);
  s = pass(s); s = pass(s); // P2 and P3 pass, P1 has priority
  s = act(s, 0, { type: 'cast', id: find(s, 'Pact of Negation') });
  s = resolveAll(s);
  while (!(s.turn.active === 0 && s.turn.step === 'upkeep' && s.stack.length)) s = s.decision ? answerDefault(s) : pass(s);
  s = passRound(s);
  assert.ok(s.players[0].lost, 'no mana: loses');
});
