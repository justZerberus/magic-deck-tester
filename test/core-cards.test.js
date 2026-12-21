// Single cards from the bundled decks whose Forge scripts need rarer parts: suspend, extra steps, transform, energy,
// "reveal until", tokens that enter attacking, equip alternative costs, counts per affected creature.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, all, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault } from '../web/core/game.js';
import { ch } from '../web/core/state.js';
import { move } from '../web/core/zones.js';

const lands = (name, n) => Array(n).fill(name);
const c = (s, name, zone = 'battlefield') => ch(s, s.objs[find(s, name, zone)]);
const settle = s => { while (s.decision) s = answerDefault(s); return s; };
const resolveAll = s => { while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s); return s; };
const untilStep = (s, step, seat = s.turn.active) => { while (!(s.turn.step === step && s.turn.active === seat)) s = s.decision ? answerDefault(s) : pass(s); return s; };
const activate = (s, name, i = 0) => act(s, 0, legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, name))[i]);

test('cards: Bloodghast has haste while an opponent is at 10 life or less', () => {
  let s = table([{ battlefield: ['Bloodghast'] }, { life: 11 }, { life: 30 }]);
  assert.ok(!c(s, 'Bloodghast').keywords.includes('Haste'));
  s.players[1].life = 10;
  assert.ok(c(s, 'Bloodghast').keywords.includes('Haste'));
});

