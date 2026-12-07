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

// --- damage (614.1a, 615, 616.1) ------------------------------------------------------------------------------
const bolt = (s, target, seat = 0) => passRound(answer(act(s, seat, { type: 'cast', id: find(s, 'Lightning Bolt') }), [target]));

test('replace: damage doubled (Furnace of Rath), +2 (Torbran); with both the affected player picks the order (616.1)', () => {
  let s = bolt(table([{ hand: ['Lightning Bolt'], battlefield: ['Furnace of Rath', 'Mountain'] }, {}]), 'p1');
  assert.equal(s.players[1].life, 34);
  s = table([{ hand: ['Lightning Bolt'], battlefield: ['Furnace of Rath', 'Torbran, Thane of Red Fell', 'Mountain'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = passRound(answer(s, ['p1']));
  assert.equal(s.decision?.seat, 1, 'the damaged player chooses');
  const torbran = s.decision.ask.options.find(o => /plus 2/.test(o.label)).i;
  s = answer(s, [torbran]); // (3 + 2) * 2
  assert.equal(s.players[1].life, 30);
  assert.ok(s.log.some(l => /Schaden 3 → 5/.test(l)));
});

test('replace: damage redirected to the enchanted creature (Pariah, 614.9)', () => {
  let s = table([{ battlefield: ['Pariah', 'Grizzly Bears'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
  s.objs[find(s, 'Pariah')].attachedTo = find(s, 'Grizzly Bears');
  s = bolt(s, 'p0', 1);
  assert.equal(s.players[0].life, 40);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('replace: Fog prevents all combat damage this turn (615); the effect ends with the turn', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { hand: ['Fog'], battlefield: ['Forest'] }], { step: 'begincombat' });
  s = pass(s);
  s = passRound(act(s, 1, { type: 'cast', id: find(s, 'Fog') }));
  while (s.decision?.ask.kind !== 'attackers') s = pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  while (s.turn.step !== 'main2') s = s.decision ? answer(s, s.decision.ask.default) : pass(s);
  assert.equal(s.players[1].life, 40);
  assert.ok(s.log.some(l => /verhindert/.test(l)));
  while (s.turn.active === 0) s = s.decision ? answer(s, s.decision.ask.default) : pass(s);
  assert.ok(!s.command.some(id => s.objs[id].effect), 'gone at end of turn');
});

test('replace: prevent half the damage, rounded up (Gisela, ReplaceDamage 615.7)', () => {
  const s = bolt(table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { battlefield: ['Gisela, Blade of Goldnight'] }]), 'p1');
  assert.equal(s.players[1].life, 39);
});
