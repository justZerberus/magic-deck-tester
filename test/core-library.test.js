// Library effects: scry, surveil, dig, rearrange (701.22, 701.25).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, passRound, answer } from './core-helpers.js';
import { act } from '../web/core/game.js';

const lib = (s, seat = 0) => s.players[seat].library.map(id => s.objs[id].def);

test('library: scry 2: one to the bottom, then draw (Preordain)', () => {
  let s = table([{ hand: ['Preordain'], battlefield: ['Island'], library: ['Forest', 'Mountain', 'Plains', 'Swamp'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Preordain') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'choose');
  assert.equal(s.decision.ask.options.length, 2, 'the top two');
  s = answer(s, [find(s, 'Forest', 'library')]);
  assert.deepEqual(lib(s), ['plains', 'swamp', 'forest']);
  assert.ok(find(s, 'Mountain', 'hand'), 'then draws the kept card');
});

test('library: scry orders the cards it keeps on top', () => {
  let s = table([{ hand: ['Preordain'], battlefield: ['Island'], library: ['Forest', 'Mountain', 'Plains'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Preordain') });
  s = passRound(s);
  s = answer(s, []);
  assert.equal(s.decision.ask.kind, 'order');
  s = answer(s, [find(s, 'Mountain', 'library'), find(s, 'Forest', 'library')]);
  assert.ok(find(s, 'Mountain', 'hand'));
  assert.deepEqual(lib(s), ['forest', 'plains']);
});

test('library: surveil to the graveyard (Consider)', () => {
  let s = table([{ hand: ['Consider'], battlefield: ['Island'], library: ['Forest', 'Mountain'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Consider') });
  s = passRound(s);
  s = answer(s, [find(s, 'Forest', 'library')]);
  assert.ok(find(s, 'Forest', 'graveyard'));
  assert.ok(find(s, 'Mountain', 'hand'));
});

test('library: dig: one of the top four to the hand, the rest to the bottom (Impulse)', () => {
  let s = table([{ hand: ['Impulse'], battlefield: ['Island', 'Island'], library: ['Forest', 'Mountain', 'Plains', 'Swamp', 'Wastes'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Impulse') });
  s = passRound(s);
  assert.equal(s.decision.ask.options.length, 4);
  s = answer(s, [find(s, 'Plains', 'library')]);
  assert.equal(s.decision.ask.kind, 'order', 'the rest in any order');
  s = answer(s, s.decision.ask.options);
  assert.ok(find(s, 'Plains', 'hand'));
  assert.equal(lib(s)[0], 'wastes');
  assert.equal(s.players[0].library.length, 4);
});

test('library: rearrange the top three, may shuffle (Ponder)', () => {
  let s = table([{ hand: ['Ponder'], battlefield: ['Island'], library: ['Forest', 'Mountain', 'Plains', 'Swamp'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Ponder') });
  s = passRound(s);
  s = answer(s, [find(s, 'Plains', 'library'), find(s, 'Forest', 'library'), find(s, 'Mountain', 'library')]);
  s = answer(s, false);
  assert.ok(find(s, 'Plains', 'hand'));
  assert.deepEqual(lib(s), ['forest', 'mountain', 'swamp']);
});
