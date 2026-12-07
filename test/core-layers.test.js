// Static abilities and the layer system (613): lords, equipment, "loses all abilities", player statics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, answer } from './core-helpers.js';
import { act, legalActions } from '../web/core/game.js';
import { ch, hasKw, sick } from '../web/core/state.js';

const c = (s, name) => ch(s, s.objs[find(s, name, 'battlefield')]);

test('layers: lords affect the others, not themselves; keywords are granted (Goblin King, Goblin Warchief)', () => {
  const s = table([{ battlefield: ['Goblin King', 'Raging Goblin', 'Grizzly Bears'] }, { battlefield: ['Mogg Fanatic'] }]);
  assert.deepEqual([c(s, 'Goblin King').p, c(s, 'Goblin King').t], [2, 2]);
  assert.deepEqual([c(s, 'Raging Goblin').p, c(s, 'Raging Goblin').t], [2, 2]);
  assert.ok(c(s, 'Raging Goblin').keywords.includes('Landwalk:Mountain'));
  assert.deepEqual([c(s, 'Mogg Fanatic').p, c(s, 'Mogg Fanatic').t], [2, 2], 'Goblin King affects all other Goblins');
  assert.equal(c(s, 'Grizzly Bears').p, 2);
  const w = table([{ battlefield: ['Goblin Warchief', 'Mountain'], hand: ['Goblin Guide'] }, { battlefield: ['Mogg Fanatic'] }]);
  assert.ok(hasKw(c(w, 'Goblin Warchief'), 'Haste'));
  assert.ok(!hasKw(c(w, 'Mogg Fanatic'), 'Haste'), 'only Goblins you control');
});

test('layers: equipment bonus follows the equipped creature (Bonesplitter)', () => {
  const s = table([{ battlefield: ['Bonesplitter', 'Grizzly Bears', 'Raging Goblin'] }, {}]);
  assert.equal(c(s, 'Grizzly Bears').p, 2);
  s.objs[find(s, 'Bonesplitter')].attachedTo = find(s, 'Grizzly Bears');
  assert.deepEqual([c(s, 'Grizzly Bears').p, c(s, 'Grizzly Bears').t], [4, 2]);
  assert.equal(c(s, 'Raging Goblin').p, 1);
});

test('layers: "loses all abilities, is a 3/3 Elk"; set (7b) before counters and pumps (7c)', () => {
  const s = table([{ battlefield: ["Kenrith's Transformation", 'Goblin King', 'Raging Goblin'] }, {}]);
  s.objs[find(s, "Kenrith's Transformation")].attachedTo = find(s, 'Goblin King');
  const king = c(s, 'Goblin King');
  assert.deepEqual([king.p, king.t, king.colors, king.types, king.subtypes], [3, 3, ['G'], ['Creature'], ['Elk']]);
  assert.equal(c(s, 'Raging Goblin').p, 1, 'the King lost its static ability');
  s.objs[find(s, 'Goblin King')].counters = { P1P1: 1 };
  s.effects.push({ ts: 0, ids: [find(s, 'Goblin King')], mod: { AddPower: 3, AddToughness: 3 }, until: 'eot' }); // older than the Aura
  assert.deepEqual([c(s, 'Goblin King').p, c(s, 'Goblin King').t], [7, 7]);
});

test('layers: player statics: an additional land (Aesi), no maximum hand size (Reliquary Tower)', () => {
  let s = table([{ battlefield: ['Aesi, Tyrant of Gyre Strait', 'Reliquary Tower'], hand: ['Forest', 'Island', 'Swamp', ...Array(8).fill('Wastes')] }, {}]);
  const resolve = () => { while (s.stack.length || s.decision) s = s.decision ? answer(s, s.decision.ask.default) : pass(s); }; // Aesi's landfall draw
  s = act(s, 0, { type: 'play', id: find(s, 'Forest') });
  resolve();
  s = act(s, 0, { type: 'play', id: find(s, 'Island') });
  resolve();
  assert.ok(!legalActions(s, 0).some(a => a.type === 'play'), 'two lands, not three');
  const n = s.players[0].hand.length;
  assert.ok(n > 7);
  while (s.turn.active === 0) s = s.decision ? answer(s, s.decision.ask.default) : pass(s);
  assert.equal(s.players[0].hand.length, n, 'no discard in the cleanup step');
});
