import { test } from 'node:test';
import { table, find, pass, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { ch } from '../web/core/state.js';
import { loseLife } from '../web/core/ops.js';
import { valid } from '../web/core/forge/eval.js';
test('kuja', () => {
  let s = table([{ hand: ['Kuja, Genome Sorcerer'], battlefield: ['Abaddon the Despoiler', 'Swamp', 'Swamp', 'Mountain', 'Mountain'], library: ['Island', 'Shock', 'Island', 'Island'] }, {}], { step: 'main1' });
  loseLife(s, 1, 5);
  const a = legalActions(s, 0).find(x => x.type === 'cast');
  console.log(a);
  s = act(s, 0, a);
  const sp = s.stack.find(id => !s.objs[id].ability) ?? s.stack[0];
  const o = s.objs[sp];
  console.log('kw', ch(s, o).keywords, ch(s, o).cmc, o.from, o.face, s.stack.length, s.decision?.ask.kind);
  const sa = { ctrl: 0, src: find(s, 'Abaddon the Despoiler'), svars: { X: 'Count$LifeOppsLostThisTurn' } };
  for (const p of ['Card.YouCtrl', 'Card.YouOwn', 'Card.wasCastFromHand', 'Card.cmcLEX']) console.log(p, valid(s, sp, p, sa));
});
