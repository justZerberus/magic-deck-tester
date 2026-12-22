// Triggered abilities (603): ETB, dies with look-back, APNAP, ordering, "may", intervening if, ward, prowess, phases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, all, pass, passRound, answer } from './core-helpers.js';
import { act, answerDefault, legalActions } from '../web/core/game.js';
import { ch } from '../web/core/state.js';

const lands = (name, n) => Array(n).fill(name);
const names = (s, ids) => ids.map(id => s.objs[id].name || ch(s, s.objs[id]).name);

test('triggers: ETB trigger asks for its target when it goes on the stack (603.3d)', () => {
  let s = table([{ hand: ['Flametongue Kavu'], battlefield: lands('Mountain', 4) }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Flametongue Kavu') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'choose', 'trigger target');
  assert.equal(s.decision.seat, 0);
  s = answer(s, [find(s, 'Hill Giant')]);
  assert.equal(s.stack.length, 1);
  assert.equal(s.objs[s.stack[0]].trigger, true);
  s = passRound(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
});

test('triggers: Blood Artist sees every creature dying at once, itself included (603.10a)', () => {
  let s = table([{ hand: ['Wrath of God'], battlefield: [...lands('Plains', 4), 'Blood Artist', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Wrath of God') });
  s = passRound(s);
  let n = 0;
  while (s.decision) { s = answerDefault(s); n++; }
  assert.equal(s.stack.length, 3, 'three creatures died: three triggers');
  s = passRound(s); s = passRound(s); s = passRound(s);
  assert.equal(s.players[1].life, 37);
  assert.equal(s.players[0].life, 43);
});

test('triggers: APNAP: the active player\'s triggers go on the stack first and resolve last (603.3b)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Zulaport Cutthroat'] }, { battlefield: ['Zulaport Cutthroat', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = passRound(s);
  // the bears belong to P2: only P2's Cutthroat triggers ("another creature you control")
  assert.equal(s.stack.length, 1);
  assert.equal(s.objs[s.stack[0]].ctrl, 1);
  s = passRound(s);
  assert.equal(s.players[0].life, 39);
  s = table([{ hand: ['Wrath of God'], battlefield: [...lands('Plains', 4), 'Zulaport Cutthroat'] }, { battlefield: ['Zulaport Cutthroat'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Wrath of God') });
  s = passRound(s);
  assert.deepEqual(s.stack.map(id => s.objs[id].ctrl), [0, 1], 'active player\'s trigger is lower on the stack');
});

test('triggers: a player orders their own simultaneous triggers (603.3b)', () => {
  let s = table([{ hand: ['Wrath of God'], battlefield: [...lands('Plains', 4), 'Zulaport Cutthroat', 'Blood Artist'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Wrath of God') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'order');
  const opts = s.decision.ask.options;
  assert.equal(opts.length, 4, 'two creatures died: Blood Artist twice, Cutthroat twice (it sees itself and the Artist)');
  assert.equal(opts[0].label.split(':')[0], 'Zulaport Cutthroat');
  assert.match(opts[0].label, /^Zulaport Cutthroat: Whenever Zulaport Cutthroat or another creature you control dies/, 'the trigger\'s own text, not its internal name');
  s = answer(s, opts.map(o => o.i)); // resolution order: the Cutthroat triggers first
  while (s.decision) s = answerDefault(s);
  assert.equal(s.stack.length, 4);
  assert.equal(s.objs[s.stack.at(-1)].def, 'zulaport cutthroat', 'the first answered trigger is on top');
  assert.equal(s.objs[s.stack[0]].def, 'blood artist');
});

test('triggers: "you may" is asked on resolution; dies trigger of the card itself (Solemn Simulacrum)', () => {
  let s = table([{ hand: ['Solemn Simulacrum', 'Lightning Bolt'], battlefield: lands('Mountain', 5), library: ['Forest', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Solemn Simulacrum') });
  s = passRound(s);
  assert.equal(s.stack.length, 1);
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'yesno');
  s = answer(s, true);
  s = answerDefault(s);
  assert.ok(find(s, 'Forest', 'battlefield') || find(s, 'Island', 'battlefield'));
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Solemn Simulacrum', 'battlefield')]);
  s = passRound(s);
  assert.equal(s.stack.length, 1, 'dies trigger');
  s = passRound(s);
  s = answer(s, false);
  assert.equal(s.players[0].hand.length, 0, 'declined: no card');
});

test('triggers: ward counters a spell unless its controller pays (702.21)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Mountain'] }, { battlefield: ['Cackling Prowler'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Cackling Prowler')]);
  assert.equal(s.stack.length, 2, 'ward triggered');
  s = passRound(s);
  assert.equal(s.stack.length, 0, 'one Mountain left cannot pay {2}: Bolt countered');
  assert.ok(find(s, 'Cackling Prowler', 'battlefield'));
  s = table([{ hand: ['Lightning Bolt'], battlefield: lands('Mountain', 3) }, { battlefield: ['Cackling Prowler'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Cackling Prowler')]);
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'yesno', 'pay {2}?');
  assert.equal(s.decision.seat, 0);
  s = answer(s, true);
  assert.equal(s.stack.length, 1, 'paid: Bolt stays');
  s = passRound(s);
  assert.ok(find(s, 'Cackling Prowler', 'graveyard'));
});

test('triggers: prowess and upkeep triggers', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Monastery Swiftspear'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p1']);
  assert.equal(s.stack.length, 2, 'prowess on top of the Bolt');
  s = passRound(s);
  assert.equal(ch(s, s.objs[find(s, 'Monastery Swiftspear')]).p, 2);
  s = table([{ battlefield: ['Phyrexian Arena'] }, {}], { step: 'untap' });
  s.turn.priority = null;
  s = act(s, 0, { type: 'settings', settings: { fullControl: true } });
  assert.equal(s.turn.step, 'upkeep');
  assert.equal(s.stack.length, 1);
  s = passRound(s);
  assert.equal(s.players[0].hand.length, 1);
  assert.equal(s.players[0].life, 39);
});

test('triggers: "at the beginning of the end step" on every turn (Ball Lightning)', () => {
  let s = table([{ battlefield: ['Ball Lightning'] }, {}], { step: 'main2' });
  s = passRound(s);
  assert.equal(s.turn.step, 'end');
  assert.equal(s.stack.length, 1);
  s = passRound(s);
  assert.ok(find(s, 'Ball Lightning', 'graveyard'));
});

test('triggers: delayed triggers "at the beginning of the next turn\'s upkeep" (Arcane Denial)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { hand: ['Arcane Denial'], battlefield: ['Island', 'Island'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p1']);
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Arcane Denial') }); // the Bolt is the only legal target: chosen without asking
  s = passRound(s);
  assert.equal(s.stack.length, 0);
  assert.equal(s.delayed.length, 2);
  const n = s.turn.n;
  while (!(s.turn.n > n && s.turn.step === 'upkeep' && s.stack.length === 2)) {
    assert.ok(s.turn.n <= n + 1, 'reached the next upkeep');
    s = s.decision ? answerDefault(s) : pass(s);
  }
  s = passRound(s); // default order: the "up to two" trigger is on top
  assert.equal(s.decision.ask.kind, 'number', 'up to two');
  assert.equal(s.decision.seat, 0);
  s = answer(s, 1);
  assert.equal(s.players[0].hand.length, 1);
  s = passRound(s);
  assert.equal(s.players[1].hand.length, 1, 'the counterspell\'s controller draws one');
  assert.equal(s.delayed.length, 0);
});