test('cards: Return to Dust takes a second target only in your main phase', () => {
  let s = table([{ hand: ['Return to Dust'], battlefield: lands('Plains', 4) }, { battlefield: ['Sol Ring', 'Arcane Signet'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Return to Dust') });
  assert.equal(s.decision.ask.max, 2);
  s = answer(s, [find(s, 'Sol Ring'), find(s, 'Arcane Signet')]);
  s = resolveAll(s);
  assert.equal(s.exile.length, 2);
});

test('cards: Legion Warboss makes a hasty Goblin that must attack', () => {
  let s = table([{ battlefield: ['Legion Warboss'] }, {}], { step: 'main1' });
  s = pass(s); s = pass(s); // to beginning of combat: the trigger
  s = resolveAll(s);
  const g = c(s, 'Goblin');
  assert.ok(g.keywords.includes('Haste'));
  s = settle(untilStep(s, 'attackers'));
  assert.ok(s.combat.attackers[find(s, 'Goblin')], 'attacks if able');
});

test('cards: Thirst for Knowledge discards one artifact or two cards', () => {
  let s = table([{ hand: ['Thirst for Knowledge', 'Sol Ring', 'Island'], battlefield: lands('Island', 3), library: lands('Wastes', 5) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Thirst for Knowledge') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'choose');
  assert.ok(act(s, 0, { type: 'answer', value: [find(s, 'Island', 'hand'), find(s, 'Sol Ring', 'hand')] }));
  assert.throws(() => act(s, 0, { type: 'answer', value: [find(s, 'Island', 'hand')] }), /Typ/);
  s = answer(s, [find(s, 'Sol Ring', 'hand')]);
  assert.equal(s.players[0].hand.length, 4);
});

test('cards: Nissa reveals until an Elf on the second landfall this turn (DigUntil, ResolvedThisTurn)', () => {
  let s = table([{ hand: ['Forest', 'Forest'], battlefield: ['Nissa, Resurgent Animist'], library: ['Wastes', 'Llanowar Elves', 'Wastes'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
  s = resolveAll(s);
  assert.equal(s.players[0].hand.length, 1);
  s.players[0].landsPlayed = 0;
  s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
  s = resolveAll(s);
  assert.ok(find(s, 'Llanowar Elves', 'hand'));
  assert.equal(s.players[0].library.length, 2, 'the Wastes went to the bottom');
});

test('cards: Grafted Exoskeleton: the creature is sacrificed when it is unequipped', () => {
  let s = table([{ battlefield: ['Grafted Exoskeleton', 'Grizzly Bears', 'Hill Giant', ...lands('Wastes', 4)] }, {}]);
  s = activate(s, 'Grafted Exoskeleton');
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = resolveAll(s);
  assert.equal(c(s, 'Grizzly Bears').p, 4);
  s = activate(s, 'Grafted Exoskeleton');
  s = answer(s, [find(s, 'Hill Giant')]);
  s = resolveAll(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('cards: Delay exiles a spell with three time counters; it is cast for free when the last one is removed (suspend)', () => {
  let s = table([{ hand: ['Delay'], battlefield: lands('Island', 2) }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 2) }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Delay') });
  s = settle(s);
  s = resolveAll(s);
  const ex = s.objs[find(s, 'Grizzly Bears', 'exile')];
  assert.equal(ex.counters.TIME, 3);
  assert.ok(ch(s, ex).keywords.includes('Suspend'));
  for (let i = 0; i < 3; i++) { s = untilStep(s, 'upkeep', 1); s = resolveAll(s); if (i < 2) s = untilStep(s, 'draw', 1); }
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'cast without paying its mana cost');
  assert.ok(c(s, 'Grizzly Bears').keywords.includes('Haste'));
});

test('cards: a card with suspend can be suspended from hand (special action, 116.2f)', () => {
  let s = table([{ hand: ['Ancestral Vision'], battlefield: ['Island'] }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'suspend');
  assert.ok(a);
  s = act(s, 0, a);
  assert.equal(s.objs[find(s, 'Ancestral Vision', 'exile')].counters.TIME, 4);
});

test('cards: a suspended card without mana cost is cast when the last time counter is removed (118.6a: Ancestral Vision, Wheel of Fate)', () => {
  for (const [card, hand] of [['Ancestral Vision', 3], ['Wheel of Fate', 7]]) {
    let s = table([{ hand: [card], battlefield: ['Island', 'Mountain'], library: lands('Island', 12) }, { library: lands('Island', 12) }]);
    s = act(s, 0, legalActions(s, 0).find(x => x.type === 'suspend'));
    s.objs[find(s, card, 'exile')].counters.TIME = 1;
    s = untilStep(s, 'upkeep', 1);
    s = untilStep(s, 'upkeep', 0);
    s = resolveAll(s);
    assert.ok(find(s, card, 'graveyard'), `${card} was cast and resolved`);
    assert.equal(s.players[0].hand.length, hand);
  }
});

test('cards: Bruenor: +2/+0 per Equipment on each creature, first equip each turn for {0}', () => {
  let s = table([{ battlefield: ['Bruenor Battlehammer', 'Grizzly Bears', 'Short Sword', 'Short Sword', 'Wastes'] }, {}]);
  const eq = legalActions(s, 0).filter(a => a.type === 'activate' && a.alt === '0');
  assert.equal(eq.length, 2, 'both swords may use the free equip');
  s = act(s, 0, { ...eq[0] });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = resolveAll(s);
  assert.equal(c(s, 'Grizzly Bears').p, 2 + 1 + 2);
  assert.ok(!legalActions(s, 0).some(a => a.alt === '0'), 'only the first one each turn');
});

test('cards: Paradox Haze gives the enchanted player an additional upkeep step', () => {
  let s = table([{ battlefield: ['Paradox Haze'] }, {}], { active: 1, step: 'end' });
  s.objs[find(s, 'Paradox Haze')].attachedTo = 'p0';
  s = untilStep(s, 'upkeep', 0);
  s = resolveAll(s);
  s = pass(s); s = pass(s);
  assert.equal(s.turn.step, 'upkeep', 'a second upkeep');
  s = pass(s); s = pass(s);
  assert.equal(s.turn.step, 'draw');
});

test('cards: Metallurgic Summonings makes an X/X Construct for the spell\'s mana value', () => {
  let s = table([{ hand: ['Divination'], battlefield: ['Metallurgic Summonings', ...lands('Island', 3)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Divination') });
  s = resolveAll(s);
  assert.deepEqual([c(s, 'Construct').p, c(s, 'Construct').t], [3, 3]);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Metallurgic Summonings')), 'only with six artifacts');
});

test('cards: Battle Cry Goblin makes a Goblin that is tapped and attacking (pack tactics)', () => {
  let s = table([{ battlefield: ['Battle Cry Goblin', 'Craw Wurm'] }, {}], { step: 'begincombat' });
  s = pass(s); s = pass(s);
  s = answer(s, [{ id: find(s, 'Battle Cry Goblin'), target: 'p1' }, { id: find(s, 'Craw Wurm'), target: 'p1' }]);
  s = resolveAll(s);
  const g = all(s, 'Goblin', 'battlefield').find(id => s.objs[id].token);
  assert.ok(s.objs[g].tapped && s.combat.attackers[g]);
});

test('cards: Sorin returns a creature with mana value X as a Vampire', () => {
  let s = table([{ battlefield: ['Sorin, Vengeful Bloodlord'], graveyard: ['Hill Giant'] }, {}]);
  s.objs[find(s, 'Sorin, Vengeful Bloodlord')].counters = { LOYALTY: 5 };
  s = activate(s, 'Sorin, Vengeful Bloodlord', 1);
  s = answer(s, 4);
  s = settle(s);
  s = resolveAll(s);
  assert.ok(c(s, 'Hill Giant').subtypes.includes('Vampire'));
  assert.equal(s.objs[find(s, 'Sorin, Vengeful Bloodlord')].counters.LOYALTY, 1);
});

test('cards: Docent of Perfection transforms with three Wizards (701.27)', () => {
  let s = table([{ hand: ['Opt', 'Opt', 'Opt'], battlefield: ['Docent of Perfection', ...lands('Island', 3)], library: lands('Wastes', 5) }, {}]);
  const id = find(s, 'Docent of Perfection');
  for (let i = 0; i < 2; i++) { s = act(s, 0, { type: 'cast', id: find(s, 'Opt', 'hand') }); s = resolveAll(s); }
  assert.equal(ch(s, s.objs[id]).name, 'Docent of Perfection', 'two Wizards are not enough');
  s = act(s, 0, { type: 'cast', id: find(s, 'Opt', 'hand') });
  s = resolveAll(s);
  assert.equal(ch(s, s.objs[id]).name, 'Final Iteration', 'the same object');
  assert.equal(ch(s, s.objs[id]).cmc, 5, '712.6d');
});

test('cards: Galvanic Discharge: three energy, pay any amount for damage', () => {
  let s = table([{ hand: ['Galvanic Discharge'], battlefield: ['Mountain'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Galvanic Discharge') }); // the only target is chosen automatically
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'number');
  s = answer(s, 3);
  s = answer(s, true); // pay three energy
  s = resolveAll(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
  assert.equal(s.players[0].counters.ENERGY, 0);
});

test('cards: Thassa\'s Intervention counters unless its controller pays twice X', () => {
  let s = table([{ hand: ["Thassa's Intervention"], battlefield: lands('Island', 3) }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 4) }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, "Thassa's Intervention") });
  s = answer(s, [1]); // the counter mode
  s = answer(s, 1); // X = 1
  s = settle(s);
  s = passRound(s);
  assert.equal(s.decision.seat, 1);
  assert.match(s.decision.ask.prompt, /^\{2\} bezahlen/);
  s = answer(s, false);
  s = resolveAll(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('cards: Valduk makes Elementals that are exiled at the next end step', () => {
  let s = table([{ battlefield: ['Valduk, Keeper of the Flame', 'Short Sword'] }, {}]);
  s.objs[find(s, 'Short Sword')].attachedTo = find(s, 'Valduk, Keeper of the Flame');
  s = untilStep(s, 'begincombat');
  s = resolveAll(s);
  assert.equal(all(s, 'Elemental', 'battlefield').length, 1);
  s = untilStep(s, 'end');
  s = resolveAll(s);
  assert.equal(all(s, 'Elemental').length, 0);
});

test('cards: Pteramander adapts for less with instants and sorceries in the graveyard', () => {
  let s = table([{ battlefield: ['Pteramander', ...lands('Island', 4)], graveyard: ['Opt', 'Opt', 'Opt', 'Opt'] }, {}]);
  s = activate(s, 'Pteramander');
  s = resolveAll(s);
  assert.equal(s.objs[find(s, 'Pteramander')].counters.P1P1, 4, 'cost {3}{U} with four cards in the graveyard');
});

test('cards: Baral loots when your spell counters a spell', () => {
  let s = table([{ hand: ['Counterspell'], battlefield: ['Baral, Chief of Compliance', ...lands('Island', 2)], library: lands('Wastes', 3) }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 2) }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Counterspell') });
  s = settle(s);
  s = passRound(s); // Counterspell resolves: Baral triggers
  s = passRound(s);
  assert.match(s.decision.ask.prompt, /Draw/);
  s = answer(s, true);
  s = settle(s);
  assert.equal(s.players[0].hand.length, 0, 'drew one, discarded one');
  assert.equal(s.players[0].graveyard.length, 2);
});

test('cards: Fervent Champion and Auriok Steelshaper make equipping cheaper', () => {
  let s = table([{ battlefield: ['Fervent Champion', 'Auriok Steelshaper', 'Short Sword'] }, {}]);
  const eq = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Short Sword'));
  assert.ok(eq, 'equip {1} - 1 costs nothing');
  s = act(s, 0, eq);
  s = answer(s, [find(s, 'Auriok Steelshaper')]);
  s = resolveAll(s);
  assert.equal(c(s, 'Fervent Champion').p, 2, 'Knight +1/+1 while the Steelshaper is equipped');
});

test('cards: Shared Animosity counts other attackers that share a creature type', () => {
  let s = table([{ battlefield: ['Shared Animosity', 'Llanowar Elves', 'Fyndhorn Elves', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  s = pass(s); s = pass(s);
  s = answer(s, ['Llanowar Elves', 'Fyndhorn Elves', 'Grizzly Bears'].map(n => ({ id: find(s, n), target: 'p1' })));
  s = resolveAll(s);
  assert.deepEqual(['Llanowar Elves', 'Fyndhorn Elves', 'Grizzly Bears'].map(n => c(s, n).p), [2, 2, 2]);
});

test('cards: Jeska\'s Will adds {R} for each card in the target opponent\'s hand (user report 18.12.2026: no mana)', () => {
  let s = table([{ hand: ['Jeska\'s Will'], battlefield: lands('Mountain', 3) }, { hand: ['Forest', 'Forest', 'Island', 'Shock'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Jeska\'s Will') });
  while (s.decision) s = s.decision.ask.kind === 'mode' && /Add/.test(s.decision.ask.options[0]?.label) ? answer(s, [0]) : answerDefault(s);
  while (s.stack.length) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].pool.R, 4);
});

test('cards: Chaos Warp on a commander that goes to the command zone (903.9b) still reveals the top card and puts a permanent onto the battlefield (user report 18.12.2026)', () => {
  let s = table([{ commander: 'Grizzly Bears', library: ['Forest', 'Forest', 'Forest'] }, {}, { hand: ['Chaos Warp'], battlefield: lands('Mountain', 3) }, {}], { step: 'main1' });
  s.turn.active = s.turn.priority = 2;
  const bears = move(s, find(s, 'Grizzly Bears', 'command'), 'battlefield').id;
  s = act(s, 2, { type: 'cast', id: find(s, 'Chaos Warp') });
  s = answer(s, [bears]);
  while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? true : s.decision.ask.default) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'command'));
  assert.ok(find(s, 'Forest', 'battlefield'));
  assert.ok(s.log.some(l => /^Aufgedeckt: Forest/.test(l)));
});

test('cards: Loki, the Deceiver with Sakashima the Impostor as a copy: each attack trigger chooses its own Villain (603.3d; user report 18.12.2026)', () => {
  const attack = extra => {
    let s = table([{ hand: ['Sakashima the Impostor'], battlefield: ['Loki, the Deceiver', ...extra, ...lands('Island', 4)], library: lands('Island', 3) }, { library: lands('Island', 3) }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Sakashima the Impostor') });
    while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'choose' ? [find(s, 'Loki, the Deceiver')] : s.decision.ask.default) : pass(s);
    for (const id of s.battlefield) s.objs[id].since = -1;
    while (!(s.turn.step === 'attackers' && s.decision)) s = s.decision ? answerDefault(s) : pass(s);
    const atk = s.battlefield.filter(id => /Loki|Sakashima/.test(ch(s, s.objs[id]).name));
    s = answer(s, atk.map(id => ({ id, target: 'p1' })));
    const prompts = [];
    while (s.decision || s.stack.length) {
      if (s.decision?.ask.target) prompts.push(s.decision.ask.prompt);
      s = s.decision ? answer(s, s.decision.ask.target ? [s.decision.ask.options.at(-1)] : s.decision.ask.default) : pass(s);
    }
    return [prompts.map(p => p.split(':')[0]), s.battlefield.filter(id => s.objs[id].token).map(id => ch(s, s.objs[id]).name).sort()];
  };
  assert.deepEqual(attack([]), [[], ['Loki, the Deceiver', 'Sakashima the Impostor']], 'one token each: Loki copies Sakashima, Sakashima copies Loki');
  const [prompts, tokens] = attack(['Common Crook']);
  assert.deepEqual(prompts.sort(), ['Loki, the Deceiver', 'Sakashima the Impostor'], 'two separate target questions, each naming its source');
  assert.equal(tokens.length, 2);
});
