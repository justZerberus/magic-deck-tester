// M8 manual fallback: what the engine can't run is done by hand (manual.js), never silently skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, passRound, answer } from './core-helpers.js';
import { act, legalActions } from '../web/core/game.js';
import { Illegal } from '../web/core/ask.js';
import { loadCards } from '../web/core/db.js';
import { view } from '../web/core/view.js';
import { botAction } from '../web/core/bot.js';
import { ch } from '../web/core/state.js';

loadCards({ 'homemade bolt': { name: 'Homemade Bolt', layout: 'normal', cmc: 1, colorIdentity: ['R'], keywords: [], legal: 'legal',
  faces: [{ name: 'Homemade Bolt', manaCost: '{R}', typeLine: 'Instant', text: 'Homemade Bolt deals 3 damage to any target.' }] } });

test('manual: an effect the engine lacks (ExchangeControl) is asked by hand; edits repeat the question until done', () => {
  let s = table([{ battlefield: ['Djinn of Infinite Deceits', 'Llanowar Elves'] }, { battlefield: ['Grizzly Bears'] }]);
  const el = find(s, 'Djinn of Infinite Deceits');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === el && !a.manual));
  s = passRound(answer(s, [find(s, 'Grizzly Bears'), find(s, 'Llanowar Elves')]));
  assert.equal(s.decision?.ask.kind, 'manual');
  assert.equal(s.decision.ask.auto, false, 'no effect to try automatically');
  assert.ok(s.decision.ask.why.includes('api:ExchangeControl'));
  assert.match(s.decision.ask.text, /[Ee]xchange control/);
  s = answer(s, [{ op: 'tap', id: el, tapped: true }]);
  assert.equal(s.decision?.ask.kind, 'manual', 'asked again after an edit');
  assert.throws(() => answer(s, [{ op: 'tap', id: el }]), Illegal);
  s = answer(s, true);
  assert.equal(s.decision, null);
  assert.equal(s.objs[el].tapped, true);
  assert.ok(s.log.some(l => /von Hand/.test(l)));
  assert.ok(view(s, 0).objs[el].ch.gaps?.length, 'the view lists what is done by hand');
});

test('manual: a card without a script is cast by hand (mana paid by the engine), its effect done by hand', () => {
  let s = table([{ hand: ['Homemade Bolt'], battlefield: ['Mountain'] }, {}]);
  const bolt = find(s, 'Homemade Bolt');
  const a = legalActions(s, 0).find(x => x.id === bolt);
  assert.ok(a?.manual, 'offered by hand');
  assert.ok(!botAction(view(s, 0), 'hard').manual, 'bots never cast by hand');
  assert.deepEqual(view(s, 0).mana, [{ id: find(s, 'Mountain'), options: [['R']] }], 'mana can be tapped ahead (605.3a)');
  assert.deepEqual(view(s, 1).mana, [], 'only with priority');
  s = act(s, 0, a);
  assert.equal(s.objs[find(s, 'Mountain')].tapped, true);
  s = passRound(s);
  assert.equal(s.decision?.ask.kind, 'manual');
  assert.match(s.decision.ask.text, /3 damage/);
  s = answer(s, [{ op: 'life', seat: 1, n: -3 }]);
  s = answer(s, true);
  assert.equal(s.players[1].life, 37);
  assert.ok(find(s, 'Homemade Bolt', 'graveyard'));
  assert.ok(!legalActions(table([{ hand: ['Homemade Bolt'] }, {}]), 0).some(x => x.manual), 'not without mana');
});

test('manual: tools with priority; edits from other devices are checked', () => {
  let s = table([{ battlefield: ['Grizzly Bears'], library: ['Island', 'Island'] }, { hand: ['Lightning Bolt'] }]);
  const bears = find(s, 'Grizzly Bears'), bolt = find(s, 'Lightning Bolt');
  s = act(s, 0, { type: 'manual', edits: [
    { op: 'counter', id: bears, counter: 'P1P1', n: 2 }, { op: 'pump', id: bears, p: 1, t: 0 },
    { op: 'token', script: 'c_a_treasure_sac' }, { op: 'draw', n: 1 }, { op: 'life', seat: 1, n: -5 }] });
  assert.equal(ch(s, s.objs[bears]).p, 5);
  assert.equal(s.players[0].hand.length, 1);
  assert.equal(s.players[1].life, 35);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Treasure'));
  for (const edits of [[{ op: 'move', id: bolt, to: 'graveyard' }], [{ op: 'token', script: '../x' }], [{ op: 'nuke' }], [], [{ op: 'draw', n: 99 }]])
    assert.throws(() => act(s, 0, { type: 'manual', edits }), Illegal, JSON.stringify(edits));
  assert.throws(() => act(s, 1, { type: 'manual', edits: [{ op: 'draw', n: 1 }] }), Illegal, 'needs priority');
  s = act(s, 0, { type: 'manual', edits: [{ op: 'move', id: bears, to: 'graveyard' }] });
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});
