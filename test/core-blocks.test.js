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
