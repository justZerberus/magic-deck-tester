// Replacement effects (614): "enters tapped" (unless …), "doesn't untap", replaced zone changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { act } from '../web/core/game.js';

const tapped = (s, name) => s.objs[find(s, name, 'battlefield')].tapped;

test('replace: tapped lands enter tapped (614.1c, 614.12)', () => {
  let s = table([{ hand: ['Scoured Barrens'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Scoured Barrens') });
  assert.equal(tapped(s, 'Scoured Barrens'), true);
  assert.ok(!s.events.some(e => e.type === 'Taps'), 'it never became tapped');
});

test('replace: check lands look at the other lands, not at themselves', () => {
  let s = table([{ hand: ['Clifftop Retreat'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Clifftop Retreat') });
  assert.equal(tapped(s, 'Clifftop Retreat'), true, 'no Mountain or Plains');
  s = table([{ hand: ['Clifftop Retreat'], battlefield: ['Plains'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Clifftop Retreat') });
  assert.equal(tapped(s, 'Clifftop Retreat'), false);
});

test('replace: shock lands ask "pay 2 life?" as they enter', () => {
  let s = table([{ hand: ['Breeding Pool'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Breeding Pool') });
  assert.equal(s.decision.ask.kind, 'yesno');
  const no = answer(s, false);
  assert.equal(tapped(no, 'Breeding Pool'), true);
  assert.equal(no.players[0].life, 40);
  const yes = answer(s, true);
  assert.equal(tapped(yes, 'Breeding Pool'), false);
  assert.equal(yes.players[0].life, 38);
});

test('replace: "doesn\'t untap during your untap step" (Goblin Sharpshooter)', () => {
  let s = table([{ battlefield: ['Goblin Sharpshooter', 'Mountain'] }, {}], { step: 'end' });
  for (const id of s.battlefield) s.objs[id].tapped = true;
  while (s.turn.active !== 0 || s.turn.step !== 'upkeep') s = s.decision ? answer(s, s.decision.ask.default) : pass(s);
  assert.equal(tapped(s, 'Goblin Sharpshooter'), true);
  assert.equal(tapped(s, 'Mountain'), false);
});

test('replace: "exile it instead" (Rest in Peace): no graveyard, no dies trigger', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Rest in Peace'] }, { battlefield: ['Grizzly Bears', 'Blood Artist'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = passRound(s);
  assert.ok(find(s, 'Grizzly Bears', 'exile'));
  assert.ok(find(s, 'Lightning Bolt', 'exile'), 'the resolved spell too');
  assert.deepEqual(s.players.map(p => p.graveyard.length), [0, 0]);
  assert.equal(s.stack.length, 0, 'Blood Artist did not trigger');
});
