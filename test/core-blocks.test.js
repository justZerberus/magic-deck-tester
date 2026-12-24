// Forge building blocks added by coverage (M9 packages): each test plays one or two cards that needed the block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, find, all, pass, passRound, answer } from './core-helpers.js';
import { act, legalActions, answerDefault, newGame } from '../web/core/game.js';
import { ch, thisTurn, hasKw, playerController } from '../web/core/state.js';
import { draw, gainLife, loseLife, dealDamage, addCounters, destroy, discard, dealDamages, counter, becomeMonarch, mill, sacrifice, createToken, attach, protectedFrom, tap, setDayTime, dayNight } from '../web/core/ops.js';
import { canBlock, canAttack } from '../web/core/combat.js';
import { sba } from '../web/core/sba.js';
import { valid, amount, defined, conditionsHold } from '../web/core/forge/eval.js';
import { def } from '../web/core/db.js';
import { view } from '../web/core/view.js';
import { cantAttack, cantBeBlockedBy, goadedBy, maxHandSize, convertMana, playerKeywords, blockTaxes } from '../web/core/statics.js';
import { leaks, invariants } from '../web/core/invariants.js';
import { move, current, hooks as zoneHooks } from '../web/core/zones.js';
import { manaSources, restrictionOk, manaAbilities } from '../web/core/mana.js';
import { canTarget } from '../web/core/forge/ability.js';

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

test('blocks: Saga (715): a lore counter as it enters and each precombat main phase, chapters trigger, sacrificed after the last', () => {
  let s = table([{ hand: ['The Eldest Reborn'], battlefield: lands('Swamp', 5) }, { battlefield: ['Grizzly Bears'] }]);
  s = settle(passRound(act(s, 0, { type: 'cast', id: find(s, 'The Eldest Reborn') })));
  const saga = () => s.objs[find(s, 'The Eldest Reborn', 'battlefield')];
  assert.equal(saga().counters.LORE, 1);
  s = settle(passRound(s)); // chapter I
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'I: each opponent sacrifices a creature');
  const toMain = seat => { do s = s.decision ? answerDefault(s) : pass(s); while (!(s.turn.step === 'main1' && s.turn.active === seat && !s.stack.length && !s.decision)); };
  const hand1 = () => s.players[1].hand.length;
  toMain(1); const h = hand1(); toMain(0);
  assert.equal(saga().counters.LORE, 2);
  assert.equal(hand1(), h - 1, 'II: each opponent discards');
  toMain(1); toMain(0);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'III: back under my control');
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'battlefield')].ctrl, 0);
  assert.ok(find(s, 'The Eldest Reborn', 'graveyard'), 'sacrificed after chapter III left the stack');
});

test('blocks: crew (702.122): tap creatures with enough power, the Vehicle is an artifact creature until end of turn', () => {
  let s = table([{ battlefield: ["Adventurer's Airship", 'Llanowar Elves', 'Grizzly Bears'] }, {}]);
  const ship = find(s, "Adventurer's Airship");
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === ship);
  assert.ok(a, 'crew is offered');
  s = act(s, 0, a);
  assert.equal(s.decision.ask.kind, 'choose');
  assert.throws(() => answer(s, [find(s, 'Llanowar Elves')]), /Stärke/);
  s = passRound(answer(s, [find(s, 'Grizzly Bears')]));
  assert.ok(ch(s, s.objs[ship]).types.includes('Creature'));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, true);
  while (s.turn.active === 0) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!ch(s, s.objs[ship]).types.includes('Creature'), 'until end of turn');
});

test('blocks: granted abilities (613.1f): mana (Abundant Growth), activated (Acidic Sliver), triggered (Avarice Amulet)', () => {
  let s = table([{ hand: ['Opt'], battlefield: ['Abundant Growth', 'Forest'] }, {}]);
  s.objs[find(s, 'Abundant Growth')].attachedTo = find(s, 'Forest');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Opt')), 'the Forest makes blue mana');

  s = table([{ battlefield: ['Acidic Sliver', 'Muscle Sliver', 'Mountain', 'Mountain'] }, {}]);
  const ms = find(s, 'Muscle Sliver');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === ms);
  assert.ok(a, 'the Muscle Sliver has the granted ability');
  s = passRound(answer(act(s, 0, a), ['p1']));
  assert.equal(s.players[1].life, 38);
  assert.ok(find(s, 'Muscle Sliver', 'graveyard'), 'sacrificed itself ("this permanent")');

  s = table([{ battlefield: ['Avarice Amulet', 'Grizzly Bears'] }, {}], { active: 1 });
  s.objs[find(s, 'Avarice Amulet')].attachedTo = find(s, 'Grizzly Bears');
  while (!(s.turn.active === 0 && s.turn.step === 'draw')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 2, 'upkeep trigger drew one, then the draw step');
});

const resolve = s => { while (s.decision || s.stack.length) s = s.decision ? answerDefault(s) : pass(s); return s; }; // without passing the step
const drain = s => { do s = settle(passRound(settle(s))); while (s.stack.length); return s; };
const toStep = (s, seat, step) => { do s = s.decision ? answerDefault(s) : pass(s); while (!(s.turn.step === step && s.turn.active === seat && !s.stack.length && !s.decision)); return s; };

test('blocks: evasion (fear 702.36, shadow 702.28), changeling (702.73), granted "can\'t block" (Blindblast)', () => {
  let s = table([{ hand: ['Blindblast'], battlefield: ['Cateran Enforcer', 'Changeling Outcast', ...lands('Mountain', 3)] },
    { battlefield: ['Grizzly Bears', 'Ornithopter', 'Drudge Skeletons'] }]);
  const o = n => s.objs[find(s, n)], fear = o('Cateran Enforcer');
  assert.deepEqual(['Grizzly Bears', 'Ornithopter', 'Drudge Skeletons'].map(n => canBlock(s, o(n), fear)), [false, true, true]);
  const sa = { ctrl: 0, src: find(s, 'Changeling Outcast'), svars: {} };
  assert.ok(valid(s, find(s, 'Changeling Outcast'), 'Creature.Elf', sa) && valid(s, find(s, 'Changeling Outcast'), 'Creature.Goblin', sa));
  assert.ok(!valid(s, find(s, 'Changeling Outcast'), 'Creature.Forest', sa), 'Forest is no creature type');
  s = passRound(answer(act(s, 0, { type: 'cast', id: find(s, 'Blindblast') }), [find(s, 'Ornithopter')]));
  assert.ok(!canBlock(s, o('Ornithopter'), fear), "can't block this turn");
});

test('blocks: fight (701.14) with TargetOnly, persist returns with a -1/-1 counter (702.79)', () => {
  let s = table([{ hand: ['Prey Upon'], battlefield: ['Grizzly Bears', 'Forest'] }, { battlefield: ['Kitchen Finks'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Prey Upon') }); // both targets are the only legal ones: chosen automatically
  s = drain(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'took 3');
  const finks = s.objs[find(s, 'Kitchen Finks', 'battlefield')];
  assert.ok(finks, 'persist brought it back');
  assert.equal(finks.counters.M1M1, 1);
  assert.equal(s.players[1].life, 42, 'and it entered again');
});

test('blocks: exalted (702.83), annihilator (702.86), bushido (702.45)', () => {
  let s = table([{ battlefield: ['Akrasan Squire', 'Eldrazi Ravager'] }, { battlefield: ['Forest', 'Forest'] }], { step: 'begincombat' });
  s = passRound(s);
  s = drain(answer(s, [{ id: find(s, 'Eldrazi Ravager'), target: 'p1' }]));
  assert.equal(ch(s, s.objs[find(s, 'Eldrazi Ravager')]).p, 7, 'attacked alone');
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 1).length, 1, 'defending player sacrificed one');

  s = table([{ battlefield: ['Battle-Mad Ronin'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  s = passRound(s);
  s = answer(s, s.decision.ask.default);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Battle-Mad Ronin') }]);
  while (s.turn.step !== 'endcombat') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Battle-Mad Ronin', 'battlefield') && find(s, 'Grizzly Bears', 'graveyard'), 'blocked: +2/+2');
});

test('blocks: storm (702.40) copies for each spell cast before it this turn', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Grapeshot'], battlefield: lands('Mountain', 3) }, {}]);
  s = passRound(answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p1']));
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Grapeshot') }), ['p1']));
  assert.equal(s.players[1].life, 35, '3 + 1 + 1 (copy)');
});

test('blocks: "doesn\'t untap during its controller\'s next untap step" (Abominable Treefolk), finality counters (122.1h)', () => {
  let s = table([{ hand: ['Abominable Treefolk'], battlefield: [...lands('Forest', 2), ...lands('Island', 2)] }, { battlefield: ['Grizzly Bears'] }]);
  const bears = find(s, 'Grizzly Bears');
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Abominable Treefolk') }));
  s = drain(s);
  assert.ok(s.objs[bears].tapped);
  s = toStep(s, 1, 'main1');
  assert.ok(s.objs[bears].tapped, 'stays tapped once');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1'); s = toStep(s, 1, 'main1');
  assert.ok(!s.objs[bears].tapped, 'untaps the time after');

  s = table([{ battlefield: ['Grizzly Bears'] }, {}]);
  addCounters(s, find(s, 'Grizzly Bears'), 'FINALITY', 1);
  destroy(s, find(s, 'Grizzly Bears'));
  assert.ok(find(s, 'Grizzly Bears', 'exile'));
});

test('blocks: affinity (702.41), convoke (702.51), basic landcycling (702.29e)', () => {
  let s = table([{ hand: ['Frogmite'], battlefield: Array(4).fill('Ornithopter') }, {}]);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Frogmite')), 'four artifacts: free');

  s = table([{ hand: ['Arboretum Elemental'], battlefield: [...lands('Forest', 5), 'Grizzly Bears', 'Grizzly Bears', 'Ornithopter', 'Ornithopter'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Arboretum Elemental') });
  assert.equal(s.decision.ask.default.length, 4, 'tap four creatures, the lands pay the rest');
  s = drain(answer(s, s.decision.ask.default));
  assert.ok(find(s, 'Arboretum Elemental', 'battlefield'));
  assert.ok(s.battlefield.every(id => s.objs[id].tapped || ch(s, s.objs[id]).name === 'Arboretum Elemental'));

  s = table([{ hand: ['Ash Barrens'], battlefield: ['Swamp'], library: ['Grizzly Bears', 'Forest'] }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Ash Barrens'));
  s = drain(act(s, 0, a));
  assert.ok(find(s, 'Forest', 'hand') && find(s, 'Ash Barrens', 'graveyard'));
});

test('blocks: Adventure (716): exiled as it resolves, then the creature is cast from exile; Omen (721) shuffles itself away', () => {
  let s = table([{ hand: ['Embereth Shieldbreaker'], battlefield: lands('Mountain', 3) }, { battlefield: ['Sol Ring'] }]);
  const casts = () => legalActions(s, 0).filter(a => a.type === 'cast');
  assert.deepEqual(casts().map(a => a.face).sort(), [0, 1], 'normally or as an Adventure');
  s = drain(act(s, 0, casts().find(a => a.face === 1)));
  assert.ok(find(s, 'Sol Ring', 'graveyard'));
  const card = find(s, 'Embereth Shieldbreaker', 'exile');
  assert.ok(card, 'on an adventure');
  assert.deepEqual(casts().map(a => [a.id, a.face]), [[card, 0]], 'only the creature, from exile');
  s = drain(act(s, 0, casts()[0]));
  assert.ok(find(s, 'Embereth Shieldbreaker', 'battlefield'));

  s = table([{ hand: ['Sagu Wildling'], battlefield: ['Forest'], library: ['Forest', 'Grizzly Bears'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.face === 1)));
  assert.ok(find(s, 'Forest', 'hand') && find(s, 'Sagu Wildling', 'library'));
});

test('blocks: "you may choose not to untap" (Endoskeleton)', () => {
  let s = table([{ battlefield: ['Endoskeleton'] }, {}], { active: 1 });
  s.objs[find(s, 'Endoskeleton')].tapped = true;
  while (!(s.decision?.ask.kind === 'yesno')) s = pass(s);
  s = answer(s, false);
  assert.ok(s.objs[find(s, 'Endoskeleton')].tapped && s.turn.active === 0);
});

test('blocks: mana with a spending restriction (106.6, Ancient Ziggurat)', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Opt'], battlefield: ['Ancient Ziggurat', 'Forest'] }, {}]);
  const castable = n => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, n));
  assert.ok(castable('Grizzly Bears') && !castable('Opt'), 'only for a creature spell');
  s = act(s, 0, { type: 'mana', id: find(s, 'Ancient Ziggurat'), opt: 1 });
  assert.equal(s.players[0].restricted.length, 1);
  assert.ok(!castable('Opt'), 'not from the pool either');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'));
  assert.equal(s.players[0].restricted.length, 0, 'spent first');
  assert.ok(s.objs[find(s, 'Forest')].tapped);
});

test('blocks: exile "until this leaves the battlefield" (610.3, Banisher Priest)', () => {
  let s = table([{ hand: ['Banisher Priest', 'Lightning Bolt'], battlefield: [...lands('Plains', 3), 'Mountain'] }, { battlefield: ['Grizzly Bears'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Banisher Priest') }));
  assert.ok(find(s, 'Grizzly Bears', 'exile'));
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }), [find(s, 'Banisher Priest')]));
  const bears = find(s, 'Grizzly Bears', 'battlefield');
  assert.ok(bears, 'back');
  assert.equal(s.objs[bears].ctrl, 1);
  assert.equal(s.effects.length, 0);
});

test('blocks: "whenever a spell … you control counters is countered" checks that it was a spell (Baral, ValidSA)', () => {
  let s = table([{ hand: ['Counterspell'], battlefield: ['Baral, Chief of Compliance', 'Island', 'Island'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
  s.turn.priority = 1;
  s = pass(answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p0']));
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Counterspell') }));
  assert.ok(s.log.includes('Auslöser: Baral, Chief of Compliance'));
});

test('blocks: "as this enters, choose …" (ETBReplacement 614.12): creature type (Adaptive Automaton), opponent (Nyxathid)', () => {
  let s = table([{ hand: ['Adaptive Automaton'], battlefield: ['Grizzly Bears', ...lands('Mountain', 3)] }, {}]);
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Adaptive Automaton') }));
  assert.equal(s.decision.ask.prompt, 'Kreaturtyp wählen');
  s = drain(answer(s, [s.decision.ask.options.find(o => o.label === 'Bear').i]));
  const aa = s.objs[find(s, 'Adaptive Automaton')];
  assert.equal(aa.chosen.type, 'Bear');
  assert.ok(ch(s, aa).subtypes.includes('Bear'), 'is the chosen type too');
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 3);

  s = table([{ hand: ['Nyxathid'], battlefield: lands('Swamp', 3) }, { hand: ['Forest', 'Forest'] }, { hand: [] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Nyxathid') }));
  const nx = s.objs[find(s, 'Nyxathid')];
  assert.equal(nx.chosen.player, 'p1', 'default: the first opponent');
  assert.equal(ch(s, nx).p, 5, '-1/-1 per card in that hand');
});

test('blocks: chosen color: mana of that color, "whenever a player casts a spell of the chosen color" (Paradise Plume)', () => {
  let s = table([{ hand: ['Paradise Plume', 'Llanowar Elves'], battlefield: lands('Mountain', 4) }, {}]);
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Paradise Plume') }));
  assert.equal(s.decision.ask.prompt, 'Farbe wählen');
  s = resolve(answer(s, [s.decision.ask.options.find(o => o.label === 'Grün').i]));
  assert.equal(s.objs[find(s, 'Paradise Plume')].chosen.color, 'G');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Llanowar Elves')), 'the Plume makes {G}');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves') }));
  assert.equal(s.players[0].life, 41);
});

test('blocks: reflexive trigger "when you do, …" (603.12, Cavalier of Night)', () => {
  let s = table([{ hand: ['Cavalier of Night'], battlefield: ['Grizzly Bears', ...lands('Swamp', 5)] }, { battlefield: ['Hill Giant'] }]);
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Cavalier of Night') }));
  const asks = [];
  while (s.decision || s.stack.length) { if (s.decision) asks.push(s.decision.ask.kind); s = s.decision ? answerDefault(s) : pass(s); }
  assert.equal(find(s, 'Grizzly Bears', 'graveyard') != null, true, 'sacrificed');
  assert.ok(find(s, 'Hill Giant', 'graveyard'), 'when you do: destroy target creature an opponent controls');
});

test('blocks: "for each player/creature" (RepeatEach): Winds of Change, Rakdos Charm deals all damage at once', () => {
  let s = table([{ hand: ['Winds of Change', 'Forest', 'Forest'], battlefield: ['Mountain'] }, { hand: ['Forest'] }, { hand: [] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Winds of Change') }));
  assert.deepEqual(s.players.map(p => p.hand.length), [2, 1, 0], 'each player draws as many as they shuffled away');
  const forests = p => [...p.hand, ...p.library].filter(id => ch(s, s.objs[id]).name === 'Forest').length;
  assert.deepEqual(s.players.map(forests), [2, 1, 0], 'shuffled into the library (Shuffle$ True), maybe drawn again');

  s = table([{ hand: ['Rakdos Charm'], battlefield: ['Grizzly Bears', 'Grizzly Bears', 'Badlands', 'Badlands'] }, { battlefield: ['Hill Giant'] }]);
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Rakdos Charm') }));
  s = drain(s.decision ? answer(s, [2]) : s);
  assert.deepEqual(s.players.map(p => p.life), [38, 39]);
});

test('blocks: copies (707): enter as a copy (Clone), populate (Coursers\' Accord), "becomes a copy until end of turn" (Cytoshape), token copy except not legendary (Helm of the Host)', () => {
  let s = table([{ hand: ['Clone'], battlefield: lands('Island', 4) }, { battlefield: ['Hill Giant'] }]);
  const card = s.objs[find(s, 'Clone')].card;
  s = resolve(passRound(act(s, 0, { type: 'cast', id: find(s, 'Clone') })));
  const c = Object.values(s.objs).find(o => o.card === card);
  assert.equal(ch(s, c).name, 'Hill Giant', 'the Clone is a Hill Giant');
  assert.deepEqual([ch(s, c).p, ch(s, c).t], [3, 3]);
  destroy(s, c.id);
  s = settle(s);
  assert.ok(find(s, 'Clone', 'graveyard'), 'in the graveyard it is a Clone again (400.7)');

  s = table([{ hand: ["Coursers' Accord"], battlefield: [...lands('Forest', 3), ...lands('Plains', 3)] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Coursers' Accord") }));
  const centaurs = s.battlefield.filter(id => ch(s, s.objs[id]).name.includes('Centaur'));
  assert.equal(centaurs.length, 2, 'populate copies the Centaur token');
  assert.ok(centaurs.every(id => s.objs[id].token && ch(s, s.objs[id]).p === 3));

  s = table([{ hand: ['Cytoshape'], battlefield: ['Grizzly Bears', 'Forest', 'Island', 'Island'] }, { battlefield: ['Hill Giant'] }]);
  const bear = find(s, 'Grizzly Bears');
  s = passRound(answer(act(s, 0, { type: 'cast', id: find(s, 'Cytoshape') }), [bear]));
  assert.match(s.decision.ask.prompt, /nonlegendary creature to copy/);
  s = resolve(answer(s, [find(s, 'Hill Giant')]));
  assert.equal(ch(s, s.objs[bear]).name, 'Hill Giant');
  s = toStep(s, 1, 'upkeep');
  assert.equal(ch(s, s.objs[bear]).name, 'Grizzly Bears', 'until end of turn');

  s = table([{ battlefield: ['Helm of the Host', 'Isamaru, Hound of Konda'] }, {}]);
  s.objs[find(s, 'Helm of the Host')].attachedTo = find(s, 'Isamaru, Hound of Konda');
  s = toStep(s, 0, 'begincombat');
  s = drain(s);
  const dogs = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Isamaru, Hound of Konda');
  assert.equal(dogs.length, 2, 'the copy is not legendary, so both stay (704.5j)');
  const tok = s.objs[dogs.find(id => s.objs[id].token)];
  assert.ok(!ch(s, tok).supertypes.includes('Legendary') && ch(s, tok).keywords.includes('Haste'));
});

test('blocks: cost increases (601.2f, Sphere of Resistance, Thalia), "can\'t cast more than one spell each turn" (Rule of Law)', () => {
  const castable = (s, name) => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, name));
  let s = table([{ hand: ['Grizzly Bears', 'Shock'], battlefield: ['Sphere of Resistance', 'Thalia, Guardian of Thraben', 'Forest', 'Mountain'] }, {}]);
  assert.ok(!castable(s, 'Grizzly Bears'), '{1}{G} + {1}');
  assert.ok(!castable(s, 'Shock'), '{R} + {1} + {1}');
  s = table([{ hand: ['Grizzly Bears', 'Shock'], battlefield: ['Sphere of Resistance', 'Thalia, Guardian of Thraben', 'Forest', 'Mountain', 'Mountain'] }, {}]);
  assert.ok(castable(s, 'Grizzly Bears') && castable(s, 'Shock'));

  s = table([{ hand: ['Grizzly Bears', 'Llanowar Elves'], battlefield: ['Rule of Law', ...lands('Forest', 4)] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves') }));
  assert.ok(!castable(s, 'Grizzly Bears'), 'one spell each turn');
});

test('blocks: attack restrictions (508.1c): Moat, "can\'t attack unless defending player controls an Island" (Deep-Sea Serpent)', () => {
  const declare = s => { while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s); return s.decision.ask.options.map(o => [o.id, o.targets]); };
  let s = table([{ battlefield: ['Deep-Sea Serpent', 'Grizzly Bears'] }, { battlefield: ['Island'] }, { battlefield: ['Forest'] }], { step: 'begincombat' });
  assert.deepEqual(declare(s), [[find(s, 'Deep-Sea Serpent'), ['p1']], [find(s, 'Grizzly Bears'), ['p1', 'p2']]], 'the Serpent only attacks the player with an Island');
  s = table([{ battlefield: ['Serra Angel', 'Grizzly Bears', 'Moat'] }, {}], { step: 'begincombat' });
  assert.deepEqual(declare(s), [[find(s, 'Serra Angel'), ['p1']]], 'without flying they can\'t attack');
});

test('blocks: "can\'t be countered" (Carnage Tyrant), prevention shield (615.7, Healing Salve), mill and remember (Seed of Hope)', () => {
  let s = table([{ hand: ['Carnage Tyrant'], battlefield: lands('Forest', 6) }, { hand: ['Counterspell'], battlefield: lands('Island', 2) }]);
  s = pass(act(s, 0, { type: 'cast', id: find(s, 'Carnage Tyrant') }));
  s = drain(act(s, 1, { type: 'cast', id: find(s, 'Counterspell') }));
  assert.ok(find(s, 'Carnage Tyrant', 'battlefield'), 'resolves anyway');

  s = table([{ hand: ['Healing Salve', 'Shock', 'Shock'], battlefield: ['Grizzly Bears', 'Plains', 'Mountain', 'Mountain'] }, {}]);
  const bear = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Healing Salve') });
  s = answer(s, [1]); // prevent
  s = resolve(passRound(answer(s, [bear])));
  for (let i = 0; i < 2; i++) s = resolve(passRound(answer(act(s, 0, { type: 'cast', id: find(s, 'Shock', 'hand') }), [bear])));
  assert.equal(s.objs[bear].damage, 1, '3 of 4 damage prevented');

  s = table([{ hand: ['Seed of Hope'], battlefield: ['Forest'], library: ['Grizzly Bears', 'Shock', ...lands('Wastes', 5)] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Seed of Hope') }));
  assert.ok(find(s, 'Grizzly Bears', 'hand'), 'the milled permanent card');
  assert.ok(find(s, 'Shock', 'graveyard'));
});

test('blocks: "enters with additional counters" (Grumgully), copy with counters (Altered Ego)', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Grumgully, the Generous', 'Forest', 'Forest'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 3);

  s = table([{ hand: ['Altered Ego'], battlefield: [...lands('Forest', 3), ...lands('Island', 2)] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Altered Ego') });
  if (s.decision?.ask.kind === 'number') s = answer(s, 1);
  s = resolve(passRound(s));
  const ego = s.battlefield.find(id => s.objs[id].ctrl === 0 && ch(s, s.objs[id]).name === 'Hill Giant');
  assert.equal(ch(s, s.objs[ego]).p, 4, 'a Hill Giant with one more +1/+1 counter');
});

test('blocks: "exiled with" (406.6, Faceless Butcher), imprint (Dino DNA), Defined$ Valid (Golgari Charm)', () => {
  let s = table([{ hand: ['Faceless Butcher'], battlefield: lands('Swamp', 4) }, { battlefield: ['Hill Giant'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Faceless Butcher') }));
  assert.ok(find(s, 'Hill Giant', 'exile'));
  destroy(s, find(s, 'Faceless Butcher'));
  s = drain(s);
  assert.ok(find(s, 'Hill Giant', 'battlefield'), 'returns when the Butcher leaves');

  s = table([{ battlefield: ['Dino DNA', ...lands('Forest', 7)], graveyard: ['Grizzly Bears'] }, {}]);
  const ab = (name, i) => legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, name))[i];
  s = drain(act(s, 0, ab('Dino DNA', 0)));
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'exile')].exiledWith, find(s, 'Dino DNA'));
  s = drain(act(s, 0, ab('Dino DNA', 0)));
  const dino = s.objs[s.battlefield.find(id => s.objs[id].token)];
  assert.deepEqual([ch(s, dino).name, ch(s, dino).p, ch(s, dino).t, ch(s, dino).colors, ch(s, dino).subtypes, ch(s, dino).keywords.includes('Trample')], ['Grizzly Bears', 6, 6, ['G'], ['Dinosaur'], true]);

  s = table([{ hand: ['Golgari Charm'], battlefield: ['Grizzly Bears', 'Hill Giant', 'Swamp', 'Forest'] }, { battlefield: ['Llanowar Elves'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Golgari Charm') });
  s = resolve(passRound(answer(s, [2])));
  assert.deepEqual([find(s, 'Grizzly Bears'), find(s, 'Hill Giant'), find(s, 'Llanowar Elves')].map(id => s.objs[id].regen || 0), [1, 1, 0]);
});

test('blocks: unearth (702.84), buyback (702.27), escape (702.138), rebound (702.88), cascade (702.85)', () => {
  let s = table([{ graveyard: ['Dregscape Zombie'], battlefield: ['Swamp'] }, {}]);
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Dregscape Zombie'));
  s = resolve(act(s, 0, ab));
  const z = s.objs[find(s, 'Dregscape Zombie', 'battlefield')];
  assert.ok(ch(s, z).keywords.includes('Haste'));
  s = toStep(s, 1, 'upkeep');
  assert.ok(find(s, 'Dregscape Zombie', 'exile'), 'exiled at the end step');

  s = table([{ hand: ['Whispers of the Muse'], battlefield: lands('Island', 6) }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Whispers of the Muse') }));
  assert.ok(find(s, 'Whispers of the Muse', 'hand'), 'back to the hand');

  s = table([{ graveyard: ['Cling to Dust', ...lands('Wastes', 5), 'Grizzly Bears'], battlefield: lands('Swamp', 4) }, {}]);
  const esc = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Cling to Dust'));
  assert.ok(esc, 'castable from the graveyard');
  s = drain(answer(act(s, 0, esc), [find(s, 'Grizzly Bears')]));
  assert.equal(s.players[0].graveyard.length, 1, 'five others exiled as the cost, the spell back in the graveyard');

  s = table([{ hand: ['Staggershock'], battlefield: lands('Mountain', 3) }, {}]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Staggershock') }), ['p1']));
  assert.ok(find(s, 'Staggershock', 'exile'));
  while (!s.decision?.ask.target) s = s.decision ? answerDefault(s) : pass(s); // the next upkeep: cast it (default yes), then its target
  s = drain(answer(s, ['p1']));
  assert.equal(s.players[1].life, 36, 'cast again from exile for free');
  assert.ok(find(s, 'Staggershock', 'graveyard'));

  s = table([{ hand: ['Bloodbraid Elf'], battlefield: [...lands('Forest', 2), ...lands('Mountain', 2)], library: ['Forest', 'Hill Giant', 'Grizzly Bears', 'Shock'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Bloodbraid Elf') }));
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'the first nonland card with lesser mana value, cast for free');
  assert.deepEqual(s.players[0].library.slice(-2).map(id => ch(s, s.objs[id]).name).sort(), ['Forest', 'Hill Giant'], 'the rest on the bottom (random order, 702.85a)');
});

test('blocks: counts: domain (Tribal Flames), "unless you attacked this turn" (Chart a Course), creatures that died this turn (Bone Devourer)', () => {
  let s = table([{ hand: ['Tribal Flames'], battlefield: ['Mountain', 'Forest', 'Forest', 'Island'] }, {}]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Tribal Flames') }), ['p1']));
  assert.equal(s.players[1].life, 37, 'three basic land types');

  s = table([{ hand: ['Chart a Course'], battlefield: ['Island', 'Island'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Chart a Course') }));
  assert.deepEqual([s.players[0].hand.length, s.players[0].graveyard.length], [1, 2], 'drew two, discarded one');
  s = table([{ hand: ['Chart a Course'], battlefield: ['Island', 'Island', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  s = toStep(s, 0, 'main2');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Chart a Course') }));
  assert.equal(s.players[0].hand.length, 2, 'attacked: no discard');

  s = table([{ hand: ['Bone Devourer', 'Shock'], battlefield: ['Grizzly Bears', ...lands('Swamp', 4), 'Mountain'] }, { battlefield: ['Llanowar Elves'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Shock') }), [find(s, 'Grizzly Bears')]));
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Bone Devourer') }));
  assert.equal(s.objs[find(s, 'Bone Devourer')].counters.P1P1, 1, 'one creature died this turn');
});

test('blocks: face down (708): morph cast for {3} as a nameless 2/2, hidden from others, turned face up as a special action (702.37e), megamorph, "when turned face up"', () => {
  let s = table([{ hand: ['Exalted Angel'], battlefield: lands('Plains', 7) }, {}]);
  const fd = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph');
  assert.ok(fd, 'castable face down');
  s = drain(act(s, 0, fd));
  const id = s.battlefield.find(x => s.objs[x].hidden);
  let c = ch(s, s.objs[id]);
  assert.deepEqual([c.name, c.p, c.t, c.types, c.colors, c.keywords], ['', 2, 2, ['Creature'], [], []]);
  assert.equal(s.battlefield.filter(x => ch(s, s.objs[x]).name === 'Plains' && !s.objs[x].tapped).length, 4, 'paid {3}');
  const other = view(s, 1).objs[id], mine = view(s, 0).objs[id];
  assert.ok(!other.hidden && !other.card && !other.real && other.ch.name === '', 'the opponent sees a nameless 2/2');
  assert.equal(mine.real.name, 'Exalted Angel', 'its controller may look at it (708.5)');
  assert.ok(!s.log.some(l => l.includes('Exalted Angel')), 'nothing in the log');
  const up = legalActions(s, 0).find(a => a.type === 'turnUp' && a.id === id);
  s = act(s, 0, up);
  c = ch(s, s.objs[id]);
  assert.deepEqual([c.name, c.p, s.objs[id].id], ['Exalted Angel', 4, id], 'the same object, face up');

  s = table([{ hand: ['Den Protector'], battlefield: lands('Forest', 5), graveyard: ['Shock'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Megamorph')));
  const dp = s.battlefield.find(x => s.objs[x].hidden);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'turnUp')));
  assert.equal(ch(s, s.objs[dp]).p, 3, 'megamorph: a +1/+1 counter');
  assert.ok(find(s, 'Shock', 'hand'), 'when turned face up: card back from the graveyard');
  destroy(s, dp);
  s = settle(s);
  assert.ok(find(s, 'Den Protector', 'graveyard'));
});

test('blocks: branch (Rancid Earth with and without threshold), reveal from hand (Armored Kincaller)', () => {
  let s = table([{ hand: ['Rancid Earth'], battlefield: lands('Swamp', 3), graveyard: lands('Swamp', 6) }, { battlefield: ['Forest', 'Llanowar Elves'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Rancid Earth') }), [find(s, 'Forest')]));
  assert.ok(find(s, 'Forest', 'graveyard') && find(s, 'Llanowar Elves', 'battlefield') && s.players[1].life === 40, 'six cards: only the land');
  s = table([{ hand: ['Rancid Earth'], battlefield: lands('Swamp', 3), graveyard: lands('Swamp', 7) }, { battlefield: ['Forest', 'Llanowar Elves'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Rancid Earth') }), [find(s, 'Forest')]));
  assert.ok(find(s, 'Forest', 'graveyard') && find(s, 'Llanowar Elves', 'graveyard'), 'threshold: 1 damage to each creature');
  assert.deepEqual([s.players[0].life, s.players[1].life], [39, 39]);

  s = table([{ hand: ['Armored Kincaller', 'Armored Kincaller'], battlefield: lands('Forest', 3) }, {}]);
  s = act(s, 0, { type: 'cast', id: s.players[0].hand[0] });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.options, s.players[0].hand, 'the other Dinosaur may be revealed');
  s = drain(answerDefault(s));
  assert.equal(s.players[0].life, 43);
  assert.ok(s.log.some(l => l.includes('zeigt: Armored Kincaller')));
});

test('blocks: dice (706, Adorable Kitten, "whenever you roll" Brazen Dwarf), coins (705, Goblin Bangchuckers, Crazed Firecat)', () => {
  let s = table([{ hand: ['Adorable Kitten'], battlefield: ['Plains', 'Brazen Dwarf'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Adorable Kitten') }));
  const roll = +s.log.find(l => l.includes('würfelt (W6)')).match(/: (\d)$/)[1];
  assert.equal(s.players[0].life, 40 + roll, 'gains life equal to the result');
  assert.equal(s.players[1].life, 39, 'Brazen Dwarf triggered');

  for (const seed of [1, 7]) { // seed 1 loses the flip, 7 wins it
    s = table([{ battlefield: ['Goblin Bangchuckers'] }, {}], { seed });
    s.objs[find(s, 'Goblin Bangchuckers')].since = -1;
    s = drain(answer(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Goblin Bangchuckers'))), ['p1']));
    const won = s.log.some(l => l.includes('gewinnt den Münzwurf'));
    assert.equal(won, seed === 7);
    assert.equal(s.players[1].life, won ? 38 : 40);
    assert.equal(s.players[0].graveyard.length, won ? 0 : 1, 'lost: 2 damage to itself');
  }

  s = table([{ hand: ['Crazed Firecat'], battlefield: lands('Mountain', 7) }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Crazed Firecat') }));
  const line = s.log.find(l => /Münzw/.test(l)), wins = /gewinnt (\d+) von/.test(line) ? +line.match(/gewinnt (\d+) von/)[1] : 0;
  assert.ok(/verliert den Münzwurf|gewinnt \d+ von \d+/.test(line), line);
  assert.equal(s.objs[find(s, 'Crazed Firecat')].counters.P1P1 || 0, wins, 'a counter for each flip won before the loss');
});

test('blocks: "blocks or becomes blocked by a creature" (Arrogant Bloodlord), return transformed (712.11a, Startled Awake)', () => {
  let s = table([{ battlefield: ['Arrogant Bloodlord'] }, { battlefield: ['Llanowar Elves'] }], { step: 'begincombat' });
  s.objs[find(s, 'Arrogant Bloodlord')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Arrogant Bloodlord'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Llanowar Elves'), attacker: find(s, 'Arrogant Bloodlord') }]);
  s = toStep(s, 0, 'main2');
  assert.ok(find(s, 'Arrogant Bloodlord', 'graveyard'), 'destroyed at end of combat');

  s = table([{ graveyard: ['Startled Awake'], battlefield: lands('Island', 5) }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Startled Awake'))));
  const id = s.battlefield.find(x => s.objs[x].face === 1);
  assert.equal(ch(s, s.objs[id]).name, 'Persistent Nightmare');
});

test('blocks: damage divided as you choose (601.2d, Arc Lightning), madness (702.35, Basking Rootwalla, Arrogant Wurm), cumulative upkeep (702.24, Arctic Wolves)', () => {
  let s = table([{ hand: ['Arc Lightning'], battlefield: lands('Mountain', 3) }, { battlefield: ['Llanowar Elves'] }]);
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Arc Lightning') }), [find(s, 'Llanowar Elves'), 'p1']);
  assert.equal(s.decision.ask.kind, 'number', 'how much to the first target');
  assert.deepEqual([s.decision.ask.min, s.decision.ask.max], [1, 2], 'at least 1 for each target');
  s = drain(answer(s, 1));
  assert.ok(find(s, 'Llanowar Elves', 'graveyard'));
  assert.equal(s.players[1].life, 38);

  s = table([{ hand: ['Basking Rootwalla', 'Arrogant Wurm'], battlefield: lands('Forest', 2) }, {}]);
  discard(s, find(s, 'Basking Rootwalla'));
  discard(s, find(s, 'Arrogant Wurm'));
  assert.equal(s.players[0].graveyard.length, 0, 'discarded into exile');
  s = drain(s);
  assert.ok(find(s, 'Basking Rootwalla', 'battlefield'), 'cast for its madness cost {0}');
  assert.ok(find(s, 'Arrogant Wurm', 'graveyard'), '{2}{G} not payable: into the graveyard');

  s = table([{ battlefield: ['Arctic Wolves', ...lands('Forest', 2)], library: lands('Forest', 5) }, { library: lands('Island', 5) }]);
  s = toStep(s, 0, 'draw');
  const w = find(s, 'Arctic Wolves');
  assert.equal(s.objs[w].counters.AGE, 1);
  assert.equal(s.battlefield.filter(x => s.objs[x].tapped).length, 2, 'paid {2}');
  s = toStep(toStep(s, 1, 'draw'), 0, 'draw');
  assert.ok(find(s, 'Arctic Wolves', 'graveyard'), 'two age counters: {4} not payable, sacrificed');
});

test('blocks: amass (701.47, Callous Dismissal), damage dealt together (Arc Trail), "is dealt damage" (Bellowing Aegisaur), "deals damage" (Armadillo Cloak)', () => {
  let s = table([{ hand: ['Callous Dismissal', 'Callous Dismissal'], battlefield: lands('Island', 4) }, { battlefield: ['Llanowar Elves', 'Grizzly Bears'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: s.players[0].hand[0] }), [find(s, 'Llanowar Elves')]));
  const army = s.battlefield.find(id => ch(s, s.objs[id]).subtypes.includes('Army'));
  assert.deepEqual([ch(s, s.objs[army]).subtypes.includes('Zombie'), ch(s, s.objs[army]).p], [true, 1], 'a 0/0 Zombie Army with a counter');
  s = drain(answer(act(s, 0, { type: 'cast', id: s.players[0].hand[0] }), [find(s, 'Grizzly Bears')]));
  assert.equal(ch(s, s.objs[army]).p, 2, 'the same Army grows');

  s = table([{ hand: ['Arc Trail'], battlefield: lands('Mountain', 2) }, { battlefield: ['Bellowing Aegisaur', 'Llanowar Elves'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Arc Trail') });
  s = drain(answer(answer(s, [find(s, 'Bellowing Aegisaur')]), ['p1']));
  assert.deepEqual([s.objs[find(s, 'Bellowing Aegisaur')].damage, s.players[1].life], [2, 39]);
  assert.equal(s.objs[find(s, 'Llanowar Elves')].counters.P1P1, 1, 'enrage triggered once');

  s = table([{ hand: ['Armadillo Cloak'], battlefield: ['Grizzly Bears', 'Forest', 'Plains', 'Plains'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Grizzly Bears')].since = -1;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Armadillo Cloak') })); // the only target
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = toStep(answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]), 0, 'main2');
  assert.deepEqual([s.players[1].life, s.players[0].life], [36, 44], 'gains life equal to the damage');
});

test('blocks: goad (701.15, Disrupt Decorum), the monarch (724, Court of Grace)', () => {
  let s = table([{ hand: ['Disrupt Decorum'], battlefield: lands('Mountain', 4) }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Llanowar Elves'] }]);
  s.objs[find(s, 'Grizzly Bears')].since = -1;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Disrupt Decorum') }));
  while (!(s.decision?.ask.kind === 'attackers' && s.turn.active === 1)) s = s.decision ? answerDefault(s) : pass(s);
  const opt = s.decision.ask.options.find(o => o.id === find(s, 'Grizzly Bears'));
  assert.deepEqual([opt.must, opt.targets], [true, ['p2']], 'must attack, and not the goading player');
  s = toStep(answerDefault(s), 0, 'upkeep');
  assert.ok(!s.effects.some(e => e.goad != null), 'ends as the goading player\'s next turn begins');

  s = table([{ hand: ['Court of Grace'], battlefield: lands('Plains', 4), library: lands('Plains', 3) }, { battlefield: ['Llanowar Elves'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Court of Grace') }));
  assert.ok(s.players[0].monarch);
  s = toStep(s, 0, 'end');
  assert.equal(s.players[0].hand.length, 1, 'the monarch draws at the end step');
  dealDamages(s, [{ src: find(s, 'Llanowar Elves'), target: 'p0', n: 1, combat: true }]);
  assert.deepEqual([s.players[0].monarch, s.players[1].monarch], [false, true], 'combat damage takes it');
});

test('blocks: extra turn (500.7, Nexus of Fate), doubling counters (Deepglow Skate), protection from a chosen color (Angelic Intervention), "can\'t attack or block" (Bound in Silence)', () => {
  let s = table([{ hand: ['Nexus of Fate'], battlefield: lands('Island', 7), library: lands('Island', 5) }, { library: lands('Island', 5) }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Nexus of Fate') }));
  s = toStep(s, 0, 'upkeep');
  assert.deepEqual([s.turn.n, s.turn.active], [2, 0], 'the extra turn comes next');
  s = toStep(s, 1, 'upkeep');
  assert.deepEqual([s.turn.n, s.turn.active], [3, 1], 'then the normal order');

  s = table([{ hand: ['Deepglow Skate'], battlefield: [...lands('Island', 5), 'Grizzly Bears'] }, {}]);
  addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 2);
  s = act(s, 0, { type: 'cast', id: find(s, 'Deepglow Skate') });
  while (!s.decision?.ask.target) s = s.decision ? answerDefault(s) : pass(s);
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 4);

  s = table([{ hand: ['Angelic Intervention'], battlefield: ['Plains', 'Plains', 'Grizzly Bears'] }, { hand: ['Shock'], battlefield: ['Mountain'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Angelic Intervention') });
  while (s.decision?.ask.kind !== 'mode') s = s.decision ? answerDefault(s) : pass(s); // the color is chosen on resolution
  const red = s.decision.ask.options.find(o => o.label === 'Rot').i;
  s = drain(answer(s, [red]));
  const bears = ch(s, s.objs[find(s, 'Grizzly Bears')]);
  assert.ok(bears.keywords.includes('Protection from red') && bears.p === 3);
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Shock') });
  assert.ok(!s.decision.ask.options.includes(find(s, 'Grizzly Bears')), 'red spells can\'t target it');

  s = table([{ battlefield: ['Grizzly Bears'] }, { hand: ['Bound in Silence'], battlefield: [...lands('Plains', 3), 'Hill Giant'] }]);
  s.turn.active = 1; s.turn.priority = 1;
  s = drain(answer(act(s, 1, { type: 'cast', id: find(s, 'Bound in Silence') }), [find(s, 'Grizzly Bears')]));
  assert.ok(!canBlock(s, s.objs[find(s, 'Grizzly Bears')], s.objs[find(s, 'Hill Giant')]), "can't block");
  assert.ok(cantAttack(s, find(s, 'Grizzly Bears'), 'p1'), "can't attack");
});

test('blocks: "cast from a graveyard" (Ash Zealot), "when that creature dies this turn" (Burn Away)', () => {
  let s = table([{ graveyard: ['Think Twice'], battlefield: [...lands('Island', 3), 'Ash Zealot'] }, {}]);
  const fb = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Flashback');
  s = drain(act(s, 0, fb));
  assert.equal(s.players[0].life, 37, 'Ash Zealot deals 3 to the caster');

  s = table([{ hand: ['Burn Away'], battlefield: lands('Mountain', 5) }, { battlefield: ['Hill Giant'], graveyard: ['Shock', 'Llanowar Elves'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Burn Away') })); // the only target
  assert.equal(s.players[1].graveyard.length, 0, 'its controller\'s graveyard is exiled');
  assert.ok(find(s, 'Hill Giant', 'exile'));
});

test('blocks: prepared (723.3, Abigale), suspected (701.60, Person of Interest), solved (702.169, Case of the Ransacked Lab)', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Abigale, Poet Laureate', ...lands('Forest', 2), ...lands('Plains', 3)] }, {}]);
  const ab = find(s, 'Abigale, Poet Laureate');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  const copy = s.objs[ab].prepared;
  assert.ok(copy != null && s.objs[copy].zone === 'exile', 'a copy of the prepare spell waits in exile');
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.id === copy);
  assert.ok(a, 'its controller may cast it');
  s = act(s, 0, a);
  assert.equal(s.objs[ab].prepared, undefined, 'unprepared as it is cast');
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1);
  assert.ok(!Object.values(s.objs).some(o => o.prepareOf != null), 'the copy is gone');

  s = table([{ hand: ['Person of Interest'], battlefield: lands('Mountain', 4) }, { battlefield: ['Grizzly Bears'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Person of Interest') }));
  const poi = s.objs[find(s, 'Person of Interest')];
  assert.ok(ch(s, poi).keywords.includes('Menace') && !canBlock(s, poi, s.objs[find(s, 'Grizzly Bears')]), 'menace, can\'t block');
  assert.ok(valid(s, poi.id, 'Creature.IsSuspected', { ctrl: 0, src: poi.id }));

  s = table([{ hand: lands('Shock', 5).map(() => 'Shock'), battlefield: [...lands('Mountain', 5), 'Case of the Ransacked Lab'], library: lands('Mountain', 3) }, {}]);
  for (let i = 0; i < 4; i++) s = drain(answer(act(s, 0, { type: 'cast', id: s.players[0].hand[0] }), ['p1']));
  s = toStep(s, 0, 'end');
  const lab = s.objs[find(s, 'Case of the Ransacked Lab')];
  assert.ok(lab.solved, 'solved at the end step: four spells this turn');
  s = drain(answer(act(s, 0, { type: 'cast', id: s.players[0].hand[0] }), ['p1']));
  assert.equal(s.players[0].hand.length, 1, 'solved: draws a card');
});

test('blocks: naming a card (201.3, Pithing Needle, Cabal Therapy), "can\'t be activated" (602.5, Collector Ouphe), state triggers (603.8, Bog Serpent)', () => {
  let s = table([{ hand: ['Pithing Needle'], battlefield: ['Mountain'] }, { battlefield: ['Aether Vial', 'Bonebind Orator'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Pithing Needle') });
  while (s.decision?.ask.kind !== 'name') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.default, 'Aether Vial', 'suggests what the opponents use');
  assert.throws(() => answer(s, ' '));
  s = drain(answer(s, 'Aether Vial'));
  assert.ok(s.log.includes('P1 nennt Aether Vial'));
  s.turn.priority = 1;
  assert.ok(!legalActions(s, 1).some(a => a.type === 'activate' && a.id === find(s, 'Aether Vial')), 'the named card\'s abilities are off');

  s = table([{ battlefield: ['Collector Ouphe', 'Sol Ring', 'Forest'] }, {}]);
  assert.ok(!view(s, 0).mana.some(m => m.id === find(s, 'Sol Ring')), 'no mana from artifacts');
  assert.ok(view(s, 0).mana.some(m => m.id === find(s, 'Forest')));

  s = table([{ hand: ['Cabal Therapy'], battlefield: ['Swamp'] }, { hand: ['Shock', 'Shock', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Cabal Therapy') });
  while (s.decision?.ask.kind !== 'name') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.decision.ask.options.includes('Shock'), 'the opponent\'s hand is hidden: its names are not suggested');
  s = drain(answer(s, 'Shock'));
  assert.equal(s.players[1].hand.length, 1, 'both Shocks discarded');
  assert.ok(find(s, 'Grizzly Bears', 'hand'));

  s = table([{ battlefield: ['Bog Serpent', 'Swamp'] }, {}]);
  destroy(s, find(s, 'Swamp'));
  s = settle(passRound(settle(s)));
  s = drain(s);
  assert.ok(find(s, 'Bog Serpent', 'graveyard'), 'no Swamps: sacrificed');
});

test('blocks: damage this turn (wasDealtDamageThisTurn, DamagedBy: Blood Cultist), modified (700.9), morbid (Bone Picker), party (700.8)', () => {
  let s = table([{ battlefield: ['Blood Cultist', 'Grizzly Bears'], hand: ['Bone Picker'] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Swamp'] }]);
  const cultist = find(s, 'Blood Cultist'), bear = s.battlefield.find(id => s.objs[id].ctrl === 1 && ch(s, s.objs[id]).name === 'Grizzly Bears'), sa = { src: cultist, ctrl: 0 };
  dealDamages(s, [{ src: cultist, target: bear, n: 1 }, { src: cultist, target: 'p1', n: 1 }]);
  assert.ok(valid(s, bear, 'Creature.wasDealtDamageThisTurn', sa) && valid(s, bear, 'Creature.DamagedBy', sa));
  assert.ok(!valid(s, find(s, 'Llanowar Elves'), 'Creature.wasDealtDamageThisTurn', sa));
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HasPropertywasDealtDamageThisTurn'), 1);
  assert.equal(amount(s, sa, 'Count$Morbid.1.0'), 0);
  destroy(s, bear);
  s = drain(settle(s));
  assert.equal(s.objs[cultist].counters?.P1P1, 1, 'a creature it damaged died');
  assert.equal(amount(s, sa, 'Count$Morbid.1.0'), 1);
  s.objs[find(s, 'Swamp')].ctrl = 0;
  s.turn.priority = 0;
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Bone Picker')), 'costs {3} less: {B}');

  const mine = find(s, 'Grizzly Bears');
  assert.ok(!valid(s, mine, 'Creature.modified', sa));
  addCounters(s, mine, 'P1P1', 1);
  assert.ok(valid(s, mine, 'Creature.modified', sa));

  s = table([{ battlefield: ['Mother of Runes', 'Universal Automaton', 'Llanowar Elves'] }, {}]);
  assert.equal(amount(s, { src: find(s, 'Mother of Runes'), ctrl: 0 }, 'Count$Party'), 2, 'Cleric + a changeling');
  s = table([{ battlefield: ['Mother of Runes', 'Universal Automaton', 'Universal Automaton', 'Cascade Seer'] }, {}]);
  assert.equal(amount(s, { src: find(s, 'Mother of Runes'), ctrl: 0 }, 'Count$Party'), 4);
});

test('blocks: connive (701.50, Raffine\'s Informant), explore (701.44, Jadelight Ranger)', () => {
  let s = table([{ hand: ['Raffine\'s Informant'], battlefield: lands('Plains', 2), library: ['Grizzly Bears', 'Forest'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Raffine\'s Informant') }));
  const inf = find(s, 'Raffine\'s Informant');
  assert.equal(s.objs[inf].counters?.P1P1, 1, 'discarded a nonland card');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));

  s = table([{ hand: ['Jadelight Ranger'], battlefield: lands('Forest', 3), library: ['Forest', 'Grizzly Bears', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Jadelight Ranger') });
  while (s.decision?.ask.kind !== 'yesno') s = s.decision ? answerDefault(s) : pass(s);
  assert.match(s.decision.ask.prompt, /Grizzly Bears/);
  s = drain(answer(s, true));
  assert.equal(s.objs[find(s, 'Jadelight Ranger')].counters?.P1P1, 1, 'land first (to hand), then a nonland');
  assert.equal(s.players[0].hand.length, 1);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('blocks: static control (613.1b layer 2, Control Magic)', () => {
  let s = table([{ hand: ['Control Magic'], battlefield: lands('Island', 4) }, { battlefield: ['Grizzly Bears'] }]);
  const bear = find(s, 'Grizzly Bears');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Control Magic') }));
  assert.equal(s.objs[bear].ctrl, 0, 'P1 controls the Bears');
  assert.equal(s.objs[bear].since, s.turn.n, 'summoning sick for the new controller (302.6)');
  destroy(s, find(s, 'Control Magic'));
  s = settle(passRound(settle(s)));
  assert.equal(s.objs[bear].ctrl, 1, 'the Aura is gone: control returns');
  assert.equal(s.objs[bear].baseCtrl, undefined);
});

test('blocks: blocking requirements (509.1c: Prized Unicorn, Lure via AddHiddenKeyword, Irresistible Prey)', () => {
  const attack = (s, ids) => {
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, ids.map(id => ({ id, target: 'p1' })));
    while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = table([{ battlefield: ['Prized Unicorn'] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves'] }], { step: 'begincombat' });
  const uni = find(s, 'Prized Unicorn'), bears = find(s, 'Grizzly Bears');
  s = attack(s, [uni]);
  assert.equal(s.decision.ask.default.length, 2, 'both must block');
  assert.throws(() => answer(s, []), /muss/);
  assert.throws(() => answer(s, [{ id: bears, attacker: uni }]), /Llanowar Elves muss/);

  s = table([{ hand: ['Lure'], battlefield: ['Grizzly Bears', ...lands('Forest', 3)] }, { battlefield: ['Llanowar Elves'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Lure') }), [find(s, 'Grizzly Bears')]));
  assert.ok(ch(s, s.objs[find(s, 'Grizzly Bears')]).keywords.some(k => k.includes('able to block')));
  s = attack(s, [find(s, 'Grizzly Bears')]);
  assert.throws(() => answer(s, []), /muss/);

  s = table([{ hand: ['Irresistible Prey'], battlefield: ['Grizzly Bears', 'Forest'] }, { battlefield: ['Llanowar Elves'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Irresistible Prey') }), [find(s, 'Grizzly Bears')]));
  s = attack(s, [find(s, 'Grizzly Bears')]);
  assert.deepEqual(s.decision.ask.default, [{ id: find(s, 'Llanowar Elves'), attacker: find(s, 'Grizzly Bears') }]);
  assert.throws(() => answer(s, []), /muss geblockt/);
});

test('blocks: looking at hidden cards (MayLookAt: Courser of Kruphix reveals, Vizier of the Menagerie only for you)', () => {
  let s = table([{ battlefield: ['Courser of Kruphix'], library: ['Forest', 'Island'] }, {}]);
  const top = s.players[0].library[0];
  for (const seat of [0, 1]) {
    const v = view(s, seat);
    assert.deepEqual(v.players[0].seen, [top]);
    assert.equal(v.objs[top].ch.name, 'Forest');
    assert.deepEqual(leaks(s, v), []);
  }
  assert.ok(view(s, 0).actions.some(a => a.type === 'play' && a.id === top), 'play lands from the top');
  s = table([{ battlefield: ['Vizier of the Menagerie'], library: ['Grizzly Bears'] }, {}]);
  assert.deepEqual(view(s, 0).players[0].seen, [s.players[0].library[0]]);
  assert.deepEqual(view(s, 1).players[0].seen, [], 'hidden from the others');
  assert.equal(view(s, 1).objs[s.players[0].library[0]], undefined);
});

test('blocks: ChangeZone alternatives (Dina\'s Guidance: hand or graveyard), face-down exile (406.3, Praetor\'s Grasp), same controller (Carrion Beetles)', () => {
  let s = table([{ hand: ['Dina\'s Guidance'], battlefield: ['Swamp', 'Forest', 'Forest'], library: ['Grizzly Bears', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Dina\'s Guidance') });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [find(s, 'Grizzly Bears', 'library')]);
  assert.equal(s.decision.ask.kind, 'mode');
  assert.deepEqual(s.decision.ask.options.map(o => o.label), ['Hand', 'Friedhof']);
  s = drain(answer(s, [1]));
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));

  s = table([{ hand: ['Praetor\'s Grasp'], battlefield: [...lands('Swamp', 3), 'Mountain'] }, { library: ['Shock', 'Island'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Praetor\'s Grasp') });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  s = drain(answer(s, [find(s, 'Shock', 'library')]));
  const ex = s.exile.find(id => s.objs[id].hidden);
  assert.ok(ex != null, 'exiled face down');
  assert.notEqual(view(s, 1).objs[ex]?.ch.name, 'Shock', 'its owner can\'t see it');
  assert.equal(view(s, 0).objs[ex].real.name, 'Shock', 'you may look at it');
  s.turn.priority = 0;
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === ex), 'you may cast it');
  s = drain(answer(act(s, 0, { type: 'cast', id: ex }), ['p1']));
  assert.equal(s.players[1].life, 38);
  assert.deepEqual(leaks(s, view(s, 0)), []);

  s = table([{ battlefield: ['Carrion Beetles', ...lands('Swamp', 3)], graveyard: ['Shock'] }, { graveyard: ['Island', 'Forest'] }]);
  s = act(s, 0, { type: 'activate', id: find(s, 'Carrion Beetles'), ab: 'A0' });
  while (s.decision?.ask.kind !== 'choose' || !s.decision.ask.target) s = answerDefault(s);
  assert.throws(() => answer(s, [find(s, 'Shock', 'graveyard'), find(s, 'Island', 'graveyard')]), /denselben Beherrscher/);
  s = drain(answer(s, [find(s, 'Island', 'graveyard'), find(s, 'Forest', 'graveyard')]));
  assert.equal(s.players[1].graveyard.length, 0);
});

test('blocks: a tutor to the top shuffles first (701.23, Vampiric Tutor)', () => {
  let s = table([{ hand: ['Vampiric Tutor'], battlefield: ['Swamp'], library: ['Island', 'Island', 'Island', 'Grizzly Bears', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Vampiric Tutor') });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  s = drain(answer(s, [find(s, 'Grizzly Bears', 'library')]));
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Grizzly Bears');
});

test('blocks: play permissions (601.3b): any type of mana (Hostage Taker), without mana cost and once per type (Aminatou\'s Augury)', () => {
  let s = table([{ hand: ['Hostage Taker'], battlefield: [...lands('Island', 2), ...lands('Swamp', 3)] }, { battlefield: ['Llanowar Elves'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Hostage Taker') }));
  const elves = find(s, 'Llanowar Elves', 'exile');
  s.turn.priority = 0;
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === elves), '{G} paid with black mana');
  s = drain(act(s, 0, { type: 'cast', id: elves }));
  assert.equal(s.objs[find(s, 'Llanowar Elves')].ctrl, 0);

  s = table([{ hand: ['Aminatou\'s Augury'], battlefield: lands('Island', 8), library: ['Grizzly Bears', 'Grizzly Bears', 'Shock', 'Wastes', 'Wastes', 'Wastes', 'Wastes', 'Wastes'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Aminatou\'s Augury') }));
  s.turn.priority = 0;
  const bears = s.exile.filter(id => ch(s, s.objs[id]).name === 'Grizzly Bears');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bears[0]), 'free, no lands left');
  s = drain(act(s, 0, { type: 'cast', id: bears[0] }));
  s.turn.priority = 0;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === bears[1]), 'one creature spell');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Shock', 'exile')), 'and one instant');
});

test('blocks: "tapped for mana" (106.12): Mana Flare and Wild Growth add mana at once (605.4a), Manabarbs triggers normally', () => {
  let s = table([{ battlefield: ['Mana Flare', 'Forest'] }, {}]);
  s = act(s, 0, { type: 'mana', id: find(s, 'Forest') });
  assert.equal(s.players[0].pool.G, 2);
  s = table([{ battlefield: ['Wild Growth', 'Forest'] }, {}]);
  s.objs[find(s, 'Wild Growth')].attachedTo = find(s, 'Forest');
  s = act(s, 0, { type: 'mana', id: find(s, 'Forest') });
  assert.equal(s.players[0].pool.G, 2);
  s = table([{ battlefield: ['Manabarbs', 'Forest'] }, {}]);
  s = act(s, 0, { type: 'mana', id: find(s, 'Forest') });
  assert.equal(s.stack.length, 1, 'not a mana ability: on the stack');
  s = drain(s);
  assert.equal(s.players[0].life, 39);
});

test('blocks: Repeat (Ad Nauseam), StoreSVar (Rhystic Lightning), Debuff (Canopy Claws)', () => {
  let s = table([{ hand: ['Ad Nauseam'], battlefield: lands('Swamp', 5), library: ['Grizzly Bears', 'Shock', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Ad Nauseam') });
  while (s.decision?.ask.kind !== 'yesno') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, true);
  while (s.decision?.ask.kind !== 'yesno') s = s.decision ? answerDefault(s) : pass(s);
  s = drain(answer(s, false));
  assert.equal(s.players[0].life, 37, 'Grizzly Bears (2) and Shock (1)');
  assert.equal(s.players[0].hand.length, 2);

  s = table([{ hand: ['Rhystic Lightning', 'Rhystic Lightning'], battlefield: lands('Mountain', 6) }, {}]);
  s = drain(answer(act(s, 0, { type: 'cast', id: s.players[0].hand[0] }), ['p1']));
  assert.equal(s.players[1].life, 36, 'not paid: 4 damage');

  s = table([{ hand: ['Canopy Claws'], battlefield: ['Forest'] }, { battlefield: ['Wind Drake'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Canopy Claws') }));
  assert.ok(!ch(s, s.objs[find(s, 'Wind Drake')]).keywords.includes('Flying'));
});

test('blocks: an opponent chooses (Chooser$ Opponent), different names (Elemental Teachings)', () => {
  let s = table([{ hand: ['Elemental Teachings'], battlefield: lands('Forest', 5), library: ['Island', 'Swamp', 'Mountain', 'Plains', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Elemental Teachings') });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  const lib = s.players[0].library, isl = lib.filter(id => ch(s, s.objs[id]).name === 'Island');
  assert.throws(() => answer(s, [isl[0], isl[1], find(s, 'Swamp', 'library'), find(s, 'Mountain', 'library')]), /verschiedene Namen/);
  s = answer(s, s.decision.ask.default);
  assert.equal(s.decision.seat, 1, 'the opponent picks two for the graveyard');
  s = drain(answerDefault(s));
  assert.equal(s.players[0].graveyard.length, 3, 'two lands and the spell');
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 0).length, 7);
});

test('blocks: foretell (702.143, Demon Bolt) and plot (702.170, Djinn of Fool\'s Fall) as special actions', () => {
  let s = table([{ hand: ['Demon Bolt'], battlefield: lands('Mountain', 3) }, { battlefield: ['Wind Drake'] }]);
  const fa = legalActions(s, 0).find(a => a.type === 'foretell');
  assert.ok(fa, 'foretell offered during your turn');
  s = act(s, 0, fa);
  const id = s.exile[0];
  assert.equal(s.objs[id].foretold, 1);
  assert.equal(view(s, 1).objs[id].card, null, 'face down for the opponent');
  assert.equal(view(s, 0).objs[id].real.name, 'Demon Bolt', 'its owner may look at it');
  assert.equal(s.battlefield.filter(x => s.objs[x].tapped).length, 2, 'paid {2}');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === id), 'not this turn');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === id);
  assert.equal(cast?.alt, 'Foretell');
  s = drain(act(s, 0, cast)); // the only target: chosen by itself
  assert.equal(s.players[1].graveyard.length, 1, 'Wind Drake died');
  assert.equal(s.battlefield.filter(x => s.objs[x].tapped).length, 1, 'paid {R}');

  s = table([{ hand: ['Djinn of Fool\'s Fall'], battlefield: lands('Island', 4) }, {}]);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'plot'));
  const dj = s.exile[0];
  assert.equal(s.objs[dj].plotted, 1);
  assert.ok(!s.objs[dj].hidden, 'face up');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === dj)));
  assert.ok(s.battlefield.some(x => ch(s, s.objs[x]).name === 'Djinn of Fool\'s Fall'));
  assert.equal(s.battlefield.filter(x => s.objs[x].tapped).length, 0, 'without paying its mana cost');
});

test('blocks: monstrosity (701.37), bolster (701.39), Choices$, power-up (702.193), exhaust (702.177), greatest power', () => {
  let s = table([{ battlefield: ['Fleecemane Lion', ...lands('Plains', 5), ...lands('Forest', 5)] }, {}]);
  const lion = find(s, 'Fleecemane Lion'), monster = () => drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === lion)));
  s = monster();
  assert.equal(s.objs[lion].monstrous, 1);
  assert.ok(ch(s, s.objs[lion]).keywords.includes('Indestructible'), 'Card.IsMonstrous');
  s = monster();
  assert.equal(s.objs[lion].counters.P1P1, 1, 'already monstrous: no more counters');

  s = table([{ hand: ['Cached Defenses'], battlefield: ['Grizzly Bears', 'Ornithopter', 'Craw Wurm', ...lands('Forest', 3)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Cached Defenses') });
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.options.map(id => ch(s, s.objs[id]).name).sort(), ['Grizzly Bears', 'Ornithopter'], 'tied for least toughness');
  s = drain(answer(s, [find(s, 'Ornithopter')]));
  assert.equal(s.objs[find(s, 'Ornithopter')].counters.P1P1, 3);

  s = table([{ hand: ['Aerial Doombot'], battlefield: lands('Island', 6) }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Aerial Doombot') }));
  const bot = find(s, 'Aerial Doombot');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === bot)));
  assert.equal(s.objs[bot].counters.P1P1, 3, '{5}{U} less {U}: five Islands pay it');
  assert.equal(s.battlefield.filter(x => s.objs[x].tapped).length, 6);

  s = table([{ battlefield: ['Hog-Monkey', ...lands('Swamp', 10)] }, {}]);
  const hog = find(s, 'Hog-Monkey');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === hog)));
  assert.equal(s.objs[hog].counters.P1P1, 2);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === hog), 'exhaust: only once');

  s = table([{ hand: ['Crackling Doom'], battlefield: ['Plains', 'Mountain', 'Swamp'] }, { battlefield: ['Grizzly Bears', 'Craw Wurm'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Crackling Doom') }));
  assert.deepEqual(s.players[1].graveyard.map(id => ch(s, s.objs[id]).name), ['Craw Wurm']);
  assert.equal(s.players[1].life, 38);
});

test('blocks: AtEOT$ (Apprentice Necromancer), RemoveLandTypes$ (Dream Thrush, 305.7), Animate Abilities$ (Banishing Knack)', () => {
  let s = table([{ battlefield: ['Apprentice Necromancer', 'Swamp'], graveyard: ['Craw Wurm'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate')));
  const wurm = find(s, 'Craw Wurm', 'battlefield');
  assert.ok(ch(s, s.objs[wurm]).keywords.includes('Haste'));
  s = toStep(s, 0, 'end');
  s = drain(s);
  assert.ok(s.players[0].graveyard.some(id => ch(s, s.objs[id]).name === 'Craw Wurm'), 'sacrificed at the next end step');

  s = table([{ battlefield: ['Dream Thrush'] }, { battlefield: ['Forest'] }]);
  s = passRound(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate')));
  s = drain(answer(s, [2]));
  assert.deepEqual(ch(s, s.objs[find(s, 'Forest')]).subtypes, ['Swamp']);

  s = table([{ hand: ['Banishing Knack'], battlefield: ['Grizzly Bears', 'Island'] }, { battlefield: ['Wind Drake'] }]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Banishing Knack') }), [find(s, 'Grizzly Bears')]));
  const bounce = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Grizzly Bears'));
  assert.ok(bounce, 'the granted ability');
  s = drain(answer(act(s, 0, bounce), [find(s, 'Wind Drake')]));
  assert.equal(s.players[1].hand.length, 1);
});

test('blocks: werewolves transform after a turn without spells, back after two spells (Gatstaf Shepherd)', () => {
  let s = table([{ battlefield: ['Gatstaf Shepherd'] }, { hand: ['Ornithopter', 'Ornithopter'] }]);
  const wolf = find(s, 'Gatstaf Shepherd'), name = () => ch(s, s.objs[wolf]).name;
  s = toStep(s, 1, 'main1');
  assert.equal(name(), 'Gatstaf Howler', 'no spells last turn');
  for (const id of s.players[1].hand.filter(x => ch(s, s.objs[x]).name === 'Ornithopter')) s = drain(act(s, 1, { type: 'cast', id }));
  s = toStep(s, 0, 'main1');
  assert.equal(name(), 'Gatstaf Shepherd', 'a player cast two spells last turn');
});

test('blocks: day and night (732), daybound (702.145, Bird Admirer)', () => {
  let s = table([{ battlefield: ['Bird Admirer'], hand: ['Bird Admirer'] }, { hand: ['Ornithopter', 'Ornithopter'] }]);
  const bird = find(s, 'Bird Admirer', 'battlefield'), name = () => ch(s, s.objs[bird]).name;
  s = pass(s);
  assert.equal(s.dayNight, 'day', '702.145d');
  s = toStep(s, 1, 'main1');
  assert.equal(s.dayNight, 'night', '732.2a: no spells last turn');
  assert.equal(name(), 'Wing Shredder');
  const n = move(s, find(s, 'Bird Admirer', 'hand'), 'battlefield');
  assert.equal(ch(s, n).name, 'Wing Shredder', 'enters transformed at night');
  for (const id of s.players[1].hand.filter(x => ch(s, s.objs[x]).name === 'Ornithopter')) s = drain(act(s, 1, { type: 'cast', id }));
  s = toStep(s, 0, 'main1');
  assert.equal(s.dayNight, 'day', '732.2b: two spells');
  assert.equal(name(), 'Bird Admirer');
});

test('blocks: station (702.184) and STATION N+ (722.2, Atmospheric Greenhouse)', () => {
  let s = table([{ battlefield: ['Atmospheric Greenhouse', 'Craw Wurm', 'Grizzly Bears'] }, {}]);
  const ship = find(s, 'Atmospheric Greenhouse'), station = by => {
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === ship));
    if (s.decision?.ask.kind === 'choose') s = answer(s, [find(s, by)]);
    s = drain(s);
  };
  station('Craw Wurm');
  assert.equal(s.objs[ship].counters.CHARGE, 6, 'its power');
  assert.ok(!ch(s, s.objs[ship]).types.includes('Creature'), 'not yet STATION 8+');
  station('Grizzly Bears');
  const c = ch(s, s.objs[ship]);
  assert.deepEqual([c.types.includes('Creature'), c.p, c.t, c.keywords.includes('Flying')], [true, 5, 4, true]);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === ship), 'no other untapped creature');
});

test('blocks: TriggeredCard$CardCounters (Chasm Skulker), devotion (700.5), RemoveAnyCounter cost, exile instead of dying (Anger of the Gods)', () => {
  let s = table([{ battlefield: ['Chasm Skulker'] }, {}]);
  s.objs[find(s, 'Chasm Skulker')].counters.P1P1 = 3;
  destroy(s, find(s, 'Chasm Skulker'));
  s = drain(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 3, 'counters it had (LKI)');

  s = table([{ hand: ['Aspect of Hydra'], battlefield: ['Grizzly Bears', 'Craw Wurm', 'Forest'] }, {}]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Aspect of Hydra') }), [find(s, 'Grizzly Bears')]));
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 5, '{1}{G} and {4}{G}{G}: devotion 3');

  s = table([{ battlefield: ['Burdened Stoneback', 'Plains', 'Plains'] }, {}]);
  const giant = find(s, 'Burdened Stoneback');
  s.objs[giant].counters.M1M1 = 2;
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === giant)));
  assert.equal(s.objs[giant].counters.M1M1, 1);
  assert.ok(ch(s, s.objs[giant]).keywords.includes('Indestructible'));

  s = table([{ hand: ['Anger of the Gods'], battlefield: ['Grizzly Bears', ...lands('Mountain', 3)] }, { battlefield: ['Grizzly Bears'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Anger of the Gods') }));
  assert.equal(s.exile.length, 2, 'both Bears exiled');
  assert.equal(s.players[1].graveyard.length, 0);
});

test('blocks: improvise (702.126), bloodthirst (702.54), soulshift (702.46), level up (702.87)', () => {
  let s = table([{ hand: ['Bastion Inventor'], battlefield: [...lands('Island', 2), 'Ornithopter', 'Ornithopter', 'Ornithopter', 'Ornithopter'] }, {}]);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Bastion Inventor')), '{5}{U} with two Islands and four artifacts');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Bastion Inventor') }));
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Bastion Inventor'));

  s = table([{ hand: ['Bloodrage Vampire', 'Shock'], battlefield: lands('Swamp', 3).concat(['Mountain']) }, {}]);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Shock') }), ['p1']));
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Bloodrage Vampire') }));
  assert.equal(s.objs[find(s, 'Bloodrage Vampire', 'battlefield')].counters.P1P1, 1, 'an opponent was dealt damage this turn');

  s = table([{ battlefield: ['Body of Jukai'], graveyard: ['Deathknell Kami'] }, {}]);
  destroy(s, find(s, 'Body of Jukai'));
  s = drain(s);
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name), ['Deathknell Kami']);

  s = table([{ battlefield: ['Caravan Escort', ...lands('Plains', 2)] }, {}]);
  const knight = find(s, 'Caravan Escort');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === knight)));
  assert.equal(ch(s, s.objs[knight]).p, 2, 'LEVEL 1-4');
});

test('blocks: one of two additional costs (Bone Shards), entwine (702.42, Barbed Lightning)', () => {
  let s = table([{ hand: ['Bone Shards', 'Island'], battlefield: ['Swamp', 'Ornithopter'] }, { battlefield: ['Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Bone Shards') });
  assert.equal(s.decision.ask.kind, 'mode', 'sacrifice a creature or discard a card');
  s = answer(s, [1]);
  if (s.decision?.ask.kind === 'target') s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name).sort(), ['Bone Shards', 'Island']);
  assert.equal(s.players[1].graveyard.length, 1, 'Grizzly Bears destroyed');

  s = table([{ hand: ['Barbed Lightning'], battlefield: lands('Mountain', 5) }, { battlefield: ['Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Barbed Lightning') });
  assert.equal(s.decision.ask.kind, 'yesno');
  s = answer(s, true);
  while (s.decision?.ask.kind === 'target') s = answer(s, s.decision.ask.options.includes('p1') ? ['p1'] : [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.equal(s.players[1].life, 37);
  assert.equal(s.players[1].graveyard.length, 1);
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 5, '{2}{R} + {2}');
});

test('blocks: dash (702.109, Alesha\'s Vanguard) and warp (702.185, Bygone Colossus)', () => {
  let s = table([{ hand: ['Alesha\'s Vanguard'], battlefield: lands('Swamp', 3) }, {}]);
  const dash = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Dash');
  s = drain(act(s, 0, dash));
  const orc = find(s, 'Alesha\'s Vanguard', 'battlefield');
  assert.ok(ch(s, s.objs[orc]).keywords.includes('Haste'));
  s = drain(toStep(s, 0, 'end'));
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name), ['Alesha\'s Vanguard'], 'back to hand at the end step');

  s = table([{ hand: ['Bygone Colossus'], battlefield: lands('Wastes', 9) }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Warp')));
  s = drain(toStep(s, 0, 'end'));
  const ex = find(s, 'Bygone Colossus', 'exile');
  assert.ok(ex != null && s.objs[ex].warped === 1, 'exiled at the end step');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === ex), 'not this turn');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === ex && !a.alt), 'from exile on a later turn, for its mana cost');
});

test('blocks: partner with (702.124j): the named partner from the library', () => {
  let s = table([{ hand: ['Alisaie Leveilleur'], battlefield: lands('Mountain', 2).concat(['Plains', 'Plains']), library: ['Wastes', 'Alphinaud Leveilleur', 'Wastes'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Alisaie Leveilleur') });
  s = passRound(s);
  assert.deepEqual(s.decision.ask.default, ['p0'], 'helpful: yourself by default');
  s = answer(s, ['p0']);
  s = drain(s);
  assert.ok(s.players[0].hand.some(id => ch(s, s.objs[id]).name === 'Alphinaud Leveilleur'));
});

test('blocks: damage redirected to a permanent (DamageTarget$, Empyrial Archangel)', () => {
  let s = table([{ battlefield: ['Empyrial Archangel'] }, { hand: ['Shock'], battlefield: ['Mountain'] }], { active: 1 });
  s = drain(answer(act(s, 1, { type: 'cast', id: find(s, 'Shock') }), ['p0']));
  assert.equal(s.players[0].life, 40);
  assert.equal(s.objs[find(s, 'Empyrial Archangel')].damage, 2, 'dealt to the Archangel instead');
});

test('blocks: granted static abilities (AddStaticAbility$, Sedge Sliver)', () => {
  let s = table([{ battlefield: ['Sedge Sliver', 'Swamp'] }, {}]);
  s = pass(s);
  assert.equal(ch(s, s.objs[find(s, 'Sedge Sliver')]).p, 3, '+1/+1 as long as you control a Swamp');
  s = table([{ battlefield: ['Sedge Sliver', 'Mountain'] }, {}]);
  assert.equal(ch(s, s.objs[find(s, 'Sedge Sliver')]).p, 2);
});

test('blocks: Class levels (717, Fighter Class)', () => {
  let s = table([{ battlefield: ['Fighter Class', 'Vulshok Morningstar', 'Grizzly Bears', 'Mountain', 'Plains', 'Plains'] }, {}]);
  const cls = find(s, 'Fighter Class'), ups = () => legalActions(s, 0).filter(a => a.type === 'activate' && a.id === cls);
  const equip = () => legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Vulshok Morningstar'));
  assert.equal(ups().length, 1, 'only level 2 can be gained now');
  s = drain(act(s, 0, ups()[0]));
  assert.equal(s.objs[cls].classLevel, 2);
  assert.ok(equip(), 'level 2: equip costs {2} less, so {2} is free');
});

test('blocks: ninjutsu (702.49, Dokuchi Shadow-Walker)', () => {
  let s = table([{ hand: ['Dokuchi Shadow-Walker'], battlefield: ['Grizzly Bears', ...lands('Swamp', 4)] }, {}, {}]);
  const bears = find(s, 'Grizzly Bears'), ninja = find(s, 'Dokuchi Shadow-Walker');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p2' }]);
  assert.ok(!legalActions(s, 0).some(a => a.id === ninja && a.type === 'activate'), 'not before blockers are declared');
  while (s.turn.step !== 'blockers' || s.turn.priority !== 0 || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.id === ninja && a.type === 'activate')));
  const n = find(s, 'Dokuchi Shadow-Walker', 'battlefield');
  assert.equal(s.combat.attackers[n]?.target, 'p2', 'attacking what the returned creature attacked');
  assert.ok(s.objs[n].tapped);
  assert.ok(s.players[0].hand.includes(find(s, 'Grizzly Bears', 'hand')));
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[2].life, 35);
});

test('blocks: bestow (702.103, Hopeful Eidolon)', () => {
  let s = table([{ hand: ['Hopeful Eidolon'], battlefield: ['Grizzly Bears', ...lands('Plains', 4)] }, {}, {}]);
  const bears = find(s, 'Grizzly Bears');
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.alt === 'Bestow');
  assert.ok(a, 'bestow offered');
  s = drain(act(s, 0, a));
  const e = find(s, 'Hopeful Eidolon', 'battlefield');
  assert.equal(s.objs[e].attachedTo, bears);
  assert.ok(!ch(s, s.objs[e]).types.includes('Creature'));
  assert.equal(ch(s, s.objs[bears]).p, 3);
  destroy(s, bears);
  s = pass(s);
  assert.equal(s.objs[e]?.attachedTo, null, '702.103f: stays, unattached');
  assert.deepEqual([ch(s, s.objs[e]).p, ch(s, s.objs[e]).types.includes('Creature')], [1, true]);
  let t = table([{ hand: ['Hopeful Eidolon'], battlefield: ['Grizzly Bears', ...lands('Plains', 4)] }, {}, {}]);
  t = act(t, 0, legalActions(t, 0).find(x => x.type === 'cast' && x.alt === 'Bestow'));
  destroy(t, find(t, 'Grizzly Bears'));
  t = drain(t);
  const e2 = find(t, 'Hopeful Eidolon', 'battlefield');
  assert.ok(e2 && ch(t, t.objs[e2]).types.includes('Creature'), '702.103e: target gone, resolves as a creature');
});

test('blocks: the Ring tempts you (701.54, Took Reaper, Ringwraiths)', () => {
  let s = table([{ battlefield: ['Took Reaper', 'Grizzly Bears'], graveyard: ['Ringwraiths'], library: ['Plains', 'Plains', 'Plains'] }, { battlefield: ['Hill Giant', 'Ornithopter'] }, {}]);
  destroy(s, find(s, 'Took Reaper'));
  s = drain(pass(s));
  const bears = find(s, 'Grizzly Bears');
  assert.equal(s.players[0].ringBearer, bears);
  assert.ok(ch(s, s.objs[bears]).supertypes.includes('Legendary'), 'your Ring-bearer is legendary');
  assert.ok(find(s, 'Ringwraiths', 'hand'), 'Ringwraiths returns when the Ring tempts you');
  assert.deepEqual([canBlock(s, s.objs[find(s, 'Hill Giant')], s.objs[bears]), canBlock(s, s.objs[find(s, 'Ornithopter')], s.objs[bears])], [false, true], 'not by greater power');
  s.players[0].ring = 4;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const hand = s.players[0].hand.length;
  s = answer(s, [{ id: bears, target: 'p2' }]);
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[0].hand.length, hand, 'drew one, discarded one');
  assert.equal(s.players[0].graveyard.length, 2);
  assert.deepEqual([s.players[1].life, s.players[2].life], [37, 35], 'each opponent loses 3');
});

test('blocks: triggers only once each turn (Elvish Warmaster), Targeted$Valid (Bring Low), cards drawn this turn (Fists of Flame)', () => {
  let s = table([{ hand: ['Llanowar Elves', 'Llanowar Elves', 'Bring Low', 'Fists of Flame'], battlefield: ['Elvish Warmaster', 'Grizzly Bears', ...lands('Forest', 2), ...lands('Mountain', 6)], library: ['Plains', 'Plains'] }, {}]);
  for (let i = 0; i < 2; i++) s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast' && x.id === find(s, 'Llanowar Elves', 'hand'))));
  assert.equal(all(s, 'Elf Warrior', 'battlefield').length, 1, 'only once each turn');
  const bears = find(s, 'Grizzly Bears');
  const castAt = (s, name) => { s = act(s, 0, legalActions(s, 0).find(x => x.type === 'cast' && x.id === find(s, name))); while (s.decision?.ask.target) s = answer(s, [bears]); return drain(s); };
  s = castAt(s, 'Fists of Flame');
  assert.equal(ch(s, s.objs[bears]).p, 2 + s.players[0].drawn);
  addCounters(s, bears, 'P1P1', 3);
  s = castAt(s, 'Bring Low');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), '5 damage to a creature with a +1/+1 counter');
});

test('blocks: becomes tapped / untapped triggers (Attentive Sunscribe, Ghostly Pilferer)', () => {
  let s = table([{ battlefield: ['Attentive Sunscribe', 'Ghostly Pilferer', ...lands('Island', 2)], library: ['Plains', 'Plains', 'Plains'] }, {}]);
  s.objs[find(s, 'Attentive Sunscribe')].since = s.objs[find(s, 'Ghostly Pilferer')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, ['Attentive Sunscribe', 'Ghostly Pilferer'].map(n => ({ id: find(s, n), target: 'p1' })));
  s = toStep(s, 0, 'main2');
  assert.ok(s.log.includes('Auslöser: Attentive Sunscribe'), 'becomes tapped');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.ok(s.log.includes('Auslöser: Ghostly Pilferer'), 'becomes untapped in the untap step');
});

test('blocks: durations (611.2): for as long as it remains tapped (Endoskeleton)', () => {
  let s = table([{ battlefield: ['Endoskeleton', 'Grizzly Bears', ...lands('Plains', 2)] }, {}]);
  const bears = find(s, 'Grizzly Bears'), endo = find(s, 'Endoskeleton');
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === endo));
  while (s.decision?.ask.target) s = answer(s, [bears]);
  s = drain(s);
  assert.equal(ch(s, s.objs[bears]).t, 5);
  s = toStep(s, 1, 'main1');
  assert.equal(ch(s, s.objs[bears]).t, 5, 'still tapped on the next turn');
  s = toStep(s, 0, 'main1');
  assert.ok(!s.objs[endo].tapped);
  assert.equal(ch(s, s.objs[bears]).t, 2, 'ends when it untaps');
});

test('blocks: a replacement that moves the card itself (Mox Diamond, 614.1a)', () => {
  let s = table([{ hand: ['Mox Diamond', 'Forest'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast')));
  assert.ok(find(s, 'Mox Diamond', 'battlefield') && find(s, 'Forest', 'graveyard'));
  let t = table([{ hand: ['Mox Diamond'] }, {}]);
  t = drain(act(t, 0, legalActions(t, 0).find(x => x.type === 'cast')));
  assert.ok(find(t, 'Mox Diamond', 'graveyard'), 'no land to discard: into the graveyard');
  assert.deepEqual(invariants(t), []);
});

test('blocks: mana spent to cast it (converge: Rancorous Archaic)', () => {
  let s = table([{ hand: ['Rancorous Archaic'], battlefield: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast')));
  assert.equal(s.objs[find(s, 'Rancorous Archaic', 'battlefield')].counters.P1P1, 5);
});

test('blocks: living weapon, modular, vanishing, aftermath, disturb', () => {
  let s = table([{ hand: ['Flayer Husk', 'Arcbound Worker', 'Calciderm'], battlefield: ['Ornithopter', ...lands('Plains', 6)] }, {}]);
  const cast = (s, name) => drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast' && x.id === find(s, name, 'hand'))));
  s = cast(s, 'Flayer Husk');
  const germ = find(s, 'Phyrexian Germ', 'battlefield');
  assert.equal(s.objs[find(s, 'Flayer Husk', 'battlefield')].attachedTo, germ, '702.92a: a Germ, equipped');
  assert.equal(ch(s, s.objs[germ]).p, 1);
  s = cast(s, 'Arcbound Worker');
  const worker = find(s, 'Arcbound Worker', 'battlefield');
  assert.equal(s.objs[worker].counters.P1P1, 1, '702.43a');
  destroy(s, worker);
  s = drain(pass(s));
  assert.equal(s.objs[find(s, 'Ornithopter')].counters?.P1P1, 1, 'modular: the counter moves to an artifact creature');
  s = cast(s, 'Calciderm');
  assert.equal(s.objs[find(s, 'Calciderm', 'battlefield')].counters.TIME, 4, '702.63a');
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.equal(s.objs[find(s, 'Calciderm', 'battlefield')].counters.TIME, 3);

  let t = table([{ graveyard: ['Appeal // Authority', 'Baithook Angler'], hand: ['Appeal // Authority'], battlefield: [...lands('Plains', 2), ...lands('Island', 2)] }, { battlefield: ['Grizzly Bears'] }]);
  const acts = legalActions(t, 0).filter(x => x.type === 'cast');
  assert.ok(!acts.some(x => x.id === find(t, 'Appeal', 'hand') && x.face === 1), 'Authority not from the hand');
  assert.ok(!acts.some(x => x.id === find(t, 'Appeal', 'graveyard') && x.face === 0), 'Appeal not from the graveyard');
  t = drain(act(t, 0, acts.find(x => x.id === find(t, 'Appeal', 'graveyard') && x.face === 1)));
  assert.ok(find(t, 'Appeal', 'exile'), '702.127a: exiled as it leaves the stack');
  t = drain(act(t, 0, legalActions(t, 0).find(x => x.type === 'cast' && x.alt === 'Disturb')));
  assert.ok(find(t, 'Hook-Haunt Drifter', 'battlefield'), '702.146a: transformed');
});

test('blocks: player properties, highest per player, outlaw, two kicker costs, Defined X.prop', () => {
  const s = table([{ battlefield: ['Llanowar Elves', 'Colossal Dreadmaw', 'Forest'] }, { battlefield: ['Grizzly Bears', 'Forest', 'Forest'] }, {}]);
  const sa = { ctrl: 0, src: find(s, 'Forest'), svars: {} };
  assert.ok(valid(s, 'p0', 'Player.controlsCreature.powerGE4_GE1', sa), 'Dreadmaw has power 6');
  assert.ok(!valid(s, 'p1', 'Player.controlsCreature.powerGE4_GE1', sa));
  assert.ok(valid(s, 'p1', 'Player.Opponent+controlsElf_EQ0', sa) && !valid(s, 'p0', 'Player.controlsElf_EQ0', sa));
  assert.ok(!valid(s, 'p1', 'Player.Allies', sa), 'no teams');
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HighestValid Land.YouCtrl'), 2);
  assert.equal(amount(s, sa, 'PlayerCountPlayers$LowestValid Creature.YouCtrl'), 0);
  assert.equal(amount(s, sa, 'Count$LastStateBattlefieldWithFallback Creature.YouCtrl'), 2);
  assert.ok(!valid(s, find(s, 'Llanowar Elves'), 'Card.Outlaw', sa));
  const elves = { ...sa, src: find(s, 'Llanowar Elves') };
  assert.deepEqual([defined(s, elves, 'Self.Creature').length, defined(s, elves, 'Self.Land').length], [1, 0], 'Defined narrowed by a property');

  let t = table([{ hand: ['Thunderscape Battlemage'], battlefield: ['Mountain', ...lands('Swamp', 3), 'Forest'] }, { hand: ['Island', 'Island'], battlefield: ['Seal of Cleansing'] }]);
  t = act(t, 0, legalActions(t, 0).find(x => x.type === 'cast'));
  t = answer(t, false); // not the {1}{B} kicker
  t = answer(t, true); // the {G} kicker
  t = drain(t);
  assert.ok(find(t, 'Seal of Cleansing', 'graveyard'), 'kicked 2: destroy target enchantment');
  assert.equal(t.players[1].hand.length, 2, 'kicked 1 did not trigger');
});

test('blocks: static goad, RemoveType (Acquired Mutation, Athreos)', () => {
  const s = table([{ battlefield: ['Acquired Mutation', 'Athreos, God of Passage'] }, { battlefield: ['Grizzly Bears'] }]);
  const bears = find(s, 'Grizzly Bears');
  s.objs[find(s, 'Acquired Mutation')].attachedTo = bears;
  assert.deepEqual(goadedBy(s, bears), [0], '701.15: goaded by the Aura\'s controller');
  const athreos = ch(s, s.objs[find(s, 'Athreos, God of Passage')]);
  assert.ok(!athreos.types.includes('Creature') && athreos.types.includes('Enchantment'), 'devotion 3 < 7: not a creature');
});

test('blocks: "activate only if" via CheckSVar (formidable: Atarka Beastbreaker)', () => {
  const lands5 = lands('Forest', 5);
  const s = table([{ battlefield: ['Atarka Beastbreaker', 'Grizzly Bears', ...lands5] }, {}]);
  assert.ok(!legalActions(s, 0).some(x => x.type === 'activate' && x.id === find(s, 'Atarka Beastbreaker')), 'total power 4 < 8');
  const t = table([{ battlefield: ['Atarka Beastbreaker', 'Colossal Dreadmaw', ...lands5] }, {}]);
  assert.ok(legalActions(t, 0).some(x => x.type === 'activate' && x.id === find(t, 'Atarka Beastbreaker')), '2 + 6 = 8');
});

test('blocks: for each opponent, up to one target (Dismantling Wave)', () => {
  let s = table([{ hand: ['Dismantling Wave'], battlefield: lands('Plains', 3) }, { battlefield: ['Seal of Cleansing', 'Sol Ring'] }, { battlefield: ['Sol Ring'] }]);
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'cast'));
  const [a, b, c] = [find(s, 'Seal of Cleansing'), ...all(s, 'Sol Ring')];
  assert.equal(s.decision.ask.max, 2);
  assert.throws(() => answer(s, [a, b]), /verschiedene/, 'two of the same player: refused');
  s = drain(answer(s, [a, c]));
  assert.ok(find(s, 'Seal of Cleansing', 'graveyard') && find(s, 'Sol Ring', 'graveyard') && find(s, 'Sol Ring', 'battlefield'));
});

test('blocks: mana of a color another permanent could produce or has (Exotic Orchard, Mox Amber, 106.7)', () => {
  let s = table([{ hand: ['Llanowar Elves'], battlefield: ['Exotic Orchard', 'Mox Amber'] }, { battlefield: ['Forest', 'Exotic Orchard'] }]);
  const src = id => manaSources(s, 0).find(x => x.id === id);
  assert.deepEqual(src(find(s, 'Exotic Orchard'))?.options, [['G']], 'the opponent\'s Forest; their Orchard adds nothing');
  assert.equal(src(find(s, 'Mox Amber')), undefined, 'no legendary creature');
  s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast')));
  assert.ok(find(s, 'Llanowar Elves', 'battlefield') && s.objs[find(s, 'Exotic Orchard')].tapped);
});

test('blocks: token and counter replacements (Doubling Season, Hardened Scales, Academy Manufactor, 614.1, 616.1)', () => {
  let s = table([{ hand: ['Raise the Alarm', 'Ajani, Caller of the Pride'], battlefield: ['Doubling Season', 'Hardened Scales', 'Grizzly Bears', ...lands('Plains', 5)] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast' && x.id === find(s, 'Raise the Alarm'))));
  assert.equal(all(s, 'Soldier Token', 'battlefield').length + all(s, 'Soldier', 'battlefield').length, 4, 'two Soldiers, doubled');
  s = drain(act(s, 0, legalActions(s, 0).find(x => x.type === 'cast' && x.id === find(s, 'Ajani, Caller of the Pride'))));
  const ajani = find(s, 'Ajani, Caller of the Pride', 'battlefield');
  assert.equal(s.objs[ajani].counters.LOYALTY, 8, 'enters with twice its loyalty');
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === ajani && x.ab === 'A0'));
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.objs[ajani].counters.LOYALTY, 9, 'a cost: not doubled (EffectOnly)');
  const p1 = s.objs[find(s, 'Grizzly Bears')].counters.P1P1;
  assert.ok(p1 === 3 || p1 === 4, `1 → 2 → 3 or 1 → 2 → 4 in the chosen order, got ${p1}`);

  let t = table([{ battlefield: ['Academy Manufactor', 'Gilded Goose', ...lands('Forest', 2)] }, {}]);
  t = drain(act(t, 0, legalActions(t, 0).find(x => x.type === 'activate' && x.id === find(t, 'Gilded Goose') && /Food/i.test(x.label))));
  const kinds = t.battlefield.map(id => ch(t, t.objs[id]).name).filter(n => /Clue|Food|Treasure/.test(n)).sort();
  assert.deepEqual(kinds, ['Clue', 'Food', 'Treasure'], 'one of each instead of a Food');
});

test('blocks: small parts for popular cards (Nykthos, Mana Vault, Jeska\'s Will counts, ManaCost, basic land type)', () => {
  let s = table([{ battlefield: ['Nykthos, Shrine to Nyx', 'Llanowar Elves', 'Forest', 'Forest', 'Ornithopter', 'Sol Ring'] }, { hand: ['Island', 'Island', 'Island'] }]);
  const sa = { ctrl: 0, src: find(s, 'Forest'), svars: {} };
  assert.deepEqual(['Ornithopter', 'Sol Ring', 'Forest'].map(n => valid(s, find(s, n), 'Artifact.ManaCost0,Artifact.ManaCost1', sa)), [true, true, false]);
  assert.ok(valid(s, find(s, 'Forest'), 'Land.hasABasicLandType', sa) && !valid(s, find(s, 'Nykthos, Shrine to Nyx'), 'Land.hasABasicLandType', sa));
  assert.equal(amount(s, { ...sa, targetsFor: () => ['p1'] }, 'TargetedPlayer$CardsInHand'), 3);
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Nykthos, Shrine to Nyx')));
  s = settle(s); // pay, choose green
  s = drain(s);
  assert.equal(s.players[0].pool.G, 1, 'devotion to green 1');
  assert.equal(s.objs[find(s, 'Nykthos, Shrine to Nyx')].chosen?.color, undefined, 'the chosen color is cleared');
  let v = table([{ battlefield: ['Mana Vault'] }, {}]); // nothing to pay {4} with: it stays tapped
  v.objs[find(v, 'Mana Vault')].tapped = true;
  v = toStep(toStep(v, 1, 'main1'), 0, 'main1');
  assert.equal(v.players[0].life, 39, 'Mana Vault: tapped at the draw step, 1 damage (PresentDefined)');
});

test('blocks: costs to attack (Ghostly Prison, 508.1g–h)', () => {
  const attack = lands => {
    let s = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves', ...lands] }, { battlefield: ['Ghostly Prison'] }], { step: 'begincombat' });
    s = passRound(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }, { id: find(s, 'Llanowar Elves'), target: 'p1' }]);
    return settle(s);
  };
  const paid = attack(['Forest', 'Forest', 'Forest', 'Forest']);
  assert.equal(Object.keys(paid.combat.attackers).length, 2, '{2} each, {4} paid');
  assert.ok(paid.battlefield.filter(id => ch(paid, paid.objs[id]).name === 'Forest').every(id => paid.objs[id].tapped));
  const unpaid = attack(['Forest', 'Forest']);
  assert.equal(Object.keys(unpaid.combat.attackers).length, 0, 'can\'t pay {4}: they don\'t attack');
  assert.ok(!unpaid.objs[find(unpaid, 'Grizzly Bears')].tapped);
});

test('blocks: mana that makes a spell uncounterable (Cavern of Souls)', () => {
  let s = table([{ hand: ['Llanowar Elves'], battlefield: ['Cavern of Souls'] }, {}]);
  s.objs[find(s, 'Cavern of Souls')].chosen = { type: 'Elf' };
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'cast'));
  s = settle(s);
  const elves = find(s, 'Llanowar Elves', 'stack');
  assert.ok(s.objs[elves].noCounter, 'paid with the Cavern\'s mana');
  assert.equal(counter(s, elves), null, '101.2: can\'t be countered');
  assert.ok(find(s, 'Llanowar Elves', 'stack'));
});

test('blocks: new targets for a spell on the stack (Redirect, ChangeTargets 115.7)', () => {
  let s = table([{ hand: ['Redirect'], battlefield: ['Island', 'Island'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
  s.turn.priority = 1;
  s = pass(answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p0']));
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Redirect') })); // the Bolt is the only target
  s = answer(s, true);
  assert.equal(s.decision.ask.kind, 'choose');
  s = drain(answer(s, ['p1']));
  assert.deepEqual(s.players.map(p => p.life), [40, 37], 'the Bolt hits its new target');
});

test('blocks: fuzz seed 13 (face down 708.2a, chosen number, untap by the triggered player, Spawner>, TriggeredSources in a cost)', () => {
  let s = table([{ battlefield: ['Wall of Deceit', ...lands('Island', 4)] }, {}]);
  const w = find(s, 'Wall of Deceit');
  s = drain(settle(act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === w))));
  assert.deepEqual([ch(s, s.objs[w]).name, ch(s, s.objs[w]).p], ['', 2], 'a nameless 2/2');
  assert.ok(legalActions(s, 0).some(a => a.type === 'turnUp' && a.id === w), 'morph: can be turned up again');

  let n = table([{ hand: ['Nyota Uhura, Communications'], battlefield: lands('Island', 3), library: lands('Island', 2) }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }]);
  n = passRound(act(n, 0, { type: 'cast', id: find(n, 'Nyota Uhura, Communications') }));
  n = settle(passRound(answer(n, 1)));
  n.turn.priority = 1;
  n = drain(answer(act(n, 1, { type: 'cast', id: find(n, 'Lightning Bolt') }), ['p0']));
  assert.equal(n.players[0].hand.length, 1, 'mana value 1 = the chosen number: draw');

  let r = table([{ battlefield: ['Rising Waters', 'Island'] }, { battlefield: ['Forest', 'Forest'] }], { step: 'end' });
  for (const id of r.battlefield) r.objs[id].tapped = true;
  for (let i = 0; i < 12 && r.turn.step !== 'main1'; i++) r = r.decision ? answerDefault(r) : pass(r);
  assert.deepEqual(r.battlefield.filter(id => !r.objs[id].tapped).map(id => r.objs[id].ctrl), [1], 'the upkeep player untaps one of their lands');

  let h = table([{ battlefield: ['Hurska Sweet-Tooth', 'Forest', 'Plains'] }, {}]);
  gainLife(h, 0, 4);
  h = drain(h);
  assert.equal(ch(h, h.objs[find(h, 'Hurska Sweet-Tooth')]).p, 7, '+X/+X, X = the life gained by the spawning trigger');

  let d = table([{ battlefield: ["Descendants' Fury", 'Grizzly Bears'], library: ['Grizzly Bears', 'Forest'] }, {}], { step: 'begincombat' });
  d = answer(passRound(d), [{ id: find(d, 'Grizzly Bears'), target: 'p1' }]);
  for (let i = 0; i < 30 && d.turn.step !== 'end'; i++) d = d.decision ? answerDefault(d) : pass(d);
  assert.ok(d.log.includes('Grizzly Bears: Bibliothek → Schlachtfeld'), 'sacrificed one of the damage sources, found a Bear');
});

test('blocks: Hardened Scales (ValidCounterType is a counter type), Urza lands', () => {
  let s = table([{ battlefield: ['Hardened Scales', 'Grizzly Bears'] }, {}]);
  addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 1);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 2, '614.1: one more');
  addCounters(s, find(s, 'Grizzly Bears'), 'M1M1', 1);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.M1M1, 1, 'other counters unchanged');
  const tower = lands => {
    const t = table([{ battlefield: ["Urza's Tower", ...lands] }, {}]);
    return manaSources(t, 0).find(m => m.id === find(t, "Urza's Tower"));
  };
  assert.notDeepEqual(tower(["Urza's Mine", "Urza's Power Plant"]), tower(["Urza's Mine"]));
});

test('blocks: phasing and "your life total can\'t change" (Teferi\'s Protection 702.26, 119.7), untap in others\' untap steps (Seedborn Muse)', () => {
  let s = table([{ hand: ["Teferi's Protection"], battlefield: ['Grizzly Bears', ...lands('Plains', 3)] }, { battlefield: ['Mountain'] }]);
  s = settle(passRound(act(s, 0, { type: 'cast', id: find(s, "Teferi's Protection") })));
  assert.deepEqual(s.battlefield.map(id => ch(s, s.objs[id]).name), ['Mountain'], '702.26b: treated as though they don\'t exist');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'phased');
  const v = view(s, 1);
  assert.ok(v.phased.includes(find(s, 'Grizzly Bears')) && Array.isArray(v.exile) && Array.isArray(v.command), 'shown apart');
  loseLife(s, 0, 5); gainLife(s, 0, 3); dealDamage(s, find(s, 'Mountain'), 'p0', 2);
  assert.equal(s.players[0].life, 40);
  assert.deepEqual(invariants(s), []);
  for (let i = 0; i < 40 && !(s.turn.active === 0 && s.turn.step === 'main1' && s.turn.n > 1); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.length, 5, '502.1: they phase in');
  assert.ok(s.battlefield.every(id => !s.objs[id].tapped), 'and untap');
  loseLife(s, 0, 5);
  assert.equal(s.players[0].life, 35, 'until your next turn');

  let m = table([{ battlefield: ['Seedborn Muse', 'Forest'] }, { battlefield: ['Mountain'] }], { step: 'end' });
  for (const id of m.battlefield) m.objs[id].tapped = true;
  for (let i = 0; i < 12 && m.turn.step !== 'main1'; i++) m = m.decision ? answerDefault(m) : pass(m);
  assert.equal(m.turn.active, 1);
  assert.deepEqual(m.battlefield.map(id => m.objs[id].tapped), [false, false, false]);
});

test('blocks: Reanimate (RememberLKI), War Room (Commander only), draw triggers (Orcish Bowmasters, Faerie Mastermind), first attack (Aurelia)', () => {
  let r = table([{ hand: ['Reanimate'], battlefield: ['Swamp'] }, { graveyard: ['Grizzly Bears'] }]);
  r = drain(act(r, 0, { type: 'cast', id: find(r, 'Reanimate') }));
  assert.deepEqual([r.players[0].life, r.objs[find(r, 'Grizzly Bears')].ctrl], [38, 0], 'loses life equal to its mana value');
  const w = table([{ battlefield: ['War Room', ...lands('Wastes', 3)], library: ['Island'] }, {}]);
  assert.ok(legalActions(w, 0).some(a => a.type === 'activate' && a.id === find(w, 'War Room')));

  let b = table([{ battlefield: ['Orcish Bowmasters', 'Faerie Mastermind'], library: lands('Island', 2) }, { library: lands('Island', 3) }], { active: 1, step: 'upkeep' });
  for (let i = 0; i < 4 && b.turn.step !== 'main1'; i++) b = b.decision ? answerDefault(b) : pass(b);
  assert.ok(!b.log.some(l => l.startsWith('Auslöser')), 'the first card in the draw step: nothing');
  draw(b, 1, 1);
  b = drain(b);
  assert.deepEqual(b.log.filter(l => l.startsWith('Auslöser')).sort(), ['Auslöser: Faerie Mastermind', 'Auslöser: Orcish Bowmasters']);
  assert.equal(b.players[0].hand.length, 1);

  let a = table([{ battlefield: ['Aurelia, the Warleader'] }, {}], { step: 'begincombat' });
  const au = find(a, 'Aurelia, the Warleader');
  for (let i = 0; i < 40 && a.turn.step !== 'main2'; i++) a = a.decision?.ask.kind === 'attackers' ? answer(a, [{ id: au, target: 'p1' }]) : a.decision ? answerDefault(a) : pass(a);
  assert.equal(a.players[1].life, 34, 'two combats');
  assert.equal(a.log.filter(l => l === 'Auslöser: Aurelia, the Warleader').length, 1, 'only the first attack each turn');
});

test('blocks: opening hand (Leyline 103.6), Extort (702.101), Hideaway (702.75)', () => {
  let s = newGame({ players: [{ name: 'A', cards: [{ name: 'Leyline of Anticipation', qty: 20 }, { name: 'Island', qty: 20 }], commanders: [] }, { name: 'B', cards: [{ name: 'Island', qty: 40 }], commanders: [] }], seed: 5 });
  const asks = [];
  while (s.decision) { asks.push(s.decision.ask.prompt); s = answerDefault(s); }
  const ley = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Leyline of Anticipation');
  assert.ok(ley.length > 0 && ley.length === asks.filter(a => a.startsWith('Leyline')).length, 'each one in the opening hand may begin on the battlefield');

  let e = table([{ hand: ['Grizzly Bears'], battlefield: ['Crypt Ghast', ...lands('Plains', 2), ...lands('Forest', 2)] }, {}]);
  e = drain(act(e, 0, { type: 'cast', id: find(e, 'Grizzly Bears') }));
  assert.deepEqual(e.players.map(p => p.life), [41, 39]);

  let h = table([{ hand: ['Mosswort Bridge'], library: ['Craterhoof Behemoth', ...lands('Island', 4)] }, {}]);
  h = drain(act(h, 0, { type: 'play', id: find(h, 'Mosswort Bridge') }));
  const hidden = h.exile.map(id => h.objs[id]);
  assert.deepEqual(hidden.map(o => [o.def, o.hidden?.def, o.exiledWith]), [['@facedown', 'craterhoof behemoth', find(h, 'Mosswort Bridge')]], 'exiled face down with the land');
  assert.equal(h.players[0].library.length, 4, 'the rest on the bottom');
});

test('blocks: moving counters (Nesting Grounds, Forgotten Ancient), the same counters again (The Ozolith 122.8)', () => {
  let s = table([{ battlefield: ['The Ozolith', 'Grizzly Bears', 'Llanowar Elves'] }, {}]);
  s.objs[find(s, 'Grizzly Bears')].counters = { P1P1: 2, FLYING: 1 };
  destroy(s, find(s, 'Grizzly Bears'));
  s = drain(s);
  assert.deepEqual(s.objs[find(s, 'The Ozolith')].counters, { P1P1: 2, FLYING: 1 }, 'those counters onto the Ozolith');
  for (let i = 0; i < 10 && s.turn.step !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.objs[find(s, 'Llanowar Elves')].counters, { P1P1: 2, FLYING: 1 }, 'at the beginning of combat: all onto target creature');

  let n = table([{ battlefield: ['Nesting Grounds', 'Wastes', 'Grizzly Bears', 'Llanowar Elves'] }, {}]);
  n.objs[find(n, 'Grizzly Bears')].counters = { P1P1: 2 };
  n = act(n, 0, legalActions(n, 0).find(a => a.type === 'activate' && a.id === find(n, 'Nesting Grounds')));
  n = drain(answer(answer(n, [find(n, 'Grizzly Bears')]), [find(n, 'Llanowar Elves')]));
  assert.deepEqual([n.objs[find(n, 'Grizzly Bears')].counters.P1P1, n.objs[find(n, 'Llanowar Elves')].counters.P1P1], [1, 1]);

  let f = table([{ battlefield: ['Forgotten Ancient', 'Grizzly Bears'] }, {}], { step: 'untap' });
  f.objs[find(f, 'Forgotten Ancient')].counters = { P1P1: 3 };
  for (let i = 0; i < 20 && f.turn.step !== 'draw'; i++) f = f.decision ? answer(f, f.decision.ask.kind === 'number' ? 2 : f.decision.ask.default) : pass(f);
  assert.deepEqual([f.objs[find(f, 'Forgotten Ancient')].counters.P1P1, f.objs[find(f, 'Grizzly Bears')].counters.P1P1], [1, 2]);
});

test('blocks: every creature type (Maskwood Nexus), hand size (Jin-Gitaxias), life instead of mana (Bolas\'s Citadel)', () => {
  const m = table([{ battlefield: ['Maskwood Nexus', 'Grizzly Bears', 'Jin-Gitaxias, Core Augur'] }, {}]);
  const sa = { ctrl: 0, src: find(m, 'Maskwood Nexus'), svars: {} };
  assert.ok(valid(m, find(m, 'Grizzly Bears'), 'Creature.Elf', sa) && valid(m, find(m, 'Grizzly Bears'), 'Card.Zombie', sa));
  assert.deepEqual([maxHandSize(m, 0), maxHandSize(m, 1)], [7, 0], 'each opponent\'s maximum hand size is reduced by seven');

  let s = table([{ battlefield: ["Bolas's Citadel"], library: ['Grizzly Bears', 'Forest', 'Island'] }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Grizzly Bears'))));
  assert.equal(s.players[0].life, 38, 'pay life equal to its mana value');
  assert.ok(legalActions(s, 0).some(a => a.type === 'play' && a.id === find(s, 'Forest')), 'lands from the top too');
});

test('blocks: "activate only during your upkeep" (ActivationPhases)', () => {
  const at = step => { const s = table([{ battlefield: ['Augur of Skulls'] }, { hand: ['Island', 'Island'] }], { step }); return legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Augur of Skulls') && /abwerfen|discard/i.test(a.label)); };
  assert.deepEqual([at('upkeep'), at('main1')], [true, false]);
});

test('blocks: Threshold count, Metalcraft trigger, colors among permanents, NonRememberedController (Cabal Ritual, Inventors\' Fair, Faeburrow Elder, Plaguecrafter)', () => {
  let c = table([{ hand: ['Cabal Ritual'], battlefield: lands('Swamp', 2), graveyard: lands('Island', 7) }, {}]);
  c = drain(act(c, 0, { type: 'cast', id: find(c, 'Cabal Ritual') }));
  assert.equal(c.players[0].pool.B, 5);
  const f = table([{ battlefield: ['Faeburrow Elder', 'Llanowar Elves', 'Island'] }, {}]);
  assert.equal(ch(f, f.objs[find(f, 'Faeburrow Elder')]).p, 2, 'green and blue');
  let p = table([{ hand: ['Plaguecrafter'], battlefield: [...lands('Swamp', 3), 'Grizzly Bears'] }, { hand: ['Island'] }]);
  p = drain(act(p, 0, { type: 'cast', id: find(p, 'Plaguecrafter') }));
  assert.deepEqual([p.players[1].hand.length, p.players[0].hand.length], [0, 0], 'who sacrificed nothing discards');
  let i = table([{ battlefield: ["Inventors' Fair", 'Sol Ring', 'Ornithopter', 'Ornithopter'] }, {}], { step: 'untap' });
  for (let k = 0; k < 20 && i.turn.step !== 'draw'; k++) i = i.decision ? answerDefault(i) : pass(i);
  assert.equal(i.players[0].life, 41);
});

test('blocks: win the game (104.2a, Thassa\'s Oracle), split second (702.61, Krosan Grip)', () => {
  let s = table([{ hand: ["Thassa's Oracle"], battlefield: lands('Island', 2), library: ['Island'] }, {}, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Thassa's Oracle") }));
  assert.ok(s.over && s.winner === 0 && s.players[1].lost && s.players[2].lost);

  let k = table([{ hand: ['Krosan Grip', 'Lightning Bolt'], battlefield: [...lands('Forest', 3), 'Mountain'] }, { battlefield: ['Sol Ring'] }]);
  const bolt = () => legalActions(k, 0).some(a => a.type === 'cast' && a.id === find(k, 'Lightning Bolt'));
  assert.ok(bolt());
  k = settle(act(k, 0, { type: 'cast', id: find(k, 'Krosan Grip') }));
  assert.equal(k.stack.length, 1);
  assert.ok(!bolt(), 'no spells while it is on the stack');
  k = drain(k);
  assert.ok(find(k, 'Sol Ring', 'graveyard') && bolt());
});

test('blocks: the twelfth counter (CounterAmount, Midnight Clock), "whenever enchanted player is attacked" (Curse of Opulence)', () => {
  let s = table([{ hand: ['Forest'], battlefield: ['Midnight Clock'], library: lands('Island', 10) }, {}]);
  const clock = find(s, 'Midnight Clock');
  s.objs[clock].counters = { HOUR: 10 };
  addCounters(s, clock, 'HOUR', 1);
  s = drain(s);
  assert.equal(s.players[0].hand.length, 1, 'not at the eleventh');
  addCounters(s, clock, 'HOUR', 1);
  s = drain(s);
  assert.deepEqual([s.players[0].hand.length, !!find(s, 'Midnight Clock', 'exile')], [7, true]);

  const attack = target => {
    let c = table([{ battlefield: ['Grizzly Bears', 'Curse of Opulence'] }, {}, {}], { step: 'begincombat' });
    c.objs[find(c, 'Grizzly Bears')].since = -1;
    c.objs[find(c, 'Curse of Opulence')].attachedTo = 'p1';
    while (c.decision?.ask.kind !== 'attackers') c = c.decision ? answerDefault(c) : pass(c);
    c = drain(answer(c, [{ id: find(c, 'Grizzly Bears'), target }]));
    return c.battlefield.filter(id => ch(c, c.objs[id]).name === 'Gold').length;
  };
  assert.deepEqual([attack('p1'), attack('p2')], [1, 0]);
});

test('blocks: lands enter untapped (Spelunking), riot (702.136, Rhythm of the Wild), multikicker (702.33c, Everflowing Chalice)', () => {
  let s = table([{ hand: ['Tranquil Cove'], battlefield: ['Spelunking'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Tranquil Cove') });
  const q = s.decision.ask;
  s = drain(answer(s, [q.options.find(o => /enters tapped/.test(o.label)).i]));
  assert.equal(s.objs[find(s, 'Tranquil Cove')].tapped, false, 'its own "enters tapped" first, then untapped');

  const riot = yes => {
    let r = table([{ hand: ['Grizzly Bears'], battlefield: ['Rhythm of the Wild', ...lands('Forest', 2)] }, {}]);
    r = act(r, 0, { type: 'cast', id: find(r, 'Grizzly Bears') });
    while (r.decision?.ask.kind !== 'yesno') r = r.decision ? answerDefault(r) : pass(r);
    r = drain(answer(r, yes));
    const c = ch(r, r.objs[find(r, 'Grizzly Bears')]);
    return [c.p, c.keywords.includes('Haste')];
  };
  assert.deepEqual([riot(true), riot(false)], [[3, false], [2, true]]);

  let e = table([{ hand: ['Everflowing Chalice'], battlefield: lands('Wastes', 5) }, {}]);
  e = act(e, 0, { type: 'cast', id: find(e, 'Everflowing Chalice') });
  assert.equal(e.decision.ask.max, 2, 'kicked at most twice with five lands');
  e = drain(answer(e, 2));
  assert.equal(e.objs[find(e, 'Everflowing Chalice')].counters.CHARGE, 2);
});

test('blocks: draw replacements (Laboratory Maniac, dredge 702.52 Life from the Loam)', () => {
  let s = table([{ battlefield: ['Laboratory Maniac'], library: [] }, {}, {}]);
  draw(s, 0, 1);
  assert.ok(s.over && s.winner === 0, 'drawing from an empty library wins instead');

  const toDraw = (library, yes) => {
    let d = table([{ graveyard: ['Life from the Loam'], library }, {}], { step: 'upkeep' });
    let asked = false;
    for (let i = 0; i < 10 && d.turn.step !== 'main1'; i++) if (d.decision?.ask.kind === 'yesno') { asked = true; d = answer(d, yes); } else d = d.decision ? answerDefault(d) : pass(d);
    return [asked, d.players[0].hand.length, d.players[0].graveyard.length, d.players[0].library.length, d.players[0].hand.some(id => ch(d, d.objs[id]).name === 'Life from the Loam')];
  };
  assert.deepEqual(toDraw(lands('Forest', 4), true), [true, 1, 3, 1, true]);
  assert.deepEqual(toDraw(lands('Forest', 4), false), [true, 1, 1, 3, false]);
  assert.deepEqual(toDraw(lands('Forest', 2), true), [false, 1, 1, 1, false], 'not with fewer cards in the library than its number (702.52b)');
});

test('blocks: eternalize, retrace, fabricate, mobilize, evolve (Fanatic of Rhonas, Raven\'s Crime, Marionette Apprentice, Voice of Victory, Gyre Sage)', () => {
  let s = table([{ graveyard: ['Fanatic of Rhonas'], battlefield: lands('Forest', 4) }, {}]);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Fanatic of Rhonas'))));
  const tok = s.battlefield.map(id => s.objs[id]).find(o => o.token);
  const c = ch(s, tok);
  assert.deepEqual([c.p, c.t, c.colors, c.subtypes, !!find(s, 'Fanatic of Rhonas', 'exile')], [4, 4, ['B'], ['Zombie'], true]);

  let r = table([{ graveyard: ["Raven's Crime"], hand: ['Forest'], battlefield: ['Swamp'] }, { hand: ['Island'] }]);
  const ret = legalActions(r, 0).find(a => a.type === 'cast' && a.id === find(r, "Raven's Crime"));
  assert.ok(ret, 'cast from the graveyard');
  r = drain(act(r, 0, ret));
  assert.deepEqual([r.players[0].hand.length, r.players[1].hand.length], [0, 0], 'a land discarded, the opponent discards');

  const fab = i => { let f = table([{ hand: ['Marionette Apprentice'], battlefield: lands('Swamp', 2) }, {}]);
    f = act(f, 0, { type: 'cast', id: find(f, 'Marionette Apprentice') });
    while (f.decision?.ask.kind !== 'mode') f = f.decision ? answerDefault(f) : pass(f);
    f = drain(answer(f, [i]));
    return [f.objs[find(f, 'Marionette Apprentice')].counters.P1P1 || 0, f.battlefield.filter(id => f.objs[id].token).length]; };
  assert.deepEqual([fab(0), fab(1)], [[1, 0], [0, 1]]);

  let v = table([{ battlefield: ['Voice of Victory'] }, {}], { step: 'begincombat' });
  v.objs[find(v, 'Voice of Victory')].since = -1;
  while (v.decision?.ask.kind !== 'attackers') v = v.decision ? answerDefault(v) : pass(v);
  v = settle(answer(v, [{ id: find(v, 'Voice of Victory'), target: 'p1' }]));
  for (let i = 0; i < 5 && v.stack.length; i++) v = settle(passRound(v));
  const warriors = v.battlefield.filter(id => v.objs[id].token);
  assert.equal(warriors.length, 2);
  assert.ok(warriors.every(id => v.combat?.attackers[id] && v.objs[id].tapped), 'tapped and attacking');

  let g = table([{ hand: ['Grizzly Bears', 'Llanowar Elves'], battlefield: ['Gyre Sage', ...lands('Forest', 3)] }, {}]);
  g = drain(act(g, 0, { type: 'cast', id: find(g, 'Grizzly Bears') }));
  g = drain(act(g, 0, { type: 'cast', id: find(g, 'Llanowar Elves') }));
  assert.equal(g.objs[find(g, 'Gyre Sage')].counters.P1P1, 1, 'the bears evolve it, the elves don\'t');
});

test('blocks: look, split three ways (Expressive Iteration), "if it dies this way" copies (Saw in Half), steal all artifacts (Hellkite Tyrant)', () => {
  let s = table([{ hand: ['Expressive Iteration'], battlefield: ['Island', 'Mountain'], library: ['Forest', 'Island', 'Mountain', 'Plains'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Expressive Iteration') }));
  const lib = s.players[0].library.map(id => ch(s, s.objs[id]).name);
  assert.deepEqual([s.players[0].hand.map(id => ch(s, s.objs[id]).name), lib, s.exile.map(id => ch(s, s.objs[id]).name)], [['Forest'], ['Plains', 'Island'], ['Mountain']]);
  assert.ok(legalActions(s, 0).some(a => a.type === 'play' && a.id === find(s, 'Mountain', 'exile')), 'the exiled card may be played this turn');

  let h = table([{ hand: ['Saw in Half'], battlefield: lands('Swamp', 3) }, { battlefield: ['Grizzly Bears'] }]);
  h = drain(act(h, 0, { type: 'cast', id: find(h, 'Saw in Half') }));
  const copies = h.battlefield.filter(id => h.objs[id].token).map(id => [h.objs[id].ctrl, ch(h, h.objs[id]).p, ch(h, h.objs[id]).t]);
  assert.deepEqual(copies, [[1, 1, 1], [1, 1, 1]], 'its controller gets two copies with half power and toughness');

  let t = table([{ battlefield: ['Hellkite Tyrant'] }, { battlefield: ['Sol Ring', 'Mind Stone', 'Forest'] }], { step: 'begincombat' });
  while (t.decision?.ask.kind !== 'attackers') t = t.decision ? answerDefault(t) : pass(t);
  t = answer(t, [{ id: find(t, 'Hellkite Tyrant'), target: 'p1' }]);
  for (let i = 0; i < 30 && t.turn.step !== 'main2'; i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.deepEqual(['Sol Ring', 'Mind Stone', 'Forest'].map(n => t.objs[find(t, n)].ctrl), [0, 0, 1]);
});

test('blocks: remove from combat (Reconnaissance), owned by an opponent (Tataru Taru), highest mana value (Padeem), abilities as though with haste (Thousand-Year Elixir), your turns (Starting Town)', () => {
  let r = table([{ battlefield: ['Reconnaissance', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  while (r.decision?.ask.kind !== 'attackers') r = r.decision ? answerDefault(r) : pass(r);
  r = settle(answer(r, [{ id: find(r, 'Grizzly Bears'), target: 'p1' }]));
  r = drain(act(r, 0, legalActions(r, 0).find(a => a.type === 'activate' && a.id === find(r, 'Reconnaissance'))));
  assert.ok(!r.combat?.attackers[find(r, 'Grizzly Bears')] && !r.objs[find(r, 'Grizzly Bears')].tapped, 'no longer attacking, untapped');

  let t = table([{ battlefield: ['Tataru Taru'] }, {}]);
  draw(t, 1, 1);
  t = drain(t);
  const treasure = t.battlefield.find(id => t.objs[id].token);
  assert.ok(treasure != null && t.objs[treasure].tapped && t.objs[treasure].ctrl === 0, 'a tapped Treasure when an opponent draws outside their turn');

  const padeem = opp => { let p = table([{ battlefield: ['Padeem, Consul of Innovation', 'Mind Stone'] }, { battlefield: opp }], { step: 'untap' });
    for (let i = 0; i < 20 && p.turn.step !== 'main1'; i++) p = p.decision ? answerDefault(p) : pass(p);
    return p.players[0].hand.length; };
  assert.equal(padeem([]) - padeem(['Coalition Relic']), 1, 'draws only with the artifact of the highest mana value');

  const tapAbility = elixir => { const e = table([{ battlefield: ['Prodigal Sorcerer', ...(elixir ? ['Thousand-Year Elixir'] : [])] }, {}]);
    e.objs[find(e, 'Prodigal Sorcerer')].since = 1;
    return legalActions(e, 0).some(a => a.type === 'activate' && a.id === find(e, 'Prodigal Sorcerer')); };
  assert.deepEqual([tapAbility(false), tapAbility(true)], [false, true]);

  const town = turns => { let w = table([{ hand: ['Starting Town'] }, {}]); w.players[0].turns = turns;
    w = drain(act(w, 0, { type: 'play', id: find(w, 'Starting Town') })); return w.objs[find(w, 'Starting Town')].tapped; };
  assert.deepEqual([town(3), town(4)], [false, true]);
});

test('blocks: mana that does something when spent (Path of Ancestry: scry, Opal Palace: counters on the commander)', () => {
  const path = spell => { let s = table([{ hand: [spell], battlefield: ['Path of Ancestry'], commander: 'Llanowar Elves' }, {}]);
    s = settle(act(s, 0, { type: 'cast', id: find(s, spell) }));
    return s.stack.length; };
  assert.deepEqual([path('Elvish Mystic'), path('Fyndhorn Elves')], [2, 2]);
  let b = table([{ hand: ['Wild Growth'], battlefield: ['Path of Ancestry'], commander: 'Llanowar Elves' }, {}]);
  b = settle(act(b, 0, { type: 'cast', id: find(b, 'Wild Growth') }));
  assert.equal(b.stack.length, 1, 'not for a spell without the type');

  let o = table([{ battlefield: ['Opal Palace'], commander: 'Llanowar Elves' }, {}]);
  o.players[0].pool.C = 1; // the plan does not chain a source into a mana-costing one (greedy), so {1} is floating
  o = drain(act(o, 0, { type: 'cast', id: find(o, 'Llanowar Elves', 'command') }));
  assert.equal(o.objs[find(o, 'Llanowar Elves', 'battlefield')].counters.P1P1, 1, 'cast from the command zone once');
});

test('blocks: reveal if it matches (Herald\'s Horn), draw limit (Narset), "each opponent attacking that player" (Curse of Vitality), spells on the stack (Approach of the Second Sun), poison, most damage to one opponent', () => {
  const horn = top => { let h = table([{ battlefield: ["Herald's Horn"], library: [top, 'Forest', 'Forest'] }, {}], { step: 'untap' });
    h.objs[find(h, "Herald's Horn")].chosen = { type: 'Elf' };
    for (let i = 0; i < 20 && h.turn.step !== 'main1'; i++) h = h.decision ? answerDefault(h) : pass(h);
    return h.players[0].hand.map(id => ch(h, h.objs[id]).name); };
  assert.deepEqual([horn('Llanowar Elves'), horn('Grizzly Bears')], [['Llanowar Elves', 'Forest'], ['Grizzly Bears']]);

  const n = table([{ battlefield: ['Narset, Parter of Veils'] }, {}]);
  draw(n, 1, 3); draw(n, 0, 2);
  assert.deepEqual([n.players[1].hand.length, n.players[0].hand.length], [1, 2], 'only opponents, one card each turn');

  let c = table([{ battlefield: ['Grizzly Bears'] }, {}, { battlefield: ['Curse of Vitality'] }], { step: 'begincombat' });
  c.objs[find(c, 'Curse of Vitality')].attachedTo = 'p1';
  while (c.decision?.ask.kind !== 'attackers') c = c.decision ? answerDefault(c) : pass(c);
  c = drain(answer(c, [{ id: find(c, 'Grizzly Bears'), target: 'p1' }]));
  assert.deepEqual(c.players.map(p => p.life), [42, 40, 42]);

  let a = table([{ hand: ['Approach of the Second Sun', 'Approach of the Second Sun'], battlefield: lands('Plains', 14), library: lands('Wastes', 10) }, {}]);
  a = drain(act(a, 0, { type: 'cast', id: find(a, 'Approach of the Second Sun', 'hand') }));
  assert.deepEqual([a.players[0].life, a.players[0].library.indexOf(find(a, 'Approach of the Second Sun', 'library'))], [47, 6], 'the first: 7 life, seventh from the top');
  a = drain(act(a, 0, { type: 'cast', id: find(a, 'Approach of the Second Sun', 'hand') }));
  assert.ok(a.over && a.winner === 0, 'the second one wins');

  const d = table([{ battlefield: ['Mountain'] }, {}, {}]);
  dealDamage(d, find(d, 'Mountain'), 'p1', 2); dealDamage(d, find(d, 'Mountain'), 'p2', 1); dealDamage(d, find(d, 'Mountain'), 'p1', 2);
  assert.equal(amount(d, { ctrl: 0, src: find(d, 'Mountain'), svars: {} }, 'Count$MaxOppDamageThisTurn'), 4);
});

test('blocks: life gain and loss replaced (The Wind Crystal, Bloodletter of Aclazotz, Tainted Remedy)', () => {
  const w = table([{ battlefield: ['The Wind Crystal'] }, {}]);
  gainLife(w, 0, 3); gainLife(w, 1, 3);
  assert.deepEqual(w.players.map(p => p.life), [46, 43], 'only its controller gains twice as much');

  const b = table([{ battlefield: ['Bloodletter of Aclazotz', 'Mountain'] }, {}, {}]);
  loseLife(b, 1, 2); dealDamage(b, find(b, 'Mountain'), 'p2', 3); loseLife(b, 0, 1);
  assert.deepEqual(b.players.map(p => p.life), [39, 36, 34], 'opponents lose twice as much during your turn, also from damage');
  const b2 = table([{ battlefield: ['Bloodletter of Aclazotz'] }, {}], { active: 1 });
  loseLife(b2, 1, 2);
  assert.equal(b2.players[1].life, 38, 'not on their turn');

  const r = table([{}, { battlefield: ['Tainted Remedy'] }]);
  gainLife(r, 0, 3); gainLife(r, 1, 3);
  assert.deepEqual(r.players.map(p => p.life), [37, 43], 'an opponent loses that much instead');
});

test('blocks: tapped for {C} (Forsaken Monument), steal from all graveyards (Rise of the Dark Realms), each opponent may search (Tempt with Discovery), "you may copy this spell" (Sevinne\'s Reclamation)', () => {
  let m = table([{ hand: ['Sol Ring'], battlefield: ['Forsaken Monument', 'Wastes'] }, {}]);
  m = drain(act(m, 0, { type: 'cast', id: find(m, 'Sol Ring') }));
  assert.deepEqual([m.players[0].pool.C, m.players[0].life], [1, 42], 'an additional {C}; a colorless spell gains 2 life');

  let r = table([{ hand: ['Rise of the Dark Realms'], battlefield: lands('Swamp', 9) }, { graveyard: ['Grizzly Bears', 'Forest'] }]);
  r = drain(act(r, 0, { type: 'cast', id: find(r, 'Rise of the Dark Realms') }));
  assert.equal(r.objs[find(r, 'Grizzly Bears', 'battlefield')].ctrl, 0);

  let t = table([{ hand: ['Tempt with Discovery'], battlefield: lands('Forest', 4) }, {}, {}]);
  t = drain(act(t, 0, { type: 'cast', id: find(t, 'Tempt with Discovery') }));
  assert.deepEqual(t.players.map(p => t.battlefield.filter(id => t.objs[id].ctrl === p.seat).length), [4 + 3, 1, 1], 'one land, then one more for each opponent who searched');

  let v = table([{ graveyard: ["Sevinne's Reclamation", 'Sol Ring', 'Mind Stone'], battlefield: lands('Plains', 5) }, {}]);
  v = act(v, 0, legalActions(v, 0).find(a => a.type === 'cast' && a.id === find(v, "Sevinne's Reclamation")));
  for (let i = 0; i < 30 && (v.decision || v.stack.length); i++) {
    const q = v.decision?.ask;
    if (!q) { v = passRound(v); continue; }
    if (q.kind === 'choose' && q.options.includes(find(v, 'Mind Stone', 'graveyard')) && v.stack.length === 2) v = answer(v, [find(v, 'Mind Stone', 'graveyard')]);
    else if (q.kind === 'choose' && q.options.includes(find(v, 'Sol Ring', 'graveyard'))) v = answer(v, [find(v, 'Sol Ring', 'graveyard')]);
    else v = answer(v, q.kind === 'yesno' ? true : q.default);
  }
  assert.ok(find(v, 'Sol Ring', 'battlefield') && find(v, 'Mind Stone', 'battlefield'), 'the copy returns a second card');
});

test('blocks: additional costs from statics once targets are chosen (Terror of the Peaks)', () => {
  let s = table([{ battlefield: ['Terror of the Peaks'] }, { hand: ['Lightning Bolt', 'Shock'], battlefield: lands('Mountain', 2) }], { active: 1 });
  s = passRound(answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), [find(s, 'Terror of the Peaks')]));
  assert.equal(s.players[1].life, 37, 'targeting it costs an opponent 3 life');
  s = passRound(answer(act(s, 1, { type: 'cast', id: find(s, 'Shock') }), ['p0']));
  assert.equal(s.players[1].life, 37, 'other targets cost nothing extra');
});

test('blocks: skip a step (Necropotence)', () => {
  let s = table([{ battlefield: ['Necropotence'], library: ['Island', 'Island'] }, { library: ['Forest', 'Forest'] }], { step: 'upkeep' });
  s = passRound(s);
  assert.equal(s.turn.step, 'main1', 'the draw step is skipped');
  assert.equal(s.players[0].hand.length, 0);
});

test('blocks: offspring (Coruscation Mage), myriad (Banshee of the Dread Choir), firebending (Boiling Rock Rioter)', () => {
  let o = table([{ hand: ['Coruscation Mage'], battlefield: lands('Mountain', 4) }, {}]);
  o = drain(act(o, 0, { type: 'cast', id: find(o, 'Coruscation Mage') }));
  const mages = o.battlefield.filter(id => ch(o, o.objs[id]).name === 'Coruscation Mage');
  assert.deepEqual(mages.map(id => ch(o, o.objs[id]).p).sort(), [1, 2], 'the card and a 1/1 token copy');

  const attack = (s, name) => {
    s.objs[find(s, name)].since = -1;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, name), target: 'p1' }]);
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let m = attack(table([{ battlefield: ['Banshee of the Dread Choir'] }, {}, {}, {}], { step: 'begincombat' }), 'Banshee of the Dread Choir');
  const copies = Object.entries(m.combat.attackers).filter(([id]) => m.objs[id].token).map(([, a]) => a.target).sort();
  assert.deepEqual(copies, ['p2', 'p3'], 'a tapped attacking copy for each other opponent');
  m = toStep(m, 0, 'main2');
  assert.equal(m.battlefield.filter(id => m.objs[id].token).length, 0, 'exiled at end of combat');

  let f = attack(table([{ battlefield: ['Boiling Rock Rioter'] }, {}], { step: 'begincombat' }), 'Boiling Rock Rioter');
  assert.equal(f.players[0].restricted.filter(r => r.c === 'R').length, 1, '{R} that stays during combat');
  f = toStep(f, 0, 'main2');
  assert.equal(f.players[0].restricted.length, 0, 'gone after combat');
});

test('blocks: escalate (Collective Resistance), transmute (Muddle the Mixture), umbra armor (Bear Umbra), encore (Amphin Mutineer)', () => {
  const cast = n => { const t = table([{ hand: ['Collective Resistance'], battlefield: ['Grizzly Bears', ...lands('Forest', n)] }, { battlefield: ['Sol Ring', 'Necropotence'] }]);
    let s = act(t, 0, { type: 'cast', id: find(t, 'Collective Resistance') });
    return { modes: s.decision.ask.default.length, s: drain(s) }; };
  assert.equal(cast(4).modes, 3, 'all three modes with {1}{G}{G}{G}');
  assert.equal(cast(3).modes, 2, 'two with three lands');
  const r = cast(3).s;
  assert.equal(r.battlefield.filter(id => r.objs[id].tapped).length, 3, 'escalate paid once');

  let m = table([{ hand: ['Muddle the Mixture'], library: ['Island', 'Grizzly Bears'], battlefield: lands('Island', 3) }, {}]);
  m = drain(act(m, 0, legalActions(m, 0).find(a => a.type === 'activate' && a.id === find(m, 'Muddle the Mixture'))));
  assert.ok(m.players[0].hand.some(id => m.objs[id].name === 'Grizzly Bears' || ch(m, m.objs[id]).name === 'Grizzly Bears'), 'a card with the same mana value');
  assert.ok(find(m, 'Muddle the Mixture', 'graveyard'));

  const u = table([{ battlefield: ['Grizzly Bears', 'Bear Umbra'] }, {}]);
  u.objs[find(u, 'Bear Umbra')].attachedTo = find(u, 'Grizzly Bears');
  u.objs[find(u, 'Grizzly Bears')].damage = 1;
  destroy(u, find(u, 'Grizzly Bears'));
  assert.ok(find(u, 'Bear Umbra', 'graveyard'), 'the Aura is destroyed instead');
  assert.equal(u.objs[find(u, 'Grizzly Bears', 'battlefield')].damage, 0, 'damage removed');

  let e = table([{ graveyard: ['Amphin Mutineer'], battlefield: lands('Island', 6) }, {}, {}, {}], { step: 'main1' });
  e = drain(act(e, 0, legalActions(e, 0).find(a => a.type === 'activate' && a.id === find(e, 'Amphin Mutineer', 'graveyard'))));
  const toks = e.battlefield.filter(id => e.objs[id].token && ch(e, e.objs[id]).name === 'Amphin Mutineer');
  assert.deepEqual(toks.map(id => e.objs[id].attacksIfAble).sort(), ['p1', 'p2', 'p3'], 'one for each opponent');
  assert.ok(toks.every(id => ch(e, e.objs[id]).keywords.includes('Haste')));
  while (e.decision?.ask.kind !== 'attackers') e = e.decision ? answerDefault(e) : pass(e);
  assert.deepEqual(e.decision.ask.options.filter(o => toks.includes(o.id)).map(o => [o.must, o.targets]).sort(), [[true, ['p1']], [true, ['p2']], [true, ['p3']]], 'each must attack its opponent');
});

test('blocks: cast from a graveyard, exiled instead (Diluvian Primordial), your choice of keyword (Alchemist\'s Gift), blocking the source, different powers', () => {
  let d = table([{ hand: ['Diluvian Primordial'], battlefield: lands('Island', 7) }, { graveyard: ['Divination'], library: ['Forest', 'Forest'] }, { graveyard: ['Grizzly Bears'] }]);
  d = drain(act(d, 0, { type: 'cast', id: find(d, 'Diluvian Primordial') }));
  assert.equal(d.players[0].hand.length, 2, 'Divination cast for free from an opponent\'s graveyard');
  assert.ok(find(d, 'Divination', 'exile'), 'and exiled instead of going to the graveyard');

  let g = table([{ hand: ["Alchemist's Gift"], battlefield: ['Grizzly Bears', 'Swamp'] }, {}]);
  g = passRound(act(g, 0, { type: 'cast', id: find(g, "Alchemist's Gift") })); // the only target is chosen for you
  assert.deepEqual(g.decision.ask.options.map(o => o.label), ['Deathtouch', 'Lifelink']);
  g = drain(answer(g, [1]));
  const bears = ch(g, g.objs[find(g, 'Grizzly Bears')]);
  assert.deepEqual([bears.p, bears.keywords.includes('Lifelink'), bears.keywords.includes('Deathtouch')], [3, true, false]);

  const b = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Raging Goblin'] }, { battlefield: ['Ornithopter', 'Wall of Wood'] }]);
  const [bear, elf] = ['Grizzly Bears', 'Llanowar Elves'].map(n => find(b, n));
  b.combat = { attackers: { [bear]: { target: 'p1', blockers: [find(b, 'Ornithopter')] } }, blockers: { [find(b, 'Ornithopter')]: bear }, dealtFirst: [] };
  assert.deepEqual(['Ornithopter', 'Wall of Wood'].map(n => valid(b, find(b, n), 'Creature.blockingSource', { ctrl: 0, src: bear })), [true, false]);
  assert.equal(amount(b, { ctrl: 0, src: elf, svars: {} }, 'Count$Valid Creature.YouCtrl$DifferentCardPower'), 2, 'powers 2, 1, 1');
});

test('blocks: a creature spell with its own costs (Goremand), during an opponent\'s turn (Arena Trickster), life opponents lost this turn (Bat Whisperer), attacked this turn', () => {
  let g = table([{ hand: ['Goremand'], battlefield: ['Llanowar Elves', ...lands('Swamp', 6)] }, { battlefield: ['Grizzly Bears'] }]);
  g = drain(act(g, 0, { type: 'cast', id: find(g, 'Goremand') }));
  assert.ok(find(g, 'Llanowar Elves', 'graveyard') && find(g, 'Grizzly Bears', 'graveyard') && find(g, 'Goremand', 'battlefield'), 'sacrificed as a cost; the opponent sacrificed too');

  const trick = active => {
    let t = table([{ hand: ['Lightning Bolt'], battlefield: ['Arena Trickster', 'Mountain'] }, {}], { active });
    t.turn.priority = 0;
    t = drain(answer(act(t, 0, { type: 'cast', id: find(t, 'Lightning Bolt') }), ['p1']));
    return t.objs[find(t, 'Arena Trickster')].counters.P1P1 || 0;
  };
  assert.deepEqual([trick(1), trick(0)], [1, 0], 'only during an opponent\'s turn');

  const bat = lose => {
    let b = table([{ hand: ['Bat Whisperer'], battlefield: lands('Swamp', 4) }, {}]);
    if (lose) loseLife(b, 1, 1);
    b = drain(act(b, 0, { type: 'cast', id: find(b, 'Bat Whisperer') }));
    return b.battlefield.filter(id => b.objs[id].token).length;
  };
  assert.deepEqual([bat(true), bat(false)], [1, 0]);

  const a = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves'] }, {}]);
  thisTurn(a).attacked = [[find(a, 'Grizzly Bears'), 0]];
  assert.deepEqual(['Grizzly Bears', 'Llanowar Elves'].map(n => valid(a, find(a, n), 'Creature.attackedThisTurn', { ctrl: 0, src: null })), [true, false]);
});

test('blocks: strive (Twinflame), replicate (Train of Thought), miracle (Thunderous Wrath)', () => {
  const twin = n => { const t = table([{ hand: ['Twinflame'], battlefield: ['Grizzly Bears', 'Llanowar Elves', ...lands('Mountain', n)] }, {}]);
    return [t, act(t, 0, { type: 'cast', id: find(t, 'Twinflame') })]; };
  let [t0, t] = twin(5);
  t = drain(answer(t, [find(t0, 'Grizzly Bears'), find(t0, 'Llanowar Elves')]));
  assert.equal(t.battlefield.filter(id => t.objs[id].token).length, 2, 'two copies');
  assert.equal(t.battlefield.filter(id => t.objs[id].tapped).length, 5, '{1}{R} plus {2}{R} for the second target');
  [t0, t] = twin(3);
  assert.throws(() => answer(t, [find(t0, 'Grizzly Bears'), find(t0, 'Llanowar Elves')]), /nicht bezahlbar/, 'two targets need five mana');

  let r = table([{ hand: ['Train of Thought'], library: lands('Island', 5), battlefield: lands('Island', 6) }, {}]);
  r = act(r, 0, { type: 'cast', id: find(r, 'Train of Thought') });
  assert.deepEqual([r.decision.ask.kind, r.decision.ask.max], ['number', 2], 'replicate up to twice with six lands');
  r = drain(answer(r, 2));
  assert.equal(r.players[0].hand.length, 3, 'the spell and two copies each draw');

  let m = table([{ library: ['Thunderous Wrath', 'Island'], battlefield: ['Mountain'] }, { battlefield: ['Grizzly Bears'] }], { step: 'upkeep' });
  m = passRound(m);
  for (let i = 0; i < 20 && (m.decision || m.stack.length); i++) {
    const q = m.decision?.ask;
    m = !q ? passRound(m) : q.kind === 'choose' && q.target ? answer(m, ['p1']) : answer(m, q.kind === 'yesno' ? true : q.default);
  }
  assert.equal(m.players[1].life, 35, 'cast for {R} as it is drawn');
  assert.ok(find(m, 'Thunderous Wrath', 'graveyard'));
});

test('blocks: sunburst (Engineered Explosives), fading (Blastoderm), scavenge (Dreg Mangler), squad (Arco-Flagellant), learn (Arcane Subtraction)', () => {
  let e = table([{ hand: ['Engineered Explosives'], battlefield: ['Plains', 'Island'] }, {}]);
  e = act(e, 0, { type: 'cast', id: find(e, 'Engineered Explosives') });
  e = drain(answer(e, 2));
  assert.equal(e.objs[find(e, 'Engineered Explosives')].counters.CHARGE, 2, 'a charge counter for each color spent');

  let b = table([{ hand: ['Blastoderm'], battlefield: lands('Forest', 4) }, {}]);
  b = drain(act(b, 0, { type: 'cast', id: find(b, 'Blastoderm') }));
  assert.equal(b.objs[find(b, 'Blastoderm')].counters.FADE, 3);
  b.objs[find(b, 'Blastoderm')].counters.FADE = 0;
  b = toStep(toStep(b, 1, 'main1'), 0, 'main1');
  assert.ok(find(b, 'Blastoderm', 'graveyard'), 'no counter to remove: sacrificed');

  let m = table([{ graveyard: ['Dreg Mangler'], battlefield: ['Grizzly Bears', ...lands('Swamp', 3), ...lands('Forest', 2)] }, {}]);
  m = drain(act(m, 0, legalActions(m, 0).find(a => a.type === 'activate' && a.id === find(m, 'Dreg Mangler', 'graveyard'))));
  assert.equal(m.objs[find(m, 'Grizzly Bears')].counters.P1P1, 3, 'counters equal to its power');
  assert.ok(find(m, 'Dreg Mangler', 'exile'));

  let q = table([{ hand: ['Arco-Flagellant'], battlefield: lands('Swamp', 5) }, {}]);
  q = act(q, 0, { type: 'cast', id: find(q, 'Arco-Flagellant') });
  assert.deepEqual([q.decision.ask.kind, q.decision.ask.max], ['number', 1]);
  q = drain(answer(q, 1));
  assert.equal(q.battlefield.filter(id => ch(q, q.objs[id]).name === 'Arco-Flagellant').length, 2, 'the card and one token copy');

  let l = table([{ hand: ['Arcane Subtraction', 'Island'], library: ['Forest'], battlefield: lands('Island', 2) }, { battlefield: ['Grizzly Bears'] }]);
  l = act(l, 0, { type: 'cast', id: find(l, 'Arcane Subtraction') });
  for (let i = 0; i < 20 && (l.decision || l.stack.length); i++) {
    const a = l.decision?.ask;
    l = !a ? passRound(l) : a.prompt.startsWith('Lernen') ? answer(l, [find(l, 'Island', 'hand')]) : answer(l, a.default);
  }
  assert.deepEqual(l.players[0].hand.map(id => l.objs[id].name || ch(l, l.objs[id]).name), ['Forest'], 'discarded a card to draw one');
});

test('blocks: "counter target spell that targets a permanent you control" (Keep Safe), modes once per turn (Gala Greeters), ValidLKI', () => {
  const keep = target => {
    let s = table([{ hand: ['Keep Safe'], battlefield: ['Grizzly Bears', 'Island', 'Island'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
    s = answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), [target === 'bears' ? find(s, 'Grizzly Bears') : 'p0']);
    s = pass(s);
    return legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Keep Safe'));
  };
  assert.deepEqual([keep('bears'), keep('player')], [true, false], 'only a spell that targets your permanent');

  let g = table([{ hand: ['Ornithopter', 'Ornithopter', 'Ornithopter', 'Ornithopter'], battlefield: ['Gala Greeters'] }, {}]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    g = act(g, 0, { type: 'cast', id: g.players[0].hand[0] });
    for (let j = 0; j < 20 && (g.decision || g.stack.length); j++) {
      const q = g.decision?.ask;
      if (q?.kind === 'mode') seen.push(q.options.length);
      g = q ? answer(g, q.default) : passRound(g);
    }
  }
  assert.deepEqual(seen, [3, 2], 'each mode once this turn (the last one needs no choice, the fourth has none)');
  assert.equal(g.battlefield.filter(id => ch(g, g.objs[id]).name === 'Treasure').length, 1);
  assert.equal(g.players[0].life, 42);
  assert.equal(g.objs[find(g, 'Gala Greeters')].counters.P1P1, 1);

  const l = table([{ battlefield: ['Liesa, Forgotten Archangel', 'Llanowar Elves'] }, { battlefield: ['Grizzly Bears'] }]);
  destroy(l, find(l, 'Grizzly Bears')); destroy(l, find(l, 'Llanowar Elves'));
  assert.ok(find(l, 'Grizzly Bears', 'exile') && find(l, 'Llanowar Elves', 'graveyard'), "an opponent's creature is exiled instead");
});

test('blocks (fuzz): poisoned players (Norn\'s Decree), double power X times (Exponential Growth), escape needs other cards (Glimpse of Freedom)', () => {
  const norn = poison => {
    let s = table([{ battlefield: ['Grizzly Bears'], library: ['Island', 'Island'] }, { battlefield: ["Norn's Decree"] }], { step: 'begincombat' });
    s.players[1].poison = poison;
    s.objs[find(s, 'Grizzly Bears')].since = -1;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[0].hand.length;
  };
  assert.deepEqual([norn(1), norn(0)], [1, 0], 'the attacker draws only if the attacked player is poisoned');

  let g = table([{ hand: ['Exponential Growth'], battlefield: ['Grizzly Bears', ...lands('Forest', 6)] }, {}]);
  g = act(g, 0, { type: 'cast', id: find(g, 'Exponential Growth') });
  g = drain(answer(g, 2));
  assert.equal(ch(g, g.objs[find(g, 'Grizzly Bears')]).p, 8, '2 → 4 → 8');

  const glimpse = n => { const s = table([{ graveyard: ['Glimpse of Freedom', ...lands('Forest', n)], battlefield: lands('Island', 3) }, {}]);
    return legalActions(s, 0).some(a => a.id === find(s, 'Glimpse of Freedom', 'graveyard')); };
  assert.deepEqual([glimpse(4), glimpse(5)], [false, true], 'escape: exile five other cards');
});

test('blocks: mana abilities with other costs (Phyrexian Altar, Lion\'s Eye Diamond, Simian Spirit Guide)', () => {
  let s = table([{ hand: ['Simian Spirit Guide', 'Island'], battlefield: ['Phyrexian Altar', "Lion's Eye Diamond", 'Grizzly Bears'] }, {}]);
  const color = (g, c) => answer(g, [g.decision.ask.options.find(o => o.label.startsWith(`{${c}}`)).i]);
  s = act(s, 0, { type: 'activate', id: find(s, 'Phyrexian Altar'), ab: 'A0' });
  s = color(s, 'B');
  if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'the creature is the cost');
  assert.equal(s.players[0].pool.B, 1, 'mana right away, no stack (605.3a)');
  assert.equal(s.stack.length, 0);

  s = act(s, 0, { type: 'activate', id: find(s, 'Simian Spirit Guide', 'hand'), ab: 'A0' });
  assert.ok(find(s, 'Simian Spirit Guide', 'exile'));
  assert.equal(s.players[0].pool.R, 1);

  s = act(s, 0, { type: 'activate', id: find(s, "Lion's Eye Diamond"), ab: 'A0' });
  s = color(s, 'U');
  assert.equal(s.players[0].pool.U, 3);
  assert.equal(s.players[0].hand.length, 0, 'discards the hand');
  assert.ok(find(s, "Lion's Eye Diamond", 'graveyard'));
  assert.ok(!manaSources(table([{ battlefield: ["Lion's Eye Diamond"] }, {}]), 0).length, 'never tapped while paying');
});

test('blocks: Chrome Mox (imprint, reflected colors), Mindbreak Trap (opponents\' spell counts), Mangara, Bloodchief Ascension, Mechanized Production', () => {
  let s = table([{ hand: ['Chrome Mox', 'Lightning Bolt'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Chrome Mox') });
  s = drain(s);
  while (s.decision) s = answer(s, s.decision.ask.kind === 'yesno' ? true : [find(s, 'Lightning Bolt', 'hand')]);
  s = drain(s);
  assert.ok(find(s, 'Lightning Bolt', 'exile'));
  assert.deepEqual(manaSources(s, 0).find(x => x.id === find(s, 'Chrome Mox'))?.options, [['R']], 'one mana of the exiled card\'s colors');
  const mox = { ctrl: 0, src: find(s, 'Chrome Mox'), svars: {} };
  assert.equal(amount(s, mox, 'Imprinted$CardManaCost'), 1);
  const shares = n => valid(s, find(s, n), 'Card.sharesCardTypeWith Imprinted.ExiledWithSource', mox);
  assert.deepEqual([shares('Lightning Bolt'), shares('Chrome Mox')], [true, false], 'fuzz: Cemetery Protector');

  const trap = spells => { const g = table([{ hand: ['Mindbreak Trap'] }, {}]); g.players[1].spells = spells; return legalActions(g, 0).some(a => a.id === find(g, 'Mindbreak Trap')); };
  assert.deepEqual([trap(2), trap(3)], [false, true], 'free once an opponent cast three spells this turn');

  let m = table([{ battlefield: ['Mangara, the Diplomat'], library: ['Island', 'Island'] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves'] }], { active: 1, step: 'begincombat' });
  while (m.decision?.ask.kind !== 'attackers') m = m.decision ? answerDefault(m) : pass(m);
  m = answer(m, ['Grizzly Bears', 'Llanowar Elves'].map(n => ({ id: find(m, n), target: 'p0' })));
  while (m.stack.length || m.decision) m = m.decision ? answerDefault(m) : pass(m);
  assert.equal(m.players[0].hand.length, 1, 'two creatures attack Mangara\'s controller: draw');

  const b = table([{ battlefield: ['Bloodchief Ascension', 'Ornithopter', 'Ornithopter', 'Memnite'] }, {}, {}]);
  b.players[1].lostLife = 1; b.players[2].lostLife = 3;
  const sa = { ctrl: 0, src: find(b, 'Bloodchief Ascension'), svars: {} };
  assert.equal(amount(b, sa, 'PlayerCountRegisteredOpponents$HighestLifeLostThisTurn'), 3);
  assert.equal(amount(b, sa, 'Count$MostCardName Artifact.YouCtrl'), 2, 'two Ornithopters');
});

test('blocks: cast a copy of a card (Isochron Scepter, 707.12)', () => {
  let s = table([{ hand: ['Isochron Scepter', 'Lightning Bolt'], battlefield: lands('Mountain', 4) }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Isochron Scepter') }));
  assert.ok(find(s, 'Lightning Bolt', 'exile'), 'imprinted');
  s = act(s, 0, { type: 'activate', id: find(s, 'Isochron Scepter'), ab: 'A0' });
  s = passRound(s);
  s = answer(s, [s.decision.ask.options[0]]); // cast the copy
  s = drain(answer(s, ['p1']));
  assert.equal(s.players[1].life, 37);
  assert.ok(find(s, 'Lightning Bolt', 'exile'), 'the card stays imprinted');
  assert.equal(s.players[0].graveyard.length, 0, 'the copy ceased to exist (704.5e)');
});

test('blocks: discover (Chimil, 701.57)', () => {
  const run = cast => {
    let s = table([{ battlefield: ['Chimil, the Inner Sun'], library: ['Forest', 'Island', 'Llanowar Elves', 'Plains'] }, {}], { step: 'main2' });
    s = pass(s);
    while (s.turn.step !== 'end' || s.stack.length || s.decision) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? cast : s.decision.ask.default) : pass(s);
    return s;
  };
  const yes = run(true), no = run(false);
  assert.ok(find(yes, 'Llanowar Elves', 'battlefield'), 'cast for free');
  assert.ok(find(no, 'Llanowar Elves', 'hand'), 'or put into the hand');
  assert.deepEqual(yes.players[0].library.map(id => ch(yes, yes.objs[id]).name).sort(), ['Forest', 'Island', 'Plains'], 'the rest on the bottom');
  assert.equal(ch(yes, yes.objs[yes.players[0].library[0]]).name, 'Plains', 'below the cards not exiled');
});

test('blocks: "do this only once each turn" (Pantlaza, ResolvedLimit), NMinus, NotDefined in a cost (fuzz: Saw)', () => {
  let s = table([{ hand: ['Carnage Tyrant', 'Ghalta, Primal Hunger'], battlefield: ['Pantlaza, Sun-Favored'], library: ['Llanowar Elves', 'Elvish Mystic', 'Forest'] }, {}]);
  const enter = (g, n, yes) => { move(g, find(g, n, 'hand'), 'battlefield'); g = passRound(g); while (g.decision || g.stack.length) g = g.decision ? answer(g, g.decision.ask.kind === 'yesno' ? yes : g.decision.ask.default) : passRound(g); return g; };
  s = enter(s, 'Carnage Tyrant', false);
  s = enter(s, 'Ghalta, Primal Hunger', true);
  assert.ok(find(s, 'Llanowar Elves', 'battlefield'), 'declined once, so it may still happen');
  const g = table([{ hand: ['Carnage Tyrant', 'Ghalta, Primal Hunger'], battlefield: ['Pantlaza, Sun-Favored'], library: ['Llanowar Elves', 'Elvish Mystic', 'Forest'] }, {}]);
  const twice = enter(enter(g, 'Carnage Tyrant', true), 'Ghalta, Primal Hunger', true);
  assert.ok(find(twice, 'Llanowar Elves', 'battlefield') && find(twice, 'Elvish Mystic', 'library'), 'only once each turn');

  assert.equal(amount(g, { ctrl: 0, src: 0, svars: { X: 'Number$3' } }, 'SVar$X/NMinus.10'), 7);
  const saw = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves'] }, {}]);
  const bears = find(saw, 'Grizzly Bears');
  assert.deepEqual(['Grizzly Bears', 'Llanowar Elves'].map(n => valid(saw, find(saw, n), 'Permanent.NotDefinedTriggeredAttacker', { ctrl: 0, src: 0, svars: {}, trig: { Attacker: bears } })), [false, true]);
});

test('blocks: gift (702.174): instants give it first, permanents on entering', () => {
  const blast = promise => {
    let s = table([{ hand: ['Blooming Blast'], battlefield: lands('Mountain', 2) }, { battlefield: ['Grizzly Bears'] }]);
    s = act(s, 0, { type: 'cast', id: find(s, 'Blooming Blast') });
    s = answer(s, [promise ? 1 : 0]); // the opponent, or no gift
    if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
    return drain(s);
  };
  const yes = blast(true), no = blast(false);
  assert.equal(yes.players[1].life, 37, 'promised: also 3 damage to the controller');
  assert.equal(no.players[1].life, 40);
  assert.equal(yes.battlefield.filter(id => ch(yes, yes.objs[id]).name === 'Treasure' && yes.objs[id].ctrl === 1).length, 1, 'the opponent gets a Treasure');

  let k = table([{ hand: ['Kitnap'], battlefield: lands('Island', 4) }, { battlefield: ['Grizzly Bears'], library: ['Island'] }]);
  k = act(k, 0, { type: 'cast', id: find(k, 'Kitnap') });
  k = answer(k, [1]);
  if (k.decision) k = answer(k, [find(k, 'Grizzly Bears')]);
  k = drain(k);
  assert.equal(k.players[1].hand.length, 1, 'the gift trigger: the opponent draws');
  assert.equal(k.objs[find(k, 'Grizzly Bears')].ctrl, 0);
  assert.ok(!k.objs[find(k, 'Grizzly Bears')].counters.STUN, 'no stun counters once the gift was promised');
});

test('blocks: Sylvan Library (drawn this turn, a trigger with a cost, choose the order)', () => {
  let s = table([{ battlefield: ['Sylvan Library'], library: ['Island', 'Forest', 'Mountain', 'Plains', 'Swamp'] }, {}], { step: 'upkeep' });
  let pays = 0;
  while (!(s.turn.step === 'main1' && !s.stack.length && !s.decision)) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'yesno' && /Leben bezahlen/.test(q.prompt) ? answer(s, pays++ === 0) : answerDefault(s);
  }
  assert.equal(s.players[0].life, 36, 'paid 4 life for one card');
  assert.equal(s.players[0].hand.length, 2, 'drew three, put one back');
  assert.ok(['Island', 'Forest'].includes(ch(s, s.objs[s.players[0].library[0]]).name), 'a card drawn this turn on top');
});

test('blocks: Chandra\'s Ignition (DamageAll from another source), Curse of the Swine (UseImprinted), Training Grounds (MinMana), Kodama (NotThisAbility), Kardur (must attack another player)', () => {
  let s = table([{ hand: ["Chandra's Ignition"], battlefield: ['Craterhoof Behemoth', ...lands('Mountain', 5)] }, { battlefield: ['Grizzly Bears'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Chandra's Ignition") })); // the only creature: chosen automatically
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Craterhoof Behemoth', 'battlefield'));
  assert.equal(s.players[1].life, 35, 'the creature deals damage equal to its power');

  let c = table([{ hand: ['Curse of the Swine'], battlefield: lands('Island', 4) }, { battlefield: ['Grizzly Bears', 'Llanowar Elves'] }]);
  c = act(c, 0, { type: 'cast', id: find(c, 'Curse of the Swine') });
  c = drain(answer(c, 2)); // X = 2: both creatures are the only choice
  assert.equal(c.battlefield.filter(id => ch(c, c.objs[id]).name === 'Boar' && c.objs[id].ctrl === 1).length, 2, 'their controller gets the Boars');

  const guildmage = grounds => { const g = table([{ battlefield: ['Selesnya Guildmage', 'Shivan Dragon', ...lands('Forest', 3), ...(grounds ? ['Training Grounds'] : [])] }, {}]);
    return legalActions(g, 0).filter(a => a.type === 'activate').map(a => ch(g, g.objs[a.id]).name); };
  assert.deepEqual([guildmage(false).includes('Selesnya Guildmage'), guildmage(true).includes('Selesnya Guildmage')], [false, true], '{3}{G}{W} costs {2} less');
  const dragon = table([{ battlefield: ['Shivan Dragon', 'Training Grounds'] }, {}]);
  assert.ok(!legalActions(dragon, 0).some(a => a.id === find(dragon, 'Shivan Dragon')), '{R} stays {R} (MinMana)');

  let k = table([{ hand: ['Grizzly Bears', 'Llanowar Elves'], battlefield: ['Kodama of the East Tree', ...lands('Forest', 2)] }, {}]);
  k = act(k, 0, { type: 'cast', id: find(k, 'Grizzly Bears') });
  k = passRound(k);
  while (k.decision || k.stack.length) k = k.decision ? answer(k, k.decision.ask.kind === 'yesno' ? true : k.decision.ask.options.slice(0, 1)) : passRound(k);
  assert.ok(find(k, 'Llanowar Elves', 'battlefield'), 'put onto the battlefield by Kodama');
  assert.equal(k.stack.length, 0, 'and that does not trigger Kodama again');

  let a = table([{ battlefield: ['Grizzly Bears'] }, { hand: ['Kardur, Doomscourge'] }, {}], { active: 1 });
  move(a, find(a, 'Kardur, Doomscourge', 'hand'), 'battlefield');
  a = toStep(a, 0, 'main1');
  while (a.decision?.ask.kind !== 'attackers') a = a.decision ? answerDefault(a) : pass(a);
  assert.deepEqual(a.decision.ask.default, [{ id: find(a, 'Grizzly Bears'), target: 'p2' }], 'attacks, and not Kardur\'s controller');
});

test('blocks: a permanent of each type, sacrifice the rest (Liliana, Dreadhorde General: ChooseEach, nonChosenCard)', () => {
  let s = table([{ battlefield: ['Liliana, Dreadhorde General'] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Forest', 'Island', 'Ornithopter'] }]);
  s.objs[find(s, 'Liliana, Dreadhorde General')].counters.LOYALTY = 9;
  s = act(s, 0, { type: 'activate', id: find(s, 'Liliana, Dreadhorde General'), ab: 'A2' });
  s = passRound(s);
  while (s.decision) s = answer(s, [s.decision.ask.options.find(id => ['Llanowar Elves', 'Island', 'Ornithopter'].includes(ch(s, s.objs[id]).name)) ?? s.decision.ask.options[0]]);
  s = drain(s);
  const names = s.battlefield.filter(id => s.objs[id].ctrl === 1).map(id => ch(s, s.objs[id]).name).sort();
  assert.deepEqual(names, ['Island', 'Llanowar Elves', 'Ornithopter'], 'one permanent per type stays, the rest is sacrificed');
});

test('blocks: "the next spell you cast this turn costs {1} less" ends with that spell (Hardened Berserker: ForgetOnCast)', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Llanowar Elves'], battlefield: ['Hardened Berserker', 'Forest'] }, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hardened Berserker'), target: 'p1' }]);
  s = toStep(s, 0, 'main2');
  const castable = g => legalActions(g, 0).filter(a => a.type === 'cast').map(a => ch(g, g.objs[a.id]).name).sort();
  assert.deepEqual(castable(s), ['Grizzly Bears', 'Llanowar Elves'], 'Grizzly Bears for {G}');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves') })); // {G}: the reduction is used up on generic mana it doesn't have
  assert.ok(!s.command.some(id => s.objs[id].forgetOnCast), 'the effect is gone after the next spell');
});

test('blocks: spree (702.172): each chosen mode adds its cost (Three Steps Ahead)', () => {
  const steps = n => table([{ hand: ['Three Steps Ahead'], battlefield: lands('Island', n), library: lands('Island', 5) }, {}]);
  assert.ok(!legalActions(steps(2), 0).some(a => a.type === 'cast'), '{U} plus {2} for the cheapest affordable mode: needs 3');
  let s = steps(3);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Three Steps Ahead') })); // the only mode with targets and mana: draw two, discard one ({U} + {2})
  assert.equal(s.players[0].hand.length, 1, 'drew two, discarded one');
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 3, 'paid {U}{2}');

  let two = table([{ hand: ['Three Steps Ahead'], battlefield: ['Grizzly Bears', ...lands('Island', 6)], library: lands('Island', 5) }, {}]);
  two = act(two, 0, { type: 'cast', id: find(two, 'Three Steps Ahead') });
  assert.equal(two.decision.ask.default.length, 2, 'both affordable modes by default');
  two = drain(answerDefault(two));
  assert.equal(two.battlefield.filter(id => two.objs[id].tapped).length, 6, '{U} + {3} + {2}');
  assert.equal(all(two, 'Grizzly Bears').length, 2, 'the copy');
});

test('blocks: targets with different mana values (Agadeem\'s Awakening: TargetsWithDifferentCMC)', () => {
  let s = table([{ hand: ["Agadeem's Awakening // Agadeem, the Undercrypt"], graveyard: ['Grizzly Bears', 'Grizzly Bears', 'Llanowar Elves'], battlefield: lands('Swamp', 5) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Agadeem's Awakening") });
  while (s.decision?.ask.kind === 'number' || s.decision?.ask.kind === 'mode') s = answerDefault(s); // X = 2
  const [b1, b2, elves] = s.decision.ask.options;
  assert.throws(() => answer(s, [b1, b2, elves]), /verschiedene Manawerte/, 'two Grizzly Bears share a mana value');
  s = drain(answer(s, [b1, elves]));
  assert.deepEqual(s.battlefield.filter(id => s.objs[id].ctrl === 0 && !ch(s, s.objs[id]).types.includes('Land')).map(id => ch(s, s.objs[id]).name).sort(), ['Grizzly Bears', 'Llanowar Elves']);
});

test('blocks: "doesn\'t share a creature type with a creature you control" (Radagast the Brown: sharesCreatureTypeWith Valid …)', () => {
  const s = table([{ battlefield: ['Radagast the Brown', 'Grizzly Bears'], library: ['Llanowar Elves', 'Runeclaw Bear'] }, {}]);
  const sa = { ctrl: 0, src: find(s, 'Radagast the Brown') }, other = 'Card.Creature+!sharesCreatureTypeWith Valid Creature.YouCtrl';
  assert.ok(valid(s, find(s, 'Llanowar Elves'), other, sa), 'no Elf around');
  assert.ok(!valid(s, find(s, 'Runeclaw Bear'), other, sa), 'Grizzly Bears is a Bear');
});

test('blocks: exile until you take one or hit a duplicate name (Tainted Pact: Dig.Imprint, Repeat)', () => {
  const pact = () => table([{ hand: ['Tainted Pact'], battlefield: lands('Swamp', 2), library: ['Grizzly Bears', 'Llanowar Elves', 'Grizzly Bears', 'Island'] }, {}]);
  let s = pact();
  s = act(s, 0, { type: 'cast', id: find(s, 'Tainted Pact') });
  s = passRound(s);
  while (s.decision) s = answer(s, false); // never take one: stops at the second Grizzly Bears
  s = drain(s);
  assert.equal(s.players[0].library.length, 1, 'three exiled');
  assert.equal(s.players[0].hand.length, 0);

  let t = pact();
  t = act(t, 0, { type: 'cast', id: find(t, 'Tainted Pact') });
  t = passRound(t);
  t = answer(t, false);
  t = drain(answer(t, true)); // take the Elves: that ends it
  assert.deepEqual(t.players[0].hand.map(id => ch(t, t.objs[id]).name), ['Llanowar Elves']);
  assert.equal(t.players[0].library.length, 2);
});

test('blocks: a creature card from each graveyard (Breach the Multiverse: ChooseCard.ImprintChosen)', () => {
  let s = table([{ hand: ['Breach the Multiverse'], battlefield: lands('Swamp', 7), library: ['Grizzly Bears', ...lands('Island', 10)] }, { library: ['Llanowar Elves', ...lands('Forest', 10)] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Breach the Multiverse') });
  s = drain(passRound(s));
  const mine = s.battlefield.filter(id => s.objs[id].ctrl === 0 && ch(s, s.objs[id]).types.includes('Creature'));
  assert.deepEqual(mine.map(id => ch(s, s.objs[id]).name).sort(), ['Grizzly Bears', 'Llanowar Elves']);
  assert.ok(mine.every(id => ch(s, s.objs[id]).subtypes.includes('Phyrexian')));
});

test('blocks: search for a Forest card and a Plains card (Krosan Verge: ChangeType EACH)', () => {
  let s = table([{ battlefield: ['Krosan Verge', ...lands('Swamp', 2)], library: ['Island', 'Forest', 'Forest', 'Plains'] }, {}]);
  s = act(s, 0, { type: 'activate', id: find(s, 'Krosan Verge'), ab: 'A1' });
  s = drain(passRound(s));
  const got = s.battlefield.filter(id => ['Forest', 'Plains'].includes(ch(s, s.objs[id]).name));
  assert.deepEqual(got.map(id => ch(s, s.objs[id]).name).sort(), ['Forest', 'Plains']);
  assert.ok(got.every(id => s.objs[id].tapped));
  assert.equal(s.players[0].library.length, 2);
});

test('blocks: phase out what got a counter (Ripples of Potential: Proliferate.RememberPut)', () => {
  let s = table([{ hand: ['Ripples of Potential'], battlefield: ['Grizzly Bears', 'Llanowar Elves', ...lands('Island', 2)] }, { battlefield: ['Runeclaw Bear'] }]);
  s.objs[find(s, 'Grizzly Bears')].counters.P1P1 = 1;
  s.objs[find(s, 'Runeclaw Bear')].counters.P1P1 = 1;
  s = act(s, 0, { type: 'cast', id: find(s, 'Ripples of Potential') });
  s = drain(passRound(s));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'phased');
  assert.equal(s.objs[find(s, 'Llanowar Elves')].zone, 'battlefield', 'no counter put on it');
  assert.equal(s.objs[find(s, 'Runeclaw Bear')].zone, 'battlefield', 'not yours');
});

test('blocks: switch power and toughness (613.4d, About Face), after counters', () => {
  let s = table([{ hand: ['About Face', 'About Face'], battlefield: ['Wall of Omens', ...lands('Mountain', 2)] }, {}]);
  const wall = find(s, 'Wall of Omens');
  s.objs[wall].counters.P1P1 = 1;
  s = act(s, 0, { type: 'cast', id: s.players[0].hand[0] });
  s = drain(passRound(s));
  assert.deepEqual([ch(s, s.objs[wall]).p, ch(s, s.objs[wall]).t], [5, 1], '0/4 +1/+1 → 1/5, switched');
  s = act(s, 0, { type: 'cast', id: s.players[0].hand[0] });
  s = drain(passRound(s));
  assert.deepEqual([ch(s, s.objs[wall]).p, ch(s, s.objs[wall]).t], [1, 5], 'two switches cancel out');
});

test('blocks: numbers of remembered players (Warlock Class: PlayerCountRemembered$LifeLostThisTurn), "not chosen during your last combat"', () => {
  const s = table([{ battlefield: ['Warlock Class'] }, {}, {}]);
  loseLife(s, 1, 3);
  loseLife(s, 2, 2);
  const sa = { ctrl: 0, src: find(s, 'Warlock Class'), remembered: ['p1', 'p2'] };
  assert.equal(amount(s, sa, 'PlayerCountRemembered$LifeLostThisTurn'), 5);
  assert.equal(amount(s, { ...sa, remembered: ['p2'] }, 'PlayerCountRemembered$CardsInHand'), 0);

  let e = table([{ battlefield: ["By Elspeth's Command"], library: lands('Plains', 5) }, {}, {}, {}], { step: 'main1' });
  const modes = g => g.decision?.ask.kind === 'mode' ? g.decision.ask.options.map(o => o.i) : null;
  while (!modes(e)) e = e.decision ? answerDefault(e) : pass(e);
  assert.deepEqual(modes(e), [0, 1, 2], 'first combat: any mode');
  e = answer(e, [2]);
  while (e.turn.n < 5) e = e.decision ? answerDefault(e) : pass(e);
  while (!modes(e)) e = e.decision ? answerDefault(e) : pass(e);
  assert.ok(!modes(e).includes(2), 'the token mode was chosen last combat');
});

test('blocks: manifest (701.40, Reality Shift): a face-down 2/2, turned up for its mana cost if a creature card', () => {
  let s = table([{ hand: ['Reality Shift'], battlefield: lands('Island', 2) }, { battlefield: ['Grizzly Bears', 'Forest'], library: ['Llanowar Elves', 'Island'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Reality Shift') });
  s = drain(passRound(s));
  const down = s.battlefield.find(id => s.objs[id].hidden);
  assert.ok(down != null && s.objs[down].ctrl === 1, 'its controller manifests');
  assert.deepEqual([ch(s, s.objs[down]).p, ch(s, s.objs[down]).t], [2, 2]);
  assert.ok(valid(s, down, 'Creature.faceDown+manifested', { ctrl: 1 }));
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'exile')].zone, 'exile');
  s = toStep(s, 1, 'main1');
  const up = legalActions(s, 1).find(a => a.type === 'turnUp');
  assert.ok(up, 'Llanowar Elves for {G}');
  s = act(s, 1, up);
  assert.equal(ch(s, s.objs[down]).name, 'Llanowar Elves');
});

test('blocks: a delayed trigger that happens at once (Mistrise Village: DelayedTrigger Static$): the next spell can\'t be countered', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Mistrise Village', 'Island', 'Forest', 'Forest'] }, {}]);
  s = act(s, 0, { type: 'activate', id: find(s, 'Mistrise Village'), ab: 'A1' });
  s = passRound(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  const bears = s.stack.at(-1);
  assert.equal(counter(s, bears), null, 'can\'t be countered');
  assert.equal(s.objs[bears].zone, 'stack');
});

test('blocks: flicker returns the card (400.7: the effect finds the card it moved; Ephemerate, Cloudshift, Momentary Blink, Conjurer\'s Closet)', () => {
  for (const card of ['Ephemerate', 'Cloudshift', 'Momentary Blink']) {
    let s = table([{ hand: [card], battlefield: ['Grizzly Bears', ...lands('Plains', 2)] }, {}]);
    s = act(s, 0, { type: 'cast', id: find(s, card) });
    s = drain(passRound(s));
    assert.ok(all(s, 'Grizzly Bears', 'battlefield').length === 1, `${card}: back on the battlefield`);
    assert.ok(!all(s, 'Grizzly Bears', 'exile').length, `${card}: not left in exile`);
  }
  let c = table([{ battlefield: ["Conjurer's Closet", 'Grizzly Bears'] }, {}], { step: 'main2' });
  while (c.turn.n < 2) c = c.decision ? answerDefault(c) : pass(c);
  assert.equal(all(c, 'Grizzly Bears', 'battlefield').length, 1, 'end step: exiled and returned');
  assert.ok(c.log.includes('Grizzly Bears: Exil → Schlachtfeld'));
});

test('blocks: a flickered commander comes back at the end step (the command zone question defaults to no), experience counters', () => {
  let s = table([{ hand: ['Flickerwisp'], battlefield: lands('Plains', 3), commander: 'Grizzly Bears' }, {}]);
  const cmd = move(s, find(s, 'Grizzly Bears', 'command'), 'battlefield', { ctrl: 0 }).id;
  s.objs[cmd].since = -1;
  s = act(s, 0, { type: 'cast', id: find(s, 'Flickerwisp') });
  s = passRound(s); // Flickerwisp resolves, its trigger asks for the target
  while (s.decision?.ask.target !== true) s = s.decision ? answerDefault(s) : passRound(s);
  s = answer(s, [cmd]);
  s = passRound(s);
  assert.equal(s.decision?.ask.kind, 'yesno', 'may go to the command zone');
  assert.equal(s.decision.ask.default, false, 'but it comes back');
  while (s.turn.n < 2) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Grizzly Bears', 'battlefield').length, 1);

  const k = table([{ battlefield: ['Katara, Waterbending Master'] }, {}]);
  k.players[0].counters = { Experience: 2 };
  assert.equal(amount(k, { ctrl: 0, src: find(k, 'Katara, Waterbending Master') }, 'Count$YourCountersExperience'), 2);
});

test('blocks: Spark Double copies, not legendary, with an extra +1/+1 counter (ReplacedNewCard)', () => {
  let s = table([{ hand: ['Spark Double'], battlefield: ['Grizzly Bears', ...lands('Island', 4)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Spark Double') });
  s = drain(passRound(s));
  const copies = all(s, 'Grizzly Bears', 'battlefield');
  assert.equal(copies.length, 2);
  const copy = copies.find(id => s.objs[id].card && s.cards[s.objs[id].card].def === 'spark double');
  assert.ok(copy != null, 'the copy is Spark Double');
  assert.equal(s.objs[copy].counters.P1P1, 1);
  assert.deepEqual([ch(s, s.objs[copy]).p, ch(s, s.objs[copy]).t], [3, 3]);
  assert.ok(!s.command.some(id => s.objs[id].def === 'spark double'), 'the effect is gone');
});

test('blocks: exert as it attacks (701.43, Ahn-Crop Champion): when you do, untap the others; it stays tapped next untap step', () => {
  let s = table([{ battlefield: ['Ahn-Crop Champion', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const champ = find(s, 'Ahn-Crop Champion'), bears = find(s, 'Grizzly Bears');
  s = answer(s, [{ id: champ, target: 'p1' }, { id: bears, target: 'p1' }]);
  assert.equal(s.decision?.ask.kind, 'yesno', 'exert?');
  s = answer(s, true);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.objs[bears].tapped, 'the other attacker untapped');
  assert.ok(valid(s, champ, 'Creature.exertedThisTurn', { ctrl: 0 }));
  while (s.turn.n < 3) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.objs[champ].tapped, 'exerted: no untap in its next untap step');
  while (s.turn.n < 5) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.objs[champ].tapped, 'only that one');
});

test('blocks: exert a land for mana that gives a creature spell haste (Arena of Glory: Mana.AddsKeywords)', () => {
  let s = table([{ hand: ['Gray Ogre'], battlefield: ['Arena of Glory', 'Mountain', 'Mountain'] }, {}]);
  const arena = find(s, 'Arena of Glory');
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'activate' && x.id === arena));
  s = act(s, 0, { type: 'cast', id: find(s, 'Gray Ogre') });
  s = passRound(s);
  const ogre = find(s, 'Gray Ogre', 'battlefield');
  assert.deepEqual(ch(s, s.objs[ogre]).keywords, ['Haste']);
  assert.ok(valid(s, arena, 'Land.exertedThisTurn', { ctrl: 0 }));
  while (s.turn.n < 3) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!ch(s, s.objs[ogre]).keywords.includes('Haste'), 'until end of turn');
  assert.ok(s.objs[arena].tapped, 'exerted');
});

test('blocks: splice onto Arcane (702.47, Desperate Ritual + Glacial Ray): the spliced card stays in hand, its effect and target are added', () => {
  let s = table([{ hand: ['Desperate Ritual', 'Glacial Ray'], battlefield: lands('Mountain', 4) }, { life: 20 }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Desperate Ritual') });
  assert.equal(s.decision.ask.prompt.startsWith('Spleißen'), true);
  s = answer(s, [find(s, 'Glacial Ray')]);
  while (s.decision) s = answer(s, s.decision.ask.options.includes('p1') ? ['p1'] : s.decision.ask.default);
  s = passRound(s);
  assert.equal(s.players[1].life, 18, 'Glacial Ray\'s 2 damage');
  assert.equal(s.players[0].pool.R, 3, 'and the ritual\'s mana');
  assert.equal(s.objs[find(s, 'Glacial Ray')].zone, 'hand', 'stays in hand');
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 4, '{1}{R} + {1}{R}');
});

test('blocks: a creature that can block an additional creature (509.1a, Palace Guard: CanBlockAny) divides its damage (510.1d)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Runeclaw Bear'] }, { battlefield: ['Palace Guard'] }], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const [bears, elves, rune] = ['Grizzly Bears', 'Llanowar Elves', 'Runeclaw Bear'].map(n => find(s, n)), guard = find(s, 'Palace Guard');
  s = answer(s, [bears, elves, rune].map(id => ({ id, target: 'p1' })));
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [bears, elves, rune].map(attacker => ({ id: guard, attacker })));
  while (s.decision?.ask.kind !== 'damage') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.recipients.map(Number).sort(), [bears, elves, rune].sort());
  s = answer(s, { [elves]: 1 });
  assert.equal(s.players[1].life, 40, 'all three blocked');
  assert.equal(s.objs[find(s, 'Llanowar Elves', 'graveyard')].zone, 'graveyard');
});

test('blocks: casualty (702.153a, Light \'Em Up): sacrificing a creature with enough power copies the spell', () => {
  let s = table([{ hand: ["Light 'Em Up"], battlefield: [...lands('Mountain', 2), 'Grizzly Bears', 'Llanowar Elves'] }, { battlefield: ['Hill Giant', 'Serra Angel'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, "Light 'Em Up") });
  const giant = find(s, 'Hill Giant'), angel = find(s, 'Serra Angel');
  while (s.decision) {
    const a = s.decision.ask;
    if (a.kind === 'yesno') { assert.match(a.prompt, /Verluste 2/); assert.equal(a.default, false); s = answer(s, true); }
    else s = answer(s, a.options?.includes(giant) ? [giant] : a.default);
  }
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'graveyard')].zone, 'graveyard', 'the only creature with power 2 or more (no question)');
  assert.equal(s.objs[find(s, 'Llanowar Elves')].zone, 'battlefield');
  while (s.decision || s.stack.length > 1) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? true : [angel]) : pass(s); // new target for the copy
  s = passRound(s);
  assert.equal(s.objs[giant].damage, 2, 'the original hits the giant');
  assert.equal(s.objs[find(s, 'Serra Angel')].damage, 2, 'the copy hits the angel');
});

test('blocks: attack keywords: battle cry (702.91a), training (702.149a), melee (702.121a), dethrone (702.105a)', () => {
  let s = table([{ battlefield: ['Goblin Wardriver', 'Grizzly Bears', 'Hopeful Initiate', 'Hill Giant', "Grenzo's Ruffians", "Marchesa's Emissary"] }, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const ids = ['Goblin Wardriver', 'Grizzly Bears', 'Hopeful Initiate', 'Hill Giant', "Grenzo's Ruffians", "Marchesa's Emissary"].map(n => find(s, n));
  s = answer(s, ids.map(id => ({ id, target: 'p1' })));
  s = drain(s);
  const [war, bears, init, giant, ruff, emis] = ids.map(id => ch(s, s.objs[id]));
  assert.equal(war.p, 2, 'battle cry: only the others');
  assert.equal(bears.p, 3);
  assert.equal(giant.p, 4);
  assert.deepEqual([init.p, init.t], [3, 3], 'training: a +1/+1 counter (Hill Giant is stronger), plus battle cry');
  assert.deepEqual([ruff.p, ruff.t], [4, 3], 'melee: +1/+1 for the one opponent attacked, plus battle cry');
  assert.equal(s.objs[ids[5]].counters.P1P1, 1, 'dethrone: everyone at 40 life, tied for most');
});

test('blocks: afflict (702.130a), afterlife (702.135a), ingest (702.115a), renown (702.112a)', () => {
  let s = table([{ battlefield: ['Khenra Eternal', 'Culling Drone', "Consul's Lieutenant"] }, { battlefield: ['Orzhov Enforcer'], library: ['Island', 'Forest'] }], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const [khenra, drone, consul] = ['Khenra Eternal', 'Culling Drone', "Consul's Lieutenant"].map(n => find(s, n));
  s = answer(s, [khenra, drone, consul].map(id => ({ id, target: 'p1' })));
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Orzhov Enforcer'), attacker: khenra }]);
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[1].life, 40 - 1 - 2 - 2, 'afflict 1, then the drone and the lieutenant');
  assert.equal(s.exile.filter(id => s.objs[id].owner === 1).length, 1, 'ingest');
  assert.equal(s.objs[consul].counters.P1P1, 1, 'renown 1');
  assert.equal(s.objs[consul].renowned, true);
  assert.equal(all(s, 'Spirit').length, 1, 'afterlife: the deathtouch blocker died');
});

test('blocks: entering keywords: job select (702.182a), exploit (702.110a), backup (702.165a), unleash (702.98a), devour (702.82a)', () => {
  let s = table([{ hand: ["Monk's Fist", 'Fell Stinger', 'Bola Slinger', 'Rakdos Cackler', 'Gluttonous Slime'], battlefield: [...lands('Swamp', 4), ...lands('Plains', 4), ...lands('Forest', 3), ...lands('Mountain', 2), 'Grizzly Bears', 'Llanowar Elves'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Monk's Fist") });
  s = drain(s);
  const hero = all(s, 'Hero')[0];
  assert.equal(s.objs[find(s, "Monk's Fist")].attachedTo, hero, 'the Hero token wears it');
  s = act(s, 0, { type: 'cast', id: find(s, 'Fell Stinger') });
  s = passRound(settle(s));
  while (s.decision) s = answer(s, s.decision.ask.kind === 'yesno' ? true : s.decision.ask.options.includes(hero) ? [hero] : s.decision.ask.default);
  s = drain(s);
  assert.equal(s.objs[hero], undefined, 'exploited the Hero');
  assert.equal(s.players[0].life, 38, 'Fell Stinger: target player (default: you) draws two and loses 2');
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Bola Slinger') });
  s = passRound(settle(s));
  while (s.decision) s = answer(s, s.decision.ask.options?.includes(bears) ? [bears] : s.decision.ask.default);
  s = drain(s);
  assert.equal(s.objs[bears].counters.P1P1, 1, 'backup 1 on another creature');
  assert.equal(ch(s, s.objs[bears]).grantedTriggers?.length, 1, 'and it gains the attack trigger until end of turn');
  s = act(s, 0, { type: 'cast', id: find(s, 'Rakdos Cackler') });
  s = passRound(settle(s));
  assert.match(s.decision.ask.prompt, /Entfesseln/);
  s = drain(answer(s, true));
  const cackler = find(s, 'Rakdos Cackler');
  assert.equal(s.objs[cackler].counters.P1P1, 1);
  s = act(s, 0, { type: 'cast', id: find(s, 'Gluttonous Slime') });
  s = passRound(settle(s));
  assert.match(s.decision.ask.prompt, /Verschlingen/);
  s = drain(answer(s, [cackler, find(s, 'Llanowar Elves')]));
  assert.equal(s.objs[find(s, 'Gluttonous Slime')].counters.P1P1, 2);
  assert.equal(s.objs[find(s, 'Gluttonous Slime')].devoured, 2);
});

test('blocks: an additional combat phase (500.8, Relentless Assault) has a beginning of combat step (Goblin Rabblemaster triggers twice)', () => {
  let s = table([{ hand: ['Relentless Assault'], battlefield: [...lands('Mountain', 4), 'Goblin Rabblemaster'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Relentless Assault') }));
  s = toStep(s, 0, 'main2');
  const goblins = () => all(s, 'Goblin').length;
  assert.equal(goblins(), 1, 'first combat');
  s = toStep(s, 0, 'end');
  assert.equal(goblins(), 2, 'the additional combat');
});

test('blocks: "the topmost land card in your library" (TopLibrary_Land), "controlled by the player to their left" (Grenzo\'s Rebuttal)', () => {
  let s = table([{ hand: ["Grenzo's Rebuttal"], battlefield: [...lands('Mountain', 6), 'Grizzly Bears'], library: ['Shock', 'Forest', 'Island'] }, { battlefield: ['Island', 'Ornithopter', 'Hill Giant'] }]);
  const forest = find(s, 'Forest');
  assert.equal(valid(s, forest, 'Land.TopLibrary_Land+YouCtrl', { ctrl: 0, src: forest, svars: {} }), true);
  assert.equal(valid(s, find(s, 'Island', 'library'), 'Land.TopLibrary_Land', { ctrl: 0, src: forest, svars: {} }), false);
  s = act(s, 0, { type: 'cast', id: find(s, "Grenzo's Rebuttal") });
  s = drain(s);
  for (const n of ['Ornithopter', 'Island']) assert.equal(s.objs[find(s, n, 'graveyard')].owner, 1, `${n}: chosen by P1 from P2's permanents`);
  assert.equal(s.objs[find(s, 'Hill Giant')].zone, 'battlefield', 'Ornithopter was the artifact and the creature');
  assert.equal(s.players[0].graveyard.filter(id => s.objs[id].def !== s.objs[find(s, "Grenzo's Rebuttal")]?.def).length, 2, 'P2 chose a creature and a land from P1\'s (no artifact there)');
});

test('blocks: counts and properties: starting life (903.7), commander casts (903.8), highest poison/graveyard, void, X in the cost, owner', () => {
  let s = table([{ hand: ['Fireball', 'Shock'], graveyard: ['Island', 'Island'], battlefield: ['Grizzly Bears'] }, { graveyard: ['Island', 'Island', 'Island'] }]);
  s.players[1].poison = 3;
  const sa = { ctrl: 0, src: null, svars: { A: 'PlayerCountOpponents$HighestCounters.Poison', B: 'PlayerCountPlayers$HighestCardsInGraveyard', C: 'Count$YourStartingLife/Plus.10', D: 'Count$Void.1.0' } };
  assert.deepEqual(['A', 'B', 'C', 'D'].map(k => amount(s, sa, k)), [3, 3, 50, 0]);
  assert.equal(valid(s, find(s, 'Fireball'), 'Card.hasXCost', sa), true);
  assert.equal(valid(s, find(s, 'Shock'), 'Card.hasXCost', sa), false);
  assert.equal(valid(s, find(s, 'Shock'), 'Card.YouDontOwn', { ...sa, ctrl: 1 }), true);
  destroy(s, find(s, 'Grizzly Bears'));
  assert.equal(amount(s, sa, 'D'), 1, 'void: a nonland permanent left the battlefield this turn');
});

test('blocks: searching a library triggers (701.23, Archivist of Oghma), a spell triggers twice (Veyran), "you put counters" (Terrasymbiosis)', () => {
  let s = table([{ battlefield: ['Archivist of Oghma', 'Veyran, Voice of Duality', 'Terrasymbiosis', ...lands('Mountain', 2)], hand: ['Shock'], library: lands('Island', 5) },
    { battlefield: ['Evolving Wilds'], library: ['Forest', 'Island'] }], { active: 1 });
  const activate = (s, seat, name) => act(s, seat, legalActions(s, seat).find(a => a.type === 'activate' && a.id === find(s, name) && !a.manual));
  s = settle(activate(s, 1, 'Evolving Wilds'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 41, 'an opponent searched: gain 1 life');
  assert.equal(s.players[0].hand.length, 2, 'and draw');
  while (s.turn.priority !== 0) s = pass(s);
  s = settle(act(s, 0, { type: 'cast', id: find(s, 'Shock') }));
  assert.equal(s.stack.length, 3, 'Shock and two magecraft triggers');
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(ch(s, s.objs[find(s, 'Veyran, Voice of Duality')]).p, 4);
});

test('blocks: "can\'t have hexproof" (Arcane Lighthouse), "pay life equal to the colors in your commanders\' identity" (War Room)', () => {
  let s = table([{ battlefield: ['Arcane Lighthouse', 'War Room', ...lands('Mountain', 4)], commander: 'Atarka, World Render' }, { battlefield: ['Gladecover Scout'] }]);
  const activate = (s, name) => act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, name)));
  s = passRound(settle(activate(s, 'Arcane Lighthouse')));
  assert.equal(ch(s, s.objs[find(s, 'Gladecover Scout')]).keywords.includes('Hexproof'), false);
  s = passRound(settle(activate(s, 'War Room')));
  assert.equal(s.players[0].life, 38, 'Atarka: red and green');
});

test('blocks: fuse (702.102, Wear // Tear): both halves from hand, both costs, both effects', () => {
  let s = table([{ hand: ['Wear // Tear'], battlefield: [...lands('Mountain', 2), 'Plains'] }, { battlefield: ['Ornithopter', 'Glorious Anthem'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Wear'), face: 0 });
  while (s.decision) s = answer(s, s.decision.ask.kind === 'yesno' ? true : s.decision.ask.default);
  s = drain(s);
  assert.equal(s.objs[find(s, 'Ornithopter', 'graveyard')].zone, 'graveyard');
  assert.equal(s.objs[find(s, 'Glorious Anthem', 'graveyard')].zone, 'graveyard');
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 3, '{1}{R} + {W}');
});

test('blocks: embalm (702.128a, Sacred Cat): exile it from the graveyard for a white Zombie token copy', () => {
  let s = table([{ graveyard: ['Sacred Cat'], battlefield: lands('Plains', 1) }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Sacred Cat'));
  s = drain(act(s, 0, a));
  const tok = s.battlefield.find(id => s.objs[id].token);
  const c = ch(s, s.objs[tok]);
  assert.equal(c.name, 'Sacred Cat');
  assert.deepEqual(c.colors, ['W']);
  assert.equal(c.subtypes.includes('Zombie') && c.subtypes.includes('Cat'), true);
  assert.equal(s.objs[find(s, 'Sacred Cat', 'exile')].zone, 'exile');
});

test('blocks: reconfigure (702.151, Lizard Blades): attach as a sorcery, not a creature while attached, unattach again', () => {
  let s = table([{ battlefield: ['Lizard Blades', 'Grizzly Bears', ...lands('Mountain', 4)] }, {}]);
  const blades = find(s, 'Lizard Blades'), bears = find(s, 'Grizzly Bears');
  const acts = () => legalActions(s, 0).filter(a => a.type === 'activate' && a.id === blades && !a.manual);
  assert.equal(acts().length, 1, 'only "attach" while unattached');
  s = drain(settle(act(s, 0, acts()[0])));
  assert.equal(s.objs[blades].attachedTo, bears);
  assert.equal(ch(s, s.objs[blades]).types.includes('Creature'), false, '702.151b');
  assert.equal(ch(s, s.objs[bears]).keywords.includes('Double Strike'), true);
  const un = acts().find(a => a.ab.endsWith('#unattach'));
  s = drain(settle(act(s, 0, un)));
  assert.equal(s.objs[blades].attachedTo, null);
  assert.equal(ch(s, s.objs[blades]).types.includes('Creature'), true);
});

test('blocks: prototype (718.3, Blitz Automaton): cast for the smaller cost with other color and size; normal again in another zone', () => {
  let s = table([{ hand: ['Blitz Automaton'], battlefield: lands('Mountain', 3) }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.alt === 'Prototype');
  assert.ok(a, 'offered as prototype');
  s = drain(settle(act(s, 0, a)));
  const o = s.objs[find(s, 'Blitz Automaton')], c = ch(s, o);
  assert.deepEqual([c.p, c.t, c.cmc, c.colors.join('')], [3, 2, 3, 'R']);
  assert.equal(c.keywords.includes('Haste'), true);
  const h = move(s, o.id, 'hand');
  assert.deepEqual([ch(s, h).p, ch(s, h).cmc], [6, 7], 'back to its normal characteristics');
});

test('blocks: harmonize (702.180, Roamer\'s Routine): from the graveyard, a tapped creature lowers the cost, then exiled', () => {
  let s = table([{ graveyard: ["Roamer's Routine"], battlefield: [...lands('Forest', 2), 'Hill Giant'], library: ['Forest', 'Island'] }, {}]);
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.alt === 'Harmonize');
  assert.ok(a, 'castable: Hill Giant pays 3 of the 4 generic');
  s = act(s, 0, a);
  assert.match(s.decision.ask.prompt, /Harmonisieren/);
  s = drain(settle(answer(s, [find(s, 'Hill Giant')])));
  assert.equal(s.objs[find(s, 'Hill Giant')].tapped, true);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Forest').length, 3, 'searched a Forest');
  assert.equal(s.objs[find(s, "Roamer's Routine", 'exile')].zone, 'exile');
});

test('blocks: bargain (702.166, Beseech the Mirror) and tiered (Restoration Magic)', () => {
  let s = table([{ hand: ['Beseech the Mirror', 'Restoration Magic'], battlefield: [...lands('Swamp', 4), 'Plains', 'Ornithopter'], library: ['Lightning Bolt', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Beseech the Mirror') });
  assert.match(s.decision.ask.prompt, /Verhandeln/);
  s = answer(s, true);
  while (s.decision) s = answer(s, s.decision.ask.options?.includes(find(s, 'Lightning Bolt')) ? [find(s, 'Lightning Bolt')] : s.decision.ask.options?.includes('p1') ? ['p1'] : s.decision.ask.default);
  assert.equal(s.objs[find(s, 'Ornithopter', 'graveyard')].zone, 'graveyard', 'sacrificed');
  s = drain(s);
  assert.equal(s.players[1].life, 37, 'bargained: cast the found Lightning Bolt for free');
  s = act(s, 0, { type: 'cast', id: find(s, 'Restoration Magic') });
  assert.equal(s.decision.ask.kind, 'mode');
  assert.equal(s.decision.ask.max, 1, 'tiered: one mode');
});

test('blocks: each player makes the generic choice, fallback if nothing is payable (Torment of Hailfire); "unless" subabilities (Springheart Nantuko)', () => {
  let s = table([{ hand: ['Torment of Hailfire'], battlefield: lands('Swamp', 3) }, { hand: ['Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Torment of Hailfire') });
  while (s.decision?.ask.kind === 'number' || s.decision?.seat === 0) s = answer(s, s.decision.ask.kind === 'number' ? 1 : s.decision.ask.default);
  while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? true : s.decision.ask.default) : pass(s);
  assert.equal(s.players[1].hand.length, 0, 'P2 discarded the Island');
  assert.equal(s.players[1].life, 40);
  assert.equal(s.players[2].life, 37, 'P3 had nothing to give: the fallback');

  s = table([{ hand: ['Springheart Nantuko', 'Forest'], battlefield: [...lands('Forest', 3), 'Grizzly Bears'] }, {}]);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Bestow'));
  s = drain(settle(s));
  s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
  while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? false : s.decision.ask.default) : pass(s);
  assert.equal(all(s, 'Insect').length, 1, 'not paid: an Insect');
  assert.equal(all(s, 'Grizzly Bears').length, 1, 'and no copy');
});

test('blocks: "exile it if it would leave the battlefield" (Whip of Erebos), opponents who drew (Cut a Deal)', () => {
  let s = table([{ battlefield: ['Whip of Erebos', ...lands('Swamp', 4)], graveyard: ['Grizzly Bears'] }, {}]);
  s = drain(settle(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Whip of Erebos')))));
  const bears = find(s, 'Grizzly Bears');
  assert.equal(s.objs[bears].zone, 'battlefield');
  destroy(s, bears);
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'exile')].zone, 'exile');

  s = table([{ hand: ['Cut a Deal'], battlefield: lands('Plains', 3), library: lands('Plains', 5) }, { library: ['Island'] }, { library: ['Island'] }]);
  s = drain(settle(act(s, 0, { type: 'cast', id: find(s, 'Cut a Deal') })));
  assert.deepEqual(s.players.map(p => p.hand.length), [2, 1, 1]);
});

test('blocks: "whenever a land\'s ability causes you to add mana of the chosen color, add one more" (Caged Sun, ManaAdded)', () => {
  let s = table([{ hand: ['Caged Sun'], battlefield: [...lands('Forest', 6), 'Mountain'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Caged Sun') });
  while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.prompt === 'Farbe wählen' ? [3] : s.decision.ask.default) : pass(s); // red
  assert.equal(s.objs[find(s, 'Caged Sun')].zone, 'battlefield');
  s = act(s, 0, { type: 'mana', id: find(s, 'Mountain') });
  assert.equal(s.players[0].pool.R, 2, 'Mountain: {R} plus one more');
});

test('blocks: "if no mana was spent to cast it" (Boromir: SpellCast ValidSA ManaSpent), harnessed (The Soul Stone)', () => {
  let s = table([{ hand: ['Ornithopter', 'Grizzly Bears'], battlefield: lands('Forest', 2) }, { battlefield: ['Boromir, Warden of the Tower'] }]);
  s = drain(settle(act(s, 0, { type: 'cast', id: find(s, 'Ornithopter') })));
  assert.equal(s.objs[find(s, 'Ornithopter', 'graveyard')].zone, 'graveyard', 'countered: no mana spent');
  s = drain(settle(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') })));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield');

  s = table([{ battlefield: ['The Soul Stone', ...lands('Swamp', 7), 'Llanowar Elves'], graveyard: ['Hill Giant'] }, {}]);
  s = drain(settle(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'The Soul Stone') && a.ab === 'A1'))));
  assert.equal(s.objs[find(s, 'The Soul Stone')].harnessed, true);
  s = toStep(s, 0, 'upkeep');
  s = drain(s);
  assert.equal(s.objs[find(s, 'Hill Giant')].zone, 'battlefield', 'its ∞ ability');
});

test('blocks: landfall "if it\'s your main phase" adds a combat whose beginning untaps (Moraug), +1/+0 per attack this turn', () => {
  let s = table([{ hand: ['Mountain'], battlefield: ['Moraug, Fury of Akoum', 'Grizzly Bears'] }, {}]);
  const bears = find(s, 'Grizzly Bears');
  s = settle(act(s, 0, { type: 'play', id: find(s, 'Mountain') }));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.added?.length, 1, 'an additional combat after this main phase');
  s.objs[bears].tapped = true;
  s = toStep(s, 0, 'attackers');
  assert.equal(s.objs[bears].tapped, false, 'untapped at the beginning of that combat');
  thisTurn(s).attacked = [[bears, 1], [bears, 1]];
  assert.equal(ch(s, s.objs[bears]).p, 4, 'attacked twice this turn: +2/+0');
});

test('blocks: each player puts a vow counter and sacrifices the rest; it can\'t attack you while it has one (Promise of Loyalty)', () => {
  let s = table([{ hand: ['Promise of Loyalty'], battlefield: [...lands('Plains', 5), 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Ornithopter', 'Llanowar Elves'] }, {}]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Promise of Loyalty') }));
  const kept = seat => s.battlefield.filter(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).types.includes('Creature'));
  assert.deepEqual([kept(0).length, kept(1).length], [1, 1], 'one creature each');
  const bird = kept(1)[0];
  assert.equal(s.objs[bird].counters.VOW, 1);
  assert.ok(cantAttack(s, bird, 'p0'), "can't attack the caster");
  assert.ok(!cantAttack(s, bird, 'p2'), 'can attack someone else');
  s.objs[bird].counters.VOW = 0;
  assert.ok(!cantAttack(s, bird, 'p0'), 'no vow counter: no restriction');
});

test('blocks: an opponent skips an extra turn (614.10, Trouble in Pairs), "attacks you with two or more creatures"', () => {
  let s = table([{ battlefield: ['Trouble in Pairs'], library: lands('Island', 5) }, { battlefield: ['Grizzly Bears', 'Ornithopter'], library: lands('Island', 5) }, { library: lands('Island', 5) }], { active: 1 });
  while (!(s.decision?.ask.kind === 'attackers')) s = s.decision ? answerDefault(s) : pass(s);
  const hand = s.players[0].hand.length;
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p0' }, { id: find(s, 'Ornithopter'), target: 'p0' }]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, hand + 1, 'two attackers: draw a card');
  s.extraTurns = [1];
  const turns = s.players[1].turns;
  s = toStep(s, 2, 'upkeep');
  assert.equal(s.players[1].turns, turns, 'the extra turn was skipped');
});

test('blocks: "spend only mana of the chosen color to activate this ability" (Throne of Eldraine)', () => {
  const can = forests => {
    const s = table([{ battlefield: ['Throne of Eldraine', ...lands('Forest', forests), ...lands('Island', 3)] }, {}]);
    s.objs[find(s, 'Throne of Eldraine')].chosen = { color: 'G' };
    return legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Throne of Eldraine') && a.ab === 'A1' && !a.manual); // A1: draw two cards
  };
  assert.equal(can(2), false, 'two green sources are not enough for {3}');
  assert.equal(can(3), true);
});

test('blocks: "change a target of target spell or ability to this" (115.7d, Spellskite)', () => {
  let s = table([{ battlefield: ['Spellskite', 'Grizzly Bears', 'Island'] }, { hand: ['Shock'], battlefield: ['Mountain'] }], { active: 1 });
  const bears = find(s, 'Grizzly Bears'), skite = find(s, 'Spellskite');
  s = act(s, 1, { type: 'cast', id: find(s, 'Shock') });
  while (s.decision) s = s.decision.ask.target ? answer(s, [bears]) : answerDefault(s);
  s = pass(s);
  assert.equal(s.turn.priority, 0);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === skite && !a.manual));
  const shock = s.stack.find(id => !s.objs[id].ability);
  while (s.decision) s = s.decision.ask.target ? answer(s, [shock]) : answerDefault(s);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[bears].damage || 0, 0, 'the bears were not hit');
  assert.equal(s.objs[skite].damage, 2, 'Spellskite took the shock');
});

test('blocks: mana kept until end of turn (Birgi), boast (702.142a) twice with Birgi', () => {
  let s = table([{ hand: ['Shock'], battlefield: ['Birgi, God of Storytelling // Harnfel, Horn of Bounty', 'Axgard Braggart', ...lands('Plains', 4), 'Mountain'] }, { library: lands('Island', 5) }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock') });
  while (s.decision) s = s.decision.ask.target ? answer(s, ['p1']) : answerDefault(s);
  s = settle(passRound(s));
  assert.equal(s.players[0].restricted.filter(r => r.c === 'R' && r.eot).length, 1, 'Birgi: {R}');
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[0].restricted.filter(r => r.eot).length, 1, 'kept as steps and phases end');
  const braggart = find(s, 'Axgard Braggart'), boast = s => legalActions(s, 0).find(a => a.type === 'activate' && a.id === braggart && !a.manual);
  assert.ok(!boast(s), 'only if it attacked this turn');
  thisTurn(s).attacked = [[braggart, 1]];
  for (let i = 0; i < 2; i++) {
    assert.ok(boast(s), `boast ${i + 1}`);
    s = act(s, 0, boast(s));
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.ok(!boast(s), 'twice with Birgi, not a third time');
  s = toStep(s, 1, 'upkeep');
  assert.equal(s.players[0].restricted.length, 0, 'gone at end of turn');
});

test('blocks: "becomes a copy …, except it has this ability" (707.9a: Thespian\'s Stage, Cryptoplasm)', () => {
  let s = table([{ battlefield: ["Thespian's Stage", ...lands('Mountain', 4)] }, { battlefield: ['Forest', 'Island'] }]);
  const stage = find(s, "Thespian's Stage"), copy = (s, land) => {
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === stage && !a.manual && !a.mana && a.ab !== 'A0'));
    while (s.decision) s = s.decision.ask.target ? answer(s, [find(s, land)]) : answerDefault(s);
    return settle(passRound(s));
  };
  s = copy(s, 'Forest');
  assert.equal(ch(s, s.objs[stage]).name, 'Forest');
  s.objs[stage].tapped = false;
  s = copy(s, 'Island');
  assert.equal(ch(s, s.objs[stage]).name, 'Island', 'it kept the ability');

  let c = table([{ battlefield: ['Cryptoplasm'], library: lands('Island', 5) }, { battlefield: ['Grizzly Bears', 'Hill Giant'], library: lands('Island', 5) }], { active: 1, step: 'end' });
  const plasm = find(c, 'Cryptoplasm');
  const upkeep = (c, target) => { // the trigger goes on the stack in our upkeep and asks for its target
    do c = c.decision ? answerDefault(c) : pass(c); while (!(c.decision?.ask.target && c.turn.active === 0));
    c = answer(c, [find(c, target)]);
    while (c.stack.length || c.decision) c = c.decision ? answerDefault(c) : pass(c);
    return c;
  };
  c = upkeep(c, 'Grizzly Bears');
  assert.equal(ch(c, c.objs[plasm]).name, 'Grizzly Bears');
  c = upkeep(c, 'Hill Giant');
  assert.equal(ch(c, c.objs[plasm]).name, 'Hill Giant', 'the copied trigger works again');
});

test('blocks: a random number, exile until a nonland card with a different name, cast it free, the rest on the bottom (Tibalt\'s Trickery)', () => {
  let s = table([{ hand: ["Tibalt's Trickery"], battlefield: lands('Mountain', 2) },
    { hand: ['Grizzly Bears'], battlefield: lands('Forest', 2), library: ['Island', 'Island', 'Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Mountain'] }], { active: 1 });
  s = settle(act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears', 'hand') }));
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, "Tibalt's Trickery") });
  while (s.decision) s = answerDefault(s);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const p1 = s.players[1], names = ids => ids.map(id => ch(s, s.objs[id]).name);
  const milled = names(p1.graveyard).filter(n => n === 'Island').length;
  assert.ok(milled >= 1 && milled <= 3, `milled ${milled}`);
  assert.ok(names(p1.graveyard).includes('Grizzly Bears'), 'countered');
  assert.ok(find(s, 'Hill Giant', 'battlefield'), 'the first nonland card with another name, cast for free');
  assert.deepEqual(names(p1.library).slice(0, 1), ['Mountain'], 'the exiled cards went to the bottom');
  assert.deepEqual(names(p1.library).slice(1).sort(), [...Array(3 - milled).fill('Island'), 'Forest', 'Grizzly Bears'].sort());
  assert.equal(s.exile.length, 0);
});

test('blocks: you control opponents while they search, the cards they find are exiled and you may play them (Opposition Agent)', () => {
  let s = table([{ hand: ['Demonic Tutor'], battlefield: lands('Swamp', 2), library: ['Grizzly Bears', 'Island', 'Island'] },
    { battlefield: ['Opposition Agent', ...lands('Mountain', 2)], library: lands('Island', 5) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Demonic Tutor') });
  while (s.stack.length && !s.decision) s = pass(s);
  assert.equal(s.decision?.seat, 1, 'the Agent\'s controller makes the search choices');
  s = answer(s, [find(s, 'Grizzly Bears', 'library')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const bears = find(s, 'Grizzly Bears', 'exile');
  assert.ok(bears, 'exiled instead of put into the hand');
  assert.equal(s.players[0].hand.length, 0);
  s = toStep(s, 1, 'main1');
  assert.ok(legalActions(s, 1).some(a => a.type === 'cast' && a.id === bears && !a.manual), 'P2 may cast it, with red mana');
});

test('blocks: city\'s blessing (702.131, Ascend), spectacle (702.137), mill as a cost (Millikin), "if it\'s the first combat" (Karlach)', () => {
  let s = table([{ battlefield: ['Wayward Swordtooth', ...lands('Forest', 8)] }, {}]);
  const tooth = find(s, 'Wayward Swordtooth');
  assert.ok(cantAttack(s, tooth, 'p1'), 'no blessing: can\'t attack');
  s = table([{ battlefield: ['Wayward Swordtooth', ...lands('Forest', 9)] }, { library: lands('Island', 3) }]);
  s = settle(passRound(s));
  assert.equal(s.players[0].blessing, true, 'ten permanents');
  assert.ok(!cantAttack(s, find(s, 'Wayward Swordtooth'), 'p1'));
  s = table([{ battlefield: lands('Mountain', 2), hand: ['Light Up the Stage'] }, {}]);
  const spectacle = s => legalActions(s, 0).some(a => a.type === 'cast' && a.alt === 'Spectacle' && !a.manual);
  assert.equal(spectacle(s), false, 'no opponent lost life this turn');
  loseLife(s, 1, 1);
  assert.equal(spectacle(s), true);

  let m = table([{ battlefield: ['Millikin'], library: ['Island'] }, {}]);
  const mill = legalActions(m, 0).find(a => a.type === 'activate' && a.id === find(m, 'Millikin') && !a.manual);
  assert.ok(mill, 'Millikin: {T}, mill a card: add {C}');
  m = settle(act(m, 0, mill));
  assert.equal(m.players[0].graveyard.length, 1);
  assert.equal(legalActions(m, 0).some(a => a.type === 'activate' && a.id === find(m, 'Millikin') && !a.manual), false, 'tapped (and the library is empty)');
});

test('blocks: opponents cast only at sorcery speed (Teferi), two additional combats (Full Throttle), "if you\'re the monarch" check, trigger LKI controller', () => {
  let s = table([{ battlefield: ['Teferi, Time Raveler', ...lands('Mountain', 6)], hand: ['Full Throttle'] }, { battlefield: ['Mountain'], hand: ['Shock'] }]);
  s.objs[find(s, 'Teferi, Time Raveler')].counters = { LOYALTY: 4 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Full Throttle') });
  while (s.decision) s = answerDefault(s);
  s = pass(s);
  assert.equal(s.turn.priority, 1);
  assert.ok(!legalActions(s, 1).some(a => a.type === 'cast' && a.id === find(s, 'Shock') && !a.manual), 'no instants for opponents');
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.turn.added?.[0]?.steps.filter(x => x === 'begincombat').length, 2, 'two additional combat phases');
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [] };
  s.players[0].monarch = true;
  assert.equal(defined(s, sa, 'You.isMonarch').length, 1);
  assert.deepEqual(defined(s, { ...sa, trig: { Card: [find(s, 'Mountain')] } }, 'TriggeredCardLKIController'), ['p0']);
});

test('blocks: no more than one creature can attack / block each combat (508.1c, 509.1b, Silent Arbiter)', () => {
  let s = table([{ battlefield: ['Silent Arbiter', 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Ornithopter', 'Llanowar Elves'], library: lands('Island', 3) }]);
  while (!(s.decision?.ask.kind === 'attackers')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.limit, 1);
  assert.throws(() => answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }, { id: find(s, 'Hill Giant'), target: 'p1' }]), /Höchstens 1/);
  s = answer(s, [{ id: find(s, 'Hill Giant'), target: 'p1' }]);
  while (!(s.decision?.ask.kind === 'blockers')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.limit, 1);
});

test('blocks: players with hexproof (Leyline of Sanctity) or protection from everything (Teferi\'s Protection), 2 life for {B} (K\'rrik)', () => {
  let s = table([{ battlefield: ['Leyline of Sanctity'] }, { battlefield: ['Mountain'], hand: ['Shock'] }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Shock') });
  assert.deepEqual(Object.values(s.objs[s.stack.at(-1)].targets).flat(), ['p1'], 'hexproof: not a target for opponents, the only one left is P2');

  let t = table([{ hand: ["Teferi's Protection"], battlefield: lands('Plains', 3) }, {}]);
  t = act(t, 0, { type: 'cast', id: find(t, "Teferi's Protection") });
  while (t.stack.length || t.decision) t = t.decision ? answerDefault(t) : pass(t);
  const bolt = { ctrl: 1, src: find(t, 'Plains'), svars: {}, remembered: [] };
  t.objs[bolt.src].ctrl = 1;
  dealDamage(t, bolt.src, 'p0', 3);
  assert.equal(t.players[0].life, 40, 'protection: damage prevented');

  let k = table([{ battlefield: ["K'rrik, Son of Yawgmoth"], hand: ['Dark Ritual'] }, {}]);
  assert.ok(legalActions(k, 0).some(a => a.type === 'cast' && a.id === find(k, 'Dark Ritual') && !a.manual), 'no black mana: pay 2 life');
  k = act(k, 0, { type: 'cast', id: find(k, 'Dark Ritual') });
  while (k.decision) k = answerDefault(k);
  assert.equal(k.players[0].life, 38);
});

test('blocks: an opponent searches only the top four cards (Aven Mindcensor)', () => {
  let s = table([{ hand: ['Demonic Tutor'], battlefield: lands('Swamp', 2), library: ['Island', 'Island', 'Forest', 'Island', 'Grizzly Bears', 'Hill Giant'] },
    { battlefield: ['Aven Mindcensor'], library: lands('Island', 5) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Demonic Tutor') });
  while (s.stack.length && !s.decision) s = pass(s);
  assert.equal(s.decision.ask.options.length, 4, 'only the top four');
  assert.ok(!s.decision.ask.options.includes(find(s, 'Grizzly Bears', 'library')));
});

test('blocks: Necromancy, Animate Dead: reanimate and attach, cast at instant speed it is sacrificed at end of turn (MayFlashSac)', () => {
  let a = table([{ hand: ['Animate Dead'], battlefield: lands('Swamp', 2) }, { graveyard: ['Grizzly Bears'] }]);
  a = act(a, 0, { type: 'cast', id: find(a, 'Animate Dead') });
  while (a.stack.length || a.decision) a = a.decision ? answerDefault(a) : pass(a);
  const bear = find(a, 'Grizzly Bears', 'battlefield');
  assert.equal(a.objs[find(a, 'Animate Dead')].attachedTo, bear, 'enchant creature card in a graveyard, then the returned creature');
  assert.equal(ch(a, a.objs[bear]).p, 1, '-1/-0');

  let s = table([{ hand: ['Necromancy'], battlefield: lands('Swamp', 3), library: lands('Island', 3) }, { graveyard: ['Grizzly Bears'], library: lands('Island', 3) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Necromancy') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const bears = find(s, 'Grizzly Bears', 'battlefield'), necro = find(s, 'Necromancy');
  assert.ok(bears, 'back from the graveyard');
  assert.equal(s.objs[bears].ctrl, 0);
  assert.equal(s.objs[necro].attachedTo, bears);
  destroy(s, necro);
  s = settle(passRound(s));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const onField = (s, n) => s.battlefield.some(id => ch(s, s.objs[id]).name === n);
  assert.ok(!onField(s, 'Grizzly Bears'), 'Necromancy left: sacrificed');

  let f = table([{ hand: ['Necromancy'], battlefield: lands('Swamp', 3), library: lands('Island', 3) }, { graveyard: ['Grizzly Bears'], library: lands('Island', 3) }], { active: 1 });
  f = pass(f);
  f = act(f, 0, legalActions(f, 0).find(a => a.type === 'cast' && a.id === find(f, 'Necromancy')) ?? (() => { throw new Error('not castable on another turn'); })());
  while (f.stack.length || f.decision) f = f.decision ? answerDefault(f) : pass(f);
  assert.ok(onField(f, 'Necromancy'));
  f = toStep(f, 0, 'upkeep');
  assert.ok(!onField(f, 'Necromancy'), 'cast at instant speed: sacrificed at end of turn');
});

test('blocks: X target creatures: X is offered only up to the number of legal targets (Curse of the Swine)', () => {
  let s = table([{ hand: ['Curse of the Swine'], battlefield: [...lands('Island', 8), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Curse of the Swine') });
  assert.equal(s.decision.ask.kind, 'number');
  assert.equal(s.decision.ask.default, 2, 'two creatures, not the six X the mana allows');
  s = answerDefault(s);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Boar', 'battlefield').length, 2);
  assert.ok(!all(s, 'Hill Giant', 'battlefield').length);
});

test('blocks: valid defaults and offers: multikicker up to the targets, affinity with a description, different controllers, different names', () => {
  let s = table([{ hand: ['Comet Storm'], battlefield: lands('Mountain', 12) }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Comet Storm') });
  assert.equal(s.decision.ask.max, 2, 'three targets: kicked at most twice (Comet Storm)');

  const j = table([{ hand: ['Junk Winder'], battlefield: lands('Island', 7) }, {}]);
  assert.ok(legalActions(j, 0).some(a => a.type === 'cast' && a.id === find(j, 'Junk Winder')), 'Affinity:Permanent.token:token');

  let r = table([{ hand: ['Run Away Together'], battlefield: [...lands('Island', 2), 'Grizzly Bears', 'Ornithopter'] }, { battlefield: ['Hill Giant'] }]);
  r = act(r, 0, { type: 'cast', id: find(r, 'Run Away Together') });
  const d = r.decision.ask.default;
  assert.equal(d.length, 2);
  assert.notEqual(r.objs[d[0]].ctrl, r.objs[d[1]].ctrl, 'creatures of different players');

  let g = table([{ hand: ['Gifts Ungiven'], battlefield: lands('Island', 4), library: ['Island', 'Island', 'Shock', 'Grizzly Bears', 'Shock'] }, {}]);
  g = act(g, 0, { type: 'cast', id: find(g, 'Gifts Ungiven') });
  while (!g.decision) g = pass(g);
  assert.equal(new Set(g.decision.ask.default.map(id => ch(g, g.objs[id]).name)).size, 3, 'three different names');
});

test('blocks: monocolored hybrid {2/B} costs and a minimum number of modes from a count (Beseech the Queen, Inscription of Abundance)', () => {
  const s = table([{ hand: ['Beseech the Queen', 'Inscription of Abundance'], battlefield: [...lands('Swamp', 3), ...lands('Forest', 2)] }, { battlefield: ['Hill Giant'] }]);
  const bq = find(s, 'Beseech the Queen');
  assert.equal(ch(s, s.objs[bq]).cmc, 6);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bq), 'three Swamps pay {2/B}{2/B}{2/B}');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Inscription of Abundance')), 'MinCharmNum$ X');
});

test('blocks: tapping another Gate is not offered with only the source itself; a chain copy ends with default answers (Heap Gate, Chain of Smog)', () => {
  const h = table([{ battlefield: ['Heap Gate', ...lands('Forest', 2)] }, {}]);
  const gate = find(h, 'Heap Gate');
  assert.ok(!legalActions(h, 0).some(a => a.type === 'activate' && a.id === gate && !a.mana), 'Heap Gate taps for {T}, no other Gate');

  let s = table([{ hand: ['Chain of Smog', ...lands('Island', 3)], battlefield: lands('Swamp', 2) }, { hand: lands('Island', 4) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Chain of Smog') });
  let steps = 0;
  while ((s.stack.length || s.decision) && steps++ < 50) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(steps < 50, 'the chain ends');
  assert.ok(s.players[1].hand.length <= 2, 'the target discarded');
});

test('blocks: creatures that convoked a spell (Venerated Loxodon, Ancient Imperiosaur)', () => {
  let s = table([{ hand: ['Venerated Loxodon'], battlefield: [...lands('Plains', 2), 'Grizzly Bears', 'Grizzly Bears', 'Ornithopter'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Venerated Loxodon') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const convoked = s.battlefield.filter(id => s.objs[id].tapped && ch(s, s.objs[id]).types.includes('Creature'));
  assert.equal(convoked.length, 3, 'three creatures paid {3}');
  for (const id of convoked) assert.equal(s.objs[id].counters?.P1P1, 1);

  let d = table([{ hand: ['Ancient Imperiosaur'], battlefield: [...lands('Forest', 5), 'Grizzly Bears', 'Grizzly Bears'] }, {}]);
  d = act(d, 0, { type: 'cast', id: find(d, 'Ancient Imperiosaur') });
  while (d.stack.length || d.decision) d = d.decision ? answerDefault(d) : pass(d);
  assert.equal(d.objs[find(d, 'Ancient Imperiosaur', 'battlefield')].counters?.P1P1, 4, 'two +1/+1 counters for each');
});

test('blocks: Restoration Angel flickers, Giver of Runes protects from colorless, Glissa removes up to three counters', () => {
  let s = table([{ hand: ['Restoration Angel'], battlefield: [...lands('Plains', 4), 'Grizzly Bears'] }, {}]);
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Restoration Angel') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const back = find(s, 'Grizzly Bears', 'battlefield');
  assert.notEqual(back, bears, 'a new object (400.7)');
  assert.equal(s.objs[back].ctrl, 0);

  let g = table([{ battlefield: ['Giver of Runes', 'Grizzly Bears'] }, {}]);
  g = act(g, 0, legalActions(g, 0).find(a => a.type === 'activate' && a.id === find(g, 'Giver of Runes')));
  while (!g.decision) g = pass(g);
  const opts = g.decision.ask.options;
  g = answer(g, [opts.find(o => o.label === 'farblos').i]);
  assert.ok(ch(g, g.objs[find(g, 'Grizzly Bears')]).keywords.includes('Protection from colorless'));

  let c = table([{ battlefield: ['Glissa Sunslayer'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  const victim = find(c, 'Grizzly Bears');
  c.objs[victim].counters = { P1P1: 5 };
  c.objs[find(c, 'Glissa Sunslayer')].since = -1;
  while (c.decision?.ask.kind !== 'attackers') c = c.decision ? answerDefault(c) : pass(c);
  c = answer(c, [{ id: find(c, 'Glissa Sunslayer'), target: 'p1' }]);
  while (c.decision?.ask.kind !== 'blockers') c = c.decision ? answerDefault(c) : pass(c);
  c = answer(c, []);
  while (c.decision?.ask.kind !== 'mode') c = c.decision ? answerDefault(c) : pass(c);
  c = answer(c, [2]);
  while (!c.decision?.ask.target) c = pass(c);
  c = answer(c, [victim]);
  while (c.decision?.ask.kind !== 'number') c = c.decision ? answerDefault(c) : pass(c);
  assert.equal(c.decision.ask.max, 3, 'up to three');
  c = answer(c, 2);
  assert.equal(c.objs[victim].counters.P1P1, 3);
});

test('blocks: outlast (702.107a), destroy what the source damaged (Steel Hellkite), a card with flash (Waterlogged Teachings)', () => {
  let s = table([{ battlefield: ['Abzan Falconer', 'Plains'] }, {}]);
  const falconer = find(s, 'Abzan Falconer');
  s.objs[falconer].since = -1;
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === falconer && !a.mana)));
  assert.equal(s.objs[falconer].counters.P1P1, 1);
  assert.ok(s.objs[falconer].tapped);
  assert.ok(ch(s, s.objs[falconer]).keywords.includes('Flying'), 'flying from its own static');

  let h = table([{ battlefield: ['Steel Hellkite', ...lands('Plains', 4)] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  const kite = find(h, 'Steel Hellkite');
  h.objs[kite].since = -1;
  while (h.decision?.ask.kind !== 'attackers') h = h.decision ? answerDefault(h) : pass(h);
  h = answer(h, [{ id: kite, target: 'p1' }]);
  h = toStep(h, 0, 'main2'); // flying: no blockers
  h = act(h, 0, legalActions(h, 0).find(a => a.type === 'activate' && a.id === kite && /Destroy|Zerstör/i.test(a.label)) ?? legalActions(h, 0).filter(a => a.type === 'activate' && a.id === kite)[1]);
  h = answer(h, 2);
  h = drain(h);
  const bears = h.battlefield.filter(id => ch(h, h.objs[id]).name === 'Grizzly Bears').map(id => h.objs[id].ctrl);
  assert.deepEqual(bears, [2], 'only the damaged player\'s two-drop');
  assert.ok(h.battlefield.some(id => ch(h, h.objs[id]).name === 'Hill Giant'));

  const w = table([{ hand: ['Waterlogged Teachings'] }, {}]);
  const sa = { ctrl: 0, src: null, svars: {} };
  assert.ok(valid(w, find(w, 'Waterlogged Teachings'), 'Instant,Card.hasKeywordFlash', sa));
  const t = table([{ hand: ['Restoration Angel', 'Grizzly Bears'] }, {}]);
  assert.ok(valid(t, find(t, 'Restoration Angel'), 'Card.hasKeywordFlash', sa));
  assert.ok(!valid(t, find(t, 'Grizzly Bears'), 'Card.hasKeywordFlash', sa));
});

test('blocks: one or more unblocked attackers trigger once: the attacker draws three and takes Coveted Jewel', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant'], library: lands('Island', 5) }, { battlefield: ['Coveted Jewel'], library: lands('Island', 5) }], { step: 'begincombat' });
  for (const n of ['Grizzly Bears', 'Hill Giant']) s.objs[find(s, n)].since = -1;
  const jewel = find(s, 'Coveted Jewel');
  s.objs[jewel].tapped = true;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, ['Grizzly Bears', 'Hill Giant'].map(n => ({ id: find(s, n), target: 'p1' })));
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[0].hand.length, 3, 'drew three once');
  const j = find(s, 'Coveted Jewel', 'battlefield');
  assert.equal(s.objs[j].ctrl, 0);
  assert.ok(!s.objs[j].tapped, 'untapped');
});

test('blocks: no more than two creatures can attack you (Crawlspace), a creature that can\'t be sacrificed (Alexios)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Crawlspace'] }, {}], { step: 'begincombat' });
  for (const id of s.battlefield) s.objs[id].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.caps, { p1: 2 });
  const ids = all(s, 'Grizzly Bears').concat(find(s, 'Hill Giant'));
  assert.throws(() => answer(s, ids.map(id => ({ id, target: 'p1' }))), /Zu viele Angreifer/);
  s = answer(s, ids.map((id, i) => ({ id, target: i < 2 ? 'p1' : 'p2' })));
  assert.equal(Object.keys(s.combat.attackers).length, 3, 'the third attacks another player');

  let e = table([{ hand: ['Diabolic Edict'], battlefield: lands('Swamp', 2) }, { battlefield: ['Alexios, Deimos of Kosmos', 'Grizzly Bears'] }]);
  e = act(e, 0, { type: 'cast', id: find(e, 'Diabolic Edict') });
  while (e.stack.length || e.decision) e = e.decision ? answerDefault(e) : pass(e);
  assert.ok(e.battlefield.some(id => ch(e, e.objs[id]).name === 'Alexios, Deimos of Kosmos'), 'not sacrificed');
  assert.ok(!e.battlefield.some(id => ch(e, e.objs[id]).name === 'Grizzly Bears'), 'the other creature was');
});

test('blocks: the legend rule doesn\'t apply (Sakashima of a Thousand Faces copies a legend and keeps that ability)', () => {
  let s = table([{ hand: ['Sakashima of a Thousand Faces'], battlefield: [...lands('Island', 4), 'Isamaru, Hound of Konda'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Sakashima of a Thousand Faces') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Isamaru, Hound of Konda', 'battlefield').length, 2, 'both stay');
});

test('blocks: excess damage to the creature\'s controller, only with trample (Ram Through, 120.4a)', () => {
  const run = attacker => {
    let s = table([{ hand: ['Ram Through'], battlefield: [...lands('Forest', 2), attacker] }, { battlefield: ['Grizzly Bears'] }]);
    s = act(s, 0, { type: 'cast', id: find(s, 'Ram Through') });
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = run('Colossal Dreadmaw');
  assert.equal(s.players[1].life, 36, '6 power, 2 to kill the Bears, 4 to the player');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
  s = run('Hill Giant');
  assert.equal(s.players[1].life, 40, 'no trample: no excess');
});

test('blocks: compleated: two fewer loyalty for each Phyrexian symbol paid with life; poison up to nine (Vraska, Betrayal\'s Sting)', () => {
  const run = swamps => {
    let s = table([{ hand: ["Vraska, Betrayal's Sting"], battlefield: lands('Swamp', swamps) }, {}]);
    s = act(s, 0, { type: 'cast', id: find(s, "Vraska, Betrayal's Sting") });
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = run(6);
  assert.equal(s.objs[find(s, "Vraska, Betrayal's Sting", 'battlefield')].counters.LOYALTY, 6, 'paid with mana');
  s = run(5);
  assert.equal(s.players[0].life, 38);
  const v = find(s, "Vraska, Betrayal's Sting", 'battlefield');
  assert.equal(s.objs[v].counters.LOYALTY, 4, 'paid {B/P} with 2 life');
  s.objs[v].counters.LOYALTY = 9;
  s.players[1].poison = 3;
  s = act(s, 0, legalActions(s, 0).filter(a => a.type === 'activate' && a.id === v).at(-1));
  while (s.stack.length || s.decision) s = s.decision ? answer(s, s.decision.ask.target ? ['p1'] : s.decision.ask.default) : pass(s);
  assert.equal(s.players[1].poison, 9);
});

test('blocks: the same mode more than once, each with its own targets (Fiery Confluence, Mystic Confluence, 700.2d)', () => {
  let s = table([{ hand: ['Fiery Confluence'], battlefield: lands('Mountain', 4) }, {}, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Fiery Confluence') });
  for (let k = 0; k < 3; k++) { assert.equal(s.decision.ask.kind, 'mode'); s = answer(s, [1]); }
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[1].life, s.players[2].life], [34, 34], 'two damage to each opponent, three times');

  let m = table([{ hand: ['Mystic Confluence'], battlefield: lands('Island', 5) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }]);
  m = act(m, 0, { type: 'cast', id: find(m, 'Mystic Confluence') });
  const bounce = m.decision.ask.options.find(o => /hand/i.test(o.label)).i, draw = m.decision.ask.options.find(o => /[Dd]raw/.test(o.label)).i;
  m = answer(m, [bounce]); m = answer(m, [bounce]); m = answer(m, [draw]);
  m = answer(m, [find(m, 'Grizzly Bears')]);
  m = answer(m, [find(m, 'Hill Giant')]);
  while (m.stack.length || m.decision) m = m.decision ? answerDefault(m) : pass(m);
  assert.equal(m.players[1].hand.length, 2, 'both creatures returned');
});

test('blocks: "whenever you activate an ability that isn\'t a mana ability" copies it (Rings of Brighthearth); ability properties', () => {
  let s = table([{ battlefield: ['Rings of Brighthearth', 'Prodigal Pyromancer', ...lands('Mountain', 2)] }, {}]);
  const pyro = find(s, 'Prodigal Pyromancer');
  s.objs[pyro].since = -1;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === pyro));
  while (s.decision?.ask.target) s = answer(s, ['p1']);
  const ab = s.stack[0];
  assert.ok(valid(s, ab, 'Card.hasTapCost', { ctrl: 0, svars: {} }) && !valid(s, ab, 'Card.Loyalty', { ctrl: 0, svars: {} }));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 38, 'the ability and its copy');
});

test('blocks: "prevent all damage that would be dealt to CARDNAME" (Cho-Manno) and only combat damage (Seraph of the Sword)', () => {
  let s = table([{ hand: ['Shock', 'Shock'], battlefield: lands('Mountain', 2) }, { battlefield: ['Cho-Manno, Revolutionary', 'Seraph of the Sword'] }]);
  for (const n of ['Cho-Manno, Revolutionary', 'Seraph of the Sword']) {
    s = act(s, 0, { type: 'cast', id: s.players[0].hand.find(id => ch(s, s.objs[id]).name === 'Shock') });
    while (s.decision?.ask.target) s = answer(s, [find(s, n)]);
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(s.objs[find(s, 'Cho-Manno, Revolutionary', 'battlefield')].damage, 0);
  assert.equal(s.objs[find(s, 'Seraph of the Sword', 'battlefield')].damage, 2, 'noncombat damage is dealt');
});

test('blocks: targetedBy: the other creatures of that player get -2/-0 (Public Execution)', () => {
  let s = table([{ hand: ['Public Execution'], battlefield: lands('Swamp', 6) }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Public Execution') });
  while (s.decision?.ask.target) s = answer(s, [find(s, 'Hill Giant')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears', 'battlefield')]).p, 0);
});

test('blocks: a mandatory cost in a triggered ability: Dark Depths without ice counters becomes Marit Lage', () => {
  let s = table([{ battlefield: ['Dark Depths', ...lands('Swamp', 3)] }, {}]);
  const dd = find(s, 'Dark Depths');
  s.objs[dd].counters = { ICE: 1 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === dd));
  while (s.stack.length || s.decision) { assert.notEqual(s.decision?.ask.kind, 'yesno', 'not asked'); s = s.decision ? answerDefault(s) : pass(s); }
  assert.ok(find(s, 'Dark Depths', 'graveyard'));
  assert.equal(ch(s, s.objs[find(s, 'Marit Lage', 'battlefield')]).p, 20);
});

test('blocks: the discarded card (Grab the Prize), an alternative cost was paid (Baleful Mastery)', () => {
  const grab = discardName => {
    let s = table([{ hand: ['Grab the Prize', discardName], battlefield: lands('Mountain', 2), library: lands('Island', 3) }, { library: lands('Island', 3) }]);
    s = act(s, 0, { type: 'cast', id: find(s, 'Grab the Prize') });
    while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[1].life;
  };
  assert.equal(grab('Shock'), 38, 'a nonland card: 2 damage');
  assert.equal(grab('Island'), 40);

  let b = table([{ hand: ['Baleful Mastery'], battlefield: lands('Swamp', 2) }, { battlefield: ['Hill Giant'], library: lands('Island', 3) }]);
  const opt = legalActions(b, 0).find(a => a.type === 'cast' && a.alt);
  assert.ok(opt, 'castable for {1}{B}');
  b = act(b, 0, opt);
  while (b.stack.length || b.decision) b = b.decision ? answerDefault(b) : pass(b);
  assert.ok(find(b, 'Hill Giant', 'exile'));
  assert.equal(b.players[1].hand.length, 1, 'the opponent draws');
});

test('blocks: targets with a property of their controller (Drown in the Loch), two counter kinds at once (Guide of Souls)', () => {
  let s = table([{ hand: ['Drown in the Loch'], battlefield: ['Island', 'Swamp'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'], graveyard: ['Island', 'Island', 'Island'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Drown in the Loch') });
  assert.deepEqual(s.objs[s.stack[0]].targets.DBDestroy, [find(s, 'Grizzly Bears')], 'the only choice: mana value 2 ≤ 3 cards, Hill Giant (4) is not');

  let g = table([{ battlefield: ['Guide of Souls', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  g.players[0].counters = { ENERGY: 3 };
  const bears = find(g, 'Grizzly Bears');
  g.objs[bears].since = -1;
  while (g.decision?.ask.kind !== 'attackers') g = g.decision ? answerDefault(g) : pass(g);
  g = answer(g, [{ id: bears, target: 'p1' }]);
  while (g.stack.length || g.decision) g = g.decision ? answerDefault(g) : pass(g);
  assert.deepEqual([g.objs[bears].counters.P1P1, g.objs[bears].counters.Flying], [2, 1]);
  assert.ok(ch(g, g.objs[bears]).keywords.includes('Flying'));
});

test('blocks: a copy with an added trigger: Phantasmal Image is sacrificed when it becomes a target', () => {
  let s = table([{ hand: ['Phantasmal Image'], battlefield: [...lands('Island', 2), 'Hill Giant'] }, { hand: ['Shock'], battlefield: lands('Mountain', 1) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Phantasmal Image') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const giants = all(s, 'Hill Giant', 'battlefield');
  assert.equal(giants.length, 2, 'a copy of Hill Giant');
  const image = giants.find(id => s.objs[id].def !== s.objs[giants[0]].def || id !== giants[0]) ?? giants[1];
  assert.ok(ch(s, s.objs[image]).subtypes.includes('Illusion'));
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Shock') });
  while (s.decision?.ask.target) s = answer(s, [image]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 1, 'sacrificed');
});

test('blocks: an extra turn with a delayed trigger: Final Fortune loses the game at that turn\'s end step', () => {
  let s = table([{ hand: ['Final Fortune'], battlefield: lands('Mountain', 2), library: lands('Mountain', 5) }, { library: lands('Island', 5) }, { library: lands('Island', 5) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Final Fortune') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const n = s.turn.n;
  while (s.turn.n === n) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.active, 0, 'the extra turn follows');
  assert.ok(!s.players[0].lost, 'not yet');
  while (!s.players[0].lost && s.turn.n === n + 1) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[0].lost, 'lost at the end step of the extra turn');
});

test('blocks: a permission with an added cost: Exploration Broodship casts a permanent from the graveyard by sacrificing a land', () => {
  let s = table([{ graveyard: ['Grizzly Bears', 'Shock'], battlefield: ['Exploration Broodship', ...lands('Forest', 3)] }, {}]);
  s.objs[find(s, 'Exploration Broodship')].counters = { CHARGE: 8 };
  const bears = find(s, 'Grizzly Bears');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bears), 'offered from the graveyard');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Shock')), 'permanent spells only');
  s = act(s, 0, { type: 'cast', id: bears });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Grizzly Bears', 'battlefield').length, 1);
  assert.equal(all(s, 'Forest', 'battlefield').length, 2, 'a land sacrificed');
  assert.equal(all(s, 'Forest', 'graveyard').length, 1);
});

test('blocks: "hexproof from that color" (702.11d, DefinedKW, Skrelv), an effect keeps the chosen color', () => {
  let s = table([{ battlefield: ['Skrelv, Defector Mite', 'Grizzly Bears', 'Hill Giant', ...lands('Plains', 2)] }, { hand: ['Doom Blade', 'Lightning Bolt'], battlefield: ['Drudge Skeletons', 'Ornithopter', ...lands('Swamp', 2), ...lands('Mountain', 1)] }]);
  const bears = find(s, 'Grizzly Bears');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Skrelv, Defector Mite'));
  s = act(s, 0, a);
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (!q) s = pass(s);
    else if (q.prompt === 'Farbe wählen') s = answer(s, [q.options.find(o => o.label === 'Schwarz').i]);
    else if (q.options?.includes(bears)) s = answer(s, [bears]);
    else s = answerDefault(s);
  }
  assert.ok(ch(s, s.objs[bears]).keywords.includes('Hexproof:Black'));
  assert.ok(ch(s, s.objs[bears]).keywords.includes('Toxic:1'));
  assert.equal(canBlock(s, s.objs[find(s, 'Drudge Skeletons')], s.objs[bears]), false, "can't be blocked by black creatures");
  assert.equal(canBlock(s, s.objs[find(s, 'Ornithopter')], s.objs[bears]), true);
  s = pass(s);
  assert.equal(s.turn.priority, 1);
  const targets = name => { const t = act(s, 1, { type: 'cast', id: find(t0, name) }); return t.decision?.ask.options; };
  const t0 = s;
  assert.ok(!targets('Doom Blade').includes(bears), 'black spells cannot target it');
  assert.ok(targets('Doom Blade').includes(find(s, 'Hill Giant')));
  assert.ok(targets('Lightning Bolt').includes(bears), 'red ones can');
});

test('blocks: "if you have 40 or more life" (LifeTotal), "damage dealt this way" (RememberAmount), even mana values (Void Winnower)', () => {
  let s = table([{ battlefield: ['Felidar Sovereign', 'Creeping Bloodsucker'], library: lands('Plains', 5) }, { library: lands('Island', 5) }, { library: lands('Island', 5) }], { active: 2 });
  s.players[0].life = 38;
  s = toStep(s, 0, 'draw');
  assert.equal(s.players[0].life, 40, 'two opponents: two damage, two life');
  assert.ok(!s.players[1].lost, 'the life check counts at the beginning of the upkeep only');
  s = table([{ battlefield: ['Felidar Sovereign'], library: lands('Plains', 5) }, { library: lands('Island', 5) }], { active: 1 });
  s.players[0].life = 40;
  while (!s.over && !s.players[1].lost) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[1].lost, 'you win the game');
  s = table([{ battlefield: ['Void Winnower'] }, { hand: ['Grizzly Bears', 'Lightning Bolt', 'Ornithopter'], battlefield: lands('Mountain', 2) }], { active: 1 });
  const cast = n => legalActions(s, 1).some(a => a.type === 'cast' && a.id === find(s, n));
  assert.deepEqual(['Grizzly Bears', 'Lightning Bolt', 'Ornithopter'].map(cast), [false, true, false], 'zero is even');
});

test('blocks: escaped (Uro), exiled from the battlefield (Soulherder), one counter of each kind (Gift of the Viper), hasManaAbility', () => {
  let s = table([{ hand: ["Uro, Titan of Nature's Wrath"], battlefield: [...lands('Forest', 2), ...lands('Island', 1)], library: lands('Forest', 5) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Uro, Titan of Nature's Wrath") });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, "Uro, Titan of Nature's Wrath", 'graveyard').length, 1, 'cast: sacrificed');
  s = table([{ graveyard: ["Uro, Titan of Nature's Wrath", ...lands('Island', 5)], battlefield: [...lands('Forest', 2), ...lands('Island', 2)], library: lands('Forest', 5) }, {}]);
  const esc = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, "Uro, Titan of Nature's Wrath"));
  s = act(s, 0, esc);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, "Uro, Titan of Nature's Wrath", 'battlefield').length, 1, 'escaped: stays');
  s = table([{ hand: ['Swords to Plowshares', 'Gift of the Viper'], battlefield: ['Soulherder', 'Hill Giant', 'Sol Ring', ...lands('Plains', 1), ...lands('Forest', 1)] }, { battlefield: ['Grizzly Bears'] }]);
  assert.equal(valid(s, find(s, 'Sol Ring'), 'Artifact.hasManaAbility', { ctrl: 0, src: find(s, 'Soulherder') }), true);
  assert.equal(valid(s, find(s, 'Soulherder'), 'Card.hasManaAbility', { ctrl: 0, src: find(s, 'Soulherder') }), false);
  s = act(s, 0, { type: 'cast', id: find(s, 'Swords to Plowshares') });
  while (s.decision?.ask.options?.includes(find(s, 'Grizzly Bears'))) s = answer(s, [find(s, 'Grizzly Bears')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Soulherder')].counters.P1P1, 1);
  s = act(s, 0, { type: 'cast', id: find(s, 'Gift of the Viper') });
  while (s.decision?.ask.options?.includes(find(s, 'Hill Giant'))) s = answer(s, [find(s, 'Hill Giant')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.objs[find(s, 'Hill Giant')].counters, { P1P1: 1, Reach: 1, Deathtouch: 1 });
  assert.ok(ch(s, s.objs[find(s, 'Hill Giant')]).keywords.includes('Deathtouch'));
});

test('blocks: earthbend (701.66a): a 0/0 land creature with haste and counters that returns tapped when it dies', () => {
  let s = table([{ hand: ['Badgermole Cub'], battlefield: lands('Forest', 3) }, { hand: ['Lightning Bolt'], battlefield: lands('Mountain', 1) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Badgermole Cub') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const land = all(s, 'Forest', 'battlefield').find(id => s.objs[id].counters?.P1P1 === 1);
  assert.ok(land != null, 'a Forest got a +1/+1 counter');
  const c = ch(s, s.objs[land]);
  assert.ok(c.types.includes('Creature') && c.types.includes('Land') && c.p === 1 && c.t === 1 && c.keywords.includes('Haste'));
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision?.ask.options?.includes(land)) s = answer(s, [land]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Forest', 'battlefield').length, 3, 'returned');
  const back = all(s, 'Forest', 'battlefield').find(id => s.objs[id].tapped && !s.objs[id].counters?.P1P1);
  assert.ok(back != null && !ch(s, s.objs[back]).types.includes('Creature'), 'tapped, a land again');
});

test('blocks: impending (702.176a): time counters, not a creature, one counter off at your end step', () => {
  let s = table([{ hand: ['Overlord of the Hauntwoods'], battlefield: lands('Forest', 3), library: lands('Forest', 5) }, { library: lands('Island', 5) }]);
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.alt === 'Impending');
  assert.ok(a, 'castable for its impending cost');
  s = act(s, 0, a);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const o = () => s.objs[find(s, 'Overlord of the Hauntwoods')];
  assert.equal(o().counters.TIME, 4);
  assert.ok(!ch(s, o()).types.includes('Creature') && ch(s, o()).types.includes('Enchantment'));
  assert.equal(all(s, 'Everywhere', 'battlefield').length, 1, 'its enter trigger still works');
  s = toStep(s, 1, 'upkeep');
  assert.equal(o().counters.TIME, 3);
});

test('blocks: an effect owned by another player (EffectOwner), "until an opponent becomes the monarch" (Palace Jailer)', () => {
  let s = table([{ hand: ['Palace Jailer'], battlefield: lands('Plains', 4) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Palace Jailer') });
  while (s.stack.length || s.decision) {
    if (s.decision?.ask.options?.includes(find(s, 'Hill Giant'))) s = answer(s, [find(s, 'Hill Giant')]);
    else s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.ok(s.players[0].monarch);
  assert.equal(all(s, 'Hill Giant', 'exile').length, 1);
  const eff = s.command.map(id => s.objs[id]).find(o => o.effect && o.triggers?.length);
  assert.equal(eff.ctrl, 1, 'the exiled creature\'s owner gets the effect');
  becomeMonarch(s, 2); // another opponent of the Jailer's controller takes it
  s = pass(s);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 1, 'returned');
});

test('blocks: "you can\'t lose the game and your opponents can\'t win the game" (Platinum Angel)', () => {
  let s = table([{ battlefield: ['Platinum Angel'] }, { hand: ['Lightning Bolt', 'Doom Blade'], battlefield: [...lands('Mountain', 1), ...lands('Swamp', 2)] }], { active: 1 });
  s.players[0].life = 2;
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision?.ask.options?.includes('p0')) s = answer(s, ['p0']);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, -1);
  assert.ok(!s.players[0].lost, 'still in the game');
  s = act(s, 1, { type: 'cast', id: find(s, 'Doom Blade') });
  while (s.decision?.ask.options?.includes(find(s, 'Platinum Angel'))) s = answer(s, [find(s, 'Platinum Angel')]);
  while (!s.over && (s.stack.length || s.decision)) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[0].lost, 'loses once the Angel is gone (704.5a)');
});

test('blocks: "has all activated abilities of creatures you control" (613.1f, Marvin)', () => {
  let s = table([{ battlefield: ['Marvin, Murderous Mimic', 'Prodigal Pyromancer'] }, {}]);
  const marvin = find(s, 'Marvin, Murderous Mimic');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === marvin);
  assert.ok(a && a.ab.startsWith('Gained'), 'Marvin can tap to deal damage');
  s = act(s, 0, a);
  while (s.decision?.ask.options?.includes('p1')) s = answer(s, ['p1']);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 39);
  assert.ok(s.objs[marvin].tapped);
});

test('blocks: entering permanents don\'t cause opponents\' abilities to trigger, but yours twice (Elesh Norn, Mother of Machines)', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Elesh Norn, Mother of Machines', 'Soul Warden', ...lands('Forest', 2)] }, { battlefield: ['Soul Warden'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 42, 'your Soul Warden triggers twice');
  assert.equal(s.players[1].life, 40, 'theirs does not trigger');
});

test('blocks: exiled face down, but you may look at it (WithMayLook) and play it (Siphon Insight)', () => {
  let s = table([{ hand: ['Siphon Insight'], battlefield: [...lands('Island', 2), ...lands('Swamp', 2)] }, { library: ['Grizzly Bears', 'Island', 'Island'] }]);
  const bears = s.players[1].library[0];
  s = act(s, 0, { type: 'cast', id: find(s, 'Siphon Insight') });
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.options?.includes('p1')) s = answer(s, ['p1']);
    else if (q?.options?.includes(bears)) s = answer(s, [bears]);
    else s = q ? answerDefault(s) : pass(s);
  }
  const ex = s.exile.find(id => s.objs[id].hidden);
  assert.ok(ex != null, 'one card exiled face down');
  assert.equal(view(s, 0).objs[ex].real?.name, 'Grizzly Bears', 'you may look at it');
  assert.equal(view(s).objs[ex].real, undefined, 'others may not');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === ex), 'and play it');
});

test('blocks: counter replacements by who puts them (ValidSource, Vorinclex, Monstrous Raider)', () => {
  let s = table([{ hand: ['Gift of the Viper'], battlefield: ['Vorinclex, Monstrous Raider', 'Hill Giant', ...lands('Forest', 1)] }, { hand: ['Gift of the Viper'], battlefield: ['Grizzly Bears', ...lands('Forest', 1)] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Gift of the Viper') });
  while (s.decision?.ask.options?.includes(find(s, 'Hill Giant'))) s = answer(s, [find(s, 'Hill Giant')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.objs[find(s, 'Hill Giant')].counters, { P1P1: 2, Reach: 2, Deathtouch: 2 }, 'you: twice that many');
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: s.players[1].hand[0] });
  while (s.decision?.ask.options?.includes(find(s, 'Grizzly Bears'))) s = answer(s, [find(s, 'Grizzly Bears')]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.objs[find(s, 'Grizzly Bears')].counters ?? {}, {}, 'an opponent: half, rounded down');
});

test('blocks: exile from hand face down, you may look (ChangeZone WithMayLook, Scroll Rack)', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Shock'], battlefield: ['Scroll Rack', ...lands('Island', 1)], library: ['Grizzly Bears', 'Hill Giant', 'Island'] }, {}]);
  const hand = [...s.players[0].hand];
  let order;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Scroll Rack')));
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.options?.includes(hand[0])) s = answer(s, hand);
    else if (q?.kind === 'order') { order = [...q.options].reverse().map(id => s.objs[id].hidden?.def ?? s.objs[id].def); s = answer(s, [...q.options].reverse()); } // 401.4: you choose the order
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(s.players[0].hand.map(id => s.objs[id].name ?? ch(s, s.objs[id]).name).sort(), ['Grizzly Bears', 'Hill Giant']);
  assert.deepEqual(s.players[0].library.slice(0, 2).map(id => s.objs[id].def), order, 'the exiled cards on top, first chosen on top (face down: by card)');
  assert.equal(order.length, 2);
});

test('blocks: "choose Mardu or Jeskai" (SetChosenMode), attack triggers twice (Panharmonicon ValidCause)', () => {
  let s = table([{ hand: ['Windcrag Siege'], battlefield: ['Hero of Bladehold', ...lands('Mountain', 2), ...lands('Plains', 1)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Windcrag Siege') });
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.options?.some(o => o.label === 'Mardu')) s = answer(s, [q.options.find(o => o.label === 'Mardu').i]);
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(s.objs[find(s, 'Windcrag Siege')].chosen?.mode, 'Mardu');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hero of Bladehold'), target: 'p1' }]);
  while (s.turn.step !== 'damage' && (s.stack.length || s.decision || s.turn.step === 'attackers')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Soldier', 'battlefield').length, 4, 'battle cry trigger and two tokens, twice');
});

test('blocks: mana that only carries a "when spent" trigger pays a ward cost (Lapis Orb, 106.6)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Lapis Orb of Dragonkind', ...lands('Island', 1), ...lands('Mountain', 1)] }, { battlefield: ['Hexbane Tortoise'] }], { step: 'main1' });
  const tortoise = find(s, 'Hexbane Tortoise');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision?.ask.target) s = answer(s, [tortoise]);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[tortoise], undefined, 'ward paid with the Orb and the Island, the bolt resolves');
});

test('blocks: an extra mana cost from a static counts when offering the spell (Alabaster Leech, 601.2f)', () => {
  let s = table([{ hand: ['Clever Lumimancer'], battlefield: ['Alabaster Leech', ...lands('Plains', 1), ...lands('Forest', 1)] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), '{W}{W} with one white source: not offered');
  s = table([{ hand: ['Clever Lumimancer'], battlefield: ['Alabaster Leech', ...lands('Plains', 2)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Clever Lumimancer', 'battlefield'));
});

test('blocks: tapping a permanent for mana makes three times as much, or {B} instead (Event ProduceMana, ReplaceMana)', () => {
  let s = table([{ hand: ['Centaur Courser'], battlefield: ['Nyxbloom Ancient', ...lands('Forest', 1)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Centaur Courser', 'battlefield'), 'one Forest pays {2}{G}');
  s = table([{ hand: ['Grizzly Bears', 'Walking Corpse'], battlefield: ['Contamination', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  assert.deepEqual(legalActions(s, 0).filter(a => a.type === 'cast').map(a => a.id), [find(s, 'Walking Corpse')], 'the Forests make {B}');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Walking Corpse', 'battlefield'));
});

test('blocks: "mill that many plus four", "proliferate twice instead" (Event Mill, Proliferate, ReplaceEffect Number/Num)', () => {
  let s = table([{ battlefield: ['The Water Crystal'] }, { library: lands('Island', 8) }]);
  mill(s, 1, 1);
  assert.equal(s.players[1].graveyard.length, 5, 'an opponent mills 1 + 4');
  s = table([{ hand: ['Steady Progress'], battlefield: ['Tekuthal, Inquiry Dominus', ...lands('Island', 3)], library: lands('Island', 2) }, {}], { step: 'main1' });
  addCounters(s, find(s, 'Tekuthal, Inquiry Dominus'), 'P1P1', 1);
  s = act(s, 0, { type: 'cast', id: find(s, 'Steady Progress') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Tekuthal, Inquiry Dominus')].counters.P1P1, 3, 'proliferated twice');
});

test('blocks: choose a source, prevent its next damage and redirect it to its controller (ChooseSource, Deflecting Palm)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: lands('Mountain', 1) }, { hand: ['Deflecting Palm'], battlefield: [...lands('Mountain', 1), ...lands('Plains', 1)] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision?.ask.target) s = answer(s, ['p1']);
  const bolt = s.stack[0]; // a new object on the stack (400.7)
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Deflecting Palm') });
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.options?.includes(bolt)) s = answer(s, [bolt]);
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(s.players[1].life, 40, 'the bolt is prevented');
  assert.equal(s.players[0].life, 37, 'that much damage to its controller');
});

test('blocks: "can\'t be blocked by more than one creature", "except by three or more" (MinMaxBlocker)', () => {
  let s = table([{ battlefield: ['Charging Rhino', 'Guile'] }, { battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }], { step: 'begincombat' });
  const [rhino, guile] = [find(s, 'Charging Rhino'), find(s, 'Guile')], [b1, b2, b3] = ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'].map(n => find(s, n));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: rhino, target: 'p1' }, { id: guile, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: b1, attacker: rhino }, { id: b2, attacker: rhino }]), /höchstens 1/);
  assert.throws(() => answer(s, [{ id: b1, attacker: guile }, { id: b2, attacker: guile }]), /mindestens 3/);
  s = answer(s, [{ id: b1, attacker: guile }, { id: b2, attacker: guile }, { id: b3, attacker: guile }]);
  assert.equal(s.combat.attackers[guile].blockers.length, 3);
});

test('blocks: a creature with defender attacks and deals damage equal to its toughness (CanAttackDefender, CombatDamageToughness)', () => {
  let s = table([{ battlefield: ['Arcades, the Strategist', 'Wall of Omens'] }, {}], { step: 'begincombat' });
  const wall = find(s, 'Wall of Omens');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.decision.ask.options.some(o => (o.id ?? o) === wall), 'the wall may attack');
  s = answer(s, [{ id: wall, target: 'p1' }]);
  while (s.turn.step !== 'end' && !s.turn.step.startsWith('main2')) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 36, '0/4: 4 damage');
});

test('blocks: each player gains control of the creatures they own (GainControlVariant, Homeward Path)', () => {
  let s = table([{ battlefield: ['Homeward Path'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[bears].owner = 0; // stolen earlier
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.ab === 'A1'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[bears].ctrl, 0);
});

test('blocks: spells cost colored mana less, generic untouched (ReduceCost Color, IgnoreGeneric: Morophon)', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Hill Giant'], battlefield: ['Morophon, the Boundless', ...lands('Island', 1)] }, {}], { step: 'main1' });
  s.objs[find(s, 'Morophon, the Boundless')].chosen = { type: 'Bear' };
  assert.deepEqual(legalActions(s, 0).filter(a => a.type === 'cast').map(a => a.id), [find(s, 'Grizzly Bears')], '{1}{G} costs {1}; Hill Giant is no Bear');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'));
});

test('blocks: each spell costs {1} more for each other spell its caster cast this turn (RaiseCost Relative, Damping Sphere)', () => {
  let s = table([{ hand: ['Shock', 'Lightning Bolt'], battlefield: lands('Mountain', 2) }, { battlefield: ['Damping Sphere'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock') });
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'the second spell costs {1}{R}: one Mountain left');
});

test('blocks: "as long as it\'s blocking a Goblin" (valid blockingValid, Sting)', () => {
  let s = table([{ battlefield: ['Goblin Piker'] }, { battlefield: ['Grizzly Bears', 'Sting, the Glinting Dagger'] }], { step: 'begincombat' });
  const [goblin, bears] = [find(s, 'Goblin Piker'), find(s, 'Grizzly Bears')];
  s.objs[find(s, 'Sting, the Glinting Dagger')].attachedTo = bears;
  assert.ok(!ch(s, s.objs[bears]).keywords.includes('First Strike'));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: goblin, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, attacker: goblin }]);
  assert.ok(ch(s, s.objs[bears]).keywords.includes('First Strike'));
});

test('blocks: "target creature that player controls", "two targets that share a creature type" (TargetsWithDefinedController, TargetsWithSameCreatureType)', () => {
  let s = table([{ battlefield: ['Grenzo, Havoc Raiser'] }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'begincombat' });
  const grenzo = find(s, 'Grenzo, Havoc Raiser');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: grenzo, target: 'p1' }]);
  for (let i = 0; i < 40 && s.turn.step !== 'end'; i++) {
    const q = s.decision?.ask;
    assert.ok(!q?.target, 'one possible target: no question');
    if (q?.kind === 'blockers') s = answer(s, []);
    else if (q?.options?.some(o => o.label?.startsWith('Goad'))) s = answer(s, [q.options.find(o => o.label.startsWith('Goad')).i]);
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.ok(s.log.includes('Grizzly Bears wird aufgestachelt'), 'only the damaged player\'s creature');
  s = table([{ battlefield: ['Secret Tunnel', 'Grizzly Bears', 'Hill Giant', 'Runeclaw Bear', ...lands('Island', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Secret Tunnel') && a.ab === 'A1'));
  assert.throws(() => answer(s, [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]), /Kreaturtyp/);
  s = answer(s, [find(s, 'Grizzly Bears'), find(s, 'Runeclaw Bear')]);
  assert.equal(s.stack.length, 1);
});

test('blocks: blitz: haste, sacrificed at the next end step, then draw a card (702.152a)', () => {
  let s = table([{ hand: ['Mayhem Patrol'], battlefield: lands('Mountain', 2), library: lands('Island', 3) }, {}], { step: 'main1' });
  const blitz = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Blitz');
  assert.ok(blitz, 'Blitz offered');
  s = act(s, 0, blitz);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const patrol = find(s, 'Mayhem Patrol', 'battlefield');
  assert.ok(ch(s, s.objs[patrol]).keywords.includes('Haste'));
  const hand = s.players[0].hand.length;
  for (let i = 0; i < 60 && s.turn.step !== 'cleanup' && s.turn.n === 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[0].graveyard.some(id => ch(s, s.objs[id]).name === 'Mayhem Patrol'), 'sacrificed');
  assert.equal(s.players[0].hand.length, hand + 1, 'drew a card');
});

test('blocks: mayhem: cast from the graveyard if you discarded it this turn (702.187b)', () => {
  let s = table([{ hand: ['Spider-Islanders'], battlefield: lands('Mountain', 2) }, {}], { step: 'main1' });
  const card = find(s, 'Spider-Islanders');
  discard(s, card);
  const id = find(s, 'Spider-Islanders', 'graveyard');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === id && a.alt === 'Mayhem'));
  s.objs[id].discarded = 0; // discarded in an earlier turn
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === id));
});

test('blocks: sneak: in your declare blockers step, return an unblocked attacker and cast this; it enters tapped and attacking (702.190)', () => {
  let s = table([{ hand: ['Foot Ninjas'], battlefield: ['Grizzly Bears', ...lands('Plains', 4)] }, {}], { step: 'begincombat' });
  const bears = find(s, 'Grizzly Bears');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'not before blockers');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p1' }]);
  while (s.turn.step !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  const sneak = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Sneak');
  assert.ok(sneak);
  s = act(s, 0, sneak);
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const ninjas = find(s, 'Foot Ninjas', 'battlefield');
  assert.ok(find(s, 'Grizzly Bears', 'hand'));
  assert.ok(s.objs[ninjas].tapped && s.combat.attackers[ninjas]?.target === 'p1', 'tapped and attacking the same player');
  while (s.turn.step !== 'main2') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 35);
});

test('blocks: waterbend: tap artifacts and creatures for generic mana of that cost (701.67)', () => {
  let s = table([{ hand: ['Benevolent River Spirit'], battlefield: ['Grizzly Bears', 'Ornithopter', ...lands('Island', 4)] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), '{U}{U} + waterbend {5}: 4 lands and 2 permanents are not enough');
  s = table([{ hand: ['Benevolent River Spirit'], battlefield: ['Grizzly Bears', 'Ornithopter', ...lands('Island', 5)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Benevolent River Spirit', 'battlefield'));
  assert.ok(s.objs[find(s, 'Grizzly Bears')].tapped && s.objs[find(s, 'Ornithopter')].tapped);
});

test('blocks: "when it dies, you may exile it; if you do, …" (cost ExileAnyGrave, Academy Rector)', () => {
  let s = table([{ battlefield: ['Academy Rector'], library: ['Glorious Anthem', 'Island'] }, {}], { step: 'main1' });
  destroy(s, find(s, 'Academy Rector'));
  s = drain(s);
  assert.ok(find(s, 'Academy Rector', 'exile'), 'exiled as the cost');
  assert.ok(find(s, 'Glorious Anthem', 'battlefield'));
});

test('blocks: rampage (702.23a) and support (701.41a)', () => {
  let s = table([{ battlefield: ['Gorilla Berserkers'] }, { battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }], { step: 'begincombat' });
  const gorilla = find(s, 'Gorilla Berserkers'), blockers = ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'].map(n => find(s, n));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: gorilla, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, blockers.map(id => ({ id, attacker: gorilla })));
  while (s.stack.length || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(ch(s, s.objs[gorilla]).p, 6, '2 + 2 × (3 − 1)');

  s = table([{ hand: ['Aerie Auxiliary'], battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', ...lands('Plains', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Aerie Auxiliary') });
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.target) s = answer(s, [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]);
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Aerie Auxiliary'].map(n => s.objs[find(s, n)].counters?.P1P1 || 0), [1, 1, 0, 0]);
});

test('blocks: manifest dread: one of the top two face down, the other into the graveyard (701.62a, Abhorrent Oculus)', () => {
  let s = table([{ library: lands('Island', 5) }, { battlefield: ['Abhorrent Oculus'], library: ['Island', 'Grizzly Bears', 'Forest', 'Island'] }], { step: 'main1' });
  for (let i = 0; i < 80 && !(s.turn.n === 3 && s.turn.step === 'draw'); i++) s = s.decision ? answerDefault(s) : pass(s);
  const down = s.battlefield.filter(id => s.objs[id].ctrl === 1 && s.objs[id].hidden);
  assert.equal(down.length, 1, 'a face-down 2/2');
  assert.deepEqual(s.players[1].graveyard.map(id => ch(s, s.objs[id]).name), ['Forest']);
});

test('blocks: "at the beginning of your second main phase" (PhaseCount, Defiant Survivor)', () => {
  let s = table([{ battlefield: ['Defiant Survivor'], library: ['Island', 'Grizzly Bears', 'Forest', 'Island'] }, { library: lands('Island', 5) }], { step: 'upkeep' });
  const sv = find(s, 'Defiant Survivor'); s.objs[sv].tapped = true;
  s = toStep(s, 0, 'main1');
  assert.equal(s.players[0].graveyard.length, 0, 'not in the first main phase');
  s = toStep(s, 0, 'main2');
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 0 && s.objs[id].hidden).length, 1, 'manifested dread');
  assert.equal(s.players[0].graveyard.length, 1);
});

test('blocks: cipher: encoded on a creature, a free copy on combat damage to a player (702.99, Last Thoughts)', () => {
  let s = table([{ hand: ['Last Thoughts'], battlefield: ['Grizzly Bears', ...lands('Island', 4)], library: lands('Island', 5) }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(s);
  assert.equal(s.players[0].hand.length, 1, 'drew a card');
  const lt = find(s, 'Last Thoughts', 'exile');
  assert.equal(s.objs[lt].encodedOn, bears);
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p1' }]);
  while (s.turn.step !== 'main2') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 38);
  assert.equal(s.players[0].hand.length, 2, 'the copy drew another card');
  assert.ok(find(s, 'Last Thoughts', 'exile'), 'still encoded');
});

test('blocks: graft: enters with counters, may move one onto another entering creature (702.58a, Simic Initiate)', () => {
  let s = table([{ hand: ['Simic Initiate', 'Grizzly Bears'], battlefield: lands('Forest', 3) }, {}], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && s.objs[a.id] && ch(s, s.objs[a.id]).name === 'Simic Initiate')));
  const si = find(s, 'Simic Initiate', 'battlefield');
  assert.equal(s.objs[si].counters.P1P1, 1);
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.ok(find(s, 'Simic Initiate', 'graveyard'), 'a 0/0 without its counter dies (704.5f)');
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'battlefield')].counters.P1P1, 1);
});

test('blocks: "sacrifice all creatures you control" as a cost (Sac<All/…>, Soulblast)', () => {
  let s = table([{ hand: ['Soulblast'], battlefield: ['Grizzly Bears', 'Grizzly Bears', ...lands('Mountain', 6)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision?.ask.target) s = answer(s, ['p1']);
  s = resolve(s);
  assert.equal(s.players[0].graveyard.filter(id => ch(s, s.objs[id]).name === 'Grizzly Bears').length, 2);
  assert.equal(s.players[1].life, 36, 'total power of the sacrificed creatures');
});

test('blocks: conspire: tap two creatures sharing a color, copy the spell (702.78a, Burn Trail)', () => {
  let s = table([{ hand: ['Burn Trail'], battlefield: ['Raging Goblin', 'Raging Goblin', 'Grizzly Bears', ...lands('Mountain', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q) console.log('Q', q.kind, q.prompt, JSON.stringify(q.options)?.slice(0, 200));
    s = !q ? pass(s) : q.kind === 'yesno' && /Verschwörung/.test(q.prompt) ? answer(s, true) : q.target ? answer(s, ['p1']) : answerDefault(s);
  }
  assert.equal(s.players[1].life, 34, 'the spell and its copy');
  assert.ok(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Raging Goblin').every(id => s.objs[id].tapped));
  assert.ok(!s.objs[find(s, 'Grizzly Bears')].tapped, 'a green creature does not share a color');
});

test('blocks: "whenever you attack a player": once for each player attacked (AttackersDeclaredOneTarget, Horizon Explorer)', () => {
  let s = table([{ battlefield: ['Horizon Explorer', 'Grizzly Bears', 'Grizzly Bears'] }, {}, {}], { step: 'begincombat' });
  const [b1, b2] = all(s, 'Grizzly Bears');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: b1, target: 'p1' }, { id: b2, target: 'p2' }]);
  s = resolve(s);
  assert.equal(all(s, 'Lander', 'battlefield').length, 2);
});

test('blocks: crimes: targeting an opponent or their stuff (700.13, Patrolling Peacemaker)', () => {
  let s = table([{ battlefield: ['Patrolling Peacemaker', 'Grizzly Bears'] }, { hand: ['Lightning Bolt', 'Lightning Bolt'], battlefield: ['Raging Goblin', 'Mountain', 'Mountain'] }], { active: 1, step: 'main1' });
  const pm = find(s, 'Patrolling Peacemaker'); s.objs[pm].counters.P1P1 = 2; // placed, not entered
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = resolve(answer(s, [find(s, 'Raging Goblin')]));
  assert.equal(s.objs[pm].counters.P1P1, 2, 'its own creature: no crime');
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = resolve(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.objs[pm].counters.P1P1, 3, 'proliferated');
});

test('blocks: "when you cast your next spell this turn" triggers once (OneOff, Ride the Avalanche)', () => {
  let s = table([{ hand: ['Ride the Avalanche', 'Grizzly Bears', 'Grizzly Bears'], battlefield: ['Raging Goblin', ...lands('Forest', 4), ...lands('Island', 2)] }, {}], { step: 'main1' });
  const gob = find(s, 'Raging Goblin'), cast = name => act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && ch(s, s.objs[a.id]).name === name));
  s = resolve(cast('Ride the Avalanche'));
  for (let i = 0; i < 2; i++) { s = cast('Grizzly Bears'); while (s.decision || s.stack.length) s = s.decision?.ask.target ? answer(s, [gob]) : s.decision ? answerDefault(s) : pass(s); }
  assert.equal(s.objs[gob].counters.P1P1, 2, 'only the first spell');
});

test('blocks: "untap a tapped creature you control" as a cost (untapYType, Halo Fountain)', () => {
  let s = table([{ battlefield: ['Halo Fountain', 'Grizzly Bears', ...lands('Plains', 2)] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), hf = find(s, 'Halo Fountain');
  const token = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === hf && a.ab === 'A0');
  assert.ok(!token(), 'no tapped creature');
  s.objs[bears].tapped = true;
  s = resolve(act(s, 0, token()));
  assert.ok(!s.objs[bears].tapped);
  assert.equal(all(s, 'Citizen', 'battlefield').length, 1);
});

test('blocks: "target creature blocks this creature this turn if able" (MustBlock, Burning-Tree Bloodscale)', () => {
  let s = table([{ battlefield: ['Burning-Tree Bloodscale', ...lands('Forest', 3)] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves'] }], { step: 'main1' });
  const bs = find(s, 'Burning-Tree Bloodscale'), bears = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === bs && a.ab === 'A1'));
  s = resolve(answer(s, [bears]));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bs, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.default, [{ id: bears, attacker: bs }]);
  assert.throws(() => answer(s, []), /Grizzly Bears muss/);
});

test('blocks: "shares a color with the most common color among all permanents" (SharesColorWith MostProminentColor, Barrin\'s Unmaking)', () => {
  let s = table([{ hand: ["Barrin's Unmaking", "Barrin's Unmaking"], battlefield: ['Grizzly Bears', 'Llanowar Elves', ...lands('Island', 4)] }, { battlefield: ['Raging Goblin'] }], { step: 'main1' });
  const cast = t => { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')); s = resolve(answer(s, [t])); };
  cast(find(s, 'Raging Goblin'));
  assert.ok(find(s, 'Raging Goblin', 'battlefield'), 'red is not the most common color');
  cast(find(s, 'Grizzly Bears'));
  assert.ok(find(s, 'Grizzly Bears', 'hand'));
});

test('blocks: "all other creatures with the same name" and "that card, if it is …" (Remembered.sameName, Targeted.Equipment: Bile Blight)', () => {
  let s = table([{ hand: ['Bile Blight'], battlefield: lands('Swamp', 2) }, { battlefield: ['Grizzly Bears', 'Grizzly Bears', 'Llanowar Elves'] }], { step: 'main1' });
  const [b1, b2] = all(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(answer(s, [b1]));
  assert.ok(!s.objs[b1] && !s.objs[b2], 'both Bears die');
  assert.ok(find(s, 'Llanowar Elves', 'battlefield'));
  assert.ok(valid(s, find(s, 'Llanowar Elves'), 'Creature.sameName', { src: find(s, 'Llanowar Elves'), ctrl: 1, remembered: [] }));
});

test('blocks: blight as a cost (701.68a, Boggart Mischief) and "deals N damage to you" as an unless cost (Blazing Salvo)', () => {
  let s = table([{ hand: ['Boggart Mischief'], battlefield: ['Grizzly Bears', ...lands('Swamp', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision || s.stack.length) s = s.decision?.ask.kind === 'yesno' ? answer(s, true) : s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.M1M1, 1);
  assert.equal(all(s, 'Goblin', 'battlefield').length, 2);

  s = table([{ hand: ['Blazing Salvo'], battlefield: ['Mountain'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision || s.stack.length) s = s.decision?.seat === 1 && s.decision.ask.kind === 'yesno' ? answer(s, true) : s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'its controller took the damage instead');
  assert.equal(s.players[1].life, 35);
});

test('blocks: "for each artifact you sacrificed this turn", "cards you discarded this turn" (SacrificedThisTurn, CardsDiscardedThisTurn)', () => {
  let s = table([{ hand: ['Island', 'Island'], battlefield: ['Ornithopter', 'Grizzly Bears', 'Sol Ring'] }, {}], { step: 'main1' });
  const n = expr => amount(s, { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: { X: expr }, remembered: [] }, 'X');
  sacrifice(s, find(s, 'Ornithopter'));
  sacrifice(s, find(s, 'Sol Ring'));
  assert.equal(n('PlayerCountPropertyYou$SacrificedThisTurn Artifact'), 2);
  assert.equal(n('PlayerCountPropertyYou$SacrificedThisTurn Creature'), 1, 'an artifact creature');
  discard(s, s.players[0].hand[0]);
  assert.equal(n('PlayerCountPropertyYou$CardsDiscardedThisTurn'), 1);
});

test('blocks: different mana values among cards, suspended cards (DifferentCardManaCost, valid suspended)', () => {
  let s = table([{ hand: ['Rift Bolt'], battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Sol Ring'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: { X: 'Count$Valid Permanent.YouCtrl$DifferentCardManaCost' }, remembered: [] };
  assert.equal(amount(s, sa, 'X'), 2);
  const rb = move(s, find(s, 'Rift Bolt'), 'exile');
  assert.ok(!valid(s, rb.id, 'Card.suspended', sa), 'no time counter');
  (rb.counters ||= {}).TIME = 1;
  assert.ok(valid(s, rb.id, 'Card.suspended', sa));
});

test('blocks: targets with total mana value 3 or less (MaxTotalTargetCMC, Patch Up)', () => {
  let s = table([{ hand: ['Patch Up'], graveyard: ['Grizzly Bears', 'Llanowar Elves', 'Raging Goblin'], battlefield: lands('Plains', 3) }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  const [bears, elves, gob] = ['Grizzly Bears', 'Llanowar Elves', 'Raging Goblin'].map(n => find(s, n));
  assert.throws(() => answer(s, [bears, elves, gob]), /Manawert 3/);
  s = resolve(answer(s, [bears, gob]));
  assert.ok(find(s, 'Grizzly Bears', 'battlefield') && find(s, 'Raging Goblin', 'battlefield'));
});

test('blocks: "if an Aura you controlled was attached to it" (EnchantedBy Aura.YouCtrl via last known information, Dawn Evangel)', () => {
  let s = table([{ battlefield: ['Dawn Evangel', 'Grizzly Bears', 'Rancor'], graveyard: ['Llanowar Elves'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[find(s, 'Rancor')].attachedTo = bears;
  destroy(s, bears);
  s = drain(s);
  assert.ok(find(s, 'Llanowar Elves', 'hand'), 'returned to hand');
});

test('blocks: a second target that must differ from the first is checked before offering (TargetUnique, Shuri, Wakandan Inventor)', () => {
  let s = table([{ battlefield: ['Shuri, Wakandan Inventor', 'Sol Ring', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  const shuri = find(s, 'Shuri, Wakandan Inventor');
  const copy = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === shuri && /copy/.test(a.label));
  assert.ok(!copy(), 'only one artifact');
  s = table([{ battlefield: ['Shuri, Wakandan Inventor', 'Sol Ring', 'Ornithopter', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  assert.ok(copy());
});

test('blocks: For Mirrodin! (702.163a, Barbed Batterfist) and ravenous (702.156a, Aberrant)', () => {
  let s = table([{ hand: ['Barbed Batterfist'], battlefield: lands('Mountain', 2) }, {}], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  const rebel = find(s, 'Rebel', 'battlefield');
  assert.equal(s.objs[find(s, 'Barbed Batterfist', 'battlefield')].attachedTo, rebel);

  s = table([{ hand: ['Aberrant'], battlefield: lands('Forest', 7) }, {}], { step: 'main1' });
  const hand = s.players[0].hand.length;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision?.ask.kind === 'number') s = answer(s, 5);
  s = resolve(s);
  assert.equal(s.objs[find(s, 'Aberrant', 'battlefield')].counters.P1P1, 5);
  assert.equal(s.players[0].hand.length, hand, 'drew a card (X ≥ 5)');
});

test('blocks: jump-start: cast from the graveyard by also discarding a card, then exiled (702.133a, Radical Idea)', () => {
  let s = table([{ hand: ['Forest'], graveyard: ['Radical Idea'], battlefield: lands('Island', 2), library: lands('Island', 3) }, {}], { step: 'main1' });
  const js = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Jump-start');
  assert.ok(js);
  s = resolve(act(s, 0, js));
  assert.ok(find(s, 'Forest', 'graveyard'), 'discarded');
  assert.ok(find(s, 'Radical Idea', 'exile'));
  assert.equal(s.players[0].hand.length, 1, 'drew a card');
});

test('blocks: reinforce: discard it to put +1/+1 counters on target creature (702.77a, Break Ties)', () => {
  let s = table([{ hand: ["Break Ties"], battlefield: ['Grizzly Bears', 'Plains'] }, {}], { step: 'main1' });
  const r = legalActions(s, 0).find(a => a.type === 'activate' && /Verstärken/.test(a.label));
  assert.ok(r);
  s = resolve(act(s, 0, r));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1);
  assert.ok(find(s, "Break Ties", 'graveyard'));
});

test('blocks: tribute: an opponent may put counters on it, else its "if tribute wasn\'t paid" trigger (702.104, Fanatic of Xenagos)', () => {
  const play = paid => {
    let s = table([{ hand: ['Fanatic of Xenagos'], battlefield: [...lands('Mountain', 2), 'Forest'] }, {}], { step: 'main1' });
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
    while (s.decision || s.stack.length) s = s.decision?.seat === 1 && /Tribut/.test(s.decision.ask.prompt) ? answer(s, paid) : s.decision ? answerDefault(s) : pass(s);
    return [s, find(s, 'Fanatic of Xenagos', 'battlefield')];
  };
  let [s, f] = play(true);
  assert.equal(s.objs[f].counters.P1P1, 1);
  assert.equal(ch(s, s.objs[f]).p, 4, 'no pump');
  [s, f] = play(false);
  assert.ok(!s.objs[f].counters.P1P1);
  assert.equal(ch(s, s.objs[f]).p, 4, '+1/+1 until end of turn');
  assert.ok(ch(s, s.objs[f]).keywords.includes('Haste'));
});

test('blocks: freerunning: only after an Assassin or your commander dealt combat damage to a player this turn (702.173a, Brotherhood Ambushers)', () => {
  let s = table([{ hand: ['Brotherhood Ambushers'], battlefield: ['Brotherhood Ambushers', ...lands('Swamp', 4)] }, {}], { step: 'main2' });
  const fr = () => legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Freerunning');
  assert.ok(!fr());
  (thisTurn(s).damage ||= []).push([find(s, 'Brotherhood Ambushers', 'battlefield'), 'p1', false, 3]);
  assert.ok(!fr(), 'not combat damage');
  thisTurn(s).damage.push([find(s, 'Brotherhood Ambushers', 'battlefield'), 'p1', true, 3]);
  assert.ok(fr());
});

test('blocks: "damage can\'t be prevented this turn" (615.12, CantPreventDamage: Stomp vs Cho-Manno)', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Bonecrusher Giant'], battlefield: lands('Mountain', 3) }, { battlefield: ['Cho-Manno, Revolutionary'] }], { step: 'main1' });
  const cho = find(s, 'Cho-Manno, Revolutionary');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && ch(s, s.objs[a.id]).name === 'Lightning Bolt'));
  s = resolve(answer(s, [cho]));
  assert.ok(s.objs[cho] && !s.objs[cho].damage, 'prevented');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.face === 1));
  s = resolve(answer(s, [cho]));
  assert.ok(!s.objs[cho], 'Stomp: not prevented, 2 damage kills the 2/2');
});

test('blocks: detain: can\'t attack or block until your next turn (701.35a, Azorius Arrester)', () => {
  let s = table([{ hand: ['Azorius Arrester'], battlefield: lands('Plains', 2) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.ok(cantAttack(s, bears), 'detained');
  s = toStep(s, 1, 'main1');
  assert.ok(cantAttack(s, bears), 'still in the opponent\'s turn');
  s = toStep(s, 0, 'upkeep');
  assert.ok(!cantAttack(s, bears), 'over at your next turn');
});

test('blocks: token-only subtypes in Valid expressions (Artifact.Blood, Bloodcrazed Socialite)', () => {
  let s = table([{ hand: ['Bloodcrazed Socialite'], battlefield: lands('Swamp', 4) }, {}], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  const blood = s.battlefield.find(id => s.objs[id].token);
  assert.ok(valid(s, blood, 'Artifact.Blood+YouCtrl', { ctrl: 0, src: blood, remembered: [] }));
});

test('blocks: valid RememberedPlayerOwn (owned by a remembered player)', () => {
  const s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), remembered: ['p1'] };
  assert.ok(valid(s, find(s, 'Llanowar Elves'), 'Permanent.RememberedPlayerOwn', sa));
  assert.ok(!valid(s, find(s, 'Grizzly Bears'), 'Permanent.RememberedPlayerOwn', sa));
});

test('blocks: "return this and another target creature" (ChangeZone ThisDefinedAndTgts, Coastal Wizard)', () => {
  let s = table([{ battlefield: ['Coastal Wizard'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const cw = find(s, 'Coastal Wizard');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === cw));
  s = resolve(s);
  assert.ok(find(s, 'Coastal Wizard', 'hand') && find(s, 'Grizzly Bears', 'hand'));
});

test('blocks: Emerge (702.119a: sacrifice a creature, cost reduced by its mana value; Adipose Offspring)', () => {
  let s = table([{ hand: ['Adipose Offspring'], battlefield: [...lands('Plains', 4), 'Grizzly Bears'] }, {}], { step: 'main1' });
  const em = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Emerge');
  assert.ok(em, '5W minus 2 fits in four Plains');
  s = act(s, 0, em);
  s = resolve(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Adipose Offspring', 'battlefield'));
  assert.equal(all(s, 'Alien').length + all(s, 'Alien Token').length, 2, 'X = the sacrificed creature\'s toughness');
});

test('blocks: Awaken (702.113a: target land becomes a 0/0 Elemental with haste and N +1/+1 counters; Coastal Discovery)', () => {
  let s = table([{ hand: ['Coastal Discovery'], battlefield: lands('Island', 6), library: ['Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  const aw = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Awaken');
  assert.ok(aw);
  s = act(s, 0, aw);
  s = resolve(s);
  const land = s.battlefield.find(id => s.objs[id].counters?.P1P1);
  const c = ch(s, s.objs[land]);
  assert.ok(c.types.includes('Creature') && c.types.includes('Land') && c.subtypes.includes('Elemental') && c.keywords.includes('Haste'));
  assert.equal(c.p, 4); assert.equal(c.t, 4);
  assert.equal(s.players[0].hand.length, 2, 'the spell itself still draws two');
});

test('blocks: optional additional cost (OptionalCost), collect evidence (701.59a): Analyze the Pollen', () => {
  let s = table([{ hand: ['Analyze the Pollen'], battlefield: ['Forest'], graveyard: ['Craterhoof Behemoth', 'Grizzly Bears'], library: ['Forest', 'Grizzly Bears', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  assert.match(s.decision.ask.prompt, /collect evidence 8/);
  s = answer(s, true);
  assert.deepEqual(s.decision.ask.default, [find(s, 'Craterhoof Behemoth', 'graveyard')], 'greedy: the biggest card covers 8');
  s = answerDefault(s);
  while (!s.decision && s.stack.length) s = pass(s);
  assert.ok(find(s, 'Craterhoof Behemoth', 'exile'));
  assert.ok(s.decision && s.decision.ask.options.includes(find(s, 'Grizzly Bears', 'library')), 'evidence collected: a creature or land card');
});

test('blocks: Defiler (OptionalCost of a permanent: pay 2 life, the white permanent spell costs {W} less)', () => {
  let s = table([{ hand: ['Savannah Lions'], battlefield: ['Defiler of Faith'] }, {}], { step: 'main1' });
  const cast = legalActions(s, 0).find(a => a.type === 'cast');
  assert.ok(cast, 'castable without any land: {W} paid with 2 life');
  s = act(s, 0, cast);
  if (s.decision?.ask.kind === 'yesno') s = answer(s, true);
  s = resolve(s);
  assert.ok(find(s, 'Savannah Lions', 'battlefield'));
  assert.equal(s.players[0].life, 38);
});

test('blocks: Count$Presence_Dragon (Draconic Roar: revealed a Dragon or controlled one)', () => {
  let s = table([{ hand: ['Draconic Roar', 'Shivan Dragon'], battlefield: lands('Mountain', 2) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Draconic Roar')));
  s = answer(s, true);
  s = resolve(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
  assert.equal(s.players[1].life, 37);
});

test('blocks: Champion (702.72a: exile another Goblin or sacrifice it; it returns when the champion leaves; Boggart Mob)', () => {
  let s = table([{ hand: ['Boggart Mob', 'Boggart Mob'], battlefield: [...lands('Swamp', 8), 'Goblin Guide'] }, {}], { step: 'main1' });
  const mobs = zone => all(s, 'Boggart Mob').filter(id => s.objs[id].zone === zone);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(s);
  assert.equal(mobs('battlefield').length, 1);
  assert.ok(find(s, 'Goblin Guide', 'exile'), 'the Goblin is exiled');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(s);
  assert.equal(mobs('exile').length, 1, 'the second Mob exiles the only other Goblin: the first Mob');
  assert.ok(find(s, 'Goblin Guide', 'battlefield'), 'the first Mob left, so its Goblin returns');
  destroy(s, mobs('battlefield')[0]);
  s = drain(s);
  assert.equal(mobs('battlefield').length, 1, 'the first Mob returns (a new object, 400.7) …');
  assert.ok(find(s, 'Goblin Guide', 'exile'), '… and champions the Goblin Guide again');
});

test('blocks: Count$OppGreatestLifeTotal in a Valid comparison (Galactus must attack an opponent with the most life)', () => {
  const s = table([{ battlefield: ['Galactus, Devourer of Worlds'] }, {}, {}], { step: 'main1' });
  s.players[2].life = 45;
  assert.equal(amount(s, { ctrl: 0, src: find(s, 'Galactus, Devourer of Worlds'), svars: {} }, 'Count$OppGreatestLifeTotal'), 45);
  assert.ok(valid(s, 'p2', 'Opponent.lifeEQX', { ctrl: 0, src: find(s, 'Galactus, Devourer of Worlds'), svars: { X: 'Count$OppGreatestLifeTotal' } }));
  assert.ok(!valid(s, 'p1', 'Opponent.lifeEQX', { ctrl: 0, src: find(s, 'Galactus, Devourer of Worlds'), svars: { X: 'Count$OppGreatestLifeTotal' } }));
});

test('blocks: Enlist (702.154a: tap a non-attacking creature, add its power; Argivian Cavalier)', () => {
  let s = table([{ battlefield: ['Argivian Cavalier', 'Craw Wurm', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  const cav = find(s, 'Argivian Cavalier'), wurm = find(s, 'Craw Wurm');
  s.objs[find(s, 'Grizzly Bears')].since = s.players[0].lastTurn; // summoning sick: not enlistable
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: cav, target: 'p1' }]);
  while (s.decision && s.decision.ask.kind !== 'choose') s = answerDefault(s);
  if (!s.decision) while (!s.decision && s.stack.length) s = pass(s);
  assert.equal(s.decision?.ask.kind, 'choose');
  assert.deepEqual(s.decision.ask.default, [wurm], 'the strongest creature that could attack');
  assert.deepEqual(s.decision.ask.options, [wurm], 'not the summoning-sick Bears');
  s = answerDefault(s);
  assert.ok(s.objs[wurm].tapped);
  assert.equal(ch(s, s.objs[cav]).p, 8);
});

test('blocks: TriggerObjectsAttackers$Amount (Amazing Alliance: gain life per legendary attacker)', () => {
  let s = table([{ battlefield: ['Amazing Alliance', 'Isamaru, Hound of Konda', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [find(s, 'Isamaru, Hound of Konda'), find(s, 'Grizzly Bears')].map(id => ({ id, target: 'p1' })));
  while (s.decision || s.stack.length) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 41, 'one legendary attacker');
});

test('blocks: TriggerRemembered$CardManaCost, defined:Discarded (Argentum Masticore: destroy up to the discarded card\'s mana value)', () => {
  let s = table([{ battlefield: ['Argentum Masticore'], hand: ['Grizzly Bears'], library: ['Island', 'Island'] }, { battlefield: ['Serra Angel', 'Llanowar Elves'] }], { step: 'untap' });
  while (s.turn.step !== 'draw') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Argentum Masticore', 'battlefield') && find(s, 'Grizzly Bears', 'graveyard'));
  assert.ok(find(s, 'Llanowar Elves', 'graveyard') && find(s, 'Serra Angel', 'battlefield'), 'only mana value 2 or less');
});

test('blocks: PlayerCountPropertyYou$OpponentsAttackedThisTurn (Fast Forward costs {1} less per opponent attacked)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Savannah Lions'] }, {}, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }, { id: find(s, 'Llanowar Elves'), target: 'p2' }, { id: find(s, 'Savannah Lions'), target: 'p2' }]);
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'PlayerCountPropertyYou$OpponentsAttackedThisTurn'), 2);
});

test('blocks: ChoosePlayer Random (Indoraptor: an opponent chosen at random takes damage)', () => {
  let s = table([{ battlefield: ['Indoraptor, the Perfect Hybrid', 'Prodigal Pyromancer'] }, {}, {}], { step: 'main1' });
  s.objs[find(s, 'Indoraptor, the Perfect Hybrid')].counters = { P1P1: 2 };
  dealDamage(s, find(s, 'Prodigal Pyromancer'), find(s, 'Indoraptor, the Perfect Hybrid'), 1);
  s = drain(s);
  assert.equal(s.players[1].life + s.players[2].life, 75, 'one opponent took 5, nobody was asked to pick');
});

test('blocks: cast copies are not cards (108.2: Eye of the Storm does not trigger on its own copies)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Eye of the Storm', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.stack.length && !s.decision, 'no endless loop');
  assert.ok(find(s, 'Lightning Bolt', 'exile'));
  assert.equal(s.players[1].life, 37, 'the copy was cast once');
});

test('blocks: SacrificeAll RememberSacrificed (Bringer of the Last Gift returns only creatures not sacrificed this way)', () => {
  let s = table([{ hand: ['Bringer of the Last Gift'], battlefield: [...lands('Swamp', 8), 'Grizzly Bears'], graveyard: ['Craw Wurm'] }, { battlefield: ['Llanowar Elves'], graveyard: ['Serra Angel'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(s);
  assert.ok(find(s, 'Craw Wurm', 'battlefield') && find(s, 'Serra Angel', 'battlefield'), 'returned from the graveyards');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Llanowar Elves', 'graveyard'), 'sacrificed this way: stay');
});

test('blocks: ReduceCost OnlyFirstSpell (Conduit of Ruin: only the first creature spell each turn costs {2} less)', () => {
  let s = table([{ hand: ['Craw Wurm', 'Grizzly Bears'], battlefield: [...lands('Forest', 5), 'Conduit of Ruin'] }, {}], { step: 'main1' });
  const castOf = name => legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, name));
  assert.ok(castOf('Craw Wurm'), '6 mana minus 2 fits in five Forests');
  s = act(s, 0, castOf('Grizzly Bears'));
  s = resolve(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 1, 'Grizzly Bears cost only {G}');
  assert.ok(!castOf('Craw Wurm'), 'the second creature spell pays full');
});

test('blocks: Count$CountersAddedThisTurn (Fairgrounds Trumpeter grows if a +1/+1 counter was put on your permanent)', () => {
  let s = table([{ battlefield: ['Fairgrounds Trumpeter', 'Grizzly Bears'] }, {}], { step: 'main2' });
  const tr = find(s, 'Fairgrounds Trumpeter');
  assert.equal(amount(s, { ctrl: 0, src: tr, svars: {} }, 'Count$CountersAddedThisTurn P1P1 Player Permanent.YouCtrl'), 0);
  addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 2);
  assert.equal(amount(s, { ctrl: 0, src: tr, svars: {} }, 'Count$CountersAddedThisTurn P1P1 Player Permanent.YouCtrl'), 2);
  assert.equal(amount(s, { ctrl: 0, src: tr, svars: {} }, 'Count$CountersAddedThisTurn P1P1 You Card.Self'), 0);
  s = toStep(s, 1, 'upkeep');
  assert.equal(s.objs[tr].counters?.P1P1, 1, 'end step trigger');
});

test('blocks: descended (700.11: a permanent card went to your graveyard this turn; Canonized in Blood)', () => {
  let s = table([{ battlefield: ['Canonized in Blood', 'Grizzly Bears'], hand: ['Lightning Bolt'] }, {}], { step: 'main2' });
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'Count$YouDescendedThisTurn'), 0);
  discard(s, find(s, 'Lightning Bolt'));
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'Count$YouDescendedThisTurn'), 0, 'an instant is no permanent card');
  destroy(s, find(s, 'Grizzly Bears'));
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'Count$YouDescendedThisTurn'), 1);
  assert.ok(valid(s, 'p0', 'You.descended', { ctrl: 0, svars: {} }) && !valid(s, 'p1', 'Player.descended', { ctrl: 0, svars: {} }));
});

test('blocks: cost XMin1 ("X can\'t be 0": Lair of the Hydra)', () => {
  let s = table([{ battlefield: ['Lair of the Hydra'] }, {}], { step: 'main1' });
  const lair = find(s, 'Lair of the Hydra');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === lair && a.ab === 'A1'), 'G alone pays no X of at least 1');
  s = table([{ battlefield: ['Lair of the Hydra', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  const act2 = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Lair of the Hydra') && a.ab === 'A1');
  assert.ok(act2);
  s = act(s, 0, act2);
  assert.equal(s.decision.ask.min, 1);
});

test('blocks: Read ahead (702.155: enter with a chosen chapter, earlier chapters don\'t trigger; Founding the Third Path)', () => {
  let s = table([{ hand: ['Founding the Third Path', 'Opt'], battlefield: lands('Island', 2), library: ['Island', 'Island', 'Island', 'Island', 'Island'] }, { library: ['Island', 'Island', 'Island', 'Island', 'Island'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Founding the Third Path')));
  while (!s.decision) s = pass(s);
  assert.equal(s.decision.ask.kind, 'number');
  assert.equal(s.decision.ask.max, 3);
  s = answer(s, 2);
  const before = s.log.length;
  s = resolve(s);
  const saga = find(s, 'Founding the Third Path', 'battlefield');
  assert.equal(s.objs[saga].counters.LORE, 2);
  assert.ok(find(s, 'Opt', 'hand'), 'chapter I (cast an instant for free) did not trigger');
  assert.equal(s.log.slice(before).filter(l => /Auslöser/.test(l)).length, 1, 'only chapter II');
});

const untilAsk = s => { while (!s.decision) s = pass(s); return s; };

test('blocks: scry replacement (Kenessos: scry N+1) and "whenever you scry or surveil" (Matoya draws)', () => {
  const lib = ['Forest', 'Mountain', 'Plains', 'Swamp', 'Wastes', 'Island'];
  let s = table([{ hand: ['Opt', 'Consider'], battlefield: ['Kenessos, Priest of Thassa', 'Matoya, Archon Elder', ...lands('Island', 2)], library: lib }, {}], { step: 'main1' });
  s = untilAsk(act(s, 0, { type: 'cast', id: find(s, 'Opt') }));
  assert.equal(s.decision.ask.options.length, 2, 'Opt scries 1, Kenessos makes it 2');
  s = resolve(s);
  assert.equal(s.players[0].hand.length, 3, 'Consider + Opt draw + Matoya draw');
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Consider') }));
  assert.equal(s.players[0].hand.length, 4, 'Consider draw + Matoya draw on surveil');
});

test('blocks: "whenever you put cards on the bottom while scrying" (The Temporal Anchor exiles that many; you may play them on your turn)', () => {
  let s = table([{ battlefield: ['The Temporal Anchor', 'Planetarium of Wan Shi Tong', ...lands('Island', 1)], library: ['Grizzly Bears', 'Forest', 'Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  s = untilAsk(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Planetarium of Wan Shi Tong'))));
  s = answer(s, s.decision.ask.options); // scry 2: both to the bottom
  s = resolve(s);
  assert.ok(find(s, 'Grizzly Bears', 'exile') && find(s, 'Forest', 'exile'), 'the two cards put on the bottom are exiled');
  assert.ok(legalActions(s, 0).some(a => a.type === 'play' && a.id === find(s, 'Forest', 'exile')), 'may play the exiled land on your turn');
});

test('blocks: Planetarium of Wan Shi Tong (after a scry, may cast the top card for free, once each turn)', () => {
  let s = table([{ hand: ['Opt'], battlefield: ['Planetarium of Wan Shi Tong', ...lands('Island', 2)], library: ['Grizzly Bears', 'Island', 'Hill Giant', 'Island', 'Island'] }, {}], { step: 'main1' }); // Opt draws the Island, the trigger then sees Hill Giant
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Planetarium of Wan Shi Tong'))));
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'), 'cast for free off the top');
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Opt') }));
  assert.ok(find(s, 'Hill Giant', 'library'), 'only once each turn');
});

test('blocks: statics off the battlefield (AffectedZone$ Stack: Abaddon grants cascade to spells; All: Leyline of Transformation types library cards for Leaf-Crowned Elder)', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Hill Giant'], battlefield: ['Abaddon the Despoiler', 'Forest', 'Forest', ...lands('Mountain', 4)], library: ['Island', 'Shock', 'Island', 'Island'] }, {}], { step: 'main1' });
  loseLife(s, 1, 3);
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = pass(s);
  assert.ok(s.log.includes('Auslöser: Grizzly Bears (Cascade)'), 'the keyword trigger is named in the log (and on the stack)');
  s = resolve(s);
  assert.ok(find(s, 'Shock', 'graveyard'), 'cascade into Shock (mana value 2 <= 3 life lost)');
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Hill Giant') }));
  assert.equal(s.exile.length, 0, 'Hill Giant (mana value 4) has no cascade');

  s = table([{ battlefield: ['Leyline of Transformation', 'Leaf-Crowned Elder'], library: ['Thassa, God of the Sea', 'Island', 'Island'] }, { library: lands('Island', 3) }], { step: 'main1' });
  s.objs[find(s, 'Leyline of Transformation')].chosen = { type: 'Treefolk' };
  assert.ok(ch(s, s.objs[find(s, 'Thassa, God of the Sea', 'library')]).subtypes.includes('Treefolk'), 'a creature card in the library has the chosen type');
  s = toStep(s, 0, 'draw');
  assert.ok(find(s, 'Thassa, God of the Sea', 'battlefield'), 'kinship: shares Treefolk only through the Leyline');
});

test('blocks: Play ForgetPlayed (Commander Spock: a card cast off the top is not drawn too); by hand, only what the text shows of the library', async () => {
  const { libraryShown } = await import('../web/core/manual.js');
  for (const [top, where] of [['Grizzly Bears', 'battlefield'], ['Hill Giant', 'hand']]) {
    let s = table([{ hand: ['Commander Spock'], battlefield: ['Forest', 'Plains'], library: [top, 'Island', 'Island'] }, {}], { step: 'main1' });
    move(s, find(s, 'Commander Spock'), 'battlefield');
    s = drain(s);
    assert.ok(find(s, top, where), `${top}: ${where}`);
    assert.equal(s.players[0].hand.length, where === 'hand' ? 1 : 0, 'drawn only if it stayed on top');
  }
  const s = table([{ library: ['Island', 'Island', 'Island', 'Island', 'Island'] }, {}]);
  assert.deepEqual(['Search your library for a card.', 'Reveal the top card of your library.', 'Look at the top three cards of your library.', 'Look at the top X cards of your library.', 'Draw a card.']
    .map(t => libraryShown(s, 0, t).length), [5, 1, 3, 0, 0]);
});

test('blocks: "Activated"/"Triggered" name abilities on the stack (Summary Dismissal counters all abilities)', () => {
  let s = table([{ hand: ['Summary Dismissal'], battlefield: ['Planetarium of Wan Shi Tong', ...lands('Island', 5)], library: lands('Island', 5) }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Planetarium of Wan Shi Tong')));
  const ab = s.stack.at(-1);
  assert.ok(valid(s, ab, 'Activated', { ctrl: 0, svars: {} }) && !valid(s, ab, 'Triggered', { ctrl: 0, svars: {} }));
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Summary Dismissal') }));
  assert.ok(!s.log.some(l => /Hellsicht/.test(l)), 'the scry ability was countered');
});

test('blocks: granted alternative costs (Underworld Breach: escape = mana cost + exile three others; Snapcaster Mage: flashback = mana cost)', () => {
  let s = table([{ graveyard: ['Lightning Bolt', 'Island', 'Island', 'Island'], battlefield: ['Underworld Breach', 'Mountain'] }, {}], { step: 'main1' });
  const esc = legalActions(s, 0).find(a => a.id === find(s, 'Lightning Bolt', 'graveyard') && a.alt === 'Escape');
  assert.ok(esc, 'escape offered from the graveyard');
  s = resolve(act(s, 0, esc));
  assert.equal(s.players[1].life, 37);
  assert.equal(s.exile.length, 3, 'the three other cards paid the escape cost');

  s = table([{ hand: ['Snapcaster Mage'], graveyard: ['Lightning Bolt'], battlefield: [...lands('Mountain', 2), ...lands('Island', 2)] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Snapcaster Mage') }));
  const fb = legalActions(s, 0).find(a => a.id === find(s, 'Lightning Bolt', 'graveyard') && a.alt === 'Flashback');
  assert.ok(fb, 'flashback offered');
  s = resolve(act(s, 0, fb));
  assert.equal(s.players[1].life, 37);
  assert.ok(find(s, 'Lightning Bolt', 'exile'), '702.34a: exiled afterwards');
});

test('blocks: keywords granted to spells count while casting (Chief Engineer: convoke) and on resolution (Cast Through Time: rebound)', () => {
  let s = table([{ hand: ['Solemn Simulacrum'], battlefield: ['Chief Engineer', 'Grizzly Bears', 'Llanowar Elves', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  const c = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Solemn Simulacrum'));
  assert.ok(c, 'four mana from two lands and two convoking creatures');
  s = resolve(act(s, 0, c));
  assert.ok(find(s, 'Solemn Simulacrum', 'battlefield'));
  s = table([{ hand: ['Lightning Bolt'], battlefield: ['Cast Through Time', 'Mountain'] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }));
  assert.ok(find(s, 'Lightning Bolt', 'exile'), '702.88a: exiled instead of the graveyard');
});

test('blocks: UnspentMana (500.4 exception: Omnath keeps green mana as steps end, other colors empty)', () => {
  let s = table([{ battlefield: ['Omnath, Locus of Mana'] }, {}], { step: 'main1' });
  s.players[0].pool = { ...s.players[0].pool, G: 3, R: 2 };
  s = toStep(s, 0, 'main2');
  assert.equal(s.players[0].pool.G, 3);
  assert.equal(s.players[0].pool.R, 0);
  assert.equal(ch(s, s.objs[find(s, 'Omnath, Locus of Mana')]).p, 4, '1/1 + green mana in your pool (Count$ManaPool)');
});

test('blocks: "whenever another creature enters, deal 2 damage to it" hits the permanent (TriggeredCardLKICopy on entering: Marauding Raptor)', () => {
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Marauding Raptor', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Hill Giant') }));
  assert.equal(s.objs[find(s, 'Hill Giant', 'battlefield')].damage, 2);
});

test('blocks: RememberPeeked (Planar Genesis: a land from the top four onto the battlefield tapped, the rest to the bottom)', () => {
  let s = table([{ hand: ['Planar Genesis'], battlefield: [...lands('Forest', 1), ...lands('Island', 1)], library: ['Grizzly Bears', 'Forest', 'Shock', 'Hill Giant', 'Swamp'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Planar Genesis') });
  s = untilAsk(s);
  assert.equal(s.decision.ask.options.length, 4, 'chooses among the four peeked cards');
  const forest = s.players[0].library[1];
  s = resolve(answer(s, [forest]));
  const forests = s.battlefield.map(id => s.objs[id]).filter(o => ch(s, o).name === 'Forest');
  assert.ok(forests.length === 2 && forests.every(o => o.tapped), 'the chosen land entered tapped');
  assert.equal(s.players[0].library[0], find(s, 'Swamp', 'library'), 'the rest went to the bottom');
  assert.equal(s.players[0].library.length, 4);
});

test('blocks: RememberedLKI$Valid (Winds of Abandon: the controller of the exiled creature fetches a basic land tapped)', () => {
  let s = table([{ hand: ['Winds of Abandon'], battlefield: lands('Plains', 2) }, { battlefield: ['Grizzly Bears'], library: ['Forest', 'Shock'] }], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Winds of Abandon') })); // the only target is chosen for you
  assert.ok(find(s, 'Grizzly Bears', 'exile'));
  const forest = s.objs[find(s, 'Forest', 'battlefield')];
  assert.equal(forest.ctrl, 1);
  assert.ok(forest.tapped);
});

test('blocks: ChooseType as a land enters (Multiversal Passage: chosen basic type, pay 2 life or it enters tapped)', () => {
  let s = table([{ hand: ['Multiversal Passage'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'play'));
  assert.equal(s.decision.ask.kind, 'mode');
  s = answer(s, [s.decision.ask.options.findIndex(o => o.label === 'Island')]);
  while (s.decision && s.decision.ask.kind !== 'yesno') s = answerDefault(s);
  s = settle(answer(s, true));
  const o = s.objs[find(s, 'Multiversal Passage', 'battlefield')];
  assert.ok(ch(s, o).subtypes.includes('Island'));
  assert.equal(s.players[0].life, 38);
  assert.ok(!o.tapped);
});

test('blocks: DigUntil Tapped and XMax (Open the Way: X at most the number of players, lands enter tapped)', () => {
  let s = table([{ hand: ['Open the Way'], battlefield: lands('Forest', 6), library: ['Grizzly Bears', 'Mountain', 'Shock', 'Island', 'Swamp'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Open the Way') });
  assert.equal(s.decision.ask.max, 2, 'two players');
  s = resolve(answer(s, 2));
  for (const n of ['Mountain', 'Island']) assert.ok(s.objs[find(s, n, 'battlefield')].tapped);
  assert.ok(find(s, 'Swamp', 'library'));
  assert.deepEqual(s.players[0].library.slice(1).map(id => ch(s, s.objs[id]).name).sort(), ['Grizzly Bears', 'Shock']);
});

test('blocks: Count$NonCombatDamageThisTurn (Temple of Power: red sources you control, any target)', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Shock'], battlefield: ['Ojer Axonil, Deepest Might', ...lands('Mountain', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const count = s => amount(s, { src: find(s, 'Ojer Axonil, Deepest Might'), ctrl: 0 }, 'Count$NonCombatDamageThisTurn Card.Red+YouCtrl Any');
  s = resolve(answer(act(s, 0, { type: 'cast', id: find(s, 'Shock') }), [find(s, 'Grizzly Bears')]));
  assert.equal(count(s), 2);
  s = resolve(answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p1']));
  assert.equal(count(s), 6, 'Ojer turns 3 into its power 4 against an opponent');
  assert.equal(s.players[1].life, 36);
});

test('blocks: WithTotalCMC (Lively Dirge: up to two creatures with total mana value 4 or less)', () => {
  let s = table([{ hand: ['Lively Dirge'], battlefield: lands('Swamp', 4), graveyard: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lively Dirge') });
  s = answer(s, [s.decision.ask.options.findIndex(o => /graveyard to the battlefield/.test(o.label))]);
  s = untilAsk(s);
  assert.equal(s.decision.ask.kind, 'choose');
  assert.throws(() => answer(s, [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]), /Manawert 4/);
  s = resolve(answer(s, [find(s, 'Grizzly Bears'), find(s, 'Llanowar Elves')]));
  for (const n of ['Grizzly Bears', 'Llanowar Elves']) assert.ok(find(s, n, 'battlefield'));
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
});

test('blocks: TopLibrary_ with a dotted property (Improvising Aerialist: the top creature card without flying)', () => {
  const s = table([{ battlefield: ['Improvising Aerialist'], library: ['Forest', 'Serra Angel', 'Grizzly Bears', 'Hill Giant'] }, {}]);
  const ok = n => valid(s, find(s, n, 'library'), 'Creature.YouOwn+TopLibrary_Creature.withoutFlying', { ctrl: 0, src: find(s, 'Improvising Aerialist') });
  assert.deepEqual(['Serra Angel', 'Grizzly Bears', 'Hill Giant'].map(ok), [false, true, false]);
});

test('blocks: MayPlayDontGrantZonePermissions (Darksteel Monolith: {0} once each turn from hand; Dracogenesis: Dragons free, commander tax stays, not from the graveyard)', () => {
  let s = table([{ hand: ['Sol Ring', 'Mind Stone'], battlefield: ['Darksteel Monolith'] }, {}], { step: 'main1' });
  const free = s => legalActions(s, 0).filter(a => a.alt === 'MayPlay').map(a => a.label);
  assert.deepEqual(free(s).sort(), ['Mind Stone wirken (alternative Kosten)', 'Sol Ring wirken (alternative Kosten)']);
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.alt === 'MayPlay' && a.id === find(s, 'Sol Ring'))));
  assert.ok(find(s, 'Sol Ring', 'battlefield'));
  assert.deepEqual(free(s), [], 'once each turn');

  let d = table([{ commander: 'Shivan Dragon', graveyard: ['Thundermaw Hellkite'], battlefield: ['Dracogenesis', ...lands('Mountain', 2)] }, {}], { step: 'main1' });
  d.cards[d.objs[find(d, 'Shivan Dragon', 'command')].card].tax = 1;
  assert.ok(!legalActions(d, 0).some(a => a.id === find(d, 'Thundermaw Hellkite', 'graveyard')), 'no permission to cast from the graveyard');
  d = resolve(act(d, 0, legalActions(d, 0).find(a => a.alt === 'MayPlay' && a.id === find(d, 'Shivan Dragon', 'command'))));
  assert.ok(find(d, 'Shivan Dragon', 'battlefield'));
  assert.equal(d.battlefield.filter(id => d.objs[id].tapped).length, 2, 'paid only the tax {2}');
});

test('blocks: PutCounter RememberPut (Fangs of Kalonia: then double) and CounterNumPerDefined (Canopy Gargantuan: counters equal to each creature\'s toughness)', () => {
  let s = table([{ hand: ['Fangs of Kalonia'], battlefield: ['Grizzly Bears', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 2);
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Fangs of Kalonia') }));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 6, '2 + 1, doubled');

  let g = table([{ battlefield: ['Canopy Gargantuan', 'Grizzly Bears', 'Hill Giant'] }, {}], { step: 'main1' });
  g = toStep(g, 0, 'upkeep');
  assert.deepEqual(['Grizzly Bears', 'Hill Giant', 'Canopy Gargantuan'].map(n => g.objs[find(g, n)].counters?.P1P1 || 0), [2, 3, 0]);
});

test('blocks: ChangeZone ChooseFromDefined (Colossal Grave-Reaver), DestAltSVar (Emeria Shepherd: battlefield only off a Plains), Unimprint (Duplicant)', () => {
  let s = table([{ hand: ['Colossal Grave-Reaver'], library: ['Grizzly Bears', 'Forest', 'Hill Giant', 'Island'] }, {}], { step: 'main1' });
  move(s, find(s, 'Colossal Grave-Reaver'), 'battlefield');
  s = untilAsk(s);
  assert.equal(s.decision.ask.options.length, 2, 'one of the milled creature cards');
  s = resolve(answer(s, [find(s, 'Hill Giant', 'graveyard')]));
  assert.ok(find(s, 'Hill Giant', 'battlefield'));
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));

  const shepherd = land => {
    let e = table([{ hand: [land], battlefield: ['Emeria Shepherd'], graveyard: ['Grizzly Bears'] }, {}], { step: 'main1' });
    e = act(e, 0, legalActions(e, 0).find(a => a.type === 'play'));
    const prompts = [];
    while (e.decision || e.stack.length) { if (e.decision) prompts.push(e.decision.ask.kind); e = e.decision ? answer(e, e.decision.ask.kind === 'mode' ? [1] : e.decision.ask.default) : pass(e); }
    return [e.battlefield.some(id => ch(e, e.objs[id]).name === 'Grizzly Bears') ? 'battlefield' : 'hand', prompts.includes('mode')];
  };
  assert.deepEqual(shepherd('Plains'), ['battlefield', true]);
  assert.deepEqual(shepherd('Forest'), ['hand', false]);

  let d = table([{ hand: ['Duplicant'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  move(d, find(d, 'Duplicant'), 'battlefield');
  d = resolve(untilAsk(d));
  const dup = s => ch(s, s.objs[find(s, 'Duplicant', 'battlefield')]);
  assert.ok(find(d, 'Hill Giant', 'exile'));
  assert.deepEqual([dup(d).p, dup(d).t], [3, 3]);
});

test('blocks: airbend (701.65a: exile, its owner may cast it for {2}; Airbending Lesson)', () => {
  let s = table([{ hand: ['Airbending Lesson'], battlefield: ['Hill Giant', ...lands('Plains', 5)], library: lands('Island', 3) }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Airbending Lesson') })); // the only target
  const giant = find(s, 'Hill Giant', 'exile');
  const a = legalActions(s, 0).find(x => x.id === giant);
  assert.equal(a?.label, 'Hill Giant wirken (für {2})');
  s = resolve(act(s, 0, a));
  assert.ok(find(s, 'Hill Giant', 'battlefield'));
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 5, '{2}{W} + {2}');
});

test('blocks: unless cost that names the trigger\'s card (Charismatic Conqueror: the opponent may tap that permanent, else you get a Vampire)', () => {
  const play = tapIt => {
    let s = table([{ battlefield: ['Charismatic Conqueror'] }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 2) }], { step: 'main1' });
    s.turn.active = s.turn.priority = 1;
    s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
    while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? tapIt : s.decision.ask.default) : pass(s);
    return [s.objs[find(s, 'Grizzly Bears', 'battlefield')].tapped, s.battlefield.some(id => s.objs[id].token)];
  };
  assert.deepEqual(play(true), [true, false]);
  assert.deepEqual(play(false), [false, true]);
});

test('blocks: Spark Double copies Loki with a +1/+1 counter, its helper effect leaves no card in exile, the view tells the clone apart', () => {
  let s = table([{ hand: ['Spark Double'], battlefield: ['Loki, the Deceiver', ...lands('Island', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Spark Double') });
  while (s.decision || s.stack.length) s = s.decision ? answer(s, s.decision.ask.kind === 'choose' ? [find(s, 'Loki, the Deceiver')] : s.decision.ask.default) : pass(s);
  const copy = s.battlefield.find(id => s.objs[id].counters?.P1P1 === 1);
  assert.equal(ch(s, s.objs[copy]).name, 'Loki, the Deceiver');
  assert.deepEqual(s.exile, []);
  const v = view(s, 0);
  assert.deepEqual(v.objs[copy].copy, { is: 'Spark Double', of: 'Loki, the Deceiver' });
  assert.equal(v.objs[find(s, 'Loki, the Deceiver')].copy, undefined, 'the original has no mark');
});

test('blocks: DiscardedAll (Magmakin Artillerist: one trigger for two discarded cards, that much damage), DigUntil MinTotalCMC (Tasha\'s Hideous Laughter), CopyPermanent AddColors (The Jolly Balloon Man)', () => {
  let s = table([{ hand: ['Forest', 'Island', 'Shock'], battlefield: ['Magmakin Artillerist'] }, {}], { step: 'main1' });
  for (const n of ['Forest', 'Island']) discard(s, find(s, n, 'hand'));
  s = drain(s);
  assert.equal(s.players[1].life, 38, 'one trigger, 2 damage');

  let t = table([{ hand: ["Tasha's Hideous Laughter"], battlefield: lands('Island', 3), library: lands('Island', 2) }, { library: [...Array(6).fill('Hill Giant'), 'Forest'] }], { step: 'main1' });
  t = resolve(act(t, 0, { type: 'cast', id: find(t, "Tasha's Hideous Laughter") }));
  assert.equal(t.exile.length, 5, '4 × 5 = 20');
  assert.equal(t.players[1].library.length, 2);

  let b = table([{ battlefield: ['The Jolly Balloon Man', 'Grizzly Bears', ...lands('Plains', 2)] }, {}], { step: 'main1' });
  b = resolve(act(b, 0, legalActions(b, 0).find(a => a.id === find(b, 'The Jolly Balloon Man') && a.type === 'activate')));
  const tok = b.battlefield.map(id => b.objs[id]).find(o => o.token);
  const c = ch(b, tok);
  assert.deepEqual([c.p, c.t, c.colors.includes('R'), c.colors.includes('G'), c.keywords.includes('Flying')], [1, 1, true, true, true]);
});

test('blocks: SetLife (Beacon of Immortality doubles a life total, 119.5), Radiation (Nuclear Fallout: rad counters mill at the precombat main phase, 729.1)', () => {
  let s = table([{ hand: ['Beacon of Immortality'], battlefield: lands('Plains', 6) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Beacon of Immortality') });
  if (s.decision?.ask.kind === 'target') s = answer(s, ['p0']);
  s = resolve(settle(s));
  assert.equal(s.players[0].life, 80);
  assert.ok(s.players[0].library.some(id => s.objs[id].name === 'Beacon of Immortality' || ch(s, s.objs[id]).name === 'Beacon of Immortality'));

  let r = table([{ hand: ['Nuclear Fallout'], battlefield: [...lands('Swamp', 4), 'Hill Giant'] }, { library: ['Forest', 'Hill Giant', 'Forest', 'Forest'] }], { step: 'main1' });
  r = resolve(settle(act(r, 0, { type: 'cast', id: find(r, 'Nuclear Fallout') })));
  assert.equal(r.players[1].counters.RAD, 2, 'X = 2');
  assert.ok(!r.battlefield.some(id => ch(r, r.objs[id]).name === 'Hill Giant'), '-4/-4');
  r = toStep(r, 1, 'main1');
  assert.equal(r.players[1].life, 39, 'one nonland card milled');
  assert.equal(r.players[1].counters.RAD, 1);
  assert.match(view(r, 0).players[1].counters.RAD + '', /1/);
});

test('blocks: Vote (701.38a): Council\'s Judgment exiles the most-voted permanent, Expropriate resolves each vote with its voter remembered', () => {
  let s = table([{ hand: ["Council's Judgment"], battlefield: lands('Plains', 3) }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Council's Judgment") });
  s = untilAsk(s);
  assert.equal(s.decision.seat, 0, 'starting with you');
  s = answer(s, [find(s, 'Grizzly Bears')]);
  assert.equal(s.decision.seat, 1);
  s = answer(s, [find(s, 'Hill Giant')]);
  s = answer(s, [find(s, 'Hill Giant')]);
  s = resolve(s);
  assert.deepEqual([s.battlefield.some(id => s.objs[id].name === 'Grizzly Bears' || ch(s, s.objs[id]).name === 'Grizzly Bears'), s.exile.some(id => ch(s, s.objs[id]).name === 'Hill Giant')], [true, true]);

  let e = table([{ hand: ['Expropriate'], battlefield: lands('Island', 9) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  e = untilAsk(act(e, 0, { type: 'cast', id: find(e, 'Expropriate') }));
  e = answer(e, [0]); // time
  e = answer(e, [1]); // money
  e = resolve(settle(e));
  assert.deepEqual(e.extraTurns, [0]);
  assert.equal(e.objs[find(e, 'Grizzly Bears')].ctrl, 0, 'a permanent the money voter owns');
  assert.ok(e.exile.some(id => ch(e, e.objs[id]).name === 'Expropriate'));
});

test('blocks: DamageAll trigger (Malcolm: one trigger for two Pirates hitting two opponents, a Treasure per opponent dealt damage)', () => {
  let s = table([{ battlefield: ['Malcolm, Keen-Eyed Navigator', 'Dire Fleet Hoarder'] }, {}, {}], { step: 'begincombat' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Malcolm, Keen-Eyed Navigator'), target: 'p1' }, { id: find(s, 'Dire Fleet Hoarder'), target: 'p2' }]);
  s = toStep(s, 0, 'main2');
  assert.deepEqual([s.players[1].life, s.players[2].life], [38, 38]);
  assert.equal(s.battlefield.filter(id => s.objs[id].token && ch(s, s.objs[id]).name === 'Treasure').length, 2);
});

test('blocks: MilledAll trigger (The Wise Mothman: radiation mills two nonland cards, up to two +1/+1 counters)', () => {
  let s = table([{ battlefield: ['The Wise Mothman', 'Grizzly Bears', 'Llanowar Elves'] }, { library: ['Forest', 'Hill Giant', 'Hill Giant', 'Forest'] }], { step: 'main2' });
  s.players[1].counters = { RAD: 2 };
  while (!(s.decision?.seat === 0)) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.max, 2, 'X = two nonland cards milled');
  const moth = find(s, 'The Wise Mothman');
  s = drain(answer(s, [moth]));
  assert.deepEqual([s.players[1].life, s.players[1].counters.RAD, s.objs[moth].counters.P1P1], [38, 0, 1]);
});

test('blocks: a delayed trigger for a remembered player (Phytotitan returns at its owner\'s next upkeep, Player.IsTriggerRemembered)', () => {
  let s = table([{ battlefield: ['Phytotitan'] }, {}], { step: 'main1' });
  destroy(s, find(s, 'Phytotitan'));
  s = drain(s);
  assert.ok(s.players[0].graveyard.some(id => ch(s, s.objs[id]).name === 'Phytotitan'));
  s = toStep(s, 1, 'main1');
  assert.ok(!s.battlefield.some(id => ch(s, s.objs[id]).name === 'Phytotitan'), 'not at the opponent\'s upkeep');
  s = toStep(s, 0, 'main1');
  const o = s.battlefield.map(id => s.objs[id]).find(x => ch(s, x).name === 'Phytotitan');
  assert.ok(o?.tapped, 'back, tapped');
});

test('blocks: Paradigm (702.192a: exiled; at each of your precombat main phases a free copy, the copy makes no second effect)', () => {
  let s = table([{ hand: ['Germination Practicum'], battlefield: ['Grizzly Bears', ...lands('Forest', 5)] }, {}], { step: 'main1' });
  s = resolve(settle(act(s, 0, { type: 'cast', id: find(s, 'Germination Practicum') })));
  const bears = find(s, 'Grizzly Bears');
  assert.equal(s.objs[bears].counters.P1P1, 2);
  assert.ok(s.exile.some(id => ch(s, s.objs[id]).name === 'Germination Practicum'));
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.equal(s.objs[bears].counters.P1P1, 4, 'the copy resolved');
  assert.equal(s.command.filter(id => s.objs[id].effectName?.includes('Paradigm')).length, 1);
  assert.equal(s.exile.length, 1, 'the copy ceased to exist');
});

test('blocks: odd/even mana value (cmcM21: Obosh doubles the damage of an odd source), Companion in the deck is just the creature', () => {
  let s = table([{ hand: ['Shock'], battlefield: ['Obosh, the Preypiercer', 'Grizzly Bears', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock') });
  if (s.decision?.ask.kind === 'choose') s = answer(s, ['p1']);
  s = resolve(settle(s));
  assert.equal(s.players[1].life, 36, 'Shock (1) is odd: 4 damage');
  const sa = { src: find(s, 'Obosh, the Preypiercer'), ctrl: 0 };
  assert.deepEqual(['Grizzly Bears', 'Obosh, the Preypiercer'].map(n => valid(s, find(s, n), 'Card.cmcM20', sa)), [true, false]);
});

test('blocks: ManaConvert (609.4b: Chromatic Orrery pays {R} with colorless mana; Celestial Dawn needs white for every colored symbol)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Chromatic Orrery'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision?.ask.kind === 'choose') s = answer(s, ['p1']);
  s = resolve(settle(s));
  assert.equal(s.players[1].life, 37);
  const d = table([{ hand: ['Lightning Bolt'], battlefield: ['Celestial Dawn'] }, {}]);
  assert.deepEqual(convertMana(d, 0, { spell: find(d, 'Lightning Bolt') }, ['1', 'U', 'R', 'C']), ['1', 'W', 'W', 'C']);
  assert.deepEqual(convertMana(d, 1, { spell: find(d, 'Lightning Bolt') }, ['R']), ['R'], 'only you');
});

test('blocks: damage replacement with ExecuteMode (Vigor: damage to another creature you control becomes +1/+1 counters)', () => {
  let s = table([{ battlefield: ['Vigor', 'Grizzly Bears'] }, { hand: ['Shock'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Shock') });
  if (s.decision?.ask.kind === 'choose') s = answer(s, [find(s, 'Grizzly Bears')]);
  s = resolve(settle(s));
  const b = s.objs[find(s, 'Grizzly Bears')];
  assert.deepEqual([b.damage || 0, b.counters.P1P1], [0, 2]);
});

test('blocks: costs to block (509.1d: Archangel of Tithes attacking, a blocker costs {1}; unpaid it does not block)', () => {
  for (const [lands1, blocks] of [[['Mountain'], true], [[], false]]) {
    let s = table([{ battlefield: ['Archangel of Tithes'] }, { battlefield: ['Giant Spider', ...lands1] }], { step: 'begincombat' });
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Archangel of Tithes'), target: 'p1' }]);
    while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Giant Spider'), attacker: find(s, 'Archangel of Tithes') }]);
    s = settle(s);
    assert.equal(!!s.combat?.blockers[find(s, 'Giant Spider')], blocks, lands1.join() || 'no mana');
    if (blocks) assert.ok(s.objs[find(s, 'Mountain')].tapped);
  }
});

test('blocks: Discard RememberDiscardingPlayers (Will of the Jeskai), Bookkeeping RememberZone (Patriarch\'s Bidding), ChangeZoneAll ForgetOtherRemembered (Teferi\'s Puzzle Box)', () => {
  let s = table([{ hand: ['Will of the Jeskai', 'Forest'], battlefield: lands('Mountain', 4), library: lands('Island', 6) }, { hand: ['Forest', 'Forest'], library: lands('Island', 6) }], { step: 'main1' });
  s = untilAsk(act(s, 0, { type: 'cast', id: find(s, 'Will of the Jeskai') }));
  if (s.decision.ask.kind === 'mode') s = untilAsk(answer(s, [0]));
  s = answer(s, true); // you discard and draw five
  s = answer(s, false); // the opponent keeps their hand
  s = resolve(s);
  assert.deepEqual([s.players[0].hand.length, s.players[1].hand.length], [5, 2]);

  let b = table([{ hand: ["Patriarch's Bidding"], battlefield: lands('Swamp', 5), graveyard: ['Llanowar Elves', 'Grizzly Bears'] }, { graveyard: ['Hill Giant'] }], { step: 'main1' });
  b = untilAsk(act(b, 0, { type: 'cast', id: find(b, "Patriarch's Bidding") }));
  b = answer(b, [b.decision.ask.options.find(o => o.label === 'Elf').i]);
  b = resolve(settle(b));
  assert.ok(b.battlefield.some(id => ch(b, b.objs[id]).name === 'Llanowar Elves'));
  assert.ok(!b.battlefield.some(id => ch(b, b.objs[id]).name === 'Grizzly Bears'));

  let t = table([{ battlefield: ["Teferi's Puzzle Box"], hand: ['Forest', 'Forest'], library: [...lands('Island', 5)] }, { library: lands('Island', 5) }], { step: 'main2', active: 1 });
  t = toStep(t, 0, 'main1');
  assert.deepEqual([t.players[0].hand.length, t.players[0].hand.every(id => ch(t, t.objs[id]).name === 'Island')], [3, true], 'drew one, then put three on the bottom and drew three');
});

test('blocks: Continuous SetName (Witness Protection: a 1/1 Legitimate Businessperson without abilities)', () => {
  let s = table([{ hand: ['Witness Protection'], battlefield: ['Island'] }, { battlefield: ['Serra Angel'] }], { step: 'main1' });
  const angel = find(s, 'Serra Angel');
  s = act(s, 0, { type: 'cast', id: find(s, 'Witness Protection') });
  if (s.decision?.ask.kind === 'choose') s = answer(s, [angel]);
  s = resolve(settle(s));
  const c = ch(s, s.objs[angel]);
  assert.deepEqual([c.name, c.p, c.t, c.subtypes, c.keywords.includes('Flying')], ['Legitimate Businessperson', 1, 1, ['Citizen'], false]);
});

test('blocks: ExchangeLife (701.12c, Soul Conduit) and ExchangeLifeVariant (Tree of Perdition swaps toughness and life)', () => {
  let s = table([{ battlefield: ['Tree of Perdition'] }, {}], { step: 'main1' });
  s.players[1].life = 25;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Tree of Perdition')));
  if (s.decision?.ask.kind === 'choose') s = answer(s, ['p1']);
  s = resolve(settle(s));
  assert.deepEqual([s.players[1].life, ch(s, s.objs[find(s, 'Tree of Perdition')]).t], [13, 25]);

  let c = table([{ battlefield: ['Soul Conduit', ...lands('Wastes', 6)] }, {}, {}], { step: 'main1' });
  c.players[1].life = 7;
  c = act(c, 0, legalActions(c, 0).find(a => a.type === 'activate' && a.id === find(c, 'Soul Conduit')));
  if (c.decision?.ask.kind === 'choose') c = answer(c, ['p0', 'p1']);
  c = resolve(settle(c));
  assert.deepEqual(c.players.map(p => p.life), [7, 40, 40]);
});

test('blocks: battle protector (310.9, 310.11–12: a Siege\'s protector is an opponent; its controller may attack it, the protector may not; ProtectedBy)', () => {
  let s = table([{ hand: ['Invasion of Zendikar'], battlefield: ['Grizzly Bears', ...lands('Forest', 4)] }, { battlefield: ['Hill Giant'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Invasion of Zendikar') });
  while (!(s.decision?.ask.prompt || '').includes('Beschützer')) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.options, ['p1', 'p2']);
  s = settle(answer(s, ['p1']));
  const inv = find(s, 'Invasion of Zendikar');
  assert.equal(s.objs[inv].protector, 1);
  assert.deepEqual([1, 2].map(seat => valid(s, inv, 'Battle.ProtectedBy You', { ctrl: seat, src: inv, svars: {} })), [true, false]);
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.decision.ask.options.find(o => o.id === find(s, 'Grizzly Bears')).targets.includes(inv), 'its controller attacks it');
  s = toStep(s, 1, 'main1');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.decision.ask.options.find(o => o.id === find(s, 'Hill Giant')).targets.includes(inv), 'not its protector');
});

test('blocks: speed (702.179: start your engines gives speed 1, +1 once each of your turns when an opponent loses life; max speed at 4)', () => {
  let s = table([{ hand: ['Shock', 'Shock'], battlefield: ['Burnout Bashtronaut', ...lands('Mountain', 2)] }, {}], { step: 'main1' });
  for (let i = 0; i < 2; i++) {
    s = act(s, 0, { type: 'cast', id: s.players[0].hand[0] });
    if (s.decision?.ask.kind === 'choose') s = answer(s, ['p1']);
    if (!i) assert.equal(s.players[0].speed, 1, 'speed 1 (704.5aa)');
    s = resolve(settle(s));
  }
  assert.equal(s.players[0].speed, 2, 'only once each turn');
  s.players[0].speed = 4;
  assert.ok(ch(s, s.objs[find(s, 'Burnout Bashtronaut')]).keywords.includes('Double Strike'), 'max speed');
  assert.equal(amount(s, { ctrl: 0, src: null, svars: {} }, 'Count$YourSpeed'), 4);
});

test('blocks: soulbond pairs on entering and unpairs once one leaves (702.95a, 702.95e, Wolfir Silverheart)', () => {
  let s = table([{ hand: ['Wolfir Silverheart', 'Grizzly Bears'], battlefield: ['Llanowar Elves', ...lands('Forest', 7)] }, {}], { step: 'main1' });
  s = untilAsk(act(s, 0, { type: 'cast', id: find(s, 'Wolfir Silverheart') }));
  assert.match(s.decision.ask.prompt, /Seelenbund/);
  s = resolve(answer(s, [find(s, 'Llanowar Elves')]));
  const pt = name => { const c = ch(s, s.objs[find(s, name)]); return `${c.p}/${c.t}`; };
  assert.equal(pt('Llanowar Elves'), '5/5', 'paired: +4/+4');
  assert.equal(pt('Wolfir Silverheart'), '8/8');
  destroy(s, find(s, 'Llanowar Elves'));
  sba(s);
  assert.equal(pt('Wolfir Silverheart'), '4/4', 'unpaired once its partner left');
  s = untilAsk(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  s = resolve(answer(s, [find(s, 'Wolfir Silverheart')]));
  assert.equal(pt('Grizzly Bears'), '6/6', 'another creature entering pairs with the unpaired Silverheart');
});

test('blocks: a play permission that checks the spell on the stack (ValidAfterStack: Lurrus counts X, 202.3e)', () => {
  let s = table([{ graveyard: ['Hangarback Walker'], battlefield: ['Lurrus of the Dream-Den', ...lands('Plains', 4)] }, {}], { step: 'main1' });
  const hw = find(s, 'Hangarback Walker');
  s = act(s, 0, { type: 'cast', id: hw });
  assert.equal(s.decision.ask.prompt, 'X wählen');
  assert.throws(() => answer(s, 2), /darf so nicht gewirkt werden/, 'X=2: mana value 4 on the stack');
  s = answer(s, 1);
  assert.equal(ch(s, s.objs[s.stack.at(-1)]).cmc, 2);
});

test('blocks: "if you do" for spells and lands played with a permission (MayPlaySource: Serra Paragon)', () => {
  let s = table([{ graveyard: ['Grizzly Bears', 'Forest'], battlefield: ['Serra Paragon', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield');
  assert.throws(() => act(s, 0, { type: 'play', id: find(s, 'Forest', 'graveyard') }), /Land kann jetzt nicht gespielt werden/, 'once each turn');
  destroy(s, find(s, 'Grizzly Bears'));
  s = resolve(settle(pass(s)));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'exile', 'it gained "when it dies, exile it"');
  assert.equal(s.players[0].life, 42);
});

test('blocks: Rooms (709.5: the cast door is unlocked, unlock the other as a special action, "when you unlock this door")', () => {
  let s = table([{ hand: ['Unholy Annex // Ritual Chamber'], battlefield: lands('Swamp', 8), library: ['Swamp', 'Swamp'] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, { type: 'cast', id: s.players[0].hand[0], face: 0 }));
  const room = () => s.objs[s.battlefield.find(id => ch(s, s.objs[id]).subtypes.includes('Room'))];
  assert.equal(ch(s, room()).name, 'Unholy Annex', 'only the cast door is unlocked');
  const acts = legalActions(s, 0).filter(a => a.type === 'unlock');
  assert.deepEqual(acts.map(a => a.door), [1]);
  assert.match(acts[0].label, /Ritual Chamber aufschließen/);
  s = resolve(act(s, 0, acts[0]));
  assert.equal(ch(s, room()).name, 'Unholy Annex // Ritual Chamber', 'fully unlocked');
  assert.equal(ch(s, room()).cmc, 8);
  assert.equal(all(s, 'Demon Token').length + all(s, 'Demon').length, 1, 'when you unlock this door: a 6/6 Demon');
  assert.equal(legalActions(s, 0).filter(a => a.type === 'unlock').length, 0);
});

test('blocks: Rooms: casting a door unlocks it as it enters (709.5h), put onto the battlefield both stay locked (709.5d)', () => {
  let s = table([{ hand: ['Unholy Annex // Ritual Chamber', 'Unholy Annex // Ritual Chamber'], battlefield: lands('Swamp', 5) }, {}], { step: 'main1' });
  const [a, b] = s.players[0].hand;
  s = resolve(act(s, 0, { type: 'cast', id: a, face: 1 }));
  assert.equal(all(s, 'Demon Token').length + all(s, 'Demon').length, 1, 'the cast door counts as unlocked');
  const n = move(s, b, 'battlefield');
  assert.equal(ch(s, n).name, '', 'no name, mana cost or text while both doors are locked');
  assert.equal(ch(s, n).cmc, 0);
});

test('blocks: excess damage dealt this way (120.10, ExcessSVar: Hell to Pay)', () => {
  let s = table([{ hand: ['Hell to Pay'], battlefield: lands('Mountain', 6) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Hell to Pay') });
  s = settle(answer(s, 5)); // X = 5, the Bears are the only target
  s = resolve(s);
  assert.equal(all(s, 'Treasure Token').length + all(s, 'Treasure').length, 3, '5 damage to a 2/2: 3 excess');
});

test('blocks: counters on two groups (PutCounterAll ValidCards2: Ajani Steadfast -2)', () => {
  let s = table([{ battlefield: ['Ajani Steadfast', 'Liliana of the Veil', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const aj = find(s, 'Ajani Steadfast');
  s.objs[aj].counters.LOYALTY = 4;
  s.objs[find(s, 'Liliana of the Veil')].counters.LOYALTY = 3;
  const a = legalActions(s, 0).find(x => x.id === aj && /each creature you control/.test(x.label));
  s = resolve(act(s, 0, a));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1);
  assert.equal(s.objs[find(s, 'Liliana of the Veil')].counters.LOYALTY, 4, 'one more loyalty on the other planeswalker');
  assert.equal(s.objs[aj].counters.LOYALTY, 2, 'not on Ajani himself');
});

test('blocks: "pay any amount of mana" (ChooseNumber ChooseAnyNumber: Minds Aglow, join forces)', () => {
  let s = table([{ hand: ['Minds Aglow'], battlefield: lands('Island', 3) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Minds Aglow') });
  s = untilAsk(s);
  assert.equal(s.decision.ask.kind, 'number');
  s = answer(s, 2);
  s = resolve(s); // the opponent pays 0
  assert.equal(s.players[0].hand.length, 2, 'each player draws the total paid');
  assert.equal(s.players[1].hand.length, 2);
});

test('blocks: demonstrate (702.144a: you may copy it, then the opponent you choose may copy it too)', () => {
  let s = table([{ hand: ['Incarnation Technique'], battlefield: lands('Swamp', 5) }, {}], { step: 'main1' });
  s = untilAsk(act(s, 0, { type: 'cast', id: find(s, 'Incarnation Technique') }));
  const asked = [];
  while (s.decision || s.stack.length) { if (s.decision) asked.push(`${s.decision.seat}:${s.decision.ask.kind}`); s = s.decision ? answerDefault(s) : pass(s); }
  assert.ok(asked.includes('1:yesno'), 'the opponent decides about their copy');
  assert.equal(s.players[0].graveyard.length, 11, 'you: the spell and your copy mill 5 each');
  assert.equal(s.players[1].graveyard.length, 5, 'the opponent\'s copy mills them');
});

test('blocks: "each player may draw a card" (OptionalDecider$ True: each player decides, Kwain)', () => {
  let s = table([{ battlefield: ['Kwain, Itinerant Meddler'] }, {}], { step: 'main1' });
  s = untilAsk(act(s, 0, { type: 'activate', id: find(s, 'Kwain, Itinerant Meddler'), ab: 'A0' }));
  assert.equal(s.decision.seat, 0);
  s = answer(s, true);
  assert.equal(s.decision.seat, 1, 'the opponent decides for themselves');
  s = resolve(answer(s, false));
  assert.equal(s.players[0].hand.length, 1);
  assert.equal(s.players[1].hand.length, 0);
  assert.equal(s.players[0].life, 41, 'only who drew gains 1 life');
  assert.equal(s.players[1].life, 40);
});

test('blocks: meld (701.42a: two cards become one permanent, 713.5c mana value, 713.8 both cards leave)', () => {
  let s = table([{ battlefield: ['Urza, Lord Protector', 'The Mightstone and Weakstone', ...lands('Island', 7)] }, {}], { step: 'main1' });
  const a = legalActions(s, 0).find(x => x.id === find(s, 'Urza, Lord Protector') && x.type === 'activate');
  s = resolve(act(s, 0, a));
  const u = find(s, 'Urza, Planeswalker');
  assert.equal(s.battlefield.filter(id => !/Island/.test(ch(s, s.objs[id]).name)).length, 1, 'one permanent');
  assert.equal(ch(s, s.objs[u]).cmc, 8, '3 + 5');
  assert.equal(s.objs[u].counters.LOYALTY, 7);
  assert.deepEqual(invariants(s), []);
  destroy(s, u);
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name).sort(), ['The Mightstone and Weakstone', 'Urza, Lord Protector']);
  assert.deepEqual(invariants(s), []);
});

test('blocks: loyalty abilities twice each turn (NumLoyaltyAct Twice$: Urza, Planeswalker)', () => {
  let s = table([{ battlefield: ['Urza, Lord Protector', 'The Mightstone and Weakstone', ...lands('Island', 7)] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(x => x.id === find(s, 'Urza, Lord Protector') && x.type === 'activate')));
  const u = find(s, 'Urza, Planeswalker'), zero = () => legalActions(s, 0).find(x => x.id === u && /Soldier/.test(x.label));
  s = resolve(act(s, 0, zero()));
  assert.ok(zero(), 'a second loyalty ability this turn');
  s = resolve(act(s, 0, zero()));
  assert.equal(zero(), undefined, 'not a third');
});

test('blocks: the round counter (display) ticks once every player had a turn; extra turns don\'t count', () => {
  let s = table([{}, {}, {}]);
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push([s.turn.n, s.turn.active, s.turn.round]); s = toStep(s, (s.turn.active + 1) % 3, 'main1'); }
  assert.deepEqual(seen, [[1, 0, 1], [2, 1, 1], [3, 2, 1], [4, 0, 2]]);
  s.extraTurns = [0];
  s = toStep(s, 0, 'main1');
  assert.deepEqual([s.turn.n, s.turn.round], [6, 2], 'P1\'s extra turn after P2');
  s = toStep(s, 2, 'main1');
  assert.deepEqual([s.turn.n, s.turn.round], [7, 2]);
});

test('blocks: a flickered permanent doesn\'t see its new self enter (603.10a looks back only at leaving; Be\'lakor + Ephemerate, Thassa)', () => {
  let s = table([{ hand: ['Ephemerate'], battlefield: ["Be'lakor, the Dark Master", 'Plains'], library: lands('Plains', 10) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Ephemerate') });
  s = passRound(s);
  assert.deepEqual(s.stack.map(id => s.objs[id].ab), ['TrigDraw'], 'only "Prince of Chaos", no damage');
  s = settle(passRound(settle(s)));
  assert.deepEqual([s.players[0].life, s.players[1].life], [39, 40]);
  s = table([{ battlefield: ["Be'lakor, the Dark Master", 'Thassa, Deep-Dwelling'], library: lands('Plains', 10) }, {}], { step: 'main2' });
  s = toStep(s, 0, 'end');
  while (s.decision || s.stack.length) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 40, 'Thassa: no damage either');
  s = table([{ hand: ['Ephemerate'], battlefield: ["Be'lakor, the Dark Master", 'Archfiend of Despair', 'Plains'], library: lands('Plains', 10) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Ephemerate') });
  s = answer(s, [find(s, 'Archfiend of Despair')]);
  s = passRound(s);
  while (s.decision) s = answerDefault(s);
  assert.deepEqual(s.stack.map(id => s.objs[id].ab), ['TrigDamage'], 'another Demon entering still triggers');
});

test('blocks: token copies say what made them (Helm of the Host on Loki; shown as "🪞 Kopie · Helm of the Host")', () => {
  let s = table([{ battlefield: ['Loki, the Deceiver', 'Helm of the Host', ...lands('Mountain', 5)] }, {}]);
  s = act(s, 0, legalActions(s, 0).find(a => a.id === find(s, 'Helm of the Host')));
  s = settle(passRound(settle(s)));
  s = toStep(s, 0, 'begincombat');
  const lokis = all(s, 'Loki, the Deceiver', 'battlefield');
  assert.equal(lokis.length, 2);
  const v = view(s, 0), token = lokis.find(id => s.objs[id].token), card = lokis.find(id => !s.objs[id].token);
  assert.deepEqual(v.objs[token].copy, { token: true, of: 'Loki, the Deceiver', by: 'Helm of the Host' });
  assert.equal(v.objs[card].copy, undefined, 'the original is no copy');
  assert.equal(s.objs[find(s, 'Helm of the Host')].attachedTo, card);
});

test('blocks: "whenever you play a land from …" (LandPlayed.Origin; Shadow of the Goblin with Crucible of Worlds)', () => {
  const play = (zone, card) => {
    let s = table([{ [zone]: [card], battlefield: ['Shadow of the Goblin', 'Crucible of Worlds'] }, {}]);
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'play' && a.id === find(s, card)));
    return settle(passRound(settle(s))).players[1].life;
  };
  assert.equal(play('graveyard', 'Forest'), 39, 'from the graveyard: 1 damage to each opponent');
  assert.equal(play('hand', 'Forest'), 40, 'from your hand: nothing');
});

test('blocks: Attach.Choices (Inventory Management: where it goes; Zack Fair: which Equipment)', () => {
  let s = table([{ hand: ['Inventory Management'], battlefield: ['Grizzly Bears', 'Hill Giant', 'Bonesplitter', 'Plains', 'Mountain'] }, {}]);
  s.objs[find(s, 'Bonesplitter')].attachedTo = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Inventory Management') });
  s = passRound(s);
  assert.equal(s.decision?.ask.kind, 'choose');
  assert.deepEqual(new Set(s.decision.ask.options), new Set([find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]), 'only creatures you control');
  s = settle(answer(s, [find(s, 'Hill Giant')]));
  assert.equal(s.objs[find(s, 'Bonesplitter')].attachedTo, find(s, 'Hill Giant'));
  s = table([{ battlefield: ['Zack Fair', 'Grizzly Bears', 'Bonesplitter', 'Plains'] }, {}]);
  s.objs[find(s, 'Bonesplitter')].attachedTo = find(s, 'Zack Fair');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Zack Fair'));
  s = answer(act(s, 0, a), [find(s, 'Grizzly Bears')]);
  s = settle(passRound(settle(s)));
  assert.equal(s.objs[find(s, 'Bonesplitter')].attachedTo, find(s, 'Grizzly Bears'), 'the Equipment that was on Zack Fair');
});

test('blocks: "you may transform" (SetState.Optional; Search for Azcanta)', () => {
  const run = yes => {
    let s = table([{ battlefield: ['Search for Azcanta'], graveyard: lands('Island', 7), library: lands('Island', 5) }, { library: lands('Island', 5) }], { step: 'main2' });
    let asked = false;
    for (let i = 0; i < 200 && !(s.turn.active === 0 && s.turn.step === 'main1'); i++) {
      if (s.decision?.ask.kind === 'yesno' && /Verwandeln/.test(s.decision.ask.prompt)) { asked = true; s = answer(s, yes); } else s = s.decision ? answerDefault(s) : pass(s);
    }
    assert.ok(asked, 'asked');
    return s.objs[all(s, 'Search for Azcanta', 'battlefield')[0] ?? find(s, 'Azcanta, the Sunken Ruin')].face;
  };
  assert.equal(run(true), 1, 'transformed into Azcanta, the Sunken Ruin');
  assert.equal(run(false), 0, 'may decline');
});

test('blocks: token copy with "at the beginning of the end step, exile this" (CopyPermanent.AtEOTTrig; Heat Shimmer)', () => {
  let s = table([{ hand: ['Heat Shimmer'], battlefield: ['Hill Giant', ...lands('Mountain', 3)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Heat Shimmer') });
  s = settle(passRound(settle(s)));
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 2, 'a hasty copy');
  s = toStep(s, 0, 'end');
  s = drain(s);
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 1, 'the copy is exiled at the end step');
});

test('blocks: "if no mana was spent to cast it" on the spell it was cast as (valid:CastSa; Satoru, the Infiltrator)', () => {
  const enter = card => {
    let s = table([{ hand: [card], battlefield: ['Satoru, the Infiltrator', ...lands('Forest', 2)], library: lands('Island', 5) }, {}]);
    const hand = s.players[0].hand.length;
    s = act(s, 0, { type: 'cast', id: find(s, card) });
    s = drain(passRound(settle(s)));
    return s.players[0].hand.length - (hand - 1);
  };
  assert.equal(enter('Grizzly Bears'), 0, 'cast with mana: no card');
  assert.equal(enter('Ornithopter'), 1, 'cast for {0}: draw');
});

test('blocks: mana that can\'t be spent to cast nonartifact spells (valid:CantCastNonArtifactSpells; Karn, Legacy Reforged)', () => {
  const s = table([{ hand: ['Sol Ring', 'Grizzly Bears'], battlefield: ['Karn, Legacy Reforged'] }, {}]);
  const r = { c: 'C', src: find(s, 'Karn, Legacy Reforged'), valid: 'CantCastNonArtifactSpells' };
  assert.equal(restrictionOk(s, 0, r, { spell: find(s, 'Sol Ring') }), true, 'an artifact spell');
  assert.equal(restrictionOk(s, 0, r, { spell: find(s, 'Grizzly Bears') }), false, 'a nonartifact spell');
  assert.equal(restrictionOk(s, 0, r, { src: find(s, 'Karn, Legacy Reforged') }), true, 'an activated ability');
});

test('blocks: "deals 5 or more damage to a player" (DamageDone.DamageAmount; Dragonborn Champion)', () => {
  const drawn = card => {
    let s = table([{ hand: [card], battlefield: ['Dragonborn Champion', ...lands('Mountain', 5)], library: lands('Island', 5) }, {}]);
    s = act(s, 0, { type: 'cast', id: find(s, card) });
    s = answer(s, ['p1']);
    s = drain(passRound(settle(s)));
    return s.players[0].library.length;
  };
  assert.equal(drawn('Lava Axe'), 4, '5 damage: draw');
  assert.equal(drawn('Lightning Bolt'), 5, '3 damage: nothing');
});

test('blocks: "creature cards in graveyards and libraries can\'t enter the battlefield" (repl:Moved.Prevent; Grafdigger\'s Cage)', () => {
  let s = table([{ hand: ['Animate Dead'], graveyard: ['Hill Giant'], battlefield: ["Grafdigger's Cage", ...lands('Swamp', 2)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Animate Dead') });
  s = drain(passRound(settle(s)));
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 0, 'stays in the graveyard');
  assert.equal(all(s, 'Hill Giant', 'graveyard').length, 1);
  s = table([{ hand: ['Animate Dead'], graveyard: ['Hill Giant'], battlefield: lands('Swamp', 2) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Animate Dead') });
  s = drain(passRound(settle(s)));
  assert.equal(all(s, 'Hill Giant', 'battlefield').length, 1, 'without the Cage it returns');
});

test('blocks: copy of a creature spell that isn\'t legendary (CopySpellAbility.NonLegendary; Double Major)', () => {
  let s = table([{ hand: ['Thalia, Guardian of Thraben', 'Double Major'], battlefield: lands('Plains', 2).concat(lands('Forest', 1), lands('Island', 1)) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Thalia, Guardian of Thraben') });
  s = settle(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Double Major') });
  s = drain(passRound(settle(s)));
  assert.equal(all(s, 'Thalia, Guardian of Thraben', 'battlefield').length, 2, 'both stay: the copy is no legend (704.5j)');
});

test('blocks: "exile all other spells and counter all abilities" (Summary Dismissal; fuzz 54: abilities were exiled as cards, then the counter failed)', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Summary Dismissal'], battlefield: ['Blood Artist', 'Grizzly Bears', 'Mountain', ...lands('Island', 4)] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = settle(passRound(answer(s, [find(s, 'Grizzly Bears')])));
  assert.equal(s.stack.length, 1, 'Blood Artist triggered');
  s = act(s, 0, { type: 'cast', id: find(s, 'Summary Dismissal') });
  s = settle(passRound(settle(s)));
  assert.equal(s.stack.length, 0);
  assert.equal(all(s, 'Blood Artist', 'exile').length, 0, 'the ability is no card in exile');
  assert.ok(!s.log.some(l => l.startsWith('Nicht automatisch')), s.log.join('\n'));
  assert.deepEqual([s.players[0].life, s.players[1].life], [40, 40], 'the trigger was countered');
});

test('blocks: "counter that spell unless its controller pays {1}" (defined:TriggeredSourceSAController; Unsettled Mariner)', () => {
  const bolt = mountains => {
    let s = table([{ battlefield: ['Unsettled Mariner'] }, { hand: ['Lightning Bolt'], battlefield: lands('Mountain', mountains) }], { active: 1 });
    s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
    s = answer(s, [find(s, 'Unsettled Mariner')]);
    return drain(passRound(settle(s)));
  };
  assert.equal(all(bolt(1), 'Unsettled Mariner', 'battlefield').length, 1, 'no mana left: the Bolt is countered');
  assert.equal(all(bolt(2), 'Unsettled Mariner', 'battlefield').length, 0, 'the opponent pays {1}');
});

test('blocks: "players can\'t untap more than one land during their untap steps" (kw:UntapAdjust; Winter Orb)', () => {
  let s = table([{ battlefield: ['Winter Orb', ...lands('Forest', 3), 'Grizzly Bears', 'Leyline of Sanctity'] }, {}], { active: 1, step: 'end' }); // fuzz 55: another player keyword (hexproof) crashed the untap step
  for (const id of s.battlefield) if (s.objs[id].def !== 'winter orb') s.objs[id].tapped = true;
  s = toStep(s, 0, 'upkeep');
  assert.equal(all(s, 'Forest').filter(id => !s.objs[id].tapped).length, 1, 'one land');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, false, 'other permanents untap as usual');
});

test('blocks: "the most creatures you control of one type" (count:MostProminentCreatureType; changelings count for every type)', () => {
  const s = table([{ battlefield: ['Llanowar Elves', 'Elvish Mystic', 'Grizzly Bears', 'Changeling Outcast'] }, { battlefield: ['Fyndhorn Elves'] }]);
  assert.equal(amount(s, { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} }, 'Count$MostProminentCreatureType Creature.YouCtrl'), 3, 'two Elves and the changeling');
});

test('blocks: "the number of counters on permanents you control" (count:Valid$CardCounters.ALL)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves'] }, { battlefield: ['Hill Giant'] }]);
  addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 2); addCounters(s, find(s, 'Llanowar Elves'), 'SHIELD', 1); addCounters(s, find(s, 'Hill Giant'), 'P1P1', 5);
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} };
  assert.equal(amount(s, sa, 'Count$Valid Permanent.YouCtrl$CardCounters.ALL'), 3);
  assert.equal(amount(s, sa, 'Count$Valid Creature$CardCounters.P1P1'), 7);
});

test('blocks: "if a player lost 4 or more life this turn" (count:PlayerCountDefinedRegistered.HighestLifeLostThisTurn; Knight of the Ebon Legion)', () => {
  let s = table([{ battlefield: ['Knight of the Ebon Legion'] }, {}]);
  const sa = { ctrl: 0, src: find(s, 'Knight of the Ebon Legion'), svars: {} };
  loseLife(s, 0, 4);
  assert.equal(amount(s, sa, 'PlayerCountDefinedRegistered$HighestLifeLostThisTurn'), 4, 'you count too');
});

test('blocks: "put an Aura card from your hand onto the battlefield attached to it" (valid:CanEnchantSource; Academy Researchers)', () => {
  let s = table([{ hand: ['Academy Researchers', 'Wild Growth', 'Pacifism'], battlefield: lands('Island', 3) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Academy Researchers') });
  s = passRound(settle(s));
  s = passRound(settle(s));
  if (s.decision) assert.ok(!(s.decision.ask.options || []).includes(find(s, 'Wild Growth')), 'Enchant land does not fit');
  s = settle(s);
  const pac = find(s, 'Pacifism');
  assert.equal(s.objs[pac].zone, 'battlefield');
  assert.equal(s.objs[pac].attachedTo, find(s, 'Academy Researchers'));
  assert.equal(s.objs[find(s, 'Wild Growth')].zone, 'hand');
});

test('blocks: "for each opponent who has more cards in hand than you" (HasPropertyHasCardsInHand_Card_GTY; Wojek Investigator)', () => {
  const s = table([{ hand: ['Island'], battlefield: ['Wojek Investigator'] }, { hand: ['Island', 'Island'] }, { hand: ['Island'] }, { hand: ['Island', 'Island', 'Island'] }]);
  const sa = { ctrl: 0, src: find(s, 'Wojek Investigator'), svars: { Y: 'Count$CardsInYourHand' } };
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HasPropertyHasCardsInHand_Card_GTY'), 2);
});

test('blocks: "you may play that card until you exile another card with it" (api:Effect.ImprintOnHost; Furious Rise)', () => {
  let s = table([{ battlefield: ['Furious Rise', 'Craw Wurm'], library: ['Island', 'Forest', 'Swamp', 'Plains', 'Mountain'] }, {}], { step: 'main2' });
  const playable = (s, name) => legalActions(s, 0).some(a => a.id === find(s, name, 'exile'));
  s = toStep(s, 0, 'end');
  assert.equal(all(s, 'Island', 'exile').length, 1);
  s = toStep(s, 0, 'main1');
  assert.ok(playable(s, 'Island'));
  s = toStep(s, 0, 'end');
  assert.equal(all(s, 'Swamp', 'exile').length, 1, 'next end step: another card (Forest was drawn)');
  s = toStep(s, 0, 'main1');
  assert.ok(playable(s, 'Swamp'));
  assert.ok(!playable(s, 'Island'), 'the first card is no longer playable');
});

test('blocks: granted replacement effects (Animate Replacements$, Continuous AddReplacementEffect; Can\'t Stay Away)', () => {
  let s = table([{ hand: ["Can't Stay Away", 'Lightning Bolt'], graveyard: ['Grizzly Bears'], battlefield: ['Plains', 'Swamp', 'Mountain'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Can't Stay Away") });
  s = drain(s); // the only target
  const bears = find(s, 'Grizzly Bears', 'battlefield');
  assert.ok(bears != null);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = drain(s.decision ? answer(s, [bears]) : s);
  assert.equal(all(s, 'Grizzly Bears', 'exile').length, 1, 'it dies: exiled instead');
  assert.equal(all(s, 'Grizzly Bears', 'graveyard').length, 0);
});

test('blocks: static grants "you can\'t lose the game" (Continuous AddReplacementEffect; Cloudsteel Kirin equipped)', () => {
  let s = table([{ battlefield: ['Cloudsteel Kirin', 'Grizzly Bears'] }, {}]);
  s.objs[find(s, 'Cloudsteel Kirin')].attachedTo = find(s, 'Grizzly Bears');
  s.players[0].life = 0;
  s = settle(pass(s));
  assert.ok(!s.players[0].lost, 'the equipped creature has the replacement');
});

test('blocks: "whenever you lose life for the first time each turn" (trig:LifeLost.FirstTime; Gonti\'s Machinations)', () => {
  let s = table([{ battlefield: ["Gonti's Machinations"] }, {}]);
  loseLife(s, 0, 1); loseLife(s, 0, 2);
  s = drain(pass(s));
  assert.equal(s.players[0].counters?.ENERGY, 1, 'once per turn');
});

test('blocks: recruit (api:Recruit; Bard\'s Company): draw, discard, a nonland card makes a 1/1 Human Soldier', () => {
  const recruit = top => {
    let s = table([{ hand: ["Bard's Company"], battlefield: lands('Island', 2).concat(lands('Plains', 2)), library: [top] }, {}]);
    s = drain(act(s, 0, { type: 'cast', id: find(s, "Bard's Company") }));
    assert.equal(all(s, top, 'graveyard').length, 1, 'drawn and discarded');
    return s.battlefield.filter(id => s.objs[id].token).length;
  };
  assert.equal(recruit('Lightning Bolt'), 1);
  assert.equal(recruit('Forest'), 0, 'a land: no token');
});

test('blocks: cost "Unattach Leonin Bola" on the granted ability (cost:Unattach)', () => {
  let s = table([{ battlefield: ['Leonin Bola', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]);
  const bola = find(s, 'Leonin Bola'), bears = find(s, 'Grizzly Bears');
  s.objs[bola].attachedTo = bears;
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === bears);
  assert.ok(a, 'the equipped creature has the ability');
  s = drain(act(s, 0, a));
  assert.equal(s.objs[find(s, 'Hill Giant')].tapped, true);
  assert.equal(s.objs[bola].attachedTo, null, 'unattached as a cost');
  assert.ok(!legalActions(s, 0).some(x => x.type === 'activate' && x.id === bears), 'gone with the Equipment');
});

test('blocks: "exile target spell. It becomes plotted." (attr:Plotted; Aven Interrupter)', () => {
  let s = table([{ hand: ['Aven Interrupter'], battlefield: lands('Plains', 3) }, { hand: ['Grizzly Bears'], battlefield: lands('Forest', 2) }], { active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = pass(s); // P2 passes, P1 gets priority
  s = act(s, 0, { type: 'cast', id: find(s, 'Aven Interrupter') });
  s = settle(passRound(settle(s))); // the Interrupter resolves, its trigger targets the Bears
  s = settle(passRound(settle(s)));
  const bears = find(s, 'Grizzly Bears', 'exile');
  assert.ok(bears != null && s.objs[bears].plotted != null, 'exiled and plotted');
  assert.ok(!legalActions(s, 1).some(a => a.id === bears), 'not this turn');
  s = toStep(toStep(s, 0, 'main1'), 1, 'main1');
  const a = legalActions(s, 1).find(x => x.id === bears && x.alt === 'Plot');
  assert.ok(a, 'its owner casts it on a later turn without paying its mana cost');
});

test('blocks: "Choose X" modes, X announced first (api:Charm.Announce; Doomsday Confluence)', () => {
  let s = table([{ hand: ['Doomsday Confluence'], battlefield: lands('Swamp', 5) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Doomsday Confluence') });
  assert.equal(s.decision.ask.kind, 'number', 'X first');
  s = answer(s, 2);
  assert.equal(s.decision.ask.kind, 'mode');
  assert.match(s.decision.ask.prompt, /\(1\/2\)$/, 'as many modes as X');
});

test('blocks: "permanent types among cards in your graveyard" (count:Valid$CardTypesPermanent), "inRealZone Graveyard"', () => {
  const s = table([{ graveyard: ['Grizzly Bears', 'Forest', 'Lightning Bolt', 'Dryad Arbor'], battlefield: ['Korvold, Gleeful Glutton'] }, {}]);
  const sa = { ctrl: 0, src: find(s, 'Korvold, Gleeful Glutton'), svars: {} };
  assert.equal(amount(s, sa, 'Count$ValidGraveyard Card.YouOwn$CardTypesPermanent'), 2, 'creature and land; instant is none');
  assert.ok(valid(s, find(s, 'Forest', 'graveyard'), 'Card.inRealZone Graveyard', sa));
});

test('blocks: "deals 2 damage to target creature it\'s blocking" after it is sacrificed (valid:blockedBySourceLKI; Tinder Wall)', () => {
  let s = table([{ battlefield: ['Hill Giant'] }, { battlefield: ['Tinder Wall', 'Mountain', 'Grizzly Bears'] }], { step: 'begincombat' });
  const giant = find(s, 'Hill Giant'), wall = find(s, 'Tinder Wall');
  s = answer(passRound(s), [{ id: giant, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: wall, attacker: giant }]);
  while (s.turn.priority !== 1 || s.decision) s = s.decision ? answerDefault(s) : pass(s);
  const a = legalActions(s, 1).find(x => x.type === 'activate' && x.id === wall && !x.mana);
  assert.ok(a, 'the Hill Giant is a legal target');
  s = act(s, 1, a);
  s = settle(passRound(settle(s)));
  assert.equal(s.objs[giant].damage, 2, 'the target is still legal as it resolves');
});

test('blocks: venture into the dungeon (api:Venture, 701.49; Fates\' Reversal): rooms trigger, the last one completes it (309.6, 309.7)', () => {
  let s = table([{ hand: Array(4).fill("Fates' Reversal"), battlefield: lands('Swamp', 8), library: lands('Island', 10) }, {}]);
  const cast = s => drain(act(s, 0, { type: 'cast', id: find(s, "Fates' Reversal") }));
  s = cast(s);
  const d = s.objs[s.players[0].dungeon];
  assert.equal(d.def, '@lost_mine_of_phandelver', 'the first dungeon by default');
  assert.equal(d.roomName, 'Cave Entrance');
  assert.ok(!legalActions(s, 0).some(a => a.id === d.id), 'not a commander, nothing to cast');
  s = cast(s);
  assert.equal(s.objs[s.players[0].dungeon].roomName, 'Goblin Lair', 'the first branch by default');
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 1, 'the room ability resolved: a Goblin');
  s = cast(cast(s)); // Storeroom, Temple of Dumathoin (draw a card)
  assert.equal(s.players[0].dungeon, undefined, 'completed as the last room ability left the stack');
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'DungeonsCompleted$Amount'), 1);
});

test('blocks: the initiative (api:TakeInitiative, 727; Seasoned Dungeoneer): Undercity, combat damage takes it', () => {
  let s = table([{ hand: ['Seasoned Dungeoneer'], battlefield: lands('Plains', 4), library: ['Plains', 'Island'] }, { battlefield: ['Grizzly Bears'] }]);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Seasoned Dungeoneer') }));
  assert.ok(s.players[0].initiative);
  assert.equal(s.objs[s.players[0].dungeon].def, '@undercity');
  assert.ok(valid(s, 'p0', 'Player.hasInitiative', { ctrl: 0, svars: {} }));
  dealDamage(s, find(s, 'Grizzly Bears'), 'p0', 2, true);
  assert.ok(s.players[1].initiative && !s.players[0].initiative, '727.2: the attacker\'s controller takes it');
  assert.equal(s.objs[s.players[1].dungeon].def, '@undercity');
});

test('blocks: "room abilities of dungeons you own trigger an additional time" (Panharmonicon ValidMode$ RoomEntered; Hama Pashar)', () => {
  let s = table([{ hand: ["Fates' Reversal"], battlefield: ['Hama Pashar, Ruin Seeker', ...lands('Swamp', 2)], library: lands('Island', 5) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, "Fates' Reversal") });
  s = settle(passRound(settle(s)));
  assert.equal(s.stack.length, 2, 'Cave Entrance twice');
});

test('blocks: "target player reveals N cards from their hand and you choose one" (Discard.RevealNumber; Blackmail)', () => {
  let s = table([{ hand: ['Blackmail'], battlefield: lands('Swamp', 1) }, { hand: ['Lightning Bolt', 'Forest', 'Island', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Blackmail') });
  s = answer(s, ['p1']);
  s = passRound(s);
  assert.equal(s.decision.seat, 1, 'the target player chooses what to reveal');
  const shown = [find(s, 'Lightning Bolt', 'hand'), find(s, 'Forest', 'hand'), find(s, 'Island', 'hand')];
  s = answer(s, shown);
  assert.equal(s.decision.seat, 0);
  assert.deepEqual([...s.decision.ask.options].sort(), [...shown].sort(), 'only the revealed cards');
  s = answer(s, [shown[0]]);
  assert.ok(s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Lightning Bolt') && s.players[1].hand.length === 3);
});

test('blocks: "cast as though it had flash if you pay {2} more" (kw:MayFlashCost; Rout)', () => {
  let s = table([{ hand: ['Rout'], battlefield: lands('Plains', 6) }, { battlefield: ['Grizzly Bears'] }]);
  const offer = s => legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Rout'));
  assert.ok(offer(s), 'at sorcery speed for its mana cost');
  s = act(s, 0, { type: 'cast', id: find(s, 'Rout') }); // {3}{W}{W}
  s = drain(s);
  assert.equal(s.battlefield.filter(id => !s.objs[id].tapped && ch(s, s.objs[id]).name === 'Plains').length, 1, 'five lands paid');
  s = table([{ hand: ['Rout'], battlefield: lands('Plains', 6) }, { battlefield: ['Grizzly Bears'] }], { step: 'upkeep' });
  assert.ok(!offer(s), 'at instant speed it costs {5}{W}{W}: six lands are not enough');
  s = table([{ hand: ['Rout'], battlefield: lands('Plains', 7) }, { battlefield: ['Grizzly Bears'] }], { step: 'upkeep' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Rout') }));
  assert.ok(s.battlefield.every(id => ch(s, s.objs[id]).name === 'Plains' && s.objs[id].tapped), 'seven lands paid, the Bears destroyed');
});

test('blocks: phasing (702.26a; Sandbar Crocodile): out in its controller\'s untap step, back in the next one', () => {
  let s = table([{ battlefield: ['Sandbar Crocodile'] }, {}]);
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.equal(s.phased.length, 1, 'phased out');
  assert.ok(!s.battlefield.some(id => ch(s, s.objs[id]).name === 'Sandbar Crocodile'));
  s = toStep(toStep(s, 1, 'main1'), 0, 'main1');
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Sandbar Crocodile'), 'phased in again (not out again the same step)');
});

test('blocks: an effect\'s own imprinted cards (Effect.ImprintCards; Dazzling Reflection): the next damage of that creature is prevented', () => {
  let s = table([{ hand: ['Dazzling Reflection'], battlefield: lands('Plains', 2) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Dazzling Reflection') });
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.players[0].life, 42);
  dealDamage(s, find(s, 'Hill Giant'), 'p0', 3);
  assert.equal(s.players[0].life, 39, 'another creature: not prevented');
  dealDamage(s, find(s, 'Grizzly Bears'), 'p0', 2);
  assert.equal(s.players[0].life, 39, 'prevented');
  dealDamage(s, find(s, 'Grizzly Bears'), 'p0', 2);
  assert.equal(s.players[0].life, 37, 'only the next time');
});

test('blocks: "whenever you put one or more counters on a permanent or player" (trig:CounterPlayerAddedAll; All Will Be One, Generous Patron)', () => {
  let s = table([{ hand: ['Aether Hub'], battlefield: ['All Will Be One'] }, {}]);
  s = act(s, 0, { type: 'play', id: find(s, 'Aether Hub') });
  s = drain(s);
  assert.equal(s.players[0].counters.ENERGY, 1);
  assert.equal(s.players[1].life, 39, 'one energy counter on a player: 1 damage');
  s = table([{ hand: ['Generous Patron'], battlefield: lands('Forest', 3), library: lands('Island', 3) }, { battlefield: ['Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Generous Patron') });
  s = passRound(s);
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1);
  assert.equal(s.players[0].hand.length, 1, 'a counter on a creature you don\'t control: draw');
});

test('blocks: pawprint modes (700.2i; Season of Gathering): up to five {P} worth, a mode more than once, done in the order written', () => {
  let s = table([{ hand: ['Season of Gathering'], battlefield: ['Grizzly Bears', ...lands('Forest', 6)], library: lands('Island', 6) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Season of Gathering') });
  assert.match(s.decision.ask.prompt, /noch 5/);
  s = answer(s, [2]); // draw (3 pawprints)
  assert.deepEqual(s.decision.ask.options.map(o => o.i), [0, 1], 'two left: the 3-pawprint mode is gone');
  s = answer(s, [0]);
  s = answer(s, [0]);
  s = drain(s);
  const bears = s.objs[find(s, 'Grizzly Bears')];
  assert.equal(bears.counters.P1P1, 2, 'the counter mode twice');
  assert.equal(s.players[0].hand.length, 4, 'then draw 4: the counters came first');
});

test('blocks: "if you would lose unspent mana, that mana becomes colorless instead" (repl:LoseMana; Horizon Stone)', () => {
  let s = table([{ battlefield: ['Horizon Stone', 'Forest', 'Mountain'] }, {}]);
  s.players[0].pool = { ...s.players[0].pool, G: 1, R: 2 };
  s = toStep(s, 0, 'begincombat');
  assert.deepEqual(s.players[0].pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 3 });
  s = table([{ battlefield: ['Forest'] }, {}]);
  s.players[0].pool = { ...s.players[0].pool, G: 1 };
  s = toStep(s, 0, 'begincombat');
  assert.equal(s.players[0].pool.C + s.players[0].pool.G, 0, 'without it: lost (500.4)');
});

test('blocks: tokens imprinted on the source (Token.ImprintTokens; Ugin, the Ineffable): when the Spirit leaves, the exiled card goes to hand', () => {
  let s = table([{ battlefield: ['Ugin, the Ineffable'], library: ['Lightning Bolt', 'Island'] }, {}]);
  const ugin = find(s, 'Ugin, the Ineffable');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.id === ugin && a.type === 'activate')));
  const spirit = s.battlefield.find(id => s.objs[id].token);
  assert.ok(spirit != null && s.exile.length === 1, 'a Spirit and a face-down exiled card');
  assert.ok(!s.players[0].hand.length);
  move(s, spirit, 'graveyard');
  s = drain(s);
  assert.ok(s.players[0].hand.some(id => ch(s, s.objs[id]).name === 'Lightning Bolt'), 'the exiled card is put into your hand');
});

test('blocks: "remove a lore counter from each of any number of Sagas you control" (RemoveCounter.Choices, RememberAmount; Garnet)', () => {
  let s = table([{ battlefield: ['Garnet, Princess of Alexandria', 'The Eldest Reborn', 'History of Benalia'] }, {}], { step: 'begincombat' });
  const garnet = find(s, 'Garnet, Princess of Alexandria'), sagas = [find(s, 'The Eldest Reborn'), find(s, 'History of Benalia')];
  for (const id of sagas) s.objs[id].counters = { LORE: 1 };
  s = answer(passRound(s), [{ id: garnet, target: 'p1' }]);
  s = passRound(s);
  assert.match(s.decision.ask.prompt, /Marken entfernen/);
  assert.deepEqual([...s.decision.ask.options].sort(), [...sagas].sort());
  s = answer(s, [sagas[0]]);
  s = settle(s);
  assert.equal(s.objs[sagas[0]].counters.LORE, 0);
  assert.equal(s.objs[sagas[1]].counters.LORE, 1, 'the other one not chosen');
  assert.equal(s.objs[garnet].counters.P1P1, 1, 'one +1/+1 counter per lore counter removed');
});

test('blocks: "a creature card and/or a land card from among them" (DigMultiple; Gift of the Gargantuan): one of each', () => {
  let s = table([{ hand: ['Gift of the Gargantuan'], battlefield: lands('Forest', 3), library: ['Grizzly Bears', 'Hill Giant', 'Forest', 'Lightning Bolt', 'Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Gift of the Gargantuan') });
  s = passRound(s);
  const [bears, giant, forest, bolt] = s.players[0].library.slice(0, 4);
  assert.ok(!s.decision.ask.options.includes(bolt), 'only creature or land cards');
  assert.deepEqual(s.decision.ask.default, [bears, forest], 'default: the first of each');
  assert.throws(() => answer(s, [bears, giant]), /Höchstens eine Karte jeder Art/);
  s = settle(answer(s, [giant, forest]));
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name).sort(), ['Forest', 'Hill Giant']);
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Island', 'the rest on the bottom');
});

test('blocks: player counts over any player reference (Tymna, Chandra\'s Incinerator, Sword of War and Peace, Lolth)', () => {
  const s = table([{ battlefield: ['Grizzly Bears'] }, { hand: ['Forest', 'Island'] }, {}, {}]);
  const bears = find(s, 'Grizzly Bears');
  dealDamage(s, bears, 'p1', 2, true);
  dealDamage(s, bears, 'p2', 3);
  const sa = { ctrl: 0, svars: {} };
  assert.equal(amount(s, sa, 'PlayerCountRegisteredOpponents$HasPropertywasDealtCombatDamageThisTurn'), 1, 'Tymna: one opponent dealt combat damage');
  assert.equal(amount(s, sa, 'PlayerCountRegisteredOpponents$NonCombatDamageDealtThisTurn'), 3, 'Chandra\'s Incinerator');
  const trig = { ...sa, trig: { Target: ['p1'] } };
  assert.equal(amount(s, trig, 'TriggeredTarget$CardsInHand'), 2, 'Sword of War and Peace');
  assert.equal(amount(s, trig, 'TriggeredTarget$LifeLostThisTurn'), 2, 'Lolth');
  assert.equal(amount(s, { ...sa, targetsFor: () => ['p2'] }, 'TargetedPlayer$DamageThisTurn'), 3, 'Knollspine Dragon');
});

test('user report: "Loyalty:X" enters with X loyalty counters (Nissa, Steward of Elements)', () => {
  let s = table([{ hand: ['Nissa, Steward of Elements'], battlefield: [...lands('Forest', 3), ...lands('Island', 2)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Nissa, Steward of Elements') });
  s = settle(passRound(answer(s, 3)));
  const nissa = find(s, 'Nissa, Steward of Elements');
  assert.equal(s.objs[nissa].zone, 'battlefield');
  assert.equal(s.objs[nissa].counters.LOYALTY, 3, 'X = 3');
});

test('blocks: "X is 1 plus the exiled creature\'s mana value" (count:Exiled.CardManaCost; Food Chain)', () => {
  let s = table([{ battlefield: ['Food Chain', 'Hill Giant'], hand: ['Serra Angel'] }, {}]);
  const ab = legalActions(s, 0).find(a => a.id === find(s, 'Food Chain') && a.type === 'activate');
  s = settle(act(s, 0, ab));
  assert.ok(s.exile.some(id => ch(s, s.objs[id]).name === 'Hill Giant'));
  const pool = s.players[0].pool, restricted = s.players[0].restricted || [];
  assert.equal(Object.values(pool).reduce((a, b) => a + b, 0) + restricted.length, 5, '1 + mana value 4');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Serra Angel')), 'a creature spell can be cast with it');
});

test('user report: cards playable from exile are marked with their source (view.playFrom; The Temporal Anchor)', () => {
  let s = table([{ battlefield: ['The Temporal Anchor', ...lands('Mountain', 2)], library: ['Lightning Bolt'] }, {}]);
  const a = find(s, 'The Temporal Anchor'), id = s.players[0].library[0];
  const ex = move(s, id, 'exile', { by: a });
  assert.equal(view(s, 0).playFrom[ex.id], 'The Temporal Anchor');
  assert.ok(view(s, 0).actions.some(x => x.type === 'cast' && x.id === ex.id), 'castable on your turn');
  assert.equal(view(s, 1).playFrom[ex.id], undefined, 'not for the opponent');
  s = toStep(s, 1, 'main1');
  assert.equal(view(s, 0).playFrom[s.exile.find(x => ch(s, s.objs[x]).name === 'Lightning Bolt')], 'The Temporal Anchor', 'still marked on an opponent\'s turn');
});

test('user report: "every creature type" is one phrase in the view, not ~290 names (Maskwood Nexus)', () => {
  const s = table([{ battlefield: ['Maskwood Nexus', 'Grizzly Bears'] }, {}]);
  const c = view(s, 0).objs[find(s, 'Grizzly Bears')].ch;
  assert.ok(c.allCreatureTypes);
  assert.deepEqual(c.subtypes, []);
  assert.equal(view(s, 0).objs[find(s, 'Maskwood Nexus')].ch.allCreatureTypes, undefined);
});

test('user report: Spawning Kraken triggers for creatures typed by Maskwood Nexus and Leyline of Transformation; tapped Kenessos still activates', () => {
  let s = table([{ battlefield: ['Spawning Kraken', 'Maskwood Nexus', 'Leyline of Transformation', 'Grizzly Bears', 'Fencing Ace', 'Kenessos, Priest of Thassa', ...lands('Island', 4)], library: ['Island', 'Island'] }, { library: lands('Island', 3) }], { step: 'begincombat' });
  s.objs[find(s, 'Leyline of Transformation')].chosen = { type: 'Kraken' };
  const atk = ['Spawning Kraken', 'Grizzly Bears', 'Fencing Ace', 'Kenessos, Priest of Thassa'].map(n => ({ id: find(s, n), target: 'p1' }));
  s = answer(passRound(s), atk);
  for (let n = 0; n < 40 && s.turn.step !== 'main2'; n++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 5, 'one 9/9 per damage event (double strike twice)');
  const k = find(s, 'Kenessos, Priest of Thassa');
  assert.ok(s.objs[k].tapped);
  assert.ok(legalActions(s, 0).some(a => a.type === 'activate' && a.id === k), 'its ability has no {T}');
});

test('blocks: cards put into a library together are ordered by you, first chosen highest (401.4; Hallowed Burial to the bottom)', () => {
  let s = table([{ hand: ['Hallowed Burial'], battlefield: ['Grizzly Bears', 'Hill Giant', ...lands('Plains', 5)], library: ['Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Hallowed Burial') });
  let order;
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.kind === 'order') { order = [...q.options].reverse().map(id => ch(s, s.objs[id]).name); s = answer(s, [...q.options].reverse()); }
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(order.length, 2);
  assert.deepEqual(s.players[0].library.map(id => ch(s, s.objs[id]).name), ['Island', ...order]);
});

test('blocks: "if mana from a Treasure / three mana from creatures was spent to cast it" (ManaFrom<Valid>[_N]; Smaug, Inga and Esika)', () => {
  const castBolt = (srcs) => {
    let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Smaug, Wicked Worm', ...srcs], library: lands('Island', 3) }, {}], { step: 'main1' });
    if (!srcs.length) createToken(s, '@c_a_treasure_sac', 0);
    const hand = s.players[0].hand.length;
    s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
    s = drain(s);
    return s.players[0].hand.length - hand;
  };
  assert.equal(castBolt([]), 0, 'paid with a Treasure: the bolt left, a card drawn (Smaug)');
  assert.equal(castBolt(['Mountain']), -1, 'paid with a land: no card');
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Inga and Esika', 'Grizzly Bears', 'Llanowar Elves', 'Elvish Archers', ...lands('Forest', 1)], library: lands('Island', 3) }, {}], { step: 'main1' });
  const hand = s.players[0].hand.length;
  s = act(s, 0, { type: 'cast', id: find(s, 'Hill Giant') });
  s = drain(s);
  assert.equal(s.objs[find(s, 'Hill Giant')]?.zone, 'battlefield');
  assert.equal(s.players[0].hand.length - hand, 0, 'three or more mana from creatures: the giant left, a card drawn');
});

test('blocks: the cards exiled as a cost (Defined$ ExiledCards; Jhoira of the Ghitu suspends a card from hand)', () => {
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Jhoira of the Ghitu', ...lands('Mountain', 2)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Jhoira of the Ghitu')));
  s = drain(s);
  const g = s.exile.find(id => ch(s, s.objs[id]).name === 'Hill Giant');
  assert.equal(s.objs[g].counters.TIME, 4);
  assert.ok(ch(s, s.objs[g]).keywords.some(k => k.startsWith('Suspend')), 'it gains suspend');
  s = drain(toStep(s, 0, 'draw'));
  assert.equal(s.objs[current(s, g)].counters.TIME, 3, 'a time counter off in your upkeep');
});

test('blocks: small properties (islandwalk, Blinkmoth, lands played, dealt combat damage, attacked by it, the enchanted player\'s cards)', () => {
  let s = table([{ battlefield: ['Stormtide Leviathan', 'Grizzly Bears', 'Segovian Leviathan', 'Blinkmoth Nexus', 'Island'], hand: ['Forest'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = -1; // no summoning sickness
  assert.equal(cantAttack(s, find(s, 'Grizzly Bears'), 'p1'), true, 'Stormtide: no flying, no islandwalk');
  assert.equal(cantAttack(s, find(s, 'Segovian Leviathan'), 'p1'), false, 'islandwalk (hasKeywordLandwalk:Island)');
  const nexus = find(s, 'Blinkmoth Nexus'), sa = { ctrl: 0, src: find(s, 'Stormtide Leviathan'), svars: {} };
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === nexus && a.ab === 'A1')));
  assert.ok(valid(s, nexus, 'Creature.Blinkmoth', sa), 'Blinkmoth is a creature type (only an effect gives it)');
  assert.equal(amount(s, sa, 'PlayerCountPropertyYou$LandsPlayed'), 0);
  s = act(s, 0, { type: 'play', id: find(s, 'Forest') });
  assert.equal(amount(s, sa, 'PlayerCountPropertyYou$LandsPlayed'), 1, 'River of Tears');
  const bears = find(s, 'Grizzly Bears'), seg = find(s, 'Segovian Leviathan');
  thisTurn(s).damage = [[seg, 'p1', true, 3], [bears, 'p1', false, 2]];
  thisTurn(s).attacked = [[seg, 0, 1]];
  assert.ok(valid(s, seg, 'Creature.dealtCombatDamageThisTurn', sa) && !valid(s, bears, 'Creature.dealtCombatDamageThisTurn', sa), 'Witch-king: combat damage only');
  assert.ok(valid(s, 'p1', 'Player.attackedBySourceThisTurn', { ...sa, src: seg }) && !valid(s, 'p1', 'Player.attackedBySourceThisTurn', sa), 'Angel of Destiny');
  s.objs[sa.src].attachedTo = 'p1'; // as if an Aura enchanted P2
  assert.ok(valid(s, find(s, 'Hill Giant'), 'Card.EnchantedPlayerOwn', sa) && valid(s, find(s, 'Hill Giant'), 'Card.EnchantedPlayerCtrl', sa) && !valid(s, bears, 'Card.EnchantedPlayerOwn', sa));
});

test('blocks: end the turn (723.1; Sundial of the Infinite): spells on the stack exiled, on to the cleanup step', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Sundial of the Infinite', ...lands('Forest', 3)] }, { library: lands('Island', 3) }], { step: 'main1' });
  const n = s.turn.n;
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Sundial of the Infinite')));
  s = settle(passRound(s));
  assert.ok(s.exile.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), 'the spell is exiled (723.1a)');
  assert.equal(s.stack.length, 0);
  assert.equal(s.turn.active, 1, 'the next turn began');
  assert.equal(s.turn.n, n + 1);
  assert.ok(!s.log.some(l => /Endsegment/.test(l)));
});

test('blocks: decayed (702.147a): can\'t block; sacrificed at end of combat after it attacks', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { library: lands('Island', 3) }], { step: 'begincombat' });
  const z = createToken(s, '@b_2_2_zombie_decayed', 0).id;
  s.objs[z].since = -1;
  assert.equal(canBlock(s, s.objs[z], s.objs[find(s, 'Grizzly Bears')]), false);
  s = answer(passRound(s), [{ id: z, target: 'p1' }]);
  for (let n = 0; n < 20 && s.turn.step !== 'main2'; n++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 38);
  assert.equal(s.objs[z], undefined, 'sacrificed at end of combat');
});

test('blocks: counts and choices (Enchanted$CardPower, Remembered$CardTypes, TargetedPlayer$Valid; Primal Amulet may remove its counters, Glacial Chasm)', () => {
  let s = table([{ battlefield: ['Hill Giant', 'Grizzly Bears', 'Primal Amulet', ...lands('Island', 2)], hand: ['Opt', 'Glacial Chasm'], graveyard: ['Shock', 'Grizzly Bears'], library: lands('Island', 3) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const giant = find(s, 'Hill Giant'), amulet = find(s, 'Primal Amulet'), sa = { ctrl: 0, src: amulet, svars: {}, remembered: [] };
  s.objs[amulet].attachedTo = giant; // as if it enchanted the giant (Pain for All)
  assert.equal(amount(s, sa, 'Enchanted$CardPower'), 3);
  s.objs[amulet].attachedTo = null;
  assert.equal(amount(s, { ...sa, remembered: [...s.players[0].graveyard] }, 'Remembered$CardTypes'), 2, 'instant and creature (Kefka)');
  assert.equal(amount(s, { ...sa, targetsFor: () => ['p1'] }, 'TargetedPlayer$Valid Creature.YouCtrl'), 1, 'creatures that player controls (Pact of the Serpent)');
  assert.equal(amount(s, { ...sa, targetsFor: () => ['p0'] }, 'TargetedPlayer$Valid Creature.YouCtrl'), 2);
  s.objs[amulet].counters = { CHARGE: 3 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Opt') });
  let asked = 0;
  while (s.stack.length || s.decision) {
    const q = s.decision?.ask;
    if (q?.kind === 'yesno' && /CHARGE/.test(q.prompt)) { asked++; s = answer(s, true); }
    else s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(asked, 1, 'you may remove the counters');
  assert.equal(ch(s, s.objs[current(s, amulet)]).name, 'Primal Wellspring', 'removed: it transforms');
  const lands0 = s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Land')).length;
  s = drain(act(s, 0, { type: 'play', id: find(s, 'Glacial Chasm') }));
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Land')).length, lands0, 'Glacial Chasm: one land sacrificed (ChangeNum$ 1)');
});

test('blocks: Lavinia (CantBeCast cmcGT$ Land), Cloudstone Curio (sharesPermanentTypeWith), Magewright\'s Stone (hasAbility Activated.hasTapCost)', () => {
  let s = table([{ battlefield: ['Lavinia, Azorius Renegade', 'Llanowar Elves', 'Grizzly Bears', 'Sol Ring'] }, { hand: ['Divination', 'Shock'], battlefield: ['Island', 'Mountain'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} };
  s.turn.active = 1; s.turn.priority = 1;
  const acts = legalActions(s, 1).filter(a => a.type === 'cast').map(a => ch(s, s.objs[a.id]).name);
  assert.ok(!acts.includes('Divination') && acts.includes('Shock'), 'mana value 3 > 2 lands: not castable; 1 is');
  assert.ok(valid(s, find(s, 'Llanowar Elves'), 'Creature.Other+sharesPermanentTypeWith', sa) && !valid(s, find(s, 'Sol Ring'), 'Permanent.sharesPermanentTypeWith', sa));
  assert.ok(valid(s, find(s, 'Llanowar Elves'), 'Creature.hasAbility Activated.hasTapCost', sa) && !valid(s, find(s, 'Grizzly Bears'), 'Creature.hasAbility Activated.hasTapCost', sa));
});

test('blocks: ripple (702.60a; Thrumming Stone): reveal the top four, cast those with the same name free, the rest to the bottom', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Thrumming Stone', 'Mountain'], library: ['Lightning Bolt', 'Island', 'Lightning Bolt', 'Forest', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = drain(s);
  assert.equal(s.players[1].life, 40 - 9, 'three bolts: the cast one and two rippled');
  assert.equal(s.players[0].library.length, 3);
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Plains', 'the fifth card stays on top');
  assert.deepEqual(s.players[0].library.slice(1).map(id => ch(s, s.objs[id]).name).sort(), ['Forest', 'Island'], 'the rest on the bottom');
});

test('blocks: TopOfLibraryCMC, ChosenCard$CardManaCost, DefendingPlayer, LostLifeThisTurn; Titan\'s Presence compares with the revealed card', () => {
  let s = table([{ hand: ["Titan's Presence", 'Wurmcoil Engine'], battlefield: ['Bane of Bala Ged', ...lands('Wastes', 3)], library: ['Lightning Bolt'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  const bane = find(s, 'Bane of Bala Ged'), sa = { ctrl: 0, src: bane, svars: {} };
  assert.equal(amount(s, sa, 'Count$TopOfLibraryCMC'), 1, 'Counterbalance');
  assert.equal(amount(s, { ...sa, chosen: { cards: [find(s, 'Wurmcoil Engine')] } }, 'ChosenCard$CardManaCost'), 6, 'Stinging Study');
  s.combat = { attackers: { [bane]: { target: 'p2' } } };
  assert.deepEqual(defined(s, sa, 'DefendingPlayer'), ['p2']);
  s.combat = null;
  loseLife(s, 1, 2);
  assert.ok(valid(s, 'p1', 'Opponent.LostLifeThisTurn', sa) && !valid(s, 'p2', 'Opponent.LostLifeThisTurn', sa), 'Papalymo Totolymo');
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Titan's Presence") }));
  assert.equal(s.objs[find(s, 'Grizzly Bears')]?.zone ?? 'exile', 'exile', 'power 2 <= revealed power 6: exiled');
});

test('blocks: undaunted (702.125a): {1} less for each opponent', () => {
  let s = table([{ hand: ['Sublime Exhalation'], battlefield: lands('Plains', 4) }, {}, {}, {}], { step: 'main1' });
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast'), '{6}{W} minus 3 opponents: four Plains are enough');
  s.players[3].lost = true;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'a player who left the game is no opponent');
});

test('blocks: forage (701.61a): exile three cards from your graveyard or sacrifice a Food', () => {
  let s = table([{ battlefield: ['Thornvault Forager'], graveyard: ['Shock', 'Opt'] }, {}], { step: 'main1' });
  const forager = find(s, 'Thornvault Forager'), forage = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === forager && a.ab === 'A1');
  assert.ok(!forage(), 'two cards and no Food: cannot forage');
  createToken(s, '@c_a_food_sac', 0);
  assert.ok(forage());
  s = settle(act(s, 0, forage()));
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).subtypes.includes('Food')).length, 0, 'the Food was sacrificed');
  assert.equal(Object.values(s.players[0].pool).reduce((a, b) => a + b, 0), 2, 'two mana');
  s = table([{ battlefield: ['Thornvault Forager'], graveyard: ['Shock', 'Opt', 'Opt'] }, {}], { step: 'main1' });
  s = settle(act(s, 0, legalActions(s, 0).find(a => a.ab === 'A1')));
  assert.equal(s.players[0].graveyard.length, 0, 'three cards exiled instead');
});

test('blocks: cost "an opponent gains N life" (Invigorate) and "each other player gains N life" (Reverent Silence)', () => {
  let s = table([{ hand: ['Invigorate', 'Reverent Silence'], battlefield: ['Forest', 'Grizzly Bears'] }, {}, {}], { step: 'main1' });
  s.objs[find(s, 'Forest')].tapped = true;
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Invigorate'))));
  assert.deepEqual(s.players.map(p => p.life), [40, 43, 40], 'one opponent gains 3');
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 6);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Reverent Silence'))));
  assert.deepEqual(s.players.map(p => p.life), [40, 49, 46], 'each other player gains 6');
});

test('blocks: web-slinging (702.188a): pay the cost and return a tapped creature you control', () => {
  let s = table([{ hand: ['Spider-Man, Web-Slinger'], battlefield: ['Plains', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const cast = () => legalActions(s, 0).find(a => a.type === 'cast' && a.alt);
  assert.ok(!cast(), 'no tapped creature');
  s.objs[find(s, 'Grizzly Bears')].tapped = true;
  assert.ok(cast());
  s = settle(act(s, 0, cast()));
  s = drain(s);
  assert.ok(s.players[0].hand.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), 'returned to hand');
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Spider-Man, Web-Slinger'), 'for {W}');
});

test('blocks: SharesColorWithOther (Sphinx\'s Tutelage), Count$Foretold (Haunting Voyage), SVar$ of any name (Flow State)', () => {
  const s = table([{ graveyard: ['Shock', 'Lightning Bolt', 'Opt'], hand: ['Haunting Voyage'] }, {}], { step: 'main1' });
  const [shock, bolt, opt] = s.players[0].graveyard, hv = find(s, 'Haunting Voyage'), sa = { ctrl: 0, src: hv, svars: { Z1: 'Count$ValidGraveyard Instant.YouOwn/LimitMax.1', Z2: 'Count$ValidGraveyard Sorcery.YouOwn/LimitMax.1' }, remembered: [shock, bolt, opt] };
  assert.ok(valid(s, shock, 'Card.nonLand+SharesColorWithOther Remembered', sa) && !valid(s, opt, 'Card.nonLand+SharesColorWithOther Remembered', sa));
  assert.equal(amount(s, sa, 'Count$Foretold.1.0'), 0);
  s.objs[hv].alt = 'Foretell';
  assert.equal(amount(s, sa, 'Count$Foretold.1.0'), 1);
  assert.equal(amount(s, sa, 'SVar$Z1/Plus.Z2'), 1, 'one instant type, no sorcery');
});

test('blocks: Fractured Identity (NonTargetedController, a copy for each), GreatestCardPower, withMoreLandsThanYou, milledThisTurn, CardController, TriggerRemembered$Amount', () => {
  let s = table([{ hand: ['Fractured Identity'], battlefield: ['Plains', 'Island', 'Swamp', ...lands('Wastes', 3), 'Hill Giant'], library: ['Forest'] }, { battlefield: ['Grizzly Bears', ...lands('Forest', 7)] }, {}], { step: 'main1' });
  const giant = find(s, 'Hill Giant'), bears = find(s, 'Grizzly Bears'), sa = { ctrl: 0, src: giant, svars: {}, remembered: [giant, bears] };
  assert.equal(amount(s, sa, 'RememberedLKI$GreatestCardPower'), 3, 'Shadowgrange Archfiend');
  assert.equal(amount(s, sa, 'TriggerRemembered$Amount'), 2);
  assert.deepEqual(defined(s, sa, 'CardController'), ['p0']);
  assert.ok(valid(s, 'p1', 'Player.withMoreLandsThanYou', sa) && !valid(s, 'p2', 'Player.withMoreLandsThanYou', sa), "Cartographer's Hawk");
  mill(s, 0, 1);
  assert.ok(valid(s, s.players[0].graveyard[0], 'Land.milledThisTurn', sa), 'Tato Farmer');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Fractured Identity') }));
  const copies = s.battlefield.filter(id => s.objs[id].token && ch(s, s.objs[id]).name === 'Grizzly Bears').map(id => s.objs[id].ctrl).sort();
  assert.deepEqual(copies, [0, 2], 'each player other than its controller gets a copy');
});

test('user report: the automatic payment counts Utopia Sprawl\'s extra mana (4 lands, one enchanted: 5 mana)', () => {
  let s = table([{ hand: ['Thragtusk', 'Hill Giant'], battlefield: [...lands('Forest', 4), 'Utopia Sprawl'] }, {}], { step: 'main1' });
  const sprawl = find(s, 'Utopia Sprawl'), forest = find(s, 'Forest');
  s.objs[sprawl].attachedTo = forest; s.objs[sprawl].chosen = { color: 'R' };
  const castable = n => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, n));
  assert.ok(castable('Thragtusk') && castable('Hill Giant'), '{4}{G} and {3}{R}: the red comes from the Sprawl');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Hill Giant') }));
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Hill Giant'));
  assert.ok(s.objs[forest].tapped, 'the enchanted Forest was tapped for it');
});

test('user report: a "you may … target" trigger can be declined by choosing no target (Soulherder)', () => {
  const start = () => { let s = table([{ battlefield: ['Soulherder', 'Grizzly Bears'] }, {}], { step: 'main2' }); for (let i = 0; i < 20 && !s.decision; i++) s = pass(s); return s; };
  let s = start();
  const bears = find(s, 'Grizzly Bears');
  assert.equal(s.decision?.ask.min, 0, 'the target choice can stay empty');
  s = drain(answer(s, []));
  assert.ok(s.objs[bears]?.zone === 'battlefield', 'declined: the bears were not blinked');
  s = start();
  s = answer(s, [bears]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) { assert.notEqual(s.decision?.ask.kind, 'yesno', 'no second question'); s = s.decision ? answerDefault(s) : pass(s); }
  assert.ok(!s.objs[bears] || s.objs[bears].zone !== 'battlefield', 'chosen: blinked (new object)');
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'));
});

test('user report: Commander Spock shows the revealed top card even when it can\'t be cast', () => {
  let seen = null;
  let s = table([{ hand: ['Commander Spock'], battlefield: [...lands('Forest', 2), ...lands('Plains', 2), ...lands('Island', 2)], library: ['Craw Wurm', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Commander Spock') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    if (s.decision?.ask.kind === 'look') seen = s.decision.ask.options.map(id => ch(s, s.objs[id]).name);
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(seen, ['Craw Wurm'], 'mana value 6 > 3 different land names: not castable, but shown');
});

test('fuzz 58: counters removed as a cost (Geometric Nexus), combat damage to a creature (Thirsting Axe)', () => {
  let s = table([{ battlefield: ['Geometric Nexus', ...lands('Wastes', 6), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const nexus = find(s, 'Geometric Nexus');
  s.objs[nexus].counters = { CHARGE: 4 };
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === nexus)));
  const construct = s.battlefield.find(id => s.objs[id].token);
  assert.equal(s.objs[construct]?.counters.P1P1, 4, 'a 0/0 Construct with X +1/+1 counters');
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant'), sa = { ctrl: 0, src: bears, svars: {} };
  thisTurn(s).damage = [[bears, 'p1', true, 2]];
  assert.ok(valid(s, bears, 'Creature.dealtCombatDamageThisTurn', sa) && !valid(s, bears, 'Creature.dealtCombatDamageThisTurn Creature', sa));
  thisTurn(s).damage.push([bears, giant, true, 2]);
  assert.ok(valid(s, bears, 'Creature.dealtCombatDamageThisTurn Creature', sa));
});

test('blocks: NextPlayerToYourRight, NonTriggeredCardController, OppNonRememberedController, !TriggeredActivator, Equipped$CardCounters, CommanderCastFromCommandZone; Reins of Power', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Bonesplitter', ...lands('Island', 4)], hand: ['Reins of Power'] }, { battlefield: ['Hill Giant'] }, {}, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant'), bone = find(s, 'Bonesplitter'), sa = { ctrl: 0, src: bears, svars: {}, remembered: [giant], trig: { Card: [giant], Activator: ['p1'] } };
  assert.deepEqual(defined(s, sa, 'NextPlayerToYourRight'), ['p3'], "Bucknard's Everfull Purse");
  assert.deepEqual(defined(s, sa, 'NonTriggeredCardController'), ['p0', 'p2', 'p3'], 'Zenith Chronicler');
  assert.deepEqual(defined(s, sa, 'OppNonRememberedController'), ['p2', 'p3'], 'Fandaniel');
  assert.ok(!valid(s, 'p1', 'Player.!TriggeredActivator', sa) && valid(s, 'p2', 'Player.!TriggeredActivator', sa), 'The Lord of Pain');
  s.objs[bone].attachedTo = bears; s.objs[bears].counters = { P1P1: 2, LOYALTY: 3 };
  assert.equal(amount(s, { ...sa, src: bone }, 'Equipped$CardCounters.ALL'), 5, 'Luxior');
  s.cards[s.objs[giant].card].tax = 2;
  assert.equal(amount(s, sa, 'TriggeredCard$CommanderCastFromCommandZone'), 2, 'Study Hall');
  s.objs[bears].tapped = s.objs[giant].tapped = true;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Reins of Power') }));
  assert.ok(!s.objs[bears].tapped && !s.objs[giant].tapped, 'untaps both sides');
  assert.deepEqual([s.objs[bears].ctrl, s.objs[giant].ctrl], [1, 0], 'and swaps control');
});

test('blocks: prowl (702.76a): the prowl cost after combat damage to a player by a creature sharing a type', () => {
  let s = table([{ hand: ["Auntie's Snitch"], battlefield: ['Swamp', 'Swamp', 'Goblin Lackey', 'Grizzly Bears'] }, {}], { step: 'main2' });
  const prowl = () => legalActions(s, 0).some(a => a.type === 'cast' && a.alt === 'Prowl');
  assert.ok(!prowl(), 'no combat damage yet');
  thisTurn(s).damage = [[find(s, 'Grizzly Bears'), 'p1', true, 2]];
  assert.ok(!prowl(), 'a Bear is no Goblin or Rogue');
  thisTurn(s).damage.push([find(s, 'Goblin Lackey'), 'p1', true, 1]);
  assert.ok(prowl(), 'a Goblin dealt combat damage: {1}{B}');
  s = table([{ hand: ['Ghalta, Primal Hunger'], battlefield: ['Hunting Velociraptor', ...lands('Mountain', 3)] }, {}], { step: 'main2' });
  thisTurn(s).damage = [[find(s, 'Hunting Velociraptor'), 'p1', true, 3]];
  assert.ok(prowl(), 'granted to Dinosaur spells (on the stack) counts while it is in hand');
});

test('blocks: offering (702.48a): sacrifice a Fox, pay the difference, at instant speed', () => {
  let s = table([{ hand: ['Patron of the Kitsune'], battlefield: ['Eight-and-a-Half-Tails', ...lands('Plains', 5)] }, {}], { step: 'main1' });
  s.turn.active = 1; s.turn.priority = 0; // the opponent's turn
  const offer = () => legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Offering');
  assert.ok(offer(), '{5}{W}{W} minus {W}{W}: five Plains, on another turn');
  s = drain(act(s, 0, offer()));
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Patron of the Kitsune'));
  assert.ok(s.players[0].graveyard.some(id => ch(s, s.objs[id]).name === 'Eight-and-a-Half-Tails'), 'the Fox was sacrificed');
});

test('fuzz 59: a target-dependent cost offers only targets it can pay for (Ghostfire Blade: equip {1} to a colorless creature)', () => {
  let s = table([{ battlefield: ['Ghostfire Blade', 'Ornithopter', 'Grizzly Bears', 'Wastes'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Ghostfire Blade')));
  if (s.decision) assert.deepEqual(s.decision.ask.options, [find(s, 'Ornithopter')], 'not the Bears: {3} is too much');
  s = drain(s);
  assert.equal(s.objs[find(s, 'Ghostfire Blade')].attachedTo, find(s, 'Ornithopter'));
});

test('blocks: player counts (PlayerCount, DefinedRegistered, RememberedOwner, Counters.Poison, …ThisTurnBy Zombie GE1)', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Walking Corpse'] }, { hand: ['Island'] }, {}], { step: 'main2' });
  const bears = find(s, 'Grizzly Bears'), zombie = find(s, 'Walking Corpse'), sa = { ctrl: 0, src: bears, svars: {}, remembered: ['p1', bears] };
  thisTurn(s).damage = [[zombie, 'p1', true, 2], [bears, 'p2', true, 2]];
  assert.equal(amount(s, sa, 'PlayerCountDefinedRegistered$HasPropertywasDealtCombatDamageThisTurnBy Zombie GE1'), 1, 'Lost Monarch of Ifnir');
  assert.equal(amount(s, sa, 'PlayerCountRegisteredOpponents$HasPropertywasDealtCombatDamageThisTurnBy Creature GE1'), 2);
  assert.equal(amount(s, sa, 'PlayerCount$HasPropertyHasCardsInHand_Card_LE1'), 3, 'Aclazotz: everyone has at most one card');
  s.players[1].poison = 3;
  assert.equal(amount(s, sa, 'PlayerCountRemembered$Counters.Poison'), 3, 'Phyresis Outbreak');
  assert.equal(amount(s, { ...sa, remembered: [bears, zombie] }, 'PlayerCountRememberedOwner$Amount'), 1, 'Tempting Contract: two tokens, one owner');
});

test("blocks: FinishedEndOfTurnsThisTurn: Y'shtola Rhul adds one extra end step, only after the first", () => {
  let s = table([{ battlefield: ["Y'shtola Rhul", 'Grizzly Bears'] }, {}], { step: 'main2' });
  for (const turn = s.turn.n; s.turn.n === turn;) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.log.filter(l => l === "Auslöser: Y'shtola Rhul").length, 2, 'it triggers in both end steps; no third one (513.1)');
  assert.equal(s.objs[find(s, 'Grizzly Bears')]?.zone ?? 'battlefield', 'battlefield');
});

test('blocks: TriggerObjectsCards$CardPower: The Skullspore Nexus counts the total power as they last existed', () => {
  let s = table([{ battlefield: ['The Skullspore Nexus', 'Hill Giant', 'Grizzly Bears', 'Glorious Anthem', ...lands('Swamp', 4)], hand: ['Damnation'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Damnation') }));
  const t = s.battlefield.map(id => ch(s, s.objs[id])).find(c => c.subtypes.includes('Fungus'));
  assert.deepEqual([t?.p, t?.t], [8, 8], '4 + 3 with the Anthem, then the Anthem pumps the token: 7/7 + 1');
});

test('blocks: Activator$ Player (602.2): an opponent activates Xantcha; its controller loses 2 life, the activator draws', () => {
  let s = table([{ battlefield: ['Xantcha, Sleeper Agent'] }, { battlefield: lands('Island', 3), library: ['Island'] }], { step: 'main1' });
  s.turn.active = 1; s.turn.priority = 1;
  const a = legalActions(s, 1).find(a => a.type === 'activate' && a.id === find(s, 'Xantcha, Sleeper Agent'));
  assert.ok(a, 'offered to the opponent');
  assert.equal(legalActions(s, 1).filter(x => x.type === 'activate' && x.id === find(s, 'Xantcha, Sleeper Agent')).length, 1, 'only that ability');
  const hand = s.players[1].hand.length;
  s = drain(act(s, 1, a));
  assert.equal(s.players[0].life, 38, "Xantcha's controller");
  assert.equal(s.players[1].hand.length, hand + 1, 'the activator draws');
});

test('fuzz 60: ThisTurnActivated loyalty abilities (The Chain Veil); domain landwalk (Magnigoth Treefolk)', () => {
  let s = table([{ battlefield: ['Magnigoth Treefolk', 'Forest', 'Island'] }, { battlefield: ['Grizzly Bears', 'Island'] }], { step: 'main1' });
  const o = n => s.objs[find(s, n)];
  assert.ok(!canBlock(s, o('Grizzly Bears'), o('Magnigoth Treefolk')), 'islandwalk: the defender has an Island');
  s = table([{ battlefield: ['Magnigoth Treefolk', 'Forest'] }, { battlefield: ['Grizzly Bears', 'Island'] }], { step: 'main1' });
  assert.ok(canBlock(s, o('Grizzly Bears'), o('Magnigoth Treefolk')), 'only forestwalk');
  s = table([{ battlefield: ['The Chain Veil', 'Jace Beleren'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'The Chain Veil'), svars: {} };
  assert.equal(amount(s, sa, 'Count$ThisTurnActivated_Activated.Loyalty+Planeswalker+YouCtrl'), 0);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Jace Beleren'))));
  assert.equal(amount(s, sa, 'Count$ThisTurnActivated_Activated.Loyalty+Planeswalker+YouCtrl'), 1);
});

test('blocks: increment (702.191a): a +1/+1 counter when the spell cost more than its power or toughness', () => {
  let s = table([{ battlefield: ['Ambitious Augmenter', ...lands('Forest', 3)], hand: ['Llanowar Elves', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const aug = find(s, 'Ambitious Augmenter');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves') }));
  assert.equal(s.objs[aug].counters?.P1P1 || 0, 0, '1 mana is not more than 1');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  assert.equal(s.objs[aug].counters?.P1P1, 1, '2 > 1');
});

test('blocks: craft (702.167): exile it and an artifact you control, return it transformed; the material counts as exiled with it', () => {
  let s = table([{ battlefield: ['Clay-Fired Bricks', 'Ornithopter', ...lands('Plains', 7)] }, {}], { step: 'main1' });
  const a = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Clay-Fired Bricks') && /Fertigen/.test(a.label));
  assert.ok(a, 'craft offered');
  s = drain(act(s, 0, a));
  const kiln = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Cosmium Kiln');
  assert.ok(kiln, 'back on the battlefield transformed');
  const orn = find(s, 'Ornithopter', 'exile');
  assert.equal(s.objs[orn].exiledWith, kiln, '702.167c');
  assert.equal(amount(s, { ctrl: 0, src: kiln, svars: {} }, 'ExiledWith$Amount'), 1);
  assert.equal(amount(s, { ctrl: 0, src: kiln, svars: {} }, 'ExiledWith$Colors'), 0, 'a colorless material (Sunbird Effigy counts colors)');
});

test('blocks: ExchangeControl (701.12): Switcheroo swaps two creatures; with one gone, nothing happens', () => {
  let s = table([{ hand: ['Switcheroo'], battlefield: ['Grizzly Bears', ...lands('Island', 5)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  s = act(s, 0, { type: 'cast', id: find(s, 'Switcheroo') });
  while (s.decision) s = answer(s, s.decision.ask.kind === 'choose' && /Ziel/.test(s.decision.ask.prompt) ? [bears, giant] : undefined);
  const before = s;
  s = drain(s);
  assert.deepEqual([s.objs[bears].ctrl, s.objs[giant].ctrl], [1, 0]);
  s = structuredClone(before); move(s, giant, 'graveyard'); // 701.12a: the giant is gone before it resolves
  s = drain(s);
  assert.equal(s.objs[bears].ctrl, 0, 'the Bears stay');
});

test('blocks: TargetsWithSameCardType: Shifting Loyalties needs two permanents that share a type', () => {
  let s = table([{ hand: ['Shifting Loyalties'], battlefield: ['Grizzly Bears', ...lands('Island', 6)] }, { battlefield: ['Hill Giant', 'Sol Ring'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Shifting Loyalties') });
  assert.throws(() => answer(s, [bears, find(s, 'Sol Ring')]), /Kartentyp/);
  s = drain(answer(s, [bears, find(s, 'Hill Giant')]));
  assert.equal(s.objs[bears].ctrl, 1);
});

test('blocks: incubate (701.53): Incubator tokens with counters, {2}: transform into a Phyrexian artifact creature', () => {
  let s = table([{ hand: ['Glistening Dawn'], battlefield: lands('Forest', 6) }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Glistening Dawn') }));
  const inc = s.battlefield.filter(id => ch(s, s.objs[id]).subtypes.includes('Incubator'));
  assert.equal(inc.length, 2, 'twice');
  assert.deepEqual(inc.map(id => s.objs[id].counters.P1P1), [6, 6], 'X = six lands');
  s.objs[inc[0]].counters.P1P1 = 2; for (const id of s.battlefield) s.objs[id].tapped = false;
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === inc[0])));
  const c = ch(s, s.objs[inc[0]]);
  assert.ok(c.types.includes('Creature') && c.subtypes.includes('Phyrexian'));
  assert.deepEqual([c.p, c.t], [2, 2]);
});

test('user report: Yorion exiles any number (nothing chosen = nothing exiled); target and mode questions carry the effect text', () => {
  let s = table([{ hand: ['Yorion, Sky Nomad'], battlefield: ['Grizzly Bears', 'Sol Ring', 'Hill Giant', ...lands('Island', 5), 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Yorion, Sky Nomad') });
  while (!s.decision) s = pass(s);
  assert.equal(s.decision.ask.min, 0, 'any number');
  assert.deepEqual(s.decision.ask.default, [], 'nothing preselected, bots too');
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.ok(find(s, 'Grizzly Bears', 'exile') && find(s, 'Hill Giant') && find(s, 'Sol Ring'), 'only the chosen one');

  s = table([{ battlefield: ['Grizzly Bears'], hand: ['Flametongue Kavu'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s.players[0].pool = { R: 4 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Flametongue Kavu') });
  while (!s.decision) s = pass(s);
  assert.equal(s.decision.ask.about?.src, find(s, 'Flametongue Kavu'));
  assert.match(s.decision.ask.about.text, /Flametongue Kavu: .*4 damage/);
  s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  assert.match(s.decision.ask.about?.text || '', /Lightning Bolt: .*3 damage/, 'a spell too');
});

test('blocks: clash (701.30): higher mana value wins; a tie or a lower one does not; Clashed triggers (Sylvan Echoes)', () => {
  const run = (mine, theirs, bottom = false) => {
    let s = table([{ hand: ['Adder-Staff Boggart'], battlefield: ['Mountain', 'Mountain', 'Sylvan Echoes'], library: [mine, 'Island'] }, { library: [theirs] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Adder-Staff Boggart') });
    for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' && /unter deine Bibliothek/.test(s.decision.ask.prompt) ? bottom && s.decision.seat === 0 : s.decision.ask.default) : pass(s);
    return s;
  };
  let s = run('Craw Wurm', 'Grizzly Bears');
  assert.equal(s.objs[find(s, 'Adder-Staff Boggart')].counters?.P1P1, 1, 'won: 6 > 2');
  assert.ok(s.log.some(l => /gewinnt das Abwägen$/.test(l)));
  assert.ok(s.players[0].hand.some(id => ch(s, s.objs[id]).name === 'Craw Wurm'), 'Sylvan Echoes: may draw (the Wurm stayed on top)');
  s = run('Grizzly Bears', 'Grizzly Bears');
  assert.ok(!s.objs[find(s, 'Adder-Staff Boggart')].counters?.P1P1, 'a tie is no win');
  s = run('Craw Wurm', 'Grizzly Bears', true);
  assert.equal(ch(s, s.objs[s.players[0].library.at(-1)]).name, 'Craw Wurm', 'put on the bottom (701.30a)');
});

test('blocks: EachDamage: Allies at Last (two of yours, each its power); Alpha Brawl (each to the one, it to each)', () => {
  let s = table([{ hand: ['Allies at Last'], battlefield: ['Hill Giant', 'Grizzly Bears', ...lands('Forest', 3)] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  const [giant, bears, wurm] = ['Hill Giant', 'Grizzly Bears', 'Craw Wurm'].map(n => find(s, n));
  s = act(s, 0, { type: 'cast', id: find(s, 'Allies at Last') });
  s = answer(s, [giant, bears]);
  if (s.decision) s = answer(s, [wurm]); // the only choice may be taken already
  s = drain(s);
  assert.ok(find(s, 'Craw Wurm', 'graveyard'), '3 + 2 damage kill the 6/4');
  assert.equal(s.objs[giant].damage || 0, 0, 'one-sided');

  s = table([{ hand: ['Alpha Brawl'], battlefield: lands('Mountain', 8) }, { battlefield: ['Hill Giant', 'Grizzly Bears', 'Ornithopter'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Alpha Brawl') });
  if (s.decision) s = answer(s, [find(s, 'Hill Giant')]);
  s = drain(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Ornithopter', 'graveyard'), 'the Giant deals 3 to each other creature');
  assert.equal(s.objs[find(s, 'Hill Giant')]?.damage ?? 0, 2, 'then the Bears (2) and the Ornithopter (0) hit back');
});

test('blocks: static CantTarget (Ground Seal: graveyards; Canopy Cover: not by opponents)', () => {
  let s = table([{ hand: ['Raise Dead'], graveyard: ['Grizzly Bears'], battlefield: ['Swamp', 'Ground Seal'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Raise Dead')), 'no legal target in a graveyard');
  s = table([{ battlefield: ['Grizzly Bears', 'Canopy Cover', 'Mountain'], hand: ['Lightning Bolt'] }, { battlefield: ['Mountain'], hand: ['Lightning Bolt'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[find(s, 'Canopy Cover')].attachedTo = bears;
  const bolt1 = s.players[1].hand[0], sa = seat => ({ ctrl: seat, src: seat ? bolt1 : s.players[0].hand[0], self: 1, svars: {}, id: null });
  assert.ok(!canTarget(s, bears, sa(1)), "an opponent's Bolt can't");
  assert.ok(canTarget(s, bears, sa(0)), 'your own can');
});

test('blocks: static AssignNoCombatDamage (Carrion Rats: a player exiles a card from a graveyard, it deals no combat damage)', () => {
  const run = grave => {
    let s = table([{ battlefield: ['Carrion Rats'] }, { graveyard: grave }], { step: 'main1' });
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Carrion Rats'), target: 'p1' }]);
    for (let i = 0; i < 60 && s.turn.step !== 'end'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[1].life;
  };
  assert.equal(run(['Island']), 40, 'paid: no combat damage');
  assert.equal(run([]), 38, 'nobody can pay: 2 damage');
});

test('blocks: static MustBlock (Iron Golem blocks each combat if able: forced by default, an empty block is refused)', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Iron Golem'] }], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.default.map(x => x.id), [find(s, 'Iron Golem')]);
  assert.throws(() => answer(s, []), /muss blocken/);
});

test('blocks: trigger Transformed (701.27f): Afflicted Deserter transforms into Werewolf Ransacker, which may destroy an artifact', () => {
  let s = table([{ battlefield: ['Afflicted Deserter'] }, { battlefield: ['Sol Ring'] }], { step: 'main1' });
  const wolf = find(s, 'Afflicted Deserter');
  for (let i = 0; i < 80 && !s.players[1].graveyard.length; i++) s = s.decision ? answerDefault(s) : pass(s); // no spells this turn: it transforms in the next upkeep
  assert.equal(ch(s, s.objs[wolf]).name, 'Werewolf Ransacker');
  assert.ok(find(s, 'Sol Ring', 'graveyard'), 'destroyed by the transform trigger');
});

test("fuzz 63: DamageDone DamageAmount$ EQTargetToughness (Taii Wakeen: noncombat damage equal to the creature's toughness draws)", () => {
  let s = table([{ battlefield: ['Taii Wakeen, Perfect Shot', 'Mountain'], hand: ['Shock'], library: ['Island'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const hand = s.players[0].hand.length;
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock') });
  if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.equal(s.players[0].hand.length, hand, '2 damage to a 2/2: Shock left, a card came in');
});

test("blocks: ChooseCard DefinedCards$ Targeted (Barrin's Spite: their controller sacrifices one, the other returns)", () => {
  let s = table([{ hand: ["Barrin's Spite"], battlefield: lands('Island', 2).concat(lands('Swamp', 2)) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const [bears, giant] = [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')];
  s = act(s, 0, { type: 'cast', id: find(s, "Barrin's Spite") });
  if (s.decision?.seat === 0) s = answer(s, [bears, giant]);
  s = pass(s); s = pass(s);
  assert.equal(s.decision.seat, 1, 'the targets\' controller chooses');
  assert.deepEqual([...s.decision.ask.options].sort(), [bears, giant].sort());
  s = drain(answer(s, [giant]));
  assert.ok(find(s, 'Hill Giant', 'graveyard') && find(s, 'Grizzly Bears', 'hand'));
});

test('blocks: MayPlayPlayer$ Player (Aluren: any player casts creatures with mana value 3 or less for free)', () => {
  const s = table([{ battlefield: ['Aluren'] }, { hand: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1', active: 1 });
  const casts = legalActions(s, 1).filter(a => a.type === 'cast').map(a => s.objs[a.id].def);
  assert.deepEqual(casts, ['grizzly bears'], "the opponent may use it too, the Giant's 4 is too much");
});

test('blocks: CheckSecondSVar (Cho-Arrim Legate: free only if an opponent has a Swamp AND you have a Plains)', () => {
  const free = (mine, theirs) => legalActions(table([{ hand: ['Cho-Arrim Legate'], battlefield: mine }, { battlefield: theirs }], { step: 'main1' }), 0).some(a => a.type === 'cast' && a.alt);
  assert.ok(free(['Plains'], ['Swamp']));
  assert.ok(!free([], ['Swamp']), 'the second condition fails');
  assert.ok(!free(['Plains'], []));
});

test('blocks: Discard Mode$ Defined + Count$ChosenSize (Nightsnare: the chosen card, or two of their choice)', () => {
  const run = pick => {
    let s = table([{ hand: ['Nightsnare'], battlefield: lands('Swamp', 4) }, { hand: ['Grizzly Bears', 'Hill Giant', 'Forest'] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Nightsnare') });
    if (s.decision) s = answer(s, ['p1']);
    s = pass(s); s = pass(s);
    s = answer(s, pick(s));
    return drain(s);
  };
  let s = run(s => [find(s, 'Hill Giant')]);
  assert.deepEqual(s.players[1].graveyard.map(id => s.objs[id].def), ['hill giant'], 'just that card');
  s = run(() => []);
  assert.equal(s.players[1].graveyard.length, 2, 'none chosen: they discard two');
});

test('blocks: Surge (702.117: after another spell of yours this turn; "if its surge cost was paid")', () => {
  let s = table([{ hand: ['Reckless Bushwhacker', 'Lightning Bolt'], battlefield: ['Grizzly Bears', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  const surge = () => legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Surge');
  assert.ok(!surge(), 'no other spell yet');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision) s = answer(s, ['p1']);
  s = drain(s);
  s = act(s, 0, surge());
  s = drain(s);
  if (s.decision) s = drain(answerDefault(s));
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 3, 'the surge trigger pumps the others (+1/+0)');
});

test('fuzz 64: RememberedLKI$Valid Card.YouCtrl$CardToughness: the toughness of the one you sacrificed (Danse Macabre)', () => {
  const s = table([{ battlefield: ['Hill Giant'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Hill Giant'), svars: {}, remembered: [find(s, 'Craw Wurm'), find(s, 'Hill Giant')] };
  assert.equal(amount(s, sa, 'RememberedLKI$Valid Card.YouCtrl$CardToughness'), 3);
  assert.equal(amount(s, sa, 'Remembered$Valid Creature'), 2);
});

test('blocks: Provoke (702.39a): the provoked creature untaps and must block the provoker', () => {
  let s = table([{ battlefield: ['Goblin Grappler'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'); s.objs[bears].tapped = true;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Goblin Grappler'), target: 'p1' }]);
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision?.ask.kind === 'yesno' ? answer(s, true) : s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [bears]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.objs[bears].tapped, 'untapped');
  assert.throws(() => answer(s, []), /muss .*blocken/);
});

test('blocks: Amplify (702.38a): reveal Zombies from your hand, a +1/+1 counter for each', () => {
  let s = table([{ hand: ['Embalmed Brawler', 'Gravedigger', 'Walking Corpse', 'Grizzly Bears'], battlefield: lands('Swamp', 3) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Embalmed Brawler') });
  s = pass(s); s = pass(s);
  assert.deepEqual([...s.decision.ask.options].sort(), [find(s, 'Gravedigger'), find(s, 'Walking Corpse')].sort(), 'only cards sharing a creature type');
  s = answer(s, s.decision.ask.options);
  assert.equal(s.objs[find(s, 'Embalmed Brawler')].counters.P1P1, 2);
});

test('blocks: Recover (702.59a): a creature of yours dies, pay to return it, otherwise exile it', () => {
  const run = pay => {
    let s = table([{ graveyard: ['Grim Harvest'], hand: ['Lightning Bolt'], battlefield: ['Grizzly Bears', 'Mountain', ...lands('Swamp', 3)] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
    if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision?.ask.kind === 'yesno' ? answer(s, pay) : s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  assert.ok(find(run(true), 'Grim Harvest', 'hand'), 'paid: back to hand');
  assert.ok(find(run(false), 'Grim Harvest', 'exile'), 'not paid: exiled');
});

test('blocks: PresentPlayer$ You (Barren Glory: only your own permanents and hand count)', () => {
  const s = table([{ battlefield: ['Barren Glory'] }, { battlefield: ['Grizzly Bears'], hand: ['Forest'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Barren Glory'), svars: {} };
  const t = def(s.objs[sa.src].def).faces[0].triggers[0];
  assert.ok(conditionsHold(s, sa, t), "the opponent's cards don't stop it");
});

test('blocks: LifeGained FirstTime$ True and Count$LeftGraveyardThisTurn', () => {
  let s = table([{ battlefield: ['Grizzly Bears'], graveyard: ['Hill Giant', 'Forest'] }, {}], { step: 'main1' });
  gainLife(s, 0, 2); gainLife(s, 0, 3);
  assert.deepEqual(s.events.filter(e => e.type === 'LifeGained').map(e => e.first), [true, false]);
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} };
  move(s, find(s, 'Hill Giant', 'graveyard'), 'exile');
  assert.equal(amount(s, sa, 'Count$LeftGraveyardThisTurn Card.YouOwn'), 1);
  assert.equal(amount(s, sa, 'Count$LeftGraveyardThisTurn Card.Land+YouOwn'), 0);
});

test('blocks: one-or-more batch triggers (TokenCreatedOnce: Staff of the Storyteller; SacrificedOnce: Camellia)', () => {
  let s = table([{ hand: ['Raise the Alarm'], battlefield: ['Staff of the Storyteller', ...lands('Plains', 2)] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Raise the Alarm') }));
  assert.equal(s.objs[find(s, 'Staff of the Storyteller')].counters.STORY, 1, 'two tokens at once: one trigger');

  s = table([{ battlefield: ['Camellia, the Seedmiser'] }, {}], { step: 'main1' });
  createToken(s, '@c_a_food_sac', 0); createToken(s, '@c_a_food_sac', 0);
  for (const id of s.battlefield.filter(id => s.objs[id].token)) sacrifice(s, id);
  s = drain(pass(pass(s)));
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 1, 'two Foods at once: one Squirrel');
});

test('blocks: LifeLostAll ValidAmountEach$ EQ1 (Ob Nixilis, Captive Kingpin) and CounterTypeAddedAll FirstTime', () => {
  const run = n => {
    let s = table([{ battlefield: ['Ob Nixilis, Captive Kingpin'], library: ['Island', 'Island'] }, {}], { step: 'main1' });
    loseLife(s, 1, n);
    return drain(pass(pass(s)));
  };
  assert.equal(run(1).objs[find(run(1), 'Ob Nixilis, Captive Kingpin')].counters.P1P1, 1, 'exactly 1');
  assert.ok(!run(2).objs[find(run(2), 'Ob Nixilis, Captive Kingpin')].counters.P1P1, 'not 2');

  let s = table([{ battlefield: ['Danny Pink', 'Grizzly Bears'], library: ['Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  const b = find(s, 'Grizzly Bears'), hand = () => s.players[0].hand.length;
  addCounters(s, b, 'P1P1', 1); addCounters(s, b, 'P1P1', 1);
  s = drain(pass(pass(s)));
  assert.equal(hand(), 1, 'two counters at once: one card');
  addCounters(s, b, 'P1P1', 1);
  s = drain(pass(pass(s)));
  assert.equal(hand(), 1, 'not again this turn');
});

test('blocks: Endure (701.63a): counters on it, or an N/N white Spirit', () => {
  const run = yes => {
    let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Warden of the Grove', ...lands('Forest', 2)] }, {}], { step: 'main1' });
    s.objs[find(s, 'Warden of the Grove')].counters.P1P1 = 2;
    s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision?.ask.kind === 'yesno' ? answer(s, yes) : s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = run(true);
  assert.ok(s.objs[find(s, 'Grizzly Bears')].counters.P1P1 > 0, 'counters on the Bears');
  s = run(false);
  const spirit = s.battlefield.find(id => s.objs[id].token);
  assert.ok(spirit != null && ch(s, s.objs[spirit]).p === ch(s, s.objs[spirit]).t && ch(s, s.objs[spirit]).p > 0, 'an N/N Spirit');
});

test('blocks: Fog Bank: combat damage to it and by it is prevented', () => {
  let s = table([{ battlefield: ['Hill Giant'] }, { battlefield: ['Fog Bank'] }], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hill Giant'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Fog Bank'), attacker: find(s, 'Hill Giant') }]);
  for (let i = 0; i < 30 && s.turn.step !== 'end'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Fog Bank') && !(s.objs[find(s, 'Fog Bank')].damage > 0), 'the wall survives undamaged');
});

test('blocks: Gilded Drake (ExchangeControl CantFizzle: no exchange, it is sacrificed)', () => {
  const run = (opp, kill) => {
    let s = table([{ hand: ['Gilded Drake'], battlefield: lands('Island', 2) }, { battlefield: opp }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Gilded Drake') });
    s = pass(pass(s));
    if (s.decision?.ask.kind === 'choose') s = answer(s, s.decision.ask.options.slice(0, 1));
    if (kill) { const b = s.battlefield.find(id => s.objs[id].ctrl === 1); s.objs[b].counters.M1M1 = 5; } // the target dies in response
    return drain(s);
  };
  let s = run(['Hill Giant']);
  assert.equal(s.objs[find(s, 'Gilded Drake')].ctrl, 1);
  assert.equal(s.objs[find(s, 'Hill Giant')].ctrl, 0, 'exchanged');
  s = run([]);
  assert.ok(find(s, 'Gilded Drake', 'graveyard'), 'no target: sacrificed');
  s = run(['Hill Giant'], true);
  assert.ok(find(s, 'Gilded Drake', 'graveyard'), 'the target became illegal: still resolves, sacrificed');
});

test('blocks: BlockRestrict ValidDefender$ Opponent (Mirri: each opponent blocks with at most one creature)', () => {
  let s = table([{ battlefield: ['Mirri, Weatherlight Duelist', 'Hill Giant'] }, { battlefield: ['Grizzly Bears', 'Elvish Mystic'] }], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Mirri, Weatherlight Duelist'), target: 'p1' }, { id: find(s, 'Hill Giant'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Hill Giant') }, { id: find(s, 'Elvish Mystic'), attacker: find(s, 'Mirri, Weatherlight Duelist') }]));
  answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Hill Giant') }]);
});

test('blocks: Charm Optional$ True on a trigger (Shadrix Silverquill: "you may choose two")', () => {
  const run = yes => {
    let s = table([{ battlefield: ['Shadrix Silverquill'], library: ['Island', 'Island'] }, { library: ['Island'] }], { step: 'main1' });
    for (let i = 0; i < 12; i++) {
      if (s.decision?.ask.kind === 'yesno') { s = answer(s, yes); break; }
      s = s.decision ? answerDefault(s) : pass(s);
    }
    return s;
  };
  let s = run(false);
  assert.ok(!s.stack.length && !s.decision, 'declined: nothing');
  s = run(true);
  assert.equal(s.decision?.ask.kind, 'mode', 'then two modes');
});

test('blocks: cleave (NonBasicSpell: Wash Away cast for {1}{U}{U} counters any spell)', () => {
  let s = table([{ battlefield: ['Mountain'], hand: ['Lightning Bolt'] }, { battlefield: lands('Island', 3), hand: ['Wash Away'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision) s = answer(s, ['p1']);
  s = pass(s);
  const opts = legalActions(s, 1).filter(a => a.type === 'cast' && a.id === find(s, 'Wash Away'));
  assert.equal(opts.length, 1, 'only the cleave version can counter a spell cast from hand');
  s = act(s, 1, opts[0]);
  if (s.decision) s = answer(s, [find(s, 'Lightning Bolt')]);
  s = drain(s);
  assert.equal(s.players[1].life, 40);
});

test('blocks: RepeatEach RepeatTargeted$ TargetedPlayer (Will of the Abzan: each target opponent sacrifices their greatest-power creature)', () => {
  let s = table([{ hand: ['Will of the Abzan'], battlefield: [...lands('Swamp', 2), ...lands('Forest', 2)] }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Will of the Abzan') });
  for (let i = 0; i < 6 && s.decision; i++) {
    const q = s.decision.ask;
    s = q.kind === 'mode' ? answer(s, [0]) : q.kind === 'choose' && q.options.every(o => String(o).startsWith('p')) ? answer(s, ['p1', 'p2']) : answerDefault(s);
  }
  s = drain(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard') && find(s, 'Craw Wurm', 'graveyard'), 'each target sacrificed its biggest');
  assert.ok(find(s, 'Grizzly Bears'));
});

test('fuzz 66: Number$-1, "keep X, discard the rest" never negative (Breakthrough), merged attack taxes (Flooded Woodlands)', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  assert.equal(amount(s, { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} }, 'Number$-1'), -1);

  s = table([{ hand: ['Breakthrough'], battlefield: lands('Island', 6), library: Array(4).fill('Island') }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Breakthrough'), x: 5 });
  s = drain(s);
  assert.equal(s.players[0].hand.length, 4, 'X above the hand size: discard none');

  s = table([{ battlefield: ['Flooded Woodlands', 'Llanowar Elves', 'Elvish Mystic', 'Forest'] }, {}], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Llanowar Elves'), target: 'p1' }, { id: find(s, 'Elvish Mystic'), target: 'p1' }]);
  for (let i = 0; i < 6 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!Object.keys(s.combat?.attackers || {}).length, 'one land for two green attackers: they do not attack');
});

test('blocks: PlayerCountOpponents$HasPropertycontrolsCreature.powerGE4 (Summon: Yojimbo) and ThisTurnCast_…+!CastSaSource$CardManaCost (Call Forth the Tempest)', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Craw Wurm'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: s.battlefield[0], svars: {} };
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HasPropertycontrolsCreature.powerGE4'), 1, 'was 0: the property lost its ".powerGE4"');
  s = table([{ hand: ['Lightning Bolt', 'Call Forth the Tempest'], battlefield: lands('Mountain', 9) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision) s = answer(s, ['p1']);
  s = drain(s);
  const cf = find(s, 'Call Forth the Tempest');
  thisTurn(s).cast.push(cf);
  assert.equal(amount(s, { ctrl: 0, src: cf, svars: {} }, 'Count$ThisTurnCast_Card.YouCtrl+!CastSaSource$CardManaCost'), 1, 'the Bolt, not itself');
});

test('blocks: PumpAll SharedKeywordsZone (Odric, Lunarch Marshal shares the keywords your creatures have)', () => {
  let s = table([{ battlefield: ['Odric, Lunarch Marshal', 'Serra Angel', 'Grizzly Bears'] }, {}], { step: 'main1' });
  for (let i = 0; i < 10 && s.turn.step !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const c = ch(s, s.objs[find(s, 'Grizzly Bears')]);
  assert.ok(hasKw(c, 'Flying') && hasKw(c, 'Vigilance'), 'from the Angel');
  assert.ok(!hasKw(c, 'Trample'), 'nobody has trample');
});

test('blocks: ChooseCard WithTotalPower$ 4 (Slaughter the Strong: keep total power 4 or less, sacrifice the rest)', () => {
  let s = table([{ hand: ['Slaughter the Strong'], battlefield: ['Hill Giant', 'Grizzly Bears', 'Llanowar Elves', ...lands('Plains', 3)] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Slaughter the Strong') });
  s = pass(pass(s));
  assert.throws(() => answer(s, [find(s, 'Hill Giant'), find(s, 'Grizzly Bears')]), /höchstens Stärke 4/);
  s = answer(s, [find(s, 'Hill Giant'), find(s, 'Llanowar Elves')]);
  s = drain(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Craw Wurm', 'graveyard'), 'the rest and the 6/4 go');
  assert.ok(find(s, 'Hill Giant') && find(s, 'Llanowar Elves'));
});

test('blocks: Clone ChoiceOptional + ExcludeChosen (Brudiclad: each other token becomes a copy of the chosen one)', () => {
  let s = table([{ battlefield: ['Brudiclad, Telchor Engineer'] }, {}], { step: 'main1' });
  createToken(s, '@c_a_treasure_sac', 0);
  for (let i = 0; i < 10 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const myr = s.battlefield.find(id => s.objs[id].token && ch(s, s.objs[id]).name !== 'Treasure');
  assert.ok(s.decision.ask.min === 0, 'optional');
  s = answer(s, [myr]);
  assert.equal(s.battlefield.filter(id => s.objs[id].token && ch(s, s.objs[id]).subtypes.includes('Myr')).length, 2, 'the Treasure became a Myr');
});

test('blocks: Fight ExcessSVar (The Last Agni Kai: excess damage to their creature becomes red mana)', () => {
  let s = table([{ hand: ['The Last Agni Kai'], battlefield: ['Craw Wurm', ...lands('Mountain', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'The Last Agni Kai') });
  for (let i = 0; i < 3 && s.decision; i++) s = answer(s, s.decision.ask.options.includes(find(s, 'Craw Wurm')) ? [find(s, 'Craw Wurm')] : [find(s, 'Grizzly Bears')]);
  s = pass(pass(s));
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
  assert.equal(s.players[0].pool.R || 0, 4, '6 damage to a 2/2: 4 excess');
});

test("blocks: LifeReduced Result$ LT1 (Angel's Grace: damage leaves you at 1)", () => {
  let s = table([{ hand: ["Angel's Grace"], battlefield: ['Plains'] }, { battlefield: ['Mountain'], hand: ['Lightning Bolt'] }], { step: 'main1' });
  s.players[0].life = 5;
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Angel's Grace") }));
  dealDamage(s, find(s, 'Mountain'), 'p0', 3);
  assert.equal(s.players[0].life, 2, 'not below 1: unchanged');
  dealDamage(s, find(s, 'Mountain'), 'p0', 7);
  assert.equal(s.players[0].life, 1);
});

test("blocks: Dig ChangeNum$ All + Optional asks (Explorer's Scope: you may put the land onto the battlefield)", () => {
  const run = yes => {
    let s = table([{ battlefield: ['Grizzly Bears', "Explorer's Scope"], library: ['Forest', 'Island'] }, {}], { step: 'main1' });
    attach(s, find(s, "Explorer's Scope"), find(s, 'Grizzly Bears'));
    s.objs[find(s, 'Grizzly Bears')].since = 0;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
    for (let i = 0; i < 6 && s.decision?.ask.kind !== 'yesno'; i++) s = s.decision ? answerDefault(s) : pass(s);
    assert.match(s.decision.ask.prompt, /Forest/);
    return drain(answer(s, yes));
  };
  assert.ok(find(run(true), 'Forest').length !== 0 && run(true).objs[find(run(true), 'Forest')].tapped);
  assert.ok(find(run(false), 'Forest', 'library'), 'declined: stays on top');
});

test('blocks: valid CanEnchantEquippedBy (Mantle of the Ancients returns Auras and Equipment that fit the enchanted creature)', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Mantle of the Ancients'], graveyard: ['Bonesplitter', 'Rancor', 'Utopia Sprawl'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Mantle of the Ancients')].attachedTo = find(s, 'Grizzly Bears');
  const sa = { ctrl: 0, src: find(s, 'Mantle of the Ancients'), svars: {} };
  const ok = n => valid(s, find(s, n, 'graveyard'), 'Card.CanEnchantEquippedBy', sa);
  assert.ok(ok('Bonesplitter') && ok('Rancor'));
  assert.ok(!ok('Utopia Sprawl'), 'enchant Forest');
});

test("blocks: static AssignCombatDamageAsUnblocked (Thorn Elemental may hit the player though blocked)", () => {
  const run = yes => {
    let s = table([{ battlefield: ['Thorn Elemental'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
    s.objs[find(s, 'Thorn Elemental')].since = 0;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Thorn Elemental'), target: 'p1' }]);
    while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Thorn Elemental') }]);
    for (let i = 0; i < 20 && s.turn.step !== 'end'; i++) s = s.decision?.ask.kind === 'yesno' ? answer(s, yes) : s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = run(true);
  assert.equal(s.players[1].life, 33);
  assert.ok(find(s, 'Grizzly Bears'), 'the blocker takes nothing');
  s = run(false);
  assert.equal(s.players[1].life, 40);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('blocks: TargetOnly ImprintCards + sharesControllerWith (Goblin Welder swaps an artifact for one in the same graveyard)', () => {
  let s = table([{ battlefield: ['Goblin Welder', 'Ornithopter'], graveyard: ['Sol Ring'] }, { graveyard: ['Mind Stone'] }], { step: 'main1' });
  s.objs[find(s, 'Goblin Welder')].since = 0;
  s = act(s, 0, { type: 'activate', id: find(s, 'Goblin Welder'), ab: 'A0' });
  assert.deepEqual(s.objs[s.stack.at(-1)].targets.DBTargetYard, [find(s, 'Sol Ring', 'graveyard')], "only that player's graveyard: the single choice is taken");
  s = drain(s);
  assert.ok(find(s, 'Sol Ring') && find(s, 'Ornithopter', 'graveyard'), 'swapped');
});

test('blocks: ReduceCost Relative$ reads the spell once its X is chosen (Gorex: {2} less for each card exiled this way)', () => {
  let s = table([{ hand: ['Gorex, the Tombshell'], battlefield: lands('Swamp', 8), graveyard: ['Grizzly Bears', 'Craw Wurm', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Gorex, the Tombshell') });
  for (let i = 0; i < 6 && s.decision; i++) s = s.decision.ask.kind === 'number' ? answer(s, 2) : answerDefault(s);
  assert.equal(s.players[0].graveyard.length, 1, 'two creature cards exiled');
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 4, '6BB minus 4');
});

test("blocks: ProtectionAll (Akroma's Blessing: creatures you control gain protection from the chosen color)", () => {
  let s = table([{ hand: ["Akroma's Blessing"], battlefield: ['Grizzly Bears', 'Craw Wurm', ...lands('Plains', 3)] }, { battlefield: ['Shivan Dragon'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Akroma's Blessing") });
  s = pass(pass(s));
  s = answer(s, [s.decision.ask.options.find(o => o.label === 'Rot').i]);
  for (const n of ['Grizzly Bears', 'Craw Wurm']) assert.ok(hasKw(ch(s, s.objs[find(s, n)]), 'Protection from red'), n);
  assert.ok(!hasKw(ch(s, s.objs[find(s, 'Shivan Dragon')]), 'Protection from red'));
});

test('blocks: trigger Proliferate (Ezuri, Stalker of Spheres: whenever you proliferate, draw a card)', () => {
  let s = table([{ hand: ['Grim Affliction'], battlefield: ['Ezuri, Stalker of Spheres', ...lands('Swamp', 3)], library: ['Island', 'Island'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Grim Affliction') });
  s = drain(s);
  assert.equal(s.players[0].hand.length, 1, 'drew a card, though nothing was chosen (the default skips the opponent)');
});

test('blocks: TwoPiles ValidCards$ + Zone$ (Liliana of the Veil: separate all permanents target player controls, they sacrifice a pile)', () => {
  let s = table([{ battlefield: ['Liliana of the Veil'] }, { battlefield: ['Grizzly Bears', 'Craw Wurm', 'Forest'] }], { step: 'main1' });
  s.objs[find(s, 'Liliana of the Veil')].counters.LOYALTY = 6;
  s = act(s, 0, { type: 'activate', id: find(s, 'Liliana of the Veil'), ab: 'A2' });
  if (s.decision) s = answer(s, ['p1']);
  s = pass(pass(s));
  assert.equal(s.decision.ask.seat, 0, 'Liliana separates');
  assert.equal(s.decision.ask.options.length, 3, "the opponent's permanents");
  s = answer(s, [find(s, 'Forest')]);
  assert.equal(s.decision.ask.seat, 1, 'that player chooses');
  s = answer(s, [1]);
  assert.ok(find(s, 'Forest') && find(s, 'Craw Wurm', 'graveyard') && find(s, 'Grizzly Bears', 'graveyard'));
});

test('blocks: SpellCast ValidSAonCard$ (Blazing Bomb: only if at least four mana was spent on the noncreature spell)', () => {
  let s = table([{ hand: ['Divination', 'Concentrate'], battlefield: ['Blazing Bomb', ...lands('Island', 4)], library: lands('Island', 6) }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Divination') }));
  assert.equal(s.objs[find(s, 'Blazing Bomb')].counters.P1P1 || 0, 0, 'three mana: no counter');
  s.battlefield.forEach(id => { s.objs[id].tapped = false; });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Concentrate') }));
  assert.equal(s.objs[find(s, 'Blazing Bomb')].counters.P1P1, 1, 'four mana');
});

test('blocks: Empower Jace (701.71a: a Jace token first, then loyalty counters on it)', () => {
  let s = table([{ hand: ['Academic Ascent', 'Academic Ascent'], battlefield: ['Grizzly Bears', ...lands('Plains', 4)] }, {}], { step: 'main1' });
  const cast = () => { s = act(s, 0, { type: 'cast', id: find(s, 'Academic Ascent') }); if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]); s = drain(s); };
  cast();
  const jace = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Jace');
  assert.equal(s.objs[jace].counters.LOYALTY, 2);
  cast();
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Jace').length, 1, 'no second token');
  assert.equal(s.objs[jace].counters.LOYALTY, 4);
});

test('blocks: ReplaceSplitDamage (Nomads en-Kor: the next 1 damage to it is dealt to target creature you control instead)', () => {
  let s = table([{ battlefield: ['Nomads en-Kor', 'Craw Wurm'] }, { battlefield: ['Mountain'] }], { step: 'main1' });
  s = act(s, 0, { type: 'activate', id: find(s, 'Nomads en-Kor'), ab: 'A0' });
  if (s.decision) s = answer(s, [find(s, 'Craw Wurm')]);
  s = drain(s);
  dealDamage(s, find(s, 'Mountain'), find(s, 'Nomads en-Kor'), 2);
  assert.equal(s.objs[find(s, 'Nomads en-Kor')].damage, 1);
  assert.equal(s.objs[find(s, 'Craw Wurm')].damage, 1, 'one of it redirected');
  dealDamage(s, find(s, 'Mountain'), find(s, 'Nomads en-Kor'), 1);
  assert.equal(s.objs[find(s, 'Craw Wurm')].damage, 1, 'the effect is used up');
});

test("blocks: static CantRegenerate (Incinerate: it can't be regenerated this turn)", () => {
  let s = table([{ hand: ['Incinerate'], battlefield: lands('Mountain', 2) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s.objs[find(s, 'Grizzly Bears')].regen = 1;
  s = act(s, 0, { type: 'cast', id: find(s, 'Incinerate') });
  if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'the regeneration shield does nothing');
});

test("blocks: static CantPlayLand (Aggressive Mining: you can't play lands)", () => {
  let s = table([{ hand: ['Forest'], battlefield: ['Aggressive Mining'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'play'));
  assert.throws(() => act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') }), /nicht spielen/);
});

test('blocks: SkipPhase (Fatigue: target player skips their next draw step; Moment of Silence: the combat phase this turn)', () => {
  let s = table([{ hand: ['Fatigue', 'Moment of Silence'], battlefield: [...lands('Island', 2), 'Plains'] }, { library: lands('Forest', 5) }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Moment of Silence') });
  if (s.decision) s = answer(s, ['p0']);
  s = drain(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Fatigue') });
  if (s.decision) s = answer(s, ['p1']);
  s = drain(s);
  const steps = [];
  for (let i = 0; i < 60 && !(s.turn.active === 1 && s.turn.step === 'main1'); i++) { s = s.decision ? answerDefault(s) : pass(s); steps.push(`${s.turn.active}:${s.turn.step}`); }
  assert.ok(!steps.includes('0:begincombat') && steps.includes('0:main2'), 'no combat phase');
  assert.ok(!steps.includes('1:draw'), 'no draw step');
  assert.equal(s.players[1].hand.length, 0);
  assert.equal(s.players[1].skips.length, 0, 'used up');
});

test('blocks: BecomesTarget Valiant$ (Heartfire Hero: only the first time each turn by your own spell)', () => {
  let s = table([{ hand: ['Giant Growth', 'Giant Growth'], battlefield: ['Heartfire Hero', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  for (let i = 0; i < 2; i++) {
    s = act(s, 0, { type: 'cast', id: find(s, 'Giant Growth', 'hand') });
    if (s.decision) s = answer(s, [find(s, 'Heartfire Hero')]);
    s = drain(s);
  }
  assert.equal(s.objs[find(s, 'Heartfire Hero')].counters.P1P1, 1);
});

test('blocks: SkipTurn (Chronatog: you skip your next turn)', () => {
  let s = table([{ battlefield: ['Chronatog'] }, { library: lands('Forest', 5) }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'activate', id: find(s, 'Chronatog'), ab: 'A0' }));
  const turns = [];
  for (let i = 0; i < 80 && turns.length < 3; i++) { const n = s.turn.n; s = s.decision ? answerDefault(s) : pass(s); if (s.turn.n !== n) turns.push(s.turn.active); }
  assert.deepEqual(turns, [1, 1, 0]);
});

test('blocks: RemoveCounterAll + CounterRemoved: a suspended card is cast when another effect removes its last time counters (Dust of Moments, 702.62b)', () => {
  let s = table([{ hand: ['Ancestral Vision', 'Dust of Moments'], battlefield: [...lands('Plains', 3), 'Island'], library: lands('Island', 6) }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'suspend'));
  s.objs[find(s, 'Ancestral Vision', 'exile')].counters.TIME = 2;
  s = act(s, 0, { type: 'cast', id: find(s, 'Dust of Moments') });
  if (s.decision?.ask.kind === 'mode') s = answer(s, [0]);
  s = drain(s);
  assert.ok(find(s, 'Ancestral Vision', 'graveyard'), 'cast for free and resolved');
  assert.equal(s.players[0].hand.length, 3, 'drew three');
});

test('blocks: trigger ManaExpend (700.14: Wandertale Mentor, once the fourth mana spent on spells this turn is paid)', () => {
  let s = table([{ hand: ['Divination', 'Lightning Bolt'], battlefield: ['Wandertale Mentor', ...lands('Island', 3), 'Mountain'], library: lands('Island', 4) }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Divination') }));
  assert.equal(s.objs[find(s, 'Wandertale Mentor')].counters.P1P1 || 0, 0, 'three so far');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision) s = answer(s, ['p1']);
  s = drain(s);
  assert.equal(s.objs[find(s, 'Wandertale Mentor')].counters.P1P1, 1, 'expend 4');
});

test('blocks: VillainousChoice (701.55: the owner of the target chooses; The Valeyard makes them face it twice)', () => {
  let s = table([{ hand: ['This Is How It Ends'], battlefield: ['The Valeyard', ...lands('Swamp', 4)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'This Is How It Ends') });
  if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
  s = pass(pass(s));
  const asked = [];
  for (let i = 0; i < 6 && s.decision; i++) { asked.push(s.decision.ask.seat); s = answer(s, [0]); }
  s = drain(s);
  assert.deepEqual(asked, [1, 1], 'the opponent, twice');
  assert.equal(s.players[1].life, 30);
});

test('blocks: Fuzz 69: Remembered.Creature skips the remembered players (Flamebreak: the creatures dealt damage can\'t be regenerated)', () => {
  let s = table([{ hand: ['Flamebreak'], battlefield: lands('Mountain', 3) }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s.objs[find(s, 'Craw Wurm')].regen = 1;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Flamebreak') }));
  assert.equal(s.players[1].life, 37);
  assert.ok(!s.log.some(l => /Nicht automatisch/.test(l)), s.log.filter(l => /Nicht automatisch/.test(l)).join());
  assert.ok(s.command.some(id => s.objs[id].statics?.length || s.objs[id].remembered?.length), 'the no-regeneration effect exists');
});

test("blocks: Fuzz 69: a tiered spell isn't offered when no affordable mode has targets (Cloud's Limit Break)", () => {
  const s = table([{ hand: ["Cloud's Limit Break"], battlefield: lands('Plains', 2) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'no tapped creature for the free mode, the others cost more');
  s.objs[find(s, 'Grizzly Bears')].tapped = true;
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast'));
});

test('blocks: OriginalHost (Blazing Torch: the equipped creature sacrifices the Torch, which deals the damage)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Blazing Torch'] }, {}], { step: 'main1' });
  attach(s, find(s, 'Blazing Torch'), find(s, 'Grizzly Bears'));
  s.objs[find(s, 'Grizzly Bears')].since = 0;
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Grizzly Bears'));
  assert.ok(a, 'granted ability offered');
  s = act(s, 0, a);
  if (s.decision?.ask.kind === 'choose' && s.decision.ask.options.includes(find(s, 'Blazing Torch'))) s = answer(s, [find(s, 'Blazing Torch')]);
  if (s.decision) s = answer(s, ['p1']);
  s = drain(s);
  assert.ok(find(s, 'Blazing Torch', 'graveyard'));
  assert.equal(s.players[1].life, 38);
});

test('blocks: user report: Skullclamp draws two when the equipped creature dies (603.10a, LKI of its attachments)', () => {
  let s = table([{ battlefield: ['Skullclamp', 'Llanowar Elves', 'Grizzly Bears', ...lands('Mountain', 3)], hand: ['Lightning Bolt'], library: lands('Island', 6) }, {}], { step: 'main1' });
  const equip = id => { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Skullclamp'))); if (s.decision) s = answer(s, [id]); s = drain(s); };
  equip(find(s, 'Llanowar Elves'));
  assert.ok(find(s, 'Llanowar Elves', 'graveyard'), 'a 1/1 dies at once');
  assert.equal(s.players[0].hand.length, 3, 'Bolt + two cards');
  equip(find(s, 'Grizzly Bears'));
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  if (s.decision) s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  assert.equal(s.players[0].hand.length, 4, 'two more after the Bolt');
});

test('blocks: user report: "deals combat damage to a player" still triggers when that player dies of it (603.2, Loki)', () => {
  let s = table([{ battlefield: ['Loki, the Deceiver'], library: lands('Island', 5) }, { dummy: true, life: 4 }, { dummy: true }], { step: 'main1' });
  s.objs[find(s, 'Loki, the Deceiver')].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Loki, the Deceiver'), target: 'p1' }]);
  for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[1].lost);
  assert.equal(s.players[0].hand.length, 1, 'Loki draws');
});

test('blocks: MilledOnce per player (Zellix), ChangesZoneAll FirstTime (Crawling Sensation)', () => {
  let s = table([{ battlefield: ['Zellix, Sanity Flayer', 'Crawling Sensation'], library: ['Grizzly Bears', 'Island', 'Forest', 'Mountain'] }, { library: ['Llanowar Elves', 'Wastes'] }], { step: 'main1' });
  const tokens = name => s.battlefield.filter(id => ch(s, s.objs[id]).name === name && s.objs[id].token).length;
  mill(s, 0, 2); mill(s, 1, 1); // both mill a creature: two Horrors; your Island is your first land this turn: one Insect
  s = drain(s);
  assert.equal(tokens('Horror'), 2);
  assert.equal(tokens('Insect'), 1);
  mill(s, 0, 1); // Forest: not the first time this turn
  s = drain(s);
  assert.equal(tokens('Insect'), 1);
});

test('blocks: Counter CantHappen ValidCause (Autumn\'s Veil: not by blue spells)', () => {
  for (const [counter, zone] of [['Counterspell', 'battlefield'], ['Mana Tithe', 'graveyard']]) { // a white counter still works
    let s = table([{ battlefield: lands('Forest', 3), hand: ["Autumn's Veil", 'Grizzly Bears'] }, { battlefield: [...lands('Island', 2), 'Plains'], hand: [counter] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, "Autumn's Veil") });
    s = drain(s);
    s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
    s = pass(s);
    s = act(s, 1, { type: 'cast', id: find(s, counter) });
    if (s.decision?.ask.kind === 'choose') s = answer(s, [find(s, 'Grizzly Bears', 'stack')]);
    s = drain(s);
    assert.ok(find(s, 'Grizzly Bears', zone), counter);
  }
});

test('blocks: DividedUpTo (Lathiel: distribute up to that many counters, the last target needn\'t take the rest)', () => {
  let s = table([{ battlefield: ['Lathiel, the Bounteous Dawn', 'Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main2' });
  gainLife(s, 0, 4);
  s = pass(s); s = pass(s); // to the end step
  while (s.decision?.ask.kind !== 'choose') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [find(s, 'Grizzly Bears'), find(s, 'Llanowar Elves')]);
  assert.equal(s.decision.ask.kind, 'number');
  s = answer(s, 1); // Bears 1
  assert.equal(s.decision.ask.max, 3, 'Elves: up to the rest');
  s = answer(s, 2);
  s = drain(s);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1);
  assert.equal(s.objs[find(s, 'Llanowar Elves')].counters.P1P1, 2);
});

test('blocks: Sac cost WithDifferentNames (Transmutation Font: three artifact tokens with different names)', () => {
  let s = table([{ battlefield: ['Transmutation Font', ...lands('Wastes', 3)], library: ['Sol Ring', 'Wastes'] }, {}], { step: 'main1' });
  for (const t of ['@c_a_clue_draw', '@c_a_clue_draw', '@c_a_food_sac']) createToken(s, t, 0);
  const font = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Transmutation Font') && /Search/.test(a.label));
  assert.ok(!font(), 'two names only');
  createToken(s, '@c_a_treasure_sac', 0);
  assert.ok(font(), 'Clue, Food, Treasure');
  s = act(s, 0, font());
  const clues = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Clue');
  assert.throws(() => answer(s, [...clues, find(s, 'Food')]), /verschiedene Namen/);
  assert.deepEqual(new Set(s.decision.ask.default.map(id => ch(s, s.objs[id]).name)), new Set(['Clue', 'Food', 'Treasure']));
});

test('blocks: Protection Choices CardType (Pippin: protection from the card type of your choice)', () => {
  let s = table([{ battlefield: ['Pippin, Guard of the Citadel', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Pippin, Guard of the Citadel')].since = 0;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Pippin, Guard of the Citadel')));
  if (s.decision?.ask.kind === 'choose') s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let n = 0; n < 20 && s.decision?.ask.kind !== 'mode'; n++) s = s.decision ? answerDefault(s) : pass(s);
  const i = s.decision.ask.options.find(o => o.label === 'Hexereien').i;
  s = answer(s, [i]);
  s = drain(s);
  const bears = ch(s, s.objs[find(s, 'Grizzly Bears')]);
  assert.ok(bears.keywords.includes('Protection from Sorcery'));
  assert.ok(protectedFrom(s, bears, { types: ['Sorcery'], colors: ['R'] }) && !protectedFrom(s, bears, { types: ['Instant'], colors: ['R'] }));
});

test('blocks: TokenBlocking (Brimaz blocks: a Cat Soldier enters blocking that creature, 509.3b)', () => {
  let s = table([{ battlefield: ['Hill Giant'] }, { battlefield: ['Brimaz, King of Oreskos'] }], { step: 'main1' });
  s.objs[find(s, 'Hill Giant')].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hill Giant'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Brimaz, King of Oreskos'), attacker: find(s, 'Hill Giant') }]);
  for (let i = 0; i < 30 && s.turn.step !== 'damage'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const cat = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Cat Soldier');
  assert.ok(cat != null);
  assert.ok(s.combat.attackers[find(s, 'Hill Giant')].blockers.includes(cat));
});

test('blocks: CanAttackDefender ValidAttacked (Weathered Sentinels attacks only players who attacked you during their last turn)', () => {
  let s = table([{ battlefield: ['Weathered Sentinels'] }, { battlefield: ['Grizzly Bears'] }, {}], { active: 1, step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p0' }]);
  while (!(s.decision?.ask.kind === 'attackers' && s.decision.ask.seat === 0)) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.options.find(o => o.id === find(s, 'Weathered Sentinels')).targets, ['p1']);
});

test('blocks: TopCardOfLibraryIs (Mul Daya Channelers: +3/+3 while the top card is a creature card)', () => {
  const s = table([{ battlefield: ['Mul Daya Channelers'], library: ['Grizzly Bears', 'Forest'] }, {}], { step: 'main1' });
  const id = find(s, 'Mul Daya Channelers');
  assert.equal(ch(s, s.objs[id]).p, 5);
  draw(s, 0);
  assert.equal(ch(s, s.objs[id]).p, 2, 'a land on top');
});

test('blocks: DeclaresBlockers (Odric and three others attack: you choose how the opponent blocks)', () => {
  let s = table([{ battlefield: ['Odric, Master Tactician', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }, { battlefield: ['Wall of Omens'] }], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, s.battlefield.filter(id => s.objs[id].ctrl === 0).map(id => ({ id, target: 'p1' })));
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.seat, 0, 'the attacker decides');
  s = answer(s, [{ id: find(s, 'Wall of Omens'), attacker: find(s, 'Llanowar Elves') }]);
  assert.deepEqual(s.combat.attackers[find(s, 'Llanowar Elves')].blockers, [find(s, 'Wall of Omens')]);
});

test('blocks: OpponentTurn restriction (Take the Bait: cast only during an opponent\'s turn, in combat)', () => {
  const s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: [...lands('Plains', 2), ...lands('Mountain', 2)], hand: ['Take the Bait'] }], { step: 'begincombat' });
  s.turn.priority = 1;
  assert.ok(legalActions(s, 1).some(a => a.type === 'cast'), 'opponent\'s turn, combat');
  const own = table([{ battlefield: [...lands('Plains', 2), ...lands('Mountain', 2)], hand: ['Take the Bait'] }, {}], { step: 'begincombat' });
  assert.ok(!legalActions(own, 0).some(a => a.type === 'cast'), 'not on your own turn');
});

test('blocks: CopyPermanent DefinedName (Mutable Explorer: a tapped Mutavault token)', () => {
  let s = table([{ battlefield: lands('Forest', 3), hand: ['Mutable Explorer'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mutable Explorer') });
  s = drain(s);
  const vault = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Mutavault');
  assert.ok(vault != null && s.objs[vault].token && s.objs[vault].tapped);
});

test('blocks: RollDice IgnoreLower (Berserker\'s Frenzy: roll two d20 and ignore the lower roll, 706.6)', () => {
  let s = table([{ battlefield: lands('Mountain', 3), hand: ["Berserker's Frenzy"] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Berserker's Frenzy") });
  s = drain(s);
  const line = s.log.find(l => /würfelt \(W20\)/.test(l));
  const [a, b] = line.match(/\(W20\): (\d+) \+ (\d+)/).slice(1).map(Number);
  assert.match(line, new RegExp(`zählt: ${Math.max(a, b)}$`));
});

test('blocks: DeclaresAttackers (Master Warcraft: you choose which creatures attack this turn)', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: lands('Mountain', 4), hand: ['Master Warcraft'] }], { step: 'begincombat' });
  s.objs[find(s, 'Grizzly Bears')].since = 0;
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Master Warcraft') });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.seat, 1);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  assert.equal(s.combat.attackers[find(s, 'Grizzly Bears')].target, 'p1');
});

test('blocks: DigUntil OptionalFoundMove (Songbirds\' Blessing: you may put the Aura onto the battlefield, else into your hand)', () => {
  let s = table([{ battlefield: ['Grizzly Bears', "Songbirds' Blessing"], library: ['Island', 'Pacifism', 'Forest'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Grizzly Bears')].since = 0;
  s.objs[find(s, "Songbirds' Blessing")].attachedTo = find(s, 'Grizzly Bears');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'yesno') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, false);
  assert.ok(find(s, 'Pacifism', 'hand'));
  assert.equal(ch(s, s.objs[s.players[0].library.at(-1)]).name, 'Island', 'the rest to the bottom');
});

test('blocks: Dig DefinedExiler (Shared Fate: draws exile an opponent\'s top card, which the exiler may play)', () => {
  let s = table([{ battlefield: ['Shared Fate'], library: lands('Island', 3) }, { library: ['Forest', 'Mountain'] }], { step: 'main1' });
  draw(s, 0); // a replacement, no stack: still main phase 1
  const forest = s.exile[0]; // face down: no name
  assert.equal(s.objs[forest].exiler, 0);
  assert.ok(legalActions(s, 0).some(a => a.type === 'play' && a.id === forest), 'you may play the card you exiled');
  assert.ok(!legalActions(s, 1).some(a => a.id === forest));
});

test('blocks: Milled per card (Glowing One), Taps Attacker False (Verity Circle), AttackersDeclaredOneTarget ValidAttackersAmount (Horn of the Mark)', () => {
  let s = table([{ battlefield: ['Glowing One'] }, { library: ['Grizzly Bears', 'Llanowar Elves', 'Forest'] }], { step: 'main1' });
  mill(s, 1, 3);
  s = drain(s);
  assert.equal(s.players[0].life, 42, 'two nonland cards');

  s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Verity Circle'], library: lands('Island', 5) }], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  for (let i = 0; i < 10 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].hand.length, 0, 'tapped as an attacker: no card');
  tap(s, find(s, 'Hill Giant'));
  s = resolve(pass(s)); // the trigger waits for the next priority
  assert.equal(s.players[1].hand.length, 1, 'tapped otherwise: a card');

  s = table([{ battlefield: ['Horn of the Mark', 'Grizzly Bears', 'Hill Giant'] }, {}, {}], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }, { id: find(s, 'Hill Giant'), target: 'p2' }]);
  s = resolve(s);
  assert.ok(!s.log.some(l => /Auslöser: Horn of the Mark/.test(l)), 'one creature at each player: no trigger');
});

test('blocks: CostContainsX (Elementalist\'s Palette), ConditionOpponentTurn, withoutForetell (Dream Devourer)', () => {
  let s = table([{ battlefield: ["Elementalist's Palette"], hand: ['Mind Stone', 'Endless One'] }, {}], { step: 'main1' }); // its other ability gives one mana of any color
  s.objs[find(s, "Elementalist's Palette")].counters.CHARGE = 2;
  const casts = legalActions(s, 0).filter(a => a.type === 'cast').map(a => ch(s, s.objs[a.id]).name);
  assert.deepEqual(casts, ['Endless One'], 'only a cost with {X}');
  s = act(s, 0, { type: 'cast', id: find(s, 'Endless One') });
  if (s.decision?.ask.kind === 'number') { assert.equal(s.decision.ask.max, 2, 'X = 2 from the charge counters'); s = answer(s, 2); }
  s = drain(s);
  assert.equal(s.objs[find(s, 'Endless One')].counters.P1P1, 2);
  assert.ok(!conditionsHold(s, { ctrl: 0, src: null, svars: {} }, { ConditionOpponentTurn: 'True' }) && conditionsHold(s, { ctrl: 1, src: null, svars: {} }, { ConditionOpponentTurn: 'True' }));
  s = table([{ battlefield: ['Dream Devourer'], hand: ['Grizzly Bears', 'Forest'] }, {}], { step: 'main1' });
  assert.ok(ch(s, s.objs[find(s, 'Grizzly Bears')]).keywords.some(k => k.startsWith('Foretell')));
  assert.ok(!ch(s, s.objs[find(s, 'Forest')]).keywords.some(k => k.startsWith('Foretell')), 'not lands');
});

test('blocks: Dig Attacking (Winota: the Human enters tapped and attacking)', () => {
  let s = table([{ battlefield: ['Winota, Joiner of Forces', 'Llanowar Elves'], library: ['Forest', 'Benalish Marshal', 'Island', 'Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Llanowar Elves'), target: 'p1' }]);
  for (let i = 0; i < 30 && !s.battlefield.some(id => ch(s, s.objs[id]).name === 'Benalish Marshal'); i++) s = s.decision ? answerDefault(s) : pass(s);
  const m = find(s, 'Benalish Marshal', 'battlefield');
  assert.ok(s.objs[m].tapped && s.combat.attackers[m]?.target === 'p1');
});

test('blocks: Destroyed ValidCauser (Karmic Justice: only when an opponent destroys)', () => {
  let s = table([{ battlefield: ['Karmic Justice', 'Sol Ring'] }, { battlefield: [...lands('Mountain', 2), 'Grizzly Bears'], hand: ['Shatter'] }], { step: 'main1', active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Shatter') });
  for (let i = 0; i < 20 && !s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'); i++)
    s = s.decision ? (/Karmic Justice: Ziel/.test(s.decision.ask.prompt) ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s)) : pass(s);
  assert.ok(s.players[0].graveyard.some(id => ch(s, s.objs[id]).name === 'Sol Ring'));
  assert.ok(s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), 'Karmic Justice destroys a permanent of the causer');
  s = table([{ battlefield: ['Karmic Justice', 'Sol Ring', ...lands('Mountain', 2)], hand: ['Shatter'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Shatter') });
  s = drain(s);
  assert.ok(!s.log.some(l => /Auslöser: Karmic Justice/.test(l)), 'not when you destroy it yourself');
});

test('blocks: basePower/baseToughness compare after 7b, before counters (Sword of the Squeak)', () => {
  const s = table([{ battlefield: ['Sword of the Squeak', 'Grizzly Bears', 'Llanowar Elves', 'Hill Giant'] }, {}], { step: 'main1' });
  attach(s, find(s, 'Sword of the Squeak'), find(s, 'Grizzly Bears'));
  s.objs[find(s, 'Llanowar Elves')].counters.P1P1 = 1; // a 2/2 with base 1/1
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 3, 'only the Elves count');
});

test('blocks: *All with a target player only touches that player\'s permanents (Mana Short, Kiora Bests the Sea God)', () => {
  let s = table([{ battlefield: [...lands('Island', 3), 'Plains', 'Plains'], hand: ['Mana Short'] }, { battlefield: ['Forest', 'Forest'] }], { step: 'main1' });
  s.players[1].pool.G = 2;
  s = act(s, 0, { type: 'cast', id: find(s, 'Mana Short') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? (/Ziel/.test(s.decision.ask.prompt) ? answer(s, ['p1']) : answerDefault(s)) : pass(s);
  assert.ok(all(s, 'Forest').every(id => s.objs[id].tapped), 'their lands tapped');
  assert.ok(all(s, 'Plains').some(id => !s.objs[id].tapped), 'not mine');
  assert.equal(s.players[1].pool.G, 0, 'their unspent mana is lost');
});

test('blocks: trigger conditions read StoreSVar values (Desert Were-Worm: one extra combat per turn)', () => {
  let s = table([{ hand: ['Desert Were-Worm'], battlefield: [...lands('Mountain', 6), 'Craw Wurm', 'Hill Giant', 'Hill Giant'] }, {}], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  s = act(s, 0, { type: 'cast', id: find(s, 'Desert Were-Worm') });
  s = resolve(s);
  let combats = 0;
  for (let i = 0; i < 200 && s.turn.active === 0; i++) {
    if (s.decision?.ask.kind === 'attackers') { combats++; s = answer(s, s.decision.ask.options.filter(o => ch(s, s.objs[o.id]).name !== 'Desert Were-Worm').map(o => ({ id: o.id, target: 'p1' }))); continue; }
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(combats, 2, 'power 12 attacks once more, but only once');
});

test('blocks: can only attack alone, AttackerUnblocked ValidDefender (Master of Cruelties); CantBeCast Phases (Marisi)', () => {
  let s = table([{ battlefield: ['Master of Cruelties', 'Grizzly Bears'] }, { dummy: true }], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  const both = [{ id: find(s, 'Master of Cruelties'), target: 'p1' }, { id: find(s, 'Grizzly Bears'), target: 'p1' }];
  assert.throws(() => answer(s, both), /allein/);
  s = answer(s, both.slice(0, 1));
  for (let i = 0; i < 30 && s.turn.step !== 'endcombat'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 1, 'life becomes 1, no combat damage');

  s = table([{ battlefield: ['Marisi, Breaker of the Coil'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'begincombat' });
  s.turn.priority = 1;
  assert.ok(!legalActions(s, 1).some(a => a.type === 'cast'), 'no spells during combat');
  s = table([{ battlefield: ['Marisi, Breaker of the Coil'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1' });
  s.turn.priority = 1;
  assert.ok(legalActions(s, 1).some(a => a.type === 'cast'), 'outside combat');
});

test('blocks: CantPutCounter (Solemnity: no counters on permanents or players; Darksteel Angel: only -1/-1)', () => {
  let s = table([{ battlefield: ['Solemnity', 'Grizzly Bears', 'Glistener Elf'] }, { dummy: true }], { step: 'main1' });
  for (const id of s.battlefield) s.objs[id].since = 0;
  assert.equal(addCounters(s, find(s, 'Grizzly Bears'), 'P1P1', 2), 0);
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Glistener Elf'), target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'endcombat'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].poison, 0, 'infect damage gives no poison counters');
  s = table([{ battlefield: ['Darksteel Angel', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const b = find(s, 'Grizzly Bears');
  assert.equal(addCounters(s, b, 'M1M1', 1), 0);
  assert.equal(addCounters(s, b, 'P1P1', 1), 1);
});

test('blocks: NoCleanupDamage (Ancient Adamantoise keeps its damage)', () => {
  let s = table([{ battlefield: ['Ancient Adamantoise', 'Grizzly Bears'] }, {}], { step: 'end' });
  s.objs[find(s, 'Ancient Adamantoise')].damage = 5;
  s.objs[find(s, 'Grizzly Bears')].damage = 1;
  s = passRound(s);
  assert.equal(s.objs[find(s, 'Ancient Adamantoise')].damage, 5);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].damage, 0);
});

test('blocks: Dig DestZone2Optional (Nylea), Animate RememberAnimated (Rise and Shine), RemoveArtifactTypes (Swift Reconfiguration)', () => {
  let s = table([{ battlefield: ['Nylea, Keen-Eyed', ...lands('Forest', 3)], library: ['Island', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'activate', id: find(s, 'Nylea, Keen-Eyed'), ab: legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Nylea, Keen-Eyed')).ab });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' && /Friedhof/.test(s.decision.ask.prompt) ? answer(s, false) : answerDefault(s)) : pass(s);
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Island', 'kept on top');

  s = table([{ battlefield: ['Sol Ring', 'Island', 'Island'], hand: ['Rise and Shine'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Rise and Shine') });
  s = drain(s);
  const r = ch(s, s.objs[find(s, 'Sol Ring')]);
  assert.ok(r.types.includes('Creature') && r.p === 4 && r.t === 4);

  s = table([{ battlefield: ['Bonesplitter', 'Grizzly Bears'] }, {}], { step: 'main1' });
  attach(s, find(s, 'Bonesplitter'), find(s, 'Grizzly Bears'));
  s.effects.push({ ts: s.ts++, ids: [find(s, 'Bonesplitter')], mod: { RemoveCardTypes: 'True', RemoveArtifactTypes: 'True', AddType: ['Artifact', 'Vehicle'] }, until: 'never' });
  const c = ch(s, s.objs[find(s, 'Bonesplitter')]);
  assert.ok(c.subtypes.includes('Vehicle') && !c.subtypes.includes('Equipment'));
});

test('blocks: DivideEvenly and a relative cost increase per extra target (Fireball)', () => {
  let s = table([{ battlefield: lands('Mountain', 7), hand: ['Fireball'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Fireball') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'number' ? answer(s, 5) : /Ziel/.test(q.prompt) ? answer(s, [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]) : answerDefault(s);
  }
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 7, 'X=5, {R} and {1} for the second target');
  assert.ok(!s.battlefield.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), '2 damage each (5/2 rounded down)');
  assert.equal(s.objs[find(s, 'Hill Giant')].damage, 2);
});

test('blocks: ReplacedCard$CardManaCost in an ETB replacement (Thunderous Velocipede, Fuzz 74)', () => {
  let s = table([{ battlefield: ['Thunderous Velocipede', ...lands('Forest', 8)], hand: ['Grizzly Bears', 'Craw Wurm'] }, {}], { step: 'main1' });
  for (const n of ['Grizzly Bears', 'Craw Wurm']) { s = act(s, 0, { type: 'cast', id: find(s, n) }); s = resolve(s); }
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'battlefield')].counters.P1P1, 1, 'mana value 2: one counter');
  assert.equal(s.objs[find(s, 'Craw Wurm', 'battlefield')].counters.P1P1, 3, 'mana value 6: three counters');
});

test('blocks: RollDice EvenOddResults (Clown Car: a Clown per odd result, a counter per even one)', () => {
  let s = table([{ battlefield: lands('Plains', 5), hand: ['Clown Car'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Clown Car') });
  if (s.decision?.ask.kind === 'number') s = answer(s, 3);
  s = drain(s);
  const rolls = s.log.find(l => /würfelt/.test(l)).match(/: (.*?)(?: =|$)/)[1].split(' + ').map(Number);
  assert.equal(rolls.length, 3);
  assert.equal(all(s, 'Clown Robot', 'battlefield').length, rolls.filter(r => r % 2).length);
  assert.equal(s.objs[find(s, 'Clown Car', 'battlefield')].counters.P1P1 || 0, rolls.filter(r => r % 2 === 0).length);
});

test('user report: characteristic-defining P/T works in every zone (Cruel Somnophage died on cast; Tarmogoyf)', () => {
  let s = table([{ battlefield: ['Swamp', 'Swamp'], hand: ['Cruel Somnophage', 'Tarmogoyf'], graveyard: ['Grizzly Bears', 'Hill Giant'] }, { graveyard: ['Llanowar Elves', 'Lightning Bolt'] }], { step: 'main1' });
  assert.equal(ch(s, s.objs[find(s, 'Tarmogoyf')]).p, 2, 'in hand too (604.3): creature, instant');
  s = act(s, 0, { type: 'cast', id: find(s, 'Cruel Somnophage') });
  s = resolve(s);
  const c = ch(s, s.objs[find(s, 'Cruel Somnophage', 'battlefield')]);
  assert.deepEqual([c.p, c.t], [3, 3], 'creature cards in all graveyards');
});

test('user report: The Water Crystal adds four to a kicked Maddening Cacophony too (could not reproduce)', () => {
  let s = table([{ battlefield: ['The Water Crystal', ...lands('Island', 6)], hand: ['Maddening Cacophony'] }, { library: lands('Forest', 40) }, { library: lands('Forest', 31) }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Maddening Cacophony') });
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.deepEqual([1, 2].map(i => s.players[i].graveyard.length), [24, 20], 'half rounded up, plus four');
});

test('Play AllowRepeats: Mnemonic Deluge casts three copies of one card', () => {
  let s = table([{ battlefield: lands('Island', 9), hand: ['Mnemonic Deluge'] }, { graveyard: ['Lightning Bolt'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mnemonic Deluge') });
  for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) s = s.decision ? (/Ziel/.test(s.decision.ask.prompt) && s.decision.ask.options.some(o => o === 'p1') ? answer(s, ['p1']) : answerDefault(s)) : pass(s);
  assert.equal(s.players[1].life, 31, 'three Bolts to the opponent');
  assert.equal(s.players[0].graveyard.length + s.players[1].graveyard.length, 0, '704.5e: the copies cease to exist');
  assert.equal(s.exile.length, 2, 'the Bolt and the Deluge are exiled');
});

test('ChangeZone Exactly: Burning-Rune Demon finds exactly two differently named cards, an opponent picks one for the hand', () => {
  let s = table([{ hand: ['Burning-Rune Demon'], battlefield: lands('Swamp', 6), library: ['Lightning Bolt', 'Grizzly Bears', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Burning-Rune Demon') });
  let sawExact = false;
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q && /wählen/.test(q.prompt) && q.max === 2) { sawExact = true; assert.throws(() => answer(s, [q.options[0]]), /Genau 2/); }
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.ok(sawExact, 'the search was asked');
  assert.equal(s.players[0].hand.length, 1, 'one to the hand');
  assert.equal(s.players[0].graveyard.length, 1, 'the other to the graveyard');
});

test('Effect Defined: Vines of Vastwood, kicked: +4/+4 and opponents cannot target it', () => {
  let s = table([{ hand: ['Vines of Vastwood'], battlefield: ['Grizzly Bears', ...lands('Forest', 2)] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Vines of Vastwood') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const bears = find(s, 'Grizzly Bears');
  assert.equal(ch(s, s.objs[bears]).p, 6, 'kicked');
  const bolt = find(s, 'Lightning Bolt');
  assert.ok(!canTarget(s, bears, { ctrl: 1, src: bolt, self: 1, svars: {}, id: null }), "an opponent's Bolt can't target it");
  assert.ok(canTarget(s, bears, { ctrl: 0, src: bolt, self: 1, svars: {}, id: null }), 'its controller can');
});

test('Blight effect (701.68): High Perfect Morcant makes each opponent blight 1; without a creature nothing happens', () => {
  let s = table([{ hand: ['High Perfect Morcant'], battlefield: ['Swamp', 'Forest', 'Swamp', 'Forest'] }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'High Perfect Morcant') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(['Hill Giant', 'Grizzly Bears'].map(n => s.objs[find(s, n)].counters?.M1M1 ?? 0), [1, 0], 'P2 chose the tougher creature by default');
  assert.ok(!s.over && !s.players[2].lost, 'P3 has no creature: nothing happens (701.68b)');
});

test('TapOrUntapAll: Turnabout taps all lands of the target player, or untaps them', () => {
  for (const untapIt of [false, true]) {
    let s = table([{ hand: ['Turnabout'], battlefield: lands('Island', 4) }, { battlefield: ['Forest', 'Forest', 'Grizzly Bears'] }], { step: 'main1' });
    if (untapIt) for (const id of all(s, 'Forest')) s.objs[id].tapped = true;
    s = act(s, 0, { type: 'cast', id: find(s, 'Turnabout') });
    for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
      const q = s.decision?.ask;
      s = !q ? pass(s) : /Ziel/.test(q.prompt) ? answer(s, ['p1']) : q.kind === 'mode' && /tappen/.test(q.prompt) ? answer(s, [untapIt ? 1 : 0])
        : q.kind === 'mode' || q.kind === 'choose' && q.options.includes('Land') ? answer(s, [q.options.find(o => (o.label ?? o) === 'Land')?.i ?? 'Land']) : answerDefault(s);
    }
    assert.deepEqual(all(s, 'Forest').map(id => !!s.objs[id].tapped), [!untapIt, !untapIt], untapIt ? 'untapped' : 'tapped');
    assert.ok(!s.objs[find(s, 'Grizzly Bears')].tapped, 'only lands');
  }
});

test('AddOrRemoveCounter: Clockspinning removes a time counter from a suspended card or adds one to a permanent', () => {
  let s = table([{ hand: ['Clockspinning'], battlefield: ['Island', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  addCounters(s, bears, 'P1P1', 2);
  s = act(s, 0, { type: 'cast', id: find(s, 'Clockspinning') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q) console.log('Q', q.kind, q.prompt, JSON.stringify(q.options)?.slice(0, 200));
    s = !q ? pass(s) : q.kind === 'yesno' ? answer(s, false) : q.options.includes(bears) ? answer(s, [bears]) : /entfernen\?/.test(q.prompt) ? answer(s, [1]) : answerDefault(s);
  }
  assert.equal(s.objs[bears].counters.P1P1, 1, 'one +1/+1 counter removed');
});

test("user report: Captain N'ghathrod gives menace to itself and other Horrors (a single blocker is refused)", () => {
  let s = table([{ battlefield: ["Captain N'ghathrod", 'Abomination of Gudul', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const cap = find(s, "Captain N'ghathrod"), other = find(s, 'Abomination of Gudul');
  assert.ok(ch(s, s.objs[other]).subtypes.includes('Horror'), 'test card is a Horror');
  assert.deepEqual([cap, other, find(s, 'Grizzly Bears')].map(id => hasKw(ch(s, s.objs[id]), 'Menace')), [true, true, false]);
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: cap, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: find(s, 'Hill Giant'), attacker: cap }]), /hat Bedrohlichkeit/);
});

test("user report: Captain N'ghathrod mills on combat damage, then takes a milled creature at the end step", () => {
  let s = table([{ battlefield: ["Captain N'ghathrod"] }, { battlefield: ['Hill Giant'], library: ['Grizzly Bears', 'Forest', 'Ornithopter', ...lands('Forest', 5)] }], { step: 'main1' });
  const cap = find(s, "Captain N'ghathrod");
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: cap, target: 'p1' }]);
  let options;
  for (let i = 0; i < 60 && s.turn.n === 1; i++) {
    if (s.turn.step === 'end' && s.decision) options = s.decision.ask.options.map(id => s.objs[id].def);
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(options, ['grizzly bears', 'ornithopter'], 'milled artifact or creature cards, not the land');
  assert.equal(s.players[1].graveyard.length, 2, 'three milled, one taken');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 0, 'under your control');
});

test('AddPhase ConditionFirstCombat: Tifa adds a combat only after the first one', () => {
  let s = table([{ battlefield: ['Tifa, Martial Artist', 'Craw Wurm'] }, {}], { step: 'main1' });
  const wurm = find(s, 'Craw Wurm');
  s.objs[wurm].counters = { P1P1: 1 }; // 7/5: power 7 or greater
  let combats = 0;
  for (let i = 0; i < 80 && s.turn.n === 1; i++) {
    if (s.decision?.ask.kind === 'attackers') { combats++; s = answer(s, [{ id: wurm, target: 'p1' }]); } else s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(combats, 2, 'one extra combat, not one per combat');
  assert.equal(s.players[1].life, 40 - 14);
});

test('count TriggeredCard$AttachedTo: Hateful Eidolon draws one card per Aura you had on the creature that died', () => {
  let s = table([{ battlefield: ['Hateful Eidolon', 'Grizzly Bears', 'Pacifism', 'Pacifism', 'Mountain'], hand: ['Lightning Bolt'], library: lands('Island', 5) }, { battlefield: ['Pacifism'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  for (const id of all(s, 'Pacifism')) s.objs[id].attachedTo = bears;
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  const hand = s.players[0].hand.length;
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.options.includes(bears) ? [bears] : s.decision.ask.default) : pass(s);
  assert.ok(!s.objs[bears] || s.objs[bears].zone !== 'battlefield', 'the Bears died');
  assert.equal(s.players[0].hand.length - hand, 2, "your two Pacifisms, not the opponent's");
});

test('trig TapAll / UntapAll: Deeproot Pilgrimage once per batch of tapped Merfolk; The Millennium Calendar counts untapped permanents', () => {
  let s = table([{ battlefield: ['Deeproot Pilgrimage', 'Merfolk of the Pearl Trident', 'Merfolk of the Pearl Trident', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Deeproot Pilgrimage')].since = -5;
  for (const id of all(s, 'Merfolk of the Pearl Trident')) s.objs[id].since = -5;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [...all(s, 'Merfolk of the Pearl Trident'), find(s, 'Grizzly Bears')].map(id => ({ id, target: 'p1' })));
  for (let i = 0; i < 10 && (s.decision || s.stack.length || s.turn.step === 'attackers'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(all(s, 'Merfolk').filter(id => s.objs[id].token).length, 1, 'one token for two tapped Merfolk');

  s = table([{ battlefield: ['The Millennium Calendar', 'Forest', 'Forest', 'Grizzly Bears'] }, {}], { step: 'end', active: 1 });
  for (const id of [...all(s, 'Forest'), find(s, 'Grizzly Bears')]) s.objs[id].tapped = true;
  for (let i = 0; i < 20 && s.turn.active !== 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 10 && (s.turn.step === 'untap' || s.turn.step === 'upkeep' && (s.stack.length || s.decision)); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'The Millennium Calendar')].counters?.TIME, 3, 'three permanents untapped');
});

test('trig ChangesController: Khârn prevents damage, an opponent gains control, and you (who lost it) draw two', () => {
  let s = table([{ battlefield: ['Khârn the Betrayer', 'Mountain'], hand: ['Lightning Bolt'], library: lands('Island', 5) }, {}], { step: 'main1' });
  const kharn = find(s, 'Khârn the Betrayer');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  const hand = s.players[0].hand.length;
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.options.includes(kharn) ? [kharn] : s.decision.ask.default) : pass(s);
  assert.equal(s.objs[kharn].ctrl, 1, 'the opponent controls Khârn');
  assert.equal(s.objs[kharn].damage ?? 0, 0, 'damage prevented');
  assert.equal(s.players[0].hand.length - hand, 2, 'the player who lost control draws');
  assert.equal(s.players[1].hand.length, 0);
});

test('delayed ChangesController: Ray of Command taps the creature when you lose control of it', () => {
  let s = table([{ hand: ['Ray of Command'], battlefield: lands('Island', 4) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[bears].tapped = true;
  s = act(s, 0, { type: 'cast', id: find(s, 'Ray of Command') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.objs[bears].ctrl, s.objs[bears].tapped], [0, false], 'untapped, yours');
  for (let i = 0; i < 40 && s.turn.n === 1 && !(s.objs[bears].ctrl === 1 && !s.stack.length && !s.pending.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.n, 1, 'still this turn (cleanup)');
  assert.deepEqual([s.objs[bears].ctrl, s.objs[bears].tapped], [1, true], 'back to its owner, tapped');
});

test('repl DrawCards: Alms Collector turns an opponent\'s draw of two or more into one card each', () => {
  let s = table([{ battlefield: ['Alms Collector'], library: lands('Island', 5) }, { library: lands('Forest', 5) }], { step: 'main1' });
  draw(s, 1, 3);
  assert.deepEqual([s.players[0].hand.length, s.players[1].hand.length], [1, 1], 'one each instead of three');
  draw(s, 1, 1);
  assert.equal(s.players[1].hand.length, 2, 'a single card is not replaced');
  draw(s, 0, 2);
  assert.equal(s.players[0].hand.length, 3, 'your own draws are not replaced');
});

test('repl DrawCards: Quantum Riddler draws one more with at most one card in hand', () => {
  let s = table([{ battlefield: ['Quantum Riddler'], library: lands('Island', 8) }, {}], { step: 'main1' });
  draw(s, 0, 1);
  assert.equal(s.players[0].hand.length, 2, 'empty hand: 1 + 1');
  draw(s, 0, 2);
  assert.equal(s.players[0].hand.length, 4, 'two in hand: not replaced');
});

test("XMin: Katara's X can't be 0", () => {
  let s = table([{ battlefield: ["Katara, Water Tribe's Hope", 'Grizzly Bears', ...lands('Island', 3)] }, {}], { step: 'main1' });
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, "Katara, Water Tribe's Hope"));
  assert.ok(a, 'the ability is offered');
  s = act(s, 0, a);
  assert.equal(s.decision?.ask.kind, 'number');
  assert.equal(s.decision.ask.min, 1, 'X starts at 1');
  s = answer(s, 2);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([ch(s, s.objs[find(s, 'Grizzly Bears')]).p, ch(s, s.objs[find(s, 'Grizzly Bears')]).t], [2, 2]);
});

test('ControlSpell: Commandeer takes an opponent\'s Lightning Bolt and points it back', () => {
  let s = table([{ hand: ['Commandeer'], battlefield: lands('Island', 7) }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision) s = answer(s, s.decision.ask.options.includes('p0') ? ['p0'] : s.decision.ask.default);
  s = pass(s);
  assert.equal(s.turn.priority, 0, 'you may respond');
  s = act(s, 0, { type: 'cast', id: find(s, 'Commandeer') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q) console.log('Q', q.kind, q.prompt, JSON.stringify(q.options)?.slice(0, 200));
    s = !q ? pass(s) : q.kind === 'yesno' ? answer(s, true) : q.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s);
  }
  assert.deepEqual([s.players[0].life, s.players[1].life], [40, 37], 'the Bolt, now yours, hits its caster');
});

test('Unbound Flourishing: X doubles for permanent spells; instants with X are copied (SpellAbilityCast, HasXManaCost, ChangeX)', () => {
  let s = table([{ battlefield: ['Unbound Flourishing', ...lands('Forest', 4)], hand: ['Endless One'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Endless One') });
  while (s.decision) s = answer(s, s.decision.ask.kind === 'number' ? 2 : s.decision.ask.default);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Endless One')].counters?.P1P1, 4, 'X=2 doubled');

  s = table([{ battlefield: ['Unbound Flourishing', ...lands('Mountain', 3)], hand: ['Fireball'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Fireball') });
  while (s.decision) s = answer(s, s.decision.ask.kind === 'number' ? 2 : s.decision.ask.options?.includes('p1') ? ['p1'] : s.decision.ask.default);
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.options?.includes('p1') ? ['p1'] : s.decision.ask.default) : pass(s);
  assert.equal(s.players[1].life, 40 - 4, 'Fireball and its copy, 2 each');
});

test('CopyForEachCanTarget, IsSingleTarget: Zada copies Giant Growth for each other creature you control', () => {
  let s = table([{ battlefield: ['Zada, Hedron Grinder', 'Grizzly Bears', 'Ornithopter', 'Forest'], hand: ['Giant Growth'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const zada = find(s, 'Zada, Hedron Grinder');
  s = act(s, 0, { type: 'cast', id: find(s, 'Giant Growth') });
  while (s.decision) s = answer(s, s.decision.ask.options.includes(zada) ? [zada] : s.decision.ask.default);
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(['Zada, Hedron Grinder', 'Grizzly Bears', 'Ornithopter', 'Hill Giant'].map(n => ch(s, s.objs[find(s, n)]).p), [6, 5, 3, 3], 'each of yours +3/+3, not the opponent\'s');
});

test('dice: Barbarian Class rolls one more and ignores the lowest; Reckless Endeavor chooses one result (ChosenSVar/OtherSVar)', () => {
  let s = table([{ battlefield: ['Barbarian Class', ...lands('Mountain', 7)], hand: ['Reckless Endeavor'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Reckless Endeavor') });
  let picked;
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.prompt === 'Welches Ergebnis wählen?') { picked = q.options.map(o => +o.label); s = answer(s, [0]); } else s = q ? answerDefault(s) : pass(s);
  }
  const line = s.log.find(l => /würfelt \(W12\)/.test(l));
  assert.equal(line.split(':')[1].split(',')[0].split('+').length, 3, `three dice rolled: ${line}`);
  assert.equal(picked.length, 2, 'two results count');
  const wurm = s.objs[find(s, 'Craw Wurm')];
  assert.equal(wurm?.zone === 'battlefield' ? wurm.damage : 6, wurm?.zone === 'battlefield' ? picked[0] : 6, 'damage = the chosen result');
  assert.equal(all(s, 'Treasure').length, picked[1], 'treasures = the other result');
});

test('dice: Chaos Dragon remembers the highest rollers; Luck Bobblehead counts sixes (MaxRollsResults)', () => {
  let s = table([{ battlefield: ['Chaos Dragon'] }, {}, {}], { step: 'main1' });
  const dragon = find(s, 'Chaos Dragon');
  s.objs[dragon].since = -5;
  for (let i = 0; i < 10 && s.turn.step !== 'begincombat'; i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 10 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const rolls = s.log.filter(l => /würfelt \(W20\)/.test(l)).map(l => +l.split(': ')[1]);
  assert.equal(rolls.length, 3, 'each player rolls');
  {
    const top = Math.max(...rolls), blocked = rolls.map((r, i) => r === top && i > 0 ? `p${i}` : null).filter(Boolean);
    const offered = s.decision.ask.options.find(o => o.id === dragon)?.targets || [];
    assert.ok(blocked.every(r => !offered.includes(r)), 'cannot attack the opponents with the highest roll');
  }
  s = table([{ battlefield: ['Luck Bobblehead', 'Mountain'] }, {}], { step: 'main1' });
  const a = legalActions(s, 0).filter(x => x.type === 'activate' && x.id === find(s, 'Luck Bobblehead')).find(x => !x.mana);
  assert.ok(a, 'the roll ability is offered');
  s = act(s, 0, a);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.log.some(l => /würfelt \(W6\)/.test(l)) && !s.over, 'one die (one Bobblehead): no win');
});

test('MayPlay ReplaceGraveyard: Kess casts one instant from the graveyard each of your turns, then it is exiled', () => {
  let s = table([{ battlefield: ['Kess, Dissident Mage', 'Mountain', 'Mountain'], graveyard: ['Lightning Bolt', 'Shock'] }, {}], { step: 'main1' });
  const bolt = find(s, 'Lightning Bolt');
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bolt), 'offered from the graveyard');
  s = act(s, 0, { type: 'cast', id: bolt });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.options.includes('p1') ? ['p1'] : s.decision.ask.default) : pass(s);
  assert.equal(s.players[1].life, 37);
  assert.ok(s.exile.some(id => s.objs[id].def === 'lightning bolt'), 'exiled instead of the graveyard');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Shock')), 'only once each turn');
});

test("static Phases: Zurgo's Warrior tokens can't be sacrificed during your end step only", () => {
  let s = table([{ battlefield: ["Zurgo, Thunder's Decree"] }, {}], { step: 'main1' });
  createToken(s, '@r_1_1_warrior', 0);
  const tok = s.battlefield.find(id => s.objs[id].token);
  assert.ok(tok != null, 'a Warrior token');
  assert.ok(!zoneHooks.cantSacrifice(s, tok), 'main phase: may be sacrificed');
  s.turn.step = 'end';
  assert.ok(zoneHooks.cantSacrifice(s, tok), 'your end step: cannot');
});

test('Dig WithTotalCMC: Ao, the Dawn Sky puts nonland permanents with total mana value 4 or less onto the battlefield', () => {
  let s = table([{ battlefield: ['Ao, the Dawn Sky', 'Mountain'], hand: ['Lightning Bolt'], library: ['Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Forest', 'Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Ao, the Dawn Sky')].damage = 2; // 5/4: the Bolt kills it
  const ao = find(s, 'Ao, the Dawn Sky');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  let refused = false;
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q && /Karte\(n\) wählen/.test(q.prompt)) { assert.throws(() => answer(s, [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]), /höchstens Manawert 4/); refused = true; }
    s = !q ? pass(s) : q.options?.includes(ao) ? answer(s, [ao]) : q.kind === 'mode' && q.options.length === 2 && !refused ? answer(s, [0]) : answerDefault(s);
  }
  assert.ok(refused, 'the dig was asked');
  assert.deepEqual(['Grizzly Bears', 'Ornithopter', 'Hill Giant'].map(n => s.objs[find(s, n)].zone), ['battlefield', 'battlefield', 'library']);
});

test('Play WithTotalCMC: Invoke Calamity casts up to two instants or sorceries with total mana value 6 or less', () => {
  let s = table([{ hand: ['Invoke Calamity', 'Lightning Bolt'], graveyard: ['Fireball', 'Shock'], battlefield: lands('Mountain', 5) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Invoke Calamity') });
  let seen = false;
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q && /Manawert ≤ 6/.test(q.prompt)) { seen = true; s = answer(s, [find(s, 'Lightning Bolt'), find(s, 'Shock')]); continue; }
    s = !q ? pass(s) : q.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s);
  }
  assert.ok(seen, 'the choice was asked');
  assert.equal(s.players[1].life, 40 - 5, 'Bolt and Shock for free');
});

test('Fuzz 77: Fight or Flight — the pile answer is not changed by the effect (replay of later answers works)', () => {
  let s = table([{ battlefield: ['Fight or Flight'] }, { battlefield: ["Hazoret's Favor", 'Grizzly Bears', 'Hill Giant'] }], { step: 'main1', active: 1, fullControl: false });
  for (const id of [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')]) s.objs[id].since = -5;
  s.turn.priority = 1;
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  for (let i = 0; i < 12 && s.decision?.ask.kind !== 'attackers'; i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : /Stapel 1/.test(q.prompt) ? answer(s, [bears]) : /Stapel wählen/.test(q.prompt) ? answer(s, [0]) : q.options?.includes(bears) ? answer(s, [bears]) : answerDefault(s);
  }
  assert.deepEqual(s.decision.journal.answers.map(a => a.value), [[bears], [bears], [0]], 'the journal keeps the answers as given');
  assert.deepEqual(s.decision.ask.options.map(o => o.id), [bears], 'only the chosen pile can attack');
  s = answer(s, [{ id: bears, target: 'p0' }]);
  for (let i = 0; i < 10 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 40 - 4, 'the Bears with +2/+0 hit; the Giant stayed home');
});

test("static ExcludeZone: Grist, the Hunger Tide is a 1/1 Insect creature everywhere but the battlefield", () => {
  const s = table([{ hand: ['Grist, the Hunger Tide'], battlefield: ['Grist, the Hunger Tide'] }, {}], { step: 'main1' });
  const [inHand, onField] = all(s, 'Grist, the Hunger Tide').sort((a, b) => (s.objs[a].zone === 'hand' ? -1 : 1));
  const h = ch(s, s.objs[inHand]), f = ch(s, s.objs[onField]);
  assert.ok(h.types.includes('Creature') && h.subtypes.includes('Insect') && h.p === 1 && h.t === 1, 'in the hand: a 1/1 Insect creature');
  assert.ok(!f.types.includes('Creature'), 'on the battlefield: only a planeswalker');
});

test("static IgnoreHexproof: with Glaring Spotlight your spells can target opponents' hexproof creatures", () => {
  const targets = extra => {
    const s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', ...extra] }, { battlefield: ['Gladecover Scout'] }], { step: 'main1' });
    return [act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }).decision.ask.options, find(s, 'Gladecover Scout')];
  };
  const [before, scout] = targets([]);
  assert.ok(!before.includes(scout), 'hexproof: not targetable');
  const [after, scout2] = targets(['Glaring Spotlight']);
  assert.ok(after.includes(scout2), 'Glaring Spotlight: targetable');
});

test('GenericChoice ShowCurrentCard: Aetherspouts asks the owner of each attacker, with the card shown', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant'] }, { hand: ['Aetherspouts'], battlefield: lands('Island', 5) }], { step: 'main1' });
  for (const n of ['Grizzly Bears', 'Hill Giant']) s.objs[find(s, n)].since = -5;
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p1' }, { id: giant, target: 'p1' }]);
  for (let i = 0; i < 6 && s.turn.priority !== 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Aetherspouts') });
  const asked = [];
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.card != null) { asked.push(q.card); s = answer(s, [q.card === bears ? 0 : 1]); continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(asked.sort(), [bears, giant].sort());
  const lib = s.players[0].library.map(id => s.objs[id].def);
  assert.equal(lib[0], 'grizzly bears', 'Bears on top');
  assert.equal(lib.at(-1), 'hill giant', 'Giant at the bottom');
});

test('ChangeZone FaceDown + FaceDownSetType: Yedora returns a dead creature face down as a Forest land', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Yedora, Grave Gardener', 'Grizzly Bears', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.options?.includes(find(s, 'Grizzly Bears')) && q.kind === 'choose' ? answer(s, [find(s, 'Grizzly Bears')]) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  }
  const forest = s.battlefield.find(id => s.objs[id].hidden);
  assert.ok(forest != null, 'face down on the battlefield');
  const c = ch(s, s.objs[forest]);
  assert.deepEqual([c.types, c.subtypes, c.name], [['Land'], ['Forest'], '']);
  assert.ok(!c.types.includes('Creature'));
  assert.equal(s.objs[forest].hidden.def, 'grizzly bears');
});

test('FaceDownPower/Toughness: Tezzeret, Cruel Machinist −7 puts cards from your hand onto the battlefield as face-down 5/5 artifact creatures', () => {
  let s = table([{ battlefield: ['Tezzeret, Cruel Machinist'], hand: ['Lightning Bolt', 'Forest'] }, {}], { step: 'main1' });
  const tez = find(s, 'Tezzeret, Cruel Machinist');
  s.objs[tez].counters = { LOYALTY: 7 };
  const ab = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === tez).at(-1);
  s = act(s, 0, ab);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' ? answer(s, q.options.slice(0, q.max)) : answerDefault(s);
  }
  const down = s.battlefield.filter(id => s.objs[id].hidden).map(id => ch(s, s.objs[id]));
  assert.equal(down.length, 2);
  for (const c of down) assert.deepEqual([c.types, c.p, c.t], [['Artifact', 'Creature'], 5, 5]);
});

test('Fuzz 78: Frenzied Raider gets a +1/+1 counter when you activate a boast ability', () => {
  let s = table([{ battlefield: ['Frenzied Raider', 'Arni Brokenbrow', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  const arni = find(s, 'Arni Brokenbrow'), raider = find(s, 'Frenzied Raider');
  for (const id of [arni, raider]) s.objs[id].since = -5;
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: arni, target: 'p1' }]);
  const boast = legalActions(s, 0).find(a => a.type === 'activate' && a.id === arni);
  assert.ok(boast, 'boast offered after attacking');
  s = act(s, 0, boast);
  for (let i = 0; i < 6 && s.decision; i++) s = answerDefault(s);
  assert.ok(!s.log.some(l => /nicht unterstützt/.test(l)), s.log.filter(l => /nicht unterstützt/.test(l)).join());
  for (let i = 0; i < 6 && s.stack.length; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[raider].counters?.P1P1, 1);
});

test('GainsAbilitiesOf + ManaConversion: Drana and Linvala uses an opponent\'s creature ability with mana of any color', () => {
  let s = table([{ battlefield: ['Drana and Linvala', 'Plains'] }, { battlefield: ['Shivan Dragon', 'Mountain'] }], { step: 'main1' });
  const drana = find(s, 'Drana and Linvala'), dragon = find(s, 'Shivan Dragon');
  s.objs[drana].since = -5;
  s.turn.priority = 1;
  assert.ok(!legalActions(s, 1).some(a => a.type === 'activate' && a.id === dragon), "the opponent's creature abilities can't be activated");
  s.turn.priority = 0;
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === drana && !/Fliegen/.test(a.label));
  assert.ok(ab, 'Drana has the firebreathing');
  s = act(s, 0, ab);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(ch(s, s.objs[drana]).p, 4, 'paid {R} with a Plains');
});

test('Nicol Bolas, Dragon-God: has the loyalty abilities of other planeswalkers; −8 makes opponents without legendary creature or planeswalker lose', () => {
  let s = table([{ battlefield: ['Nicol Bolas, Dragon-God', 'Chandra, Torch of Defiance'] }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Isamaru, Hound of Konda'] }], { step: 'main1' });
  const bolas = find(s, 'Nicol Bolas, Dragon-God');
  assert.ok(legalActions(s, 0).some(a => a.type === 'activate' && a.id === bolas && /Add \{R\}\{R\}/.test(a.label)), "Chandra's +1 on Bolas");
  s.objs[bolas].counters = { LOYALTY: 8 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === bolas && /loses the game/.test(a.label)));
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[1].lost, !!s.players[2].lost], [true, false], 'Isamaru (legendary) saves player 3');
});

test('RepeatTypesFrom + ImprintRevealed: Atraxa, Grand Unifier takes one card of each card type from the top ten', () => {
  const lib = ['Grizzly Bears', 'Forest', 'Lightning Bolt', 'Ornithopter', 'Island', 'Pacifism', 'Divination', 'Shock', 'Hill Giant', 'Swamp', 'Plains'];
  let s = table([{ hand: ['Atraxa, Grand Unifier'], battlefield: ['Forest', 'Island', 'Swamp', ...lands('Plains', 4)], library: lib }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Atraxa, Grand Unifier') });
  const prompts = [];
  for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'choose' && q.options.length) prompts.push(q.options.map(id => s.objs[id].def));
    s = q ? (q.kind === 'choose' && q.options.length ? answer(s, q.options.slice(0, 1)) : answerDefault(s)) : pass(s);
  }
  const hand = s.players[0].hand.map(id => s.objs[id].def).sort();
  assert.deepEqual(hand, ['divination', 'forest', 'grizzly bears', 'lightning bolt', 'ornithopter', 'pacifism'].sort(), JSON.stringify(prompts)); // artifact, creature, enchantment, instant, land, sorcery
  assert.equal(s.players[0].library.length, 5, 'the rest on the bottom');
  assert.equal(s.objs[s.players[0].library[0]].def, 'plains', 'the 11th card stays on top');
});

test('Play ManaConversion: Tinybones casts a permanent card from the damaged player\'s graveyard with mana of any type', () => {
  let s = table([{ battlefield: ['Tinybones, the Pickpocket', 'Plains', 'Plains'] }, { graveyard: ['Kird Ape'] }], { step: 'main1' });
  s.objs[find(s, 'Tinybones, the Pickpocket')].since = -5;
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Tinybones, the Pickpocket'), target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' && q.options.includes(find(s, 'Kird Ape')) ? answer(s, [find(s, 'Kird Ape')]) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  }
  const ape = s.battlefield.find(id => s.objs[id].def === 'kird ape');
  assert.ok(ape != null, 'the red Kird Ape cast with Plains mana');
  assert.equal(s.objs[ape].ctrl, 0);
});

test('ChangesZoneAll ValidCause: Deep Gnome Terramancer triggers on an opponent\'s land put onto the battlefield, not on a land play', () => {
  let s = table([{ battlefield: ['Deep Gnome Terramancer'], library: ['Plains', 'Island'] }, { hand: ['Forest', 'Rampant Growth'], battlefield: ['Forest', 'Forest'], library: ['Forest'] }], { step: 'main1', active: 1 });
  s.turn.priority = 1;
  s = act(s, 1, { type: 'play', id: find(s, 'Forest', 'hand') });
  for (let i = 0; i < 4 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Plains')].zone, 'library', 'a land play: no trigger');
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Rampant Growth') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s); }
  assert.equal(s.objs[find(s, 'Plains')].zone, 'battlefield', 'Mold Earth: a Plains');
  assert.ok(s.objs[find(s, 'Plains')].tapped);
});

test('ChangesZoneAll ValidCause SpellAbility.YouCtrl: Hero of Bretagard counts permanents your spell exiles, not an opponent\'s', () => {
  let s = table([{ battlefield: ['Hero of Bretagard', 'Plains'], hand: ['Swords to Plowshares'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Swords to Plowshares') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes(find(s, 'Grizzly Bears')) ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s); }
  assert.equal(s.objs[find(s, 'Hero of Bretagard')].counters?.P1P1, 1);
});

test('DamagePreventedOnce: Selfless Squire gets +1/+1 counters for damage prevented that would be dealt to you', () => {
  let s = table([{ hand: ['Selfless Squire'], battlefield: lands('Plains', 4) }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Selfless Squire') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p0') ? answer(s, ['p0']) : answerDefault(s); }
  assert.equal(s.players[0].life, 40);
  assert.equal(s.objs[find(s, 'Selfless Squire')].counters?.P1P1, 3);
});

test('trigger cost X with XColor: Leyline Tyrant dies, you pay {R}{R}{R}, it deals 3 damage', () => {
  let s = table([{ battlefield: ['Leyline Tyrant', 'Mountain', 'Mountain', 'Mountain', 'Plains'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1' });
  s.objs[find(s, 'Leyline Tyrant')].damage = 1;
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
  let max = null;
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'number' && /X wählen/.test(q.prompt)) max = q.max;
    s = !q ? pass(s) : q.options?.includes(find(s, 'Leyline Tyrant')) ? answer(s, [find(s, 'Leyline Tyrant')]) : q.options?.includes('p1') ? answer(s, ['p1']) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  }
  assert.equal(max, 3, 'only red mana counts');
  assert.equal(s.players[1].life, 37);
});

test('repl:CopySpell: with Twinning Staff, Reverberate copies Lightning Bolt twice', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Reverberate'], battlefield: ['Twinning Staff', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Reverberate') });
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p1') ? answer(s, ['p1']) : q.kind === 'yesno' ? answer(s, false) : answerDefault(s); }
  assert.equal(s.players[1].life, 40 - 9, 'the Bolt and two copies');
});

test('repl:Transform: Sephiroth transforms after the fourth death and you get the Super Nova emblem', () => {
  let s = table([{ battlefield: ['Sephiroth, Fabled SOLDIER', 'Swamp'] }, { battlefield: ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const seph = find(s, 'Sephiroth, Fabled SOLDIER');
  for (const b of all(s, 'Grizzly Bears')) s.objs[b].damage = 2; // all four die at once to the next check
  s = act(s, 0, { type: 'pass' });
  for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s); }
  assert.equal(s.objs[seph].face, 1, 'transformed');
  assert.equal(s.players[1].life, 36);
  s.objs[find(s, 'Hill Giant')].damage = 3; // the emblem: whenever a creature dies
  s = act(s, 0, { type: 'pass' });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s); }
  assert.equal(s.players[1].life, 35, 'only the emblem: the back face has no death trigger');
});

test('Fuzz 80: Turtles Forever — the search without a destination only reveals; an opponent picks two for your hand, the rest go back', () => {
  let s = table([{ hand: ['Turtles Forever'], battlefield: lands('Plains', 4), library: ['Isamaru, Hound of Konda', 'Grizzly Bears', 'Kiki-Jiki, Mirror Breaker', 'Ragavan, Nimble Pilferer', 'Thalia, Guardian of Thraben', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Turtles Forever') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(invariants(s), []);
  assert.equal(s.players[0].hand.length, 2, 'two legends in hand');
  assert.ok(s.players[0].hand.every(id => ch(s, s.objs[id]).supertypes.includes('Legendary')));
  assert.equal(s.players[0].library.length, 4);
});

test('repl:TurnFaceUp: Hooded Hydra gets five +1/+1 counters as it is turned face up', () => {
  let s = table([{ hand: ['Hooded Hydra'], battlefield: lands('Forest', 8) }, {}], { step: 'main1' });
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Hooded Hydra') && a.alt === 'Morph');
  assert.ok(cast, 'morph offered');
  s = act(s, 0, cast);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const id = s.battlefield.find(x => s.objs[x].hidden);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'turnUp' && a.id === id));
  for (let i = 0; i < 6 && s.decision; i++) s = answerDefault(s);
  assert.equal(s.objs[id].counters?.P1P1, 5);
  assert.equal(ch(s, s.objs[id]).p, 5);
});

test('repl:Moved Discard EffectOnly: Library of Leng puts a card discarded by an effect on top of the library', () => {
  let s = table([{ battlefield: ['Library of Leng'], hand: ['Grizzly Bears'] }, { hand: ['Mind Rot'], battlefield: lands('Swamp', 3) }], { step: 'main1', active: 1 });
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Mind Rot') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p0') ? answer(s, ['p0']) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s); }
  assert.equal(s.objs[s.players[0].library[0]]?.def, 'grizzly bears', 'on top of the library');
  assert.equal(s.players[0].graveyard.length, 0);
});

test('repl:Moved Discard ValidCause: Obstinate Baloth discarded by an opponent\'s spell enters the battlefield; discarded by your own, it doesn\'t', () => {
  const run = (caster, hands) => {
    let s = table([{ hand: hands[0], battlefield: lands('Swamp', 3) }, { hand: hands[1], battlefield: lands('Swamp', 3) }], { step: 'main1', active: caster });
    s.turn.priority = caster;
    s = act(s, caster, { type: 'cast', id: find(s, 'Mind Rot') });
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes('p0') ? answer(s, ['p0']) : answerDefault(s); }
    return s.objs[find(s, 'Obstinate Baloth')].zone;
  };
  assert.equal(run(1, [['Obstinate Baloth'], ['Mind Rot']]), 'battlefield');
  assert.equal(run(0, [['Obstinate Baloth', 'Mind Rot'], []]), 'graveyard');
});

test("PlayerCountOpponents Condition with a Count: Smuggler's Share makes a Treasure for each opponent who had two lands enter this turn", () => {
  let s = table([{ battlefield: ["Smuggler's Share"], library: ['Island', 'Island', 'Island'] }, { hand: ['Explosive Vegetation'], battlefield: lands('Forest', 4), library: ['Forest', 'Forest'] }, {}], { step: 'main1', active: 1 });
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Explosive Vegetation') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 30 && s.turn.step !== 'cleanup' && s.turn.active === 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === 0).length, 1, 'one opponent had two lands enter: one Treasure');
});

test("CopySpellAbility X times and CantCopy: Gogo copies a triggered ability twice; Rings of Brighthearth can't copy Gogo's ability", () => {
  let s = table([{ battlefield: ['Gogo, Master of Mimicry', 'Rings of Brighthearth', 'Forest', 'Forest', ...Array(6).fill('Island')], hand: ['Elvish Visionary'], library: Array(6).fill('Island') }, {}], { step: 'main1' });
  s.objs[find(s, 'Gogo, Master of Mimicry')].since = -5;
  s = act(s, 0, { type: 'cast', id: find(s, 'Elvish Visionary') });
  for (let i = 0; i < 4 && !s.stack.some(id => s.objs[id].trigger); i++) s = s.decision ? answerDefault(s) : pass(s);
  const hand = s.players[0].hand.length;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Gogo, Master of Mimicry')));
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.kind === 'number' ? answer(s, 2) : q.kind === 'yesno' ? answer(s, true) : answerDefault(s); }
  assert.equal(s.players[0].hand.length, hand + 3, 'the trigger and two copies, no third from a copied Gogo ability');
  assert.ok(s.log.some(l => /kann nicht kopiert werden/.test(l)), 'Rings tried');
});

test('AddPhase BeforeFirstPostCombatMainEnd: World at War cast precombat gives a combat after the second main phase that untaps the attackers', () => {
  let s = table([{ hand: ['World at War'], battlefield: ['Grizzly Bears', ...lands('Mountain', 5)] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[bears].since = -5;
  s = act(s, 0, { type: 'cast', id: find(s, 'World at War') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  let attacks = 0;
  for (let i = 0; i < 60 && s.turn.active === 0; i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'attackers') { attacks++; s = answer(s, q.options.some(o => o.id === bears) ? [{ id: bears, target: 'p1' }] : []); continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(attacks, 2, 'two combats');
  assert.equal(s.players[1].life, 36, 'the Bears untapped and attacked again');
});

test('Spawner> in a delayed trigger: Nine-Lives Familiar returns at the end step with one fewer revival counter', () => {
  let s = table([{ hand: ['Nine-Lives Familiar', 'Lightning Bolt'], battlefield: lands('Swamp', 3).concat(lands('Mountain', 1)) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Nine-Lives Familiar') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Nine-Lives Familiar')].counters?.REVIVAL, 8);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? pass(s) : q.options?.includes(find(s, 'Nine-Lives Familiar')) ? answer(s, [find(s, 'Nine-Lives Familiar')]) : answerDefault(s); }
  assert.equal(s.objs[find(s, 'Nine-Lives Familiar')].zone, 'graveyard');
  for (let i = 0; i < 30 && s.objs[find(s, 'Nine-Lives Familiar')].zone !== 'battlefield' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  const f = find(s, 'Nine-Lives Familiar');
  assert.equal(s.objs[f].zone, 'battlefield');
  assert.equal(s.objs[f].counters?.REVIVAL, 7);
});

test('etbCounter conditions: a kicked Academy Drake enters with two +1/+1 counters, an unkicked one with none', () => {
  const run = kick => {
    let s = table([{ battlefield: lands('Island', 7), hand: ['Academy Drake'] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Academy Drake') });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, kick) : answerDefault(s)) : pass(s);
    return s.objs[find(s, 'Academy Drake')].counters?.P1P1 || 0;
  };
  assert.equal(run(true), 2);
  assert.equal(run(false), 0);
});

test("DamageDone redirect with PresentDefined: Pariah's Shield sends damage dealt to you to the equipped creature, only while equipping", () => {
  let s = table([{ battlefield: ["Pariah's Shield", 'Craw Wurm', ...lands('Plains', 3)] }, { hand: ['Lightning Bolt', 'Lightning Bolt'], battlefield: lands('Mountain', 2) }], { step: 'main1' });
  const shield = find(s, "Pariah's Shield"), bolt = () => find(s, 'Lightning Bolt', 'hand');
  const castBolt = () => {
    s.turn.priority = 1;
    s = act(s, 1, { type: 'cast', id: bolt() });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.options?.includes('p0') ? answer(s, ['p0']) : answerDefault(s)) : pass(s);
  };
  castBolt();
  assert.equal(s.players[0].life, 37, 'not equipping: you take it');
  s.objs[shield].attachedTo = find(s, 'Craw Wurm');
  castBolt();
  assert.equal(s.players[0].life, 37, 'equipping: redirected');
  assert.equal(s.objs[find(s, 'Craw Wurm')].damage, 3);
});

test('TargetedByTarget$Valid: Not of This World is free against a spell that targets your power-7 creature', () => {
  const offered = mine => {
    let s = table([{ battlefield: [mine], hand: ['Not of This World'] }, { hand: ['Lightning Bolt'], battlefield: lands('Mountain', 1) }], { step: 'main1' });
    s.turn.priority = 1;
    s = act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') });
    while (s.decision) s = answer(s, [find(s, mine)]);
    for (let i = 0; i < 3 && s.turn.priority !== 0; i++) s = pass(s);
    const ok = legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Not of This World'));
    if (ok) {
      s = act(s, 0, { type: 'cast', id: find(s, 'Not of This World') });
      for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
      assert.equal(s.objs[find(s, mine)].damage || 0, 0, 'the Bolt was countered');
    }
    return ok;
  };
  assert.ok(offered('Ancient Brontodon'), 'costs {7} less: free');
  assert.ok(!offered('Grizzly Bears'), 'full cost, no mana');
});

test("AbilityTriggered: Aboleth Spawn copies the enter trigger of an opponent's creature", () => {
  let s = table([{ battlefield: ['Aboleth Spawn'], library: lands('Island', 3) }, { hand: ['Elvish Visionary'], battlefield: lands('Forest', 2), library: lands('Forest', 3) }], { step: 'main1', active: 1 });
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Elvish Visionary') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.equal(s.players[0].hand.length, 1, 'the copy draws for Aboleth Spawn\'s controller');
  assert.equal(s.players[1].hand.length, 1, 'the original draws for its controller');
});

test('AbilityTriggered with TriggeredOwnAbility: Firebender Ascension gets a quest counter when its firebending Soldier attacks', () => {
  let s = table([{ hand: ['Firebender Ascension'], battlefield: lands('Mountain', 4) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Firebender Ascension') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const token = s.battlefield.find(id => s.objs[id].token);
  assert.ok(token, 'the Soldier');
  s.objs[token].since = -5;
  for (let i = 0; i < 20 && !(s.decision?.ask.kind === 'attackers'); i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: token, target: 'p1' }]);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Firebender Ascension')].counters?.QUEST, 1);
});

test('ChangeZoneAll WithCountersType and StaticEffect: Ghost Vacuum returns its exiled creatures as 1/1 Spirits with a flying counter', () => {
  let s = table([{ battlefield: ['Ghost Vacuum', ...lands('Plains', 6)] }, { graveyard: ['Craw Wurm'] }], { step: 'main1' });
  const vac = find(s, 'Ghost Vacuum');
  s.objs[vac].since = -5;
  const [exile, ret] = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === vac);
  s = act(s, 0, exile);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Craw Wurm')].zone, 'exile');
  s.objs[vac].tapped = false;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === vac && a.ab === ret.ab));
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const w = s.objs[find(s, 'Craw Wurm')], c = ch(s, w);
  assert.equal(w.zone, 'battlefield');
  assert.equal(w.ctrl, 0, 'under your control');
  assert.deepEqual([c.p, c.t, c.subtypes.includes('Spirit'), c.keywords.includes('Flying')], [1, 1, true, true]);
});

test('MustBeBlockedBy: The Masamune makes the attacking equipped creature need a block if able', () => {
  let s = table([{ battlefield: ['The Masamune', 'Grizzly Bears'] }, { battlefield: ['Llanowar Elves'] }], { step: 'begincombat' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[find(s, 'The Masamune')].attachedTo = bears;
  s.objs[bears].since = -5;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.default, [{ id: find(s, 'Llanowar Elves'), attacker: bears }]);
  assert.throws(() => answer(s, []), /muss geblockt/);
});

test('TriggeredAttacker$Valid in a Branch: Andúril makes the Spirits attack only when the equipped creature is legendary', () => {
  const spirits = who => {
    let s = table([{ battlefield: ['Andúril, Flame of the West', who] }, {}], { step: 'begincombat' });
    const c = find(s, who);
    s.objs[find(s, 'Andúril, Flame of the West')].attachedTo = c;
    s.objs[c].since = -5;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: c, target: 'p1' }]);
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    const t = s.battlefield.filter(id => s.objs[id].token);
    return [t.length, t.filter(id => s.combat?.attackers?.[id]).length];
  };
  assert.deepEqual(spirits('Grizzly Bears'), [2, 0]);
  assert.deepEqual(spirits('Isamaru, Hound of Konda'), [2, 2]);
});

test('DelayedTrigger AttackingPlayer: All-Out Assault gives an extra combat and untaps your creatures when you next attack', () => {
  let s = table([{ hand: ['All-Out Assault'], battlefield: ['Grizzly Bears', 'Plains', 'Swamp', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[bears].since = -5;
  s = act(s, 0, { type: 'cast', id: find(s, 'All-Out Assault') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  let attacks = 0;
  for (let i = 0; i < 60 && s.turn.active === 0; i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'attackers') { attacks++; s = answer(s, q.options.some(o => o.id === bears) ? [{ id: bears, target: 'p1' }] : []); if (attacks === 1) { for (let j = 0; j < 4 && (s.decision || s.stack.length); j++) s = s.decision ? answerDefault(s) : pass(s); assert.equal(s.objs[bears].tapped, false, 'untapped when you attacked'); } continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(attacks, 2);
  assert.equal(s.players[1].life, 34, 'a 3/3 deathtouch Bears hit twice');
});

test('fuzz 83: Count$wasCastFromYourHandByYou in an etbCounter condition (Myojin of Cleansing Fire gets its divinity counter only when cast from hand)', () => {
  let s = table([{ hand: ['Myojin of Cleansing Fire'], battlefield: lands('Plains', 8) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Myojin of Cleansing Fire') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Myojin of Cleansing Fire')].counters?.DIVINITY, 1);
  assert.ok(!s.log.some(l => /nicht unterstützt/.test(l)));
  let t = table([{ graveyard: ['Myojin of Cleansing Fire'], hand: ['Zombify'], battlefield: lands('Swamp', 4) }, {}], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'Zombify') });
  for (let i = 0; i < 6 && (t.decision || t.stack.length); i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.equal(t.objs[find(t, 'Myojin of Cleansing Fire')].zone, 'battlefield');
  assert.equal(t.objs[find(t, 'Myojin of Cleansing Fire')].counters?.DIVINITY || 0, 0, 'not cast');
});

test('Protection from a player (702.16k, DefinedKW RememberedController.Opponent): Noble Heritage protects you from each opponent who put counters', () => {
  let s = table([{ hand: ['Noble Heritage'], battlefield: lands('Plains', 4), commander: 'Isamaru, Hound of Konda' }, { battlefield: ['Llanowar Elves'], hand: ['Lightning Bolt'] }, { battlefield: ['Grizzly Bears', 'Mountain'], hand: ['Lightning Bolt'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Noble Heritage') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const isa = find(s, 'Isamaru, Hound of Konda');
  s = act(s, 0, { type: 'cast', id: isa });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q && s.decision.seat === 2 && q.options?.includes(find(s, 'Grizzly Bears'))) { s = answer(s, [find(s, 'Grizzly Bears')]); continue; }
    if (q && s.decision.seat === 1 && q.options?.includes(find(s, 'Llanowar Elves'))) { s = answer(s, []); continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters?.P1P1, 2, 'P3 put counters on the Bears');
  const kws = s.effects.filter(e => e.players?.includes(0)).flatMap(e => e.mod.AddKeyword || []);
  assert.deepEqual(kws.map(k => k.split(':').slice(0, 2).join(':')), ['Protection:Player.p2'], 'protection from P3 only');
  s.turn.priority = 2;
  s = act(s, 2, { type: 'cast', id: s.players[2].hand[0] });
  const q = s.decision?.ask;
  assert.ok(q && !q.options.includes('p0'), "P3's Bolt can't target you");
});

test("DisableTriggers ValidTrigger Ward: with Nowhere to Run, an opponent's ward doesn't trigger", () => {
  const bolt = withRun => {
    let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', ...(withRun ? ['Nowhere to Run'] : [])] }, { battlefield: ['Aboleth Spawn'] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
    while (s.decision?.ask.options?.includes(find(s, 'Aboleth Spawn'))) s = answer(s, [find(s, 'Aboleth Spawn')]);
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[1].graveyard.length === 1;
  };
  assert.equal(bolt(false), false, 'ward 2 counters the unpaid Bolt');
  assert.equal(bolt(true), true, 'no ward trigger');
});

test('NonChosenPlayer and ActiveZones: Sower of Discord makes the other chosen player lose life when one is dealt damage', () => {
  let s = table([{ hand: ['Sower of Discord', 'Lightning Bolt'], battlefield: [...lands('Swamp', 6), 'Mountain'] }, {}, {}, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Sower of Discord') });
  const picks = [];
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'choose' && q.options.includes('p2')) { picks.push(q.options.includes('p1')); s = answer(s, [picks.length === 1 ? 'p1' : 'p2']); continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(picks, [true, false], 'the second choice excludes the first player');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision?.ask.options?.includes('p1')) s = answer(s, ['p1']);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map(p => p.life), [40, 37, 37, 40]);
});

test('CantAttackUnless RememberingAttacker: Nils taxes each attacker {X}, X = the counters on it', () => {
  const attack = forests => {
    let s = table([{ battlefield: ['Grizzly Bears', 'Llanowar Elves', ...lands('Forest', forests)] }, { battlefield: ['Nils, Discipline Enforcer'] }], { step: 'begincombat' });
    s.objs[find(s, 'Grizzly Bears')].counters = { P1P1: 2 };
    s = passRound(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }, { id: find(s, 'Llanowar Elves'), target: 'p1' }]);
    return settle(s);
  };
  assert.equal(Object.keys(attack(2).combat.attackers).length, 2, 'Bears {2}, Elves (no counters) free');
  const one = attack(1);
  assert.deepEqual(Object.keys(one.combat?.attackers || {}).map(id => ch(one, one.objs[id]).name), ['Llanowar Elves'], "can't pay {2} for the Bears");
});

test('silent bug: Targeted$CardCounters.P1P1 read the counter type (Study the Classics gains life equal to the doubled counters)', () => {
  let s = table([{ hand: ['Study the Classics'], battlefield: ['Grizzly Bears', ...lands('Forest', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Study the Classics') });
  while (s.decision?.ask.options?.includes(find(s, 'Grizzly Bears'))) s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters?.P1P1, 2);
  assert.equal(s.players[0].life, 42);
});

test('ChooseNumber Secretly with Highest and NotLowest: Wheel of Misfortune', () => {
  const lib = lands('Island', 10);
  let s = table([{ hand: ['Wheel of Misfortune', 'Forest'], battlefield: lands('Mountain', 3), library: lib }, { hand: ['Forest'], library: lib }, { hand: ['Forest'], library: lib }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Wheel of Misfortune') });
  const pick = [3, 1, 0], asked = [];
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'number') { asked.push(s.decision.seat); assert.ok(!s.log.some(l => /Aufgedeckt/.test(l)), 'nothing revealed yet'); s = answer(s, pick[s.decision.seat]); continue; }
    s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(asked, [0, 1, 2]);
  assert.deepEqual(s.players.map(p => p.life), [37, 40, 40], 'the highest number deals that much damage to its chooser');
  assert.deepEqual(s.players.map(p => p.hand.length), [7, 7, 1], 'all but the lowest wheel');
});

test('PlayerCountDefinedNonTriggeredTarget Highest…: Battle Angels of Tyr draws, makes a Treasure and gains life only where the damaged player has more', () => {
  const hit = (me, opp) => {
    let s = table([{ battlefield: ['Battle Angels of Tyr', ...lands('Plains', me.lands)], hand: Array(me.hand).fill('Forest'), library: lands('Island', 3) },
      { battlefield: lands('Forest', opp.lands), hand: Array(opp.hand).fill('Forest') }], { step: 'begincombat' });
    s.players[1].life = opp.life;
    const ang = find(s, 'Battle Angels of Tyr');
    s.objs[ang].since = -5;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: ang, target: 'p1' }]);
    for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return [s.players[0].hand.length - me.hand, s.battlefield.filter(id => s.objs[id].token).length, s.players[0].life];
  };
  assert.deepEqual(hit({ lands: 1, hand: 1 }, { lands: 3, hand: 4, life: 50 }), [1, 1, 43], 'they have more of everything');
  assert.deepEqual(hit({ lands: 5, hand: 6 }, { lands: 3, hand: 4, life: 20 }), [0, 0, 40], 'they have less');
});

test("repl:TurnFaceUp Layer CantHappen: a face-down creature enchanted with Unable to Scream can't be turned face up", () => {
  let s = table([{ hand: ['Exalted Angel'], battlefield: lands('Plains', 8) }, { hand: ['Unable to Scream'], battlefield: lands('Island', 2) }], { step: 'main1' });
  const morph = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph');
  s = act(s, 0, morph);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const fd = s.battlefield.find(id => s.objs[id].hidden);
  assert.ok(legalActions(s, 0).some(a => a.type === 'turnUp' && a.id === fd), 'can be turned up');
  s.turn.active = 1; // the Aura is cast at sorcery speed, in its controller's turn
  s.turn.priority = 1;
  s = act(s, 1, { type: 'cast', id: find(s, 'Unable to Scream') });
  while (s.decision?.ask.options?.includes(fd)) s = answer(s, [fd]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Unable to Scream')].attachedTo, fd);
  s.turn.priority = 0;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'turnUp'), 'no longer');
});

test('FlippedCoin ValidResult Win: Tavern Scoundrel makes two Treasures for each won flip', () => {
  let wins = 0;
  for (let seed = 1; seed <= 10; seed++) {
    let s = table([{ battlefield: ['Tavern Scoundrel', 'Ornithopter', 'Island'] }, {}], { step: 'main1', seed });
    const ts = find(s, 'Tavern Scoundrel');
    s.objs[ts].since = -5;
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === ts));
    for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    const won = s.log.some(l => /gewinnt/.test(l)), treasures = s.battlefield.filter(id => s.objs[id].token).length;
    assert.equal(treasures, won ? 2 : 0, `seed ${seed}`);
    wins += won;
  }
  assert.ok(wins > 0 && wins < 10, 'both outcomes seen');
});

test('Defined TriggeredSpellAbilityTargets: Vesuvan Duplimancy copies the creature your single-target spell targets', () => {
  let s = table([{ battlefield: ['Vesuvan Duplimancy', 'Grizzly Bears', 'Forest'], hand: ['Giant Growth'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Giant Growth') });
  while (s.decision?.ask.options?.includes(find(s, 'Grizzly Bears'))) s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const bears = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Grizzly Bears');
  assert.equal(bears.length, 2, 'a token copy');
});

test('SpellCast ActivatorThisTurnCastEach: Alania copies only the first instant and the first sorcery of the turn', () => {
  let s = table([{ battlefield: ['Alania, Divergent Storm', ...lands('Mountain', 4)], hand: ['Lightning Bolt', 'Shock', 'Lava Spike'] }, {}], { step: 'main1' });
  const cast = name => {
    s = act(s, 0, { type: 'cast', id: find(s, name) });
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  };
  cast('Lightning Bolt');
  assert.equal(s.players[1].hand.length, 1, 'first instant: the opponent draws');
  assert.equal(s.players[1].life, 34, 'and the Bolt is copied');
  cast('Shock');
  assert.equal(s.players[1].life, 32, 'second instant: no copy');
  cast('Lava Spike');
  assert.equal(s.players[1].hand.length, 2, 'first sorcery triggers again');
  assert.equal(s.players[1].life, 26);
});

test('ChangeZone StaticEffectCheckSVar: Dance of the Manse animates the returned cards only if X is 6 or more', () => {
  const dance = x => {
    let s = table([{ hand: ['Dance of the Manse'], graveyard: ['Sol Ring'], battlefield: [...lands('Plains', 4), ...lands('Island', 4)] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Dance of the Manse') });
    if (s.decision?.ask.kind === 'number') s = answer(s, x);
    while (s.decision?.ask.options?.includes(find(s, 'Sol Ring', 'graveyard'))) s = answer(s, [find(s, 'Sol Ring', 'graveyard')]);
    for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return ch(s, s.objs[find(s, 'Sol Ring')]);
  };
  assert.ok(!dance(1).types.includes('Creature'), 'X = 1: just an artifact');
  const big = dance(6);
  assert.ok(big.types.includes('Creature') && big.p === 4, 'X = 6: a 4/4 creature');
});

test('PutCounter RememberCostMana and Produced Special LastNotedType: Jeweled Amulet stores green mana for later', () => {
  let s = table([{ battlefield: ['Jeweled Amulet', 'Forest'], hand: ['Llanowar Elves'] }, {}], { step: 'main1' });
  const am = find(s, 'Jeweled Amulet');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === am && a.ab === 'A0'));
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[am].counters.CHARGE, 1);
  s.objs[am].tapped = false;
  s = act(s, 0, legalActions(s, 0).find(a => a.id === am && a.ab === 'A1')); // a counter cost: activated by hand, into the pool
  assert.equal(s.players[0].pool.G, 1, 'one green mana');
  assert.ok(!s.objs[am].counters.CHARGE, 'the counter was removed');
  s = act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves', 'hand') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Llanowar Elves'), 'the noted green paid for the Elves');
});

test('repl Draw Hellbent: Phial of Galadriel draws two with an empty hand, one otherwise', () => {
  let s = table([{ battlefield: ['Phial of Galadriel'], library: lands('Island', 6) }, {}], { step: 'upkeep' });
  for (let i = 0; i < 10 && s.turn.step !== 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 2, 'empty hand: two cards');
  s = table([{ battlefield: ['Phial of Galadriel'], hand: ['Forest'], library: lands('Island', 6) }, {}], { step: 'upkeep' });
  for (let i = 0; i < 10 && s.turn.step !== 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 2, 'one card in hand: draw one');
});

test('CastTotalManaSpent <Valid>: Coin of Mastery counts mana from artifacts, Search for Glory counts snow mana', () => {
  let s = table([{ battlefield: ['Coin of Mastery', 'Sol Ring', 'Forest'], hand: ['Centaur Courser'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Centaur Courser', 'hand') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Centaur Courser')].counters.P1P1, 2, 'two mana from Sol Ring');
  s = table([{ battlefield: ['Snow-Covered Forest', 'Snow-Covered Plains', 'Plains', 'Plains'], hand: ['Search for Glory'], library: ['Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Search for Glory', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 42, 'gain 1 life for each snow mana');
});

test('SpellTargeted CardManaCostLKI: Reject Imperfection proliferates only after countering a spell of mana value 3 or less', () => {
  const counter = spell => {
    let s = table([{ hand: [spell], battlefield: lands('Forest', 7) }, { hand: ['Reject Imperfection'], battlefield: ['Grizzly Bears', ...lands('Island', 4)] }], { step: 'main1' });
    const bears = find(s, 'Grizzly Bears');
    s.objs[bears].counters = { P1P1: 1 };
    s = act(s, 0, { type: 'cast', id: find(s, spell, 'hand') });
    s = pass(s);
    s = act(s, 1, { type: 'cast', id: find(s, 'Reject Imperfection', 'hand') });
    while (s.decision?.ask.options?.includes(s.stack[0])) s = answer(s, [s.stack[0]]);
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    assert.ok(find(s, spell, 'graveyard'), 'countered');
    return s.objs[bears].counters.P1P1;
  };
  assert.equal(counter('Centaur Courser'), 2, 'mana value 3: proliferate');
  assert.equal(counter('Craw Wurm'), 1, 'mana value 6: no proliferate');
});

test('PlayerCountDefinedTriggeredPlayer HasPropertyattackedYouTheirCurrentTurn (Faramir)', () => {
  const s = table([{ battlefield: ['Faramir, Prince of Ithilien'] }, { battlefield: ['Grizzly Bears'] }, {}], { active: 1, step: 'end' });
  const sa = { ctrl: 0, src: find(s, 'Faramir, Prince of Ithilien'), svars: {}, trig: { Player: ['p1'] } }, n = () => amount(s, sa, 'PlayerCountDefinedTriggeredPlayer$HasPropertyattackedYouTheirCurrentTurn');
  assert.equal(n(), 0, 'no attack');
  thisTurn(s).attacked = [[find(s, 'Grizzly Bears'), 1, 2]];
  assert.equal(n(), 0, 'attacked someone else');
  thisTurn(s).attacked.push([find(s, 'Grizzly Bears'), 1, 0]);
  assert.equal(n(), 1, 'attacked you this turn');
});

test('TriggeredTarget Counters and Branch Defined: Vexing Radgull gives rad counters, or proliferates if they already have some', () => {
  const hit = rad => {
    let s = table([{ battlefield: ['Vexing Radgull'] }, {}], { step: 'begincombat' });
    if (rad) s.players[1].counters = { RAD: rad };
    const g = find(s, 'Vexing Radgull');
    s.objs[g].since = -5;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: g, target: 'p1' }]);
    for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[1].counters?.RAD || 0;
  };
  assert.equal(hit(0), 2, 'no rad counters: two');
  assert.equal(hit(3), 4, 'already some: proliferate adds one');
});

test("ChangeZoneAll RememberLKI: Olórin's Searing Light exiles each opponent's biggest creature and, with spell mastery, deals its power", () => {
  let s = table([{ hand: ["Olórin's Searing Light"], graveyard: ['Shock', 'Lava Spike'], battlefield: [...lands('Mountain', 3), 'Plains'] },
    { battlefield: ['Grizzly Bears', 'Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Olórin's Searing Light", 'hand') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Craw Wurm', 'exile'), 'the greatest power is exiled');
  assert.ok(find(s, 'Grizzly Bears'), 'the other stays');
  assert.equal(s.players[1].life, 34, 'spell mastery: 6 damage');
});

test("UntapOtherPlayer ValidPlayer: Teferi's emblem untaps your permanents in each opponent's untap step", () => {
  let m = table([{ battlefield: ['Teferi, Who Slows the Sunset', 'Forest'] }, { battlefield: ['Mountain'] }], { step: 'main1' });
  const t = find(m, 'Teferi, Who Slows the Sunset');
  m.objs[t].counters = { LOYALTY: 8 };
  m = act(m, 0, legalActions(m, 0).find(a => a.id === t && a.ab === 'A2'));
  for (let i = 0; i < 6 && (m.decision || m.stack.length); i++) m = m.decision ? answerDefault(m) : pass(m);
  for (const id of m.battlefield) m.objs[id].tapped = true;
  for (let i = 0; i < 30 && !(m.turn.active === 1 && m.turn.step === 'main1'); i++) m = m.decision ? answerDefault(m) : pass(m);
  assert.equal(m.objs[find(m, 'Forest')].tapped, false, 'untapped in the opponent\'s untap step');
});

test("ChangesZone ExcludedDestinations: Mathas's bounty effect ends when the creature leaves other than by dying", () => {
  const bounty = () => {
    let s = table([{ battlefield: ['Mathas, Fiend Seeker'], hand: ['Unsummon'], library: lands('Island', 3) }, { battlefield: ['Grizzly Bears'], library: lands('Island', 3) }], { step: 'main2' });
    for (let i = 0; i < 12 && !s.command.some(id => s.objs[id].effect); i++) s = s.decision ? answerDefault(s) : pass(s);
    assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.BOUNTY, 1);
    return s;
  };
  let s = bounty(), life = s.players[0].life;
  destroy(s, find(s, 'Grizzly Bears'));
  for (let i = 0; i < 8 && (s.decision || s.stack.length || s.events.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, life + 2, 'it died: the opponent of its controller gains 2');
  assert.ok(!s.command.some(id => s.objs[id].effect), 'and the effect is gone');
  s = bounty();
  move(s, find(s, 'Grizzly Bears'), 'hand');
  for (let i = 0; i < 8 && (s.decision || s.stack.length || s.events.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.command.some(id => s.objs[id].effect), 'returned to hand: the effect is exiled');
});

test('TargetsWithEqualToughness: V.A.T.S. destroys only creatures with the same toughness', () => {
  let s = table([{ hand: ['V.A.T.S.'], battlefield: lands('Swamp', 4) }, { battlefield: ['Grizzly Bears', 'Llanowar Elves', 'Runeclaw Bear'] }], { step: 'main1' });
  const [gb, le, rb] = ['Grizzly Bears', 'Llanowar Elves', 'Runeclaw Bear'].map(n => find(s, n));
  s = act(s, 0, { type: 'cast', id: find(s, 'V.A.T.S.', 'hand') });
  assert.equal(s.decision.ask.kind, 'choose');
  assert.throws(() => answer(s, [gb, le]), /gleiche Widerstandskraft/);
  s = answer(s, [gb, rb]);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Runeclaw Bear', 'graveyard') && find(s, 'Llanowar Elves'));
});

test("SetState Choices: Ugin's Mastery turns a face-down creature face up when you attack with total power 6 or more", () => {
  let s = table([{ hand: ['Exalted Angel'], battlefield: ["Ugin's Mastery", 'Craw Wurm', ...lands('Plains', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph'));
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const fd = s.battlefield.find(id => s.objs[id].hidden && def(s.objs[id].hidden.def).name === 'Exalted Angel'), wurm = find(s, 'Craw Wurm');
  s.objs[wurm].since = -5;
  s.turn.step = 'begincombat';
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: wurm, target: 'p1' }]);
  assert.equal(s.battlefield.filter(id => s.objs[id].hidden).length, 2, 'casting the colorless morph also manifested a card');
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision?.ask.options?.includes(fd) ? answer(s, [fd]) : s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.objs[fd].hidden && ch(s, s.objs[fd]).name === 'Exalted Angel', 'the chosen one is turned face up');
});

test('Defined ".Chosen,You": Sylvan Offering gives you and the chosen opponent an X/X Treefolk and X Elves', () => {
  let s = table([{ hand: ['Sylvan Offering'], battlefield: lands('Forest', 3) }, {}, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Sylvan Offering', 'hand') });
  if (s.decision?.ask.kind === 'number') s = answer(s, 2);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision?.ask.options?.includes('p2') ? answer(s, ['p2']) : s.decision ? answerDefault(s) : pass(s);
  const tokens = seat => s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === seat).map(id => ch(s, s.objs[id]).p).sort();
  assert.deepEqual(tokens(0), [1, 1, 2]);
  assert.deepEqual(tokens(2), [1, 1, 2], 'the chosen opponent');
  assert.deepEqual(tokens(1), []);
});

test("Charm Random: Outlaws' Merriment makes one of its three tokens at random, without asking", () => {
  const made = new Set();
  for (let seed = 1; seed <= 8; seed++) {
    let s = table([{ battlefield: ["Outlaws' Merriment"], library: lands('Island', 3) }, {}], { step: 'untap', seed });
    for (let i = 0; i < 8 && s.turn.step !== 'draw'; i++) {
      assert.notEqual(s.decision?.ask.kind, 'mode', 'no mode question');
      s = s.decision ? answerDefault(s) : pass(s);
    }
    const tokens = s.battlefield.filter(id => s.objs[id].token);
    assert.equal(tokens.length, 1, `seed ${seed}`);
    made.add(ch(s, s.objs[tokens[0]]).p);
  }
  assert.ok(made.size > 1, 'different tokens over the seeds');
});

test('LosesGame: Shinryu\'s controller wins when the chosen player loses', () => {
  let s = table([{ battlefield: ['Zenos yae Galvus // Shinryu, Transcendent Rival'] }, {}, {}], { step: 'main1' });
  const z = s.objs[s.battlefield[0]];
  z.face = 1; z.transformed = true; z.chosen = { player: 'p2' };
  s.players[2].life = 0;
  for (let i = 0; i < 6 && !s.over; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[2].lost);
  assert.equal(s.winner, 0);
});

test('CantBeActivated ValidSA "Activated.!ManaAbility+!Loyalty": Overwhelming Splendor leaves mana and loyalty abilities', () => {
  let s = table([{ battlefield: ['Overwhelming Splendor'] }, { battlefield: ['Llanowar Elves', 'Mind Stone', 'Forest', 'Island'] }], { step: 'main1', active: 1 });
  s.objs[find(s, 'Overwhelming Splendor')].attachedTo = 'p1';
  s.turn.priority = 1;
  const acts = legalActions(s, 1).filter(a => a.type === 'activate');
  assert.ok(!acts.some(a => a.id === find(s, 'Mind Stone') && a.ab === 'A1'), 'no "draw a card" ability');
  s.objs[find(s, 'Overwhelming Splendor')].attachedTo = 'p2';
  assert.ok(legalActions(s, 1).some(a => a.type === 'activate' && a.id === find(s, 'Mind Stone') && a.ab === 'A1'), 'not enchanted: it can');
});

test('Defined TargetedSource: Hallow prevents the damage of the targeted spell and you gain that much life', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { hand: ['Hallow'], battlefield: ['Plains'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  while (s.decision?.ask.options?.includes('p1')) s = answer(s, ['p1']);
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Hallow', 'hand') });
  const bolt = s.stack[0];
  while (s.decision?.ask.options?.includes(bolt)) s = answer(s, [bolt]);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 43, 'no damage, 3 life gained');
});

test('count BloodthirstAmount: Notorious Throng makes a token for each damage dealt to opponents this turn', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Notorious Throng'], battlefield: lands('Island', 4) }, {}], { step: 'main1' });
  dealDamage(s, find(s, 'Lightning Bolt', 'hand'), 'p1', 3);
  s = act(s, 0, { type: 'cast', id: find(s, 'Notorious Throng', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 3);
  assert.equal(s.extraTurns?.length || 0, 0, 'not prowled: no extra turn');
});

test('FightOnce and BecomesTargetOnce: Neyith draws when your creature fights, Professor Hojo when an activated ability targets your creatures', () => {
  let s = table([{ battlefield: ['Neyith of the Dire Hunt', 'Grizzly Bears', 'Forest'], hand: ['Prey Upon'], library: lands('Island', 4) }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Prey Upon', 'hand') });
  for (let i = 0; i < 6 && s.decision; i++) s = s.decision.ask.options?.includes(find(s, 'Grizzly Bears')) ? answer(s, [find(s, 'Grizzly Bears')]) : s.decision.ask.options?.includes(find(s, 'Llanowar Elves')) ? answer(s, [find(s, 'Llanowar Elves')]) : answerDefault(s);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Llanowar Elves', 'graveyard'), 'they fought');
  assert.equal(s.players[0].hand.length, 1, 'Neyith: one card');

  s = table([{ battlefield: ['Professor Hojo', 'Grizzly Bears'], library: lands('Island', 4) }, { battlefield: ['Prodigal Sorcerer'] }], { step: 'main1', active: 1 });
  const ps = find(s, 'Prodigal Sorcerer');
  s.objs[ps].since = -5;
  s.turn.priority = 1;
  s = act(s, 1, legalActions(s, 1).find(a => a.id === ps));
  while (s.decision?.ask.options?.includes(find(s, 'Grizzly Bears'))) s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 1, 'Hojo: one card');
});

test('ReplaceToken TokenScript Chosen: Moonlit Meditation makes the first tokens each turn copies of the enchanted creature', () => {
  let s = table([{ battlefield: ['Moonlit Meditation', 'Grizzly Bears', 'Plains', 'Plains'], hand: ['Raise the Alarm'], library: lands('Island', 3) }, {}], { step: 'main1' });
  s.objs[find(s, 'Moonlit Meditation')].attachedTo = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Raise the Alarm', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const tokens = s.battlefield.filter(id => s.objs[id].token).map(id => ch(s, s.objs[id]).name);
  assert.deepEqual(tokens, ['Grizzly Bears', 'Grizzly Bears']);
});

test('repl GameLoss ReplaceWith: The Golden Throne is exiled instead and your life total becomes 1', () => {
  let s = table([{ battlefield: ['The Golden Throne'] }, {}, {}], { step: 'main1' });
  s.players[0].life = 0;
  for (let i = 0; i < 4 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  s = pass(s);
  assert.equal(s.players[0].lost, false);
  assert.equal(s.players[0].life, 1);
  assert.ok(find(s, 'The Golden Throne', 'exile'));
});

test('static CantBeCopied: Reverberate cannot copy See Double', () => {
  let s = table([{ hand: ['Lightning Bolt', 'See Double', 'Reverberate'], battlefield: lands('Island', 4).concat(lands('Mountain', 3)) }, {}], { step: 'main1' });
  const cast = (name, tgt) => {
    s = act(s, 0, { type: 'cast', id: find(s, name, 'hand') });
    for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'mode' ? answer(s, [0]) : s.decision.ask.options?.includes(tgt) ? answer(s, [tgt]) : answerDefault(s);
  };
  cast('Lightning Bolt', 'p1');
  const bolt = s.stack[0];
  cast('See Double', bolt);
  const sd = s.stack.at(-1);
  cast('Reverberate', sd);
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.log.some(l => /kann nicht kopiert werden/.test(l)));
  assert.equal(s.players[1].life, 34, 'the Bolt and one copy of it');
});

test('stun counters (122.1d): instead of untapping, remove one; Fear of Sleep Paralysis keeps them on opponents\' permanents', () => {
  const untapStep = fear => {
    let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: fear ? ['Fear of Sleep Paralysis'] : [] }], { step: 'end', active: 1 });
    const gb = find(s, 'Grizzly Bears');
    s.objs[gb].tapped = true;
    s.objs[gb].counters = { STUN: 2 };
    for (let i = 0; i < 12 && !(s.turn.active === 0 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
    return [s.objs[gb].tapped, s.objs[gb].counters.STUN];
  };
  assert.deepEqual(untapStep(false), [true, 1], 'stays tapped, one stun counter removed');
  assert.deepEqual(untapStep(true), [true, 2], 'the counter can\'t be removed');
});

test('PutCounter ForColor: Call the Spirit Dragons puts a counter on a Dragon of each color and wins with five', () => {
  const upkeep = dragons => {
    let s = table([{ battlefield: ['Call the Spirit Dragons', ...dragons], library: lands('Island', 3) }, {}, {}], { step: 'untap' });
    for (let i = 0; i < 12 && !s.over && s.turn.step !== 'draw'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = upkeep(['Shivan Dragon', 'Ojutai, Soul of Winter']);
  assert.equal(s.objs[find(s, 'Shivan Dragon')].counters.P1P1, 1);
  assert.equal(s.objs[find(s, 'Ojutai, Soul of Winter')].counters.P1P1, 2, 'white and blue');
  assert.ok(!s.over, 'two Dragons: no win');
  s = upkeep(['Yosei, the Morning Star', 'Keiga, the Tide Star', 'Kokusho, the Evening Star', 'Ryusei, the Falling Star', 'Jugan, the Rising Star']);
  assert.equal(s.winner, 0, 'five Dragons: you win');
});

test('DigUntil GainControl: Telemin Performance puts the opponent\'s first creature onto the battlefield under your control', () => {
  let s = table([{ hand: ['Telemin Performance'], battlefield: lands('Island', 5) }, { library: ['Island', 'Grizzly Bears', 'Forest'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Telemin Performance', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const gb = find(s, 'Grizzly Bears');
  assert.equal(s.objs[gb].ctrl, 0, 'under your control');
  assert.equal(s.objs[gb].owner, 1);
});

test('400.7a, RememberNewCard: Choreographed Sparks copies a creature spell; the token keeps haste and is sacrificed at the end step', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Choreographed Sparks'], battlefield: lands('Forest', 2).concat(lands('Mountain', 2)) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears', 'hand') });
  const bears = s.stack[0];
  s = act(s, 0, { type: 'cast', id: find(s, 'Choreographed Sparks', 'hand') });
  for (let i = 0; i < 6 && s.decision; i++) {
    const q = s.decision.ask;
    s = q.kind === 'mode' || q.kind === 'charm' ? answer(s, q.min > 1 ? [1] : [1]) : q.options?.includes(bears) ? answer(s, [bears]) : answerDefault(s);
  }
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const token = s.battlefield.find(id => s.objs[id].token);
  assert.ok(token != null, 'the copy became a token');
  assert.ok(ch(s, s.objs[token]).keywords.includes('Haste'));
  for (let i = 0; i < 20 && s.turn.active === 0 && s.battlefield.includes(token); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.battlefield.includes(token), 'sacrificed at the end step');
});

test('Animate staticAbilities: Restless Spire becomes a creature with "during your turn, it has first strike"', () => {
  let s = table([{ battlefield: ['Restless Spire', 'Island', 'Mountain'] }, {}], { step: 'main1' });
  const id = find(s, 'Restless Spire');
  s = act(s, 0, { type: 'activate', id, ab: 'A1' });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const c = ch(s, s.objs[id]);
  assert.ok(c.types.includes('Creature'));
  assert.ok(hasKw(c, 'First Strike'));
});

test('Ability object word, otherAbility: Ulalek copies your spells and your other abilities on the stack', () => {
  let s = table([{ hand: ['Crib Swap'], battlefield: ['Ulalek, Fused Atrocity', 'Prodigal Pyromancer', ...lands('Plains', 3), ...lands('Wastes', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'activate', id: find(s, 'Prodigal Pyromancer'), ab: 'A0' });
  s = answer(s, ['p1']);
  s = act(s, 0, { type: 'cast', id: find(s, 'Crib Swap', 'hand') });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.equal(s.players[1].life, 38, 'the ping and its copy');
});

test('Clone Embalm, RemoveCost: an embalmed Vizier of Many Faces copies a creature as a white Zombie with no mana cost', () => {
  let s = table([{ graveyard: ['Vizier of Many Faces'], battlefield: lands('Island', 5) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Vizier of Many Faces', 'graveyard'));
  s = act(s, 0, a);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const token = s.battlefield.find(id => s.objs[id].token), c = ch(s, s.objs[token]);
  assert.equal(c.name, 'Grizzly Bears');
  assert.deepEqual([c.colors, c.subtypes.includes('Zombie'), c.cmc], [['W'], true, 0]);
});

test('CantExile/CantSacrifice ValidCause: The Master, Multiplied keeps its myriad tokens after combat', () => {
  const run = master => {
    let s = table([{ battlefield: [master ? 'The Master, Multiplied' : 'Grizzly Bears', 'Warchief Giant'] }, {}, {}], { step: 'main1' });
    const giant = find(s, 'Warchief Giant');
    for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision?.ask.kind === 'attackers' ? answer(s, [{ id: giant, target: 'p1' }]) : s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token).length;
  };
  assert.equal(run(false), 0, 'myriad tokens are exiled at end of combat');
  assert.equal(run(true), 1, 'The Master keeps them');
});

test('cost AddMana: Braid of Fire\'s cumulative upkeep adds {R} per age counter', () => {
  let s = table([{ battlefield: ['Braid of Fire'], library: lands('Mountain', 3) }, {}], { step: 'untap' });
  s.objs[find(s, 'Braid of Fire')].counters = { AGE: 1 };
  for (let i = 0; i < 6 && s.turn.step !== 'draw'; i++) { s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s); if (s.players[0].pool.R) break; }
  assert.equal(s.players[0].pool.R, 2, 'two age counters: add {R}{R}');
  assert.ok(s.battlefield.includes(find(s, 'Braid of Fire')));
});

test('ChangeCombatants: Misleading Signpost makes an attacker attack another player', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { hand: ['Misleading Signpost'], battlefield: lands('Island', 4) }, {}], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  for (let i = 0; i < 10 && !s.combat?.attackers[gb]; i++) s = s.decision?.ask.kind === 'attackers' ? answer(s, [{ id: gb, target: 'p1' }]) : s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 4 && s.turn.priority !== 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.step, 'attackers');
  s = act(s, 1, { type: 'cast', id: find(s, 'Misleading Signpost', 'hand') });
  for (let i = 0; i < 10 && s.combat?.attackers[gb]?.target === 'p1'; i++) {
    const q = s.decision?.ask;
    if (q) console.log('Q', q.kind, q.prompt, JSON.stringify(q.options)?.slice(0, 200));
    s = !q ? pass(s) : q.kind === 'yesno' ? answer(s, true) : q.options?.includes(gb) ? answer(s, [gb]) : q.options?.includes('p2') ? answer(s, ['p2']) : answerDefault(s);
  }
  assert.equal(s.combat.attackers[gb].target, 'p2');
});

test('kw "can\'t cause you to search your library": Ashiok, Dream Render stops an opponent\'s Rampant Growth', () => {
  const run = ashiok => {
    let s = table([{ hand: ['Rampant Growth'], battlefield: lands('Forest', 2), library: ['Island', 'Forest', 'Plains'] }, { battlefield: ashiok ? ['Ashiok, Dream Render'] : [] }], { step: 'main1' });
    if (ashiok) s.objs[find(s, 'Ashiok, Dream Render')].counters = { LOYALTY: 5 };
    s = act(s, 0, { type: 'cast', id: find(s, 'Rampant Growth', 'hand') });
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => s.objs[id].ctrl === 0).length;
  };
  assert.equal(run(false), 3);
  assert.equal(run(true), 2);
});

test('MayPlay ValidSA Spell.Warp: Timeline Culler can be cast from the graveyard only for its warp cost', () => {
  let s = table([{ graveyard: ['Timeline Culler'], battlefield: lands('Swamp', 6) }, {}], { step: 'main1' });
  const id = find(s, 'Timeline Culler', 'graveyard');
  const casts = legalActions(s, 0).filter(a => a.type === 'cast' && a.id === id);
  assert.deepEqual(casts.map(a => a.alt), ['Warp']);
  s = act(s, 0, casts[0]);
  for (let i = 0; i < 4 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Timeline Culler', 'battlefield'));
  assert.equal(s.players[0].life, 38);
});

test('cost BeholdExile (607.2q): Champions of the Perfect exiles an Elf and returns it when it leaves', () => {
  let s = table([{ hand: ['Champions of the Perfect', 'Llanowar Elves'], battlefield: lands('Forest', 4), library: lands('Forest', 3) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Champions of the Perfect', 'hand') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Llanowar Elves', 'exile'));
  destroy(s, find(s, 'Champions of the Perfect', 'battlefield'));
  for (let i = 0; i < 6 && !s.players[0].hand.some(id => ch(s, s.objs[id]).name === 'Llanowar Elves'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Llanowar Elves', 'hand'));
});

test('Phases WontPhaseInNormal/PhaseInOrOut: Oubliette phases a creature out until it leaves, then it phases in tapped', () => {
  let s = table([{ hand: ['Oubliette'], battlefield: lands('Swamp', 3) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Oubliette', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[gb].zone, 'phased');
  for (let i = 0; i < 40 && (s.turn.active !== 1 || s.turn.step === 'untap'); i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 6 && s.turn.step !== 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[gb].zone, 'phased', 'does not phase in during its controller\'s untap step');
  destroy(s, find(s, 'Oubliette', 'battlefield'));
  for (let i = 0; i < 6 && s.objs[gb].zone !== 'battlefield'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.objs[gb].zone, s.objs[gb].tapped], ['battlefield', true]);
});

test('ReduceCost ValidSpell Static.Plotting: Doc Aurlock makes plotting cost {2} less', () => {
  let s = table([{ hand: ['Brimstone Roundup'], battlefield: ['Doc Aurlock, Grizzled Genius', 'Mountain'] }, {}], { step: 'main1' });
  const id = find(s, 'Brimstone Roundup', 'hand');
  assert.ok(legalActions(s, 0).some(a => a.type === 'plot' && a.id === id), 'plot {2}{R} for {R}');
  s = act(s, 0, { type: 'plot', id });
  assert.ok(find(s, 'Brimstone Roundup', 'exile'));
  let t = table([{ hand: ['Brimstone Roundup'], battlefield: ['Mountain'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(t, 0).some(a => a.type === 'plot'), 'without Doc Aurlock: not enough mana');
});

test('Animate Optional/Name, RemoveAllAbilities with staticAbilities: The Irencrag becomes Everflame and its equip bonus works', () => {
  let s = table([{ hand: ['Isamaru, Hound of Konda'], battlefield: ['The Irencrag', 'Plains', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  const ic = find(s, 'The Irencrag');
  s = act(s, 0, { type: 'cast', id: find(s, 'Isamaru, Hound of Konda', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const c = ch(s, s.objs[ic]);
  assert.equal(c.name, "Everflame, Heroes' Legacy");
  assert.ok(c.subtypes.includes('Equipment') && !c.types.includes('Land'));
  s.objs[ic].attachedTo = find(s, 'Isamaru, Hound of Konda');
  assert.equal(ch(s, s.objs[find(s, 'Isamaru, Hound of Konda')]).p, 5);
});

test('613.1f: a creature that loses all abilities by an effect (Turn to Frog) loses its static abilities too', () => {
  let s = table([{ hand: ['Turn to Frog'], battlefield: lands('Island', 2) }, { battlefield: ['Benalish Marshal', 'Grizzly Bears'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  assert.equal(ch(s, s.objs[gb]).p, 3);
  s = act(s, 0, { type: 'cast', id: find(s, 'Turn to Frog', 'hand') });
  if (s.decision) s = answer(s, [find(s, 'Benalish Marshal')]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(ch(s, s.objs[gb]).p, 2);
});

test('UnlockDoor effect, FullyUnlocked: Ghostly Dancers unlocks a locked door of a Room you control', () => {
  let s = table([{ hand: ['Ghostly Dancers'], battlefield: ['Bottomless Pool // Locker Room', ...lands('Plains', 5)] }, {}], { step: 'main1' });
  const room = s.battlefield.find(id => def(s.objs[id].def)?.room);
  s.objs[room].face = 1; // Locker Room unlocked, Bottomless Pool locked
  s = act(s, 0, { type: 'cast', id: find(s, 'Ghostly Dancers', 'hand') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s); // the default skips the empty graveyard choice
  assert.equal(s.objs[room].face, 2, 'fully unlocked');
  assert.ok(s.battlefield.some(id => s.objs[id].token && ch(s, s.objs[id]).subtypes.includes('Spirit')), 'Eerie: fully unlocking a Room makes a Spirit');
});

test('ChooseDirection, NextPlayerInChosenDirection: Aminatou\'s ultimate passes nonland permanents to the left', () => {
  let s = table([{ battlefield: ['Aminatou, the Fateshifter', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }, { battlefield: ['Llanowar Elves', 'Forest'] }], { step: 'main1' });
  const am = find(s, 'Aminatou, the Fateshifter');
  s.objs[am].counters = { LOYALTY: 6 };
  s = act(s, 0, { type: 'activate', id: am, ab: 'A2' });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const ctrl = n => s.objs[find(s, n)].ctrl;
  assert.deepEqual(['Hill Giant', 'Llanowar Elves', 'Grizzly Bears', 'Forest'].map(ctrl), [0, 1, 2, 2]);
  assert.equal(s.objs[am]?.ctrl ?? 0, 0);
});

test('CantAttack DefenderNotNearestToYouInChosenDirection: with Pramikon (left) each player may attack only the next opponent to the left', () => {
  let s = table([{ hand: ['Pramikon, Sky Rampart'], battlefield: lands('Island', 2).concat(['Plains', 'Mountain', 'Forest']) }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Pramikon, Sky Rampart', 'hand') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const gb = find(s, 'Grizzly Bears');
  assert.deepEqual(['p0', 'p2'].map(t => cantAttack(s, gb, t)), [true, false]);
});

test('Saddle (702.171): The Gitrog becomes saddled; the creature that saddled it is SaddledThisTurn', () => {
  let s = table([{ battlefield: ['The Gitrog, Ravenous Ride', 'Grizzly Bears'], library: lands('Swamp', 4) }, {}], { step: 'main1' });
  const g = find(s, 'The Gitrog, Ravenous Ride'), gb = find(s, 'Grizzly Bears');
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === g);
  s = act(s, 0, a);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.objs[gb].tapped);
  assert.ok(valid(s, g, 'Card.IsSaddled', { ctrl: 0, src: g, svars: {} }));
  assert.ok(valid(s, gb, 'Creature.SaddledThisTurn', { ctrl: 0, src: g, svars: {} }));
});

test('ConditionPresent2: Banishing Slash makes a Samurai only with an artifact and an enchantment', () => {
  const run = extra => {
    let s = table([{ hand: ['Banishing Slash'], battlefield: ['Plains', 'Plains', 'Sol Ring', ...extra] }, { battlefield: ['Glorious Anthem'] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Banishing Slash', 'hand') });
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.options?.includes(find(s, 'Glorious Anthem')) ? answer(s, [find(s, 'Glorious Anthem')]) : answerDefault(s)) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token).length;
  };
  assert.equal(run([]), 0);
  assert.equal(run(['Ghostly Prison']), 1);
});

test('static CanAdapt, trigger Adapt: Biomancer\'s Familiar lets a creature with +1/+1 counters adapt once', () => {
  let s = table([{ battlefield: ["Biomancer's Familiar", 'Aeromunculus', ...lands('Island', 3), ...lands('Forest', 3)] }, {}], { step: 'main1' });
  const ae = find(s, 'Aeromunculus');
  s.objs[ae].counters = { P1P1: 1 };
  s = act(s, 0, { type: 'activate', id: find(s, "Biomancer's Familiar"), ab: 'A0' });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.options?.includes(ae) ? answer(s, [ae]) : answerDefault(s)) : pass(s);
  const adapt = () => { s = act(s, 0, { type: 'activate', id: ae, ab: 'A0' }); for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s); };
  adapt();
  assert.equal(s.objs[ae].counters.P1P1, 2, 'adapts as though it had no counters');
  adapt();
  assert.equal(s.objs[ae].counters.P1P1, 2, 'only the next time');
});

test('506.4: a creature returned to hand to pay an attack cost (Floodtide Serpent) is not attacking (Fuzz 95)', () => {
  let s = table([{ battlefield: ['Floodtide Serpent', 'Leafcrown Dryad'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const fs = find(s, 'Floodtide Serpent'), ld = find(s, 'Leafcrown Dryad');
  for (let i = 0; i < 20 && s.turn.step !== 'blockers' && s.turn.step !== 'main2'; i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'attackers' ? answer(s, [{ id: fs, target: 'p1' }, { id: ld, target: 'p1' }]) : q.kind === 'yesno' ? answer(s, true) : q.options?.includes(ld) ? answer(s, [ld]) : answerDefault(s);
  }
  assert.deepEqual(Object.keys(s.combat?.attackers || {}).map(Number), [fs]);
  assert.ok(find(s, 'Leafcrown Dryad', 'hand'));
});

test('targetsAvailable with TargetsWithDefinedController: Breaking of the Fellowship needs two creatures of one opponent (Fuzz 95)', () => {
  const offered = opps => {
    const s = table([{ hand: ['Breaking of the Fellowship'], battlefield: ['Mountain', 'Mountain'] }, ...opps], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Breaking of the Fellowship', 'hand'));
  };
  assert.equal(offered([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }]), false);
  assert.equal(offered([{ battlefield: ['Grizzly Bears', 'Hill Giant'] }, {}]), true);
});

test('ValidAfterStack checked on the card: Thundermane Dragon offers only creatures with power 4 or more from the library (Fuzz 95)', () => {
  const offered = top => {
    const s = table([{ battlefield: ['Thundermane Dragon', ...lands('Mountain', 6)], library: [top, 'Mountain'] }, {}], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'cast' && a.id === s.players[0].library[0]);
  };
  assert.deepEqual([offered('Grizzly Bears'), offered('Hill Giant'), offered('Shivan Dragon')], [false, false, true]);
});

test('Bookkeeping NoteCards/NoteCardsFor, NotedFor<word>: Prisoner\'s Dilemma and Master of Ceremonies', () => {
  const dilemma = picks => {
    let s = table([{ hand: ["Prisoner's Dilemma"], battlefield: lands('Mountain', 5) }, {}, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, "Prisoner's Dilemma", 'hand') });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'mode' ? answer(s, [picks[s.decision.seat - 1]]) : answerDefault(s)) : pass(s);
    return [s.players[1].life, s.players[2].life, s.players.some(p => p.noted && Object.keys(p.noted).length)];
  };
  assert.deepEqual(dilemma([0, 0]), [36, 36, false], 'all silence: 4 each, notes cleared');
  assert.deepEqual(dilemma([1, 1]), [32, 32, false], 'all snitch: 8 each');
  assert.deepEqual(dilemma([0, 1]), [28, 40, false], 'mixed: 12 to those who chose silence');
  let s = table([{ battlefield: ['Master of Ceremonies'], library: lands('Island', 3) }, { library: lands('Island', 3) }, { library: lands('Island', 3) }], { step: 'untap' });
  for (let i = 0; i < 12 && s.turn.step !== 'draw'; i++) s = s.decision ? (s.decision.ask.kind === 'mode' ? answer(s, [s.decision.seat === 1 ? 0 : 2]) : answerDefault(s)) : pass(s);
  const tokens = seat => s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === seat).length;
  assert.deepEqual([tokens(0), tokens(1), s.players[2].hand.length], [1, 1, 1], 'money: a Treasure each for you and P2; secrets: P3 draws');
});

test('GainControl Choices: Seize the Spotlight, fame takes a creature of that player until end of turn', () => {
  let s = table([{ hand: ['Seize the Spotlight'], battlefield: lands('Mountain', 3) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Seize the Spotlight', 'hand') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'mode' ? answer(s, [0]) : answerDefault(s)) : pass(s);
  const gb = find(s, 'Grizzly Bears');
  assert.equal(s.objs[gb].ctrl, 0);
  assert.ok(hasKw(ch(s, s.objs[gb]), 'Haste'));
});

test('powerGTbasePower: Baird, Argivian Recruiter makes a Soldier only if a creature has power above its base power (Fuzz 96)', () => {
  const soldiers = bf => {
    let s = table([{ battlefield: ['Baird, Argivian Recruiter', ...bf], library: lands('Plains', 3) }, {}], { step: 'main2' });
    for (let i = 0; i < 8 && s.turn.step !== 'cleanup' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token).length;
  };
  assert.equal(soldiers(['Grizzly Bears']), 0);
  assert.equal(soldiers(['Grizzly Bears', 'Glorious Anthem']), 1);
});

test('activatable checks a target-dependent reduction: Ghostfire Blade with 2 mana equips only a colorless creature (Fuzz 96)', () => {
  const offered = bf => {
    const s = table([{ battlefield: ['Ghostfire Blade', 'Island', 'Island', ...bf] }, {}], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Ghostfire Blade'));
  };
  assert.deepEqual([offered(['Grizzly Bears']), offered(['Ornithopter'])], [false, true]);
});

test('ChangeZoneAll ExileFaceDown: Memory Jar exiles hands face down, returns them at the end step', () => {
  let s = table([{ battlefield: ['Memory Jar'], hand: ['Grizzly Bears'], library: lands('Island', 10) }, { hand: ['Hill Giant'], library: lands('Forest', 10) }], { step: 'main1' });
  s = act(s, 0, { type: 'activate', id: find(s, 'Memory Jar'), ab: 'A0' });
  while (s.stack.length) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[0].hand.length, s.players[1].hand.length], [7, 7]);
  assert.ok(s.exile.length === 2 && s.exile.every(id => s.objs[id].hidden), 'face down in exile');
  for (let i = 0; i < 20 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name), ['Grizzly Bears']);
  assert.deepEqual(s.players[1].hand.map(id => ch(s, s.objs[id]).name), ['Hill Giant']);
});

test('ActivePlayerCtrl, firstTurnControlled: Total War destroys the untapped creatures that did not attack, except new ones', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Wall of Wood'] }, { battlefield: ['Total War'] }], { step: 'main1' });
  const [gb, hg, le] = ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'].map(n => find(s, n));
  s.objs[le].since = s.turn.n; // came under control this turn
  for (let i = 0; i < 20 && s.turn.step !== 'blockers'; i++) s = s.decision?.ask.kind === 'attackers' ? answer(s, [{ id: gb, target: 'p1' }]) : s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Wall of Wood'].map(n => s.battlefield.some(id => ch(s, s.objs[id]).name === n)), [true, false, true, true]);
  assert.ok(hg);
});

test('Discarded ValidCause SpellAbility.OppCtrl: Metrognome makes Gnomes only when an opponent makes you discard it', () => {
  const gnomes = (caster) => {
    let s = table([{ hand: ['Metrognome', 'Mind Rot'], battlefield: lands('Swamp', 3) }, { hand: ['Mind Rot'], battlefield: lands('Swamp', 3) }], { step: 'main1', active: caster });
    s = act(s, caster, { type: 'cast', id: find(s, 'Mind Rot', 'hand') && s.players[caster].hand.find(id => ch(s, s.objs[id]).name === 'Mind Rot') });
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.kind === 'target' || s.decision.ask.kind === 'choose' && s.decision.ask.options.includes('p0') ? answer(s, ['p0']) : answerDefault(s)) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === 0).length;
  };
  assert.equal(gnomes(1), 4);
  assert.equal(gnomes(0), 0);
});

test('Haunt (702.55): Blind Hunter drains on entering and when the creature it haunts dies; Cry of Contrition haunts after resolving', () => {
  let s = table([{ hand: ['Blind Hunter'], battlefield: lands('Plains', 2).concat(lands('Swamp', 2)) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Blind Hunter', 'hand') });
  const run = () => { for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? (s.decision.ask.options?.includes('p1') ? answer(s, ['p1']) : answerDefault(s)) : pass(s); };
  run();
  assert.deepEqual([s.players[0].life, s.players[1].life], [42, 38], 'enters: drain 2');
  const gb = find(s, 'Grizzly Bears');
  destroy(s, find(s, 'Blind Hunter')); s = drain(s); // dies: exile it haunting the Bears (the only other creature)
  assert.equal(s.objs[find(s, 'Blind Hunter', 'exile')].haunting, gb);
  destroy(s, gb); s = drain(s);
  assert.deepEqual([s.players[0].life, s.players[1].life], [44, 36], 'the haunted creature dies: drain 2 again');

  s = table([{ hand: ['Cry of Contrition'], battlefield: ['Swamp'] }, { hand: ['Island'], battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Cry of Contrition', 'hand') }); run();
  assert.equal(s.players[1].hand.length, 0, 'the spell: target player discards');
  assert.equal(s.objs[find(s, 'Cry of Contrition', 'exile')].haunting, find(s, 'Grizzly Bears'));
});

test('Flip cards (710): Budoka Gardener flips into Dokai with ten lands; mana cost stays, leaving resets', () => {
  let s = table([{ battlefield: ['Budoka Gardener // Dokai, Weaver of Life', ...lands('Forest', 9)], hand: ['Forest'] }, {}], { step: 'main1' });
  const id = find(s, 'Budoka Gardener');
  s = act(s, 0, { type: 'activate', id, ab: 'A0' });
  s = drain(s);
  const c = ch(s, s.objs[id]);
  assert.deepEqual([c.name, c.p, c.t, c.supertypes.includes('Legendary'), c.cmc], ['Dokai, Weaver of Life', 3, 3, true, 2]);
  destroy(s, id);
  assert.equal(ch(s, s.objs[find(s, 'Budoka Gardener', 'graveyard')]).name, 'Budoka Gardener', '710.4: no memory after leaving');
});

test('kw "Prevent all damage that would be dealt by CARDNAME.": Chain of Silence', () => {
  let s = table([{ hand: ['Chain of Silence'], battlefield: ['Plains', 'Plains'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Chain of Silence', 'hand') });
  s = drain(s);
  const gb = find(s, 'Grizzly Bears');
  dealDamage(s, gb, 'p0', 2);
  assert.equal(s.players[0].life, 40);
});

test('ChangeZone AlreadyRevealed: Appetite for Brains exiles a card with mana value 4 or more from the revealed hand', () => {
  let s = table([{ hand: ['Appetite for Brains'], battlefield: ['Swamp'] }, { hand: ['Hill Giant', 'Shivan Dragon', 'Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Appetite for Brains', 'hand') });
  s = drain(s);
  assert.equal(s.players[1].hand.length, 2);
  assert.ok(find(s, 'Grizzly Bears', 'hand'), 'mana value 2 stays');
  assert.ok(s.exile.length === 1 && ch(s, s.objs[s.exile[0]]).cmc >= 4);
});

test('TopGraveyardCreature: Corpse Dance returns the topmost creature card of your graveyard', () => {
  let s = table([{ hand: ['Corpse Dance'], battlefield: lands('Swamp', 3), graveyard: ['Grizzly Bears', 'Hill Giant', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Corpse Dance', 'hand') });
  s = drain(s);
  assert.ok(find(s, 'Hill Giant', 'battlefield'));
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('TimeTravel (701.56a): Wibbly-wobbly, Timey-wimey removes a time counter from a suspended card', () => {
  let s = table([{ hand: ['Wibbly-wobbly, Timey-wimey', 'Rift Bolt', 'Grizzly Bears'], battlefield: ['Island', 'Island'] }, {}], { step: 'main1' });
  const exile = (name, n) => { const id = find(s, name, 'hand'), pl = s.players[0]; pl.hand.splice(pl.hand.indexOf(id), 1); Object.assign(s.objs[id], { zone: 'exile', counters: { TIME: n } }); s.exile.push(id); return id; };
  const rb = exile('Rift Bolt', 3), gb = exile('Grizzly Bears', 3);
  s = act(s, 0, { type: 'cast', id: find(s, 'Wibbly-wobbly, Timey-wimey', 'hand') });
  s = drain(s);
  assert.deepEqual([s.objs[rb].counters.TIME, s.objs[gb].counters.TIME], [2, 3], 'only the suspended card (Grizzly Bears has no suspend)');
});

test('UntilTheEndOfYourNextUntap, Player.Activator: Cloudcrest Lake stays tapped during your next untap step only', () => {
  let s = table([{ battlefield: ['Cloudcrest Lake'] }, {}], { step: 'main1' });
  const id = find(s, 'Cloudcrest Lake');
  s = settle(act(s, 0, { type: 'mana', id, opt: 1 })); // {W}
  assert.ok(s.objs[id].tapped && s.players[0].pool.W === 1);
  const toMain = seat => { for (let i = 0; i < 60 && !(s.turn.active === seat && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s); };
  toMain(1); assert.ok(s.objs[id].tapped, "not in the opponent's untap step");
  toMain(0); assert.ok(s.objs[id].tapped, 'not in your next untap step');
  toMain(1); toMain(0); assert.ok(!s.objs[id].tapped, 'the one after: untaps');
});

test('count Valid$CreatureType: Valiant Changeling costs {1} less per creature type among your creatures (changeling: all, max 5)', () => {
  const offered = (bf, n) => {
    const s = table([{ hand: ['Valiant Changeling'], battlefield: [...bf, ...lands('Plains', n)] }, {}], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Valiant Changeling', 'hand'));
  };
  assert.deepEqual([offered(['Grizzly Bears', 'Hill Giant'], 4), offered(['Grizzly Bears', 'Hill Giant'], 5)], [false, true], 'Bear, Giant: 2 less');
  assert.equal(offered(['Changeling Outcast'], 2), true, 'a changeling: 5 less');
});

test('props NoAbilities, dealtDamageThisTurn: Muraganda Petroglyphs pumps vanilla creatures; Avenging Arrow needs a creature that dealt damage', () => {
  let s = table([{ battlefield: ['Muraganda Petroglyphs', 'Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main1' });
  assert.deepEqual([ch(s, s.objs[find(s, 'Grizzly Bears')]).p, ch(s, s.objs[find(s, 'Llanowar Elves')]).p], [4, 1]);
  s = table([{ hand: ['Avenging Arrow'], battlefield: lands('Plains', 3) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  dealDamage(s, gb, 'p0', 2);
  s = act(s, 0, { type: 'cast', id: find(s, 'Avenging Arrow', 'hand') });
  s = drain(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') && find(s, 'Hill Giant', 'battlefield'), 'only the creature that dealt damage');
});

test('prop blockedThisTurn: a creature that blocked this turn is recorded', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant', 'Llanowar Elves'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears'), hg = find(s, 'Hill Giant'), le = find(s, 'Llanowar Elves');
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) {
    const q = s.decision?.ask;
    s = q?.kind === 'attackers' ? answer(s, [{ id: gb, target: 'p1' }]) : q?.kind === 'blockers' ? answer(s, [{ id: hg, attacker: gb }]) : q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual([valid(s, hg, 'Creature.blockedThisTurn', { ctrl: 0 }), valid(s, le, 'Creature.blockedThisTurn', { ctrl: 0 })], [true, false]);
});

test('count Landfall: Groundswell gives +4/+4 after a land entered under your control this turn, else +2/+2', () => {
  const pump = playLand => {
    let s = table([{ hand: ['Groundswell', 'Forest'], battlefield: ['Forest', 'Grizzly Bears'] }, {}], { step: 'main1' });
    if (playLand) s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
    s = drain(act(s, 0, { type: 'cast', id: find(s, 'Groundswell', 'hand') }));
    return ch(s, s.objs[find(s, 'Grizzly Bears')]).p;
  };
  assert.deepEqual([pump(false), pump(true)], [4, 6]);
});

test('Animate HiddenKeywords: Elemental Uprising\'s land must be blocked if able', () => {
  let s = table([{ hand: ['Elemental Uprising'], battlefield: ['Forest', 'Forest'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Elemental Uprising', 'hand') }));
  const c = ch(s, s.objs[s.battlefield.find(id => ch(s, s.objs[id]).types.includes('Creature'))]);
  assert.ok(hasKw(c, 'CARDNAME must be blocked if able.') && hasKw(c, 'Haste') && c.p === 4);
});

test("506.5: Bonded Horncrest can't attack or block alone", () => {
  let s = table([{ battlefield: ['Bonded Horncrest', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const bh = find(s, 'Bonded Horncrest'), gb = find(s, 'Grizzly Bears');
  for (let i = 0; i < 10 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: bh, target: 'p1' }]), /nicht allein angreifen/);
  s = answer(s, [{ id: bh, target: 'p1' }, { id: gb, target: 'p1' }]);
  assert.equal(Object.keys(s.combat.attackers).length, 2);
});

test('702.140 Mutate: Gemrazer mutates onto Grizzly Bears (on top), destroys an artifact; both cards leave together', () => {
  let s = table([{ hand: ['Gemrazer'], battlefield: ['Grizzly Bears', ...lands('Forest', 3)] }, { battlefield: ['Sol Ring'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears'), opt = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Mutate');
  assert.ok(opt, 'mutate offered');
  s = drain(act(s, 0, opt));
  const o = s.objs[gb], c = ch(s, o);
  assert.deepEqual([o.merged.length, c.name, c.p, hasKw(c, 'Trample'), s.battlefield.some(id => ch(s, s.objs[id]).name === 'Sol Ring')], [2, 'Gemrazer', 4, true, false]);
  assert.deepEqual(invariants(s), []); // both cards still exist (Fuzz 102)
  destroy(s, gb); s = drain(s);
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name).sort(), ['Gemrazer', 'Grizzly Bears']);
});

test('903.3c, 704.6d: a commander that mutates under a creature makes it the commander; destroyed, only the commander goes to the command zone', () => {
  let s = table([{ commander: 'Brokkos, Apex of Forever', battlefield: ['Grizzly Bears', 'Forest', 'Forest', 'Forest', 'Forest', 'Swamp'] }, {}], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears'), opt = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Mutate' && s.objs[a.id]?.zone === 'command');
  assert.ok(opt, 'mutate from the command zone');
  s = act(s, 0, opt);
  for (let i = 0; i < 6 && s.objs[gb] && !s.objs[gb].merged; i++) s = s.decision?.ask.kind === 'mode' ? answer(s, [1]) : s.decision ? answerDefault(s) : passRound(s);
  const o = s.objs[gb];
  assert.deepEqual([o.merged.length, ch(s, o).name, valid(s, gb, 'Creature.IsCommander', { ctrl: 0 })], [2, 'Grizzly Bears', true]);
  destroy(s, gb); s = drain(s);
  assert.deepEqual([s.command.map(id => ch(s, s.objs[id]).name), s.players[0].graveyard.map(id => ch(s, s.objs[id]).name)], [['Brokkos, Apex of Forever'], ['Grizzly Bears']]);
});

test('702.140: Brokkos may be cast from the graveyard only with mutate; Count$TimesMutated counts the mutations', () => {
  let s = table([{ graveyard: ['Brokkos, Apex of Forever'], battlefield: ['Grizzly Bears', 'Forest', 'Forest', 'Forest', 'Forest', 'Swamp'] }, {}], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears'), casts = legalActions(s, 0).filter(a => a.type === 'cast' && s.objs[a.id]?.zone === 'graveyard');
  assert.deepEqual(casts.map(a => a.alt), ['Mutate']);
  s = drain(act(s, 0, casts[0]));
  assert.equal(amount(s, { src: gb, ctrl: 0, svars: { X: 'Count$TimesMutated' } }, 'X'), 1);
});

test('702.140e: Gemrazer mutated under Grizzly Bears keeps its trample and its "whenever this creature mutates" trigger', () => {
  let s = table([{ hand: ['Gemrazer'], battlefield: ['Grizzly Bears', ...lands('Forest', 3)] }, { battlefield: ['Sol Ring'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Mutate'));
  for (let i = 0; i < 6 && !s.objs[gb].merged; i++) s = s.decision?.ask.kind === 'mode' ? answer(s, [1]) : s.decision ? answerDefault(s) : passRound(s);
  s = drain(s);
  const c = ch(s, s.objs[gb]);
  assert.deepEqual([c.name, c.p, hasKw(c, 'Trample'), s.battlefield.some(id => ch(s, s.objs[id]).name === 'Sol Ring')], ['Grizzly Bears', 2, true, false]);
});

test('MaxTotalTargetPower: Nethroi returns creature cards with total power 10 or less', () => {
  let s = table([{ hand: ['Nethroi, Apex of Death'], graveyard: ['Craw Wurm', 'Hill Giant', 'Grizzly Bears'], battlefield: ['Llanowar Elves', ...lands('Forest', 5), ...lands('Swamp', 2)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Mutate'));
  for (let i = 0; i < 8 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision ? answerDefault(s) : passRound(s);
  const [cw, hg, gb] = ['Craw Wurm', 'Hill Giant', 'Grizzly Bears'].map(n => find(s, n, 'graveyard'));
  assert.throws(() => answer(s, [cw, hg, gb]), /höchstens Stärke 10/);
  s = drain(answer(s, [cw, hg]));
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name), ['Grizzly Bears']);
});

test('counts: NumDamageThisTurn counts sources (Inferno Trap), TotalOppPoisonCounters; CrewedThisTurn; Pump CanBlockAmount', () => {
  let s = table([{ battlefield: ['Golden Argosy', 'Grizzly Bears', 'Anurid Swarmsnapper', ...lands('Forest', 2)] }, { battlefield: ['Hill Giant', 'Craw Wurm'] }], { step: 'main1' });
  const [hg, cw, gb, ga, an] = ['Hill Giant', 'Craw Wurm', 'Grizzly Bears', 'Golden Argosy', 'Anurid Swarmsnapper'].map(n => find(s, n));
  const X = (v, src = gb) => amount(s, { src, ctrl: 0, svars: { X: v } }, 'X');
  dealDamage(s, hg, 'p0', 1); dealDamage(s, hg, 'p0', 1);
  assert.equal(X('Count$NumDamageThisTurn Creature You'), 1);
  dealDamage(s, cw, 'p0', 1);
  assert.equal(X('Count$NumDamageThisTurn Creature You'), 2);
  s.players[1].poison = 3;
  assert.equal(X('Count$TotalOppPoisonCounters'), 3);
  s = settle(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === ga)));
  assert.ok(valid(s, gb, 'Creature.CrewedThisTurn', { src: ga, ctrl: 0 }) !== valid(s, an, 'Creature.CrewedThisTurn', { src: ga, ctrl: 0 }));
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === an)));
  assert.equal(ch(s, s.objs[an]).extraBlocks, 1);
});

test('ChangeZoneAll Duration UntilHostLeavesPlay: Aligned Hedron Network exiles power 5+ creatures until it leaves', () => {
  let s = table([{ hand: ['Aligned Hedron Network'], battlefield: [...lands('Plains', 5)] }, { battlefield: ['Craw Wurm', 'Grizzly Bears'] }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Aligned Hedron Network', 'hand') }));
  const names = () => s.battlefield.map(id => ch(s, s.objs[id]).name).filter(n => /Wurm|Bears/.test(n)).sort();
  assert.deepEqual(names(), ['Grizzly Bears']);
  destroy(s, find(s, 'Aligned Hedron Network')); s = drain(s);
  assert.deepEqual(names(), ['Craw Wurm', 'Grizzly Bears']);
});

test('ChooseColor OrColors: Prismatic Lace makes a permanent the colors of your choice', () => {
  let s = table([{ hand: ['Prismatic Lace'], battlefield: ['Island'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Prismatic Lace', 'hand') });
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'mode'; i++) s = s.decision?.ask.kind === 'choose' ? answer(s, [gb]) : s.decision ? answerDefault(s) : passRound(s);
  s = drain(answer(s, [0, 3])); // white and red
  assert.deepEqual(ch(s, s.objs[find(s, 'Grizzly Bears')]).colors.sort(), ['R', 'W']);
});

test('Play PlayCost: Anrakyr casts an artifact from the graveyard by paying life equal to its mana value', () => {
  let s = table([{ battlefield: ['Anrakyr the Traveller'], graveyard: ['Mind Stone'] }, {}], { step: 'main1' });
  const an = find(s, 'Anrakyr the Traveller');
  for (let i = 0; i < 10 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: an, target: 'p1' }]);
  for (let i = 0; i < 12 && !s.battlefield.some(id => ch(s, s.objs[id]).name === 'Mind Stone'); i++) s = s.decision?.ask.kind === 'choose' && /wirken/.test(s.decision.ask.prompt) ? answer(s, s.decision.ask.options.slice(0, 1)) : s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual([s.battlefield.some(id => ch(s, s.objs[id]).name === 'Mind Stone'), s.players[0].life], [true, 38]);
});

test('RaiseCost AffectedZone: Gloom makes abilities of white enchantments on the battlefield cost {3} more', () => {
  const can = extra => { const s = table([{ battlefield: ['Circle of Protection: Red', ...lands('Plains', 2), ...extra] }, {}], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Circle of Protection: Red')); };
  assert.deepEqual([can([]), can(['Gloom']), can(['Gloom', ...lands('Plains', 2)])], [true, false, true]);
});

test('Mill Imprint: Fallaji Archaeologist may put a noncreature, nonland card from among the milled ones into your hand', () => {
  let s = table([{ hand: ['Fallaji Archaeologist'], battlefield: [...lands('Island', 2)], library: ['Forest', 'Opt', 'Grizzly Bears', 'Shock'], graveyard: ['Ponder'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Fallaji Archaeologist', 'hand') }));
  const names = z => s.players[0][z].map(id => ch(s, s.objs[id]).name).sort();
  assert.deepEqual([names('hand').length, names('graveyard').includes('Ponder'), names('hand').some(n => ['Opt', 'Shock'].includes(n))], [1, true, true]);
});

test("ExiledWithEffectSource: Kayla's Music Box lets you play the cards exiled with it", () => {
  let s = table([{ battlefield: ["Kayla's Music Box", 'Plains', 'Forest', 'Forest'], library: ['Grizzly Bears'] }, {}], { step: 'main1' });
  const mb = find(s, "Kayla's Music Box"), [dig, eff] = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === mb);
  s = drain(act(s, 0, dig));
  const gb = s.exile[0]; // face down
  const castGb = () => legalActions(s, 0).some(a => a.type === 'cast' && a.id === gb);
  assert.equal(castGb(), false);
  s.objs[mb].tapped = false;
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === mb && a.ab === eff.ab)));
  assert.equal(castGb(), true);
});

test('repl Moved Fizzle False: Feather exiles a resolving spell that targeted your creature, not one whose target is gone', () => {
  const run = fizzle => {
    let s = table([{ hand: ['Giant Growth'], battlefield: ['Feather, the Redeemed', 'Grizzly Bears', 'Forest'] }, {}], { step: 'main1' });
    const gb = find(s, 'Grizzly Bears');
    s = act(s, 0, { type: 'cast', id: find(s, 'Giant Growth', 'hand') });
    for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [gb]) : answerDefault(s);
    if (fizzle) destroy(s, gb);
    s = drain(s);
    return [s.players[0].graveyard, s.exile].map(z => z.some(id => ch(s, s.objs[id]).name === 'Giant Growth'));
  };
  assert.deepEqual([run(false), run(true)], [[false, true], [true, false]]);
});

test('Effect ExileOnMoved Exile: Abbot of Keral Keep lets you play the exiled card (the effect ends only when the card leaves exile)', () => {
  let s = table([{ hand: ['Abbot of Keral Keep'], battlefield: ['Mountain', 'Mountain', 'Forest', 'Forest', 'Forest'], library: ['Grizzly Bears'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Abbot of Keral Keep', 'hand') }));
  const ex = s.exile[0], cast = legalActions(s, 0).find(a => a.id === ex && a.type === 'cast');
  assert.ok(cast, 'playable from exile');
  s = drain(act(s, 0, cast));
  assert.deepEqual([s.battlefield.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), s.command.length], [true, 0]);
});

test('701.59a: Incinerator of the Guilty collects evidence X (X announced; 0 exiles nothing, Fuzz 102)', () => {
  const run = x => {
    let s = table([{ battlefield: ['Incinerator of the Guilty'], graveyard: ['Grizzly Bears'] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
    const inc = find(s, 'Incinerator of the Guilty');
    for (let i = 0; i < 10 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: inc, target: 'p1' }]);
    for (let i = 0; i < 30 && s.decision?.ask.kind !== 'number'; i++) s = s.decision ? answerDefault(s) : passRound(s);
    s = answer(s, x);
    for (let i = 0; i < 6 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision ? answerDefault(s) : passRound(s);
    s = drain(s.decision ? answer(s, x ? s.decision.ask.default : []) : s); // one card for X = 2: no question
    return [s.players[0].graveyard.length, s.battlefield.some(id => ch(s, s.objs[id]).name === 'Llanowar Elves')];
  };
  assert.deepEqual([run(0), run(2)], [[1, true], [0, false]]);
});

test("cost ExileFromTop: Phyrexian Devourer exiles the top card and gets counters equal to its mana value", () => {
  let s = table([{ battlefield: ['Phyrexian Devourer'], library: ['Hill Giant', 'Forest'] }, {}], { step: 'main1' });
  const pd = find(s, 'Phyrexian Devourer');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === pd)));
  assert.deepEqual([s.objs[pd].counters.P1P1, s.exile.map(id => ch(s, s.objs[id]).name), s.players[0].library.length], [4, ['Hill Giant'], 1]);
});

test('MayPlayWithFlash: with Aluren a 2-drop is castable in the upkeep, without it is not', () => {
  const can = extra => { const s = table([{ hand: ['Grizzly Bears'], battlefield: [...extra, 'Forest', 'Forest'] }, {}], { step: 'upkeep' });
    return legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Grizzly Bears', 'hand')); };
  assert.deepEqual([can([]), can(['Aluren'])], [false, true]);
});

test('Attach RememberAttached: Magitek Scythe attached as it enters, the creature gets first strike ("if you do")', () => {
  let s = table([{ hand: ['Magitek Scythe'], battlefield: ['Grizzly Bears', ...lands('Forest', 4)] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Magitek Scythe', 'hand') }));
  const c = ch(s, s.objs[find(s, 'Grizzly Bears')]);
  assert.deepEqual([s.objs[find(s, 'Magitek Scythe')].attachedTo, c.p, hasKw(c, 'First Strike')], [find(s, 'Grizzly Bears'), 4, true]);
});

test('Attach Move: Crown of the Ages moves an Aura onto another creature', () => {
  let s = table([{ battlefield: ['Crown of the Ages', ...lands('Island', 4), 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Rancor'] }, {}], { step: 'main1' });
  const [gb, hg, ra] = ['Grizzly Bears', 'Hill Giant', 'Rancor'].map(n => find(s, n));
  s.objs[ra].attachedTo = gb;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Crown of the Ages')));
  for (let i = 0; i < 6 && !(s.decision?.ask.kind === 'choose' && s.decision.ask.options.includes(hg)); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.ok(!s.decision.ask.options.includes(gb), 'not onto the same creature');
  s = drain(answer(s, [hg]));
  assert.equal(s.objs[ra].attachedTo, hg);
});

test('RepeatEach ClearRemembered: Reckless Crew attaches an Equipment to each token, one at a time', () => {
  let s = table([{ hand: ['Reckless Crew'], battlefield: [...lands('Mountain', 4), 'Bonesplitter', 'Short Sword'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Reckless Crew', 'hand') }));
  const tokens = s.battlefield.filter(id => s.objs[id].token);
  const on = ['Bonesplitter', 'Short Sword'].map(n => s.objs[find(s, n)].attachedTo);
  assert.deepEqual([tokens.length, new Set(on).size, on.every(t => tokens.includes(t))], [2, 2, true]);
});

test('valid TopGraveyard: Alms exiles the top card of your graveyard as its cost', () => {
  let s = table([{ battlefield: ['Alms', 'Plains', 'Grizzly Bears'], graveyard: ['Hill Giant', 'Forest'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Alms'))));
  assert.deepEqual(s.exile.map(id => ch(s, s.objs[id]).name), ['Forest']);
});

test('Dig Choser and ExileWithCounters: Karn +1 — an opponent chooses the card for your hand, the other is exiled with a silver counter', () => {
  let s = table([{ battlefield: ['Karn, Scion of Urza'], library: ['Hill Giant', 'Forest', 'Island'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Karn, Scion of Urza')].counters = { LOYALTY: 5 };
  const plus = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, 'Karn, Scion of Urza'))[0];
  s = act(s, 0, plus);
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.decision.seat, 1, 'the opponent chooses');
  s = drain(answer(s, [find(s, 'Forest', 'library')]));
  const ex = s.exile.map(id => s.objs[id]);
  assert.deepEqual([s.players[0].hand.map(id => ch(s, s.objs[id]).name), ex.map(o => [ch(s, o).name, o.counters.SILVER])], [['Forest'], [['Hill Giant', 1]]]);
});

test("Protection Choser Controller: Pale Wayfarer's target's controller chooses the color; Dig SetChosenPlayer (Allure of the Unknown)", () => {
  let s = table([{ battlefield: ['Pale Wayfarer', ...lands('Plains', 4)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s.objs[find(s, 'Pale Wayfarer')].tapped = true; // {Q}: untap it as a cost
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Pale Wayfarer')));
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'mode'; i++) s = s.decision?.ask.kind === 'choose' ? answer(s, [find(s, 'Grizzly Bears')]) : s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.decision.seat, 1);
  let t = table([{ hand: ['Allure of the Unknown'], battlefield: ['Swamp', 'Swamp', 'Mountain', 'Mountain', 'Mountain'], library: ['Grizzly Bears', 'Forest', 'Opt', 'Island', 'Hill Giant', 'Plains'] }, {}], { step: 'main1' });
  t = drain(act(t, 0, { type: 'cast', id: find(t, 'Allure of the Unknown', 'hand') }));
  assert.ok(t.battlefield.some(id => t.objs[id].ctrl === 1 && ch(t, t.objs[id]).types.includes('Creature')), 'the opponent who chose may cast the exiled card for free');
});

test('defined AttachedTo (via LKI): Fumble bounces a creature, steals its Equipment and attaches it to another creature', () => {
  let s = table([{ hand: ['Fumble'], battlefield: ['Island', 'Island', 'Grizzly Bears'] }, { battlefield: ['Hill Giant', 'Bonesplitter'] }], { step: 'main1' });
  const [hg, bs] = ['Hill Giant', 'Bonesplitter'].map(n => find(s, n));
  s.objs[bs].attachedTo = hg;
  s = act(s, 0, { type: 'cast', id: find(s, 'Fumble', 'hand') });
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [hg]) : answerDefault(s);
  s = drain(s);
  assert.deepEqual([s.objs[bs].ctrl, s.objs[bs].attachedTo, s.players[1].hand.length], [0, find(s, 'Grizzly Bears'), 1]);
});

test('trigger params: Taps.ValidPlayer (Hylda), CounterAddedOnce.ValidPlayer (Aether Revolt), TapAll.RememberTapped (Monsoon)', () => {
  let s = table([{ battlefield: ['Monsoon'] }, { battlefield: ['Island', 'Island', 'Forest'] }], { step: 'end', active: 1 });
  s.turn.step = 'main2';
  s = drain(passRound(s)); // P2's end step: Monsoon taps the two untapped Islands and deals that much
  assert.equal(s.players[1].life, 38);
  let t = table([{ battlefield: ['Aether Revolt', 'Mountain', 'Mountain'], hand: ['Harnessed Lightning'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'Harnessed Lightning', 'hand') });
  for (let i = 0; i < 4 && t.stack.length && !t.stack.some(id => t.objs[id].ability && t.objs[id].src === find(t, 'Aether Revolt')); i++) t = t.decision ? answerDefault(t) : passRound(t);
  assert.ok(t.stack.some(id => t.objs[id].src === find(t, 'Aether Revolt')), 'getting {E} triggers Aether Revolt');
  let u = table([{ battlefield: ['Hylda of the Icy Crown', 'Plains', 'Plains'], hand: ['Pressure Point'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  u = act(u, 0, { type: 'cast', id: find(u, 'Pressure Point', 'hand') });
  for (let i = 0; i < 4 && !u.stack.some(id => u.objs[id].src === find(u, 'Hylda of the Icy Crown')); i++) u = u.decision ? answerDefault(u) : passRound(u);
  assert.ok(u.stack.some(id => u.objs[id].src === find(u, 'Hylda of the Icy Crown')), 'tapping an opposing creature triggers Hylda');
});

test('trigger CheckOnTriggeredCard: Rushing-Tide Zubera draws only if 4+ damage was dealt to it this turn', () => {
  const run = dmg => {
    let s = table([{ hand: [dmg], battlefield: [...lands('Mountain', 3), 'Rushing-Tide Zubera'], library: ['Forest', 'Forest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, dmg, 'hand') });
    for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [find(s, 'Rushing-Tide Zubera')]) : answerDefault(s);
    return drain(s).players[0].hand.length;
  };
  assert.deepEqual([run('Lightning Bolt'), run('Flame Slash')], [0, 3]); // dies to 3 damage: no draw; to 4: draw three
});

test("Protection Choices AnyColor,Artifact: Apostle's Blessing can give protection from artifacts", () => {
  let s = table([{ hand: ["Apostle's Blessing"], battlefield: ['Plains', 'Plains', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Apostle's Blessing", 'hand') });
  for (let i = 0; i < 6 && s.decision?.ask.kind !== 'mode'; i++) s = s.decision ? answerDefault(s) : passRound(s);
  const art = s.decision.ask.options.find(o => o.label === 'Artefakt' || /rtefakt/.test(o.label));
  s = drain(answer(s, [art.i]));
  assert.ok(ch(s, s.objs[find(s, 'Grizzly Bears')]).keywords.includes('Protection from Artifact'));
});

test('Count Valid over several zones: Beacon Bolt counts instants and sorceries in your graveyard and in exile', () => {
  let s = table([{ hand: ['Beacon Bolt', 'Shock', 'Grizzly Bears'], battlefield: ['Mountain', 'Mountain', 'Island'], graveyard: ['Opt', 'Forest'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  for (const n of ['Shock', 'Grizzly Bears']) { const id = find(s, n, 'hand'), pl = s.players[0]; pl.hand.splice(pl.hand.indexOf(id), 1); s.objs[id].zone = 'exile'; s.exile.push(id); }
  s = act(s, 0, { type: 'cast', id: find(s, 'Beacon Bolt', 'hand') });
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [find(s, 'Hill Giant')]) : answerDefault(s);
  s = drain(s);
  assert.equal(s.objs[find(s, 'Hill Giant')].damage, 2); // Opt + Shock (Beacon Bolt itself is on the stack while it counts)
});

test('Effect Abilities: after Nafs Asp hits, the damaged player may pay {1} from the command zone to avoid the life loss', () => {
  let s = table([{ battlefield: ['Nafs Asp'] }, { battlefield: ['Forest'] }], { step: 'main1' });
  s.objs[find(s, 'Nafs Asp')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Nafs Asp'), target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'end'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const eff = s.command.find(id => s.objs[id].abilities?.length);
  assert.ok(eff != null, 'the effect waits in the command zone');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === eff), 'the attacker may not');
  s = pass(s); // priority to the damaged player
  const pay = legalActions(s, 1).find(a => a.type === 'activate' && a.id === eff);
  assert.ok(pay, 'the damaged player may activate it');
  s = drain(act(s, 1, pay));
  assert.ok(!s.command.some(id => s.objs[id].abilities?.length), 'paying ends the effect');
  let u = table([{ battlefield: ['Nafs Asp'] }, {}], { step: 'main1' });
  u.objs[find(u, 'Nafs Asp')].since = -1;
  while (u.decision?.ask.kind !== 'attackers') u = u.decision ? answerDefault(u) : pass(u);
  u = answer(u, [{ id: find(u, 'Nafs Asp'), target: 'p1' }]);
  for (let i = 0; i < 60 && !(u.turn.active === 1 && u.turn.step === 'main1'); i++) u = u.decision ? answerDefault(u) : pass(u);
  assert.equal(u.players[1].life, 38, 'unpaid: 1 combat damage and 1 life lost in the draw step');
  assert.ok(!legalActions(u, 1).some(a => a.type === 'activate' && u.objs[a.id]?.effect), 'the used-up effect offers no payment');
});

test('valid attackedLastTurn (Giant Turtle), numColors#cmp, Count$Chroma (Umbra Stalker)', () => {
  let s = table([{ battlefield: ['Giant Turtle'] }, {}], { step: 'main1' });
  const gt = find(s, 'Giant Turtle');
  s.objs[gt].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: gt, target: 'p1' }]);
  for (let i = 0; i < 80 && !(s.turn.active === 0 && s.turn.n > 2 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(valid(s, gt, 'Card.attackedLastTurn', { ctrl: 0, src: gt }), 'it attacked during its controller\'s last turn');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.n, 5, "so it can't attack in turn 3, only again in turn 5");
  const t = table([{ battlefield: ['Umbra Stalker'], graveyard: ['Phyrexian Obliterator', 'Hymn to Tourach', 'Kitchen Finks'] }, { battlefield: ['Kitchen Finks', 'Grizzly Bears'] }]);
  const us = find(t, 'Umbra Stalker');
  assert.deepEqual([amount(t, { src: us, ctrl: 0 }, 'Count$ChromaInGrave.Black'), ch(t, t.objs[us]).p], [6, 6]); // BBBB + BB; Finks' {G/W} has no black
  assert.ok(valid(t, find(t, 'Kitchen Finks'), 'Creature.numColorsEQ2', { ctrl: 0 }) && !valid(t, find(t, 'Grizzly Bears'), 'Creature.numColorsEQ2', { ctrl: 0 }));
});

test('costs PutCardToLibFromHand (Leashling) and PutCardToLibFromGrave as an unless cost (Anurid Scavenger)', () => {
  let s = table([{ battlefield: ['Leashling'], hand: ['Forest', 'Opt'], library: ['Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Leashling')));
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [find(s, 'Opt', 'hand')]) : answerDefault(s);
  s = drain(s);
  assert.deepEqual([ch(s, s.objs[s.players[0].library[0]]).name, s.players[0].hand.map(id => ch(s, s.objs[id]).name).sort()], ['Opt', ['Forest', 'Leashling']]);
  let t = table([{ battlefield: ['Anurid Scavenger'], graveyard: ['Grizzly Bears'], library: ['Island'] }, {}], { step: 'untap' });
  for (let i = 0; i < 6 && t.turn.step !== 'draw'; i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.deepEqual([t.objs[find(t, 'Anurid Scavenger')]?.zone, ch(t, t.objs[t.players[0].library.at(-1)]).name], ['battlefield', 'Grizzly Bears']); // the bot pays: Bears to the bottom
});

test('ImmediateTrigger Announce NumTimes: Intrepid Adversary pays {1}{W} any number of times for valor counters', () => {
  let s = table([{ hand: ['Intrepid Adversary'], battlefield: [...lands('Plains', 6), 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Intrepid Adversary', 'hand') });
  for (let i = 0; i < 8 && s.decision?.ask.kind !== 'number'; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.decision.ask.max, 2, '6 Plains: 2 for the spell, then {1}{W} twice');
  s = drain(answer(s, 2));
  const ia = find(s, 'Intrepid Adversary');
  assert.deepEqual([s.objs[ia].counters.VALOR, ch(s, s.objs[find(s, 'Grizzly Bears')]).p], [2, 4]);
});

test("cost Mana<0\\Exiled>: Back from the Brink exiles a creature card and pays its mana cost for a token copy", () => {
  let s = table([{ battlefield: ['Back from the Brink', 'Forest', 'Forest'], graveyard: ['Grizzly Bears', 'Hill Giant'] }, {}], { step: 'main1' });
  const acts = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, 'Back from the Brink'));
  assert.equal(acts.length, 1, 'payable: Bears cost {1}{G}');
  s = act(s, 0, acts[0]);
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [find(s, 'Grizzly Bears', 'graveyard')]) : answerDefault(s);
  assert.ok(s.battlefield.every(id => s.objs[id].def !== 'forest' || s.objs[id].tapped), 'both Forests paid the Bears\' cost');
  s = drain(s);
  assert.ok(s.battlefield.some(id => s.objs[id].token && ch(s, s.objs[id]).name === 'Grizzly Bears'));
  const t = table([{ battlefield: ['Back from the Brink', 'Forest'], graveyard: ['Hill Giant'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(t, 0).some(a => a.type === 'activate' && a.id === find(t, 'Back from the Brink') && !a.manual), "Hill Giant's {3}{R} can't be paid");
});

test('repl DamageDone PlayerTurn: Gideon Blackblade is protected from damage only during its controller\'s turn', () => {
  const run = active => {
    let s = table([{ battlefield: ['Gideon Blackblade'] }, { hand: ['Shock'], battlefield: ['Mountain'] }], { step: 'main1', active });
    const g = find(s, 'Gideon Blackblade');
    s.objs[g].counters = { LOYALTY: 4 };
    if (active === 0) s = pass(s); // priority to the opponent
    s = act(s, 1, { type: 'cast', id: find(s, 'Shock', 'hand') });
    for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [g]) : answerDefault(s);
    return drain(s).objs[g]?.counters.LOYALTY;
  };
  assert.deepEqual([run(0), run(1)], [4, 2]);
});

test("Pump ReplaceDyingDefined: Ob Nixilis's Cruelty exiles the creature it kills", () => {
  let s = table([{ hand: ["Ob Nixilis's Cruelty"], battlefield: [...lands('Swamp', 4)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Ob Nixilis's Cruelty", 'hand') }));
  assert.deepEqual([s.players[1].graveyard.length, s.exile.map(id => ch(s, s.objs[id]).name)], [0, ['Hill Giant']]);
});

test('Regenerate RegenerationAbility: Debt of Loyalty steals the creature once it regenerates, and its trigger goes with the shield', () => {
  let s = table([{ hand: ['Debt of Loyalty', 'Murder'], battlefield: [...lands('Plains', 3), ...lands('Swamp', 3)] }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }], { step: 'main1' });
  const hg = find(s, 'Hill Giant');
  s = act(s, 0, { type: 'cast', id: find(s, 'Debt of Loyalty', 'hand') });
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [hg]) : answerDefault(s);
  s = drain(s);
  assert.equal(s.objs[hg].ctrl, 1, 'not yet: it has not regenerated');
  s = act(s, 0, { type: 'cast', id: find(s, 'Murder', 'hand') });
  for (let i = 0; i < 4 && s.decision; i++) s = s.decision.ask.kind === 'choose' ? answer(s, [hg]) : answerDefault(s);
  s = drain(s);
  assert.deepEqual([s.objs[hg].zone, s.objs[hg].ctrl, s.objs[hg].tapped], ['battlefield', 0, true]);
  assert.ok(!s.delayed.some(d => d.t.Mode === 'Regenerated'));
});

test('mana-spent conditions: Court Hussar stays only if {W} was spent; Firespout deals damage by the colors spent', () => {
  const hussar = lands => {
    let s = table([{ hand: ['Court Hussar'], battlefield: lands, library: ['Forest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Court Hussar', 'hand') });
    for (let i = 0; i < 8 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    return s.battlefield.some(id => ch(s, s.objs[id]).name === 'Court Hussar');
  };
  assert.deepEqual([hussar(['Island', 'Island', 'Plains']), hussar(['Island', 'Island', 'Island'])], [true, false]);
  const spout = lands => {
    let s = table([{ hand: ['Firespout'], battlefield: lands }, { battlefield: ['Grizzly Bears', 'Birds of Paradise'] }], { step: 'main1' });
    s = drain(act(s, 0, { type: 'cast', id: find(s, 'Firespout', 'hand') }));
    return ['Grizzly Bears', 'Birds of Paradise'].map(n => s.battlefield.some(id => ch(s, s.objs[id]).name === n));
  };
  assert.deepEqual(spout(['Mountain', 'Mountain', 'Island']), [false, true]); // {R} spent: 3 to each creature without flying
  assert.deepEqual(spout(['Forest', 'Forest', 'Island']), [true, false]); // {G} spent: 3 to each creature with flying
});

test('etbCounter condition with a "$" inside its value: Scaleguard Sentinels (fuzz 107)', () => {
  const run = bf => {
    let s = table([{ hand: ['Scaleguard Sentinels'], battlefield: ['Forest', 'Forest', ...bf] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Scaleguard Sentinels', 'hand') });
    for (let i = 0; i < 6 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    return s.objs[s.battlefield.find(id => ch(s, s.objs[id]).name === 'Scaleguard Sentinels')].counters.P1P1 || 0;
  };
  assert.deepEqual([run([]), run(['Shivan Dragon'])], [0, 1]);
});

test('GameActivationLimit (Dedicated Dollmaker) and Forecast (Paladin of Prahv: from the hand, only in your upkeep, once each turn)', () => {
  let s = table([{ battlefield: ['Dedicated Dollmaker', ...lands('Plains', 4)] }, {}], { step: 'main1' });
  const dd = find(s, 'Dedicated Dollmaker'), pump = () => legalActions(s, 0).filter(a => a.type === 'activate' && a.id === dd && /Tokens/.test(a.label));
  assert.equal(pump().length, 1);
  s = drain(act(s, 0, pump()[0]));
  assert.equal(pump().length, 0, 'only once');
  let t = table([{ hand: ['Paladin of Prahv'], battlefield: [...lands('Plains', 4)] }, { battlefield: ['Grizzly Bears'] }], { step: 'upkeep' });
  const pal = find(t, 'Paladin of Prahv', 'hand'), fc = () => legalActions(t, 0).filter(a => a.type === 'activate' && a.id === pal);
  assert.equal(fc().length, 1, 'in your upkeep');
  t = act(t, 0, fc()[0]);
  for (let i = 0; i < 4 && t.decision; i++) t = answerDefault(t);
  t = drain(t);
  assert.ok(t.turn.step !== 'upkeep' || fc().length === 0, 'once each turn');
  const u = table([{ hand: ['Paladin of Prahv'], battlefield: [...lands('Plains', 4)] }, {}], { step: 'main1' });
  assert.ok(!legalActions(u, 0).some(a => a.type === 'activate' && a.id === find(u, 'Paladin of Prahv', 'hand')), 'not in the main phase');
});

test('TargetingPlayer and player comparisons: Oath of Druids — the upkeep player targets an opponent with more creatures, then may dig for a creature', () => {
  let s = table([{ battlefield: ['Oath of Druids'], library: ['Forest', 'Island', 'Hill Giant', 'Plains'] }, { battlefield: ['Grizzly Bears'] }], { step: 'untap' });
  for (let i = 0; i < 8 && s.turn.step !== 'draw'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Hill Giant' && s.objs[id].ctrl === 0), 'P1 has fewer creatures: dig');
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name), ['Forest', 'Island']);
  let t = table([{ battlefield: ['Oath of Druids', 'Grizzly Bears'], library: ['Forest', 'Hill Giant'] }, { battlefield: ['Grizzly Bears'] }], { step: 'untap' });
  for (let i = 0; i < 8 && t.turn.step !== 'draw'; i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.equal(t.players[0].graveyard.length, 0, 'equal creatures: no legal target, nothing happens');
});

test('TargetingPlayer: in The Abyss the upkeep player picks which of their creatures is destroyed', () => {
  let s = table([{ battlefield: ['The Abyss'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'untap', active: 1 });
  for (let i = 0; i < 8 && s.decision?.ask.kind !== 'choose'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.seat, 1);
  s = answer(s, [find(s, 'Hill Giant')]);
  for (let i = 0; i < 8 && s.turn.step !== 'draw'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players[1].graveyard.map(id => ch(s, s.objs[id]).name), ['Hill Giant']);
});

test('Radiance: Cleansing Beam hits the target and each other creature sharing a color; Rally the Righteous pumps them too', () => {
  let s = table([{ hand: ['Cleansing Beam'], battlefield: [...lands('Mountain', 5), 'Grizzly Bears', 'Llanowar Elves'] }, { battlefield: ['Hill Giant', 'Elvish Mystic', 'Memnite'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Cleansing Beam', 'hand') });
  s = answer(s, [find(s, 'Grizzly Bears')]);
  s = drain(s);
  const names = seat => s.players[seat].graveyard.map(id => ch(s, s.objs[id]).name).sort();
  assert.deepEqual([names(0), names(1)], [['Cleansing Beam', 'Grizzly Bears', 'Llanowar Elves'], ['Elvish Mystic']]);
  let t = table([{ hand: ['Rally the Righteous'], battlefield: ['Mountain', 'Mountain', 'Plains', 'Savannah Lions', 'Elite Vanguard', 'Raging Goblin'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'Rally the Righteous', 'hand') });
  t = drain(answer(t, [find(t, 'Savannah Lions')]));
  assert.deepEqual(['Savannah Lions', 'Elite Vanguard', 'Raging Goblin', 'Grizzly Bears'].map(n => ch(t, t.objs[find(t, n)]).p), [4, 4, 1, 2]);
});

test('FirstTime counted per trigger: Erdwal Illuminator adds one Clue only on the first investigation; Tale of Katara and Toph per creature', () => {
  let s = table([{ hand: ['Thraben Inspector', 'Thraben Inspector'], battlefield: ['Erdwal Illuminator', 'Plains', 'Plains'] }, {}], { step: 'main1' });
  const clues = () => s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Clue').length;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Thraben Inspector', 'hand') }));
  assert.equal(clues(), 2, 'first investigation + one more (the second one does not trigger again)');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Thraben Inspector', 'hand') }));
  assert.equal(clues(), 3);
  let u = table([{ battlefield: ['Tale of Katara and Toph', 'Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main1' });
  while (u.decision?.ask.kind !== 'attackers') u = u.decision ? answerDefault(u) : pass(u);
  u = drain(answer(u, [{ id: find(u, 'Grizzly Bears'), target: 'p1' }]));
  assert.deepEqual([u.objs[find(u, 'Grizzly Bears')].counters?.P1P1, u.objs[find(u, 'Llanowar Elves')].counters?.P1P1], [1, undefined]);
});

test('Announce on spells: Primitive Justice pays {1}{R} twice for two more artifacts; March of Otherworldly Light exiles white cards to cost {2} less each', () => {
  let s = table([{ hand: ['Primitive Justice'], battlefield: [...lands('Mountain', 6), 'Forest'] }, { battlefield: ['Sol Ring', 'Mind Stone', 'Arcane Signet', 'Fellwar Stone'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Primitive Justice', 'hand') });
  assert.equal(s.decision.ask.kind, 'number');
  assert.equal(s.decision.ask.max, 2, 'six Mountains and a Forest: {1}{R} base plus two more {1}{R}, or one {1}{G}');
  s = answer(s, 2);
  for (let i = 0; i < 6 && s.decision; i++) s = answerDefault(s);
  s = drain(s);
  assert.equal(s.players[1].graveyard.length, 3);
  let t = table([{ hand: ['March of Otherworldly Light', 'Savannah Lions', 'Elite Vanguard'], battlefield: [...lands('Plains', 3)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'March of Otherworldly Light', 'hand') });
  assert.equal(t.decision.ask.max, 2, 'two white cards in hand');
  t = answer(t, 2);
  while (t.decision?.ask.kind !== 'number') t = answerDefault(t);
  t = answer(t, 2);
  for (let i = 0; i < 6 && t.decision; i++) t = answerDefault(t);
  t = drain(t);
  assert.deepEqual([0, 1].map(q => t.exile.filter(id => t.objs[id].owner === q).length).concat(t.players[0].hand.length), [2, 1, 0]);
  assert.equal(t.battlefield.filter(id => t.objs[id].tapped).length, 1, 'X=2 and {2}{W} minus {4}: only {W}');
});

test('Optional$ True: Talus Paladin asks before each "you may" part; Eager Construct lets each player decide to scry', () => {
  let s = table([{ hand: ['Talus Paladin'], battlefield: [...lands('Plains', 4)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Talus Paladin', 'hand') });
  const asks = [];
  for (let i = 0; i < 12 && (s.stack.length || s.decision); i++) {
    if (s.decision?.ask.kind === 'yesno') { asks.push(s.decision.seat); s = answer(s, asks.length === 1); } else s = s.decision ? answerDefault(s) : passRound(s);
  }
  const tp = s.objs[find(s, 'Talus Paladin')];
  assert.deepEqual([asks.length, ch(s, tp).keywords.includes('Lifelink'), tp.counters?.P1P1], [2, true, undefined]);
  let t = table([{ hand: ['Eager Construct'], battlefield: ['Wastes', 'Wastes'] }, {}, {}], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'Eager Construct', 'hand') });
  const who = [];
  for (let i = 0; i < 16 && (t.stack.length || t.decision); i++) {
    if (t.decision?.ask.kind === 'yesno') { who.push(t.decision.seat); t = answer(t, false); } else t = t.decision ? answerDefault(t) : passRound(t);
  }
  assert.deepEqual(who, [0, 1, 2]);
});

test('count ValidBattlefield,Graveyard: Soulless One counts Zombies on the battlefield and in all graveyards; Cloudkill reads the commander in the command zone', () => {
  const s = table([{ battlefield: ['Soulless One'] }, { graveyard: ['Gravedigger'] }], { step: 'main1' });
  assert.equal(ch(s, s.objs[find(s, 'Soulless One')]).p, 2);
  const t = table([{ battlefield: ['Llanowar Elves'], commander: 'Atraxa, Praetors\' Voice' }, {}], { step: 'main1' });
  assert.equal(amount(t, { ctrl: 0, svars: {}, src: null }, 'Count$ValidBattlefield,Command Card.IsCommander+YouOwn$GreatestCardManaCost'), 4);
});

test('AlternativeCost with Announce X: Blazing Shoal exiles a red card with mana value X instead of its mana cost, and X is that value', () => {
  let s = table([{ hand: ['Blazing Shoal', 'Hill Giant', 'Shivan Dragon'], battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  const alt = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Blazing Shoal', 'hand') && a.alt);
  assert.ok(alt, 'castable without mana by exiling a red card');
  s = act(s, 0, alt);
  assert.equal(s.decision.ask.kind, 'number');
  assert.throws(() => answer(s, 5), /Manawert/);
  s = answer(s, 6);
  for (let i = 0; i < 6 && s.decision; i++) s = answerDefault(s);
  s = drain(s);
  assert.deepEqual([ch(s, s.objs[find(s, 'Grizzly Bears')]).p, s.exile.map(id => ch(s, s.objs[id]).name)], [8, ['Shivan Dragon']]);
});

test('Activated.Cycling: Stabilizer stops cycling; ForReveal: Primitive Etchings reveals the first draw and draws again for a creature', () => {
  const s = table([{ hand: ['Lonely Sandbar'], battlefield: [...lands('Island', 2)] }, { battlefield: ['Stabilizer'] }], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Lonely Sandbar', 'hand')));
  const t = table([{ hand: ['Lonely Sandbar'], battlefield: [...lands('Island', 2)] }, {}], { step: 'main1' });
  assert.ok(legalActions(t, 0).some(a => a.type === 'activate' && a.id === find(t, 'Lonely Sandbar', 'hand')), 'without Stabilizer it can cycle');
  let u = table([{ battlefield: ['Primitive Etchings'], library: ['Grizzly Bears', 'Forest', 'Island'] }, {}], { step: 'upkeep' });
  for (let i = 0; i < 10 && u.turn.step !== 'main1'; i++) u = u.decision ? answerDefault(u) : pass(u);
  assert.deepEqual(u.players[0].hand.map(id => ch(u, u.objs[id]).name).sort(), ['Forest', 'Grizzly Bears']);
});

test('PlayerCountRemembered$Valid: Pox makes each player sacrifice a third of their creatures, rounded up', () => {
  let s = table([{ hand: ['Pox'], battlefield: [...lands('Swamp', 3), 'Grizzly Bears', 'Hill Giant', 'Memnite', 'Ornithopter'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Pox', 'hand') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const creatures = q => s.battlefield.filter(id => s.objs[id].ctrl === q && ch(s, s.objs[id]).types.includes('Creature')).length;
  assert.deepEqual([creatures(0), creatures(1), s.players[0].life, s.players[1].life], [2, 0, 26, 26]);
});

test('state trigger with ResolvingCheck: Hidden Predators becomes a 4/4 Beast once an opponent controls a creature with power 4 or greater', () => {
  const run = opp => {
    let s = table([{ battlefield: ['Hidden Predators'] }, { battlefield: [opp] }], { step: 'main1' });
    for (let i = 0; i < 6 && s.turn.step === 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
    const c = ch(s, s.objs[find(s, 'Hidden Predators')]);
    return [c.types.includes('Creature'), c.p];
  };
  assert.deepEqual([run('Hill Giant'), run('Craw Wurm')], [[false, null], [true, 4]]);
});

test('cost ExileFromStack: Nivmagus Elemental exiles your instant spell from the stack for two +1/+1 counters', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Nivmagus Elemental', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  while (s.decision) s = answerDefault(s);
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Nivmagus Elemental'));
  assert.ok(ab);
  s = act(s, 0, ab);
  while (s.decision) s = answerDefault(s);
  s = drain(s);
  assert.deepEqual([s.objs[find(s, 'Nivmagus Elemental')].counters?.P1P1, s.players[1].life, s.exile.map(id => ch(s, s.objs[id]).name)], [2, 40, ['Lightning Bolt']]);
});

test('cost ExileFromStack<1/Card.Self> in an unless cost: Dragon\'s Approach exiles itself and four from the graveyard to fetch a Dragon', () => {
  let s = table([{ hand: ["Dragon's Approach"], graveyard: Array(4).fill("Dragon's Approach"), library: ['Shivan Dragon', 'Forest'], battlefield: [...lands('Mountain', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Dragon's Approach", 'hand') });
  for (let i = 0; i < 12 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const names = z => z.map(id => ch(s, s.objs[id]).name);
  assert.deepEqual([names(s.exile).length, s.players[0].graveyard.length, s.battlefield.some(id => ch(s, s.objs[id]).name === 'Shivan Dragon'), s.players[1].life], [5, 0, true, 37]);
});

test('ChangeCombatants Attacking$ <players>: Capricopian is moved by the attacked player to another opponent of its controller', () => {
  let s = table([{ battlefield: ['Capricopian'] }, { battlefield: ['Forest', 'Forest'] }, {}], { step: 'main1' });
  const cap = find(s, 'Capricopian');
  s.objs[cap].counters = { P1P1: 2 };
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: cap, target: 'p1' }]);
  while (s.decision) s = answerDefault(s);
  s = pass(s);
  const ab = legalActions(s, 1).find(a => a.type === 'activate' && a.id === cap);
  assert.ok(ab, 'the attacked player may pay {2}');
  s = act(s, 1, ab);
  while (s.decision) s = answerDefault(s);
  for (let i = 0; i < 6 && s.stack.length; i++) s = s.decision?.ask.kind === 'choose' ? answer(s, ['p2']) : s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.combat.attackers[cap].target, s.objs[cap].counters.P1P1], ['p2', 3]);
});

test('turn counts: LeftBattlefieldThisTurn, CountersRemovedThisTurn (paid energy), PlayerCountOpponents$HighestCardsDrawn', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  const sa = { ctrl: 0, svars: {}, src: null };
  assert.equal(amount(s, sa, 'Count$LeftBattlefieldThisTurn Creature.YouCtrl'), 1);
  assert.equal(amount(s, { ...sa, ctrl: 1 }, 'Count$LeftBattlefieldThisTurn Creature.YouCtrl'), 0);
  s.players[0].counters = { ENERGY: 5 };
  thisTurn(s).countersRemoved = [['p0', 'ENERGY', 3]];
  assert.equal(amount(s, sa, 'Count$CountersRemovedThisTurn ENERGY You'), 3);
  s.players[1].drawn = 2;
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HighestCardsDrawn'), 2);
});

test('small properties: IsCorrupted, equalPT, Count$CardNumColors, Remembered$GreatestCardManaCost, TargetedPlayer$ValidGraveyard', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Kitchen Finks'] }, { graveyard: ['Grizzly Bears', 'Shivan Dragon', 'Forest'] }], { step: 'main1' });
  s.players[1].poison = 3;
  const sa = { ctrl: 0, svars: {}, src: find(s, 'Kitchen Finks'), remembered: [find(s, 'Hill Giant'), find(s, 'Llanowar Elves')], targetsFor: () => ['p1'] };
  assert.deepEqual([valid(s, 'p1', 'Opponent.IsCorrupted', sa), valid(s, 'p0', 'Player.IsCorrupted', sa)], [true, false]);
  assert.deepEqual(['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'].map(n => valid(s, find(s, n), 'Creature.equalPT', sa)), [true, true, true]);
  assert.equal(valid(s, find(s, 'Kitchen Finks'), 'Creature.equalPT', sa), false);
  assert.deepEqual([amount(s, sa, 'Count$CardNumColors'), amount(s, sa, 'Remembered$GreatestCardManaCost'), amount(s, sa, 'TargetedPlayer$ValidGraveyard Creature.YouOwn')], [2, 4, 2]);
});

test('references SourceController and EnchantedPlayer; condition Monarch (Dawnglade Regent gives hexproof while you are the monarch)', () => {
  let s = table([{ battlefield: ['Curse of Thirst', 'Dawnglade Regent', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const curse = find(s, 'Curse of Thirst');
  s.objs[curse].attachedTo = 'p1';
  const sa = { ctrl: 0, svars: {}, src: curse };
  assert.deepEqual([defined(s, sa, 'EnchantedPlayer'), defined(s, sa, 'SourceController')], [['p1'], ['p0']]);
  const bears = () => ch(s, s.objs[find(s, 'Grizzly Bears')]).keywords.includes('Hexproof');
  assert.equal(bears(), false);
  s.players[0].monarch = true;
  assert.equal(bears(), true);
});

test('Gravestorm (702.69a): Bitter Ordeal is copied once for each permanent put into a graveyard from the battlefield this turn', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Shock', 'Bitter Ordeal'], battlefield: [...lands('Mountain', 2), ...lands('Swamp', 3)] }, { battlefield: ['Grizzly Bears', 'Llanowar Elves'], library: Array(8).fill('Forest') }], { step: 'main1' });
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') }), [find(s, 'Grizzly Bears')]));
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Shock', 'hand') }), [find(s, 'Llanowar Elves')]));
  s = act(s, 0, { type: 'cast', id: find(s, 'Bitter Ordeal', 'hand') });
  for (let i = 0; i < 40 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.exile.filter(id => s.objs[id].owner === 1).length, 3, 'the spell and two copies');
});

test('MostProminentColor <color>: Goham Djinn gets -2/-2 while black is the most common color among all permanents (or tied)', () => {
  const run = bf => { const s = table([{ battlefield: ['Goham Djinn', ...bf] }, {}], { step: 'main1' }); return ch(s, s.objs[find(s, 'Goham Djinn')]).p; };
  assert.deepEqual([run(['Grizzly Bears', 'Llanowar Elves']), run(['Grizzly Bears', 'Drudge Skeletons', 'Drudge Skeletons'])], [5, 3]);
});

test('Sacrifice StrictAmount: Giant Opportunity sacrifices two Foods for a 7/7 only when there are two; with one Food it makes three Foods', () => {
  const run = foods => {
    let s = table([{ hand: ['Giant Opportunity'], battlefield: [...lands('Forest', 3)] }, {}], { step: 'main1' });
    for (let i = 0; i < foods; i++) createToken(s, '@c_a_food_sac', 0);
    s = act(s, 0, { type: 'cast', id: find(s, 'Giant Opportunity', 'hand') });
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    const n = name => s.battlefield.filter(id => ch(s, s.objs[id]).name === name).length;
    return [n('Food'), n('Giant')];
  };
  assert.deepEqual([run(1), run(2)], [[4, 0], [0, 1]]);
});

test('ForgetOtherRemembered: Primal Surge keeps putting permanent cards onto the battlefield until a nonpermanent is exiled', () => {
  let s = table([{ hand: ['Primal Surge'], battlefield: [...lands('Forest', 10)], library: ['Grizzly Bears', 'Llanowar Elves', 'Lightning Bolt', 'Hill Giant'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Primal Surge', 'hand') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const on = n => s.battlefield.some(id => ch(s, s.objs[id]).name === n);
  assert.deepEqual([on('Grizzly Bears'), on('Llanowar Elves'), on('Hill Giant'), s.exile.map(id => ch(s, s.objs[id]).name)], [true, true, false, ['Lightning Bolt']]);
});

test('Duration UntilUnattached: Blade of Shared Souls makes the equipped creature a copy only while it stays attached', () => {
  let s = table([{ battlefield: ['Blade of Shared Souls', 'Grizzly Bears', 'Hill Giant', ...lands('Island', 2)] }, {}], { step: 'main1' });
  const blade = find(s, 'Blade of Shared Souls'), bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  const equip = legalActions(s, 0).find(a => a.type === 'activate' && a.id === blade);
  s = act(s, 0, equip);
  s = answer(s, [bears]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'targets' || s.decision.ask.kind === 'choose' ? answer(s, [giant]) : answerDefault(s)) : passRound(s);
  const name = () => ch(s, s.objs[bears]).name;
  assert.equal(name(), 'Hill Giant');
  s.objs[blade].attachedTo = null;
  s = act(s, 0, { type: 'pass' });
  assert.equal(name(), 'Grizzly Bears');
});

test('TargetedController$Counters: counts the poison counters of the targeted creature\'s controller', () => {
  const s = table([{}, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s.players[1].poison = 4;
  const sa = { ctrl: 0, svars: {}, src: null, targets: { root: [find(s, 'Grizzly Bears')] }, cur: 'root', targetsFor: () => [find(s, 'Grizzly Bears')] };
  assert.equal(amount(s, sa, 'TargetedController$Counters.Poison'), 4);
});

test('small card properties: totalPT, SharesCMCWith, DoubleFaced, Transformed, AllColors', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Delver of Secrets', 'Llanowar Elves'] }, {}], { step: 'main1' });
  const [bears, giant, delver, elves] = ['Grizzly Bears', 'Hill Giant', 'Delver of Secrets', 'Llanowar Elves'].map(n => find(s, n));
  const sa = { ctrl: 0, svars: {}, src: elves };
  const v = (id, x) => valid(s, id, x, sa);
  assert.deepEqual([v(bears, 'Creature.totalPT_LE4'), v(giant, 'Creature.totalPT_LE4'), v(bears, 'Card.SharesCMCWith Self'), v(elves, 'Card.SharesCMCWith Self')], [true, false, false, true]);
  assert.deepEqual([v(delver, 'Card.DoubleFaced'), v(bears, 'Card.DoubleFaced'), v(delver, 'Permanent.Transformed')], [true, false, false]);
  s.objs[delver].face = 1;
  assert.deepEqual([v(delver, 'Permanent.Transformed'), v(bears, 'Card.AllColors')], [true, false]);
});

test('conditions: Timely Reinforcements (ConditionLifeTotal, ConditionLifeAmount), Fateful hour, extra turn; Targeted$CardSumPT', () => {
  let s = table([{ hand: ['Timely Reinforcements'], battlefield: [...lands('Plains', 3)] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  s.players[1].life = 50;
  s = act(s, 0, { type: 'cast', id: find(s, 'Timely Reinforcements', 'hand') });
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual([s.players[0].life, s.battlefield.filter(id => s.objs[id].ctrl === 0 && ch(s, s.objs[id]).name === 'Soldier').length], [46, 3], '6 life and three Soldiers: they have more life and more creatures');
  const sa = { ctrl: 0, svars: {}, src: null, remembered: [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')], targetsFor: () => [find(s, 'Hill Giant')] };
  assert.equal(amount(s, sa, 'Targeted$CardSumPT'), 6);
  s.players[0].life = 5;
  assert.deepEqual([conditionsHold(s, sa, { Condition: 'FatefulHour' }), conditionsHold(s, sa, { Condition: 'ExtraTurn' })], [true, false]);
  s.turn.base = 1;
  assert.equal(conditionsHold(s, sa, { Condition: 'ExtraTurn' }), true);
});

test('Sacrifice SacEachValid (Structural Collapse: an artifact and a land, two different permanents) and Destroy (Imperial Edict)', () => {
  let s = table([{ hand: ['Structural Collapse', 'Imperial Edict'], battlefield: [...lands('Mountain', 6), ...lands('Swamp', 2)] }, { battlefield: ['Ornithopter', 'Forest', 'Island', 'Drudge Skeletons'] }], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Structural Collapse', 'hand') }), ['p1']);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const names = () => s.battlefield.filter(id => s.objs[id].ctrl === 1).map(id => ch(s, s.objs[id]).name).sort();
  assert.equal(names().length, 2, 'Ornithopter and one land are gone');
  assert.ok(!names().includes('Ornithopter'));
  s = act(s, 0, { type: 'cast', id: find(s, 'Imperial Edict', 'hand') });
  if (s.decision?.ask.kind === 'targets') s = answer(s, ['p1']);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.ok(!names().includes('Drudge Skeletons'), 'destroyed, not sacrificed');
  assert.ok(s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Drudge Skeletons'));
});

test('TargetsAtRandom: Goblin Test Pilot deals 2 damage to a creature or player chosen at random by the game, not by a player', () => {
  let s = table([{ battlefield: ['Goblin Test Pilot', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const pilot = find(s, 'Goblin Test Pilot');
  s.objs[pilot].sick = false;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === pilot));
  assert.notEqual(s.decision?.ask.kind, 'choose', 'no target question');
  const so = s.objs[s.stack.at(-1)];
  assert.equal(Object.values(so.targets).flat().length, 1);
});

test('Counter DestinationChoice (Hinder: bottom of the library) and ProtectionAll ValidPlayers (Faith\'s Shield at 5 life: you gain protection from a color)', () => {
  let s = table([{ hand: ['Hinder'], battlefield: [...lands('Island', 3)] }, { hand: ['Grizzly Bears'], battlefield: [...lands('Forest', 2)], library: ['Forest', 'Forest'] }], { step: 'main1', active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Grizzly Bears', 'hand') });
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Hinder', 'hand') });
  if (s.decision?.ask.kind === 'choose') s = answer(s, [s.stack[0]]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(ch(s, s.objs[s.players[1].library.at(-1)]).name, 'Grizzly Bears');
  let t = table([{ hand: ['Faith\'s Shield'], battlefield: ['Plains'] }, {}], { step: 'main1' });
  t.players[0].life = 5;
  t = act(t, 0, { type: 'cast', id: find(t, 'Faith\'s Shield', 'hand') });
  for (let i = 0; i < 10 && (t.stack.length || t.decision); i++) t = t.decision ? answerDefault(t) : passRound(t);
  assert.ok(playerKeywords(t, 0).some(k => /^Protection from /.test(k)));
});

test('fuzz 114: Stabilizer stops cycling ("CantBeActivated ValidSA Activated.Cycling" threw)', () => {
  const s = table([{ hand: ['Lonely Sandbar'], battlefield: ['Stabilizer', ...lands('Island', 2)] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Lonely Sandbar', 'hand')));
});

test('Banding (702.22): Benalish Hero bands with Grizzly Bears; Hill Giant blocking the Bears blocks both, and the active player divides its damage', () => {
  let s = table([{ battlefield: ['Benalish Hero', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const [hero, bears, giant] = ['Benalish Hero', 'Grizzly Bears', 'Hill Giant'].map(n => find(s, n));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: hero, target: 'p1' }, { id: bears, target: 'p1' }]);
  assert.equal(s.decision?.ask.kind, 'choose', 'band question');
  s = answer(s, [bears]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: giant, attacker: bears }]);
  assert.deepEqual([s.combat.attackers[hero].blocked, s.combat.attackers[hero].blockers], [true, [giant]], '702.22h');
  while (s.decision?.ask.kind !== 'damage') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.decision.ask.seat, 0, '702.22k: the active player divides the blocker\'s damage');
  s = answer(s, { [hero]: 3 });
  for (let i = 0; i < 6 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const on = n => s.battlefield.some(id => ch(s, s.objs[id]).name === n);
  assert.deepEqual([on('Benalish Hero'), on('Grizzly Bears'), on('Hill Giant')], [false, true, false]);
});

test('attackersBandedWith: Icatian Skirmishers give the creatures banded with it first strike', () => {
  let s = table([{ battlefield: ['Icatian Skirmishers', 'Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main1' });
  const [ic, bears, elves] = ['Icatian Skirmishers', 'Grizzly Bears', 'Llanowar Elves'].map(n => find(s, n));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(answer(s, [{ id: ic, target: 'p1' }, { id: bears, target: 'p1' }, { id: elves, target: 'p1' }]), [bears]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const fs = id => ch(s, s.objs[id]).keywords.includes('First Strike');
  assert.deepEqual([fs(bears), fs(elves)], [true, false]);
});

test('Beam me up (702.196a): Energize is cast from the graveyard for {3}{U} and returning a creature you control; then it is exiled', () => {
  let s = table([{ graveyard: ['Energize'], battlefield: ['Llanowar Elves', ...lands('Island', 4)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Beam me up');
  assert.ok(cast);
  s = act(s, 0, cast);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const where = n => Object.values(s.objs).filter(o => ch(s, o).name === n).map(o => o.zone);
  assert.deepEqual([where('Llanowar Elves'), where('Hill Giant'), where('Energize')], [['hand'], ['hand'], ['exile']]);
});

test('AttachedToPlayer (Accursed Witch returns transformed, attached to the opponent); mana "can\'t be spent to cast spells from your hand"', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Accursed Witch', 'Mountain'] }, {}], { step: 'main1' });
  const witch = find(s, 'Accursed Witch');
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') }), [witch]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const curse = s.battlefield.find(id => s.objs[id].owner === 0 && s.objs[id].face === 1);
  assert.ok(curse != null, 'back on the battlefield transformed');
  assert.equal(s.objs[curse].attachedTo, 'p1');
  const t = table([{ hand: ['Grizzly Bears'], graveyard: ['Llanowar Elves'] }, {}], { step: 'main1' });
  const r = { valid: 'CantCastSpellFromHand', src: find(t, 'Llanowar Elves', 'graveyard') };
  assert.deepEqual([restrictionOk(t, 0, r, { spell: find(t, 'Grizzly Bears', 'hand') }), restrictionOk(t, 0, r, { spell: find(t, 'Llanowar Elves', 'graveyard') }), restrictionOk(t, 0, r, { src: find(t, 'Llanowar Elves', 'graveyard') })], [false, true, true]);
});

test('More Than Meets the Eye (702.162a) and Living metal (702.161a): Goldbug cast converted for {W}{U} is a Vehicle that is a creature during your turn only', () => {
  let s = table([{ hand: ['Goldbug, Humanity\'s Ally'], battlefield: ['Plains', 'Island'] }, {}], { step: 'main1' });
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'More Than Meets the Eye');
  assert.ok(cast);
  s = act(s, 0, cast);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const id = s.battlefield.find(x => s.objs[x].owner === 0 && ch(s, s.objs[x]).name === 'Goldbug, Scrappy Scout');
  assert.ok(id != null, 'entered converted');
  assert.equal(ch(s, s.objs[id]).types.includes('Creature'), true);
  s.turn.active = 1;
  assert.equal(ch(s, s.objs[id]).types.includes('Creature'), false);
});

test('Pump RandomKeyword: Blitzwing, Adaptive Assailant gains flying or indestructible at random at the beginning of combat', () => {
  let s = table([{ battlefield: ['Blitzwing, Cruel Tormentor'] }, {}], { step: 'main1' });
  const id = find(s, 'Blitzwing, Cruel Tormentor');
  s.objs[id].face = 1;
  for (let i = 0; i < 12 && s.turn.step !== 'declareAttackers' && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : passRound(s);
  const kws = ch(s, s.objs[id]).keywords.filter(k => k === 'Flying' || k === 'Indestructible');
  assert.equal(kws.length, 1);
});

test('Counter DestroyPermanent: Green Slime (flash) counters the Rod of Ruin ability and destroys the Rod', () => {
  let s = table([{ hand: ['Green Slime'], battlefield: [...lands('Forest', 3)] }, { battlefield: ['Rod of Ruin', ...lands('Mountain', 3)] }], { step: 'main1', active: 1 });
  const rod = find(s, 'Rod of Ruin');
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'activate' && a.id === rod));
  if (s.decision?.ask.kind === 'choose') s = answer(s, ['p0']);
  while (s.decision) s = answerDefault(s);
  s = pass(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Green Slime', 'hand') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].life, 40, 'the ability was countered');
  assert.ok(s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Rod of Ruin'));
});

test('Poisonous (702.70a): a Sliver with poisonous 1 from Virulent Sliver gives a poison counter with combat damage', () => {
  let s = table([{ battlefield: ['Virulent Sliver'] }, {}], { step: 'main1' });
  const id = find(s, 'Virulent Sliver');
  s.objs[id].sick = false;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id, target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[1].life, s.players[1].poison], [39, 1]);
});

test('ThisTargetedPlayer$: Rush of Dread makes the target opponent lose half their life, rounded up', () => {
  const s = table([{}, {}], { step: 'main1' });
  s.players[1].life = 7;
  const sa = { ctrl: 0, svars: {}, src: null, targets: { DBLoseLife: ['p1'] }, cur: 'DBLoseLife' };
  assert.equal(amount(s, sa, 'ThisTargetedPlayer$LifeTotal/HalfUp'), 4);
});

test('TimeTravel Amount$: The Tenth Doctor time travels three times (a permanent with 3 time counters loses all of them)', () => {
  let s = table([{ battlefield: ['The Tenth Doctor', 'Grizzly Bears', ...lands('Mountain', 7)] }, {}], { step: 'main1' });
  const doc = find(s, 'The Tenth Doctor'), bears = find(s, 'Grizzly Bears');
  s.objs[bears].counters = { TIME: 3 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === doc));
  let asked = 0;
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (/^Zeitreise/.test(s.decision.ask.prompt) ? (asked++, answer(s, [0])) : answerDefault(s)) : passRound(s);
  assert.deepEqual([asked, s.objs[bears].counters.TIME || 0], [3, 0]);
});

test('repl:Draw Prevent: with Possessed Portal, players skip their draws', () => {
  let s = table([{ battlefield: ['Possessed Portal', 'Forest', 'Forest'], library: ['Forest', 'Forest'] }, { library: ['Forest', 'Forest'] }], { step: 'main1', active: 1 });
  const before = s.players[0].hand.length;
  for (let i = 0; i < 30 && !(s.turn.active === 0 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, before);
});

test('CantSearchLibrary: with Mindlock Orb, Rampant Growth finds nothing (the search is not made)', () => {
  let s = table([{ hand: ['Rampant Growth'], battlefield: ['Mindlock Orb', ...lands('Forest', 2)], library: ['Forest', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Rampant Growth', 'hand') });
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual([s.players[0].library.length, s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Forest').length], [2, 2]);
});

test('CantBlockUnless Attacker$: Hipparion pays {1} only to block a creature with power 3 or greater', () => {
  const s = table([{ battlefield: ['Hill Giant', 'Grizzly Bears'] }, { battlefield: ['Hipparion'] }], { step: 'main1' });
  const [giant, bears, hip] = ['Hill Giant', 'Grizzly Bears', 'Hipparion'].map(n => find(s, n));
  assert.deepEqual([blockTaxes(s, hip, [giant]).length, blockTaxes(s, hip, [bears]).length], [1, 0]);
});

test('PutCounter EachExistingCounter: Skyship Plunderer gives the damaged player another poison counter and another energy counter', () => {
  let s = table([{ battlefield: ['Skyship Plunderer'] }, {}], { step: 'main1' });
  const id = find(s, 'Skyship Plunderer');
  s.objs[id].sick = false;
  s.players[1].poison = 2; s.players[1].counters = { ENERGY: 1 };
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id, target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? (s.decision.ask.kind === 'choose' && s.decision.ask.options.includes('p1') ? answer(s, ['p1']) : answerDefault(s)) : pass(s);
  assert.deepEqual([s.players[1].poison, s.players[1].counters.ENERGY], [3, 2]);
});

test('EndCombatPhase (725.2): Mandate of Peace during declare blockers ends combat, no combat damage, the spell is exiled, the game goes on in main 2', () => {
  let s = table([{ battlefield: ['Hill Giant'] }, { hand: ['Mandate of Peace'], battlefield: [...lands('Plains', 2)] }], { step: 'main1' });
  const giant = find(s, 'Hill Giant');
  s.objs[giant].sick = false;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: giant, target: 'p1' }]);
  for (let i = 0; i < 10 && s.turn.priority !== 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Mandate of Peace', 'hand') });
  for (let i = 0; i < 10 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.turn.step, s.players[1].life, s.combat], ['main2', 40, null]);
  assert.ok(s.exile.some(id => ch(s, s.objs[id]).name === 'Mandate of Peace'));
});

test('Bands with other (702.22c): Old Fogey bands with any number of other attacking Dinosaurs, not with other creatures', () => {
  let s = table([{ battlefield: ['Old Fogey', 'Ripjaw Raptor', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const [fogey, raptor, bears] = ['Old Fogey', 'Ripjaw Raptor', 'Grizzly Bears'].map(n => find(s, n));
  for (const id of [fogey, raptor, bears]) s.objs[id].sick = false;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: fogey, target: 'p1' }, { id: raptor, target: 'p1' }, { id: bears, target: 'p1' }]);
  while (s.decision && s.decision.ask.kind !== 'choose') s = answerDefault(s);
  assert.deepEqual(s.decision?.ask.options, [raptor]);
  s = answer(s, [raptor]);
  assert.deepEqual([s.combat.attackers[fogey].band, s.combat.attackers[raptor].band, s.combat.attackers[bears].band], [fogey, fogey, undefined]);
});

test("TwoPiles FaceDown$ One: Fortune's Favor shows the face-down pile only as a count; the chosen pile goes to hand", () => {
  let s = table([{ hand: ["Fortune's Favor"], battlefield: [...lands('Island', 4)], library: ['Forest', 'Mountain', 'Plains', 'Swamp', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Fortune's Favor", 'hand') });
  let labels;
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    if (s.decision?.ask.prompt === 'Stapel wählen') { labels = s.decision.ask.options.map(o => o.label); s = answer(s, [1]); continue; }
    s = s.decision ? answerDefault(s) : passRound(s);
  }
  assert.match(labels[0], /^1 verdeckte Karte/);
  assert.equal(s.players[0].hand.length, 3);
});

test('ChangeZone SameNameAsEach: Doubling Chant finds one Grizzly Bears per Grizzly Bears you control, nothing for other names', () => {
  let s = table([{ hand: ['Doubling Chant'], battlefield: ['Grizzly Bears', 'Hill Giant', ...lands('Forest', 6)], library: ['Grizzly Bears', 'Grizzly Bears', 'Llanowar Elves'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Doubling Chant', 'hand') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const names = s.battlefield.map(id => ch(s, s.objs[id]).name);
  assert.deepEqual([names.filter(n => n === 'Grizzly Bears').length, names.filter(n => n === 'Hill Giant').length, s.players[0].library.length], [2, 1, 2]);
});

test('ask: a player who has lost, or anyone after the game is over, is not asked (the default is taken)', async () => {
  const { ask } = await import('../web/core/ask.js');
  const s = table([{}, {}], { step: 'main1' });
  s.players[1].lost = true;
  assert.equal(ask(s, { seat: 1, kind: 'yesno', prompt: '?', default: false }), false);
  s.over = true;
  assert.equal(ask(s, { seat: 0, kind: 'yesno', prompt: '?', default: true }), true);
});

test('blockedValidThisTurn / blockedByValidThisTurn: Grizzly Bears was blocked by a Zombie; the Zombie blocked a green creature', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Gravedigger'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), zombie = find(s, 'Gravedigger');
  s.objs[bears].sick = false;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: zombie, attacker: bears }]);
  const sa = { ctrl: 0, src: bears };
  assert.deepEqual([valid(s, bears, 'Creature.blockedByValidThisTurn Zombie', sa), valid(s, zombie, 'Creature.blockedValidThisTurn Zombie', sa),
    valid(s, zombie, 'Creature.blockedValidThisTurn Creature.Green', sa), valid(s, zombie, 'Creature.blockedByValidThisTurn Creature', sa)], [true, false, true, false]);
});

test('Count$EachSpentToCast: Clay Champion counts {G}{G} pairs from the mana spent to cast it', () => {
  const s = table([{ battlefield: ['Clay Champion'] }, {}], { step: 'main1' });
  const id = find(s, 'Clay Champion');
  s.objs[id].spent = { G: 5, W: 1 };
  const sa = { ctrl: 0, src: id };
  assert.deepEqual([amount(s, sa, 'Count$EachSpentToCast.G/HalfDown'), amount(s, sa, 'Count$EachSpentToCast.W'), amount(s, sa, 'Count$EachSpentToCast.U')], [2, 1, 0]);
});

test('Panharmonicon ValidSource/ValidTarget/CombatDamage: with Felix Five-Boots, Ninja of the Deep Hours (combat damage to a player) triggers twice', () => {
  const drawn = felix => {
    let s = table([{ battlefield: [...(felix ? ['Felix Five-Boots'] : []), 'Ninja of the Deep Hours'], library: ['Forest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
    const ninja = find(s, 'Ninja of the Deep Hours');
    s.objs[ninja].sick = false;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: ninja, target: 'p1' }]);
    for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
    return s.players[0].hand.length;
  };
  assert.deepEqual([drawn(false), drawn(true)], [1, 2]);
});

test("FlipCoinDoubler: with Krark's Thumb, two coins are flipped and the player keeps one (asked when they differ); without it, never asked", () => {
  const run = (thumb, seed) => {
    let s = table([{ hand: ['Stitch in Time'], battlefield: [...(thumb ? ["Krark's Thumb"] : []), ...lands('Island', 2), 'Mountain'] }, {}], { step: 'main1', seed });
    s = act(s, 0, { type: 'cast', id: find(s, 'Stitch in Time', 'hand') });
    let asked = 0;
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? (/Münzen/.test(s.decision.ask.prompt) ? (asked++, answer(s, true)) : answerDefault(s)) : passRound(s);
    return asked;
  };
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.ok(seeds.some(x => run(true, x) === 1));
  assert.ok(seeds.every(x => run(false, x) === 0));
});

test('Player properties castSpellThisTurn / attackedWithCreaturesThisTurn (Angelic Arbiter)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Grizzly Bears', 'Mountain'] }, { battlefield: ['Angelic Arbiter'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s.objs[bears].sick = false;
  const sa = { ctrl: 1, src: find(s, 'Angelic Arbiter') };
  assert.deepEqual([valid(s, 'p0', 'Opponent.castSpellThisTurn', sa), valid(s, 'p0', 'Opponent.attackedWithCreaturesThisTurn', sa)], [false, false]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(valid(s, 'p0', 'Opponent.castSpellThisTurn', sa), true);
  assert.ok(cantAttack(s, bears, 'p1'), 'Angelic Arbiter: the caster can no longer attack');
});

test('SetCost RaiseTo (Trinisphere): Lightning Bolt costs three mana while Trinisphere is untapped', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Trinisphere', ...lands('Mountain', 2)] }, {}], { step: 'main1' });
  const bolt = find(s, 'Lightning Bolt', 'hand');
  assert.equal(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bolt), false);
  s.objs[find(s, 'Trinisphere')].tapped = true;
  assert.equal(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bolt), true);
});

test('SetCost RaiseTo (Trinisphere): with three Mountains, Lightning Bolt is cast and all three are tapped', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Trinisphere', ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  for (let i = 0; i < 5 && s.decision; i++) s = answerDefault(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Mountain' && s.objs[id].tapped).length, 3);
});

test('ExcessDamage (120.10): Toralf, God of Fury: Lightning Bolt on a 2/2 the opponent controls deals 1 excess damage, Toralf deals 1 to the opponent', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Toralf, God of Fury', 'Mountain'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  s = answer(s, [bears]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.target && s.decision.ask.options.includes('p1') ? answer(s, ['p1']) : answerDefault(s)) : passRound(s);
  assert.deepEqual([s.players[1].life, s.objs[bears]?.zone ?? 'gone'], [39, 'gone']);
});

test('ExcessDamageAll: Magmatic Galleon deals 5 to a 2/2 on entering (excess noncombat damage), a Treasure is created', () => {
  let s = table([{ hand: ['Magmatic Galleon'], battlefield: [...lands('Mountain', 5)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Magmatic Galleon', 'hand') });
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Treasure').length, 1);
});

test('WitherDamage (Everlasting Torment): Lightning Bolt puts three -1/-1 counters on Craw Wurm instead of marking damage', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Everlasting Torment', 'Mountain'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  const wurm = find(s, 'Craw Wurm');
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt', 'hand') });
  s = answer(s, [wurm]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual([s.objs[wurm].counters?.M1M1, s.objs[wurm].damage || 0], [3, 0]);
});

test('CanAttackIfHaste (Instill Energy) and withProtection (Akroma, Vision of Ixidor)', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Instill Energy', 'White Knight'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), knight = find(s, 'White Knight');
  s.objs[bears].since = s.players[0].lastTurn; // came under control this turn (state.js sick)
  assert.equal(canAttack(s, s.objs[bears]), false);
  s.objs[find(s, 'Instill Energy')].attachedTo = bears;
  assert.equal(canAttack(s, s.objs[bears]), true);
  assert.deepEqual([valid(s, knight, 'Creature.withProtection', { ctrl: 0 }), valid(s, bears, 'Creature.withProtection', { ctrl: 0 })], [true, false]);
});

test("Nested Valid with '~' (Orvar, the All-Form): a spell targeting another permanent you control", () => {
  const run = target => {
    let s = table([{ hand: ['Giant Growth'], battlefield: ['Orvar, the All-Form', 'Grizzly Bears', 'Forest'] }, {}], { step: 'main1' });
    const orvar = find(s, 'Orvar, the All-Form');
    s = act(s, 0, { type: 'cast', id: find(s, 'Giant Growth', 'hand') });
    s = answer(s, [find(s, target)]);
    while (s.decision) s = answerDefault(s);
    return s.stack.some(id => s.objs[id].ability && s.objs[id].src === orvar); // "whenever you cast an instant or sorcery spell, if it targets one or more other permanents you control"
  };
  assert.deepEqual([run('Grizzly Bears'), run('Orvar, the All-Form')], [true, false]);
});

test('MoveCounter RememberPut/NonZero (Goldberry, River-Daughter): move counters onto another permanent, then draw', () => {
  let s = table([{ battlefield: ['Goldberry, River-Daughter', 'Grizzly Bears', 'Island'], library: ['Forest', 'Forest'] }, {}], { step: 'main1' });
  const gold = find(s, 'Goldberry, River-Daughter'), bears = find(s, 'Grizzly Bears');
  s.objs[gold].counters = { P1P1: 2 };
  const ab = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === gold).find(a => /Move one or more/.test(a.label || a.text || '')) || legalActions(s, 0).filter(a => a.type === 'activate' && a.id === gold)[1];
  s = act(s, 0, ab);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.target ? answer(s, [bears]) : answerDefault(s)) : passRound(s);
  assert.deepEqual([s.objs[bears].counters?.P1P1, s.objs[gold].counters?.P1P1 || 0, s.players[0].hand.length], [2, 0, 1]);
});

test('PutCounter UpTo / MaxFromEffect (Clockwork Beast): X=5 with five +1/+0 counters puts only up to two more (at most seven)', () => {
  let s = table([{ battlefield: ['Clockwork Beast', ...lands('Plains', 5)] }, {}], { step: 'upkeep' });
  const beast = find(s, 'Clockwork Beast');
  s.objs[beast].counters = { P1P0: 5 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === beast));
  let max;
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'number' && /P1P0/.test(q.prompt)) { max = q.max; s = answer(s, q.max); continue; }
    s = q ? (q.kind === 'number' ? answer(s, 5) : answerDefault(s)) : passRound(s);
  }
  assert.deepEqual([max, s.objs[beast].counters.P1P0], [2, 7]);
});

test("AttackRequirement (War's Toll): if one creature attacks, all of that player's creatures must attack", () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant'] }, { battlefield: ["War's Toll"] }], { step: 'main1' });
  const [bears, giant] = ['Grizzly Bears', 'Hill Giant'].map(n => find(s, n));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: bears, target: 'p1' }]), /greifen alle an/);
  const ok = answer(s, [{ id: bears, target: 'p1' }, { id: giant, target: 'p1' }]);
  assert.deepEqual(Object.keys(ok.combat.attackers).map(Number).sort((a, b) => a - b), [bears, giant].sort((a, b) => a - b));
  assert.doesNotThrow(() => answer(s, []));
});

test("CantPayLife (Angel of Jubilation): Arid Mesa's ability (pay 1 life) can't be activated", () => {
  const s = table([{ battlefield: ['Angel of Jubilation', 'Arid Mesa'] }, {}], { step: 'main1' });
  const mesa = find(s, 'Arid Mesa');
  assert.equal(legalActions(s, 0).some(a => a.type === 'activate' && a.id === mesa), false);
  const t = table([{ battlefield: ['Arid Mesa'] }, {}], { step: 'main1' });
  assert.equal(legalActions(t, 0).some(a => a.type === 'activate' && a.id === find(t, 'Arid Mesa')), true);
});

test('AbilityResolves LastChapter (Tom Bombadil): when chapter III of History of Benalia resolves, Tom reveals until a Saga and puts it onto the battlefield', () => {
  let s = table([{ battlefield: ['Tom Bombadil', 'History of Benalia'], library: ['Forest', 'Plains', 'The Eldest Reborn', 'Island'] }, {}], { step: 'draw' });
  const hob = find(s, 'History of Benalia');
  s.objs[hob].counters = { LORE: 2 };
  for (let i = 0; i < 40 && !(s.turn.step === 'main1' && !s.stack.length && !s.decision && s.objs[hob] == null); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'The Eldest Reborn'), 'the revealed Saga enters');
});

test('AbilityResolves LastChapter: chapter I resolving does not trigger Tom Bombadil', () => {
  let s = table([{ battlefield: ['Tom Bombadil', 'History of Benalia'], library: ['Forest', 'Plains', 'The Eldest Reborn', 'Island'] }, {}], { step: 'draw' });
  for (let i = 0; i < 40 && !(s.turn.step === 'main1' && !s.stack.length && !s.decision); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.some(id => ch(s, s.objs[id]).name === 'The Eldest Reborn'), false);
});

test('Shield counters (122.1c): prevent damage and replace destruction by an effect, one counter for damage dealt at the same time', () => {
  const bolt = target => {
    let s = table([{ hand: [target], battlefield: ['Mountain', 'Swamp', 'Swamp'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
    const b = find(s, 'Grizzly Bears'); s.objs[b].counters = { SHIELD: 1 };
    s = act(s, 0, { type: 'cast', id: find(s, target, 'hand') }); if (s.decision?.ask.target) s = answer(s, [b]);
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    return [s.objs[b]?.zone, s.objs[b]?.counters?.SHIELD || 0, s.objs[b]?.damage || 0];
  };
  assert.deepEqual(bolt('Lightning Bolt'), ['battlefield', 0, 0]);
  assert.deepEqual(bolt('Murder'), ['battlefield', 0, 0]);
  // two blockers deal damage at the same time: all of it prevented, one counter removed
  let s = table([{ battlefield: ['Craw Wurm'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const wurm = find(s, 'Craw Wurm'), [bears, giant] = ['Grizzly Bears', 'Hill Giant'].map(n => find(s, n));
  s.objs[wurm].counters = { SHIELD: 2 };
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: wurm, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, attacker: wurm }, { id: giant, attacker: wurm }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.objs[wurm]?.zone, s.objs[wurm]?.counters.SHIELD, s.objs[wurm]?.damage || 0], ['battlefield', 1, 0]);
});

test('Elspeth Resplendent: +1 puts a +1/+1 counter and a chosen keyword counter (TypeList); -3 digs a permanent onto the battlefield with a shield counter (Dig WithCounters)', () => {
  let s = table([{ battlefield: ['Elspeth Resplendent', 'Grizzly Bears'], library: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Llanowar Elves'] }, {}], { step: 'main1' });
  const els = find(s, 'Elspeth Resplendent'), bears = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === els));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.target ? answer(s, [bears]) : s.decision.ask.prompt === 'Welche Marke?' ? answer(s, [1]) : answerDefault(s)) : passRound(s);
  assert.deepEqual([s.objs[bears].counters.P1P1, s.objs[bears].counters['First Strike']], [1, 1]);
  s = table([{ battlefield: ['Elspeth Resplendent'], library: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Llanowar Elves'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Elspeth Resplendent')].counters.LOYALTY = 9;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Elspeth Resplendent') && /Look at the top seven/.test(a.label)));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const found = s.battlefield.find(id => ch(s, s.objs[id]).name !== 'Elspeth Resplendent'); // the default pick (any permanent card with mana value 3 or less)
  assert.equal(s.objs[found]?.counters?.SHIELD, 1);
});

test('Hone counters (122.1j): an Equipment with two hone counters gives the equipped creature +2/+0', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Bonesplitter'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), eq = find(s, 'Bonesplitter');
  s.objs[eq].attachedTo = bears;
  s.objs[eq].counters = { HONE: 2 };
  assert.deepEqual([ch(s, s.objs[bears]).p, ch(s, s.objs[bears]).t], [2 + 2 + 2, 2]);
});

test('Emerge (702.119a): a mana creature to be sacrificed is not counted as a mana source (fuzz 121: Mockery of Nature, Transdimensional Bovine)', () => {
  const offered = lands => {
    const s = table([{ hand: ['Mockery of Nature'], battlefield: ['Transdimensional Bovine', ...lands] }, {}], { step: 'main1' });
    return legalActions(s, 0).some(a => a.type === 'cast' && a.alt === 'Emerge');
  };
  assert.equal(offered(['Forest', 'Forest', 'Forest', 'Plains']), false); // 7G - 3 = 4G: five mana, four lands (Bovine's two are gone)
  let s = table([{ hand: ['Mockery of Nature'], battlefield: ['Transdimensional Bovine', 'Forest', 'Forest', 'Forest', 'Forest', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Emerge'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Mockery of Nature'));
});

test('XColor (Crypt Rats): X of an activated ability can be paid only with black mana', () => {
  const s = table([{ battlefield: ['Crypt Rats', 'Swamp', 'Swamp', 'Mountain', 'Mountain'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  const rats = find(s, 'Crypt Rats');
  let t = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === rats));
  assert.equal(t.decision.ask.kind, 'number');
  assert.equal(t.decision.ask.max, 2); // two Swamps; the Mountains don't count
  t = answer(t, 2);
  for (let i = 0; i < 20 && (t.stack.length || t.decision); i++) t = t.decision ? answerDefault(t) : passRound(t);
  assert.deepEqual([t.players[0].life, t.players[1].life, t.objs[find(s, 'Craw Wurm')].damage], [38, 38, 2]);
  assert.equal(['Mountain', 'Mountain'].every((n, i) => !t.objs[s.battlefield.filter(id => ch(s, s.objs[id]).name === n)[i]].tapped), true);
});

test('Liesa, Shroud of Dusk: instead of {2} of commander tax for each previous cast from the command zone, pay 2 life (valid:wasCastFromCommand)', () => {
  let s = table([{ battlefield: ['Plains', 'Plains', 'Swamp', 'Swamp', 'Swamp'], commander: 'Liesa, Shroud of Dusk' }, {}], { step: 'main1' });
  const liesa = s.command.find(id => s.objs[id].owner === 0);
  s.cards[s.objs[liesa].card].tax = 1; // cast once before: {2} more, paid as 2 life
  const a = legalActions(s, 0).find(x => x.type === 'cast' && x.id === liesa);
  assert.ok(a, 'castable with five lands');
  s = act(s, 0, a);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].life, 38);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Liesa, Shroud of Dusk'));
});

test('601.2f: cost statics read the spell as cast (Savvy Trader: "spells you cast from anywhere other than your hand cost {1} less" does not reduce a spell from hand)', () => {
  const s = table([{ hand: ['Hill Giant'], battlefield: ['Savvy Trader', 'Mountain', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  assert.equal(legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Hill Giant', 'hand')), false); // {3}{R} from hand: four mana, three lands
});

test('trig:PayLife (119.4, Font of Agonies): paying life for a cost or Phyrexian mana puts that many blood counters, losing life does not', () => {
  let s = table([{ hand: ['Gitaxian Probe', 'Sign in Blood'], battlefield: ['Font of Agonies', "Arguel's Blood Fast", 'Swamp', 'Swamp', 'Swamp', 'Swamp'], library: ['Forest', 'Forest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  const font = find(s, 'Font of Agonies');
  const settle = () => { for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s); };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, "Arguel's Blood Fast")));
  settle();
  assert.equal(s.objs[font].counters?.BLOOD, 2);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Gitaxian Probe', 'hand')));
  settle();
  assert.equal(s.objs[font].counters?.BLOOD, 4);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Sign in Blood', 'hand'))); // "target player draws two cards and loses 2 life": not paid
  settle();
  assert.equal(s.objs[font].counters?.BLOOD, 4);
});

test('AffectedX cost statics count from the spell: Cemetery Prowler (types shared with its exiled cards), Locket of Yesterdays (cards with the same name)', () => {
  let s = table([{ hand: ['Hill Giant', 'Lightning Bolt'], battlefield: ['Cemetery Prowler', 'Mountain', 'Mountain', 'Mountain'] }, { graveyard: ['Grizzly Bears'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears', 'graveyard');
  s.objs[bears].zone = 'exile'; s.players[1].graveyard = []; s.exile.push(bears); s.objs[bears].exiledWith = find(s, 'Cemetery Prowler');
  const castable = (t, n) => legalActions(t, 0).some(a => a.type === 'cast' && a.id === find(t, n, 'hand'));
  assert.equal(castable(s, 'Hill Giant'), true); // a creature like the exiled Bears: {3}{R} - 1 with three lands
  let l = table([{ hand: ['Hill Giant'], battlefield: ['Locket of Yesterdays', 'Mountain', 'Mountain'], graveyard: ['Hill Giant', 'Hill Giant'] }, {}], { step: 'main1' });
  assert.equal(castable(l, 'Hill Giant'), true); // {1} less for each card named Hill Giant in your graveyard
});

test('count:LastTurnEntered (Ephara, God of the Polis): at the next upkeep, draw if another creature entered under your control last turn', () => {
  const run = cast => {
    let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Ephara, God of the Polis', 'Forest', 'Forest'], library: ['Island', 'Island', 'Island'] }, { library: ['Island', 'Island'] }], { step: 'main1' });
    if (cast) { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Grizzly Bears', 'hand'))); for (let i = 0; i < 10 && s.stack.length; i++) s = passRound(s); }
    const n = s.players[0].hand.length;
    for (let i = 0; i < 80 && !(s.turn.active === 1 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[0].hand.length - n;
  };
  assert.deepEqual([run(true), run(false)], [1, 0]);
});

test('trig:BecomesCrewed (702.122e): Mobilizer Mech becomes crewed when its crew ability resolves; another Vehicle becomes an artifact creature', () => {
  let s = table([{ battlefield: ['Mobilizer Mech', 'Smuggler\'s Copter', 'Hill Giant'] }, {}], { step: 'main1' });
  const mech = find(s, 'Mobilizer Mech'), copter = find(s, "Smuggler's Copter");
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === mech));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.target ? answer(s, [copter]) : answerDefault(s)) : passRound(s);
  assert.deepEqual([ch(s, s.objs[mech]).types.includes('Creature'), ch(s, s.objs[copter]).types.includes('Creature')], [true, true]);
});

test('static:SurveilNum (Enhanced Surveillance): surveil 1 looks at three cards', () => {
  let s = table([{ hand: ['Consider'], battlefield: ['Enhanced Surveillance', 'Island'], library: ['Forest', 'Plains', 'Swamp', 'Mountain', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Consider', 'hand')));
  for (let i = 0; i < 10 && !s.decision; i++) s = passRound(s);
  assert.equal(s.decision.ask.options.length, 3);
});

test('The Tarrasque: whenever it attacks, it fights target creature defending player controls', () => {
  let s = table([{ battlefield: ['The Tarrasque'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const t = find(s, 'The Tarrasque'), bears = find(s, 'Grizzly Bears');
  s.objs[t].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: t, target: 'p1' }]);
  for (let i = 0; i < 20 && s.objs[bears]?.zone === 'battlefield'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.notEqual(s.objs[bears]?.zone, 'battlefield');
});

test('Mana with ValidTgts$ Player and Chooser$ You (Radiant Lotus): the target player adds the mana, you choose its color', () => {
  let s = table([{ battlefield: ['Radiant Lotus', 'Sol Ring'] }, {}], { step: 'main1' });
  const lotus = find(s, 'Radiant Lotus');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === lotus));
  let chooser = null;
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    if (s.decision?.ask.target) s = answer(s, ['p1']);
    else if (s.decision?.ask.prompt === 'Welches Mana?') { chooser = s.decision.seat; s = answer(s, [s.decision.ask.options.findIndex(o => o.label.startsWith('{G}'))]); }
    else if (s.decision?.ask.kind === 'number') s = answer(s, 1);
    else s = s.decision ? answerDefault(s) : passRound(s);
  }
  assert.deepEqual([chooser, s.players[1].pool.G, s.players[0].pool.G], [0, 3, 0]);
});

test('Shadow the Hedgehog: a spell you cast with mana from an artifact has split second (valid:ManaFromArtifact)', () => {
  const run = lands => {
    let s = table([{ hand: ['Hill Giant'], battlefield: ['Shadow the Hedgehog', ...lands] }, {}], { step: 'main1' });
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Hill Giant', 'hand')));
    while (s.decision) s = answerDefault(s);
    return ch(s, s.objs[s.stack.at(-1)]).keywords.includes('Split second');
  };
  assert.deepEqual([run(['Sol Ring', 'Mountain', 'Mountain']), run(['Mountain', 'Mountain', 'Mountain', 'Mountain'])], [true, false]);
});

test('Great Unclean One: at your end step each opponent loses 2 life, then a Plaguebearer token for each opponent with less life than you (lifeLTCount$)', () => {
  let s = table([{ battlefield: ['Great Unclean One'] }, {}, {}], { step: 'main2' });
  s.players[2].life = 50;
  for (let i = 0; i < 30 && s.turn.step !== 'cleanup' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[1].life, s.players[2].life], [38, 48]);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 1);
});

test('count:SearchedLibrary (Archive Trap): free once an opponent searched their library this turn', () => {
  let s = table([{ hand: ['Archive Trap'] }, { hand: ['Evolving Wilds'], library: ['Forest', 'Island', 'Plains'] }], { step: 'main1' });
  const offered = () => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, 'Archive Trap', 'hand'));
  assert.equal(offered(), false);
  s.turn.active = 1; s.turn.priority = 1;
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'play'));
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'activate'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  s.turn.active = 0; s.turn.priority = 0;
  assert.equal(offered(), true);
});

test("count:Initiative (Sarevok's Tome): {C}, or {C}{C} with the initiative", () => {
  const s = table([{ battlefield: ["Sarevok's Tome"] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, "Sarevok's Tome"), svars: { X: 'Count$Initiative.2.1' } };
  const before = amount(s, sa, 'X');
  s.players[0].initiative = true;
  assert.deepEqual([before, amount(s, sa, 'X')], [1, 2]);
});

test('repl:CreateToken PlayerTurn$ (Esix, Fractal Bloom): the first token you create on your turn may be a copy of another creature you control, not on an opponent\'s turn', () => {
  const run = active => {
    let s = table([{ hand: ['Raise the Alarm'], battlefield: ['Esix, Fractal Bloom', 'Hill Giant', 'Plains', 'Plains'] }, {}], { step: 'main1', active });
    s.turn.priority = 0;
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Raise the Alarm', 'hand')));
    for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : passRound(s);
    return s.battlefield.filter(id => s.objs[id].token).map(id => ch(s, s.objs[id]).name).sort();
  };
  assert.deepEqual(run(0), ['Hill Giant', 'Hill Giant']);
  assert.deepEqual(run(1), ['Soldier', 'Soldier']);
});

test('Neverwinter Hydra: as it enters, roll X d6; it enters with that many +1/+1 counters (RollDice ETB$)', () => {
  let s = table([{ hand: ['Neverwinter Hydra'], battlefield: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Neverwinter Hydra', 'hand')));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'number' ? answer(s, 2) : answerDefault(s)) : passRound(s);
  const h = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Neverwinter Hydra');
  const n = s.objs[h].counters.P1P1;
  assert.ok(n >= 2 && n <= 12, `${n} counters`);
});

test('repl:GameLoss ValidLoseReason$ LifeReachedZero (Transcendence): no loss for 0 life, but still for drawing from an empty library', () => {
  let s = table([{ battlefield: ['Transcendence'] }, {}, {}], { step: 'main1' }); // three players: the game goes on after a loss
  s.players[0].life = 0;
  s = passRound(s);
  assert.equal(s.players[0].lost, false);
  s.players[0].drewEmpty = true; s.players[0].life = 5;
  s = passRound(s);
  assert.equal(s.players[0].lost, true);
});

test('fuzz 124: Inquisitor Eisenhorn, the first drawn card already discarded by the same effect: no error (Faithless Looting)', () => {
  let s = table([{ hand: ['Faithless Looting'], battlefield: ['Inquisitor Eisenhorn', 'Mountain'], library: ['Lightning Bolt', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Faithless Looting', 'hand')));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.ok(!s.log.some(l => l.startsWith('Nicht automatisch')), s.log.filter(l => l.startsWith('Nicht automatisch')).join('; '));
});

test('TargetsWithDifferentNames (Behold the Sinister Six!): two cards with the same name are refused as targets', () => {
  let s = table([{ hand: ['Behold the Sinister Six!'], battlefield: ['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp'], graveyard: ['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'] }, {}], { step: 'main1' });
  const gy = s.players[0].graveyard;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Behold the Sinister Six!', 'hand')));
  assert.throws(() => answer(s, [gy[0], gy[1]]), /verschiedene Namen/);
  s = answer(s, [gy[0], gy[2]]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.battlefield.map(id => ch(s, s.objs[id]).name).filter(n => n !== 'Swamp').sort(), ['Grizzly Bears', 'Hill Giant']);
});

test('Sauron, the Necromancer: the attacking Wraith copy is exiled at the end step unless Sauron is your Ring-bearer (AtEOTCondition$)', () => {
  const run = ring => {
    let s = table([{ battlefield: ['Sauron, the Necromancer'], graveyard: ['Hill Giant'] }, {}], { step: 'main1' });
    const sauron = find(s, 'Sauron, the Necromancer');
    s.objs[sauron].since = -1;
    if (ring) s.players[0].ringBearer = sauron;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: sauron, target: 'p1' }]);
    for (let i = 0; i < 60 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token).length;
  };
  assert.deepEqual([run(false), run(true)], [0, 1]);
});

test('Ravenloft Adventurer: attacking after a completed dungeon, the defending player loses 1 life per card they own in exile with a hit counter (TriggeredDefendingPlayer$ValidExile)', () => {
  let s = table([{ battlefield: ['Ravenloft Adventurer'] }, { graveyard: ['Grizzly Bears', 'Hill Giant', 'Forest'] }], { step: 'main1' });
  const ra = find(s, 'Ravenloft Adventurer');
  s.objs[ra].since = -1;
  s.players[0].completed = ['Tomb of Annihilation'];
  for (const [i, id] of [...s.players[1].graveyard].entries()) { s.objs[id].zone = 'exile'; s.exile.push(id); if (i < 2) s.objs[id].counters = { HIT: 1 }; }
  s.players[1].graveyard = [];
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: ra, target: 'p1' }]);
  for (let i = 0; i < 10 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 38);
});

test('trig:Evolved (Watchful Radstag): whenever it evolves, create a token copy of it', () => {
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Watchful Radstag', 'Mountain', 'Mountain', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Hill Giant', 'hand')));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Watchful Radstag').length, 2);
});

test('valid:withDevoid (Corrupted Crossroads)', () => {
  const s = table([{ battlefield: ['Corrupted Crossroads'], hand: ['Forerunner of Slaughter', 'Grizzly Bears'] }, {}], { step: 'main1' });
  assert.equal(valid(s, find(s, 'Forerunner of Slaughter', 'hand'), 'Card.withDevoid', { ctrl: 0, svars: {} }), true);
  assert.equal(valid(s, find(s, 'Grizzly Bears', 'hand'), 'Card.withDevoid', { ctrl: 0, svars: {} }), false);
});

test('Phase FirstCombat (Zariel\'s emblem): one additional combat after the first, not after each', () => {
  let s = table([{ battlefield: ['Zariel, Archduke of Avernus', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const z = find(s, 'Zariel, Archduke of Avernus');
  s.objs[z].counters.LOYALTY = 7;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === z && /emblem|Emblem/.test(a.label)) || legalActions(s, 0).filter(a => a.type === 'activate' && a.id === z).at(-1));
  for (let i = 0; i < 10 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
  for (let i = 0; i < 200 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.turn.active, 1, 'the turn ends');
});

test('player props wasDealtCombatDamageThisTurnBy <Valid> GE3 (Admiral Beckett Brass), wasAttackedThisTurnBy (Ramses)', () => {
  const s = table([{ battlefield: ['Admiral Beckett Brass', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main2' });
  const pir = s.battlefield.filter(id => s.objs[id].ctrl === 0), sa = { ctrl: 0, src: pir[0], svars: {} };
  const rec = thisTurn(s);
  rec.damage = [[pir[0], 'p1', true, 2]];
  assert.equal(valid(s, 'p1', 'Player.wasDealtCombatDamageThisTurnBy Creature.Pirate GE1', sa), true);
  assert.equal(valid(s, 'p1', 'Player.wasDealtCombatDamageThisTurnBy Creature.Pirate GE3', sa), false);
  rec.attacked = [[pir[1], 0, 1]];
  assert.equal(valid(s, 'p1', 'Player.wasAttackedThisTurnBy Creature.YouCtrl', sa), true);
  assert.equal(valid(s, 'p1', 'Player.wasAttackedThisTurnBy Pirate.YouCtrl', sa), false);
});

test('trig:SpellCopy and SpellCastOrCopy (Leonin Lightscribe, Magecraft): copying a spell triggers too (707.10)', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Twincast'], battlefield: ['Leonin Lightscribe', 'Island', 'Island', 'Mountain'] }, {}], { step: 'main1' });
  for (const n of ['Lightning Bolt', 'Twincast']) { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, n, 'hand'))); while (s.decision) s = answerDefault(s); }
  for (let i = 0; i < 30 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
  const c = ch(s, s.objs[find(s, 'Leonin Lightscribe')]);
  assert.equal(c.p - c.baseP, 3, 'Bolt, Twincast and the copy');
  assert.equal(s.players[1].life, 34);
});

test('PutCounter RandomType UniqueType (Crystalline Giant): ten combats give all ten kinds, never one twice', () => {
  let s = table([{ battlefield: ['Crystalline Giant'] }, {}], { step: 'main1' });
  const g = find(s, 'Crystalline Giant');
  for (let i = 0; i < 12; i++) {
    s.turn.step = 'main1';
    s = pass(s); s = pass(s); // to beginning of combat
    for (let j = 0; j < 10 && (s.stack.length || s.decision); j++) s = s.decision ? answerDefault(s) : passRound(s);
  }
  const c = s.objs[g].counters;
  assert.equal(Object.keys(c).filter(k => c[k] > 0).length, 10);
  assert.ok(Object.values(c).every(n => n <= 1));
});

test('cost:LifeTotalHalfUp, UnlessPayer$ Player (Temporal Extortion): the caster declines by default, an opponent who pays counters it', () => {
  const run = oppPays => {
    let s = table([{ hand: ['Temporal Extortion'], battlefield: ['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp'] }, {}], { step: 'main1' });
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
    for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.seat === 1 && s.decision.ask.kind === 'yesno' ? answer(s, oppPays) : answerDefault(s)) : passRound(s);
    return s;
  };
  let s = run(true);
  assert.deepEqual(s.players.map(p => p.life), [40, 20]);
  assert.equal((s.extraTurns || []).length, 0);
  s = run(false);
  assert.deepEqual(s.players.map(p => p.life), [40, 40]);
  assert.deepEqual(s.extraTurns, [0]);
});

test('count:TotalManaSpent Treasure (Forsworn Paladin): mana from a Treasure spent to activate this ability', () => {
  for (const viaTreasure of [false, true]) {
    let s = table([{ battlefield: ['Forsworn Paladin', 'Swamp', 'Swamp', 'Swamp', 'Swamp', ...(viaTreasure ? [] : ['Swamp'])] }, {}], { step: 'main1' });
    const pal = find(s, 'Forsworn Paladin');
    s.objs[pal].since = -1;
    for (const re of [/Treasure/, /\+2/]) {
      s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === pal && re.test(a.label)));
      while (s.decision) s = answerDefault(s);
      for (let i = 0; i < 10 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
    }
    assert.equal(hasKw(ch(s, s.objs[pal]), 'Deathtouch'), viaTreasure);
  }
});

test('count:DifferentCounterKinds_ (Blitzball Stadium), PlayerCountPropertywithAtLeastNMoreLandsThanYou (Oreskos Explorer, Surveyor\'s Scope)', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Plains'] }, { battlefield: ['Plains', 'Plains', 'Plains'] }, { battlefield: ['Plains', 'Plains'] }], { step: 'main1' });
  const [b, h] = [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')], sa = { ctrl: 0, src: b, svars: {} };
  s.objs[b].counters = { P1P1: 2, SHIELD: 1 }; s.objs[h].counters = { P1P1: 1, Flying: 1, STUN: 0 };
  assert.equal(amount(s, sa, 'Count$DifferentCounterKinds_Permanent.YouCtrl'), 3);
  assert.equal(amount(s, sa, 'Count$DifferentCounterKinds_Card.Self'), 2);
  assert.equal(amount(s, sa, 'PlayerCountPropertywithAtLeast1MoreLandsThanYou$Amount'), 2);
  assert.equal(amount(s, sa, 'PlayerCountPropertywithAtLeast2MoreLandsThanYou$Amount'), 1);
  assert.equal(valid(s, 'p2', 'Player.withMoreLandsThanYou', sa), true, 'plain "more" still means one more');
});

test('ExchangeLife RememberDifference (Profane Transfusion): an X/X Horror, X the difference', () => {
  let s = table([{ hand: ['Profane Transfusion'], battlefield: Array(9).fill('Swamp') }, {}], { step: 'main1' });
  s.players[1].life = 10;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision) s = answerDefault(s);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.players.map(p => p.life), [10, 40]);
  const h = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Horror');
  assert.equal(ch(s, s.objs[h]).p, 30);
});

test('Clone RememberCloneOrigin (Undercover Operative): a shield counter only when it copies a creature you control', () => {
  for (const own of [true, false]) {
    let s = table([{ hand: ['Undercover Operative'], battlefield: ['Grizzly Bears', 'Island', 'Island', 'Island', 'Island'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
    const bears = find(s, 'Grizzly Bears'), pickId = own ? bears : find(s, 'Hill Giant');
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
    for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'choose' ? answer(s, [pickId]) : answerDefault(s)) : passRound(s);
    const copy = s.battlefield.find(id => s.objs[id].ctrl === 0 && id !== bears && ch(s, s.objs[id]).types.includes('Creature'));
    assert.equal(ch(s, s.objs[copy]).name, own ? 'Grizzly Bears' : 'Hill Giant');
    assert.equal(s.objs[copy].counters.SHIELD || 0, own ? 1 : 0);
  }
});

test('count:PlayerCountDefinedTriggeredSourceController.LifeTotal (Celestial Mantle): combat damage doubles its controller\'s life', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Celestial Mantle'] }, {}], { step: 'begincombat' });
  s.objs[find(s, 'Celestial Mantle')].attachedTo = find(s, 'Grizzly Bears');
  s.players[0].life = 13;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map(p => p.life), [26, 35]);
});

test('defined:OppNonRememberedOwner (Kynaios and Tiro): opponents who put no land onto the battlefield draw', () => {
  let s = table([{ battlefield: ['Kynaios and Tiro of Meletis'], library: ['Grizzly Bears'] }, { hand: ['Forest'] }, { hand: ['Grizzly Bears'] }], { step: 'main2' });
  const hands = s.players.map(p => p.hand.length);
  for (let i = 0; i < 40 && s.turn.step !== 'cleanup' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map((p, i) => p.hand.length - hands[i]), [1, -1, 1], 'Kynaios draws, P2 plays the Forest, P3 draws');
});

test('repl:LifeReduced Monarch, CantHappen (Archon of Coronation): no life lost to damage while monarch', () => {
  let s = table([{ battlefield: ['Archon of Coronation'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  const bolt = () => { let t = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast')); if (t.decision?.ask.target) t = answer(t, ['p0']); for (let i = 0; i < 10 && (t.stack.length || t.decision); i++) t = t.decision ? answerDefault(t) : passRound(t); return t; };
  assert.equal(bolt().players[0].life, 37, 'not the monarch');
  s.players[0].monarch = true;
  assert.equal(bolt().players[0].life, 40);
});

test('Counter RememberCounteredSA (Glen Elendra\'s Answer): a Faerie for each spell and ability countered, none for an uncounterable one', () => {
  let s = table([{ hand: ['Lightning Bolt', 'Abrupt Decay'], battlefield: ['Mountain', 'Swamp', 'Forest', 'Grizzly Bears'] }, { hand: ["Glen Elendra's Answer"], battlefield: ['Island', 'Island', 'Island', 'Island'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Lightning Bolt', 'hand')));
  if (s.decision?.ask.target) s = answer(s, ['p1']);
  while (s.decision) s = answerDefault(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Abrupt Decay', 'hand')));
  while (s.decision) s = answerDefault(s);
  s = pass(s);
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  while (s.decision) s = answerDefault(s);
  for (let i = 0; i < 6 && s.objs[s.stack.at(-1)] && ch(s, s.objs[s.stack.at(-1)]).name === "Glen Elendra's Answer"; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Faerie').length, 1, 'Bolt countered, Abrupt Decay can\'t be');
});

test('CopyPermanent SetLoyalty (Jace, Mirror Mage kicked): the token copy enters with loyalty 1, not legendary', () => {
  let s = table([{ hand: ['Jace, Mirror Mage'], battlefield: Array(6).fill('Island') }, {}], { step: 'main1' });
  const kicked = legalActions(s, 0).filter(a => a.type === 'cast').find(a => /Kicker|kick/i.test(JSON.stringify(a))) || legalActions(s, 0).find(a => a.type === 'cast');
  s = act(s, 0, kicked);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : passRound(s);
  const jaces = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Jace, Mirror Mage');
  assert.equal(jaces.length, 2);
  const tok = jaces.find(id => s.objs[id].token);
  assert.equal(s.objs[tok].counters.LOYALTY, 1);
  assert.ok(!ch(s, s.objs[tok]).supertypes.includes('Legendary'));
});

test('CopyPermanent WithCountersType/Amount, TriggerRemembered$CardCounters (Ochre Jelly): split into a copy with half the counters', () => {
  let s = table([{ battlefield: ['Ochre Jelly'] }, { hand: ['Murder'], battlefield: ['Swamp', 'Swamp', 'Swamp'] }], { step: 'main1' });
  s.objs[find(s, 'Ochre Jelly')].counters = { P1P1: 5 };
  s = pass(s);
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  while (s.decision) s = answerDefault(s);
  for (let i = 0; i < 10 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Ochre Jelly'), false);
  for (let i = 0; i < 60 && s.turn.step !== 'cleanup'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const j = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Ochre Jelly');
  assert.ok(j != null && s.objs[j].token);
  assert.equal(s.objs[j].counters.P1P1, 2);
});

test('static:Devotion (Altar of the Pantheon): devotion to each color is increased by one (700.5a)', () => {
  const s = table([{ battlefield: ['Altar of the Pantheon', 'Grizzly Bears'] }, { battlefield: ['Altar of the Pantheon'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {} };
  assert.equal(amount(s, sa, 'Count$Devotion.Green'), 2, 'one {G} and one from the own Altar, not the opponent\'s');
  assert.equal(amount(s, sa, 'Count$Devotion.Blue'), 1);
});

test('CopySpellAbility DefinedTarget$ Self (Ivy, Gleeful Spellthief): the copy targets Ivy', () => {
  let s = table([{ battlefield: ['Ivy, Gleeful Spellthief'] }, { hand: ['Giant Growth'], battlefield: ['Forest', 'Grizzly Bears'] }], { step: 'main1', active: 1 });
  const ivy = find(s, 'Ivy, Gleeful Spellthief'), base = ch(s, s.objs[ivy]).p;
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  if (s.decision?.ask.target) s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(ch(s, s.objs[ivy]).p, base + 3);
  assert.equal(ch(s, s.objs[find(s, 'Grizzly Bears')]).p, 5);
});

test('valid:hadToAttackThisCombat (Firkraag): a goaded creature dealing combat damage to an opponent, not a free attacker', () => {
  const run = goaded => {
    let s = table([{ battlefield: ['Firkraag, Cunning Instigator'], library: ['Island', 'Island'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'begincombat', active: 1 });
    const b = find(s, 'Grizzly Bears');
    if (goaded) s.effects.push({ ts: s.ts++, ids: [b], goad: 0, mod: {}, until: null });
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: b, target: 'p2' }]);
    const hand = s.players[0].hand.length;
    for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[0].hand.length - hand;
  };
  assert.equal(run(true), 1);
  assert.equal(run(false), 0);
});

test('ChooseEvenOdd, valid:cmcChosenEvenOdd (Mutinous Massacre): destroy the odd ones, steal the rest', () => {
  let s = table([{ hand: ['Mutinous Massacre'], battlefield: [...Array(4).fill('Mountain'), 'Swamp', 'Swamp', 'Swamp'] }, { battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.prompt === 'Gerade oder ungerade?' ? answer(s, [1]) : answerDefault(s)) : passRound(s);
  const names = s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Creature')).map(id => [ch(s, s.objs[id]).name, s.objs[id].ctrl]);
  assert.deepEqual(names.sort(), [['Grizzly Bears', 0], ['Hill Giant', 0]], 'odd: Llanowar Elves (1) is destroyed, the even ones are stolen');
});

test('defined:NonTriggeredCardOwner (Oft-Nabbed Goat): its owner draws, the others lose life', () => {
  let s = table([{ battlefield: ['Oft-Nabbed Goat'], library: Array(6).fill('Island') }, {}, {}], { step: 'main1' });
  const g = find(s, 'Oft-Nabbed Goat');
  s.objs[g].counters = { M1M1: 5 }; // a 0/5 with five -1/-1 counters dies
  s = pass(s);
  for (let i = 0; i < 10 && (s.stack.length || s.decision || s.pending?.length); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].hand.length, 5);
  assert.deepEqual(s.players.map(p => p.life), [40, 35, 35]);
});

test('valid:TopGraveyardN (Phyrexian Grimoire, fuzz 129): an opponent exiles one of the top two, the other returns', () => {
  let s = table([{ battlefield: ['Phyrexian Grimoire', 'Island', 'Island', 'Island', 'Island'], graveyard: ['Memnite', 'Grizzly Bears', 'Hill Giant'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const names = z => z.map(id => ch(s, s.objs[id]).name);
  assert.deepEqual(names(s.players[0].graveyard), ['Memnite']);
  assert.equal(s.players[0].hand.length + s.exile.length, 2);
  assert.ok(!s.log.some(l => /nicht unterstützt/.test(l)));
});

test('trig:BecomesCrewed ValidCrewAmount (Mighty Servant of Leuk-o): only crewed by exactly two creatures', () => {
  for (const crew of [['Hill Giant', 'Grizzly Bears'], ['Hill Giant', 'Grizzly Bears', 'Llanowar Elves']]) {
    let s = table([{ battlefield: ['Mighty Servant of Leuk-o', ...crew], library: Array(5).fill('Island') }, {}], { step: 'begincombat' });
    const m = find(s, 'Mighty Servant of Leuk-o');
    for (const id of s.battlefield) s.objs[id].since = -1;
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === m));
    s = answer(s, crew.map(n => find(s, n)));
    for (let i = 0; i < 10 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    const hand = s.players[0].hand.length;
    s = answer(s, [{ id: m, target: 'p1' }]);
    for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    assert.equal(s.players[0].hand.length - hand, crew.length === 2 ? 2 : 0);
  }
});

test('static:GainLifeRadiation (Strong, the Brutish Thespian): life is gained instead of lost from radiation (729.1a)', () => {
  let s = table([{ battlefield: ['Strong, the Brutish Thespian'], library: ['Grizzly Bears', 'Hill Giant', 'Island', 'Island'] }, {}], { step: 'draw' });
  s.players[0].counters = { RAD: 3 };
  for (let i = 0; i < 20 && s.turn.step !== 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 5 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].life, 42, 'two nonland cards milled');
  assert.equal(s.players[0].counters.RAD, 1);
});

test('DealDamage CardChoices/PlayerChoices (Comet, Stellar Pup on 4 or 5): a creature or player of your choice, not targeted', () => {
  let done = false;
  for (let seed = 1; seed < 60 && !done; seed++) {
    let s = table([{ battlefield: ['Comet, Stellar Pup'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
    s.rng = seed;
    const c = find(s, 'Comet, Stellar Pup');
    s.objs[c].counters.LOYALTY = 5;
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === c));
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) {
      if (s.decision?.ask.prompt === 'Wem Schaden zufügen?') { s = answer(s, [find(s, 'Hill Giant')]); done = true; } else s = s.decision ? answerDefault(s) : passRound(s);
    }
    if (done) {
      assert.equal(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Hill Giant'), false, '5 loyalty damage kills the 3/3');
      assert.equal(s.objs[c].counters.LOYALTY, 3, 'then two loyalty counters are removed');
    }
  }
  assert.ok(done, 'some seed rolls a 4 or 5');
});

test('defined:Top_N_OfLibrary (Sauron\'s Ransom): an opponent splits the top four, you take one pile', () => {
  let s = table([{ hand: ["Sauron's Ransom"], battlefield: ['Island', 'Island', 'Swamp', 'Swamp'], library: ['Memnite', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const p = s.players[0];
  assert.equal(p.hand.length + p.graveyard.length - 1, 4, 'the four cards went to hand or graveyard');
  assert.equal(p.library.length, 2);
});

test('defined:OppNonTriggeredDefender (Shredder, Shadow Master): a token copy attacks each other opponent, sacrificed after combat', () => {
  let s = table([{ battlefield: ['Shredder, Shadow Master'] }, {}, {}, {}], { step: 'begincombat' });
  const sh = find(s, 'Shredder, Shadow Master'); s.objs[sh].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: sh, target: 'p1' }]);
  for (let i = 0; i < 6 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(Object.values(s.combat.attackers).map(a => a.target).sort(), ['p1', 'p2', 'p3']);
  for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(new Set(s.players.slice(1).map(p => p.life)).size, 1, 'each opponent was hit the same way');
  assert.deepEqual(s.battlefield, [sh]);
});

test('static:InfectDamage (Phyrexian Unlife): at 0 or less life, damage to you gives poison counters', () => {
  let s = table([{ battlefield: ['Phyrexian Unlife'] }, { hand: ['Lightning Bolt', 'Lightning Bolt'], battlefield: ['Mountain', 'Mountain'] }, {}], { step: 'main1', active: 1 });
  s.players[0].life = 2;
  for (let k = 0; k < 2; k++) {
    s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
    if (s.decision?.ask.target) s = answer(s, ['p0']);
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  }
  assert.equal(s.players[0].life, -1, 'the first Bolt: life, the game goes on');
  assert.equal(s.players[0].poison, 3, 'the second: poison');
  assert.ok(!s.players[0].lost);
});

test('cost:PutCardToLibFromBattlefield (Timestream Navigator): put it on the bottom of its owner\'s library, take an extra turn', () => {
  let s = table([{ battlefield: ['Timestream Navigator', 'Island', 'Island', 'Island', 'Island'], library: ['Memnite'] }, {}], { step: 'main1' });
  const t = find(s, 'Timestream Navigator');
  s.objs[t].since = -1;
  assert.equal(legalActions(s, 0).some(a => a.type === 'activate' && a.id === t), false, 'no city\'s blessing');
  s.players[0].blessing = true;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === t));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(ch(s, s.objs[s.players[0].library.at(-1)]).name, 'Timestream Navigator');
  assert.deepEqual(s.extraTurns, [0]);
});

test('CopyPermanent TokenRemembered (Hofri Ghostforge): the Spirit copy returns the exiled card when it leaves (LKI keeps remembered)', () => {
  let s = table([{ battlefield: ['Hofri Ghostforge', 'Grizzly Bears'] }, { hand: ['Murder', 'Murder'], battlefield: Array(6).fill('Swamp') }], { step: 'main1', active: 1 });
  const kill = id => { s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast')); if (s.decision) s = answer(s, [id]); for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s); };
  kill(find(s, 'Grizzly Bears'));
  const tok = s.battlefield.find(id => s.objs[id].token);
  assert.ok(ch(s, s.objs[tok]).subtypes.includes('Spirit'));
  assert.equal(ch(s, s.objs[s.exile[0]]).name, 'Grizzly Bears');
  kill(tok);
  assert.equal(s.exile.length, 0);
  assert.deepEqual(s.players[0].graveyard.map(id => ch(s, s.objs[id]).name), ['Grizzly Bears']);
});

test('RepeatEach LoseLifeMap (Killing Wave, X=3): each player keeps creatures by paying 3 life each, the rest is sacrificed', () => {
  let s = table([{ hand: ['Killing Wave'], battlefield: ['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Memnite'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 30 && (s.stack.length || s.decision); i++) {
    const d = s.decision;
    s = !d ? passRound(s) : d.ask.kind === 'number' ? answer(s, 3) : d.ask.kind === 'choose' ? answer(s, d.seat === 1 ? [find(s, 'Hill Giant')] : []) : answerDefault(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [40, 37]);
  assert.deepEqual(s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Creature')).map(id => ch(s, s.objs[id]).name), ['Hill Giant']);
});

test('reflect:Sacrificed (Squandered Resources): sacrifice a land for one mana it could produce, then cast with it', () => {
  let s = table([{ hand: ['Counterspell'], battlefield: ['Squandered Resources', 'Island', 'Island'] }, { hand: ['Grizzly Bears'], battlefield: ['Forest', 'Forest'] }], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  while (s.decision) s = answerDefault(s);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.id === find(s, 'Squandered Resources') && a.mana));
  while (s.decision) s = answerDefault(s);
  assert.equal(s.players[0].pool.U, 1);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Counterspell', 'hand')));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.ok(s.players[1].graveyard.some(id => ch(s, s.objs[id]).name === 'Grizzly Bears'), 'countered with the sacrificed Island\'s blue');
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 0 && ch(s, s.objs[id]).types.includes('Land')).length, 1);
});

test("Count LastStateBattlefield (Boss's Chauffeur): enters with one plus the other creatures you control", () => {
  let s = table([{ hand: ["Boss's Chauffeur"], battlefield: ['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Grizzly Bears', 'Memnite'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.objs[find(s, "Boss's Chauffeur")].counters.P1P1, 3);
});

test("PlayerCount SacrificedThisTurn (The Balrog, Durin's Bane): {1} less for each permanent sacrificed this turn", () => {
  let s = table([{ hand: ["The Balrog, Durin's Bane"], battlefield: ['Swamp', 'Swamp', 'Swamp', 'Mountain', 'Mountain', 'Viscera Seer', 'Grizzly Bears', 'Memnite'] }, {}], { step: 'main1' });
  const balrog = find(s, "The Balrog, Durin's Bane", 'hand'), castable = () => legalActions(s, 0).some(a => a.type === 'cast' && a.id === balrog);
  assert.equal(castable(), false, '7 mana, 5 lands');
  for (const name of ['Grizzly Bears', 'Memnite']) {
    s = act(s, 0, legalActions(s, 0).find(a => a.id === find(s, 'Viscera Seer')));
    if (s.decision) s = answer(s, [find(s, name)]);
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  }
  assert.equal(castable(), true, 'two sacrificed: 5 mana');
});

test("RestrictValid CantPayGenericCosts (Jegantha, the Wellspring): its mana pays only colored symbols, the rest stays", () => {
  let s = table([{ hand: ['Lightning Helix', 'Grizzly Bears', 'Fervor'], battlefield: ['Jegantha, the Wellspring', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.id === find(s, 'Jegantha, the Wellspring') && a.mana));
  while (s.decision) s = answerDefault(s);
  const can = n => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, n, 'hand'));
  assert.equal(can('Fervor'), false, '{2}{R}: only the Forest for generic');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Lightning Helix', 'hand')));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.players.map(p => p.life), [43, 37]);
  assert.equal(s.players[0].restricted.map(r => r.c).join(''), 'UBG');
  assert.equal(s.objs[find(s, 'Forest')].tapped, false, 'Helix paid with its R and W');
  assert.equal(can('Grizzly Bears'), true, '{1}{G}: G from Jegantha, the Forest for {1}');
});

test("AbilityTriggered ValidSpellAbility Triggered.LastChapter (Historian's Boon): an Angel only for a Saga's final chapter", () => {
  const angels = lore => {
    let s = table([{ battlefield: ["Historian's Boon", 'History of Benalia'], library: ['Plains', 'Plains'] }, {}], { step: 'draw' });
    s.objs[find(s, 'History of Benalia')].counters = { LORE: lore };
    for (let i = 0; i < 30 && !(s.turn.step === 'main1' && !s.stack.length && !s.decision && i > 2); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => s.objs[id].token && ch(s, s.objs[id]).name === 'Angel').length;
  };
  assert.equal(angels(1), 0, 'chapter II');
  assert.equal(angels(2), 1, 'chapter III');
});

test('ChoosePlayer ChooseSubAbility/CantChooseSubAbility (Territorial Hellkite): a different opponent each combat, else it taps; static triggers keep what they remember', () => {
  const run = (players, turns) => {
    let s = table([{ battlefield: ['Territorial Hellkite'], library: Array(5).fill('Mountain') }, ...Array(players - 1).fill(0).map(() => ({ library: Array(5).fill('Island') }))], { step: 'main1' });
    const hk = find(s, 'Territorial Hellkite'), out = [];
    for (let t = 0; t < turns; t++) {
      const n = s.turn.n;
      for (let i = 0; i < 200 && s.turn.n === n; i++) {
        if (s.turn.step === 'main2' && out.length === t) out.push(s.objs[hk].chosen?.player ?? 'none'); // the tap without a choice clears it
        s = s.decision ? answerDefault(s) : pass(s);
      }
      for (let i = 0; i < 400 && s.turn.active !== 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    }
    return [out, s.players.map(p => p.life)];
  };
  const [three] = run(3, 2);
  assert.equal(three.length, 2);
  assert.notEqual(three[0], three[1], 'not the player it attacked last combat');
  assert.deepEqual(run(2, 2), [['p1', 'none'], [40, 34]], 'second combat: no opponent left to choose, it taps and doesn\'t attack');
});

test('AlternateCost on an ability (Crystal Shard): "{3},{T} or {U},{T}" offers the cost you can pay', () => {
  let s = table([{ battlefield: ['Crystal Shard', 'Island'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const acts = legalActions(s, 0).filter(a => a.id === find(s, 'Crystal Shard'));
  assert.deepEqual(acts.map(a => a.alt), ['U T'], 'one Island: not {3}');
  assert.match(acts[0].label, /\(für \{U\}, \{T\}\)$/);
  s = act(s, 0, acts[0]);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[1].hand.length, 1, 'returned: no mana to pay {1}');
  assert.ok(s.objs[find(s, 'Island')].tapped);
  assert.throws(() => act(s, 0, { type: 'activate', id: find(s, 'Crystal Shard'), ab: acts[0].ab, alt: '0' }), /alternativen Kosten/);
});

test('AbilityResolves SpellAbility.ManaAbility, TriggeredSpellAbility$AmountManaProduced (Tyvar the Bellicose): counters equal to the mana made', () => {
  let s = table([{ battlefield: ['Tyvar the Bellicose', 'Palladium Myr', 'Llanowar Elves'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'mana', id: find(s, 'Palladium Myr') });
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.objs[find(s, 'Palladium Myr')].counters, { P1P1: 2 });
  assert.equal(s.players[0].pool.C, 2, 'the trigger resolved, the mana is still there');
  assert.deepEqual(s.objs[find(s, 'Llanowar Elves')].counters, {});
});

test('Sudden Substitution: exchange control of a spell and a creature, then the new controller retargets it (Targeted = the targeted spell in the chain, ChangeTargets.Chooser)', () => {
  let s = table([{ hand: ['Sudden Substitution'], battlefield: ['Island', 'Island', 'Island', 'Island', 'Grizzly Bears'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, ['p0']);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    const d = s.decision;
    s = !d ? passRound(s) : d.ask.kind === 'choose' && d.ask.options?.includes?.('p1') ? (assert.equal(d.seat, 0), answer(s, ['p1'])) : answerDefault(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [40, 37]);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 1);
});

test('ControlSpell Exchange Remember (Perplexing Chimera): trade the Chimera for an opponent\'s spell, then retarget it', () => {
  let s = table([{ battlefield: ['Perplexing Chimera'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, ['p0']);
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    const d = s.decision;
    s = !d ? pass(s) : d.ask.kind === 'yesno' ? answer(s, d.seat === 0) : d.ask.kind === 'choose' && d.ask.options?.includes?.('p1') ? answer(s, ['p1']) : answerDefault(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [40, 37]);
  assert.equal(s.objs[find(s, 'Perplexing Chimera')].ctrl, 1);
});

test('RepeatEach RepeatSpellAbilities (Whirlwind Denial): counters each opposing spell and ability unless its controller pays {4}', () => {
  let s = table([{ hand: ['Whirlwind Denial'], battlefield: ['Island', 'Island', 'Island'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Prodigal Pyromancer'] }], { step: 'main1', active: 1 });
  s.objs[find(s, 'Prodigal Pyromancer')].since = -1;
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, ['p0']);
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'activate'));
  if (s.decision) s = answer(s, ['p0']);
  assert.equal(s.stack.length, 2);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.players.map(p => p.life), [40, 40], 'no mana left to pay: both countered');
  assert.ok(s.players[1].graveyard.includes(find(s, 'Lightning Bolt', 'graveyard')));
});

test("ChangeTargets RandomTarget/RandomTargetRestriction (Chef's Kiss): the stolen spell and its copy get random targets among others", () => {
  let s = table([{ hand: ["Chef's Kiss"], battlefield: ['Mountain', 'Mountain', 'Mountain', 'Grizzly Bears'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, ['p0']);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.players.map(p => p.life), [40, 34], 'only P2 is another player, its Mountain is no legal target, the Bears are yours');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield');
});

test("Mana Each$ (Brigid, Doun's Mind): X {G} or X {W}, X = the other creatures you control", () => {
  const brigid = extra => {
    const s = table([{ hand: ['Wrath of God'], battlefield: ["Brigid, Clachan's Heart", 'Grizzly Bears', 'Memnite', 'Savannah Lions', ...extra] }, {}], { step: 'main1' });
    const b = find(s, "Brigid, Clachan's Heart");
    Object.assign(s.objs[b], { face: 1, since: -1 });
    return [manaAbilities(s, s.objs[b]).map(a => a.opts), legalActions(s, 0).some(a => a.type === 'cast')];
  };
  assert.deepEqual(brigid([]), [[[['G', 'G', 'G'], ['W', 'W', 'W']]], false], '{2}{W}{W}: three is not enough');
  assert.equal(brigid(['Plains'])[1], true, 'three W and a Plains');
});

test("Gollum, Obsessed Stalker: a unique note in the command zone (Effect Unique, HasCardsInCommand), names with ';' for ','", () => {
  let s = table([{ hand: ['Memnite'], battlefield: ['Gollum, Obsessed Stalker', 'Soul Warden'], library: Array(5).fill('Plains') }, { library: Array(5).fill('Island') }, { library: Array(5).fill('Island') }], { step: 'main1' });
  const g = find(s, 'Gollum, Obsessed Stalker');
  let cast = false;
  for (let i = 0; i < 100 && s.turn.n === 1; i++) {
    const d = s.decision;
    if (d?.ask.kind === 'attackers') { s = answer(s, [{ id: g, target: 'p1' }]); continue; }
    if (s.turn.step === 'main2' && !s.stack.length && !d && !cast) { cast = true; s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')); continue; }
    s = d ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [41, 38, 40], 'P2: 1 combat damage, then the 1 life you gained; P3 was never hit');
  assert.deepEqual(s.command.map(id => [s.objs[id].effectName, s.objs[id].owner]), [['Damaged by Gollum, Obsessed Stalker', 1]]);
});

test('Player.TriggeredTarget (Marisi, Breaker of the Coil): goad each creature the damaged player controls (Fuzz 132)', () => {
  let s = table([{ battlefield: ['Marisi, Breaker of the Coil'] }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const m = find(s, 'Marisi, Breaker of the Coil'), bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  s.objs[bears].tapped = true;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: m, target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 35);
  const goaded = id => s.effects.some(e => e.goad != null && e.ids?.includes(id));
  assert.equal(goaded(bears), true);
  assert.equal(goaded(giant), false);
});

test('Player.HasCardsInExile (Unidentified Hovership): when it leaves, the owner of the card it exiled manifests dread', () => {
  let s = table([{ hand: ['Unidentified Hovership', 'Boomerang'], battlefield: ['Plains', 'Plains', 'Plains', 'Island', 'Island'] }, { battlefield: ['Grizzly Bears'], library: ['Island', 'Island', 'Island'] }], { step: 'main1' });
  const run = () => { for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) { const d = s.decision; s = !d ? passRound(s) : d.ask.target ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s); } };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Unidentified Hovership', 'hand')));
  run();
  assert.equal(s.objs[s.exile[0]].owner, 1);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Boomerang', 'hand')));
  if (s.decision) s = answer(s, [find(s, 'Unidentified Hovership')]);
  run();
  assert.deepEqual(s.battlefield.filter(id => s.objs[id].ctrl === 1).map(id => s.objs[id].def), ['@facedown']);
  assert.equal(s.players[1].graveyard.length, 1, 'the other card of the two');
});

test('TriggeredCard$TotalDamageThisTurn (Grothama, All-Devouring): when it leaves, each player draws for the damage their sources dealt it this turn', () => {
  let s = table([{ battlefield: ['Grothama, All-Devouring'], library: Array(4).fill('Plains') }, { hand: ['Lightning Bolt', 'Boomerang'], battlefield: ['Mountain', 'Island', 'Island'], library: Array(5).fill('Island') }], { step: 'main1', active: 1 });
  for (const n of ['Lightning Bolt', 'Boomerang']) {
    s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast' && a.id === find(s, n, 'hand')));
    if (s.decision) s = answer(s, [find(s, 'Grothama, All-Devouring')]);
    for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  }
  assert.deepEqual(s.players.map(p => p.hand.length), [1, 3], 'P1: Grothama back in hand, draws 0; P2: 3 from the Bolt');
});

test('CopyPermanent RemoveKeywords (Mirage Phalanx): paired, each makes a hasty token copy that loses soulbond', () => {
  let s = table([{ battlefield: ['Mirage Phalanx', 'Grizzly Bears'] }, {}, {}], { step: 'main1' });
  const m = find(s, 'Mirage Phalanx'), b = find(s, 'Grizzly Bears');
  s.objs[m].pairedWith = b; s.objs[b].pairedWith = m;
  for (let i = 0; i < 20 && s.turn.step !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.battlefield.filter(id => s.objs[id].token).map(id => [ch(s, s.objs[id]).name, ch(s, s.objs[id]).keywords]).sort(), [['Grizzly Bears', ['Haste']], ['Mirage Phalanx', ['Haste']]]);
});

test('TriggeredNewCard (Colfenor, the Last Yew) and NotDefinedTriggeredAttackers (Jin Sakai)', () => {
  let s = table([{ battlefield: ['Colfenor, the Last Yew', 'Hill Giant'], graveyard: ['Grizzly Bears', 'Serra Angel'] }, { hand: ['Murder'], battlefield: ['Swamp', 'Swamp', 'Swamp'] }], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, [find(s, 'Hill Giant')]);
  let shown = null;
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) { const d = s.decision; if (d?.ask.target) shown = d.ask.options.map(id => ch(s, s.objs[id]).name); s = d ? answerDefault(s) : passRound(s); }
  assert.deepEqual(shown, ['Grizzly Bears'], 'not the Giant that died, not the tougher Angel');
  const jin = targets => {
    let t = table([{ battlefield: ['Jin Sakai, Ghost of Tsushima', 'Grizzly Bears'], library: Array(5).fill('Plains') }, {}, {}], { step: 'main1' });
    while (t.decision?.ask.kind !== 'attackers') t = t.decision ? answerDefault(t) : pass(t);
    t = answer(t, [find(t, 'Grizzly Bears'), find(t, 'Jin Sakai, Ghost of Tsushima')].map((id, i) => ({ id, target: targets[i] })));
    let modes = 0;
    for (let i = 0; i < 40 && t.turn.step !== 'main2'; i++) { if (t.decision?.ask.kind === 'mode') modes++; t = t.decision ? answerDefault(t) : pass(t); }
    return modes;
  };
  assert.equal(jin(['p1', 'p2']), 2, 'each attacks a player alone');
  assert.equal(jin(['p1', 'p1']), 0);
});

test("Equipped$CardPower (Glamdring, Foe-hammer): instants and sorceries cost {X} less, X = the equipped creature's power", () => {
  const can = attached => {
    const s = table([{ hand: ['Divination'], battlefield: ['Glamdring, Foe-hammer', 'Hill Giant', 'Island'] }, {}], { step: 'main1' });
    if (attached) s.objs[find(s, 'Glamdring, Foe-hammer')].attachedTo = find(s, 'Hill Giant');
    return legalActions(s, 0).some(a => a.type === 'cast');
  };
  assert.equal(can(false), false);
  assert.equal(can(true), true, '{2}{U} less {3}: one Island');
});

test('Surveil RememberKept (Starving Revenant): draw a card and lose 3 life for each card kept on top', () => {
  let s = table([{ hand: ['Starving Revenant'], battlefield: Array(4).fill('Swamp'), library: ['Island', 'Forest', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    const d = s.decision;
    s = !d ? passRound(s) : /Überwachen/.test(d.ask.prompt) ? answer(s, [find(s, 'Island', 'library')]) : answerDefault(s);
  }
  assert.equal(s.players[0].life, 37, 'one kept');
  assert.equal(s.players[0].hand.length, 1);
  assert.equal(s.players[0].graveyard.length, 1);
});

test('numTypes#cmp (Rendmaw, Creaking Nest): a spell with two or more card types makes each player a token, a plain creature does not', () => {
  let s = table([{ hand: ['Grizzly Bears', 'Memnite'], battlefield: ['Rendmaw, Creaking Nest', 'Forest', 'Forest'] }, {}], { step: 'main1' });
  const toks = () => s.battlefield.filter(id => s.objs[id].token).length;
  const cast = n => { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, n, 'hand'))); for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s); };
  cast('Grizzly Bears');
  assert.equal(toks(), 0);
  cast('Memnite');
  assert.equal(toks(), 2, 'artifact creature');
});

test('Clash Defined (Marvo, Deep Operative): clash with the defending player', () => {
  let s = table([{ battlefield: ['Marvo, Deep Operative'], library: ['Serra Angel', 'Island'] }, { library: ['Island'] }, { library: ['Emrakul, the Aeons Torn'] }], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Marvo, Deep Operative'), target: 'p1' }]);
  let asked = false;
  for (let i = 0; i < 20 && s.turn.step !== 'blockers'; i++) { if (/Abwägen: mit welchem/.test(s.decision?.ask.prompt || '')) asked = true; s = s.decision ? answerDefault(s) : pass(s); }
  assert.equal(asked, false, 'no choice of opponent: the defending player');
  assert.ok(s.log.some(l => /Abwägen: .*P2 deckt Island auf/.test(l)));
});

test('TriggerObjectsCards$CardTypes (Polluted Cistern) and CastWithFlash AffectedZone (Winding Canyons)', () => {
  let s = table([{ hand: ['Thought Scour'], battlefield: ['Polluted Cistern // Dim Oubliette', 'Island'], library: ['Dryad Arbor', 'Ornithopter', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) { const d = s.decision; s = !d ? passRound(s) : d.ask.target ? answer(s, ['p0']) : answerDefault(s); }
  assert.equal(s.players[1].life, 37, 'Land Creature + Artifact Creature: three types');
  let t = table([{ hand: ['Grizzly Bears'], battlefield: ['Winding Canyons', 'Forest', 'Forest', 'Forest', 'Forest'] }, {}], { step: 'main1', active: 1 });
  const cast = () => legalActions(t, 0).some(a => a.type === 'cast');
  t = pass(t);
  assert.equal(cast(), false, "opponent's turn");
  t = act(t, 0, legalActions(t, 0).find(a => a.id === find(t, 'Winding Canyons') && a.type === 'activate'));
  for (let i = 0; i < 10 && (t.stack.length || t.decision); i++) t = t.decision ? answerDefault(t) : passRound(t);
  if (t.turn.priority !== 0) t = pass(t);
  assert.equal(cast(), true, 'as though it had flash');
});

test('card-group functions: ExiledWith$DifferentCardManaCost (Azor\'s Gateway), TriggerObjectsCards$GreatestCardManaCost (Amzu), TriggeredAttacker$CardCounters', () => {
  const s = table([{ battlefield: ["Azor's Gateway // Sanctum of the Sun", 'Grizzly Bears'], graveyard: ['Memnite', 'Llanowar Elves', 'Hill Giant', 'Grizzly Bears', 'Serra Angel'] }, {}], { step: 'main1' });
  const gate = find(s, "Azor's Gateway"), bears = find(s, 'Grizzly Bears');
  for (const id of [...s.players[0].graveyard]) { s.players[0].graveyard = s.players[0].graveyard.filter(x => x !== id); s.exile.push(id); Object.assign(s.objs[id], { zone: 'exile', exiledWith: gate }); }
  s.objs[s.exile[2]].exiledWith = null;
  const sa = { ctrl: 0, src: gate, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'ExiledWith$DifferentCardManaCost'), 4, 'mana values 0, 1, 2, 5; the Hill Giant is not exiled with it');
  assert.equal(amount(s, { ...sa, trig: { Cards: s.exile } }, 'TriggerObjectsCards$GreatestCardManaCost'), 5);
  s.objs[bears].counters = { P1P1: 2 };
  assert.equal(amount(s, { ...sa, trig: { Attacker: [bears] } }, 'TriggeredAttacker$CardCounters.P1P1'), 2);
});

test('Count$CrewSize (Luxurious Locomotive) and CastWithFlash Phases (Final-Word Phantom)', () => {
  let s = table([{ battlefield: ['Luxurious Locomotive', 'Grizzly Bears', 'Memnite'] }, {}, {}], { step: 'main1' });
  const loco = find(s, 'Luxurious Locomotive');
  s = act(s, 0, legalActions(s, 0).find(a => a.id === loco && a.type === 'activate'));
  s = answer(s, [find(s, 'Grizzly Bears'), find(s, 'Memnite')]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: loco, target: 'p1' }]);
  for (let i = 0; i < 10 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 2, 'two creatures crewed it');
  let t = table([{ hand: ['Grizzly Bears'], battlefield: ['Final-Word Phantom', 'Forest', 'Forest'] }, {}], { step: 'main1', active: 1 });
  const can = () => legalActions(t, 0).some(a => a.type === 'cast');
  t = pass(t);
  assert.equal(can(), false, "opponent's main phase");
  for (let i = 0; i < 20 && t.turn.step !== 'end'; i++) t = pass(t);
  if (t.turn.priority !== 0) t = pass(t);
  assert.equal(can(), true, "opponent's end step");
});

test('AddTurn SkipUntap (Savor the Moment): an extra turn without its untap step; the next normal turn untaps', () => {
  let s = table([{ hand: ['Savor the Moment'], battlefield: ['Island', 'Island', 'Island'], library: Array(5).fill('Island') }, { library: Array(5).fill('Island') }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const tapped = () => s.battlefield.filter(id => s.objs[id].ctrl === 0 && s.objs[id].tapped).length;
  const next = () => { const n = s.turn.n; for (let i = 0; i < 60 && s.turn.n === n; i++) s = s.decision ? answerDefault(s) : pass(s); };
  next();
  assert.deepEqual([s.turn.active, tapped()], [0, 3], 'extra turn: still tapped');
  next(); next();
  assert.deepEqual([s.turn.active, tapped()], [0, 0]);
});

test("Tap Tapper (Tangle Wire): on each player's upkeep that player taps one of their permanents per fade counter", () => {
  let s = table([{ battlefield: ['Tangle Wire'], library: ['Island'] }, { battlefield: ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Grizzly Bears'], library: ['Island', 'Island'] }], { step: 'end' });
  s.objs[find(s, 'Tangle Wire')].counters = { FADE: 3 };
  for (let i = 0; i < 40 && !(s.turn.active === 1 && s.turn.step === 'draw'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 1 && s.objs[id].tapped).length, 3);
});

test('countersReceivedThisTurn (Kid Loki): hexproof only for creatures you put +1/+1 counters on this turn', () => {
  const s = table([{ battlefield: ['Kid Loki', 'Grizzly Bears', 'Memnite'] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), memnite = find(s, 'Memnite'), elves = find(s, 'Llanowar Elves');
  s.objs[bears].counters = { P1P1: 1 }; s.objs[memnite].counters = { P1P1: 1 }; s.objs[elves].counters = { P1P1: 1 };
  thisTurn(s).counters = [[bears, 'P1P1', 1, 0], [memnite, 'P1P1', 1, 1], [elves, 'P1P1', 1, 0]];
  assert.deepEqual([bears, memnite].map(id => hasKw(ch(s, s.objs[id]), 'Hexproof')), [true, false], 'an opponent put the counter on Memnite');
});

test('ChangeZone DifferentCMC (Seasons Past) and DifferentPower (Threats Undetected): the chosen cards must differ', () => {
  let s = table([{ hand: ['Seasons Past'], battlefield: Array(6).fill('Forest'), graveyard: ['Grizzly Bears', 'Runeclaw Bear', 'Memnite', 'Hill Giant'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && s.stack.length && !s.decision; i++) s = passRound(s);
  assert.throws(() => answer(s, [find(s, 'Grizzly Bears', 'graveyard'), find(s, 'Runeclaw Bear', 'graveyard')]), /verschiedene Manawerte/);
  s = answerDefault(s);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].hand.length, 3, 'one of the two bears, Memnite, Hill Giant');
  assert.equal(s.players[0].library.at(-1), find(s, 'Seasons Past', 'library'), 'goes to the bottom of the library');
});

test("ChooseCard WithDifferentPowers (Sigarda's Vanguard) and TriggeredPlayersAttackedTarget (Commander Liara Portyr)", () => {
  let s = table([{ hand: ["Sigarda's Vanguard"], battlefield: [...Array(5).fill('Plains'), 'Grizzly Bears', 'Runeclaw Bear', 'Memnite'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && !/verschiedene|wählen/.test(s.decision?.ask.prompt || ''); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.throws(() => answer(s, [find(s, 'Grizzly Bears'), find(s, 'Runeclaw Bear')]), /verschiedene Stärken/);
  s = answerDefault(s);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const ds = ['Grizzly Bears', 'Runeclaw Bear', 'Memnite', "Sigarda's Vanguard"].map(n => hasKw(ch(s, s.objs[find(s, n)]), 'Double Strike'));
  assert.equal(ds.filter(Boolean).length, 3, 'powers 2, 2, 1, 3: one bear is left out');
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [], trig: { PlayersAttackedTarget: ['p1', 'p2'] } };
  assert.equal(amount(s, sa, 'TriggeredPlayersAttackedTarget$Amount'), 2);
});

test('Count$FatefulHour.5.2 (Gather the Townsfolk): five tokens at 5 or less life, else two', () => {
  const s = table([{}, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Count$FatefulHour.5.2'), 2);
  s.players[0].life = 5;
  assert.equal(amount(s, sa, 'Count$FatefulHour.5.2'), 5);
});

test('AllTargeted$Valid in an ability ReduceCost (Wayta, Trainer Prodigy): {2} less if both targets are yours', () => {
  const run = other => {
    let s = table([{ battlefield: ['Wayta, Trainer Prodigy', 'Forest', 'Forest', 'Forest', 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Runeclaw Bear'] }], { step: 'main1' });
    s.battlefield.forEach(id => s.objs[id].since = -1);
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Wayta, Trainer Prodigy')));
    s = answer(s, [find(s, 'Grizzly Bears')]);
    s = answer(s, [find(s, other)]);
    return s.battlefield.filter(id => s.objs[id].ctrl === 0 && s.objs[id].tapped).length;
  };
  assert.equal(run('Hill Giant'), 2, 'Wayta and one Forest');
  assert.equal(run('Runeclaw Bear'), 4);
});

test('ExchangeLife RememberOwnLoss (Mister Negative): draw as many cards as the life you lost in the exchange', () => {
  let s = table([{ hand: ['Mister Negative'], battlefield: ['Plains', ...Array(6).fill('Swamp')], library: Array(15).fill('Island') }, {}], { step: 'main1' });
  s.players[1].life = 30;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'confirm' ? answer(s, true) : answerDefault(s)) : passRound(s);
  assert.deepEqual([s.players[0].life, s.players[1].life, s.players[0].hand.length], [30, 40, 10]);
});

test('TargetingPlayerControls (Arena): the opponent chooses a creature they control as the second target', () => {
  let s = table([{ battlefield: ['Arena', 'Hill Giant', 'Plains', 'Plains', 'Plains'] }, { battlefield: ['Grizzly Bears', 'Memnite'] }], { step: 'main1' });
  s.battlefield.forEach(id => s.objs[id].since = -1);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Arena')));
  assert.equal(s.decision.seat, 1, 'the Hill Giant is the only first target');
  assert.deepEqual(new Set(s.decision.ask.options), new Set([find(s, 'Grizzly Bears'), find(s, 'Memnite')]));
  s = answer(s, [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[1].graveyard.length, 1, 'they fought: the Bears die');
});

test('Play PlayReduceCost (God-Eternal Kefnet): the revealed sorcery is copied and cast for {2} less', () => {
  let s = table([{ battlefield: ['God-Eternal Kefnet', 'Island'], library: ['Divination', 'Memnite', 'Ornithopter', 'Island'] }, {}], { step: 'upkeep' });
  for (let i = 0; i < 30 && s.turn.step !== 'main1'; i++) s = s.decision ? (s.decision.ask.kind === 'confirm' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.deepEqual(s.players[0].hand.map(id => s.objs[id].def).sort(), ['divination', 'memnite', 'ornithopter'], 'the original stays in hand, the copy drew two');
  assert.equal(s.objs[find(s, 'Island')].tapped, true, 'paid {U}');
});

test('ManaBurn (Yurlok of Scorch Thrash): mana lost from the pool costs that much life', () => {
  let s = table([{ battlefield: ['Yurlok of Scorch Thrash', 'Island', 'Island'] }, {}], { step: 'main1' });
  for (const n of ['Island', 'Island']) s = act(s, 0, { type: 'mana', id: s.battlefield.find(id => s.objs[id].def === 'island' && !s.objs[id].tapped) });
  s = pass(pass(s));
  assert.equal(s.players[0].life, 38);
});

test('CanAttackIfHaste ValidTarget (Frenzied Saddlebrute): new creatures may attack only its opponents', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Frenzied Saddlebrute'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Frenzied Saddlebrute')].since = -1;
  s.objs[find(s, 'Grizzly Bears')].since = 99;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.options.find(x => x.id === find(s, 'Grizzly Bears')).targets, ['p2'], 'not the Saddlebrute’s controller (P2)');
});

test('RemoveCounter ChoiceNum (Dyadrine): a counter from each of two creatures, or nothing', () => {
  const run = both => {
    let s = table([{ battlefield: ['Dyadrine, Synthesis Amalgam', 'Grizzly Bears', 'Memnite'], library: ['Island', 'Island'] }, {}, {}], { step: 'main1' });
    s.battlefield.forEach(id => s.objs[id].since = -1);
    s.objs[find(s, 'Grizzly Bears')].counters = { P1P1: 1 };
    if (both) s.objs[find(s, 'Memnite')].counters = { P1P1: 1 };
    s.objs[find(s, 'Dyadrine, Synthesis Amalgam')].counters = {};
    const hand = s.players[0].hand.length;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
    for (let i = 0; i < 12 && s.turn.step === 'attackers'; i++) s = s.decision ? (s.decision.ask.kind === 'confirm' ? answer(s, true) : answerDefault(s)) : pass(s);
    return [s.players[0].hand.length - hand, s.battlefield.filter(id => s.objs[id].token).length, s.objs[find(s, 'Grizzly Bears')].counters.P1P1 || 0];
  };
  assert.deepEqual(run(true), [1, 1, 0]);
  assert.deepEqual(run(false), [0, 0, 1]);
});

test('ImmediateTrigger RememberEach (Dáin Ironfoot): the Axe token is attached to the chosen creature', () => {
  let s = table([{ hand: ['Dáin Ironfoot'], battlefield: ['Parallel Lives', 'Grizzly Bears', 'Mountain', 'Mountain', 'Plains', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) s = s.decision?.ask.target ? answer(s, [find(s, 'Grizzly Bears')]) : s.decision ? answerDefault(s) : passRound(s);
  const axes = s.battlefield.filter(id => s.objs[id].token).map(id => s.objs[id].attachedTo);
  assert.deepEqual(axes, [find(s, 'Grizzly Bears'), undefined], 'only the original token: the one Parallel Lives added stays unattached');
});

test('GenericChoice with "unless" choices (Zoyowa Lava-Tongue): a player who can pay neither takes the damage', () => {
  let s = table([{ hand: ['Shock'], battlefield: ['Zoyowa Lava-Tongue', 'Mountain', 'Grizzly Bears'] }, { hand: ['Island'], battlefield: ['Plains'] }, {}], { step: 'main2' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision?.ask.target ? answer(s, [find(s, 'Grizzly Bears')]) : s.decision ? answerDefault(s) : passRound(s);
  for (let i = 0; i < 20 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map(p => p.life), [40, 40, 37], 'P2 sacrificed the Plains, P3 had nothing');
});

test('ChangeZone LeaveBattlefield Exile (From the Catacombs): the reanimated creature is exiled when it would leave', () => {
  let s = table([{ hand: ['From the Catacombs', 'Murder'], battlefield: [...Array(8).fill('Swamp')] }, { graveyard: ['Hill Giant'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'From the Catacombs', 'hand')));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const giant = find(s, 'Hill Giant');
  assert.equal(s.objs[giant].ctrl, 0);
  assert.equal(s.objs[giant].counters.CORPSE, 1);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Murder', 'hand')));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision?.ask.target ? answer(s, [giant]) : s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[1].graveyard.length, 0);
  assert.equal(s.objs[find(s, 'Hill Giant', 'exile')]?.zone, 'exile');
});

test('RollDice DifferentResults (Circuits Act): one Clown Robot for each different result', () => {
  let s = table([{ hand: ['Circuits Act'], battlefield: ['Mountain', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const rolls = s.log.find(l => /würfelt/.test(l)).match(/: (.*?)(,|$| =)/)[1].split(' + ').map(Number);
  assert.equal(rolls.length, 3);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, new Set(rolls).size);
});

test('AlterAttribute Saddled (Guidelight Matrix): the target Mount becomes saddled until end of turn', () => {
  let s = table([{ battlefield: ['Guidelight Matrix', 'Bulwark Ox', 'Plains', 'Plains'] }, {}], { step: 'main1' });
  s.battlefield.forEach(id => s.objs[id].since = -1);
  const ox = find(s, 'Bulwark Ox');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Guidelight Matrix') && /saddled/.test(a.label)));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(valid(s, ox, 'Creature.IsSaddled', { ctrl: 0, src: ox, svars: {}, remembered: [], targets: {}, chain: [] }), true);
});

test('small props: Remembered$DifferentCardManaCost (Atemsis), Count$CardBasePower (Curie), Player.!CardOwner (Crown of Doom), powerNOTbasePower (Jason Bright), ChosenType Nonland (Gollum)', () => {
  const s = table([{ battlefield: ['Curie, Emergent Intelligence', 'Grizzly Bears', 'Hill Giant'], hand: ['Memnite', 'Llanowar Elves', 'Ornithopter'] }, {}], { step: 'main1' });
  const curie = find(s, 'Curie, Emergent Intelligence'), bears = find(s, 'Grizzly Bears');
  const sa = { ctrl: 0, src: curie, svars: {}, remembered: s.players[0].hand.slice(), targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Remembered$DifferentCardManaCost'), 2, 'mana values 0, 1, 0');
  s.objs[curie].counters = { P1P1: 2 };
  assert.equal(amount(s, sa, 'Count$CardBasePower'), 1);
  assert.deepEqual(['p0', 'p1'].map(p => valid(s, p, 'Player.!CardOwner', sa)), [false, true]);
  s.objs[bears].counters = { P1P1: 1 };
  assert.deepEqual([bears, find(s, 'Hill Giant')].map(id => valid(s, id, 'Creature.powerNOTbasePower', sa)), [true, false]);
  (s.objs[curie].chosen ||= {}).type = 'Nonland';
  assert.deepEqual([bears, s.players[0].hand[0]].map(id => valid(s, id, 'Card.ChosenType', sa)), [true, true]);
});

test('BottomLibrary (Jace, Reality Sculptor) and DiscardedThisTurn (Shadow of the Grave)', () => {
  let s = table([{ hand: ['Shadow of the Grave', 'Memnite', 'Ornithopter'], battlefield: ['Swamp', 'Swamp'], graveyard: ['Hill Giant'], library: ['Island', 'Forest'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.deepEqual(s.players[0].library.map(id => valid(s, id, 'Card.BottomLibrary', sa)), [false, true]);
  discard(s, find(s, 'Memnite', 'hand'));
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(s.players[0].hand.map(id => s.objs[id].def).sort(), ['memnite', 'ornithopter'], 'the Memnite comes back, not the Hill Giant');
});

test('Count$YouCastThisGame (Once Upon a Time): free only as the first spell of the game; withMadness (Anje Falkenrath)', () => {
  let s = table([{ hand: ['Once Upon a Time', 'Once Upon a Time', 'Anje Falkenrath', 'Fiery Temper'], library: ['Forest', 'Island', 'Island', 'Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  const free = () => legalActions(s, 0).some(a => a.type === 'cast' && s.objs[a.id].def === 'once upon a time');
  assert.equal(free(), true, 'no lands: castable only for free');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && s.objs[a.id].def === 'once upon a time'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[0].spellsGame, 1);
  assert.equal(free(), false, 'the second one is not the first spell');
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.deepEqual(['Anje Falkenrath', 'Fiery Temper'].map(n => valid(s, find(s, n, 'hand'), 'Card.withMadness', sa)), [false, true]);
});

test('Duration UntilNextEndStep (Niko, Light of Hope): the Shards are copies of the exiled creature until the next end step', () => {
  let s = table([{ hand: ['Niko, Light of Hope'], battlefield: ['Grizzly Bears', 'Island', 'Island', ...Array(4).fill('Plains')] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  s.battlefield.forEach(id => s.objs[id].since = -1);
  const shards = () => s.battlefield.filter(id => s.objs[id].token).map(id => ch(s, s.objs[id]).name);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Niko, Light of Hope')));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.deepEqual(shards(), ['Grizzly Bears', 'Grizzly Bears']);
  for (let i = 0; i < 30 && s.turn.n === 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(shards(), ['Shard', 'Shard']);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield', 'returned at the end step');
});

test('DamageDoneOnce DamageAmount (Spinneret and Spiderling): only 4 or more damage at once triggers', () => {
  const run = p => {
    let s = table([{ battlefield: ['Spinneret and Spiderling'], library: ['Island', 'Island', 'Island'] }, {}, {}], { step: 'main1' });
    const sp = find(s, 'Spinneret and Spiderling');
    s.objs[sp].since = -1;
    if (p) s.objs[sp].counters = { P1P1: p };
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: sp, target: 'p1' }]);
    for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.exile.length;
  };
  assert.equal(run(0), 0);
  assert.equal(run(4), 1);
});

test('LethalDamageByPower (Zilortha): a 0/3 dies to 2 damage, the 7/3 survives 3', () => {
  let s = table([{ battlefield: ['Zilortha, Strength Incarnate', 'Wall of Wood', 'Mountain', 'Mountain'], hand: ['Shock', 'Lightning Bolt'] }, {}], { step: 'main1' });
  const wall = find(s, 'Wall of Wood'), z = find(s, 'Zilortha, Strength Incarnate');
  const zap = (n, t) => { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, n, 'hand'))); s = answer(s, [t]); for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s); };
  zap('Shock', wall);
  assert.equal(s.players[0].graveyard.includes(find(s, 'Wall of Wood', 'graveyard')), true);
  zap('Lightning Bolt', z);
  assert.equal(s.objs[z].zone, 'battlefield', 'lethal for a 7/3 is 7');
});

test('EndTurn Defined + Optional (Obeka): the active player decides whether the turn ends', () => {
  const run = yes => {
    let s = table([{ battlefield: ['Island'] }, { battlefield: ['Obeka, Brute Chronologist'] }], { step: 'main1' });
    s.objs[find(s, 'Obeka, Brute Chronologist')].since = -1;
    s = pass(s);
    s = act(s, 1, legalActions(s, 1).find(a => a.type === 'activate'));
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) {
      if (s.decision?.ask.kind === 'yesno') { assert.equal(s.decision.seat, 0); s = answer(s, yes); } else s = s.decision ? answerDefault(s) : passRound(s);
    }
    return [s.turn.n, s.turn.step];
  };
  assert.deepEqual(run(true), [2, 'upkeep'], 'the turn ended');
  assert.deepEqual(run(false), [1, 'main1']);
});

test('CopySpellAbility SetColor (Fork): the copy is red', () => {
  let s = table([{ hand: ['Fork', 'Divination'], battlefield: ['Mountain', 'Mountain', 'Island', 'Island', 'Island', 'Island', 'Island'], library: Array(6).fill('Island') }, {}], { step: 'main1' });
  for (const id of s.battlefield.filter(id => s.objs[id].def === 'island').slice(0, 3)) s = act(s, 0, { type: 'mana', id }); // keep the Mountains for Fork
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Divination', 'hand')));
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Fork', 'hand')));
  s = passRound(s);
  const copy = s.stack.find(id => s.objs[id].copy);
  assert.deepEqual(ch(s, s.objs[copy]).colors, ['R']);
  assert.deepEqual(ch(s, s.objs[find(s, 'Divination', 'stack')]).colors, ['U']);
});

test('EquippedByValid (Kassandra) and EnchantedPlayerCtr (Curse of Clinging Webs)', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Glamdring', 'Bonesplitter', 'Curse of Clinging Webs'] }, { battlefield: ['Memnite'] }], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant'), curse = find(s, 'Curse of Clinging Webs');
  s.objs[find(s, 'Glamdring')].attachedTo = bears;
  s.objs[find(s, 'Bonesplitter')].attachedTo = giant;
  const sa = { ctrl: 0, src: curse, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.deepEqual([bears, giant].map(id => valid(s, id, 'Creature.YouCtrl+EquippedByValid Equipment.Legendary', sa)), [true, false], 'Glamdring is legendary, Bonesplitter not');
  s.objs[curse].attachedTo = 'p1';
  assert.deepEqual([find(s, 'Memnite'), bears].map(id => valid(s, id, 'Creature.EnchantedPlayerCtr', sa)), [true, false]);
});

test('DelayedTrigger Stackable False (Narset Transcendent): the next instant or sorcery gains rebound at once', () => {
  let s = table([{ hand: ['Divination'], battlefield: ['Narset Transcendent', 'Island', 'Island', 'Island'], library: Array(8).fill('Island') }, {}], { step: 'main1' });
  const n = find(s, 'Narset Transcendent');
  s.objs[n].counters = { LOYALTY: 6 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === n && /rebound/i.test(a.label)));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  assert.equal(s.stack.length, 1, 'no trigger on the stack');
  assert.equal(hasKw(ch(s, s.objs[s.stack[0]]), 'Rebound'), true);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.objs[find(s, 'Divination', 'exile')].zone, 'exile', 'rebound');
});

test('RepeatEach RepeatTargeted over creatures and players, Dig ImprintRevealed (Soulfire Eruption)', () => {
  let s = table([{ hand: ['Soulfire Eruption'], battlefield: Array(9).fill('Mountain'), library: ['Hill Giant', 'Serra Angel', 'Island'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = answer(s, ['p1', find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.players[1].life, 35, 'the player too: the Serra Angel’s mana value');
  assert.equal(s.objs[find(s, 'Grizzly Bears', 'graveyard')].zone, 'graveyard', 'the Hill Giant’s mana value');
});

test('Spawner>TriggeredTarget (Ezio Auditore da Firenze): pay WUBRG and the damaged player at 10 or less life loses', () => {
  let s = table([{ battlefield: ['Ezio Auditore da Firenze', 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] }, {}, {}], { step: 'main1' });
  s.objs[find(s, 'Ezio Auditore da Firenze')].since = -1;
  s.players[1].life = 12;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Ezio Auditore da Firenze'), target: 'p1' }]);
  for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.equal(s.players[1].lost, true);
});

test('HasPropertyMaxSpeed (Hazoret, Godseeker) and BeenDealtCombatDamageSinceLastTurn (Invasion of Fiora)', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, {}, {}], { step: 'main1' });
  const sa = seat => ({ ctrl: seat, src: null, svars: {}, remembered: [], targets: {}, chain: [] });
  assert.equal(amount(s, sa(0), 'PlayerCountPropertyYou$HasPropertyMaxSpeed'), 0);
  s.players[0].speed = 4;
  assert.equal(amount(s, sa(0), 'PlayerCountPropertyYou$HasPropertyMaxSpeed'), 1);
  s.objs[find(s, 'Grizzly Bears')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const hit = () => amount(s, sa(1), 'PlayerCountPropertyYou$BeenDealtCombatDamageSinceLastTurn');
  assert.equal(hit(), 1);
  for (let i = 0; i < 60 && !(s.turn.active === 1 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(hit(), 1, 'still during their own turn');
  for (let i = 0; i < 60 && s.turn.active === 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(hit(), 0, 'cleared as their turn ended');
});

test('Crewed$Valid (Adrestia): draw only if an Assassin crewed it this turn', () => {
  const run = crew => {
    let s = table([{ battlefield: ['Adrestia', crew], library: ['Island', 'Island'] }, {}, {}], { step: 'main1' });
    s.battlefield.forEach(id => s.objs[id].since = -1);
    const a = find(s, 'Adrestia'), hand = s.players[0].hand.length;
    s = act(s, 0, legalActions(s, 0).find(x => x.id === a && x.type === 'activate'));
    while (s.decision) s = answer(s, [find(s, crew)]);
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: a, target: 'p1' }]);
    for (let i = 0; i < 10 && s.turn.step === 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[0].hand.length - hand;
  };
  assert.equal(run('Changeling Outcast'), 1, 'a changeling is an Assassin');
  assert.equal(run('Hill Giant'), 0);
});

test('Count$DistinctUnlockedDoors (Promising Stairs): different names among unlocked doors', () => {
  const s = table([{ battlefield: ['Central Elevator // Promising Stairs', 'Central Elevator // Promising Stairs'] }, { battlefield: ['Central Elevator // Promising Stairs'] }], { step: 'main1' });
  const [a, b] = s.battlefield.filter(id => s.objs[id].ctrl === 0), sa = { ctrl: 0, src: a, svars: {}, remembered: [], targets: {}, chain: [] };
  s.objs[a].face = 3; s.objs[b].face = 3;
  assert.equal(amount(s, sa, 'Count$DistinctUnlockedDoors'), 0, 'locked doors do not count');
  s.objs[a].face = 2; s.objs[b].face = 1;
  assert.equal(amount(s, sa, 'Count$DistinctUnlockedDoors'), 2, 'the same name twice counts once, the opponent’s room not at all');
});

test('sharesCreatureTypeWithAll Tapped (Cryptic Gateway): shares a type with each tapped creature', () => {
  const run = (tapped, inHand) => {
    let s = table([{ battlefield: ['Cryptic Gateway', ...tapped], hand: [inHand] }, {}], { step: 'main1' });
    s.battlefield.forEach(id => s.objs[id].since = -1);
    s = act(s, 0, legalActions(s, 0).find(x => x.id === find(s, 'Cryptic Gateway') && x.type === 'activate'));
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
    return s.battlefield.some(id => s.objs[id].def === 'elvish visionary');
  };
  assert.equal(run(['Llanowar Elves', 'Elvish Mystic'], 'Elvish Visionary'), true, 'Elf shares with both Elves');
  assert.equal(run(['Llanowar Elves', 'Grizzly Bears'], 'Elvish Visionary'), false, 'no type in common with the Bear');
});

test('TargetedPlayer$TotalCommanderCastFromCommandZone (Commander\u2019s Insight)', () => {
  const s = table([{}, {}]);
  Object.values(s.cards).filter(c => c.owner === 1).slice(0, 1).forEach(c => { c.commander = true; c.tax = 3; });
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: { 0: ['p1'] }, cur: 0, chain: [], targetsFor: () => ['p1'] };
  assert.equal(amount(s, sa, 'TargetedPlayer$TotalCommanderCastFromCommandZone'), 3);
});

test('NameNotEnchantingEnchantedPlayer (Curse of Misfortunes) and CanBeSacrificedBy', () => {
  const s = table([{ battlefield: ['Curse of Misfortunes', 'Curse of the Pierced Heart', 'Grizzly Bears'], library: ['Curse of the Pierced Heart', "Curse of Death's Hold"] }, {}], { step: 'main1' });
  for (const id of s.battlefield.filter(id => /^curse/.test(s.objs[id].def))) s.objs[id].attachedTo = 'p1';
  const sa = { ctrl: 0, src: find(s, 'Curse of Misfortunes'), svars: {}, remembered: [], targets: {}, chain: [] };
  const ok = s.players[0].library.filter(id => valid(s, id, 'Aura.Curse+NameNotEnchantingEnchantedPlayer', sa)).map(id => s.objs[id].def);
  assert.deepEqual(ok, ["curse of death's hold"], 'not the name already enchanting that player');
  assert.equal(valid(s, find(s, 'Grizzly Bears'), 'Permanent.CanBeSacrificedBy', sa), true);
});

test('PlayerCountRememberedController (Faerie Slumber Party): two Faeries per opponent who controlled a returned creature', () => {
  let s = table([{ hand: ['Faerie Slumber Party'], battlefield: [...Array(6).fill('Island'), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].token).length, 4);
});

test('ReplacedCardLKIController (Ugin\u2019s Nexus): exiled instead, its controller takes an extra turn', () => {
  let s = table([{ battlefield: ['Ugin\'s Nexus'] }, { hand: ['Shatter'], battlefield: ['Mountain', 'Mountain'] }, {}], { step: 'main1', active: 1 });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.objs[find(s, 'Ugin\'s Nexus', 'exile')].zone, 'exile');
  assert.equal((s.extraTurns || []).filter(t => (t.seat ?? t) === 0).length, 1, JSON.stringify(s.extraTurns));
});

test('UnlessCost DefinedCost_Self (Essence Leak): sacrifice unless you pay its mana cost', () => {
  const run = lands => {
    let s = table([{ battlefield: ['Hill Giant', ...lands] }, { battlefield: ['Essence Leak'] }, {}], { step: 'untap' });
    s.objs[find(s, 'Essence Leak')].attachedTo = find(s, 'Hill Giant');
    for (let i = 0; i < 20 && s.turn.step !== 'draw'; i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
    return s.battlefield.some(id => s.objs[id].def === 'hill giant');
  };
  assert.equal(run(['Mountain', 'Mountain', 'Mountain', 'Mountain']), true, '{3}{R} paid');
  assert.equal(run(['Mountain']), false, 'cannot pay: sacrificed');
});

test('ReplacedSource$Valid (Shadowbane): prevented damage from a black source gains that much life', () => {
  const run = name => {
    let s = table([{ hand: ['Shadowbane'], battlefield: ['Plains', 'Plains'] }, { battlefield: [name] }, {}], { step: 'main1' });
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
    for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? (s.decision.ask.kind === 'choose' ? answer(s, [find(s, name)]) : answerDefault(s)) : passRound(s);
    dealDamage(s, find(s, name), 'p0', 3);
    s = drain(s);
    return s.players[0].life;
  };
  assert.equal(run('Hypnotic Specter'), 43, 'black: prevented and gained');
  assert.equal(run('Hill Giant'), 40, 'red: only prevented');
});

test('Attach PlayerChoices (Curse of Leeches): as it transforms into the Curse, attach it to a player', () => {
  let s = table([{ battlefield: ['Curse of Leeches'], hand: ['Ornithopter', 'Ornithopter'] }, {}, {}], { step: 'main1' });
  const c = find(s, 'Curse of Leeches');
  s.objs[c].face = 1; s.dayNight = 'night';
  for (const id of s.players[0].hand.slice()) s = drain(act(s, 0, { type: 'cast', id }));
  s = toStep(s, 1, 'main1');
  assert.equal(s.dayNight, 'day');
  const o = Object.values(s.objs).find(x => x.def === 'curse of leeches' && x.zone === 'battlefield');
  assert.ok(o, 'still on the battlefield');
  assert.equal(ch(s, o).name, 'Curse of Leeches');
  assert.equal(o.attachedTo, 'p1', 'an opponent by default');
});

test('user-facing silent error (Fuzz 142): mana abilities with activation restrictions are not used when they cannot be activated', () => {
  // Lavinia: "Activate only during an opponent's turn"; the payment planned with her {C}{C}, tapped her and came up short
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Lavinia, Foil to Conspiracy', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Lavinia, Foil to Conspiracy')].since = -1;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'three mana only with Lavinia: not castable on your own turn');
  assert.ok(!manaSources(s, 0).some(x => x.id === find(s, 'Lavinia, Foil to Conspiracy')));
  s.turn.active = 1;
  assert.ok(manaSources(s, 0).some(x => x.id === find(s, 'Lavinia, Foil to Conspiracy')), 'on an opponent\u2019s turn she is a source');
});

test('mana abilities: "activate only if you control a Swamp or a Mountain" (Blazemire Verge, IsPresent)', () => {
  const opts = bf => { const s = table([{ battlefield: bf }, {}], { step: 'main1' }); return manaSources(s, 0).find(x => x.id === find(s, 'Blazemire Verge')).own.map(o => o.join('')).sort(); };
  assert.deepEqual(opts(['Blazemire Verge']), ['B'], 'no Swamp or Mountain: only {B}');
  assert.deepEqual(opts(['Blazemire Verge', 'Mountain']), ['B', 'R']);
});

test('Epic (702.50a, Enduring Ideal): no more spells, and a copy each upkeep for the rest of the game', () => {
  let s = table([{ hand: ['Enduring Ideal', 'Lightning Bolt'], battlefield: [...Array(7).fill('Plains'), 'Mountain'], library: ['Glorious Anthem', 'Glorious Anthem', 'Island', 'Island', 'Island'] }, {}, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Enduring Ideal')));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const anthems = () => s.battlefield.filter(id => s.objs[id].def === 'glorious anthem').length;
  assert.equal(anthems(), 1);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'Lightning Bolt can no longer be cast');
  s = toStep(s, 0, 'upkeep');
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(anthems(), 2, 'the copy searched again');
  assert.equal(s.players[0].epic.length, 1, 'the copy has no epic of its own');
});

test('Count$NumInAllHands (Multani), Count$UnlockedDoors, NotDefinedOriginalHost', () => {
  const s = table([{ hand: ['Island', 'Island'], battlefield: ['Central Elevator // Promising Stairs', 'Ornithopter', 'Ornithopter'] }, { hand: ['Island'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Count$NumInAllHands'), 3);
  s.objs[find(s, 'Central Elevator')].face = 2;
  assert.equal(amount(s, sa, 'Count$UnlockedDoors'), 2, 'both doors');
  const [a, b] = s.battlefield.filter(id => s.objs[id].def === 'ornithopter');
  assert.equal(valid(s, b, 'Artifact.NotDefinedOriginalHost', { ...sa, host: a }), true);
  assert.equal(valid(s, a, 'Artifact.NotDefinedOriginalHost', { ...sa, host: a }), false);
});

test('TriggeredCard$Converge (Magmablood Archaic): +1/+0 for each color spent on the instant', () => {
  let s = table([{ hand: ['Electrolyze'], battlefield: ['Magmablood Archaic', 'Island', 'Mountain', 'Mountain'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  const arch = find(s, 'Magmablood Archaic');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  for (let i = 0; i < 10 && s.stack.length > 1; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(ch(s, s.objs[arch]).p, 4, 'U and R spent: +2/+0');
});

test('ExiledByYou (Evelyn, the Covetous): play a card exiled by your ability, not one exiled otherwise', () => {
  let s = table([{ hand: ['Evelyn, the Covetous'], battlefield: Array(7).fill('Swamp'), library: ['Island'] }, { library: ['Grizzly Bears', 'Hill Giant'], exile: [] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 12 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const bears = find(s, 'Grizzly Bears', 'exile');
  assert.equal(s.objs[bears].exiledBy, 0);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === bears), 'the opponent\u2019s card, exiled by Evelyn');
  s.objs[bears].exiledBy = 1;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === bears), 'exiled by someone else');
});

test('PutCounterAll ValidZone Exile (Dust of Moments), Clone CloneZone (Permeating Mass)', () => {
  let s = table([{ hand: ['Dust of Moments', 'Ancestral Vision'], battlefield: ['Plains', 'Plains', 'Plains', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'suspend'));
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  const av = find(s, 'Ancestral Vision', 'exile'), before = s.objs[av].counters.TIME;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && s.decision; i++) s = s.decision.ask.kind === 'mode' ? answer(s, [1]) : answerDefault(s);
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(s.objs[av].counters.TIME, before + 2, 'two time counters added in exile');
  let t = table([{ battlefield: ['Permeating Mass'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  t.objs[find(t, 'Permeating Mass')].since = -1;
  while (t.decision?.ask.kind !== 'attackers') t = t.decision ? answerDefault(t) : pass(t);
  t = answer(t, [{ id: find(t, 'Permeating Mass'), target: 'p1' }]);
  while (t.decision?.ask.kind !== 'blockers') t = t.decision ? answerDefault(t) : pass(t);
  t = answer(t, [{ id: find(t, 'Grizzly Bears'), attacker: find(t, 'Permeating Mass') }]);
  for (let i = 0; i < 30 && t.turn.step !== 'main2'; i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.equal(t.battlefield.filter(id => ch(t, t.objs[id]).name === 'Permeating Mass').length, 2, 'the Bears became a copy');
});

test('RepeatEach NextTurnForEachPlayer (Sphinx\u2019s Decree): opponents can\u2019t cast instants during their next turn only', () => {
  let s = table([{ hand: ['Sphinx\'s Decree'], battlefield: ['Plains', 'Plains'] }, { hand: ['Lightning Bolt', 'Lightning Bolt'], battlefield: ['Mountain', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (s.stack.length || s.decision); i++) s = s.decision ? answerDefault(s) : passRound(s);
  const bolt = () => legalActions({ ...s, turn: { ...s.turn, priority: 1 } }, 1).some(a => a.type === 'cast');
  assert.equal(bolt(), true, 'still my turn: the opponent may respond');
  s = toStep(s, 1, 'main1');
  assert.equal(bolt(), false, 'during their next turn');
  s = toStep(s, 2, 'main1');
  assert.equal(bolt(), true, 'after their turn');
});

test('canProduceManaColor (106.7, Break the Ice): a land that could produce {C}', () => {
  const s = table([{ battlefield: ['Wastes', 'Plains'] }]);
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(valid(s, find(s, 'Wastes'), 'Land.canProduceManaColor Colorless', sa), true);
  assert.equal(valid(s, find(s, 'Plains'), 'Land.canProduceManaColor Colorless', sa), false);
  assert.equal(valid(s, find(s, 'Plains'), 'Land.canProduceManaColor White', sa), true);
});

test('Blaze of Glory: DefendingPlayerCtrl before attacks, Pump CanBlockAny', () => {
  let s = table([{ hand: ['Blaze of Glory'], battlefield: ['Plains', 'Grizzly Bears'] }, { battlefield: ['Wall of Stone'] }], { step: 'begincombat' });
  const wall = find(s, 'Wall of Stone');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  for (let i = 0; i < 10 && s.stack.length; i++) s = s.decision ? answerDefault(s) : passRound(s);
  assert.equal(ch(s, s.objs[wall]).extraBlocks, Infinity, 'the Wall, not my own Bears, was the target');
});

test('small props: withMoreLandsThanYou, wasDealtDamageThisTurnBySource, dealtDamagetoAny, EnteredUnder, PlayerCountOther$HighestValid, TriggeredCardController$ValidGraveyard', () => {
  const s = table([{ battlefield: ['Wicked Akuba', 'Mountain', 'Grizzly Bears'], graveyard: ['Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Mountain', 'Mountain', 'Hill Giant', 'Hill Giant'] }, {}], { step: 'main1' });
  const akuba = find(s, 'Wicked Akuba'), sa = { ctrl: 0, src: akuba, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(valid(s, 'p1', 'Player.withMoreLandsThanYou', sa), true);
  assert.equal(valid(s, 'p2', 'Player.withMoreLandsThanYou', sa), false);
  assert.equal(valid(s, 'p1', 'Player.wasDealtDamageThisTurnBySource', sa), false);
  assert.equal(valid(s, akuba, 'Card.dealtDamagetoAny', sa), false);
  dealDamage(s, akuba, 'p1', 3);
  assert.equal(valid(s, 'p1', 'Player.wasDealtDamageThisTurnBySource', sa), true);
  assert.equal(valid(s, 'p1', 'Player.wasDealtDamageThisTurnBySource GE10', sa), false);
  assert.equal(valid(s, akuba, 'Card.dealtDamagetoAny', sa), true);
  const elves = move(s, s.players[0].hand[0] ?? find(s, 'Grizzly Bears', 'graveyard'), 'battlefield');
  assert.equal(valid(s, elves.id, 'Creature.EnteredUnder You', sa), true);
  assert.equal(valid(s, elves.id, 'Creature.EnteredUnder You', { ...sa, ctrl: 1 }), false);
  assert.equal(amount(s, sa, 'PlayerCountOther$HighestValid Creature.YouCtrl'), 2, 'the opponent with two Hill Giants');
  assert.equal(amount(s, { ...sa, ctrl: 1, trig: { Card: [akuba] } }, 'TriggeredCardController$ValidGraveyard Creature.YouOwn'), 1, 'counted in the graveyard of that card\u2019s controller (Hill Giant)');
});

test('Token RememberSource (Gutter Grime), Duration UntilTargetedUntaps (Braided Net), Moved ExcludeDestination', () => {
  let s = table([{ battlefield: ['Gutter Grime', 'Grizzly Bears'] }, {}], { step: 'main1' });
  dealDamage(s, find(s, 'Gutter Grime'), find(s, 'Grizzly Bears'), 5); s = drain(s);
  const ooze = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Ooze');
  assert.equal(ch(s, s.objs[ooze]).p, 1, 'one slime counter on Gutter Grime');
  let t = table([{ battlefield: ['Braided Net', 'Island'] }, { battlefield: ['Prodigal Sorcerer'] }], { step: 'main1' });
  const net = find(t, 'Braided Net'), tim = find(t, 'Prodigal Sorcerer');
  t.objs[net].since = -1; t.objs[net].counters = { NET: 3 };
  t = act(t, 0, legalActions(t, 0).find(a => a.type === 'activate' && a.id === net));
  for (let i = 0; i < 10 && t.decision; i++) t = answerDefault(t);
  t = drain(t);
  assert.equal(t.objs[tim].tapped, true);
  assert.ok(t.command.some(id => t.objs[id].effect && t.objs[id].dependsOn === tim), 'the effect depends on the tapped target');
  t = toStep(t, 1, 'main1');
  assert.ok(!t.command.some(id => t.objs[id].effect && t.objs[id].dependsOn === tim), 'ends when it untaps');
  let u = table([{ battlefield: ['Elemental Expressionist', 'Grizzly Bears', 'Mountain'], hand: ['Shock'] }, {}], { step: 'main1' });
  const bears = find(u, 'Grizzly Bears');
  u = act(u, 0, { type: 'cast', id: find(u, 'Shock') });
  for (let i = 0; i < 20 && (u.stack.length || u.decision); i++) u = u.decision ? (u.decision.ask.prompt.includes('target creature you control') ? answer(u, [bears]) : answerDefault(u)) : passRound(u);
  dealDamage(u, find(u, 'Elemental Expressionist'), bears, 5); u = drain(u);
  assert.ok(find(u, 'Grizzly Bears', 'exile'), 'would die: exiled instead');
  assert.ok(u.battlefield.some(id => ch(u, u.objs[id]).name === 'Elemental'), 'the exile trigger made the 4/4');
});

test('CantBeActivated Phases (Hand to Hand): no non-mana abilities during combat; HasPropertywithMoreLandsThanYou count', () => {
  let s = table([{ battlefield: ['Hand to Hand', 'Prodigal Sorcerer', 'Island'] }, { battlefield: ['Mountain', 'Mountain'] }, {}], { step: 'main1' });
  const tim = find(s, 'Prodigal Sorcerer'); s.objs[tim].since = -1;
  const can = () => legalActions(s, 0).some(a => a.type === 'activate' && a.id === tim);
  assert.equal(can(), true, 'main phase');
  s = toStep(s, 0, 'begincombat');
  assert.equal(can(), false, 'during combat');
  const sa = { ctrl: 0, src: tim, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'PlayerCountOpponents$HasPropertywithMoreLandsThanYou'), 1, 'one opponent with more lands');
});

test('DelayedTrigger UpcomingTurn (Wall of Dust): the blocked creature can\u2019t attack during its controller\u2019s next turn', () => {
  let s = table([{ battlefield: ['Wall of Dust'] }, { battlefield: ['Grizzly Bears'] }], { active: 1, step: 'main1' });
  const bears = find(s, 'Grizzly Bears'); s.objs[bears].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p0' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Wall of Dust'), attacker: bears }]);
  s = toStep(s, 1, 'main1');
  assert.equal(canAttack(s, s.objs[bears]), false, 'its controller\u2019s next turn');
  s = toStep(s, 0, 'main1'); s = toStep(s, 1, 'main1');
  assert.equal(canAttack(s, s.objs[bears]), true, 'the turn after');
});

test('GainControl Chooser (Infernal Denizen): without two Swamps the opponent may take a creature of their choice', () => {
  let s = table([{ battlefield: ['Infernal Denizen', 'Swamp', 'Grizzly Bears', 'Hill Giant'] }, {}], { active: 1, step: 'end' });
  const seen = [];
  for (let i = 0; i < 40 && !(s.turn.active === 0 && s.turn.step === 'draw'); i++) {
    if (s.decision) { seen.push([s.decision.seat, s.decision.ask.kind]); s = s.decision.seat === 1 && s.decision.ask.kind === 'choose' && s.decision.ask.prompt.includes('Kontrolle') ? answer(s, [find(s, 'Hill Giant')]) : answerDefault(s); } else s = pass(s);
  }
  assert.ok(seen.some(([q, k]) => q === 1 && k === 'yesno') && !seen.some(([q, k]) => q === 0 && k === 'yesno'), 'the opponent decides');
  assert.equal(s.objs[find(s, 'Hill Giant')].ctrl, 1, 'the opponent took the creature they chose');
  assert.equal(s.objs[find(s, 'Infernal Denizen')].tapped, true);
});

test('ChooseCard ControlAndNot + Secretly (Call to the Void); ChooseType Secretly + cost RevealChosen (A Killer Among Us)', () => {
  let s = table([{ hand: ['Call to the Void'], battlefield: [...lands('Swamp', 5), 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Elvish Visionary', 'Llanowar Elves'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Call to the Void') });
  s = drain(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Creature')).length, 2, 'each player chose one own and one other creature: two survive');
  let t = table([{ hand: ['A Killer Among Us'], battlefield: lands('Forest', 5) }, {}], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'A Killer Among Us') });
  t = drain(t);
  const k = find(t, 'A Killer Among Us');
  assert.ok(t.objs[k].chosen?.type, 'a type was chosen');
  assert.ok(!(t.log || []).some(l => l.endsWith(`wählt ${t.objs[k].chosen.type}`)), 'not shown in the log');
});

test('TargetsWithSharedCardType (Daring Thief): only a permanent that shares a card type with the first target', () => {
  let s = table([{ battlefield: ['Daring Thief', 'Grizzly Bears'] }, { battlefield: ['Sol Ring', 'Hill Giant'] }], { active: 1, step: 'end' });
  s.objs[find(s, 'Daring Thief')].tapped = true;
  const asked = [];
  for (let i = 0; i < 40 && !(s.turn.active === 0 && s.turn.step === 'main1'); i++) {
    if (s.decision) { if (s.decision.ask.prompt?.includes('shares a card type')) asked.push(s.decision.ask.options); s = s.decision.ask.prompt?.includes('nonland permanent you control') ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s); } else s = pass(s);
  }
  assert.equal(asked.length, 0, 'only the Hill Giant qualifies: no choice');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 1, 'exchanged');
  assert.equal(s.objs[find(s, 'Hill Giant')].ctrl, 0, 'with the creature, not the artifact');
});

test('ReduceCost ValidSpell Spell.isCastFaceDown (Dream Chisel): a face-down spell costs {1} less', () => {
  let s = table([{ hand: ['Grim Haruspex'], battlefield: ['Dream Chisel', ...lands('Swamp', 3)] }, {}], { step: 'main1' });
  const morph = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph');
  assert.ok(morph, 'face-down cast offered');
  s = act(s, 0, morph);
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 2, 'two lands for {2}');
  const t = table([{ hand: ['Grim Haruspex'], battlefield: ['Dream Chisel', ...lands('Swamp', 2)] }, {}], { step: 'main1' });
  assert.ok(legalActions(t, 0).some(a => a.type === 'cast' && a.alt === 'Morph'), 'offered with two lands');
});

test('Count$Night, LifeLostLastTurn, hasNonManaActivatedAbility', () => {
  let s = table([{ battlefield: ['Prodigal Sorcerer', 'Llanowar Elves'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Prodigal Sorcerer'), svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Count$Night.2.0'), 0);
  s.dayNight = 'night';
  assert.equal(amount(s, sa, 'Count$Night.2.0'), 2);
  assert.equal(valid(s, find(s, 'Prodigal Sorcerer'), 'Creature.hasNonManaActivatedAbility', sa), true);
  assert.equal(valid(s, find(s, 'Llanowar Elves'), 'Creature.hasNonManaActivatedAbility', sa), false);
  dealDamage(s, find(s, 'Prodigal Sorcerer'), 'p1', 1); s = drain(s);
  assert.equal(amount(s, sa, 'PlayerCountOpponents$LifeLostLastTurn'), 0, 'this turn, not last turn');
  s = toStep(s, 1, 'main1');
  assert.equal(amount(s, sa, 'PlayerCountOpponents$LifeLostLastTurn'), 1, 'lost 1 last turn');
});

test('Vote Secretly (Elrond): no vote shown until all have voted', () => {
  let s = table([{ hand: ['Elrond of the White Council'], battlefield: [...lands('Island', 4), 'Forest'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Elrond of the White Council') });
  s = drain(s);
  assert.ok(!(s.log || []).some(l => l.includes('stimmt für')), 'no single vote in the log');
  assert.ok((s.log || []).some(l => l.startsWith('Stimmen aufgedeckt')), 'revealed together');
});

test('Pump LeaveBattlefield Exile (Dreams of the Dead): the returned creature is exiled when it would leave', () => {
  let s = table([{ battlefield: ['Dreams of the Dead', 'Island', 'Island'], graveyard: ['Black Knight'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Dreams of the Dead')));
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  s = drain(s);
  const k = find(s, 'Black Knight', 'battlefield');
  dealDamage(s, find(s, 'Dreams of the Dead'), k, 5); s = drain(s);
  assert.ok(find(s, 'Black Knight', 'exile'), 'exiled instead of dying');
});

test('PutCounter RemovePhase Cleanup (Bounty of the Hunt): the counters go away at the next cleanup step', () => {
  let s = table([{ hand: ['Bounty of the Hunt'], battlefield: [...lands('Forest', 5), 'Grizzly Bears'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && !a.alt));
  for (let i = 0; i < 10 && s.decision; i++) s = answerDefault(s);
  s = drain(s);
  assert.equal(s.objs[bears].counters?.P1P1, 3);
  s = toStep(s, 1, 'upkeep');
  assert.ok(!(s.objs[bears].counters?.P1P1 > 0), 'removed at cleanup');
});

test('PutCounter RemovePhase End of Turn (Shambling Swarm): the -1/-1 counters go away at the next end step', () => {
  let s = table([{ battlefield: ['Shambling Swarm'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  const giant = find(s, 'Craw Wurm');
  dealDamage(s, giant, find(s, 'Shambling Swarm'), 5); s = drain(s);
  assert.equal(s.objs[giant].counters?.M1M1, 3, 'all three on the Giant');
  s = toStep(s, 1, 'upkeep');
  assert.ok(!(s.objs[giant].counters?.M1M1 > 0), 'removed at the end step');
});

test('TriggeredDefendingPlayer, ChosenColorSource, LastStateGraveyardWithFallback', () => {
  const s = table([{ battlefield: ['Electryte', 'Sol Ring'], graveyard: ['Aether Burst'] }, { battlefield: ['Grizzly Bears'], graveyard: ['Aether Burst'] }, {}], { step: 'main1' });
  const el = find(s, 'Electryte'), sa = { ctrl: 0, src: el, svars: {}, remembered: [], targets: {}, chain: [], chosen: { color: 'G' } };
  s.combat = { attackers: { [el]: { target: 'p1' } }, blockers: {} };
  assert.equal(valid(s, 'p1', 'Player.TriggeredDefendingPlayer', sa), true);
  assert.equal(valid(s, 'p2', 'Player.TriggeredDefendingPlayer', sa), false);
  delete s.combat;
  assert.equal(valid(s, find(s, 'Grizzly Bears'), 'Card.ChosenColorSource', sa), true);
  assert.equal(valid(s, el, 'Card.ChosenColorSource', sa), false);
  assert.equal(amount(s, sa, 'Count$LastStateGraveyardWithFallback Card.namedAether_Burst/Plus.1'), 3, 'one plus two in all graveyards');
});

test('Condition$ Evolve (Evolving Adaptive): only a bigger creature adds an oil counter', () => {
  let s = table([{ battlefield: ['Evolving Adaptive'], hand: ['Llanowar Elves', 'Craw Wurm'] }, {}], { step: 'main1' });
  const ea = find(s, 'Evolving Adaptive'), oil = () => s.objs[ea].counters?.OIL || 0;
  s.objs[ea].counters = { OIL: 1 }; const before = oil(); // it enters with one (placed here without entering)
  move(s, find(s, 'Llanowar Elves'), 'battlefield'); s = drain(s);
  assert.equal(oil(), before, 'the Elves are smaller');
  move(s, find(s, 'Craw Wurm'), 'battlefield'); s = drain(s);
  assert.equal(oil(), before + 1, 'the Wurm is bigger');
});

test('ChooseType ChooseType2 (Illusionary Terrain): basic lands of the first type become the second', () => {
  let s = table([{ hand: ['Illusionary Terrain'], battlefield: ['Island', 'Island', 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Illusionary Terrain') });
  const picks = ['Mountain', 'Swamp'];
  for (let i = 0; i < 20 && (s.stack.length || s.decision); i++) {
    if (s.decision?.ask.kind === 'mode' && picks.length) { const opts = s.decision.ask.options.map(o => o.label); s = answer(s, [opts.indexOf(picks.shift())]); }
    else s = s.decision ? answerDefault(s) : passRound(s);
  }
  const m = find(s, 'Mountain');
  assert.deepEqual(ch(s, s.objs[m]).subtypes, ['Swamp'], 'the Mountain is a Swamp now');
});

test('AnnounceType (601.2b): Bargaining Table names an opponent, Aphetto Dredging a creature type before targets', () => {
  let s = table([{ battlefield: ['Bargaining Table', 'Island', 'Island', 'Island'] }, { hand: ['Island', 'Island', 'Island'] }, { hand: ['Island'] }], { step: 'main1' });
  s.objs[find(s, 'Bargaining Table')].since = -1;
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Bargaining Table'));
  s = act(s, 0, a);
  const seen = [];
  for (let i = 0; i < 10 && s.decision; i++) { seen.push(s.decision.ask.prompt); s = answerDefault(s); }
  assert.ok(seen.includes('Gegner ansagen'));
  assert.equal(s.objs[find(s, 'Bargaining Table')].chosen.player, 'p1', 'the default: the opponent with most cards');
  let t = table([{ hand: ['Aphetto Dredging'], battlefield: lands('Swamp', 4), graveyard: ['Grizzly Bears', 'Llanowar Elves', 'Elvish Visionary'] }, {}], { step: 'main1' });
  t = act(t, 0, { type: 'cast', id: find(t, 'Aphetto Dredging') });
  t = answerDefault(t); // the most common type: Elf
  assert.deepEqual(t.decision.ask.options, [find(t, 'Llanowar Elves'), find(t, 'Elvish Visionary')], 'only the Elves are targets');
  t = drain(answer(t, t.decision.ask.options));
  assert.equal(t.players[0].hand.length, 2, 'both Elves came back');
});

test('attackedThisCombat GE3 (Kytheon): transforms only if at least two other creatures attacked too', () => {
  const run = others => {
    let s = table([{ battlefield: ['Kytheon, Hero of Akros', ...others] }, {}], { step: 'main1' });
    for (const id of s.battlefield) s.objs[id].since = -1;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, s.battlefield.map(id => ({ id, target: 'p1' })));
    for (let i = 0; i < 40 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.some(id => ch(s, s.objs[id]).name === 'Gideon, Battle-Forged');
  };
  assert.equal(run(['Grizzly Bears']), false, 'one other attacker');
  assert.equal(run(['Grizzly Bears', 'Llanowar Elves']), true, 'two other attackers');
});

test('205.3m: Time Lord is one creature type of two words', () => {
  const s = table([{ battlefield: ['The Tenth Doctor', 'Grizzly Bears'] }]);
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] }, doc = find(s, 'The Tenth Doctor');
  assert.deepEqual(ch(s, s.objs[doc]).subtypes, ['Time Lord', 'Doctor']);
  assert.equal(valid(s, doc, 'Creature.Time Lord', sa), true);
  assert.equal(valid(s, find(s, 'Grizzly Bears'), 'Time Lord.YouCtrl', sa), false);
});

test('Defined LastCastThisTurn (Mana Maze): no spell sharing a color with the last one cast this turn', () => {
  let s = table([{ battlefield: ['Mana Maze', ...lands('Mountain', 2), 'Forest'], hand: ['Shock', 'Lightning Bolt', 'Giant Growth'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock') });
  for (let i = 0; i < 5 && s.decision; i++) s = answerDefault(s);
  s = drain(s);
  const castable = n => legalActions(s, 0).some(a => a.type === 'cast' && a.id === find(s, n));
  assert.equal(castable('Lightning Bolt'), false, 'red like Shock');
  assert.equal(castable('Giant Growth'), true, 'green');
});

test('SharesColorWith ActivationColor (Protective Sphere): only sources of the color of the mana spent', () => {
  let s = table([{ battlefield: ['Protective Sphere', 'Mountain'] }, { battlefield: ['Grizzly Bears', 'Goblin Piker'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Protective Sphere')));
  s = drain(s);
  assert.deepEqual(s.objs[find(s, 'Protective Sphere')].chosen.cards, [find(s, 'Goblin Piker')], 'paid with red: the Goblin is the only choice, not the green Bears');
});

test("withDoctor's companion (Rose Noble): a keyword of two words", () => {
  const s = table([{ battlefield: ['Ace, Fearless Rebel', 'Grizzly Bears'] }]);
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(valid(s, find(s, 'Ace, Fearless Rebel'), "Creature.withDoctor's companion", sa), true);
  assert.equal(valid(s, find(s, 'Grizzly Bears'), "Creature.withDoctor's companion", sa), false);
});

test('Cosmos Charger: foretelling costs {1} less (Static.Foretelling) and works on any player\u2019s turn (ForetellAnyTurn)', () => {
  let s = table([{ battlefield: ['Cosmos Charger', 'Island'], hand: ['Saw It Coming'] }, {}], { active: 1, step: 'main1' });
  const f = legalActions({ ...s, turn: { ...s.turn, priority: 0 } }, 0).find(a => a.type === 'foretell');
  assert.ok(f, 'offered on the opponent\u2019s turn with one land');
  const t = table([{ battlefield: ['Island'], hand: ['Saw It Coming'] }, {}], { active: 1, step: 'main1' });
  assert.ok(!legalActions({ ...t, turn: { ...t.turn, priority: 0 } }, 0).some(a => a.type === 'foretell'), 'not without Cosmos Charger');
});

test('combat and misc props: attackingAlone, ControllerControlsIsland, blockedRemembered, hasKeywordEnchant:Creature, DomainPlayer', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest'] }, { battlefield: ['Craw Wurm', 'Mountain'], hand: ['Pacifism'] }], { step: 'main1' });
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [], targets: {}, chain: [] };
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant'), wurm = find(s, 'Craw Wurm');
  assert.equal(valid(s, bears, 'Creature.ControllerControlsIsland', sa), true);
  assert.equal(valid(s, wurm, 'Creature.ControllerControlsIsland', sa), false);
  assert.equal(valid(s, find(s, 'Pacifism', 'hand'), 'Aura.hasKeywordEnchant:Creature', sa), true);
  assert.equal(amount(s, sa, 'Player$DomainPlayer'), 3, 'Island + Forest of P1, Mountain of P2');
  s = { ...s, combat: { attackers: { [bears]: { target: 'p1', blockers: [] } }, blockers: {} } };
  assert.equal(valid(s, bears, 'Creature.attackingAlone', sa), true);
  s = { ...s, combat: { attackers: { [bears]: { target: 'p1', blockers: [] }, [giant]: { target: 'p1', blockers: [] } }, blockers: {} } };
  assert.equal(valid(s, bears, 'Creature.attackingAlone', sa), false);
  s.turn.record = { activated: [], resolved: {}, blocks: [[wurm, bears]] };
  assert.equal(valid(s, wurm, 'Creature.blockedRemembered', { ...sa, remembered: [bears] }), true);
  assert.equal(valid(s, bears, 'Creature.blockedByRemembered', { ...sa, remembered: [wurm] }), true);
  assert.equal(valid(s, giant, 'Creature.blockedRemembered', { ...sa, remembered: [bears] }), false);
});

test('spectacle (702.137): Rafter Demon knows its spectacle cost was paid', () => {
  let s = table([{ battlefield: lands('Swamp', 3).concat(lands('Mountain', 2)), hand: ['Rafter Demon'] }, { hand: ['Grizzly Bears'] }], { step: 'main1' });
  s.players[1].lostLife = 1;
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Spectacle');
  assert.ok(cast, 'spectacle offered after an opponent lost life');
  s = drain(act(s, 0, cast));
  assert.equal(s.players[1].hand.length, 0, 'the opponent discarded');
});

test('Above/DirectlyAbove (Krovikan Horror): a creature card directly above it in the graveyard', () => {
  const s = table([{ graveyard: ['Krovikan Horror', 'Grizzly Bears', 'Hill Giant'] }]);
  const sa = { ctrl: 0, src: find(s, 'Krovikan Horror', 'graveyard'), svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(valid(s, find(s, 'Grizzly Bears', 'graveyard'), 'Creature.YouOwn+DirectlyAbove', sa), true, 'the graveyard lists bottom first');
  assert.equal(valid(s, find(s, 'Hill Giant', 'graveyard'), 'Creature.YouOwn+Above', sa), true);
  assert.equal(valid(s, find(s, 'Hill Giant', 'graveyard'), 'Creature.YouOwn+DirectlyAbove', sa), false);
});

test('Untap ReplaceWith (Bewitching Leechcraft): remove a +1/+1 counter instead of untapping; then untap', () => {
  const run = counters => {
    let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: lands('Island', 2), hand: ['Bewitching Leechcraft'] }], { active: 1, step: 'main1' });
    const bears = find(s, 'Grizzly Bears');
    if (counters) s.objs[bears].counters = { P1P1: counters };
    s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
    s = drain(s);
    assert.ok(s.objs[bears].tapped, 'tapped as it enters');
    s = toStep(s, 0, 'upkeep');
    return s.objs[bears];
  };
  assert.ok(run(0).tapped, 'no counter: stays tapped');
  const b = run(2);
  assert.ok(!b.tapped, 'a counter removed: untapped');
  assert.equal(b.counters.P1P1, 1);
});

test('106.6 mana for special actions: Karfell Harbinger (Static.Foretelling), Creeping Peeper (Static.isTurnFaceUp)', () => {
  let s = table([{ battlefield: ['Karfell Harbinger', 'Island'], hand: ['Saw It Coming'] }], { step: 'main1' });
  assert.ok(legalActions(s, 0).some(a => a.type === 'foretell'), 'Harbinger mana pays for foretelling');
  s = table([{ battlefield: ['Karfell Harbinger', 'Island'], hand: ['Grizzly Bears'] }], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'but not for a creature spell');
  const morph = extra => {
    let s = table([{ battlefield: lands('Plains', 3).concat(extra), hand: ['Exalted Angel'] }], { step: 'main1' });
    s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph')));
    for (const x of s.battlefield) s.objs[x].tapped = false;
    return legalActions(s, 0).some(a => a.type === 'turnUp');
  };
  assert.ok(!morph([]), 'three Plains: {2}{W}{W} is too much');
  assert.ok(morph(['Creeping Peeper']), 'with Creeping Peeper: four mana, one only for turning face up');
});

test('BecomesBlocked (509.1h, Curtain of Light): the attacker is blocked by nothing and deals no combat damage', () => {
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: lands('Plains', 2), hand: ['Curtain of Light'] }], { step: 'begincombat' });
  const bears = find(s, 'Grizzly Bears');
  s = passRound(s);
  s = answer(s, [{ id: bears, target: 'p1' }]);
  for (let i = 0; i < 30 && !(s.turn.step === 'blockers' && s.turn.priority === 1 && !s.decision); i++) s = s.decision ? answerDefault(s) : pass(s);
  const cast = legalActions(s, 1).find(a => a.type === 'cast');
  assert.ok(cast, 'castable after blockers');
  s = drain(act(s, 1, cast));
  assert.equal(s.combat.attackers[bears].blocked, true);
  while (s.turn.step !== 'endcombat' && s.turn.step !== 'main2') s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 40, 'no damage');
});

test('small forms: ExileFromGrave<2/card> (Psychatog), Pump ValidCard$ Card.Self (Lightning Mare), "CARDNAME can\u2019t attack or block." (Grakk)', () => {
  let s = table([{ battlefield: ['Psychatog', 'Lightning Mare', 'Grakk the Pacifist', ...lands('Mountain', 2)], graveyard: ['Grizzly Bears', 'Island'] }], { step: 'main1' });
  const tog = find(s, 'Psychatog');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === tog)));
  assert.equal(ch(s, s.objs[tog]).p, 2, 'Psychatog 1/2 gets +1/+1');
  assert.equal(s.players[0].graveyard.length, 0, 'two cards exiled');
  const mare = find(s, 'Lightning Mare');
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === mare)));
  assert.equal(ch(s, s.objs[mare]).p, 4, 'Lightning Mare 3/1 gets +1/+0');
});

test('ChooseCard EachBasicType (Global Ruin): each player keeps one land of each basic type, sacrifices the rest', () => {
  let s = table([{ battlefield: [...lands('Plains', 5), 'Island', 'Island'], hand: ['Global Ruin'] }, { battlefield: ['Forest', 'Forest', 'Mountain'] }], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  const left = seat => s.battlefield.filter(id => s.objs[id].ctrl === seat).map(id => ch(s, s.objs[id]).name).sort();
  assert.deepEqual(left(0), ['Island', 'Plains']);
  assert.deepEqual(left(1), ['Forest', 'Mountain']);
});

test("615.7 shields that count down: Harm's Way redirects the next 2 damage, over two events", () => {
  let s = table([{ battlefield: lands('Plains', 1), hand: ["Harm's Way"] }, { battlefield: ['Prodigal Pyromancer', 'Craw Wurm'] }], { step: 'main1' });
  const pyro = find(s, 'Prodigal Pyromancer'), wurm = find(s, 'Craw Wurm');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? passRound(s) : answer(s, q.options.includes(pyro) && !q.options.includes('p0') ? [pyro] : q.options.includes(wurm) ? [wurm] : q.default);
  }
  assert.equal(s.command.filter(id => s.objs[id].effect).length, 1, 'shield up');
  dealDamage(s, pyro, 'p0', 1);
  assert.deepEqual([s.players[0].life, s.objs[wurm].damage], [40, 1], 'first 1: to the Wurm');
  dealDamage(s, pyro, 'p0', 3);
  assert.deepEqual([s.players[0].life, s.objs[wurm].damage], [38, 2], 'then 1 more redirected, 2 to me; the shield is used up');
  dealDamage(s, pyro, 'p0', 1);
  assert.equal(s.players[0].life, 37, 'used up');
});

test('615.7 DivideShield (Divine Deflection): prevent the next X damage, then deal that much', () => {
  let s = table([{ battlefield: lands('Plains', 4), hand: ['Divine Deflection'] }, { battlefield: ['Prodigal Pyromancer'] }], { step: 'main1' });
  const pyro = find(s, 'Prodigal Pyromancer');
  s = act(s, 0, { ...legalActions(s, 0).find(a => a.type === 'cast'), x: 2 });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? passRound(s) : answer(s, q.kind === 'number' ? 2 : q.options.includes('p1') ? ['p1'] : q.default); }
  dealDamage(s, pyro, 'p0', 3);
  assert.deepEqual([s.players[0].life, s.players[1].life], [39, 38], '2 prevented and dealt to the opponent, 1 to me');
});

test('cost ChooseCreatureType (Caller of the Hunt): the type chosen while casting stays with the permanent', () => {
  let s = table([{ battlefield: [...lands('Forest', 3), 'Grizzly Bears', 'Grizzly Bears'], hand: ['Caller of the Hunt'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  assert.equal(s.decision?.ask.kind, 'mode');
  const bear = s.decision.ask.options.find(o => o.label === 'Bear');
  assert.equal(s.decision.ask.default[0], bear.i, 'default: the most common creature type on the battlefield');
  s = drain(answer(s, [bear.i]));
  const caller = find(s, 'Caller of the Hunt');
  assert.equal(s.objs[caller].chosen.type, 'Bear');
  assert.equal(ch(s, s.objs[caller]).p, 2);
});

test('TargetsWithRelatedProperty LEPower (Spawnbroker): only a creature with power less than or equal to yours', () => {
  const run = theirs => {
    let s = table([{ battlefield: [...lands('Island', 3), 'Grizzly Bears'], hand: ['Spawnbroker'] }, { battlefield: theirs }], { step: 'main1' });
    const bears = find(s, 'Grizzly Bears');
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
    for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? passRound(s) : answer(s, q.kind === 'yesno' ? true : q.options.includes(bears) ? [bears] : q.default); }
    return s;
  };
  let s = run(['Llanowar Elves', 'Craw Wurm']);
  assert.deepEqual([s.objs[find(s, 'Llanowar Elves')].ctrl, s.objs[find(s, 'Craw Wurm')].ctrl], [0, 1], 'the Elves (1), the only creature with power 2 or less');
  s = run(['Craw Wurm']);
  assert.deepEqual([s.objs[find(s, 'Grizzly Bears')].ctrl, s.objs[find(s, 'Craw Wurm')].ctrl], [0, 1], 'no legal second target: no exchange');
});

test('ValidCause of "enters" replacements: Uphill Battle (opponents\u2019 played creatures), Fetching Garden (played from hand)', () => {
  let s = table([{ battlefield: ['Uphill Battle'] }, { battlefield: lands('Forest', 2), hand: ['Grizzly Bears'] }], { active: 1, step: 'main1' });
  s = drain(act(s, 1, legalActions(s, 1).find(a => a.type === 'cast')));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, true, 'an opponent\u2019s creature spell: enters tapped');
  s = table([{ battlefield: ['Uphill Battle', ...lands('Forest', 2)], hand: ['Grizzly Bears'] }], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, false, 'my own: untapped');
  s = table([{ hand: ['Fetching Garden'] }], { step: 'main1' });
  s = act(s, 0, { type: 'play', id: find(s, 'Fetching Garden', 'hand') });
  assert.equal(s.objs[find(s, 'Fetching Garden')].tapped, true, 'played from hand: tapped');
});

test('NotedForDiscard (Borderland Explorer): only players who chose to discard do, then search', () => {
  let s = table([{ battlefield: lands('Forest', 2), hand: ['Borderland Explorer', 'Island'], library: ['Plains'] }, { hand: ['Mountain'], library: ['Swamp'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (!q) { s = passRound(s); continue; }
    if (q.kind === 'mode') { const want = s.decision.seat === 0 ? /Discard/ : /Do not/; s = answer(s, [q.options.find(o => want.test(o.label)).i]); continue; }
    s = answerDefault(s);
  }
  assert.deepEqual(s.players[0].hand.map(id => s.objs[id].def), [s.objs[find(s, 'Plains')].def], 'P1 discarded the Island and found the Plains');
  assert.equal(s.players[1].hand.length, 1, 'P2 kept the Mountain and searched nothing');
});

test('Defined NonRememberedOwner: players who own none of the remembered cards, you included', () => {
  const s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }, {}]);
  const sa = { ctrl: 0, src: null, svars: {}, remembered: [find(s, 'Hill Giant')], targets: {}, chain: [] };
  assert.deepEqual(defined(s, sa, 'NonRememberedOwner'), ['p0', 'p2']);
  assert.deepEqual(defined(s, sa, 'OppNonRememberedOwner'), ['p2']);
});

test('cost with a total mana value (Fabrication Foundry: other artifacts with total mana value X)', () => {
  let s = table([{ battlefield: ['Fabrication Foundry', ...lands('Plains', 3), 'Mind Stone', 'Chromatic Star'], graveyard: ['Sol Ring'] }], { step: 'main1' });
  const act0 = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Fabrication Foundry') && !a.manual);
  assert.ok(act0, 'offered');
  s = act(s, 0, act0);
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (!q) { s = passRound(s); continue; }
    if (q.kind === 'number') { s = answer(s, 2); continue; }
    if (q.options.includes(find(s, 'Mind Stone'))) { assert.throws(() => answer(s, [find(s, 'Chromatic Star')]), /Manawert/, 'mana value 1 is not X = 2'); s = answer(s, [find(s, 'Mind Stone')]); continue; }
    s = answerDefault(s);
  }
  assert.ok(find(s, 'Mind Stone', 'exile') != null, 'Mind Stone exiled');
  assert.ok(find(s, 'Sol Ring', 'battlefield') != null, 'Sol Ring (1) returned');
});

test('cost with a total mana value GE30 (The Capitoline Triad): not payable with less in the graveyard', () => {
  const s = table([{ battlefield: ['The Capitoline Triad'], graveyard: ['Sol Ring', 'Mind Stone', 'Darksteel Colossus'] }], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'The Capitoline Triad') && !a.manual), '1 + 2 + 11 < 30');
  let t = table([{ battlefield: ['The Capitoline Triad'], graveyard: ['Sol Ring', 'Darksteel Colossus', 'Darksteel Colossus', 'Darksteel Colossus'] }], { step: 'main1' });
  const a = legalActions(t, 0).find(a => a.type === 'activate' && a.id === find(t, 'The Capitoline Triad') && !a.manual);
  assert.ok(a, '33 or more: offered');
  t = act(t, 0, a);
  const q = t.decision.ask;
  assert.equal(q.default.length, 3, 'default: the three Colossi');
  assert.throws(() => answer(t, q.default.slice(0, 2)), /Manawert/, 'two are not enough');
});

test('NextOpponentToYourLeft (101.4), sharesOwnerWith, wasDealtCombatDamageThisTurnBySourceTimes', () => {
  const s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'], graveyard: ['Craw Wurm'] }, {}, {}]);
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {}, remembered: [find(s, 'Hill Giant')], targets: {}, chain: [] };
  assert.deepEqual(defined(s, sa, 'NextOpponentToYourLeft'), ['p1']);
  assert.deepEqual(defined(s, { ...sa, ctrl: 3 }, 'NextPlayerToYourLeft'), ['p0']);
  assert.equal(valid(s, find(s, 'Craw Wurm', 'graveyard'), 'Creature.sharesOwnerWith Remembered', sa), true);
  assert.equal(valid(s, find(s, 'Grizzly Bears'), 'Creature.sharesOwnerWith Remembered', sa), false);
  dealDamage(s, sa.src, 'p1', 2, true);
  assert.equal(valid(s, 'p1', 'Player.wasDealtCombatDamageThisTurnBySourceTimes EQ1', sa), true, 'the first time');
  dealDamage(s, sa.src, 'p1', 2, true);
  assert.equal(valid(s, 'p1', 'Player.wasDealtCombatDamageThisTurnBySourceTimes EQ1', sa), false, 'the second time');
});

test('counts: TriggeredSpellAbility>TargetedObjects$Amount (Voracious Bibliophile), PlayerCountDefinedRegistered.Other (Ludevic)', () => {
  const s = table([{ battlefield: ['Grizzly Bears'], hand: ['Shock'] }, { battlefield: ['Hill Giant'] }, {}]);
  const shock = find(s, 'Shock', 'hand');
  s.objs[shock].targets = { A0: ['p1', find(s, 'Hill Giant')], A1: ['p1'] };
  const sa = { ctrl: 0, src: find(s, 'Grizzly Bears'), svars: {}, remembered: [], targets: {}, chain: [], trig: { SpellAbility: [shock] } };
  assert.equal(amount(s, sa, 'TriggeredSpellAbility>TargetedObjects$Amount'), 2, 'two different targets');
  const lud = 'PlayerCountDefinedRegistered.Other$HasPropertyLostLifeThisTurn';
  assert.equal(amount(s, sa, lud), 0);
  s.players[0].lostLife = 2;
  assert.equal(amount(s, sa, lud), 0, 'only you lost life');
  s.players[2].lostLife = 1;
  assert.equal(amount(s, sa, lud), 1);
});

test('small props: Remembered$ChromaSource, dealtDamageToOppThisTurn, Damaged, hasKeywordCARDNAME …', () => {
  const s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant'], graveyard: ['Flame Burst'] }, { battlefield: ['Craw Wurm'] }]);
  const bears = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant'), wurm = find(s, 'Craw Wurm');
  const sa = { ctrl: 0, src: bears, svars: {}, remembered: [wurm], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Remembered$ChromaSource.Green'), 2, 'Craw Wurm {4}{G}{G}');
  assert.equal(amount(s, sa, 'Sacrificed$ChromaSource.Green'), 0);
  dealDamage(s, giant, 'p1', 1);
  dealDamage(s, wurm, bears, 1);
  assert.equal(valid(s, giant, 'Card.dealtDamageToOppThisTurn', sa), true);
  assert.equal(valid(s, bears, 'Card.dealtDamageToOppThisTurn', sa), false);
  assert.equal(valid(s, wurm, 'Creature.Damaged', sa), true, 'it dealt damage to the Bears');
  assert.equal(valid(s, giant, 'Creature.Damaged', sa), false);
  assert.equal(valid(s, find(s, 'Flame Burst', 'graveyard'), 'Card.hasKeywordCARDNAME count as Flame Burst.', sa), false, 'Flame Burst itself has no such keyword (Pyre does)');
});

test('Effect AtEOT (Dark Maze): exile it at the beginning of the next end step', () => {
  let s = table([{ battlefield: ['Dark Maze'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Dark Maze'))));
  assert.equal(s.delayed.length, 1);
  s = drain(toStep(s, 0, 'end'));
  assert.ok(find(s, 'Dark Maze', 'exile') != null, 'exiled at end of turn');
});

test('MustBeBlockedByAll (Marble Priest): all Walls able to block it do so; APlayerHasMoreLifeThanEachOther (Ghazbán Ogre)', () => {
  let s = table([{ battlefield: ['Marble Priest'] }, { battlefield: ['Wall of Wood', 'Grizzly Bears'] }], { step: 'begincombat' });
  const priest = find(s, 'Marble Priest'), wall = find(s, 'Wall of Wood');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: priest, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.default, [{ id: wall, attacker: priest }], 'the Wall must block, the Bears need not');
  assert.throws(() => answer(s, []), /muss/);
  const t = table([{}, {}, {}]);
  const sa = { ctrl: 0, svars: {} };
  assert.equal(conditionsHold(t, sa, { APlayerHasMoreLifeThanEachOther: 'True' }), false, 'all at 40');
  t.players[2].life = 41;
  assert.equal(conditionsHold(t, sa, { APlayerHasMoreLifeThanEachOther: 'True' }), true);
});

test('LookAt (Aven Soulgazer), Pump ThisDefinedAndTgts (Ballroom Brawlers), Attach Chooser (Kudzu)', () => {
  let s = table([{ battlefield: [...lands('Plains', 3), 'Aven Soulgazer'] }, { battlefield: lands('Plains', 3), hand: ['Exalted Angel'] }], { active: 1, step: 'main1' });
  s = drain(act(s, 1, legalActions(s, 1).find(a => a.type === 'cast' && a.alt === 'Morph')));
  const fd = s.battlefield.find(id => s.objs[id].hidden);
  assert.equal(view(s, 0).objs[fd].real, undefined, 'hidden from P1');
  s = pass(s);
  assert.equal(s.turn.priority, 0);
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Aven Soulgazer'))));
  assert.equal(view(s, 0).objs[fd].real?.name, 'Exalted Angel', 'P1 looked at it');
  let b = table([{ battlefield: ['Ballroom Brawlers', 'Grizzly Bears'] }, {}], { step: 'begincombat' });
  const bb = find(b, 'Ballroom Brawlers'), bears = find(b, 'Grizzly Bears');
  while (b.decision?.ask.kind !== 'attackers') b = b.decision ? answerDefault(b) : pass(b);
  b = answer(b, [{ id: bb, target: 'p1' }]);
  for (let i = 0; i < 10 && (b.decision || b.stack.length); i++) { const q = b.decision?.ask; b = !q ? passRound(b) : answer(b, q.kind === 'choose' && q.options.includes(bears) ? [bears] : q.default); }
  assert.ok(hasKw(ch(b, b.objs[bb]), 'First Strike') && hasKw(ch(b, b.objs[bears]), 'First Strike'), 'both gain the chosen keyword');
  let k = table([{ battlefield: lands('Forest', 3), hand: ['Kudzu'] }, { battlefield: ['Plains', 'Island'] }], { step: 'main1' });
  const plains = find(k, 'Plains');
  k = act(k, 0, legalActions(k, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 10 && (k.decision || k.stack.length); i++) { const q = k.decision?.ask; k = !q ? passRound(k) : answer(k, q.options.includes(plains) ? [plains] : q.default); }
  assert.equal(k.objs[find(k, 'Kudzu')].attachedTo, plains);
  tap(k, plains);
  k = passRound(k);
  let seat = null;
  for (let i = 0; i < 10 && (k.decision || k.stack.length); i++) { const q = k.decision?.ask; if (q?.prompt === 'Woran anlegen?') seat = k.decision.seat; k = !q ? passRound(k) : answerDefault(k); }
  assert.equal(seat, 1, 'the destroyed land\u2019s controller chooses');
});

test('RestrictValid$ CumulativeUpkeep (Adarkar Unicorn): its mana pays cumulative upkeep, nothing else', () => {
  let s = table([{ battlefield: ['Adarkar Unicorn', 'Mystic Remora'], hand: ['Opt'] }, {}], { step: 'untap' });
  let asked = null;
  for (let i = 0; i < 20 && s.turn.step !== 'draw'; i++) { const q = s.decision?.ask; if (q?.kind === 'yesno' && /bezahlen/.test(q.prompt)) asked = q.prompt; s = q ? answerDefault(s) : pass(s); }
  assert.match(asked || '', /bezahlen/, 'the upkeep could be paid with the Unicorn');
  assert.ok(find(s, 'Mystic Remora', 'battlefield') != null, 'paid, not sacrificed');
  s = table([{ battlefield: ['Adarkar Unicorn'], hand: ['Opt'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'), 'its mana can\u2019t cast Opt');
});

test('ChangeTargets TargetRestriction$ Player (Rebound): the new target must be a player', () => {
  let s = table([{ hand: ['Rebound'], battlefield: ['Island', 'Island', 'Grizzly Bears'] }, { hand: ['Lightning Bolt'], battlefield: ['Mountain'] }], { active: 1 });
  s.turn.priority = 1;
  s = pass(answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p0']));
  s = passRound(act(s, 0, { type: 'cast', id: find(s, 'Rebound') }));
  assert.equal(s.decision?.ask.kind, 'choose');
  assert.ok(!s.decision.ask.options.includes(find(s, 'Grizzly Bears')) && s.decision.ask.options.includes('p1'), 'players only');
  s = drain(answer(s, ['p1']));
  assert.deepEqual(s.players.map(p => p.life), [40, 37]);
});

test('Assimilate (Borg Queen, Perfection Manifest): onto the battlefield under your control with a +1/+1 counter, a Borg artifact creature', () => {
  let s = table([{ hand: ['Borg Queen, Perfection Manifest'], battlefield: lands('Swamp', 6) }, { graveyard: ['Llanowar Elves'] }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Borg Queen, Perfection Manifest') }));
  const elf = find(s, 'Llanowar Elves', 'battlefield');
  assert.ok(elf != null, 'assimilated');
  const c = ch(s, s.objs[elf]);
  assert.equal(s.objs[elf].ctrl, 0);
  assert.deepEqual([c.p, c.t, c.types.includes('Artifact'), c.subtypes.includes('Borg'), c.subtypes.includes('Elf')], [4, 2, true, true, false], '1/1 + counter, +2/+0 from the Queen as an artifact creature');
});

test('FacesDilemma (Seven of Nine), Count$YouFaceDilemmaThisTurn: choosing modes of a spell is facing a dilemma', () => {
  let s = table([{ hand: ['Abzan Charm'], battlefield: ['Seven of Nine', 'Plains', 'Swamp', 'Forest'], library: ['Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, svars: {} };
  assert.equal(amount(s, sa, 'Count$YouFaceDilemmaThisTurn'), 0);
  s = drain(answer(act(s, 0, { type: 'cast', id: find(s, 'Abzan Charm') }), [1])); // draw two cards, lose 2 life
  assert.equal(amount(s, sa, 'Count$YouFaceDilemmaThisTurn'), 1);
  assert.equal(s.players[0].hand.length, 3, 'two from the Charm, one from Seven of Nine');
});

test('attackedYouCtrlTheirCurrentTurn_Planeswalker (Unstable Glyphbridge): an opponent who attacked a planeswalker you control', () => {
  let s = table([{ battlefield: ['Ajani Goldmane'] }, { battlefield: ['Grizzly Bears'] }], { active: 1, step: 'begincombat' });
  const aj = find(s, 'Ajani Goldmane'), sa = { ctrl: 0, svars: {} }, v = 'Player.Opponent+attackedYouCtrlTheirCurrentTurn_Planeswalker';
  s.objs[aj].counters.LOYALTY = 4;
  assert.equal(valid(s, 'p1', v, sa), false);
  s = passRound(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: aj }]);
  assert.equal(valid(s, 'p1', v, sa), true);
  assert.equal(valid(s, 'p1', 'Player.Opponent+attackedYouTheirCurrentTurn', sa), true, 'the defending player is you (defenderOf)');
});

test('IgnoreEffectCost (116.2d, Leonin Arbiter): pay {2} to ignore it until end of turn', () => {
  let s = table([{ battlefield: ['Leonin Arbiter', ...lands('Forest', 3)], hand: ['Rampant Growth'], library: ['Forest'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Rampant Growth') }));
  assert.equal(s.players[0].library.length, 1, 'can\u2019t search');
  s = table([{ battlefield: ['Leonin Arbiter', ...lands('Forest', 4)], hand: ['Rampant Growth'], library: ['Forest'] }, {}], { step: 'main1' });
  const ig = legalActions(s, 0).find(a => a.type === 'ignore');
  assert.ok(ig, 'offered');
  s = act(s, 0, ig);
  assert.ok(!legalActions(s, 0).some(a => a.type === 'ignore'), 'once is enough this turn');
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Rampant Growth') }));
  assert.equal(s.players[0].library.length, 0, 'searched');
  assert.equal(s.ignoring.length, 1);
});

test('GainsAbilitiesLimitPerTurn (Mairsil, the Pretender): each gained ability once each turn; ActivationLimit counts per ability', () => {
  let s = table([{ battlefield: ['Mairsil, the Pretender', ...lands('Mountain', 3)], hand: ['Shivan Dragon'] }, {}], { step: 'main1' });
  const dragon = move(s, find(s, 'Shivan Dragon', 'hand'), 'exile').id;
  s.objs[dragon].counters = { CAGE: 1 };
  const mairsil = find(s, 'Mairsil, the Pretender');
  const pump = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === mairsil);
  assert.ok(pump(), 'Mairsil has the Dragon\u2019s ability');
  s = drain(act(s, 0, pump()));
  assert.equal(ch(s, s.objs[mairsil]).p, 5, '4/4 + 1');
  assert.equal(pump(), undefined, 'once each turn');
});

test('GainsTriggerAbsOf (Idris, Soul of the TARDIS): the triggered abilities of the card exiled with it', () => {
  let s = table([{ battlefield: ['Idris, Soul of the TARDIS', ...lands('Forest', 2)], hand: ['Soul Warden', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const idris = find(s, 'Idris, Soul of the TARDIS'), warden = move(s, find(s, 'Soul Warden', 'hand'), 'exile').id;
  s.objs[warden].exiledWith = idris;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') }));
  assert.equal(s.players[0].life, 41, 'Idris gains life as Soul Warden would');
});

test('CopyPermanent AttachedTo$ (Domesticated Mammoth): enters with a token copy of Pacifism attached', () => {
  let s = table([{ battlefield: lands('Forest', 2), hand: ['Domesticated Mammoth'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Domesticated Mammoth') }));
  const m = find(s, 'Domesticated Mammoth'), pac = s.battlefield.find(id => s.objs[id].token);
  assert.equal(ch(s, s.objs[pac]).name, 'Pacifism');
  assert.equal(s.objs[pac].attachedTo, m);
});

test('TargetingPlayer$ Player.Opponent + TargetingPlayerControls (Preacher, Fuzz 152): an opponent who controls such a creature chooses', () => {
  let s = table([{ battlefield: ['Preacher'] }, {}, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Preacher'))));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 0, 'P2 has no creature, so P3 chooses');
});

test('Defined$ CounterPutCards (Grub, Storied Matriarch): a tapped and attacking copy of the blighted creature', () => {
  let s = table([{ battlefield: ['Grub, Storied Matriarch', 'Hill Giant'] }, {}], { step: 'begincombat' });
  const grub = find(s, 'Grub, Storied Matriarch'), giant = find(s, 'Hill Giant');
  s.objs[grub].face = 1; // the transformed face attacks with blight
  assert.equal(ch(s, s.objs[grub]).name, 'Grub, Notorious Auntie');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: grub, target: 'p1' }]);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? passRound(s) : answer(s, q.kind === 'choose' && q.options.includes(giant) ? [giant] : q.default); }
  const copy = s.battlefield.find(id => s.objs[id].token);
  assert.ok(copy != null && ch(s, s.objs[copy]).name === 'Hill Giant' && s.objs[copy].tapped && s.combat.attackers[copy], 'a tapped and attacking Hill Giant');
  assert.equal(s.objs[giant].counters.M1M1, 1);
});

test('Beamsplitter Mage (CanTargetOtherCondition, ChooseOnlyOne): copy a spell that targets only it for one other creature you choose', () => {
  let s = table([{ battlefield: ['Beamsplitter Mage', 'Grizzly Bears', 'Llanowar Elves', 'Forest'], hand: ['Giant Growth'] }, {}], { step: 'main1' });
  const mage = find(s, 'Beamsplitter Mage'), elves = find(s, 'Llanowar Elves');
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Giant Growth') }), [mage]);
  let asked = null;
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; if (q?.prompt === 'Für welche Kreatur kopieren?') asked = q.options; s = !q ? passRound(s) : answer(s, q.prompt === 'Für welche Kreatur kopieren?' ? [elves] : q.default); }
  assert.equal(asked?.length, 2, 'Bears or Elves');
  assert.deepEqual([ch(s, s.objs[mage]).p, ch(s, s.objs[elves]).p, ch(s, s.objs[find(s, 'Grizzly Bears')]).p], [5, 4, 2], '2/2 + 3, 1/1 + 3');
});

test('ControlPlayer (724, Mindslaver): you control target player during their next turn; it ends as the next turn begins', () => {
  let s = table([{ battlefield: ['Mindslaver', ...lands('Island', 4)] }, {}], { step: 'main1' });
  s = drain(answer(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Mindslaver'))), ['p1']));
  assert.deepEqual(s.controlNext, [{ seat: 1, by: 0 }]);
  assert.equal(playerController(s, 1), 1, 'not yet: during their next turn');
  s = toStep(s, 1, 'upkeep');
  assert.equal(playerController(s, 1), 0, 'P1 decides for P2');
  assert.equal(playerController(s, 0), 0);
  assert.equal(s.controlNext.length, 0);
  s = toStep(s, 0, 'upkeep');
  assert.equal(playerController(s, 1), 1, 'over');
});

test('Mirrodin Besieged (LockInText): Mirran makes a Myr for each artifact spell', () => {
  let s = table([{ hand: ['Mirrodin Besieged', 'Ornithopter'], battlefield: lands('Island', 3) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mirrodin Besieged') });
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = !q ? passRound(s) : answer(s, q.kind === 'mode' ? [q.options.find(o => /Mirran/.test(o.label)).i] : q.default); }
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Ornithopter') }));
  assert.equal(s.battlefield.filter(id => s.objs[id].token && ch(s, s.objs[id]).name === 'Myr').length, 1);
});

test('SetState TurnFaceDown with FaceDownSetType/Power/Toughness (Cyber Conversion): a face-down 2/2 Cyberman artifact creature', () => {
  let s = table([{ hand: ['Cyber Conversion'], battlefield: lands('Island', 2) }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Cyber Conversion') }));
  const w = s.battlefield.find(id => s.objs[id].hidden), c = ch(s, s.objs[w]);
  assert.deepEqual([c.p, c.t, c.types.includes('Artifact'), c.subtypes.includes('Cyberman'), c.name], [2, 2, true, true, '']);
});

test('Storied (702.195): three artifacts, Sagas or legendary permanents give an enduring story for good (Balin, Bombur)', () => {
  let s = table([{ battlefield: ['Bombur, Gentle Dreamer', 'Ornithopter'] }, {}], { step: 'main1' });
  const bombur = find(s, 'Bombur, Gentle Dreamer');
  s = pass(s);
  assert.ok(!s.players[0].enduringStory, 'two qualify');
  s.objs[bombur].tapped = true;
  s = toStep(s, 0, 'upkeep');
  assert.equal(s.objs[bombur].tapped, true, 'doesn\u2019t untap without an enduring story');
  s = table([{ battlefield: ['Bombur, Gentle Dreamer', 'Ornithopter', 'Sol Ring'] }, {}], { step: 'main1' });
  s = pass(s);
  assert.equal(s.players[0].enduringStory, true);
  s.objs[find(s, 'Bombur, Gentle Dreamer')].tapped = true;
  move(s, find(s, 'Sol Ring'), 'graveyard');
  s = toStep(s, 0, 'upkeep');
  assert.equal(s.objs[find(s, 'Bombur, Gentle Dreamer')].tapped, false, 'the enduring story stays');
});

test('PlotZone (Fblthp, Lost on the Range, 702.170f): plot the top card of your library for its mana cost', () => {
  let s = table([{ battlefield: ['Fblthp, Lost on the Range', ...lands('Mountain', 2)], library: ['Shock', 'Mountain'] }, {}], { step: 'main1' });
  const shock = find(s, 'Shock', 'library'), plot = legalActions(s, 0).find(a => a.type === 'plot' && a.id === shock);
  assert.ok(plot, 'offered for {R}');
  s = act(s, 0, plot);
  assert.ok(s.objs[find(s, 'Shock', 'exile')].plotted != null);
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 1, 'paid {R}');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'plot'), 'a land on top: no');
});

test('Hellish Rebuke (Defined$ Caster, Player.OriginalHostRemembered): a permanent that damages the caster is sacrificed, its controller loses 2', () => {
  let s = table([{ hand: ['Hellish Rebuke'], battlefield: lands('Swamp', 3) }, { battlefield: ['Grizzly Bears'] }], { active: 1, step: 'main1' });
  s.turn.priority = 0;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Hellish Rebuke') }));
  const bears = find(s, 'Grizzly Bears');
  s = toStep(s, 1, 'begincombat');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bears, target: 'p0' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 38);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard') != null, 'sacrificed');
  assert.equal(s.players[1].life, 38, 'its controller loses 2');
});

test('TapPowerValue: Giant Ox crews with its toughness, Hotshot Mechanic as though its power were 2 greater', () => {
  let s = table([{ battlefield: ['Heart of Kiran', 'Giant Ox'] }, {}], { step: 'main1' }); // crew 3, Ox is 0/6
  assert.ok(legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Heart of Kiran')), 'toughness 6 >= 3');
  s = table([{ battlefield: ['Heart of Kiran', 'Hotshot Mechanic'] }, {}], { step: 'main1' }); // 2/1
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Heart of Kiran'))));
  assert.ok(ch(s, s.objs[find(s, 'Heart of Kiran')]).types.includes('Creature'), '2 + 2 >= 3');
  s = table([{ battlefield: ['Heart of Kiran', 'Grizzly Bears'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Heart of Kiran') && /Bemannen/.test(a.label)), 'a plain 2/2: no');
});

test('CantAttach (O-Naginata: only power 3 or greater), IgnorePlaneswalkerZeroLoyaltyRule (Sanctum Lurker)', () => {
  let s = table([{ battlefield: ['O-Naginata', 'Grizzly Bears', 'Hill Giant', ...lands('Plains', 4)] }, {}], { step: 'main1' });
  const nag = find(s, 'O-Naginata'), equip = id => legalActions(s, 0).find(a => a.type === 'activate' && a.id === nag);
  s = act(s, 0, equip());
  s = drain(answer(s, [find(s, 'Grizzly Bears')]));
  assert.equal(s.objs[nag].attachedTo ?? null, null, "a 2/2: nothing happens");
  s = act(s, 0, equip());
  s = drain(answer(s, [find(s, 'Hill Giant')]));
  assert.equal(s.objs[nag].attachedTo, find(s, 'Hill Giant'));
  s = table([{ battlefield: ['Sanctum Lurker', 'Jace Beleren'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Jace Beleren')].counters = { LOYALTY: 0 };
  s = pass(s);
  assert.ok(find(s, 'Jace Beleren') != null && s.objs[find(s, 'Jace Beleren')].zone === 'battlefield');
});

test('CantBlockBy ValidDefender Player.Condition Counters.RAD (Nightkin Ambusher): unblockable while the defender has a rad counter', () => {
  let s = table([{ battlefield: ['Nightkin Ambusher'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const a = find(s, 'Nightkin Ambusher'), b = find(s, 'Grizzly Bears');
  assert.equal(cantBeBlockedBy(s, a, b), false);
  s.players[1].counters = { RAD: 1 };
  assert.equal(cantBeBlockedBy(s, a, b), true);
});

test('SetState MinAmount/Amount, CanTransform (Tovolar): at night, transform any number of Human Werewolves', () => {
  let s = table([{ battlefield: ['Tovolar, Dire Overlord // Tovolar, the Midnight Scourge', 'Mayor of Avabruck // Howlpack Alpha', 'Kruin Outlaw // Terror of Kruin Pass'] }, {}], { active: 1, step: 'end' });
  const ids = ['Mayor of Avabruck', 'Kruin Outlaw'].map(n => find(s, n));
  s.players[1].spells = 1; // a spell last turn: their own werewolf triggers don't transform them
  s = toStep(s, 0, 'draw');
  assert.equal(s.dayNight, 'night');
  assert.deepEqual(ids.map(id => s.objs[id].face), [1, 1]);
});

test('ManaReflected Produced$ Combo (Omnath, Locus of All): three mana in any combination of the revealed card\u2019s colors', () => {
  let s = table([{ battlefield: ['Omnath, Locus of All'], library: ['Island', 'Kaalia of the Vast', 'Island'] }, {}], { step: 'upkeep' }); // draws the Island first
  for (let i = 0; i < 20 && !(s.turn.step === 'main1' && !s.stack.length && !s.decision && i > 2); i++) s = !s.decision ? pass(s) : answer(s, s.decision.ask.kind === 'yesno' ? true : s.decision.ask.default);
  const pool = s.players[0].pool;
  assert.deepEqual([pool.R, pool.W, pool.B], [1, 1, 1]);
  assert.equal(s.objs[find(s, 'Kaalia of the Vast')].zone, 'hand');
});

test('ManaConvert AffectedZone$ Exile (Abstruse Appropriation): cast the exiled card with colorless mana as any color', () => {
  let s = table([{ hand: ['Abstruse Appropriation'], battlefield: ['Plains', 'Swamp', ...lands('Wastes', 4)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' }); // {2}{W}{B}, then two Wastes left
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Abstruse Appropriation') }));
  const bears = find(s, 'Grizzly Bears', 'exile');
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === bears);
  assert.ok(cast, '{1}{G} from two Wastes');
  s = drain(act(s, 0, cast));
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 0);
});

test('ControlPlayer Combat$ (Secret of Bloodbending): you control the opponent only during their next combat phase', () => {
  let s = table([{ hand: ['Secret of Bloodbending'], battlefield: lands('Island', 4) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Secret of Bloodbending') });
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answer(s, s.decision.ask.kind === 'yesno' ? false : s.decision.ask.default) : pass(s);
  s = toStep(s, 1, 'main1');
  assert.equal(playerController(s, 1), 1, 'main phase: their own');
  s = pass(pass(s));
  assert.equal(s.turn.step, 'begincombat');
  assert.equal(playerController(s, 1), 0, 'combat: yours');
  s = toStep(s, 1, 'main2');
  assert.equal(playerController(s, 1), 1);
});

test('SetState RevealFirst/ValidNewFace (Hauntwoods Shrieker): reveal a face-down permanent, turn it face up if it is a creature card', () => {
  let s = table([{ battlefield: ['Hauntwoods Shrieker', 'Grizzly Bears', 'Forest', ...lands('Forest', 1)] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), o = s.objs[bears];
  Object.assign(o, { hidden: { def: o.def, face: o.face }, def: '@facedown', face: 0 });
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Hauntwoods Shrieker'));
  s = act(s, 0, ab);
  if (s.decision?.ask.kind === 'targets' || s.decision?.ask.kind === 'choose') s = answer(s, [bears]);
  s = drain(s);
  assert.equal(s.objs[bears].hidden, undefined, 'a creature card: face up');
  assert.equal(ch(s, s.objs[bears]).name, 'Grizzly Bears');
  s = table([{ battlefield: ['Hauntwoods Shrieker', 'Shock', ...lands('Forest', 2)] }, {}], { step: 'main1' }); // a manifested instant
  const shock = find(s, 'Shock'), q = s.objs[shock];
  Object.assign(q, { hidden: { def: q.def, face: q.face }, def: '@facedown', face: 0 });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Hauntwoods Shrieker')));
  if (s.decision?.ask.kind === 'targets' || s.decision?.ask.kind === 'choose') s = answer(s, [shock]);
  s = drain(s);
  assert.ok(s.objs[shock].hidden, 'not a creature card: stays face down');
});

test('Vote VotePlayer$ Other, StoreVoteNum, RepeatEach AmountFromVotes (Mob Verdict): 2 damage per vote to that player and their creatures', () => {
  let s = table([{ hand: ['Mob Verdict'], battlefield: lands('Mountain', 4) }, { battlefield: ['Colossal Dreadmaw'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mob Verdict') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.match(s.log.join('\n'), /Stimmen aufgedeckt/);
  assert.deepEqual([s.players[1].life, s.players[2].life], [36, 38], 'p1 two votes, p2 one');
  assert.equal(s.objs[find(s, 'Colossal Dreadmaw')].damage, 4);
});

test('CopyPermanent WithDifferentNames (Battle for Bretagard): copy any number of tokens with different names', () => {
  let s = table([{ battlefield: ['Battle for Bretagard'] }, {}], { step: 'main1' });
  const saga = find(s, 'Battle for Bretagard');
  for (const k of ['@w_1_1_human_warrior', '@w_1_1_human_warrior', '@g_1_1_elf_warrior']) createToken(s, k, 0);
  s.objs[saga].counters = { LORE: 2 };
  s = toStep(s, 1, 'main1');
  s = toStep(s, 0, 'main1'); // our next turn: chapter III
  const names = s.battlefield.filter(id => s.objs[id].token).map(id => ch(s, s.objs[id]).name).sort();
  assert.deepEqual(names, ['Elf Warrior', 'Elf Warrior', 'Human Warrior', 'Human Warrior', 'Human Warrior']);
});

test('Mana Clash (FlipCoin RememberResult, Player FlippedTails, ClearCoinFlips): 1 damage per tails, repeat until both heads', () => {
  let s = table([{ hand: ['Mana Clash'], battlefield: lands('Mountain', 1) }, {}], { step: 'main1', seed: 3 });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mana Clash') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const tails = seat => s.log.filter(l => l === `P${seat + 1} wirft eine Münze: Zahl`).length;
  assert.ok(tails(0) + tails(1) > 0, 'this seed flips tails at least once');
  assert.deepEqual([40 - s.players[0].life, 40 - s.players[1].life], [tails(0), tails(1)], 'one damage per tails');
});

test('RollDice UseHighestRoll, HasPropertyDefending, Player.attackedBySourceThisCombat (Iron Mastiff)', () => {
  let s = table([{ battlefield: ['Iron Mastiff'] }, {}, {}], { step: 'begincombat' });
  const m = find(s, 'Iron Mastiff');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: m, target: 'p1' }]);
  assert.equal(amount(s, { src: m, ctrl: 0, svars: {}, remembered: [] }, 'PlayerCountOpponents$HasPropertyDefending'), 1);
  assert.deepEqual(defined(s, { src: m, ctrl: 0, svars: {}, remembered: [] }, 'Player.attackedBySourceThisCombat'), ['p1']);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const roll = +s.log.find(l => /würfelt \(W20\)/.test(l)).match(/: (\d+)/)[1];
  const lost = s.players.map(p => 40 - p.life);
  assert.deepEqual(lost, roll < 10 ? [4, 0, 0] : roll < 20 ? [0, 4, 0] : [0, 4, 4], `roll ${roll}`);
});

test('repl:Explore (Topography Tracker): explores twice; repl:Connive (Leader, Super-Genius): draw a card first', () => {
  let s = table([{ hand: ['Merfolk Branchwalker'], battlefield: ['Topography Tracker', ...lands('Forest', 2)], library: ['Island', 'Forest', 'Island'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Merfolk Branchwalker') }));
  assert.equal(s.log.filter(l => /erkundet/.test(l)).length, 2);
  assert.equal(s.players[0].hand.length, 2, 'two lands to hand');
  s = table([{ hand: ["Raffine's Informant"], battlefield: ['Leader, Super-Genius', ...lands('Plains', 2)], library: lands('Island', 3) }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, "Raffine's Informant") }));
  assert.equal(s.players[0].hand.length, 1, 'draw 1, then connive: draw 1, discard 1');
});

test('repl:Cascade, Defined$ ReplacedCards (Averna, the Chaos Bloom): as you cascade, put an exiled land onto the battlefield tapped', () => {
  let s = table([{ hand: ['Bloodbraid Elf'], battlefield: ['Averna, the Chaos Bloom', ...lands('Mountain', 2), ...lands('Forest', 2)], library: ['Swamp', 'Grizzly Bears', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Bloodbraid Elf') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const swamp = s.battlefield.find(id => ch(s, s.objs[id]).name === 'Swamp');
  assert.ok(swamp != null && s.objs[swamp].tapped, 'the exiled Swamp, tapped');
});

test('AssignGroup (friend or foe): Pir\u2019s Whim; Zndrsplt\u2019s Judgment, each friend copies a creature they control (CopyPermanent Chooser$)', () => {
  let s = table([{ hand: ["Pir's Whim"], battlefield: lands('Forest', 4), library: ['Forest'] }, { battlefield: ['Sol Ring'] }, { battlefield: ['Pacifism'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Pir's Whim") });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 0 && ch(s, s.objs[id]).name === 'Forest').length, 5, 'friend: a land');
  assert.ok(!s.battlefield.some(id => ['Sol Ring', 'Pacifism'].includes(ch(s, s.objs[id]).name)), 'foes sacrifice');
  s = table([{ hand: ["Zndrsplt's Judgment"], battlefield: [...lands('Island', 5), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Zndrsplt's Judgment") });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, /P2: welche Gruppe/.test(s.decision.ask.prompt) ? [0] : s.decision.ask.default);
  const tokens = s.battlefield.filter(id => s.objs[id].token).map(id => [s.objs[id].ctrl, ch(s, s.objs[id]).name]);
  assert.deepEqual(tokens.sort(), [[0, 'Grizzly Bears'], [1, 'Hill Giant']]);
  assert.equal(s.objs[find(s, 'Craw Wurm')].zone, 'hand', 'the foe returns a creature');
});

test('TwoPiles DefinedPiles$ (Hostile Negotiations): two face-down piles of three, an opponent picks one for your hand', () => {
  let s = table([{ hand: ['Hostile Negotiations'], battlefield: lands('Swamp', 5), library: [...lands('Island', 3), ...lands('Forest', 3), 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Hostile Negotiations') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const p = s.players[0], names = ids => ids.map(id => ch(s, s.objs[id]).name).sort().join(',');
  assert.equal(p.hand.length, 3);
  assert.ok(['Forest,Forest,Forest', 'Island,Island,Island'].includes(names(p.hand)), names(p.hand));
  assert.equal(p.graveyard.length, 4, 'the other pile and the spell');
  assert.equal(p.life, 37);
});

test('DigMultiple ChangeLater$/ImprintRest$ (Green Sun\u2019s Twilight): a creature and a land to hand, the rest to the bottom', () => {
  let s = table([{ hand: ["Green Sun's Twilight"], battlefield: lands('Forest', 3), library: ['Grizzly Bears', 'Island', 'Shock', 'Hill Giant', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Green Sun's Twilight"), x: 2 });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const p = s.players[0], names = ids => ids.map(id => ch(s, s.objs[id]).name).sort().join(',');
  assert.equal(names(p.hand), 'Grizzly Bears,Island');
  assert.equal(names(p.library.slice(0, 2)), 'Hill Giant,Plains');
  assert.equal(ch(s, s.objs[p.library.at(-1)]).name, 'Shock');
});

test('Green Sun\u2019s Twilight with X = 5: the chosen cards go onto the battlefield instead', () => {
  let s = table([{ hand: ["Green Sun's Twilight"], battlefield: lands('Forest', 6), library: ['Grizzly Bears', 'Island', 'Shock', 'Hill Giant', 'Plains', 'Opt', 'Swamp'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Green Sun's Twilight"), x: 5 });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, /wohin/.test(s.decision.ask.prompt) ? [1] : s.decision.ask.default);
  assert.ok(['Grizzly Bears', 'Island'].every(n => s.objs[find(s, n)].zone === 'battlefield'));
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Swamp', 'the other four to the bottom');
});

test('Token WithCountersType$ (Printlifter Ooze): an X/X ooze when turned face up; powerOdd/powerEven (Zimone\u2019s Hypothesis)', () => {
  let s = table([{ hand: ['Printlifter Ooze'], battlefield: [...lands('Forest', 7), 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Disguise')));
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'turnUp')));
  const ooze = s.battlefield.find(id => s.objs[id].token);
  assert.ok(ooze != null);
  assert.deepEqual([ch(s, s.objs[ooze]).p, ch(s, s.objs[ooze]).t], [2, 2], 'two creatures before it enters');
  s = table([{ hand: ["Zimone's Hypothesis"], battlefield: [...lands('Island', 5), 'Grizzly Bears', 'Hill Giant'] }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, "Zimone's Hypothesis") });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q) console.log('Q', q.kind, q.prompt, JSON.stringify(q.options)?.slice(0, 200));
    s = !q ? pass(s) : q.kind === 'yesno' ? answer(s, false) : q.kind === 'mode' ? answer(s, [q.options.findIndex(o => /Odd/.test(o.label))]) : answerDefault(s);
  }
  assert.deepEqual(['Grizzly Bears', 'Hill Giant', 'Craw Wurm'].map(n => s.objs[find(s, n)].zone), ['battlefield', 'hand', 'battlefield'], 'odd power: Hill Giant (3)');
});

test('Tap CardChoices$/AnyNumber$/RememberTapped$ (Guild Summit): tap any number of Gates, draw that many', () => {
  let s = table([{ hand: ['Guild Summit'], battlefield: [...lands('Island', 3), 'Azorius Guildgate', 'Dimir Guildgate'], library: lands('Island', 4) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Guild Summit') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(['Azorius Guildgate', 'Dimir Guildgate'].every(n => s.objs[find(s, n)].tapped));
  assert.equal(s.players[0].hand.length, 2);
});

test('CantTransform (Immerwolf): a non-Human Werewolf you control stays on its night face when it becomes day', () => {
  for (const wolf of [true, false]) {
    const s = table([{ battlefield: [...(wolf ? ['Immerwolf'] : []), 'Kessig Naturalist'] }, {}], { step: 'main1' });
    const k = find(s, 'Kessig Naturalist');
    Object.assign(s, { dayNight: 'night' });
    s.objs[k].face = 1; // Lord of the Ulvenwald: a Werewolf, not a Human
    setDayTime(s, 'day');
    dayNight(s);
    assert.equal(s.objs[k].face, wolf ? 1 : 0, wolf ? 'with Immerwolf' : 'without');
  }
});

test('fuzz 159: a creature that must block isn\u2019t forced alone onto a menace attacker (509.1c, 702.111b)', () => {
  let s = table([{ battlefield: ['Alley Strangler'] }, { battlefield: ['Iron Golem'] }], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Alley Strangler'), target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision.ask.default, []);
  s = answer(s, []);
  assert.equal(s.decision?.ask.kind === 'blockers', false);
});

test('Count Valid$LeastCardPower, ChosenCard$Amount (Spry and Mighty): draw the power difference, both get +X/+X', () => {
  let s = table([{ hand: ['Spry and Mighty'], battlefield: [...lands('Forest', 5), 'Grizzly Bears', 'Craw Wurm'], library: lands('Forest', 5) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Spry and Mighty') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 4, 'Craw Wurm 6 − Grizzly Bears 2');
  assert.deepEqual(['Grizzly Bears', 'Craw Wurm'].map(n => ch(s, s.objs[find(s, n)]).p), [6, 10]);
});

test('CantDiscard (Tamiyo, Collector of Tales): an opponent\u2019s spell can\u2019t make you discard; your own can', () => {
  let s = table([{ battlefield: [...lands('Swamp', 3)], hand: ['Mind Rot'] }, { battlefield: ['Tamiyo, Collector of Tales'], hand: ['Island', 'Forest'] }], { step: 'main1' });
  s.objs[find(s, 'Tamiyo, Collector of Tales')].counters = { LOYALTY: 2 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Mind Rot'), targets: ['p1'] });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].hand.length, 2);
  s = table([{ battlefield: [...lands('Swamp', 3), 'Tamiyo, Collector of Tales'], hand: ['Mind Rot'] }, { hand: ['Island', 'Forest'] }], { step: 'main1' });
  s.objs[find(s, 'Tamiyo, Collector of Tales')].counters = { LOYALTY: 2 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Mind Rot'), targets: ['p1'] });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].hand.length, 0, 'Tamiyo protects only its controller');
});

test('ChooseColor TwoColors$, AnyChosenColor, HasNumChosenColors (Tablet of the Guilds): 1 life per chosen color of the spell', () => {
  let s = table([{ hand: ['Tablet of the Guilds', 'Azorius Guildmage', 'Shock'], battlefield: [...lands('Plains', 3), ...lands('Island', 3), 'Mountain'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Tablet of the Guilds') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, s.decision.ask.prompt === 'Farbe wählen' ? [0, 1] : s.decision.ask.default);
  const life = s.players[0].life;
  s = act(s, 0, { type: 'cast', id: find(s, 'Shock'), targets: ['p1'] });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, life, 'red: not a chosen color');
  s = act(s, 0, { type: 'cast', id: find(s, 'Azorius Guildmage') });
  assert.equal(s.stack.length, 2, 'the trigger on Azorius Guildmage (W and U)');
  for (let i = 0; i < 4 && s.stack.length > 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, life + 2);
});

test('DealDamage DividerOnResolution$ (Master of the Wild Hunt): wolves hit the target, its controller divides its power among them', () => {
  let s = table([{ battlefield: ['Master of the Wild Hunt'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s.objs[find(s, 'Master of the Wild Hunt')].sick = false;
  createToken(s, '@g_2_2_wolf', 0);
  createToken(s, '@g_2_2_wolf', 0);
  const wolves = s.battlefield.filter(id => s.objs[id].token);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Master of the Wild Hunt')));
  if (s.decision?.ask.kind === 'target') s = answer(s, [find(s, 'Hill Giant')]);
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, s.decision.ask.kind === 'number' ? 2 : s.decision.ask.default);
  assert.equal(s.objs[find(s, 'Hill Giant', 'graveyard')]?.zone, 'graveyard', '2 + 2 damage');
  assert.deepEqual(wolves.map(id => s.objs[id] ? s.objs[id].damage : 'dead'), ['dead', 1], 'Hill Giant: 2 to the first wolf, 1 to the second');
});

test('trigger Exiled WhileKeyword$ Ability.Craft (Market Gnome): exiled as craft material, gain 1 and draw', () => {
  let s = table([{ battlefield: ['Tithing Blade', 'Market Gnome', ...lands('Swamp', 5)], library: lands('Swamp', 3) }, {}], { step: 'main1' });
  const life = s.players[0].life;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Tithing Blade')));
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Market Gnome', 'exile')].zone, 'exile');
  assert.deepEqual([s.players[0].life, s.players[0].hand.length], [life + 1, 1]);
  s = table([{ battlefield: ['Market Gnome', 'Plains'], hand: ['Swords to Plowshares'], library: lands('Swamp', 3) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Swords to Plowshares'), targets: [find(s, 'Market Gnome')] });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 0, 'exiled otherwise: no trigger');
});

test('FoughtThisTurn (Boxing Ring), OwnerDoesntControl (Bronze Bombshell), Attacks DefendingPlayerPoisoned$ (Septic Rats), Player.!TriggeredCardController (Lucy MacLean)', () => {
  let s = table([{ hand: ['Prey Upon'], battlefield: ['Boxing Ring', 'Forest', 'Craw Wurm'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const ring = () => legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, 'Boxing Ring'));
  assert.ok(!ring(), 'nothing fought yet');
  s = act(s, 0, { type: 'cast', id: find(s, 'Prey Upon'), targets: [find(s, 'Craw Wurm'), find(s, 'Grizzly Bears')] });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(ring(), 'Craw Wurm fought');

  s = table([{ battlefield: ['Bronze Bombshell'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Bronze Bombshell')].ctrl = 1;
  for (let i = 0; i < 8 && s.players[1].life === 40; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Bronze Bombshell', 'graveyard'));
  assert.equal(s.players[1].life, 33);

  for (const poison of [0, 1]) {
    s = table([{ battlefield: ['Septic Rats'] }, {}], { step: 'main1' });
    s.objs[find(s, 'Septic Rats')].sick = false;
    s.players[1].poison = poison;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Septic Rats'), target: 'p1' }]);
    for (let i = 0; i < 6 && s.turn.step !== 'blockers'; i++) s = s.decision ? answerDefault(s) : pass(s);
    assert.equal(ch(s, s.objs[find(s, 'Septic Rats')]).p, 2 + poison, `poison ${poison}`);
  }

  s = table([{ battlefield: ['Lucy MacLean, Positively Armed'] }, {}, {}], { step: 'main1' });
  createToken(s, '@c_a_treasure_sac', 0);
  for (let i = 0; i < 6 && !/other than the token/.test(s.decision?.ask.prompt); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.decision?.ask.options.map(String).sort(), ['p1', 'p2'], 'not the token\u2019s controller');
});

test('Count ReplacedCardLKI$CardPower (Ravenous Slime), ThisTurnCast$GreatestCardManaCost (Rootha)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Ravenous Slime', 'Mountain'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }), [find(s, 'Grizzly Bears')]);
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'exile'));
  assert.equal(s.objs[find(s, 'Ravenous Slime')].counters.P1P1, 2);
  s = table([{ hand: ['Opt', 'Divination'], battlefield: ['Rootha, Mastering the Moment', ...lands('Island', 4)], library: lands('Island', 4) }, {}], { step: 'main1' });
  for (const n of ['Opt', 'Divination']) { s = act(s, 0, { type: 'cast', id: find(s, n) }); for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s); }
  for (let i = 0; i < 12 && !s.battlefield.some(id => s.objs[id].token); i++) s = s.decision ? answerDefault(s) : pass(s);
  const t = s.battlefield.find(id => s.objs[id].token);
  assert.equal(ch(s, s.objs[t]).p, 3, 'X: Divination, mana value 3');
});

test('trigger Fight (Foe-Razer Regent): two counters at the next end step; CounterRemoved ValidPlayer$ You (Watcher of Hours: surveil while suspended)', () => {
  let s = table([{ hand: ['Foe-Razer Regent'], battlefield: lands('Forest', 7) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Foe-Razer Regent') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'fought');
  for (let i = 0; i < 20 && s.turn.step !== 'cleanup' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Foe-Razer Regent')].counters.P1P1, 2);

  s = table([{ hand: ['Watcher of Hours'], battlefield: lands('Island', 2), library: lands('Island', 6) }, { library: lands('Island', 6) }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(x => x.type === 'suspend'));
  for (let i = 0; i < 80 && !s.players[0].graveyard.length && !s.decision?.ask.prompt?.includes('Friedhof'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Watcher of Hours', 'exile')].counters.TIME, 5);
  assert.ok(s.log.some(l => /Watcher of Hours/.test(l) && /Auslöser/.test(l)), 'surveil 1 on its own upkeep');
});

test('Duration$ UntilEndOfCombatYourNextTurn (Brazen Cannonade): the exiled card stays playable until combat ends on your next turn', () => {
  let s = table([{ battlefield: ['Brazen Cannonade', 'Grizzly Bears'], library: lands('Mountain', 6) }, { library: lands('Island', 6) }], { step: 'main1' });
  s.objs[find(s, 'Grizzly Bears')].sick = false;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 6 && !s.exile.length; i++) s = s.decision ? answerDefault(s) : pass(s);
  const eff = () => s.command.filter(id => s.objs[id].effect && s.objs[id].until === 'combat:0').length;
  assert.equal(eff(), 1);
  for (let i = 0; i < 80 && !(s.turn.active === 0 && s.turn.n > 1 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(eff(), 1, 'still there in the next turn before combat');
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answer(s, s.decision.ask.kind === 'attackers' ? [] : s.decision.ask.default) : pass(s);
  assert.equal(eff(), 0, 'ended with that combat');
});

test('Token TokenRemembered$ (Timothar, Baron of Bats): the bat remembers the exiled vampire and returns it after combat damage', () => {
  let s = table([{ battlefield: ['Timothar, Baron of Bats', 'Child of Night', 'Swamp'] }, {}], { step: 'main1' });
  destroy(s, find(s, 'Child of Night'));
  for (let i = 0; i < 10 && !s.battlefield.some(id => s.objs[id].token); i++) s = s.decision ? answerDefault(s) : pass(s);
  const bat = s.battlefield.find(id => s.objs[id].token);
  const vamp = find(s, 'Child of Night', 'exile');
  assert.deepEqual(s.objs[bat].remembered, [vamp]);
  s.objs[bat].since = -1; // not summoning sick
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bat, target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.objs[bat], 'the bat is sacrificed');
  const back = find(s, 'Child of Night');
  assert.deepEqual([s.objs[back].zone, s.objs[back].ctrl, s.objs[back].tapped], ['battlefield', 0, true]);
});

test('Count TargetedObjectsDistinct$Amount (Hinata, Dawn-Crowned): your spells cost {1} less per target, opponents\u2019 {1} more', () => {
  let s = table([{ hand: ['Lightning Strike'], battlefield: ['Hinata, Dawn-Crowned', 'Mountain', 'Mountain'] }, {}], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Strike') }), ['p1']);
  for (let i = 0; i < 4 && s.decision; i++) s = answerDefault(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 0 && s.objs[id].tapped).length, 1, '{1}{R} − 1');
  s = table([{ battlefield: ['Hinata, Dawn-Crowned'] }, { hand: ['Lightning Strike'], battlefield: ['Mountain', 'Mountain', 'Mountain'] }], { step: 'main1', active: 1 });
  s = answer(act(s, 1, { type: 'cast', id: find(s, 'Lightning Strike') }), ['p0']);
  for (let i = 0; i < 4 && s.decision; i++) s = answerDefault(s);
  assert.equal(s.battlefield.filter(id => s.objs[id].ctrl === 1 && s.objs[id].tapped).length, 3, '{1}{R} + 1');
});

test('Baba Lysaga, Night Witch: three sacrificed permanents with three card types: each opponent loses 3, you gain 3 and draw 3', () => {
  let s = table([{ battlefield: ['Baba Lysaga, Night Witch', 'Forest', 'Sol Ring', 'Grizzly Bears'], library: lands('Forest', 4) }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Baba Lysaga, Night Witch')));
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, s.decision.ask.kind === 'number' ? 3 : /opfern/.test(s.decision.ask.prompt) ? ['Forest', 'Sol Ring', 'Grizzly Bears'].map(n => find(s, n)) : s.decision.ask.default);
  assert.deepEqual([s.players[0].life, s.players[1].life, s.players[0].hand.length], [43, 37, 3]);
});

test('trigger Championed (Mistbind Clique): champion a Faerie, tap all lands of target player', () => {
  let s = table([{ hand: ['Mistbind Clique'], battlefield: [...lands('Island', 4), 'Spellstutter Sprite'] }, { battlefield: lands('Forest', 3) }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mistbind Clique') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s); // TapAll on a target player is harmful: the opponent by default
  assert.ok(find(s, 'Spellstutter Sprite', 'exile'));
  assert.ok(s.battlefield.filter(id => s.objs[id].ctrl === 1).every(id => s.objs[id].tapped), 'the opponent\u2019s lands');
});

test('repl:Moved EffectZone$ Command (Jaya Ballard emblem): cast an instant from your graveyard, it is exiled afterwards', () => {
  let s = table([{ battlefield: ['Jaya Ballard', 'Mountain'], graveyard: ['Lightning Bolt'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Jaya Ballard')].counters = { LOYALTY: 8 };
  const ult = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, 'Jaya Ballard')).at(-1);
  s = act(s, 0, ult);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Lightning Bolt', 'graveyard'));
  assert.ok(cast, 'castable from the graveyard');
  s = answer(act(s, 0, cast), ['p1']);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 37);
  assert.ok(find(s, 'Lightning Bolt', 'exile'), 'exiled instead of the graveyard');
});

test('CopySpellAbility SetPower$/SetToughness$ (Donal): the copy is a 1/1 Spirit; Debuff AllSuffixKeywords$ walk (Hammerheim)', () => {
  let s = table([{ hand: ['Wind Drake'], battlefield: ['Donal, Herald of Wings', ...lands('Island', 3)] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Wind Drake') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const drakes = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Wind Drake').map(id => ch(s, s.objs[id]));
  assert.deepEqual(drakes.map(c => [c.p, c.t, c.subtypes.includes('Spirit')]).sort(), [[1, 1, true], [2, 2, false]]);
  s = table([{ battlefield: ['Hammerheim'] }, { battlefield: ['Bog Wraith'] }], { step: 'main1' });
  const wraith = find(s, 'Bog Wraith');
  const walk = () => ch(s, s.objs[wraith]).keywords.some(k => k.startsWith('Landwalk'));
  assert.ok(walk());
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Hammerheim') && !a.mana);
  s = act(s, 0, ab);
  if (s.decision) s = answer(s, [wraith]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!walk(), 'swampwalk lost');
});

test('RemoveCounter CounterNumShared$ (Sensational Spider-Man): up to three stun counters from among all permanents, draw that many', () => {
  let s = table([{ battlefield: ['Sensational Spider-Man'], library: lands('Island', 5) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  s.objs[find(s, 'Hill Giant')].counters = { STUN: 3 };
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Sensational Spider-Man'), target: 'p1' }]);
  for (let i = 0; i < 12 && s.turn.step === 'attackers'; i++) s = !s.decision ? pass(s) : answer(s, /Ziel/.test(s.decision.ask.prompt) ? [find(s, 'Grizzly Bears')] : s.decision.ask.kind === 'choose' && /Marken entfernen/.test(s.decision.ask.prompt) ? [find(s, 'Grizzly Bears'), find(s, 'Hill Giant')] : s.decision.ask.default);
  const stun = n => s.objs[find(s, n)].counters?.STUN || 0;
  assert.equal(stun('Grizzly Bears') + stun('Hill Giant'), 1, '4 stun counters, 3 removed');
  assert.equal(s.players[0].hand.length, 3);
});

test('FlipCoin ForEachPlayer$ (Mutalith Vortex Beast): one flip per opponent, a lost flip deals 3 damage to that opponent', () => {
  let s = table([{ hand: ['Mutalith Vortex Beast'], battlefield: [...lands('Mountain', 5), 'Island'], library: lands('Mountain', 4) }, {}, {}, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Mutalith Vortex Beast') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const flips = s.log.filter(l => /Münzwurf/.test(l));
  assert.equal(flips.length, 3, 'three opponents');
  const lost = flips.filter(l => /verliert/.test(l)).length;
  assert.equal(s.players[0].hand.length, 3 - lost, 'a card per won flip');
  assert.equal([1, 2, 3].reduce((n, i) => n + 40 - s.players[i].life, 0), 3 * lost);
});

test('PutCounter PutOnEachOther$ (Contractual Safeguard): a shield counter, then a counter of a chosen kind on each other creature', () => {
  let s = table([{ hand: ['Contractual Safeguard'], battlefield: [...lands('Plains', 3), 'Grizzly Bears', 'Hill Giant', 'Craw Wurm'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Hill Giant')].counters = { P1P1: 1 };
  s = act(s, 0, { type: 'cast', id: find(s, 'Contractual Safeguard') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : /Karte mit Marke/.test(q.prompt) ? answer(s, [find(s, 'Hill Giant')]) : q.prompt === 'Markenart' ? answer(s, [q.options.find(o => o.label === 'P1P1').i]) : answerDefault(s);
  }
  const c = n => s.objs[find(s, n)].counters || {};
  assert.equal(Object.values(c('Grizzly Bears')).concat(Object.values(c('Craw Wurm'))).filter(Boolean).length >= 2, true);
  assert.equal(c('Craw Wurm').P1P1, 1, 'each other creature gets the chosen kind');
  assert.equal(c('Hill Giant').P1P1, 1, 'not the chosen creature itself');
});

test('ChangeZone Foretold$ (The Foretold Soldier): exiled face down after dealing damage, castable for its foretell cost next turn', () => {
  let s = table([{ battlefield: ['The Foretold Soldier', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'The Foretold Soldier'), target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  const id = s.exile.find(x => s.objs[x].foretold != null);
  assert.ok(id != null && s.objs[id].hidden, 'foretold, face down');
  for (let i = 0; i < 80 && !(s.turn.active === 0 && s.turn.n > 1 && s.turn.step === 'main1'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === id && a.alt === 'Foretell'));
});

test('CastWithFlash ValidSA$ Spell.XCostLE3 (Silver Scrutiny): at instant speed only with X of 3 or less', () => {
  let s = table([{ hand: ['Silver Scrutiny'], battlefield: lands('Island', 6), library: lands('Island', 6) }, {}], { step: 'upkeep', active: 1 });
  s.turn.priority = 0;
  const cast = x => { const t = structuredClone(s); return answer(act(t, 0, { type: 'cast', id: find(t, 'Silver Scrutiny') }), x); };
  assert.throws(() => cast(4), /nur so gewirkt/);
  let t = cast(3);
  for (let i = 0; i < 6 && t.stack.length; i++) t = t.decision ? answerDefault(t) : pass(t);
  assert.equal(t.players[0].hand.length, 3);
});

test('AbilityCast ValidSAonCard$ Activated.YouCtrl (Avalanche of Sector 7): only an artifact the activating opponent controls', () => {
  const run = wellOwner => {
    let s = table([{ battlefield: ['Avalanche of Sector 7'] }, { battlefield: lands('Island', 2), library: lands('Island', 4) }, { battlefield: wellOwner === 2 ? ['Well of Knowledge'] : [] }, {}], { step: 'draw', active: 1 });
    if (wellOwner === 1) s = table([{ battlefield: ['Avalanche of Sector 7'] }, { battlefield: [...lands('Island', 2), 'Well of Knowledge'], library: lands('Island', 4) }, {}, {}], { step: 'draw', active: 1 });
    s.turn.priority = 1;
    const ab = legalActions(s, 1).find(a => a.type === 'activate' && a.id === find(s, 'Well of Knowledge'));
    assert.ok(ab, 'the opponent may activate it');
    s = act(s, 1, ab);
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[1].life;
  };
  assert.equal(run(1), 39, 'their own artifact: 1 damage');
  assert.equal(run(2), 40, 'another player’s artifact: no trigger');
});

test('ChangeZone WithTotalCardTypes$ (Winter, Cynical Opportunist): exile cards with four card types among them, return a permanent card', () => {
  let s = table([{ battlefield: ['Winter, Cynical Opportunist'], graveyard: ['Grizzly Bears', 'Sol Ring', 'Lightning Bolt', 'Forest', 'Shock'] }, {}], { step: 'main2' });
  for (let i = 0; i < 12 && !s.decision; i++) s = pass(s);
  assert.match(s.decision.ask.prompt, /wählen/);
  assert.throws(() => answer(s, ['Grizzly Bears', 'Lightning Bolt'].map(n => find(s, n, 'graveyard'))), /Kartentypen/);
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.exile.length, 3, 'four cards with four types exiled, one returned');
  assert.ok(find(s, 'Shock', 'graveyard'), 'not needed for the types');
  const back = s.battlefield.find(id => s.objs[id].counters?.FINALITY);
  assert.ok(back != null, 'a permanent card returned with a finality counter');
});

test('cost ExileSameGrave<2/Creature> (Night Soil): two creature cards from a single graveyard', () => {
  let s = table([{ battlefield: ['Night Soil', 'Forest'], graveyard: ['Grizzly Bears'] }, { graveyard: ['Hill Giant'] }, { graveyard: ['Craw Wurm', 'Llanowar Elves'] }], { step: 'main1' });
  const ab = () => legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Night Soil'));
  assert.ok(ab(), 'one graveyard has two');
  const t = act(s, 0, ab());
  assert.throws(() => answer(t, [find(t, 'Grizzly Bears', 'graveyard'), find(t, 'Hill Giant', 'graveyard')]), /demselben Friedhof/);
  s = answerDefault(t);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[2].graveyard.length, 0);
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Saproling'));
  s = table([{ battlefield: ['Night Soil', 'Forest'], graveyard: ['Grizzly Bears'] }, { graveyard: ['Hill Giant'] }], { step: 'main1' });
  assert.ok(!ab(), 'no graveyard with two creature cards');
});

test('TapCreaturesForMana$ (Heirloom Epic): creatures tapped instead of paying the ability’s mana', () => {
  let s = table([{ battlefield: ['Heirloom Epic', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm'], library: lands('Forest', 3) }, {}], { step: 'main1' });
  for (const n of ['Grizzly Bears', 'Hill Giant', 'Craw Wurm']) s.objs[find(s, n)].since = -1;
  const ab = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Heirloom Epic'));
  assert.ok(ab, 'one land and three creatures pay {4}');
  s = act(s, 0, ab);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 1);
  assert.ok(['Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest'].every(n => s.objs[find(s, n)].tapped));
});

test('PutCounter SharedKeywords$ (Indominus Rex): a counter for each listed keyword among the discarded creature cards, then draw that many', () => {
  let s = table([{ hand: ['Indominus Rex, Alpha', 'Serra Angel', 'Typhoid Rats'], battlefield: [...lands('Island', 2), ...lands('Swamp', 2), ...lands('Forest', 2)], library: lands('Island', 5) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Indominus Rex, Alpha') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : answer(s, s.decision.ask.kind === 'choose' && /abwerfen|Abwerfen/.test(s.decision.ask.prompt) ? ['Serra Angel', 'Typhoid Rats'].map(n => find(s, n)) : s.decision.ask.default);
  const rex = s.objs[find(s, 'Indominus Rex, Alpha')];
  assert.deepEqual(Object.keys(rex.counters).filter(k => rex.counters[k] > 0).sort(), ['Deathtouch', 'Flying', 'Vigilance']);
  assert.equal(s.players[0].hand.length, 3, 'a card for each counter');
});

test('DamageDone ValidCause$/TargetRelativeToCause$ (Imodane): a single-target spell damaging that creature, that much to each opponent', () => {
  let s = table([{ hand: ['Lightning Strike', 'Arc Trail'], battlefield: ['Imodane, the Pyrohammer', ...lands('Mountain', 4)] }, { battlefield: ['Hill Giant', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Strike') }), [find(s, 'Hill Giant')]);
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([s.players[1].life, s.players[2].life], [37, 37]);
  const n = s.log.length;
  s = act(s, 0, { type: 'cast', id: find(s, 'Arc Trail') });
  const tg = [find(s, 'Grizzly Bears'), 'p2'];
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : /target/.test(s.decision.ask.prompt) && tg.length ? answer(s, [tg.shift()]) : answerDefault(s);
  assert.ok(s.log.slice(n).some(l => /^Arc Trail fügt Grizzly Bears/.test(l)), 'the creature was damaged');
  assert.ok(!s.log.slice(n).some(l => /^Imodane/.test(l)), 'two targets: no trigger');
});

test('Panharmonicon ValidTurned$ (Panoptic Projektor): a turned-face-up trigger triggers an additional time', () => {
  let s = table([{ hand: ['Fathom Seer'], battlefield: ['Panoptic Projektor', ...lands('Island', 5)], library: lands('Island', 6) }, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph')));
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'turnUp'));
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 2 + 4, 'two Islands back, two cards drawn twice');
});

test('fuzz 165: Isildur’s Fateful Strike with fewer than four cards in hand exiles none (ChangeNum below 0)', () => {
  let s = table([{ hand: ["Isildur's Fateful Strike"], battlefield: lands('Swamp', 4) }, { hand: ['Forest', 'Forest'], battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: s.players[0].hand[0] }); // the only creature: the target needs no question
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
  assert.equal(s.players[1].hand.length, 2);
});

test('valid:canBeTurnedFaceUp, canReceiveCounters, PresentDefined$ (Staff Room): a face-down attacker that hit a player turns face up', () => {
  let s = table([{ hand: ['Experimental Lab // Staff Room', 'Fathom Seer'], battlefield: [...lands('Forest', 3), ...lands('Island', 3)], library: lands('Island', 4) }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: s.players[0].hand[0], face: 1 })); // the Room first: green mana
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph')));
  const seer = s.battlefield.find(id => s.objs[id].hidden);
  s.objs[seer].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: seer, target: 'p1' }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'mode' ? answer(s, [s.decision.ask.options.find(o => /face up/i.test(o.label)).i]) : answerDefault(s);
  assert.ok(!s.objs[seer].hidden, 'turned face up');
  assert.equal(s.players[0].hand.length, 2, 'Fathom Seer: draw two');
});

test('Continuous KeywordDefined$ (Rebbec): artifacts have protection from each mana value among your artifacts', () => {
  const offered = (mine, spell) => {
    const s = table([{ battlefield: ['Rebbec, Architect of Ascension', ...mine] }, { hand: [spell], battlefield: lands('Mountain', 2) }], { step: 'main1' });
    s.turn.priority = 1;
    return legalActions(s, 1).some(a => a.type === 'cast' && a.id === find(s, spell));
  };
  assert.equal(offered(['Sol Ring'], 'Shatter'), true, 'mana value 2 against a mana value 1 artifact');
  assert.equal(offered(['Sol Ring'], 'Smelt'), false, 'mana value 1: protected');
  assert.equal(offered(['Sol Ring', 'Mind Stone'], 'Shatter'), false, 'now mana value 2 as well');
});

test('Casualty X (Ob Nixilis, the Adversary): sacrifice any creature, the copy is not legendary and has starting loyalty equal to its power', () => {
  let s = table([{ hand: ['Ob Nixilis, the Adversary'], battlefield: [...lands('Swamp', 1), ...lands('Mountain', 2), 'Craw Wurm'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Ob Nixilis, the Adversary') });
  for (let i = 0; i < 16 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'yesno' && /Verluste/.test(s.decision.ask.prompt) ? answer(s, true) : answerDefault(s);
  const obs = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Ob Nixilis, the Adversary').map(id => s.objs[id]);
  assert.equal(obs.length, 2, 'both stay: the copy is not legendary');
  assert.deepEqual(obs.map(o => o.counters.LOYALTY).sort(), [3, 6], 'the card has 3, the copy X = 6 (Craw Wurm)');
  assert.ok(find(s, 'Craw Wurm', 'graveyard'));
});

test('mana RestrictValid$ nonSpell (Thran Turbine), valid:madness (Grave Scrabbler), valid:surveilledThisTurn (Eye of Duskmantle)', () => {
  let s = table([{ hand: ['Warping Wail'], battlefield: ['Thran Turbine', 'Icy Manipulator'] }, { battlefield: ['Grizzly Bears'] }], { step: 'untap' });
  for (let i = 0; i < 6 && !s.decision; i++) s = pass(s);
  s = answer(s, true);
  assert.equal(s.turn.step, 'upkeep');
  const acts = legalActions(s, 0);
  assert.ok(!acts.some(a => a.type === 'cast' && a.id === find(s, 'Warping Wail')), 'not for spells');
  assert.ok(acts.some(a => a.type === 'activate' && a.id === find(s, 'Icy Manipulator')), 'abilities');

  s = table([{ hand: ['Grave Scrabbler'], battlefield: ['Wild Mongrel', ...lands('Swamp', 2)], graveyard: ['Craw Wurm'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Wild Mongrel')));
  for (let i = 0; i < 16 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  assert.ok(find(s, 'Grave Scrabbler', 'battlefield') != null && s.objs[find(s, 'Grave Scrabbler', 'battlefield')].madness);
  assert.ok(find(s, 'Craw Wurm', 'hand'), 'madness paid: the creature card returns');

  s = table([{ hand: ['Consider'], battlefield: ['Eye of Duskmantle', 'Island'], graveyard: ['Hill Giant'], library: ['Grizzly Bears', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Consider') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : /Überwachen/.test(s.decision.ask.prompt) ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s);
  const fromGy = legalActions(s, 0).filter(a => a.type === 'cast' && s.objs[a.id]?.zone === 'graveyard').map(a => ch(s, s.objs[a.id]).name);
  assert.deepEqual([...new Set(fromGy)], ['Grizzly Bears'], 'only the surveilled card, not Hill Giant');
});

test('defined:Spawner>TriggeredCardLKICopy (Halana): pay {2}, the entering creature deals damage equal to its power to target creature', () => {
  let s = table([{ hand: ['Grizzly Bears'], battlefield: ['Halana, Kessig Ranger', ...lands('Forest', 4)] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  for (let i = 0; i < 16 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  assert.ok(find(s, 'Llanowar Elves', 'graveyard'));
  assert.ok(s.log.some(l => /^Grizzly Bears fügt Llanowar Elves 2 Schaden zu/.test(l)), 'the creature is the source');
});

test('PutCounter Choices$ Mandatory$ (Galadriel, Elven-Queen): Dominion — the Ring tempts you, a +1/+1 counter on your Ring-bearer', () => {
  let s = table([{ hand: ['Llanowar Elves'], battlefield: ['Galadriel, Elven-Queen', 'Forest'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Llanowar Elves') }));
  for (let i = 0; i < 20 && s.turn.step !== 'declareAttackers' && s.turn.step !== 'attackers'; i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'mode' && s.decision.ask.options.some(o => /Dominion/.test(o.label)) ? answer(s, [s.decision.ask.options.find(o => /Dominion/.test(o.label)).i]) : s.decision.ask.kind === 'attackers' ? answer(s, []) : answerDefault(s);
  assert.ok(s.battlefield.some(id => s.objs[id].counters?.P1P1 === 1), 'a +1/+1 counter on the Ring-bearer');
});

test('player valid damageDoneSingleSource GE5 (Dragon Cultist): a source you controlled dealt 5 or more damage this turn', () => {
  const run = spells => {
    let s = table([{ hand: spells, battlefield: ['Dragon Cultist', 'Grizzly Bears', ...lands('Mountain', 5)] }, {}], { step: 'main1' });
    s.cards[s.objs[find(s, 'Grizzly Bears')].card].commander = true; // the Background grants the trigger to your commander
    for (const n of spells) { s = act(s, 0, { type: 'cast', id: find(s, n) }); for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = !s.decision ? pass(s) : /target|Ziel/.test(s.decision.ask.prompt) ? answer(s, ['p1']) : answerDefault(s); }
    assert.equal(s.players[1].life, 35);
    for (let i = 0; i < 40 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Dragon').length;
  };
  assert.equal(run(['Lava Axe']), 1, 'one source, 5 damage');
  assert.equal(run(['Lightning Bolt', 'Shock']), 0, 'two sources, 3 and 2');
});

test("Token AtEOTCondition$ (Tilonalli's Summoner): the attacking tokens are exiled at end step unless you have the city's blessing", () => {
  const run = blessed => {
    let s = table([{ battlefield: ["Tilonalli's Summoner", ...lands('Mountain', 3)] }, {}], { step: 'main1' });
    s.objs[find(s, "Tilonalli's Summoner")].since = -1;
    if (blessed) s.players[0].blessing = true;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, "Tilonalli's Summoner"), target: 'p1' }]);
    for (let i = 0; i < 40 && s.turn.active === 0; i++) s = !s.decision ? pass(s) : s.decision.ask.kind === 'yesno' ? answer(s, true) : s.decision.ask.kind === 'number' ? answer(s, 2) : answerDefault(s);
    return [s.players[1].life, s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Elemental').length];
  };
  assert.deepEqual(run(false), [40 - 1 - 2, 0], 'the 1/1 and two 1/1 tokens attacked, then the tokens were exiled');
  assert.deepEqual(run(true), [40 - 1 - 2, 2], 'with the blessing they stay');
});

test('repl:Draw ActivePhases$/PlayerTurn$ (Island Sanctuary): skip the draw in your draw step; then creatures without flying or islandwalk can’t attack you', () => {
  let s = table([{ hand: ['Divination'], battlefield: ['Island Sanctuary', ...lands('Island', 3)], library: lands('Island', 4) }, { battlefield: ['Grizzly Bears', 'Wind Drake'] }], { step: 'untap' });
  for (let i = 0; i < 8 && !s.decision; i++) s = pass(s);
  assert.equal(s.decision.ask.kind, 'yesno');
  s = answer(s, true);
  assert.equal(s.players[0].hand.length, 1, 'the draw was skipped');
  while (s.turn.step !== 'main1') s = s.decision ? answerDefault(s) : pass(s);
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Divination') }));
  assert.equal(s.players[0].hand.length, 2, 'outside the draw step: no replacement');
  for (const id of s.battlefield) s.objs[id].since = -1;
  for (let i = 0; i < 80 && !(s.turn.active === 1 && s.decision?.ask.kind === 'attackers'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.throws(() => answer(s, [{ id: find(s, 'Grizzly Bears'), target: 'p0' }]));
  s = answer(s, [{ id: find(s, 'Wind Drake'), target: 'p0' }]);
});

test('trigger CounterRemovedOnce (Chandra, Fire Artisan): combat damage removes loyalty counters (120.3c), she deals that much to target opponent', () => {
  let s = table([{ battlefield: ['Hill Giant'] }, { battlefield: ['Chandra, Fire Artisan'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Chandra, Fire Artisan')].counters = { LOYALTY: 4 };
  s.objs[find(s, 'Hill Giant')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hill Giant'), target: find(s, 'Chandra, Fire Artisan') }]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Chandra, Fire Artisan')].counters.LOYALTY, 1);
  assert.equal(s.players[0].life + s.players[2].life, 80 - 3, 'three damage to an opponent of Chandra’s controller, once');
});

test('trigger ManifestDread (Paranormal Analyst): the card put into the graveyard this way goes to your hand', () => {
  let s = table([{ hand: ['Manifest Dread'], battlefield: ['Paranormal Analyst', ...lands('Forest', 2)], library: ['Grizzly Bears', 'Shock', 'Forest'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Manifest Dread') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.battlefield.some(id => s.objs[id].hidden), 'one manifested');
  assert.ok(find(s, 'Shock', 'hand'), 'the other came back to hand');
});

test("trigger Discover (Curator of Sun's Creation): discover again for the same value, only once each turn", () => {
  let s = table([{ hand: ['Hit the Mother Lode'], battlefield: ["Curator of Sun's Creation", ...lands('Mountain', 7)], library: ['Mountain', 'Grizzly Bears', 'Mountain', 'Hill Giant', 'Craw Wurm'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Hit the Mother Lode') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield') != null && find(s, 'Hill Giant', 'battlefield') != null, 'two discoveries');
  assert.ok(find(s, 'Craw Wurm', 'library'), 'not a third time');
});

test('TargetOnly Choices$ (Curious Herd): a 3/3 Beast for each artifact the target opponent controls', () => {
  let s = table([{ hand: ['Curious Herd'], battlefield: lands('Forest', 4) }, { battlefield: ['Sol Ring', 'Mind Stone'] }, { battlefield: ['Sol Ring'] }], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Curious Herd') }), ['p1']);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Beast').length, 2);
});

test('static DrawFromBottom (River Song): you draw from the bottom of your library, the opponent from the top', () => {
  let s = table([{ hand: ['Divination'], battlefield: ['River Song', ...lands('Island', 3)], library: ['Forest', 'Mountain', 'Plains', 'Swamp'] }, { library: ['Forest', 'Island'] }], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Divination') }));
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name), ['Swamp', 'Plains']);
  draw(s, 1);
  assert.deepEqual(s.players[1].hand.map(id => ch(s, s.objs[id]).name), ['Forest'], 'ValidPlayer$ You: not the opponent');
});

test('trigger SpellAbilityCopy IsSingleTarget$ (Grip of Chaos): cast spells and copies with a single target get a random new target', () => {
  let s = table([{ hand: ['Shock', 'Twincast'], battlefield: ['Grip of Chaos', ...lands('Mountain', 1), ...lands('Island', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Shock') }), ['p1']);
  s.turn.priority = 0;
  for (let i = 0; i < 6 && s.decision; i++) s = answerDefault(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Twincast') });
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.log.filter(l => l === 'Auslöser: Grip of Chaos').length, 3, 'Shock, Twincast and the copy');
});

test('Dig WithDifferentPowers$ (Rip, Spawn Hunter): any number of creature cards with different powers', () => {
  let s = table([{ battlefield: ['Rip, Spawn Hunter'], library: ['Forest', 'Grizzly Bears', 'Runeclaw Bear', 'Hill Giant', 'Forest', 'Forest'] }, {}], { step: 'upkeep' }); // from upkeep: main1 counts as the first main phase
  s.objs[find(s, 'Rip, Spawn Hunter')].tapped = true;
  for (let i = 0; i < 20 && !s.decision; i++) s = pass(s);
  assert.throws(() => answer(s, ['Grizzly Bears', 'Runeclaw Bear'].map(n => find(s, n, 'library'))), /verschiedene Stärken/);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name).sort(), ['Forest', 'Grizzly Bears', 'Hill Giant'], 'Forest: drawn in the draw step');
});

test('PutCounter PutOnDefined$/OnlyNewKind$ (Aven Courier): a counter of a chosen existing kind on the target, unless it already has that kind', () => {
  const go = tgt => {
    let s = table([{ battlefield: ['Aven Courier', 'Grizzly Bears', 'Runeclaw Bear'] }, {}], { step: 'main1' });
    s.objs[find(s, 'Grizzly Bears')].counters = { P1P1: 1 };
    s.objs[find(s, 'Aven Courier')].since = -1;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Aven Courier'), target: 'p1' }]);
    for (let i = 0; i < 6 && !/target|Ziel/.test(s.decision?.ask.prompt ?? ''); i++) s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [find(s, tgt)]);
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = go('Runeclaw Bear');
  assert.equal(s.objs[find(s, 'Runeclaw Bear')].counters?.P1P1, 1);
  s = go('Grizzly Bears');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].counters.P1P1, 1, 'already had that kind');
});

test('ChangeZone ForetoldCost$ (Ethereal Valkyrie): the card exiled face down is foretold, castable on a later turn for its mana cost reduced by {2}', () => {
  let s = table([{ hand: ['Ethereal Valkyrie', 'Hill Giant'], battlefield: [...lands('Plains', 3), ...lands('Island', 2), 'Mountain'], library: lands('Forest', 4) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Ethereal Valkyrie') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' && q.options.includes(find(s, 'Hill Giant', 'hand')) ? answer(s, [find(s, 'Hill Giant', 'hand')]) : answerDefault(s);
  }
  const g = s.exile.find(id => s.objs[id].foretold != null);
  assert.ok(g != null && s.objs[g].hidden, 'exiled face down, foretold');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast' && a.id === g), 'not this turn');
  s.turn.n += 4; // a later turn of P1
  for (const id of s.battlefield) s.objs[id].tapped = false;
  const a = legalActions(s, 0).find(a => a.type === 'cast' && a.id === g && a.alt === 'Foretell');
  assert.ok(a, 'castable as foretold');
  s = drain(act(s, 0, a));
  assert.ok(find(s, 'Hill Giant', 'battlefield'));
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 2, 'Hill Giant {3}{R} reduced by {2}: {1}{R}… paid with two lands');
});

test('static CountersRemain (Skullbriar): counters stay as it moves to the graveyard and back, not into a hand', () => {
  let s = table([{ battlefield: ['Skullbriar, the Walking Grave'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Skullbriar, the Walking Grave')].counters = { P1P1: 2 };
  destroy(s, find(s, 'Skullbriar, the Walking Grave'));
  assert.equal(s.objs[find(s, 'Skullbriar, the Walking Grave', 'graveyard')].counters.P1P1, 2);
  const o = move(s, find(s, 'Skullbriar, the Walking Grave', 'graveyard'), 'battlefield');
  assert.equal(ch(s, o).p, 3);
  const h = move(s, o.id, 'hand');
  assert.ok(!h.counters?.P1P1);
});

test('valid sharesAllCardTypesWithOther (Demonic Covenant): end step: a Demon, mill two; sacrificed only if the two share all card types', () => {
  const go = lib => {
    let s = table([{ battlefield: ['Demonic Covenant'], library: lib }, {}], { step: 'main2' });
    for (let i = 0; i < 10 && s.turn.step !== 'cleanup' && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  let s = go(['Grizzly Bears', 'Hill Giant', 'Forest']);
  assert.ok(find(s, 'Demonic Covenant', 'graveyard'), 'two creatures');
  assert.ok(s.battlefield.some(id => ch(s, s.objs[id]).name === 'Demon'));
  s = go(['Grizzly Bears', 'Forest', 'Forest']);
  assert.ok(find(s, 'Demonic Covenant', 'battlefield'), 'a creature and a land');
});

test('defined Returned, valid hasANonBasicLandType (Wonderscape Sage): draw, then discard unless the returned land had a nonbasic land type', () => {
  const go = land => {
    let s = table([{ hand: ['Shock'], battlefield: ['Wonderscape Sage', land], library: lands('Island', 3) }, {}], { step: 'main1' });
    s.objs[find(s, 'Wonderscape Sage')].since = -1;
    const a = legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Wonderscape Sage'));
    s = act(s, 0, a);
    for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.players[0].hand.length;
  };
  assert.equal(go('Desert'), 3, 'Shock, Desert and the drawn card');
  assert.equal(go('Forest'), 2, 'a basic land type only: discard one');
});

test('count Valid$PlaneswalkerType (Tam, the Possibility): proliferate once per planeswalker type among your planeswalkers', () => {
  let s = table([{ battlefield: ['Tam, the Possibility', 'Jace Beleren', 'Chandra, Fire Artisan', 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Tam, the Possibility')].since = -1;
  const j = find(s, 'Jace Beleren');
  s.objs[j].counters = { LOYALTY: 1 };
  s.objs[find(s, 'Chandra, Fire Artisan')].counters = { LOYALTY: 4 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Tam, the Possibility')));
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' && q.options.includes(j) ? answer(s, [j]) : answerDefault(s);
  }
  assert.equal(s.objs[j].counters.LOYALTY, 1 + 2, 'Jace and Chandra: two types (Tam is a creature)');
});

test('typelist:Planeswalker (Leori, Sparktouched Hunter): choose a planeswalker type; abilities of planeswalkers of that type are copied this turn', () => {
  let s = table([{ battlefield: ['Leori, Sparktouched Hunter', 'Jace Beleren'], library: lands('Island', 6) }, { library: lands('Island', 6) }], { step: 'main1' });
  s.objs[find(s, 'Leori, Sparktouched Hunter')].since = -1;
  s.objs[find(s, 'Jace Beleren')].counters = { LOYALTY: 3 };
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Leori, Sparktouched Hunter'), target: 'p1' }]);
  for (let i = 0; i < 20 && s.decision?.ask.prompt !== 'Typ wählen'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [s.decision.ask.options.find(o => o.label === 'Jace').i]);
  for (let i = 0; i < 20 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = act(s, 0, legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, 'Jace Beleren'))[0]); // +2: each player draws a card
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].hand.length, 2, 'the ability and its copy');
});

test('ImmediateTrigger RememberDiscarded$ (Ill-Timed Explosion): discard two, then X damage to each creature, X the highest mana value discarded', () => {
  let s = table([{ hand: ['Ill-Timed Explosion', 'Runeclaw Bear', 'Shock'], battlefield: [...lands('Island', 2), ...lands('Mountain', 2)], library: lands('Island', 2) }, { battlefield: ['Craw Wurm', 'Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Ill-Timed Explosion') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' && q.options.includes(find(s, 'Shock', 'hand')) ? answer(s, [find(s, 'Runeclaw Bear', 'hand'), find(s, 'Shock', 'hand')]) : answerDefault(s);
  }
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), '2 damage: Runeclaw Bear has mana value 2');
  assert.ok(find(s, 'Hill Giant', 'battlefield') && find(s, 'Craw Wurm', 'battlefield'));
});

test('Dig ForEachColorPair$ (Niv-Mizzet Reborn): one card of exactly each color pair to hand, the rest to the bottom', () => {
  let s = table([{ hand: ['Niv-Mizzet Reborn'], battlefield: [...lands('Plains', 1), ...lands('Island', 1), ...lands('Swamp', 1), ...lands('Mountain', 1), ...lands('Forest', 1)],
    library: ['Lightning Helix', 'Electrolyze', 'Shock', 'Terminate', 'Forest', 'Boros Charm', 'Grizzly Bears', 'Island', 'Island', 'Island', 'Plains'] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Niv-Mizzet Reborn') }));
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players[0].hand.map(id => ch(s, s.objs[id]).name).sort(), ['Electrolyze', 'Lightning Helix', 'Terminate'], 'RW once, UR, BR');
  assert.equal(ch(s, s.objs[s.players[0].library[0]]).name, 'Plains', 'the eleventh card stays on top');
});

test("ChooseType TypesFromDefined$/Note$, count CardNumNotedTypes (Volo, Itinerant Scholar): Volo's Journal notes new creature types, Volo draws that many", () => {
  let s = table([{ hand: ['Volo, Itinerant Scholar', 'Grizzly Bears', 'Runeclaw Bear', 'Hill Giant'], battlefield: [...lands('Forest', 9), ...lands('Island', 2), ...lands('Mountain', 3)], library: lands('Island', 5) }, {}], { step: 'main1' });
  for (const n of ['Volo, Itinerant Scholar', 'Grizzly Bears', 'Runeclaw Bear', 'Hill Giant']) {
    s = act(s, 0, { type: 'cast', id: find(s, n) });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  }
  const j = s.battlefield.find(id => ch(s, s.objs[id]).name === "Volo's Journal");
  assert.deepEqual(s.objs[j].notedTypes, ['Bear', 'Giant']);
  s.objs[find(s, 'Volo, Itinerant Scholar')].since = -1;
  const hand = s.players[0].hand.length;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Volo, Itinerant Scholar')));
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, hand + 2);
});

test('valid ManaCostPartialBlue, count TriggeredCard$ChromaSource (Namor the Sub-Mariner): a Merfolk per blue mana symbol of a noncreature spell', () => {
  let s = table([{ hand: ['Divination', 'Shock', 'Counterspell'], battlefield: ['Namor the Sub-Mariner', ...lands('Island', 5), 'Mountain'], library: lands('Island', 3) }, { hand: ['Lightning Bolt'] }], { step: 'main1' });
  for (const n of ['Divination', 'Shock']) {
    s = act(s, 0, { type: 'cast', id: find(s, n) });
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Merfolk').length, 1, 'Divination {2}{U}: one; Shock: none');
  assert.equal(ch(s, s.objs[find(s, 'Namor the Sub-Mariner')]).p, 2, 'Namor is a Merfolk too');
});

test('GenericChoice Guess$ (Master of Predicaments): the damaged player guesses; on a wrong guess you may cast the chosen card for free', () => {
  let s = table([{ hand: ['Craw Wurm'], battlefield: ['Master of Predicaments'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Master of Predicaments')].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Master of Predicaments'), target: 'p1' }]);
  for (let i = 0; i < 20 && s.decision?.seat !== 1; i++) s = s.decision ? answerDefault(s) : pass(s);
  const q = s.decision.ask;
  assert.equal(q.kind, 'mode');
  assert.equal(q.default[0], 0, 'no hint in the default (the right guess here)');
  s = answer(s, [q.options.find(o => /not greater than 4$/.test(o.label)).i]); // wrong: Craw Wurm has mana value 6
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Craw Wurm', 'battlefield'));
});

test('StoreSVar AdditiveForEach, count PlayerCountRemembered$SVarAmount (Plague of Vermin): rounds of paying life, then a Rat per life paid', () => {
  let s = table([{ hand: ['Plague of Vermin'], battlefield: lands('Swamp', 7) }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Plague of Vermin') });
  const plan = [3, 2, 1, 0, 0, 0];
  for (let i = 0; i < 30 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'number') assert.equal(q.default, 0, 'no life paid by default');
    s = !q ? pass(s) : q.kind === 'number' ? answer(s, plan.shift()) : answerDefault(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [36, 38]);
  assert.deepEqual([0, 1].map(seat => s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === seat).length), [4, 2]);
});

test('defined BottomOfLibrary (Grenzo, Dungeon Warden): mill the bottom card; a creature with power up to Grenzo’s enters', () => {
  let s = table([{ battlefield: ['Grenzo, Dungeon Warden', ...lands('Mountain', 2)], library: ['Forest', 'Craw Wurm', 'Grizzly Bears'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Grenzo, Dungeon Warden')].counters = { P1P1: 2 };
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Grenzo, Dungeon Warden')));
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Grizzly Bears', 'battlefield'));
  assert.equal(s.players[0].library.length, 2);
});

test('cond Foretold (Poison the Cup): scry 2 only when cast foretold', () => {
  const go = foretell => {
    let s = table([{ hand: ['Poison the Cup'], battlefield: lands('Swamp', 3), library: lands('Forest', 3) }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
    let id = find(s, 'Poison the Cup');
    if (foretell) { const o = move(s, id, 'exile', { faceDown: '@facedown' }); o.foretold = s.turn.n - 1; id = o.id; }
    s = act(s, 0, foretell ? legalActions(s, 0).find(a => a.type === 'cast' && a.id === id && a.alt === 'Foretell') : { type: 'cast', id });
    let scry = false;
    for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
      const q = s.decision?.ask;
      if (q && /^Hellsicht/.test(q.prompt)) scry = true;
      s = !q ? pass(s) : /target|Ziel/.test(q.prompt) ? answer(s, [find(s, 'Hill Giant')]) : answerDefault(s);
    }
    assert.ok(find(s, 'Hill Giant', 'graveyard'));
    return scry;
  };
  assert.equal(go(true), true);
  assert.equal(go(false), false);
});

test('count LifeStartedThisTurnWith (Sengir, the Dark Baron): gain the life the losing player had as the turn began', () => {
  let s = table([{ battlefield: ['Sengir, the Dark Baron'] }, {}, {}], { step: 'main1' });
  s.players[1].lifeAtTurn = 7;
  s.players[1].life = 0;
  for (let i = 0; i < 6 && (s.decision || s.stack.length || !s.players[1].lost); i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 47);
});

test('Discard Mandatory$ (Chains of Mephistopheles): a draw outside the first in the draw step becomes discard, then draw', () => {
  let s = table([{ battlefield: ['Chains of Mephistopheles'] }, { hand: ['Divination', 'Shock'], battlefield: lands('Island', 3), library: lands('Forest', 5) }], { step: 'main1', active: 1 });
  s = act(s, 1, { type: 'cast', id: find(s, 'Divination') });
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(find(s, 'Shock', 'graveyard'));
  assert.equal(s.players[1].hand.length, 1, 'two discards, two draws');
  assert.equal(s.players[1].library.length, 3);
});

test('count IsPrime (Zimone, All-Questioning): a land entered and a prime number of lands: Primo with that many counters', () => {
  const go = n => {
    let s = table([{ hand: ['Forest'], battlefield: ['Zimone, All-Questioning', ...lands('Forest', n - 1)] }, {}], { step: 'main1' });
    s = act(s, 0, { type: 'play', id: find(s, 'Forest', 'hand') });
    for (let i = 0; i < 40 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    const t = s.battlefield.find(id => s.objs[id].token);
    return t == null ? null : s.objs[t].counters.P1P1;
  };
  assert.equal(go(3), 3);
  assert.equal(go(4), null, '4 is not prime');
});

test('count TargetedPlayer$Amount (Hollow Marauder): draw a card for each targeted opponent who discarded no card with mana value 4 or greater', () => {
  let s = table([{ hand: ['Hollow Marauder'], battlefield: lands('Swamp', 7), library: lands('Swamp', 4) }, { hand: ['Shock'] }, { hand: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Hollow Marauder') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : /target|Ziel/.test(q.prompt) ? answer(s, ['p1', 'p2']) : answerDefault(s);
  }
  assert.equal(s.players[0].hand.length, 1, 'two opponents, one discarded Craw Wurm');
});

test('Sacrifice Random$ (Tyrant of Discord): random sacrifices, repeated while nonland permanents are sacrificed', () => {
  const go = opp => {
    let s = table([{ hand: ['Tyrant of Discord'], battlefield: lands('Mountain', 7) }, { battlefield: opp }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Tyrant of Discord') });
    for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) {
      assert.notEqual(s.decision?.seat, 1, 'the opponent chooses nothing');
      s = s.decision ? answerDefault(s) : pass(s);
    }
    return s.battlefield.filter(id => s.objs[id].ctrl === 1).length;
  };
  assert.equal(go(['Grizzly Bears', 'Hill Giant', 'Sol Ring']), 0, 'only nonland permanents: all of them');
  assert.equal(go(lands('Forest', 5)), 4, 'a land: it stops');
});

test('static BlockTapped (Masako the Humorless): your tapped creatures can block', () => {
  let s = table([{ battlefield: ['Masako the Humorless', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1', active: 1 });
  s.objs[find(s, 'Hill Giant')].since = -1;
  s.objs[find(s, 'Grizzly Bears')].tapped = true;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Hill Giant'), target: 'p0' }]);
  for (let i = 0; i < 10 && s.decision?.ask.kind !== 'blockers'; i++) s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Hill Giant') }]);
  for (let i = 0; i < 10 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 40, 'blocked');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('trigger LifeGained ValidSource$/Spell$ (Firesong and Sunspeaker): a white instant that gains life triggers 3 damage; lifelink of a red spell is a gain from that spell (119.9)', () => {
  let s = table([{ hand: ['Lightning Helix'], battlefield: ['Firesong and Sunspeaker', 'Mountain', 'Plains'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Helix') });
  for (let i = 0; i < 16 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : /target|Ziel/.test(q.prompt) ? answer(s, ['p1']) : answerDefault(s);
  }
  assert.equal(s.log.filter(l => l === 'Auslöser: Firesong and Sunspeaker').length, 2, 'its own life gain and the lifelink gain');
  assert.equal(s.players[1].life, 40 - 3 - 3 - 3);
  assert.equal(s.players[0].life, 46);
  s = table([{ hand: ['Lightning Bolt'], battlefield: ['Firesong and Sunspeaker', 'Mountain'] }, {}], { step: 'main1' });
  s = answer(act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') }), ['p1']);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].life, 43, 'lifelink from a red spell');
  assert.ok(!s.log.includes('Auslöser: Firesong and Sunspeaker'), 'not a white spell');
});

test('trigger TurnFaceUp ValidCause$ SpellAbility.YouCtrl (Growing Dread): a +1/+1 counter when you turn a permanent face up, not when an opponent does', () => {
  let s = table([{ hand: ['Exalted Angel'], battlefield: ['Growing Dread', ...lands('Plains', 7)] }, { hand: ['Exalted Angel'], battlefield: lands('Plains', 7) }], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Morph')));
  const mine = s.battlefield.find(x => s.objs[x].hidden && s.objs[x].ctrl === 0);
  s = drain(act(s, 0, { type: 'turnUp', id: mine }));
  assert.equal(s.objs[mine].counters?.P1P1, 1);
  s.turn.active = 1; s.turn.priority = 1;
  s = drain(act(s, 1, legalActions(s, 1).find(a => a.type === 'cast' && a.alt === 'Morph')));
  const theirs = s.battlefield.find(x => s.objs[x].hidden && s.objs[x].ctrl === 1);
  s = drain(act(s, 1, { type: 'turnUp', id: theirs }));
  assert.ok(!s.objs[theirs].counters?.P1P1);
});

test('fuzz 169: Vesuvan Doppelganger copying itself each upkeep keeps one upkeep trigger (no doubling)', () => {
  let s = table([{ hand: ['Vesuvan Doppelganger'], battlefield: [...lands('Island', 5), 'Grizzly Bears'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Vesuvan Doppelganger') });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) { const q = s.decision?.ask; s = q ? (q.kind === 'choose' ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s)) : pass(s); }
  const me = s.battlefield.find(id => s.objs[id].copyMod);
  const per = {};
  for (let i = 0; i < 300 && s.turn.n < 10; i++) {
    const q = s.decision?.ask;
    if (q && /copy/.test(q.prompt)) { per[s.turn.n] = (per[s.turn.n] || 0) + 1; s = answer(s, [me]); continue; } // copies itself
    s = q ? answerDefault(s) : pass(s);
  }
  assert.deepEqual(Object.values(per), [1, 1, 1, 1]);
});

test('count TargetedPlayer$StartingLife (Torgaar, Famine Incarnate): the target’s life becomes half their starting life total (903.7: 40)', () => {
  let s = table([{ hand: ['Torgaar, Famine Incarnate'], battlefield: lands('Swamp', 8) }, {}], { step: 'main1' });
  s.players[1].life = 33;
  s = act(s, 0, { type: 'cast', id: find(s, 'Torgaar, Famine Incarnate') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : q.kind === 'choose' && /target|Ziel/.test(q.prompt) ? answer(s, ['p1']) : q.kind === 'choose' ? answer(s, []) : answerDefault(s);
  }
  assert.equal(s.players[1].life, 20);
});

test('count Escaped (Polukranos, Unchained): six +1/+1 counters, twelve if it escaped', () => {
  let s = table([{ hand: ['Polukranos, Unchained'], battlefield: [...lands('Swamp', 2), ...lands('Forest', 2)] }, {}], { step: 'main1' });
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Polukranos, Unchained') }));
  assert.equal(s.objs[find(s, 'Polukranos, Unchained')].counters.P1P1, 6);
  s = table([{ graveyard: ['Polukranos, Unchained', ...lands('Island', 6)], battlefield: [...lands('Swamp', 4), ...lands('Forest', 3)] }, {}], { step: 'main1' });
  const esc = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Escape');
  assert.ok(esc);
  s = drain(act(s, 0, esc));
  assert.equal(s.objs[find(s, 'Polukranos, Unchained')].counters.P1P1, 12);
});

test('count TriggerObjectsAttackers$CardPower (Witch-king, Sky Scourge): exile the top X cards, X the Wraiths’ total power', () => {
  let s = table([{ battlefield: ['Witch-king, Sky Scourge'], library: lands('Swamp', 10) }, {}], { step: 'main1' });
  const w = find(s, 'Witch-king, Sky Scourge');
  s.objs[w].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: w, target: 'p1' }]);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].library.length, 10 - ch(s, s.objs[w]).p);
});

test('count PlayerCountRememberedPlayer$HasPropertyisMonarch (Garland, Royal Kidnapper): control of the creature lasts while that player is the monarch', () => {
  let s = table([{ hand: ['Garland, Royal Kidnapper'], battlefield: [...lands('Island', 2), ...lands('Swamp', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Garland, Royal Kidnapper') });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    s = !q ? pass(s) : /target|Ziel/.test(q.prompt) && q.options.includes('p1') ? answer(s, ['p1']) : answerDefault(s);
  }
  const b = find(s, 'Grizzly Bears');
  assert.ok(s.players[1].monarch);
  assert.equal(ch(s, s.objs[b]).ctrl ?? s.objs[b].ctrl, 0);
  assert.equal(ch(s, s.objs[b]).p, 4, 'yours but not owned: +2/+2');
  becomeMonarch(s, 0);
  s = drain(s);
  assert.equal(ch(s, s.objs[b]).ctrl ?? s.objs[b].ctrl, 1, 'back once P2 is no longer the monarch');
});

test('trigger PhaseIn (King of the Oathbreakers): targeted by a spell it phases out; as it phases in, a tapped 1/1 Spirit', () => {
  let s = table([{ battlefield: ['King of the Oathbreakers'] }, { hand: ['Shock'], battlefield: ['Mountain'] }], { step: 'main1', active: 1 });
  s = answer(act(s, 1, { type: 'cast', id: find(s, 'Shock') }), [find(s, 'King of the Oathbreakers')]);
  for (let i = 0; i < 8 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'King of the Oathbreakers', 'phased')]?.zone, 'phased');
  for (let i = 0; i < 30 && s.turn.active !== 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  for (let i = 0; i < 6 && (s.decision || s.stack.length || s.turn.step === 'untap'); i++) s = s.decision ? answerDefault(s) : pass(s);
  const t = s.battlefield.filter(id => s.objs[id].token);
  assert.equal(t.length, 1);
  assert.ok(s.objs[t[0]].tapped, 'created tapped');
});

test('trigger BecomeMonarch BeginTurn$ You (Knights of the Black Rose): drain 2 when an opponent takes the crown you had as the turn began', () => {
  let s = table([{ battlefield: ['Knights of the Black Rose'] }, { battlefield: ['Hill Giant'] }], { step: 'upkeep', active: 1 });
  becomeMonarch(s, 0);
  s.turn.monarchAtStart = 0;
  s = drain(s);
  becomeMonarch(s, 1);
  s = drain(s);
  assert.deepEqual(s.players.map(p => p.life), [42, 38]);
  s.turn.monarchAtStart = 1;
  becomeMonarch(s, 0); s = drain(s); becomeMonarch(s, 1); s = drain(s);
  assert.deepEqual(s.players.map(p => p.life), [42, 38], 'not the monarch as the turn began');
});

test('ChooseNumber Notify$ (Choice of Damnations): the target opponent chooses a number; lose that much life or sacrifice all but that many permanents', () => {
  const go = (n, mode) => {
    let s = table([{ hand: ['Choice of Damnations'], battlefield: lands('Swamp', 6) }, { battlefield: ['Grizzly Bears', 'Hill Giant', 'Forest'] }], { step: 'main1' });
    s = act(s, 0, { type: 'cast', id: find(s, 'Choice of Damnations') });
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
      const q = s.decision?.ask;
      if (q?.kind === 'number') { assert.equal(q.default, 3, 'keeps all three permanents by default'); s = answer(s, n); continue; }
      s = !q ? pass(s) : q.kind === 'mode' ? answer(s, [q.options[mode].i]) : answerDefault(s);
    }
    return [s.players[1].life, s.battlefield.filter(id => s.objs[id].ctrl === 1).length];
  };
  assert.deepEqual(go(1, 1), [40, 1], 'sacrifices all but one');
  assert.deepEqual(go(5, 0), [35, 3], 'loses 5 life');
});

test('valid withModular (Arcbound Overseer): each upkeep a +1/+1 counter on each creature you control with modular', () => {
  let s = table([{ battlefield: ['Arcbound Overseer', 'Arcbound Worker', 'Grizzly Bears'] }, {}], { step: 'untap' });
  s.objs[find(s, 'Arcbound Overseer')].counters = { P1P1: 6 };
  s.objs[find(s, 'Arcbound Worker')].counters = { P1P1: 1 };
  for (let i = 0; i < 6 && s.turn.step !== 'draw'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(['Arcbound Overseer', 'Arcbound Worker', 'Grizzly Bears'].map(n => s.objs[find(s, n)].counters?.P1P1 || 0), [7, 2, 0]);
});

test('trigger DamageDone TargetRelativeToSource$ Player.CardOwner (The Beast, Deathless Prince): a creature dealing combat damage to its owner untaps the Beast and draws', () => {
  let s = table([{ battlefield: ['The Beast, Deathless Prince', 'Hill Giant'], library: lands('Swamp', 3) }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const beast = find(s, 'The Beast, Deathless Prince'), bear = find(s, 'Grizzly Bears'), giant = find(s, 'Hill Giant');
  s.objs[beast].tapped = true;
  s.objs[bear].ctrl = 0;
  for (const id of [bear, giant]) s.objs[id].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: bear, target: 'p1' }, { id: giant, target: 'p1' }]);
  for (let i = 0; i < 12 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[1].life, 35);
  assert.ok(!s.objs[beast].tapped);
  assert.equal(s.players[0].hand.length, 1, 'once: only the Bears hit its owner');
});

test('replacement Draw FirstExtraCardDrawnThisTurn$ (Reed Richards): the first card drawn each turn outside the draw step’s first draw becomes four', () => {
  let s = table([{ battlefield: ['Reed Richards, Smartest Man'], library: lands('Island', 20) }, {}], { step: 'upkeep' });
  for (let i = 0; i < 6 && s.turn.step !== 'main1'; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.players[0].hand.length, 1, 'the draw step’s first card is a normal draw');
  draw(s, 0, 2);
  s = drain(s);
  assert.equal(s.players[0].hand.length, 1 + 4 + 1, 'first extra draw becomes four, the second is normal');
  draw(s, 0, 1);
  assert.equal(s.players[0].hand.length, 7, 'only the first time each turn');
});

test('ReduceCost Type$ Foretell FirstForetell$ (Ranar the Ever-Watchful): the first card you foretell each turn costs {0}', () => {
  let s = table([{ battlefield: ['Ranar the Ever-Watchful'], hand: ['Saw It Coming', 'Demon Bolt'] }, {}], { step: 'main1' });
  const f = legalActions(s, 0).find(a => a.type === 'foretell');
  assert.ok(f, 'offered without lands');
  s = drain(act(s, 0, f));
  assert.ok(!legalActions(s, 0).some(a => a.type === 'foretell'), 'the second one costs {2} again');
  const t = table([{ hand: ['Saw It Coming'] }, {}], { step: 'main1' });
  assert.ok(!legalActions(t, 0).some(a => a.type === 'foretell'), 'not without Ranar');
});

test('UntapAll RememberUntapped$ (Breaking Wave): untap all tapped creatures and tap all untapped ones', () => {
  let s = table([{ hand: ['Breaking Wave'], battlefield: [...lands('Island', 4), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s.objs[find(s, 'Hill Giant')].tapped = true;
  s = drain(act(s, 0, { type: 'cast', id: find(s, 'Breaking Wave') }));
  assert.equal(s.objs[find(s, 'Hill Giant')].tapped, false);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].tapped, true);
});

test('defined TriggeredAttackerOwner (Nihiloor): attacking with a creature an opponent owns drains its owner for 2', () => {
  let s = table([{ battlefield: ['Nihiloor'] }, { battlefield: ['Grizzly Bears'] }, {}], { step: 'main1' });
  const b = find(s, 'Grizzly Bears');
  Object.assign(s.objs[b], { ctrl: 0, since: -1 });
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: b, target: 'p2' }]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map(p => p.life), [42, 38, 40]);
});

test('count Valid$DifferentColorPair (Niv-Mizzet, Guildpact): different two-color combinations among your permanents that are exactly two colors', () => {
  const s = table([{ battlefield: ['Niv-Mizzet, Guildpact', 'Azorius Signet', 'Boros Reckoner', 'Lightning Helix', 'Hill Giant'] }, {}], { step: 'main1' });
  const sa = { ctrl: 0, src: find(s, 'Niv-Mizzet, Guildpact'), svars: {}, remembered: [], targets: {}, chain: [] };
  assert.equal(amount(s, sa, 'Count$Valid Card.YouCtrl$DifferentColorPair'), 1, 'Boros Reckoner (R/W) and Lightning Helix (RW) share a pair; Signet and Giant are not two-colored');
});

test('valid webSlinged and CastSA>Returned$CardManaCost (Scarlet Spider, Ben Reilly): cast with web-slinging, it enters with counters equal to the returned creature’s mana value', () => {
  let s = table([{ hand: ['Scarlet Spider, Ben Reilly'], battlefield: ['Mountain', 'Forest', 'Hill Giant'] }, {}], { step: 'main1' });
  s.objs[find(s, 'Hill Giant')].tapped = true;
  const ws = legalActions(s, 0).find(a => a.type === 'cast' && a.alt === 'Web-slinging');
  assert.ok(ws);
  s = act(s, 0, ws);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const sp = find(s, 'Scarlet Spider, Ben Reilly');
  assert.equal(s.objs[sp].webSlinged, true);
  assert.equal(s.objs[sp].counters?.P1P1, 4);
});

test('count MaxCombatDamageThisTurn (Sidequest: Play Blitzball): transforms at end of combat if a player was dealt 6 or more combat damage', () => {
  const go = names => {
    let s = table([{ battlefield: ['Sidequest: Play Blitzball', ...names] }, {}], { step: 'main1' });
    const ids = names.map(n => find(s, n));
    for (const id of ids) s.objs[id].since = -1;
    for (let i = 0; i < 20 && s.decision?.ask.kind !== 'attackers'; i++) s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, ids.map(id => ({ id, target: 'p1' })));
    for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) s = s.decision ? answerDefault(s) : pass(s);
    return [s.players[1].life, s.objs[s.battlefield.find(id => s.objs[id].def === s.objs[s.battlefield[0]].def)].face || 0];
  };
  assert.deepEqual(go(['Grizzly Bears', 'Hill Giant']), [33, 1]);
  assert.deepEqual(go(['Grizzly Bears']), [36, 0]);
});

test('fuzz 170: sharesNameWith a Valid pool (Central Elevator): search for a Room that doesn’t share a name with a Room you control', () => {
  let s = table([{ hand: ['Central Elevator // Promising Stairs'], battlefield: lands('Island', 4), library: ['Central Elevator // Promising Stairs', 'Unholy Annex // Ritual Chamber', 'Island'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: s.players[0].hand[0], face: 0 });
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'choose') assert.deepEqual(q.options.map(id => ch(s, s.objs[id]).name).filter(n => /Elevator|Annex/.test(n)).length, 1, 'only the other Room');
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.ok(!s.log.some(l => /nicht unterstützt/.test(l)));
  assert.deepEqual(s.players[0].hand.map(id => def(s.objs[id].def).name), ['Unholy Annex // Ritual Chamber']);
});

test('count CastTotalManaSpent Desert (Cataclysmic Prospecting): a tapped Treasure for each mana from a Desert spent', () => {
  let s = table([{ hand: ['Cataclysmic Prospecting'], battlefield: ['Mountain', 'Mountain', 'Desert'] }, {}], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Cataclysmic Prospecting'), x: 1 });
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const t = s.battlefield.filter(id => s.objs[id].token);
  assert.equal(t.length, 1);
  assert.ok(s.objs[t[0]].tapped);
});

test('Charm Chooser$ Opponent, defined ChoosingPlayer (Fatal Lore): you pick an opponent, that player chooses the mode', () => {
  let s = table([{ hand: ['Fatal Lore'], battlefield: lands('Swamp', 4), library: lands('Swamp', 5) }, { battlefield: ['Grizzly Bears'], library: lands('Forest', 5) }, { battlefield: ['Hill Giant'], library: lands('Forest', 5) }], { step: 'main1' });
  s = act(s, 0, { type: 'cast', id: find(s, 'Fatal Lore') });
  assert.equal(s.decision.seat, 0);
  assert.match(s.decision.ask.prompt, /Welcher Gegner/);
  s = answer(s, ['p2']);
  assert.equal(s.decision.seat, 2, 'the chosen opponent chooses the mode');
  s = answer(s, [1]);
  assert.deepEqual(s.decision.ask.options, [find(s, 'Hill Giant')], 'only creatures the choosing player controls');
  s = answer(s, [find(s, 'Hill Giant')]);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(!s.battlefield.includes(find(s, 'Hill Giant', 'graveyard')));
  assert.equal(s.players[2].hand.length, 3, 'that player draws up to three');
});

test('valid wasDealtDamageThisGameBy Self (The Fallen): each upkeep 1 damage to each opponent it has dealt damage to this game', () => {
  let s = table([{ battlefield: ['The Fallen'] }, {}, {}], { step: 'main1' });
  const f = find(s, 'The Fallen');
  s.objs[f].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: f, target: 'p1' }]);
  for (let i = 0; i < 80 && !(s.turn.active === 0 && s.turn.step === 'draw'); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual(s.players.map(p => p.life), [40, 37, 40], '2 combat damage, then 1 at your next upkeep; not P3');
});

test('keyword Transfigure (702.71a, Fleshwrither): sacrifice it, put a creature card with the same mana value from your library onto the battlefield', () => {
  let s = table([{ battlefield: ['Fleshwrither', ...lands('Swamp', 3)], library: ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Swamp'] }, {}], { step: 'main1' });
  const a = legalActions(s, 0).find(x => x.type === 'activate' && x.id === find(s, 'Fleshwrither'));
  assert.ok(a);
  s = act(s, 0, a);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'choose' && q.options.length && q.options.every(id => s.objs[id]?.zone === 'library')) assert.deepEqual(q.options.map(id => def(s.objs[id].def).name), ['Hill Giant'], 'mana value 4 only');
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.ok(s.battlefield.includes(find(s, 'Hill Giant')));
  assert.equal(s.objs[find(s, 'Fleshwrither')].zone, 'graveyard');
});

test('valid TriggeredCrew (Mindlink Mech): crewed for the first time, it becomes a copy of a creature that crewed it (4/3, flying)', () => {
  let s = table([{ battlefield: ['Mindlink Mech', 'Hill Giant', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const mech = find(s, 'Mindlink Mech'), giant = find(s, 'Hill Giant');
  const crew = legalActions(s, 0).find(a => a.type === 'activate' && a.id === mech);
  s = act(s, 0, crew);
  for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) {
    const q = s.decision?.ask;
    if (q?.kind === 'choose' && q.options.includes(giant) && !s.objs[giant].tapped) { s = answer(s, [giant]); continue; } // crew with the Giant
    if (q?.kind === 'choose' && /target|Ziel/i.test(q.prompt)) { assert.deepEqual(q.options, [giant], 'only the creature that crewed it'); }
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(ch(s, s.objs[mech]).name, 'Hill Giant');
  assert.deepEqual([ch(s, s.objs[mech]).p, ch(s, s.objs[mech]).t], [4, 3]);
});

test('valid CanEnchantRemembered (Sovereigns of Lost Alara): a creature attacking alone fetches an Aura that could enchant it, attached to it', () => {
  let s = table([{ battlefield: ['Sovereigns of Lost Alara', 'Grizzly Bears'], library: ['Pacifism', 'Island', 'Forest'] }, {}], { step: 'main1' });
  const b = find(s, 'Grizzly Bears');
  s.objs[b].since = -1;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: b, target: 'p1' }]);
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  const aura = find(s, 'Pacifism');
  assert.equal(s.objs[aura].zone, 'battlefield');
  assert.equal(s.objs[aura].attachedTo, b);
});

test('RaiseCost UnlessValidTarget$ (Mavinda): cast an instant from your graveyard; {8} more unless it targets a creature you control', () => {
  const go = target => {
    let s = table([{ battlefield: ["Mavinda, Students' Advocate", 'Grizzly Bears', 'Mountain'], graveyard: ['Shock'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
    const m = find(s, "Mavinda, Students' Advocate");
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === m));
    if (s.decision) s = answer(s, [find(s, 'Shock')]);
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Shock'));
    assert.ok(cast, 'castable from the graveyard');
    try { s = act(s, 0, cast); s = answer(s, [find(s, target)]); } catch (e) { if (e.name !== 'Illegal' && !/bezahl|Mana/i.test(e.message)) throw e; return 'refused'; }
    for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    return [s.objs[find(s, target)].zone, s.objs[find(s, 'Shock')].zone];
  };
  assert.deepEqual(go('Grizzly Bears'), ['graveyard', 'exile'], 'targets your creature: {R}, then exiled');
  assert.equal(go('Hill Giant'), 'refused', 'another target: {8} more, not payable');
});

test('defined FlippedTails (Goblin Assassin): as it enters each player flips a coin; each player with tails sacrifices a creature', () => {
  let some = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    let s = table([{ hand: ['Goblin Assassin'], battlefield: [...lands('Mountain', 5), 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1', seed });
    s = act(s, 0, { type: 'cast', id: find(s, 'Goblin Assassin') });
    for (let i = 0; i < 12 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
    const tails = seat => s.log.filter(l => l === `P${seat + 1} wirft eine Münze: Zahl`).length;
    const dead = seat => s.players[seat].graveyard.filter(id => ch(s, s.objs[id]).types.includes('Creature')).length;
    assert.deepEqual([dead(0), dead(1)], [tails(0), tails(1)], `seed ${seed}`);
    some += tails(0) + tails(1);
  }
  assert.ok(some > 0, 'some seed flips tails');
});

test('EndOfTurn AtEOT$ Sacrifice, ConditionActivationLimit$ GE4 (Dragon Whelp): pumped four times this turn, sacrificed at the next end step', () => {
  const go = n => {
    let s = table([{ battlefield: ['Dragon Whelp', ...lands('Mountain', 4)] }, {}], { step: 'main1' });
    const w = find(s, 'Dragon Whelp');
    for (let i = 0; i < n; i++) { s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === w)); for (let j = 0; j < 4 && (s.decision || s.stack.length); j++) s = s.decision ? answerDefault(s) : pass(s); }
    assert.equal(ch(s, s.objs[w]).p, 2 + n);
    for (let i = 0; i < 40 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
    return s.objs[find(s, 'Dragon Whelp')].zone;
  };
  assert.equal(go(3), 'battlefield');
  assert.equal(go(4), 'graveyard');
});

test('EndOfTurn Defined$ Targeted (Slave of Bolas): gain control of target creature, untap it, it gains haste; sacrifice it at the next end step', () => {
  let s = table([{ hand: ['Slave of Bolas'], battlefield: [...lands('Mountain', 4), ...lands('Swamp', 1)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const g = find(s, 'Hill Giant');
  s = act(s, 0, { type: 'cast', id: find(s, 'Slave of Bolas') });
  if (s.decision) s = answer(s, [g]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[g].ctrl, 0);
  for (let i = 0; i < 40 && s.turn.active === 0; i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(s.players[1].graveyard.includes(find(s, 'Hill Giant')), 'sacrificed, into its owner’s graveyard');
});

test('Licids (Gliding Licid): it loses the ability and becomes an Aura on target creature; pay {U} to end the effect (116.2c), then it is an unattached creature (704.5p)', () => {
  let s = table([{ battlefield: ['Gliding Licid', 'Grizzly Bears', 'Island', 'Island'] }, {}], { step: 'main1' });
  const l = find(s, 'Gliding Licid'), b = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === l));
  if (s.decision) s = answer(s, [b]);
  for (let i = 0; i < 6 && (s.decision || s.stack.length); i++) s = s.decision ? answerDefault(s) : pass(s);
  assert.deepEqual([ch(s, s.objs[l]).types, ch(s, s.objs[l]).subtypes.includes('Aura'), s.objs[l].attachedTo], [['Enchantment'], true, b]);
  assert.ok(ch(s, s.objs[b]).keywords.includes('Flying'), 'enchanted creature has flying');
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === l), 'lost this ability');
  const rv = legalActions(s, 0).find(a => a.type === 'revert');
  assert.ok(rv, 'pay {U} to end the effect');
  const gone = structuredClone(s); destroy(gone, l);
  assert.ok(!legalActions(gone, 0).some(a => a.type === 'revert'), 'the Licid is gone: nothing to end (Fuzz 174)');
  s = drain(act(s, 0, rv));
  assert.deepEqual([ch(s, s.objs[l]).types, s.objs[l].attachedTo ?? null], [['Creature'], null]);
  assert.ok(!ch(s, s.objs[b]).keywords.includes('Flying'));
  assert.ok(!legalActions(s, 0).some(a => a.type === 'revert'));
});

test('replacement Destroy Regeneration$ (Clergy of the Holy Nimbus): it regenerates instead, unless it can’t be regenerated', () => {
  let s = table([{ battlefield: ['Clergy of the Holy Nimbus'] }, { battlefield: ['Island'] }], { step: 'main1' });
  const c = find(s, 'Clergy of the Holy Nimbus');
  destroy(s, c, false, 1);
  assert.equal(s.objs[c]?.zone, 'battlefield');
  assert.ok(s.objs[c].tapped, 'regenerated: tapped');
  destroy(s, c, true, 1);
  assert.equal(s.objs[find(s, 'Clergy of the Holy Nimbus')].zone, 'graveyard', 'NoRegen$: destroyed');
});

test('replacement Destroy, HealDamage (Dr. McCoy, Surly Surgeon): another creature with a +1/+1 counter loses its counters and damage instead of being destroyed', () => {
  let s = table([{ battlefield: ['Dr. McCoy, Surly Surgeon', 'Grizzly Bears', 'Hill Giant'] }, {}], { step: 'main1' });
  const b = find(s, 'Grizzly Bears'), g = find(s, 'Hill Giant');
  Object.assign(s.objs[b], { counters: { P1P1: 2 }, damage: 3 });
  destroy(s, b, false, 1);
  assert.deepEqual([s.objs[b]?.zone, s.objs[b].counters.P1P1 || 0, s.objs[b].damage], ['battlefield', 0, 0]);
  destroy(s, g, false, 1);
  assert.equal(s.objs[find(s, 'Hill Giant')].zone, 'graveyard', 'no counter: destroyed');
});

test('replacement Destroy ValidCard$ Card.EnchantedBy (Crackling Emergence): sacrifice the Aura instead, the land gains indestructible', () => {
  let s = table([{ battlefield: ['Crackling Emergence', 'Forest'] }, {}], { step: 'main1' });
  const a = find(s, 'Crackling Emergence'), f = find(s, 'Forest');
  s.objs[a].attachedTo = f;
  destroy(s, f, false, 1);
  assert.equal(s.objs[f]?.zone, 'battlefield');
  assert.equal(s.objs[find(s, 'Crackling Emergence')].zone, 'graveyard');
  assert.ok(ch(s, s.objs[f]).keywords.includes('Indestructible'));
});

test('static IgnoreLandWalk (Quagmire): creatures with swampwalk can be blocked as though they didn’t have swampwalk', () => {
  const blockable = extra => {
    const s = table([{ battlefield: ['Bog Wraith'] }, { battlefield: ['Swamp', 'Grizzly Bears', ...extra] }], { step: 'main1' });
    return canBlock(s, s.objs[find(s, 'Grizzly Bears')], s.objs[find(s, 'Bog Wraith')]);
  };
  assert.equal(blockable([]), false, 'swampwalk');
  assert.equal(blockable(['Quagmire']), true);
});

test('static SharedKeywordsZone$ Graveyard (Cairn Wanderer): it has each listed keyword a creature card in a graveyard has', () => {
  const s = table([{ battlefield: ['Cairn Wanderer'], graveyard: ['Serra Angel'] }, { graveyard: ['Grizzly Bears', 'Llanowar Elves'] }], { step: 'main1' });
  const k = ch(s, s.objs[find(s, 'Cairn Wanderer')]).keywords;
  assert.ok(k.includes('Flying') && k.includes('Vigilance'), 'Serra Angel: flying, vigilance');
  assert.ok(!k.includes('Trample') && !k.includes('Haste'));
  const t = table([{ battlefield: ['Cairn Wanderer'] }, {}], { step: 'main1' });
  assert.ok(!ch(t, t.objs[find(t, 'Cairn Wanderer')]).keywords.includes('Flying'));
});

test('PreventDamage PreventionSubAbility$ / ShieldEffectTarget$ (Test of Faith, Candles’ Glow): a +1/+1 counter, or life, for each damage prevented this way', () => {
  for (const [spell, check] of [['Test of Faith', (s, g) => assert.equal(s.objs[g].counters?.P1P1, 3)], ["Candles' Glow", s => assert.equal(s.players[0].life, 43)]]) {
    let s = table([{ hand: [spell, 'Lightning Bolt'], battlefield: ['Hill Giant', ...lands('Plains', 2), ...lands('Mountain', 1)] }, {}], { step: 'main1' });
    const g = find(s, 'Hill Giant');
    const cast = n => act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && ch(s, s.objs[a.id]).name === n));
    const aim = s => (s.decision ? answer(s, [g]) : s); // the only creature: maybe chosen already
    s = resolve(aim(cast(spell)));
    s = resolve(aim(cast('Lightning Bolt')));
    assert.equal(s.objs[g]?.damage || 0, 0, `${spell}: prevented`);
    check(s, g);
  }
});

test('Deadly Cover-Up (PlayerCountDefinedRememberedOwner$CardsInHand): with evidence collected, exile a card from a graveyard and every card with that name from hand and library; they draw for each from hand', () => {
  let s = table([{ hand: ['Deadly Cover-Up'], graveyard: ['Hill Giant', 'Hill Giant'], battlefield: lands('Swamp', 5) },
    { graveyard: ['Grizzly Bears'], hand: ['Grizzly Bears', 'Grizzly Bears', 'Island'], library: ['Grizzly Bears', 'Forest', 'Forest'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; s.decision && i < 20; i++) s = s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s);
  s = resolve(s);
  for (let i = 0; s.decision && i < 20; i++) s = answerDefault(s);
  const p = s.players[1], name = id => ch(s, s.objs[id]).name;
  assert.equal(s.players[0].graveyard.filter(id => name(id) === 'Hill Giant').length, 0, 'evidence collected');
  assert.ok(![...p.graveyard, ...p.hand, ...p.library].some(id => name(id) === 'Grizzly Bears'), 'all Grizzly Bears exiled');
  assert.equal(p.hand.length, 3, 'Island and two cards drawn for the two exiled from hand');
});

test('hidden ChangeZone from Graveyard without DefinedPlayer$ looks at every graveyard (Cemetery Prowler: "exile a card from a graveyard")', () => {
  let s = table([{ hand: ['Cemetery Prowler'], battlefield: lands('Forest', 3) }, { graveyard: ['Grizzly Bears'] }], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.equal(s.players[1].graveyard.length, 0, 'the opponent’s card is exiled');
});

test('static ManaRestriction (Myr Superion): spend only mana produced by creatures to cast it', () => {
  const castable = bf => { const s = table([{ hand: ['Myr Superion'], battlefield: bf }, {}], { step: 'main1' }); return legalActions(s, 0).some(a => a.type === 'cast'); };
  assert.equal(castable(lands('Forest', 4)), false, 'lands: no');
  assert.equal(castable(['Llanowar Elves', ...lands('Forest', 2)]), false, 'one creature: not enough for {2}');
  let s = table([{ hand: ['Myr Superion'], battlefield: ['Llanowar Elves', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  s.players[0].pool.G = 2; // floating mana: its source unknown
  assert.ok(!legalActions(s, 0).some(a => a.type === 'cast'));
  s = table([{ hand: ['Myr Superion'], battlefield: ['Llanowar Elves', 'Elvish Mystic', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  s.players[0].pool.G = 1;
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.equal(s.objs[find(s, 'Myr Superion')].zone, 'battlefield');
  assert.equal(s.players[0].pool.G, 1, 'the floating mana stays');
  assert.ok(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Forest').every(id => !s.objs[id].tapped), 'the elves paid');
});

test('cost RevealOrChoose (Monstrous Emergence, Dragon’s Fire): choose a creature you control or reveal one from your hand; damage equal to its power', () => {
  let s = table([{ hand: ['Monstrous Emergence', 'Hill Giant'], battlefield: lands('Forest', 2) }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && ch(s, s.objs[a.id]).name === 'Monstrous Emergence'));
  s = resolve(s.decision ? answer(s, [find(s, 'Craw Wurm')]) : s);
  assert.equal(s.objs[find(s, 'Craw Wurm')].damage, 3, 'Hill Giant revealed: 3');
  s = table([{ hand: ["Dragon's Fire", 'Shivan Dragon'], battlefield: lands('Mountain', 2) }, { battlefield: ['Craw Wurm'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && ch(s, s.objs[a.id]).name === "Dragon's Fire"));
  s = resolve(s.decision?.ask.kind === 'yesno' ? answer(s, true) : s);
  assert.equal(s.objs[find(s, 'Craw Wurm')]?.zone ?? 'graveyard', 'graveyard', 'Shivan Dragon revealed: 5 damage kills the 6/4');
});

test('Bound in Gold (CantCrew, ValidSA$ in a combined static): the enchanted creature can’t crew; Faith’s Fetters keeps its mana abilities', () => {
  let s = table([{ battlefield: ['Bound in Gold', 'Grizzly Bears', 'Smuggler\'s Copter'] }, {}], { step: 'main1' });
  const crew = s => legalActions(s, 0).some(a => a.type === 'activate' && a.id === find(s, "Smuggler's Copter"));
  assert.ok(crew(s), 'the Bears crew');
  s.objs[find(s, 'Bound in Gold')].attachedTo = find(s, 'Grizzly Bears');
  assert.ok(!crew(s), 'bound: can’t crew');
  s = table([{ battlefield: ["Faith's Fetters", 'Llanowar Elves', 'Prodigal Sorcerer'] }, {}], { step: 'main1' });
  const ff = find(s, "Faith's Fetters"), elves = find(s, 'Llanowar Elves'), pinger = find(s, 'Prodigal Sorcerer');
  s.objs[ff].attachedTo = pinger;
  assert.ok(!legalActions(s, 0).some(a => a.type === 'activate' && a.id === pinger), 'no ping');
  assert.ok(cantAttack(s, pinger));
  s.objs[ff].attachedTo = elves;
  assert.ok(manaSources(s, 0).some(m => m.id === elves), 'mana abilities still work');
});

test('DestroyAll NoRegenValid$ (Catastrophe, destroy all lands): a land creature can’t be regenerated, other lands could', () => {
  let s = table([{ hand: ['Catastrophe'], battlefield: ['Dryad Arbor', 'Forest', ...lands('Plains', 6)] }, {}], { step: 'main1' });
  const arbor = find(s, 'Dryad Arbor'), forest = find(s, 'Forest');
  s.objs[arbor].regen = 1; s.objs[forest].regen = 1;
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  while (s.decision || s.stack.length) s = s.decision?.ask.options?.some(o => /Land/.test(o.label)) ? answer(s, [s.decision.ask.options.find(o => /Land/.test(o.label)).i]) : s.decision ? answerDefault(s) : pass(s);
  assert.equal(s.objs[find(s, 'Dryad Arbor')].zone, 'graveyard');
  assert.equal(s.objs[forest]?.zone, 'battlefield', 'the Forest regenerates');
  assert.equal(s.players[0].graveyard.filter(id => ch(s, s.objs[id]).name === 'Plains').length, 6, 'all lands chosen');
});

test('ChoosePlayer Choices$ ChosenCardController (Dawnbreak Reclaimer): the owner of the chosen card chooses one in your graveyard, both return', () => {
  let s = table([{ battlefield: ['Dawnbreak Reclaimer'], graveyard: ['Hill Giant'] }, { graveyard: ['Grizzly Bears'] }], { step: 'main2' });
  for (let i = 0; i < 40 && !(s.turn.step === 'cleanup' || s.turn.active !== 0); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.equal(s.objs[find(s, 'Grizzly Bears')].zone, 'battlefield');
  assert.equal(s.objs[find(s, 'Hill Giant')].zone, 'battlefield');
  assert.equal(s.objs[find(s, 'Grizzly Bears')].ctrl, 1, 'under its owner’s control');
});

test('trigger Forage (Corpseberry Cultivator): at the beginning of combat it may forage; whenever you forage, it gets a +1/+1 counter', () => {
  let s = table([{ battlefield: ['Corpseberry Cultivator'], graveyard: ['Island', 'Island', 'Island'] }, {}], { step: 'main1' });
  for (let i = 0; i < 20 && s.turn.step !== 'attackers' && s.turn.step !== 'main2'; i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  while (s.decision || s.stack.length) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.equal(s.players[0].graveyard.length, 0, 'foraged');
  assert.equal(s.objs[find(s, 'Corpseberry Cultivator')].counters?.P1P1, 1);
});

test('count YourStartingLibrarySize (Whtz): the number of cards in the starting deck, commanders included', () => {
  const pl = (name, n) => ({ name, cards: [{ name: 'Whtz, the Bibliophile', qty: 1 }, { name: 'Island', qty: n }], commanders: ['Whtz, the Bibliophile'] });
  const s = newGame({ players: [pl('A', 99), pl('B', 199)], seed: 1 });
  assert.deepEqual(s.players.map(p => amount(s, { ctrl: p.seat, svars: {} }, 'Count$YourStartingLibrarySize')), [100, 200]);
});

test('PutCounter TriggeredCounterMap$ (Captain Marvel, Apex Avenger): whenever you put counters on another non-Kree creature, it gets that many of each kind too', () => {
  let s = table([{ hand: ['Battlegrowth'], battlefield: ['Captain Marvel, Apex Avenger', 'Grizzly Bears', 'Forest'] }, {}], { step: 'main1' });
  const bears = find(s, 'Grizzly Bears'), cm = find(s, 'Captain Marvel, Apex Avenger');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  if (s.decision) s = answer(s, [bears]);
  while (s.decision || s.stack.length) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.deepEqual([s.objs[bears].counters?.P1P1, s.objs[cm].counters?.P1P1], [1, 1]);
});

test('valid Modal, NumTimesChoseMode (Riku of Many Paths): casting a modal spell with two modes chosen gives two of Riku’s modes', () => {
  let s = table([{ hand: ['Prismari Command'], battlefield: ['Riku of Many Paths', ...lands('Island', 2), ...lands('Mountain', 3)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  let rikuMax = null;
  while (s.decision || s.stack.length) {
    if (s.decision?.ask.kind === 'mode' && /Riku/.test(s.decision.ask.prompt)) rikuMax = s.decision.ask.max;
    s = s.decision ? answerDefault(s) : pass(s);
  }
  assert.equal(rikuMax, 2);
});

test('Dig StaticEffect$ (Arbiter of the Ideal): the card put onto the battlefield is an enchantment in addition to its other types', () => {
  let s = table([{ battlefield: ['Arbiter of the Ideal'], library: ['Grizzly Bears', 'Island'] }, {}], { step: 'main1' });
  const a = find(s, 'Arbiter of the Ideal');
  s.objs[a].tapped = true;
  s = toStep(s, 1, 'main1'); s = toStep(s, 0, 'upkeep');
  while (s.decision || s.stack.length) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const b = s.objs[find(s, 'Grizzly Bears')];
  assert.equal(b.zone, 'battlefield');
  assert.deepEqual([ch(s, b).types.includes('Enchantment'), ch(s, b).types.includes('Creature'), b.counters?.MANIFESTATION], [true, true, 1]);
});

test('excess damage this turn (Overclocked Electromancer): it attacks with doubled power, the blocker is dealt excess damage, you get that much {E}', () => {
  let s = table([{ battlefield: ['Overclocked Electromancer'] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  const oe = find(s, 'Overclocked Electromancer'), le = find(s, 'Llanowar Elves');
  for (let i = 0; i < 30 && s.turn.step !== 'main2'; i++) {
    const q = s.decision?.ask;
    s = q?.kind === 'attackers' ? answer(s, [{ id: oe, target: 'p1' }]) : q?.kind === 'blockers' ? answer(s, [{ id: le, attacker: oe }]) : q ? answerDefault(s) : pass(s);
  }
  assert.equal(s.players[0].counters?.ENERGY, 3, '4 damage to a 1/1: 3 excess');
});

test('count NumPowerSurgeLands (Power Surge): damage equal to the untapped lands that player controlled as the turn began', () => {
  let s = table([{ battlefield: ['Power Surge'] }, { battlefield: lands('Forest', 4) }], { step: 'main1' });
  const f = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Forest');
  s.objs[f[0]].tapped = true; // it untaps in the untap step, after the count
  s = toStep(s, 1, 'draw');
  assert.equal(s.players[1].life, 37, 'three untapped Forests');
});

test('replacement Counter ReplaceWith$ (Guile): your counterspell exiles the spell instead, and you may cast it without paying its mana cost', () => {
  let s = table([{ hand: ['Counterspell'], battlefield: ['Guile', ...lands('Island', 2)] }, { hand: ['Lightning Bolt'], battlefield: lands('Mountain', 1) }], { active: 1, step: 'main1' });
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  s = answer(s, ['p0']);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  if (s.decision) s = answerDefault(s);
  while (s.decision || s.stack.length) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : s.decision.ask.kind === 'choose' && s.decision.ask.options?.includes?.('p1') ? answer(s, ['p1']) : answerDefault(s)) : pass(s);
  assert.equal(s.players[0].life, 40, 'not hit');
  assert.equal(s.players[1].life, 37, 'Guile’s controller cast the Bolt at its owner');
});

test('Fuzz 176: created tokens count as entered this turn (Mirrormind Crown copies only the first time each turn)', () => {
  let s = table([{ hand: ['Raise the Alarm'], battlefield: ['Plains', 'Plains'] }, {}], { step: 'main1' });
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'Count$ThisTurnEntered_Battlefield_Card.tokenCreated+YouOwn'), 2);
  assert.ok(valid(s, find(s, 'Soldier'), 'Card.ThisTurnEntered', { ctrl: 0 }));
});

test('Aegar, the Freezing Flame (DamagedBy a list of sources): your spell deals excess damage to an opponent’s creature, you draw a card', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Aegar, the Freezing Flame', 'Mountain'], library: ['Island', 'Island'] }, { battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  const le = find(s, 'Llanowar Elves');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = resolve(answer(s, [le]));
  assert.equal(s.players[0].hand.length, 1, 'drew a card');
});

test('replacement AddCounter ValidCause$ Triggered.Modular (Zabaz): a modular trigger puts one more +1/+1 counter, other effects don’t', () => {
  let s = table([{ battlefield: ['Zabaz, the Glimmerwasp', 'Arcbound Worker', 'Ornithopter'] }, {}], { step: 'main1' });
  const orn = find(s, 'Ornithopter');
  for (const n of ['Zabaz, the Glimmerwasp', 'Arcbound Worker']) s.objs[find(s, n)].counters = { P1P1: 1 }; // modular 1: they enter with a counter
  destroy(s, find(s, 'Arcbound Worker'));
  for (let i = 0; i < 12 && (s.decision || !s.objs[orn]?.counters?.P1P1); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : s.decision.ask.options?.includes?.(orn) ? answer(s, [orn]) : answerDefault(s)) : pass(s);
  assert.equal(s.objs[orn].counters.P1P1, 2, 'modular 1, plus one');
  addCounters(s, orn, 'P1P1', 1);
  assert.equal(s.objs[orn].counters.P1P1, 3, 'not a modular trigger: no extra');
});

test('Draugr Necromancer: an opponent’s dying creature is exiled with an ice counter; you may cast it from exile', () => {
  let s = table([{ battlefield: ['Draugr Necromancer', ...lands('Forest', 2)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  destroy(s, find(s, 'Grizzly Bears'), false, 0);
  const b = s.objs[find(s, 'Grizzly Bears')];
  assert.deepEqual([b.zone, b.counters?.ICE], ['exile', 1]);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast' && a.id === b.id), 'castable with matching colors');
});

test('count NumCombatDamageThisTurn (Excess): each creature you controlled that dealt combat damage to a player this turn, once', () => {
  let s = table([{ battlefield: ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves'] }, { battlefield: ['Craw Wurm'] }], { step: 'main2' });
  const [gb, hg, le, cw] = ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Craw Wurm'].map(n => find(s, n));
  thisTurn(s).damage = [[gb, 'p1', true, 2], [gb, 'p1', true, 1], [hg, 'p1', true, 3], [le, 'p1', false, 1], [hg, cw, true, 3], [cw, 'p0', true, 6]];
  assert.equal(amount(s, { ctrl: 0, svars: {} }, 'Count$NumCombatDamageThisTurn Creature.YouCtrl Player'), 2);
});

test('cost GainControl (Herald of Leshrac): cumulative upkeep gains control of a land you don’t control; when it leaves, the lands go back', () => {
  let s = table([{ battlefield: ['Herald of Leshrac'] }, { battlefield: ['Forest', 'Forest'] }], { active: 1, step: 'main1' });
  const h = find(s, 'Herald of Leshrac');
  for (let i = 0; i < 40 && !(s.turn.active === 0 && s.turn.step === 'draw'); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const mine = s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Forest' && s.objs[id].ctrl === 0);
  assert.equal(mine.length, 1, 'one age counter: one land');
  assert.equal(ch(s, s.objs[h]).p, 3, '2/3 plus one land you control but don’t own');
  destroy(s, h);
  s = drain(s);
  assert.equal(s.objs[mine[0]].ctrl, 1, 'back to its owner');
});

test('trigger CounterAddedAll (Invisible Woman, Sue Storm): +1/+1 counters on two other Heroes at once trigger once', () => {
  let s = table([{ hand: ['Travel Preparations'], battlefield: ['Invisible Woman, Sue Storm', 'Agent of Atlas', 'Agent Venom', ...lands('Forest', 2)] }, {}], { step: 'main1' });
  const heroes = ['Agent of Atlas', 'Agent Venom'].map(n => find(s, n));
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = answer(s, heroes);
  while (s.decision || s.stack.length) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  assert.deepEqual(heroes.map(id => s.objs[id].counters?.P1P1), [1, 1]);
  assert.equal(s.battlefield.filter(id => ch(s, s.objs[id]).name === 'Wall').length, 1, 'one Wall token');
});

test('static CantPhaseIn (The Phasing of Zhalfir): the phased-out permanent stays out while you control the Saga', () => {
  let s = table([{ battlefield: ['The Phasing of Zhalfir'] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  const saga = find(s, 'The Phasing of Zhalfir'), gb = find(s, 'Grizzly Bears');
  addCounters(s, saga, 'LORE', 1);
  s = pass(s);
  s = resolve(s.decision?.ask.options?.includes(gb) ? answer(s, [gb]) : s);
  assert.equal(s.objs[gb].zone, 'phased');
  s = toStep(s, 1, 'upkeep');
  assert.equal(s.objs[gb].zone, 'phased', 'can’t phase in');
  s = drain(s); destroy(s, saga); s = drain(s);
  s = toStep(toStep(s, 0, 'upkeep'), 1, 'upkeep');
  assert.equal(s.objs[gb].zone, 'battlefield', 'phases in once you no longer control it');
});

test('Fuzz 177: restricted mana is checked against the face a spell is cast with (Pillar of Origins, Human; an MDFC’s back face isn’t one)', () => {
  let s = table([{ hand: ['Jennifer Walters'], battlefield: ['Pillar of Origins', ...lands('Plains', 2), ...lands('Mountain', 3)] }, {}], { step: 'main1' });
  s.objs[find(s, 'Pillar of Origins')].chosen = { type: 'Human' };
  const casts = legalActions(s, 0).filter(a => a.type === 'cast');
  assert.deepEqual(casts.map(a => a.face), [0], 'only Jennifer Walters (Human): the Gamma Hero needs green the Pillar can’t give it');
});

test('Emrakul, the Exigent Doom (ValidTgts$ Land with an SVar named Land): the land taps for {C}{C}, Emrakul may be cast from exile', () => {
  let s = table([{ hand: ['Emrakul, the Exigent Doom'], battlefield: lands('Wastes', 16) }, { battlefield: ['Forest'] }], { step: 'main1' });
  const f = find(s, 'Forest');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate'));
  s = resolve(s.decision?.ask.options?.includes(f) ? answer(s, [f]) : s);
  const e = s.objs[find(s, 'Emrakul, the Exigent Doom')];
  assert.equal(e.zone, 'exile');
  const opts = () => manaSources(s, 1).find(x => x.id === f).options;
  assert.deepEqual(opts(), [['G'], ['C', 'C']], 'the land gained "{T}: Add {C}{C}"');
  const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === e.id);
  assert.ok(cast, 'castable from exile');
  s = resolve(act(s, 0, cast));
  assert.equal(ch(s, s.objs[find(s, 'Emrakul, the Exigent Doom')]).name, 'Emrakul, the Exigent Doom');
  assert.deepEqual(opts(), [['G']], 'until it is cast from exile');
});

test('replacement Attached (Psychic Paper): as it becomes attached, choose a creature card name and type; the creature has them', () => {
  let s = table([{ hand: ['Llanowar Elves'], battlefield: ['Psychic Paper', 'Grizzly Bears', ...lands('Plains', 2)] }, {}], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Psychic Paper')));
  for (let i = 0; i < 10 && (s.decision || s.stack.length); i++) {
    const d = s.decision?.ask;
    s = !d ? pass(s) : d.kind === 'name' ? answer(s, 'Llanowar Elves') : d.kind === 'mode' ? answer(s, [d.options.find(o => o.label === 'Wizard').i]) : answerDefault(s);
  }
  const c = ch(s, s.objs[gb]);
  assert.equal(s.objs[find(s, 'Psychic Paper')].attachedTo, gb);
  assert.deepEqual([c.name, c.subtypes], ['Llanowar Elves', ['Wizard']]);
});

test('replacement RemoveCounter Result$/IsDamage$ (Deification): damage that would remove all loyalty leaves one, while you control a creature', () => {
  let s = table([{ battlefield: ['Deification', 'Jace Beleren', 'Grizzly Bears'] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s.objs[find(s, 'Deification')].chosen = { type: 'Jace' };
  const jace = find(s, 'Jace Beleren'), hg = find(s, 'Hill Giant');
  s.objs[jace].counters = { LOYALTY: 3 };
  dealDamage(s, hg, jace, 5);
  assert.equal(s.objs[jace].counters.LOYALTY, 1, 'all but one');
  dealDamage(s, hg, jace, 1);
  assert.equal(s.objs[jace].counters.LOYALTY, 1, 'again');
  destroy(s, find(s, 'Grizzly Bears'));
  dealDamage(s, hg, jace, 1);
  assert.equal(s.objs[jace].counters.LOYALTY, 0, 'no creature: no replacement');
});

test('cost FlipCoin (Karplusan Minotaur): cumulative upkeep flips a coin per age counter; won or lost, a damage trigger', () => {
  let s = table([{ battlefield: ['Karplusan Minotaur'] }, {}], { active: 1, step: 'main1' });
  for (let i = 0; i < 40 && !(s.turn.active === 0 && s.turn.step === 'draw'); i++) s = s.decision ? (s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s)) : pass(s);
  const k = find(s, 'Karplusan Minotaur');
  assert.equal(s.objs[k]?.zone, 'battlefield', 'paid, not sacrificed');
  assert.equal(s.objs[k].counters.AGE, 1);
  assert.equal(s.players[1].life + s.players[0].life + (s.objs[k].damage || 0), 79, 'one coin flipped, one damage dealt');
});

test('static FlipCoinMod (Edgar, King of Figaro): the first time you flip coins each turn, you win them all', async () => {
  const { flipCoin } = await import('../web/core/forge/effects/misc.js');
  const s = table([{ battlefield: ['Edgar, King of Figaro'] }, {}], { step: 'main1' });
  const results = () => s.events.filter(e => e.type === 'FlippedCoin' && e.player === 0).map(e => e.result);
  flipCoin(s, { ctrl: 0, src: find(s, 'Edgar, King of Figaro'), svars: {}, remembered: [] }, { Amount: '8' });
  assert.deepEqual(results(), Array(8).fill('Win'));
  s.events = [];
  flipCoin(s, { ctrl: 0, src: find(s, 'Edgar, King of Figaro'), svars: {}, remembered: [] }, { Amount: '8' });
  assert.ok(results().includes('Lose'), 'the second time: a fair coin');
});

test('DelayedTrigger ValidSource$/ValidTarget$/CombatDamage$ (Optimus Prime, Autobot Leader): when the bolstered creature deals combat damage to a player, convert', () => {
  let s = table([{ battlefield: ['Optimus Prime, Hero', 'Llanowar Elves', 'Hill Giant'] }, {}], { step: 'main1' });
  const op = find(s, 'Optimus Prime, Hero'), le = find(s, 'Llanowar Elves');
  s.objs[op].face = 1;
  assert.equal(ch(s, s.objs[op]).name, 'Optimus Prime, Autobot Leader');
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: le, target: 'p1' }]);
  s = toStep(s, 0, 'main2');
  assert.equal(s.objs[le].counters.P1P1, 2, 'bolster 2: the least toughness');
  assert.equal(s.players[1].life, 37);
  assert.equal(ch(s, s.objs[op]).name, 'Optimus Prime, Hero', 'converted');
});

test('Fuzz 178: a spell without targets cast with Mavinda’s permission costs {8} more, already when it is offered', () => {
  for (const [n, ok] of [[7, false], [12, true]]) {
    let s = table([{ graveyard: ['Depopulate'], battlefield: ["Mavinda, Students' Advocate", ...lands('Plains', n)] }, {}], { step: 'main1' });
    const d = find(s, 'Depopulate');
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, "Mavinda, Students' Advocate")));
    s = resolve(s.decision?.ask.options?.includes(d) ? answer(s, [d]) : s);
    const cast = legalActions(s, 0).find(a => a.type === 'cast' && a.id === d);
    assert.equal(!!cast, ok, `${n} lands`);
    if (ok) { s = act(s, 0, cast); assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 12, 'paid {2}{W}{W} and {8}'); }
  }
});

test('Fuzz 178: a player who leaves with the initiative is gone before the next player ventures and chooses a room', async () => {
  const { takeInitiative } = await import('../web/core/ops.js');
  let s = table([{ battlefield: ['Grizzly Bears'] }, { battlefield: ['Hill Giant'] }, { hand: ['Shock'], battlefield: ['Llanowar Elves'] }], { step: 'main1' });
  takeInitiative(s, 0); s = settle(s); // seat 0 is at Secret Entrance: the next room is a choice
  takeInitiative(s, 2); s = settle(s);
  s = act(s, 2, { type: 'concede' });
  assert.equal(s.decision?.ask.prompt, 'In welchen Raum?', 'seat 0 takes the initiative and chooses a room');
  assert.deepEqual(invariants(s), [], 'while that is asked');
  s = settle(s);
  assert.deepEqual(invariants(s), []);
});

test('Nacatl War-Pride: must be blocked by exactly one creature if able (509.1b, 509.1c)', () => {
  let s = table([{ battlefield: ['Nacatl War-Pride'] }, { battlefield: ['Grizzly Bears', 'Hill Giant'] }], { step: 'main1' });
  const n = find(s, 'Nacatl War-Pride'), [gb, hg] = ['Grizzly Bears', 'Hill Giant'].map(x => find(s, x));
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: n, target: 'p1' }]);
  while (s.decision?.ask.kind !== 'blockers') s = s.decision ? answerDefault(s) : pass(s);
  const attackers = Object.keys(s.combat.attackers);
  assert.equal(attackers.length, 3, 'two token copies, tapped and attacking');
  assert.throws(() => answer(s, [{ id: gb, attacker: n }, { id: hg, attacker: n }]), /höchstens 1/, 'not by two');
  assert.throws(() => answer(s, []), /muss geblockt werden/, 'one if able');
  assert.equal(s.decision.ask.default.length, 2, 'by default each blocker takes one');
});

test('count ThisTurnEntered_…$CardPower (Genesis of the Daleks): the total power of Daleks that died this turn', () => {
  const s = table([{ battlefield: ['Genesis of the Daleks', 'Grizzly Bears'] }, {}], { step: 'main1' });
  const g = find(s, 'Genesis of the Daleks');
  addCounters(s, g, 'LORE', 1);
  const t = drain(s);
  const daleks = t.battlefield.filter(id => ch(t, t.objs[id]).subtypes.includes('Dalek'));
  assert.equal(daleks.length, 1);
  for (const id of [...daleks, find(t, 'Grizzly Bears')]) destroy(t, id);
  assert.equal(amount(t, { ctrl: 0, svars: {} }, 'Count$ThisTurnEntered_Graveyard_from_Battlefield_Dalek$CardPower'), 3);
});

test('valid NotedFor<word> (Wheel of Potential): only the players who chose it exile their hand and draw', () => {
  let s = table([{ hand: ['Wheel of Potential', 'Island', 'Island'], battlefield: lands('Mountain', 3), library: Array(10).fill('Forest') }, { hand: ['Plains'], library: Array(10).fill('Swamp') }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'mode' && d.seat === 1 ? answer(s, [1]) : answerDefault(s); }
  const names = seat => s.players[seat].hand.map(id => ch(s, s.objs[id]).name);
  assert.deepEqual(names(0), ['Forest', 'Forest', 'Forest'], 'exiled two Islands, drew three');
  assert.deepEqual(names(1), ['Plains'], 'kept their hand');
});

test('trigger PhaseOutAll (The War Doctor): other permanents phasing out at once give one time counter; a card exiled gives one', async () => {
  const { phaseOut } = await import('../web/core/zones.js');
  let s = table([{ battlefield: ['The War Doctor', 'Grizzly Bears', 'Hill Giant'] }, { hand: ['Shock'] }], { step: 'main1' });
  const wd = find(s, 'The War Doctor');
  phaseOut(s, find(s, 'Grizzly Bears')); phaseOut(s, find(s, 'Hill Giant'));
  s = drain(s);
  assert.equal(s.objs[wd].counters?.TIME, 1, 'two at once: one counter');
  move(s, find(s, 'Shock'), 'exile');
  s = drain(s);
  assert.equal(s.objs[wd].counters.TIME, 2, 'a card put into exile');
});

test('GainControlVariant ChangeController$ Random (Scrambleverse): each nonland permanent goes to a random player, untapped', () => {
  let s = table([{ hand: ['Scrambleverse'], battlefield: [...lands('Mountain', 8), ...Array(10).fill('Grizzly Bears')] }, { battlefield: Array(10).fill('Hill Giant') }], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  const nonland = s.battlefield.filter(id => !ch(s, s.objs[id]).types.includes('Land'));
  const mine = nonland.filter(id => s.objs[id].ctrl === 0).length;
  assert.ok(mine > 0 && mine < 20, `shuffled: ${mine} of 20 to seat 0`);
  assert.ok(s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Land')).every(id => s.objs[id].ctrl === 0), 'lands stay');
  assert.ok(nonland.every(id => !s.objs[id].tapped));
});

test('Martyrdom: the creature gains "{0}: the next 1 damage to target … is dealt to this creature instead"', () => {
  let s = table([{ hand: ['Martyrdom'], battlefield: ['Grizzly Bears', ...lands('Plains', 3)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  const gb = find(s, 'Grizzly Bears');
  s = resolve(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'))); // its only target
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === gb));
  s = resolve(s.decision?.ask.options?.includes('p0') ? answer(s, ['p0']) : s);
  dealDamage(s, find(s, 'Hill Giant'), 'p0', 3);
  assert.deepEqual([s.players[0].life, s.objs[gb].damage], [38, 1]);
});

test('Fuzz 179: tokens created at once enter at once; none sees the others (Rite of Replication kicked on Unbreathing Horde)', () => {
  let s = table([{ hand: ['Rite of Replication'], battlefield: ['Unbreathing Horde', ...lands('Island', 9)] }, {}], { step: 'main1' });
  const h = find(s, 'Unbreathing Horde');
  s.objs[h].counters = { P1P1: 3 }; // a 0/0 that entered with its counters
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'yesno' ? answer(s, true) : d.options?.includes(h) ? answer(s, [h]) : answerDefault(s); }
  const copies = all(s, 'Unbreathing Horde', 'battlefield').filter(id => id !== h);
  assert.equal(copies.length, 5, 'kicked: five copies');
  assert.deepEqual(copies.map(id => s.objs[id].counters.P1P1), [1, 1, 1, 1, 1], 'each counts the original Horde only');
});

test('Vote trigger: Grudge Keeper and Erestor read who voted with you and who did not', () => {
  let s = table([{ hand: ['Plea for Power'], battlefield: ['Grudge Keeper', 'Erestor of the Council', ...lands('Island', 5)], library: ['Island', 'Island', 'Island', 'Island', 'Island', 'Island'] }, {}, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = passRound(s);
  const votes = { 0: 0, 1: 1, 2: 0 }; // you and p2 Time, p1 Knowledge
  for (let i = 0; i < 40 && (s.decision || s.stack.length); i++) {
    const d = s.decision?.ask;
    s = !d ? passRound(s) : /Abstimmung/.test(d.prompt) ? answer(s, [votes[d.seat]]) : answerDefault(s);
  }
  assert.deepEqual(s.players.map(p => p.life), [40, 38, 40], 'Grudge Keeper: only the opponent who voted otherwise');
  assert.equal(all(s, 'Treasure', 'battlefield').filter(id => s.objs[id].ctrl === 2).length, 1, 'Erestor: a Treasure for p2, who voted with you');
  assert.equal(all(s, 'Treasure', 'battlefield').filter(id => s.objs[id].ctrl === 1).length, 0);
});

test("BidLife: Mages' Contest counters the spell if you win the bidding; Illicit Auction gives control to the high bidder", () => {
  let s = table([{ hand: ["Mages' Contest"], battlefield: lands('Mountain', 3) }, { hand: ['Lightning Bolt'], battlefield: lands('Mountain', 1) }], { step: 'main1' });
  s = pass(s);
  s = act(s, 1, legalActions(s, 1).find(a => a.type === 'cast'));
  if (s.decision) s = answer(s, ['p0']);
  s = pass(s);
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  const bids = [3, 5, 5]; // p1 tops to 3, you to 5, p1 passes
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : /Höchstgebot/.test(d.prompt) ? answer(s, bids.shift()) : answerDefault(s); }
  assert.deepEqual([s.players[0].life, s.players[1].life], [35, 40], 'you lose 5, the Bolt is countered');
  assert.equal(s.objs[find(s, 'Lightning Bolt')].zone, 'graveyard');

  let t = table([{ hand: ['Illicit Auction'], battlefield: lands('Mountain', 5) }, { battlefield: ['Hill Giant'] }, {}], { step: 'main1' });
  t = act(t, 0, legalActions(t, 0).find(a => a.type === 'cast'));
  const more = { 1: [2], 2: [4] }; // p1 bids 2, p2 4, then all pass (the high bid is the minimum)
  for (let i = 0; i < 30 && (t.decision || t.stack.length); i++) { const d = t.decision?.ask; t = !d ? pass(t) : /Höchstgebot/.test(d.prompt) ? answer(t, more[d.seat]?.shift() ?? d.min) : answerDefault(t); }
  assert.equal(t.objs[find(t, 'Hill Giant')].ctrl, 2, 'p2, the high bidder, gains control');
  assert.equal(t.players[2].life, 36);
});

test('Charm Random$ Compare: Typhoid Mary picks at random, unless you discarded a card this turn', () => {
  const attack = discards => {
    let s = table([{ battlefield: ['Typhoid Mary, Fractured'] }, {}], { step: 'main1' });
    s.objs[find(s, 'Typhoid Mary, Fractured')].since = 0;
    s.players[0].discards = discards;
    while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
    s = answer(s, [{ id: find(s, 'Typhoid Mary, Fractured'), target: 'p1' }]);
    for (let i = 0; i < 10 && !s.decision?.ask.prompt?.includes('Modus'); i++) s = s.decision ? answerDefault(s) : pass(s);
    return s;
  };
  const r = attack(0);
  assert.ok(!r.decision?.ask.prompt?.includes('Modus'), 'no choice');
  assert.ok(r.log.some(l => /zufällig/.test(l)));
  assert.equal(attack(1).decision?.ask.kind, 'mode', 'discarded: you choose');
});

test('CountersRemovedToPay: Way of the Mind Sculptor draws after a loyalty ability that removed two or more counters', () => {
  const use = minus => {
    let s = table([{ battlefield: ['Way of the Mind Sculptor', 'Liliana of the Veil'], library: ['Island', 'Island', 'Island'] }, { battlefield: ['Grizzly Bears'], hand: ['Island'] }], { step: 'main1' });
    s.objs[find(s, 'Liliana of the Veil')].counters.LOYALTY = 3;
    const hand = s.players[0].hand.length;
    const ab = legalActions(s, 0).filter(a => a.type === 'activate' && a.id === find(s, 'Liliana of the Veil'))[minus ? 1 : 0];
    s = drain(act(s, 0, ab));
    return s.players[0].hand.length - hand;
  };
  assert.equal(use(false), 0, '+1: nothing removed');
  assert.equal(use(true), 1, '−2: draw a card');
});

test('CanBeEnchantedBy: Infectious Rage returns attached to a random creature it can enchant', () => {
  let s = table([{ hand: ['Infectious Rage'], battlefield: ['Grizzly Bears', ...lands('Mountain', 2)] }, { battlefield: ['Hill Giant'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = drain(s.decision?.ask.options?.includes(find(s, 'Grizzly Bears')) ? answer(s, [find(s, 'Grizzly Bears')]) : s);
  destroy(s, find(s, 'Grizzly Bears'));
  s = drain(s);
  const rage = find(s, 'Infectious Rage');
  assert.deepEqual([s.objs[rage].zone, s.objs[rage].attachedTo, s.objs[rage].ctrl], ['battlefield', find(s, 'Hill Giant'), 0]);
});

test('DraftNotesHighest: without a draft nothing was noted (Lurking Automaton enters as a 0/0 and dies)', () => {
  let s = table([{ hand: ['Lurking Automaton'], battlefield: lands('Plains', 5) }, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast')));
  assert.equal(s.objs[find(s, 'Lurking Automaton')].zone, 'graveyard');
  assert.ok(!s.log.some(l => /Nicht automatisch/.test(l)));
});

test('ChooseEach Party: Stick Together keeps up to one each of Cleric, Rogue, Warrior and Wizard', () => {
  let s = table([{ hand: ['Stick Together'], battlefield: ['Changeling Outcast', 'Elite Vanguard', 'Prodigal Sorcerer', 'Grizzly Bears', ...lands('Plains', 5)] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast'));
  s = drain(s);
  const alive = n => s.objs[find(s, n)].zone === 'battlefield';
  assert.deepEqual(['Changeling Outcast', 'Prodigal Sorcerer', 'Grizzly Bears'].map(alive), [true, true, false], 'the changeling is the Cleric, the Sorcerer the Wizard; the Bears go');
});

test('ControlVote: after Illusion of Choice you cast every vote this turn', () => {
  let s = table([{ hand: ['Illusion of Choice', 'Plea for Power'], battlefield: lands('Island', 5), library: ['Island', 'Island', 'Island', 'Island', 'Island'] }, {}, {}], { step: 'main1' });
  s = drain(act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Illusion of Choice'))));
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Plea for Power')));
  const askedSeats = [];
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; if (d && /Abstimmung/.test(d.prompt)) askedSeats.push(s.decision.seat); s = !d ? passRound(s) : /Abstimmung/.test(d.prompt) ? answer(s, [1]) : answerDefault(s); }
  assert.deepEqual(askedSeats, [0, 0, 0]);
  assert.ok(s.log.some(l => /P2 stimmt für Knowledge/.test(l)));
});

test('Mana Web: tapping an opponent land for mana taps their lands that could make the same type', () => {
  let s = table([{ battlefield: ['Mana Web'] }, { battlefield: ['Forest', 'Savannah', 'Plains', 'Forest'] }], { step: 'main1' });
  s = pass(s);
  const f = all(s, 'Forest', 'battlefield')[0];
  s = act(s, 1, manaSources(s, 1).find(x => x.id === f) && { type: 'mana', id: f, i: 0, j: 0 });
  s = drain(s);
  assert.deepEqual(['Savannah', 'Plains'].map(n => s.objs[find(s, n)].tapped), [true, false]);
  assert.equal(all(s, 'Forest', 'battlefield').every(id => s.objs[id].tapped), true);
});

test('Garth One-Eye: names a card not chosen before and casts a copy of it', () => {
  let s = table([{ battlefield: ['Garth One-Eye', ...lands('Island', 7)] }, {}], { step: 'main1' });
  const g = find(s, 'Garth One-Eye');
  s.objs[g].since = 0;
  const use = (s, name) => {
    s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === g));
    s = passRound(s);
    const d = s.decision.ask;
    s = answer(s, [d.options.find(o => o.label === name).i]);
    for (let i = 0; i < 10 && s.decision; i++) s = s.decision.ask.kind === 'yesno' ? answer(s, true) : answerDefault(s);
    return [s, d.options.map(o => o.label)];
  };
  let names;
  [s, names] = use(s, 'Braingeyser');
  assert.equal(names.length, 6);
  assert.equal(ch(s, s.objs[s.stack.at(-1)]).name, 'Braingeyser', 'the copy is cast');
  s = drain(s);
  s.objs[g].tapped = false;
  [s, names] = use(s, 'Disenchant');
  assert.deepEqual(names.includes('Braingeyser'), false, 'not chosen again');
});

test('Magar of the Magic Strings: the face-down spell card deals combat damage, then you cast a copy of the card it was', () => {
  let s = table([{ battlefield: ['Magar of the Magic Strings', ...lands('Mountain', 2), 'Swamp'], graveyard: ['Lightning Bolt'] }, {}], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'activate' && a.id === find(s, 'Magar of the Magic Strings')));
  s = drain(s.decision ? answer(s, [find(s, 'Lightning Bolt')]) : s);
  const fd = s.battlefield.find(id => s.objs[id].hidden);
  assert.ok(fd != null, 'a face-down 3/3');
  assert.deepEqual([ch(s, s.objs[fd]).p, ch(s, s.objs[fd]).t], [3, 3]);
  s.objs[fd].since = 0;
  while (s.decision?.ask.kind !== 'attackers') s = s.decision ? answerDefault(s) : pass(s);
  s = answer(s, [{ id: fd, target: 'p1' }]);
  for (let i = 0; i < 30 && s.turn.step !== 'end' && s.players[1].life > 34; i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'choose' && d.options.includes('p1') ? answer(s, ['p1']) : d.kind === 'yesno' ? answer(s, true) : answerDefault(s); }
  assert.equal(s.players[1].life, 34, '3 combat damage and a copied Bolt');
});

test('Vesuvan Shapeshifter: a copy until turned face down; turned face up it may copy again (UntilFacedown, optional TurnFaceUp replacement)', () => {
  let s = table([{ hand: ['Vesuvan Shapeshifter'], battlefield: ['Hill Giant', ...lands('Island', 7)] }, { battlefield: ['Grizzly Bears'] }], { step: 'main1' });
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && !a.faceDown));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'choose' && d.options.includes(find(s, 'Hill Giant')) ? answer(s, [find(s, 'Hill Giant')]) : d.kind === 'yesno' ? answer(s, true) : answerDefault(s); }
  const v = s.battlefield.find(id => s.objs[id].copyMod);
  assert.equal(ch(s, s.objs[v]).name, 'Hill Giant', 'a copy of Hill Giant');
  while (!(s.turn.n === 3 && s.turn.step === 'main1' && !s.stack.length && !s.decision)) s = s.decision ? answerDefault(s) : pass(s); // your next upkeep: you may turn it face down (yes by default)
  assert.ok(s.objs[v].hidden, 'face down');
  assert.equal(s.objs[v].hidden.def, 'vesuvan shapeshifter', 'the copy ended: the card is the Shapeshifter again');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'turnUp' && a.id === v));
  for (let i = 0; i < 10 && s.decision; i++) { const d = s.decision.ask; s = d.kind === 'yesno' ? answer(s, true) : d.kind === 'choose' && d.options.includes(find(s, 'Grizzly Bears')) ? answer(s, [find(s, 'Grizzly Bears')]) : answerDefault(s); }
  assert.equal(ch(s, s.objs[v]).name, 'Grizzly Bears', 'turned face up as a copy of the Bears');
});

test('ChangeText (612): Sleight of Mind turns protection from white into protection from green; Whim of Volrath swampwalk into islandwalk until end of turn', () => {
  let s = table([{ hand: ['Sleight of Mind', 'Whim of Volrath'], battlefield: lands('Island', 3) }, { battlefield: ['Black Knight', 'Bog Wraith'] }], { step: 'main1' });
  const bk = find(s, 'Black Knight'), bw = find(s, 'Bog Wraith');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Sleight of Mind')));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'choose' && d.options.includes(bk) ? answer(s, [bk]) : /ersetzen durch/.test(d.prompt) ? answer(s, [d.options.find(o => o.label === 'Green').i]) : answerDefault(s); }
  assert.ok(ch(s, s.objs[bk]).keywords.some(k => /green/i.test(k)), 'protection from green');
  assert.ok(!ch(s, s.objs[bk]).keywords.some(k => /white/i.test(k)));
  assert.equal(ch(s, s.objs[bk]).name, 'Black Knight', 'the name stays (612.2)');
  s = act(s, 0, legalActions(s, 0).find(a => a.type === 'cast' && a.id === find(s, 'Whim of Volrath')));
  for (let i = 0; i < 20 && (s.decision || s.stack.length); i++) { const d = s.decision?.ask; s = !d ? pass(s) : d.kind === 'choose' && d.options.includes(bw) ? answer(s, [bw]) : d.kind === 'mode' && d.options.some(o => o.label === 'Change type') ? answer(s, [d.options.find(o => o.label === 'Change type').i]) : /ersetzen durch/.test(d.prompt) ? answer(s, [d.options.find(o => o.label === 'Island').i]) : d.kind === 'yesno' ? answer(s, false) : answerDefault(s); }
  assert.ok(ch(s, s.objs[bw]).keywords.includes('Landwalk:Island'), JSON.stringify(ch(s, s.objs[bw]).keywords));
  while (s.turn.n === 1) s = s.decision ? answerDefault(s) : pass(s);
  assert.ok(ch(s, s.objs[bw]).keywords.includes('Landwalk:Swamp'), 'back at end of turn');
  assert.ok(ch(s, s.objs[bk]).keywords.some(k => /green/i.test(k)), 'Sleight of Mind lasts');
});
