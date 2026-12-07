// Keyword abilities (702): equip, enchant, flashback, overload, cycling, kicker, evoke, echo, etbCounter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { ch } from '../web/core/state.js';

const lands = (name, n) => Array(n).fill(name);
const c = (s, name, zone = 'battlefield') => ch(s, s.objs[find(s, name, zone)]);
const settle = s => { while (s.decision) s = answerDefault(s); return s; };

test('keywords: equip {1} at sorcery speed (702.6)', () => {
  let s = table([{ battlefield: ['Bonesplitter', 'Grizzly Bears', 'Mountain'] }, {}]);
  const eq = legalActions(s, 0).find(a => a.type === 'activate' && a.ab === 'K:Equip:1');
  assert.ok(eq, 'equip is offered');
  s = act(s, 0, eq); // the only creature is chosen without asking
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Bonesplitter')].attachedTo, find(s, 'Grizzly Bears'));
  assert.equal(c(s, 'Grizzly Bears').p, 4);
  const opp = table([{ battlefield: ['Bonesplitter', 'Grizzly Bears', 'Mountain'] }, {}], { active: 1 });
  assert.ok(!legalActions(opp, 0).some(a => a.ab === 'K:Equip:1'), 'not on an opponent\'s turn');
});

test('keywords: an Aura is cast with a target and attached (702.5); it goes with its creature (704.5m)', () => {
  let s = table([{ hand: ["Kenrith's Transformation", 'Lightning Bolt'], battlefield: [...lands('Forest', 2), 'Mountain'] }, { battlefield: ['Goblin King'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, "Kenrith's Transformation") });
  s = passRound(s);
  s = settle(s); // its ETB: draw a card ("you may"?)
  while (s.stack.length) { s = passRound(s); s = settle(s); }
  assert.equal(s.objs[find(s, "Kenrith's Transformation")].attachedTo, find(s, 'Goblin King'));
  assert.equal(c(s, 'Goblin King').p, 3);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, [find(s, 'Goblin King')]);
  s = passRound(s);
  assert.ok(find(s, "Kenrith's Transformation", 'graveyard'));
});

test('keywords: flashback from the graveyard, then exile (702.34)', () => {
  let s = table([{ graveyard: ['Faithless Looting'], battlefield: lands('Mountain', 3), library: lands('Island', 5) }, {}]);
  const fb = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Flashback');
  assert.ok(fb, 'offered from the graveyard');
  s = act(s, 0, fb);
  s = passRound(s);
  s = settle(s);
  assert.ok(find(s, 'Faithless Looting', 'exile'));
  assert.equal(s.players[0].graveyard.length, 2, 'the two discarded cards');
});

test('keywords: overload affects each matching permanent, hexproof too (702.96)', () => {
  let s = table([{ hand: ['Cyclonic Rift'], battlefield: lands('Island', 7) }, { battlefield: ['Goblin King', 'Bonesplitter', 'Mountain', 'Gladecover Scout'] }]);
  const ol = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Overload');
  assert.ok(ol);
  s = act(s, 0, ol);
  assert.equal(s.decision, null, 'no targets to choose');
  s = passRound(s);
  assert.deepEqual(s.battlefield.map(id => s.objs[id].ctrl === 1 && ch(s, s.objs[id]).name).filter(Boolean), ['Mountain']);
  assert.ok(find(s, 'Gladecover Scout', 'hand'));
});

test('keywords: cycling from the hand (702.29)', () => {
  let s = table([{ hand: ['Lonely Sandbar'], battlefield: ['Island'], library: ['Forest'] }, {}]);
  const cy = legalActions(s, 0).find(a => a.type === 'activate' && a.ab === 'K:Cycling:U');
  assert.ok(cy);
  s = act(s, 0, cy);
  assert.ok(find(s, 'Lonely Sandbar', 'graveyard'));
  s = passRound(s);
  assert.ok(find(s, 'Forest', 'hand'));
});

test('keywords: kicker (702.33): kicked spells and permanents', () => {
  let s = table([{ hand: ['Into the Roil'], battlefield: lands('Island', 4), library: ['Forest'] }, { battlefield: ['Goblin King'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Into the Roil') });
  assert.equal(s.decision.ask.prompt, 'Kicker 1 U bezahlen?');
  s = answer(s, true);
  s = passRound(s);
  assert.ok(find(s, 'Goblin King', 'hand'));
  assert.ok(find(s, 'Forest', 'hand'), 'kicked: draw a card');
  s = table([{ hand: ['Goblin Bushwhacker'], battlefield: [...lands('Mountain', 2), 'Grizzly Bears'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Goblin Bushwhacker') });
  s = answer(s, true);
  s = passRound(s);
  assert.equal(s.stack.length, 1, 'kicked: the ETB trigger');
  s = passRound(s);
  assert.equal(c(s, 'Grizzly Bears').p, 3);
  assert.ok(c(s, 'Grizzly Bears').keywords.includes('Haste'));
});

test('keywords: evoke (702.74): enters, its abilities trigger, it is sacrificed', () => {
  let s = table([{ hand: ['Mulldrifter'], battlefield: lands('Island', 3), library: lands('Forest', 3) }, {}]);
  const ev = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Evoke');
  assert.ok(ev);
  s = act(s, 0, ev);
  s = passRound(s);
  s = settle(s); // order of the two triggers
  assert.equal(s.stack.length, 2);
  s = passRound(s); s = passRound(s);
  assert.ok(find(s, 'Mulldrifter', 'graveyard'));
  assert.equal(s.players[0].hand.length, 2);
});

test('keywords: echo (702.30): pay at the next upkeep or sacrifice', () => {
  let s = table([{ battlefield: ['Mogg War Marshal', ...lands('Mountain', 2)] }, {}], { step: 'end' });
  s.objs[find(s, 'Mogg War Marshal')].echoDue = true;
  while (!(s.turn.active === 0 && s.turn.step === 'upkeep' && s.stack.length)) s = s.decision ? answerDefault(s) : pass(s);
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'yesno');
  s = answer(s, true);
  assert.ok(find(s, 'Mogg War Marshal', 'battlefield'));
  assert.ok(!s.objs[find(s, 'Mogg War Marshal')].echoDue, 'paid once');
});

test('keywords: enters with X +1/+1 counters (Hydroid Krasis)', () => {
  let s = table([{ hand: ['Hydroid Krasis'], battlefield: [...lands('Forest', 3), ...lands('Island', 3)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Hydroid Krasis') });
  s = answer(s, 4);
  s = passRound(s); // the cast trigger: gain 2 life, draw 2 cards
  assert.equal(s.players[0].hand.length, 2);
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Hydroid Krasis')].counters.P1P1, 4);
});
