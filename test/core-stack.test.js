// Casting during resolution (Play), casting from other zones (MayPlay), copies of spells (707.10), "you may … unless"
// (Rhystic Study), remembered numbers in delayed triggers (Mana Drain), counts over sets (greatest power, Fling).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';

const lands = (name, n) => Array(n).fill(name);
const settle = s => { while (s.decision) s = answerDefault(s); return s; };
const resolveAll = s => { while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s); return s; };

test('stack: "you may draw unless that player pays {1}" (Rhystic Study)', () => {
  for (const pays of [false, true]) {
    let s = table([{ battlefield: ['Rhystic Study'] }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 3) }], { active: 1 });
    s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
    s = passRound(s); // the trigger resolves
    assert.equal(s.decision.seat, 1, 'the caster is asked to pay first');
    s = answer(s, pays);
    if (!pays) { assert.equal(s.decision.seat, 0); s = answer(s, true); }
    assert.equal(s.players[0].hand.length, pays ? 0 : 1);
  }
});

test('stack: Mana Drain adds {C} equal to the countered mana value at the next main phase', () => {
  let s = table([{ hand: ['Mana Drain'], battlefield: lands('Island', 2) }, { hand: ['Hill Giant'], battlefield: lands('Mountain', 4) }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Hill Giant') });
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Mana Drain') });
  s = settle(s);
  s = resolveAll(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
  while (!(s.turn.active === 0 && s.turn.step === 'main1')) s = s.decision ? answerDefault(s) : pass(s);
  s = passRound(s);
  assert.equal(s.players[0].pool.C, 4);
});

test('stack: draw by greatest power, then cast a spell from hand for free (Rishkar\'s Expertise)', () => {
  let s = table([{ hand: ["Rishkar's Expertise", 'Hill Giant'], battlefield: ['Craw Wurm', 'Grizzly Bears', ...lands('Forest', 6)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Rishkar's Expertise") });
  s = passRound(s);
  assert.equal(s.players[0].hand.length, 1 + 6, 'Craw Wurm has power 6');
  assert.equal(s.decision.ask.kind, 'choose');
  s = answer(s, [find(s, 'Hill Giant')]);
  s = resolveAll(s);
  assert.ok(find(s, 'Hill Giant', 'battlefield'), 'cast without paying its mana cost');
});

test('stack: cast a creature from the graveyard while you control a Zombie (Gravecrawler, MayPlay)', () => {
  const from = s => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Gravecrawler'));
  let s = table([{ graveyard: ['Gravecrawler'], battlefield: ['Swamp'] }, {}]);
  assert.ok(!from(s));
  s = table([{ graveyard: ['Gravecrawler'], battlefield: ['Swamp', 'Diregraf Ghoul'] }, {}]);
  assert.ok(from(s));
  s = act(s, 0, { type: 'cast', id: find(s, 'Gravecrawler') });
  s = resolveAll(s);
  assert.ok(find(s, 'Gravecrawler', 'battlefield'));
});

test('stack: copy a spell with new targets and return the original (Narset\'s Reversal, 707.10)', () => {
  let s = table([{ hand: ["Narset's Reversal"], battlefield: lands('Island', 2), life: 20 }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'], life: 20 }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p0']);
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, "Narset's Reversal") });
  s = settle(s); // the Bolt is the only target
  s = passRound(s);
  assert.equal(s.decision.ask.prompt, 'Neue Ziele für die Kopie wählen?');
  s = answer(s, true);
  assert.deepEqual(s.decision.ask.default, ['p0'], '707.10c: the old target is preselected and may stay');
  s = answer(s, ['p1']);
  s = resolveAll(s);
  assert.deepEqual([s.players[0].life, s.players[1].life], [20, 17]);
  assert.ok(find(s, 'Lightning Bolt', 'hand'), 'the original went back');
  assert.ok(!Object.values(s.objs).some(o => o.copy), 'the copy ceased to exist (704.5e)');
});

test('stack: X in a sacrifice cost and a copy per sacrificed creature (Plumb the Forbidden)', () => {
  let s = table([{ hand: ['Plumb the Forbidden'], battlefield: ['Grizzly Bears', 'Hill Giant', ...lands('Swamp', 2)], life: 20 }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Plumb the Forbidden') });
  assert.equal(s.decision.ask.prompt, 'X wählen');
  assert.equal(s.decision.ask.max, 2);
  s = answer(s, 2);
  s = settle(s);
  s = resolveAll(s);
  assert.equal(s.players[0].hand.length, 3);
  assert.equal(s.players[0].life, 17);
});

test('stack: damage equal to the sacrificed creature\'s power (Fling, Sacrificed$CardPower)', () => {
  let s = table([{ hand: ['Fling'], battlefield: ['Hill Giant', ...lands('Mountain', 2)] }, { life: 20 }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Fling') });
  s = settle(s);
  s = resolveAll(s);
  assert.equal(s.players[1].life, 17);
});
