// Forge building blocks added by coverage (M9 packages): each test plays one or two cards that needed the block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { ch } from '../web/core/state.js';
import { gainLife, addCounters } from '../web/core/ops.js';

const lands = (name, n) => Array(n).fill(name);
const settle = s => { while (s.decision) s = answerDefault(s); return s; };

test('blocks: cost "exile this card from your graveyard" (Bonebind Orator)', () => {
  let s = table([{ graveyard: ['Bonebind Orator', 'Grizzly Bears'], battlefield: lands('Swamp', 4) }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Bonebind Orator'));
  assert.ok(a && !a.manual);
  s = passRound(act(s, 0, a));
  assert.ok(find(s, 'Bonebind Orator', 'exile'));
  assert.ok(find(s, 'Grizzly Bears', 'hand'));
});

test('blocks: counters on the source (Aether Vial), life gained this turn (Angelic Accord), spells cast this turn (Brightspear Zealot)', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Lightning Bolt', 'Shock'], battlefield: ['Aether Vial', 'Angelic Accord', 'Brightspear Zealot', ...lands('Mountain', 2)] }, {}]);
  addCounters(s, find(s, 'Aether Vial'), 'CHARGE', 2);
  s = passRound(act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Aether Vial'))));
  s = settle(s);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'mana value 2 = two charge counters');
  assert.equal(ch(s, s.objs[find(s, 'Brightspear Zealot')]).p, 2);
  for (const n of ['Lightning Bolt', 'Shock']) s = passRound(answer(act(s, 0, { type: 'cast', id: find(s, n) }), ['p1']));
  assert.equal(ch(s, s.objs[find(s, 'Brightspear Zealot')]).p, 4, 'two spells this turn');
  gainLife(s, 0, 4);
  while (s.turn.step !== 'end') s = s.decision ? answerDefault(s) : pass(s);
  s = settle(passRound(settle(s)));
  assert.ok(find(s, 'Angel', 'battlefield'));
});

test('blocks: regenerate (701.19): instead of being destroyed it taps and loses its damage', () => {
  let s = table([{ battlefield: ['Drudge Skeletons', 'Swamp'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }]);
  const sk = find(s, 'Drudge Skeletons');
  s = passRound(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === sk)));
  s.turn.priority = 1;
  s = passRound(answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), [sk]));
  assert.ok(s.objs[sk] && s.objs[sk].tapped && !s.objs[sk].damage, 'regenerated');
  assert.ok(s.log.some(l => /regeneriert/.test(l)));
});

test('blocks: Saga (714): a lore counter as it enters and each precombat main phase, chapters trigger, sacrificed after the last', () => {
  let s = table([{ hand: ['The Eldest Reborn'], battlefield: lands('Swamp', 5) }, { battlefield: ['Grizzly Bears'] }]);
  s = settle(passRound(act(s, 0, { type: 'cast', id: find(s, 'The Eldest Reborn') })));
  const saga = () => s.objs[find(s, 'The Eldest Reborn', 'battlefield')];
  assert.equal(saga().counters.LORE, 1);
  s = settle(passRound(s)); // chapter I
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'I: each opponent sacrifices a creature');
  const toMain = seat => { do s = s.decision ? answerDefault(s) : pass(s); while (!(s.turn.step === 'main1' && s.turn.active === seat && !s.stack.length && !s.decision)); };
  const hand1 = () => s.players[1].hand.length;
  toMain(1); const h = hand1(); toMain(0);
  assert.equal(saga().counters.LORE, 2);
  assert.equal(hand1(), h - 1, 'II: each opponent discards');
  toMain(1); toMain(0);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'III: back under my control');
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'battlefield')].ctrl, 0);
  assert.ok(find(s, 'The Eldest Reborn', 'graveyard'), 'sacrificed after chapter III left the stack');
});

test('blocks: crew (702.122): tap creatures with enough power, the Vehicle is an artifact creature until end of turn', () => {
  let s = table([{ battlefield: ["Adventurer's Airship", 'Llanowar Elves', 'Grizzly Bears'] }, {}]);
  const ship = find(s, "Adventurer's Airship");
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === ship);
  assert.ok(a, 'crew is offered');
  s = act(s, 0, a);
  assert.equal(s.decision.ask.kind, 'choose');
  assert.throws(() => answer(s, [find(s, 'Llanowar Elves')]), /Stärke/);
  s = passRound(answer(s, [find(s, 'Grizzly Bears')]));
  assert.ok(ch(s, s.objs[ship]).types.includes('Creature'));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, true);
  while (s.turn.active === 0) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!ch(s, s.objs[ship]).types.includes('Creature'), 'until end of turn');
});

test('blocks: granted abilities (613.1f): mana (Abundant Growth), activated (Acidic Sliver), triggered (Avarice Amulet)', () => {
  let s = table([{ hand: ['Opt'], battlefield: ['Abundant Growth', 'Forest'] }, {}]);
  s.objs[find(s, 'Abundant Growth')].attachedTo = find(s, 'Forest');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Opt')), 'the Forest makes blue mana');

  s = table([{ battlefield: ['Acidic Sliver', 'Muscle Sliver', 'Mountain', 'Mountain'] }, {}]);
  const ms = find(s, 'Muscle Sliver');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === ms);
  assert.ok(a, 'the Muscle Sliver has the granted ability');
  s = passRound(answer(act(s, 0, a), ['p1']));
  assert.equal(s.players[1].life, 38);
  assert.ok(find(s, 'Muscle Sliver', 'graveyard'), 'sacrificed itself ("this permanent")');

  s = table([{ battlefield: ['Avarice Amulet', 'Grizzly Bears'] }, {}], { active: 1 });
  s.objs[find(s, 'Avarice Amulet')].attachedTo = find(s, 'Grizzly Bears');
  while (!(s.turn.active === 0 && s.turn.step === 'draw')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 2, 'upkeep trigger drew one, then the draw step');
});
