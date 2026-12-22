// New core (web/core): priority, stack, casting, targets, combat, state-based actions, commander rules, views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { table, find, all, pass, passRound, answer } from './core-helpers.js';
import { act, newGame, legalActions, autoplay, answerDefault, Illegal } from '../web/core/game.js';
import { view } from '../web/core/view.js';
import { ch, STOP_STEPS } from '../web/core/state.js';
import { parseDeck, commandersOf } from '../web/engine/deck.js';

const db = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf8'));

const lands = (name, n) => Array(n).fill(name);

test('core: Lightning Bolt targets a player and resolves only after all four players pass (117.4)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, {}, { life: 10 }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  assert.equal(s.decision.ask.kind, 'choose');
  assert.ok(s.decision.ask.options.includes('p2'), 'players are targets (115.4 "any target")');
  s = answer(s, ['p2']);
  assert.equal(s.stack.length, 1);
  assert.equal(s.objs[find(s, 'Mountain')].tapped, true, 'auto-tapped');
  for (let i = 0; i < 3; i++) s = pass(s);
  assert.equal(s.stack.length, 1, 'three passes are not enough');
  assert.equal(s.players[2].life, 10);
  s = pass(s);
  assert.equal(s.stack.length, 0);
  assert.equal(s.players[2].life, 7);
  assert.equal(s.turn.priority, 0, 'active player gets priority after resolution (117.3b)');
  assert.ok(find(s, 'Lightning Bolt', 'graveyard'));
});

test('core: Counterspell on another player\'s turn counters a spell (701.6)', () => {
  let s = table([{ hand: ['Divination'], battlefield: lands('Island', 3) }, { hand: ['Counterspell'], battlefield: lands('Island', 2) }, {}, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Divination') });
  s = pass(s);
  assert.equal(s.turn.priority, 1);
  assert.ok(legalActions(s, 1).some(a => a.type === 'cast'), 'Counterspell is castable with priority on another turn');
  s = act(s, 1, { type: 'cast', id: find(s, 'Counterspell') });
  assert.deepEqual(s.stack.map(id => ch(s, s.objs[id]).name), ['Divination', 'Counterspell'], 'only target: chosen without asking');
  s = passRound(s);
  assert.deepEqual(s.stack, []);
  assert.ok(find(s, 'Divination', 'graveyard'));
  assert.equal(s.players[0].hand.length, 0, 'no cards drawn');
});

test('core: cancelling a spell while choosing targets restores the game', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, {}]);
  const before = JSON.stringify(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  assert.ok(s.decision.cancelable);
  s = act(s, 0, { type: 'cancel' });
  assert.equal(JSON.stringify(s), before);
});

test('core: hexproof, shroud and protection limit targets (702.11, 702.18, 702.16)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain', 'Gladecover Scout'] }, { battlefield: ['Gladecover Scout', 'Grizzly Bears', 'White Knight'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  const opts = s.decision.ask.options.map(String);
  const [mine, theirs] = all(s, 'Gladecover Scout');
  assert.ok(opts.includes(String(mine)), 'own hexproof creature can be targeted');
  assert.ok(!opts.includes(String(theirs)), 'opponent\'s hexproof creature can\'t');
  assert.ok(opts.includes(String(find(s, 'Grizzly Bears'))));
  assert.ok(opts.includes(String(find(s, 'White Knight'))), 'protection from black does not stop a red spell');
  s = table([{ hand: ['Murder'], battlefield: lands('Swamp', 3) }, { battlefield: ['White Knight', 'Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Murder') });
  assert.deepEqual(s.stack.length, 1);
  assert.equal(s.objs[s.stack[0]].targets.A0[0], find(s, 'Grizzly Bears'), 'White Knight (protection from black) is no option, so the bears are the only target');
});

test('core: first strike deals damage in its own step (510.4) and kills the blocker before it strikes back', () => {
  let s = table([{ battlefield: ['White Knight'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  s = passRound(s); // -> declare attackers
  assert.equal(s.decision.ask.kind, 'attackers');
  s = answer(s, [{ id: find(s, 'White Knight'), target: 'p1' }]);
  s = passRound(s); // -> declare blockers
  assert.equal(s.decision.ask.kind, 'blockers');
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'White Knight') }]);
  s = passRound(s); // -> first-strike damage step
  assert.equal(s.turn.step, 'firststrike');
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'), 'bears died in the first-strike step');
  s = passRound(s);
  assert.equal(s.turn.step, 'damage');
  assert.equal(s.objs[find(s, 'White Knight', 'battlefield')].damage, 0);
});

test('core: attack any opponent; only the attacked player may block (802)', () => {
  let s = table([{ battlefield: ['Hill Giant', 'Grizzly Bears'] }, { battlefield: ['Grizzly Bears'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  s = passRound(s);
  const [giant, bear0] = [find(s, 'Hill Giant'), all(s, 'Grizzly Bears')[0]];
  s = answer(s, [{ id: giant, target: 'p1' }, { id: bear0, target: 'p2' }]);
  s = passRound(s);
  assert.equal(s.decision.seat, 1, 'defending players declare in APNAP order');
  assert.deepEqual(s.decision.ask.options.map(o => o.attackers), [[giant]], 'player 2 can only block what attacks them');
  s = answer(s, []);
  assert.equal(s.decision.seat, 2);
  s = answer(s, []);
  s = passRound(s);
  assert.equal(s.turn.step, 'damage');
  assert.equal(s.players[1].life, 37);
  assert.equal(s.players[2].life, 38);
});

test('core: trample damage is assigned lethal first, the rest to the player (702.19)', () => {
  let s = table([{ battlefield: ['Colossal Dreadmaw'] }, { battlefield: ['Grizzly Bears'] }], { step: 'begincombat' });
  s = passRound(s);
  s = answer(s, [{ id: find(s, 'Colossal Dreadmaw'), target: 'p1' }]);
  s = passRound(s);
  s = answer(s, [{ id: find(s, 'Grizzly Bears'), attacker: find(s, 'Colossal Dreadmaw') }]);
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'damage');
  assert.throws(() => answer(s, { p1: 5, [find(s, 'Grizzly Bears')]: 1 }), Illegal, 'trample needs lethal damage on the blocker first');
  s = answerDefault(s);
  assert.equal(s.players[1].life, 36);
  assert.ok(find(s, 'Grizzly Bears', 'graveyard'));
});

test('core: a player who loses leaves the game with everything they own (800.4a); the game goes on', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { life: 3, battlefield: ['Grizzly Bears'], hand: ['Counterspell'] }, {}, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p1']);
  s = passRound(s);
  assert.equal(s.players[1].lost, true);
  assert.throws(() => find(s, 'Grizzly Bears'));
  assert.equal(s.players[1].hand.length + s.players[1].library.length, 0);
  assert.equal(s.over, false);
  s = passRound(s); // three players pass: the step ends
  assert.equal(s.turn.step, 'begincombat');
});

test('core: the last player standing wins (104.2a)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { life: 2 }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = answer(s, ['p1']);
  s = passRound(s);
  assert.equal(s.over, true);
  assert.equal(s.winner, 0);
});

test('core: drawing from an empty library loses at the next check (704.5b)', () => {
  let s = table([{ hand: ['Divination'], battlefield: lands('Island', 3), library: ['Island'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Divination') });
  s = passRound(s);
  assert.equal(s.players[0].lost, true);
  assert.equal(s.winner, 1);
});

test('core: commander tax (903.8) and returning to the command zone (903.9a)', () => {
  let s = table([{ commander: 'Grizzly Bears', battlefield: lands('Forest', 4), hand: [] }, { hand: ['Murder'], battlefield: lands('Swamp', 3) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears', 'command') });
  s = passRound(s);
  const bears = find(s, 'Grizzly Bears', 'battlefield');
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Murder') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'yesno', 'owner may move the commander to the command zone');
  s = answer(s, true);
  assert.ok(find(s, 'Grizzly Bears', 'command'));
  assert.notEqual(find(s, 'Grizzly Bears', 'command'), bears, 'new object (400.7)');
  const castable = legalActions(s, 0).some(a => a.type === 'cast');
  assert.equal(castable, false, 'second cast costs {1}{G}+{2}: two untapped Forests are not enough');
});

test('core: 21 combat damage from one commander loses the game (903.10a)', () => {
  let s = table([{ battlefield: ['Colossal Dreadmaw'] }, { life: 40 }, {}]);
  const card = s.objs[find(s, 'Colossal Dreadmaw')].card;
  s.cards[card].commander = true;
  s.players[1].cmdDamage[card] = 18;
  s.turn.step = 'begincombat';
  s = passRound(s);
  s = answer(s, [{ id: find(s, 'Colossal Dreadmaw'), target: 'p1' }]);
  s = passRound(s);
  s = passRound(s);
  assert.equal(s.players[1].lost, true);
  assert.equal(s.players[1].life, 34);
});

test('core: legend rule lets the controller choose (704.5j)', () => {
  let s = table([{ hand: ['Krenko, Mob Boss'], battlefield: ['Krenko, Mob Boss', ...lands('Mountain', 4)] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Krenko, Mob Boss', 'hand') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'choose');
  s = answerDefault(s);
  assert.equal(all(s, 'Krenko, Mob Boss', 'battlefield').length, 1);
  assert.equal(all(s, 'Krenko, Mob Boss', 'graveyard').length, 1);
});

test('core: Krenko makes goblins, counting itself (Forge Token + Count$Valid)', () => {
  let s = table([{ battlefield: ['Krenko, Mob Boss', 'Goblin Guide'] }, {}]);
  s = act(s, 0, { type: 'activate', id: find(s, 'Krenko, Mob Boss'), ab: 'A0' });
  s = passRound(s);
  assert.equal(all(s, 'Goblin', 'battlefield').length, 2);
  assert.equal(s.objs[all(s, 'Goblin', 'battlefield')[0]].token, true);
});

test('core: Cultivate: search two basics, one onto the battlefield tapped, one into the hand', () => {
  let s = table([{ hand: ['Cultivate'], battlefield: lands('Forest', 3), library: ['Plains', 'Island', 'Swamp', 'Wastes'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Cultivate') });
  s = passRound(s);
  assert.equal(s.decision.ask.kind, 'choose');
  s = answer(s, [find(s, 'Island'), find(s, 'Swamp')]);
  assert.equal(s.decision.ask.kind, 'choose');
  s = answer(s, [find(s, 'Swamp')]);
  assert.equal(s.objs[find(s, 'Swamp', 'battlefield')].tapped, true);
  assert.ok(find(s, 'Island', 'hand'));
  assert.equal(s.players[0].library.length, 2);
});

test('core: mana from Signets and the payment dialog can override the automatic choice', () => {
  let s = table([{ hand: ['Hill Giant'], battlefield: ['Mountain', 'Mountain', 'Plains', 'Boros Signet'] }, {}]);
  assert.ok(legalActions(s, 0).some(a => a.type === 'cast'), '{1}, {T}: add {R}{W} nets one extra mana');
  s.players[0].settings.confirmPay = true;
  s = act(s, 0, { type: 'cast', id: find(s, 'Hill Giant') });
  assert.equal(s.decision.ask.kind, 'pay');
  assert.equal(s.decision.ask.default.length, 4);
  assert.throws(() => answer(s, [{ id: find(s, 'Mountain'), opt: 0 }]), Illegal, 'not enough');
  s = answerDefault(s);
  assert.equal(s.stack.length, 1);
  assert.deepEqual(Object.values(s.players[0].pool).reduce((a, b) => a + b), 0);
});

test('core: view hides other hands, libraries, the seed and the replay base', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { hand: ['Counterspell'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  const v = view(s, 1), own = view(s, 0);
  assert.equal(v.players[0].hand, 0);
  assert.equal(typeof v.players[1].library, 'number');
  assert.equal(v.rng, undefined);
  assert.equal(JSON.stringify(v).includes('"base"'), false);
  assert.equal(v.decision.ask, undefined, 'only the deciding player sees the question');
  assert.ok(own.decision.ask.options.length);
  assert.ok(!Object.values(v.objs).some(o => o.ch.name === 'Counterspell') || v.seat === 1);
  assert.ok(!Object.values(view(s, 0).objs).some(o => o.ch.name === 'Counterspell'), 'P1 does not see P2\'s hand');
  assert.ok(!JSON.stringify(view(s, 0)).includes('counterspell'), 'nor its card list');
});

test('core: new game with the bundled decks: mulligan, 40 life, commanders in the command zone, turn 1', () => {
  const dir = new URL('../web/decks/', import.meta.url);
  const decks = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).slice(0, 4).map(({ file }) => {
    const entries = parseDeck(readFileSync(new URL(file, dir), 'utf8'));
    return { name: file, cards: entries, commanders: commandersOf(entries, db) };
  });
  let s = newGame({ players: decks, seed: 42 });
  assert.equal(s.decision.ask.kind, 'yesno');
  s = autoplay(s, x => x.turn.n === 1 && x.turn.step === 'main1');
  assert.equal(s.turn.n, 1);
  assert.equal(s.command.length, 4);
  for (const p of s.players) {
    assert.equal(p.life, 40);
    assert.equal(p.hand.length + p.library.length, 99);
  }
  assert.equal(s.players[s.turn.active].hand.length >= 7, true, 'no player skips the first draw in multiplayer (103.8c)');
  s = autoplay(s, x => x.turn.n === 9);
  assert.equal(s.turn.n, 9, 'eight turns pass without errors');
});

test('core: X spells ask for X up to the available mana (601.2b)', () => {
  let s = table([{ hand: ['Blaze'], battlefield: lands('Mountain', 4) }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Blaze') });
  assert.equal(s.decision.ask.kind, 'number');
  assert.equal(s.decision.ask.max, 3);
  s = answer(s, 3);
  s = answer(s, [find(s, 'Hill Giant')]);
  s = passRound(s);
  assert.ok(find(s, 'Hill Giant', 'graveyard'));
  assert.equal(s.battlefield.filter(id => s.objs[id].tapped).length, 4);
});

test('core: modal spells offer only modes with legal targets (700.2, 601.2c)', () => {
  let s = table([{ battlefield: lands('Island', 3), hand: ['Divination'] }, { hand: ['Red Elemental Blast'], battlefield: ['Mountain'] }]);
  assert.equal(legalActions({ ...s, turn: { ...s.turn, priority: 1 } }, 1).filter(a => a.type === 'cast').length, 0, 'nothing blue to hit');
  s = act(s, 0, { type: 'cast', id: find(s, 'Divination') });
  s = pass(s);
  s = act(s, 1, { type: 'cast', id: find(s, 'Red Elemental Blast') });
  assert.equal(s.stack.length, 2, 'one possible mode and one target: no question');
  assert.deepEqual(s.objs[s.stack[1]].modes, ['DBCounter']);
  s = passRound(s);
  assert.ok(find(s, 'Divination', 'graveyard'));
});

test('core: additional costs: sacrifice and discard (601.2f, 118.8)', () => {
  let s = table([{ hand: ['Village Rites'], battlefield: ['Swamp', 'Grizzly Bears', 'Hill Giant'] }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Village Rites') });
  assert.equal(s.decision.ask.kind, 'choose');
  s = answer(s, [find(s, 'Hill Giant')]);
  assert.ok(find(s, 'Hill Giant', 'graveyard'), 'paid on casting');
  s = passRound(s);
  assert.equal(s.players[0].hand.length, 2);
  s = table([{ hand: ['Big Score'], battlefield: lands('Mountain', 4) }, {}]);
  assert.equal(legalActions(s, 0).filter(a => a.type === 'cast').length, 0, 'the spell itself is no card to discard');
  s = table([{ hand: ['Big Score', 'Wastes'], battlefield: lands('Mountain', 4) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Big Score') });
  s = passRound(s);
  assert.ok(find(s, 'Wastes', 'graveyard'));
  assert.equal(all(s, 'Treasure', 'battlefield').length, 2);
});

test('core: Treasure: tap and sacrifice for mana of any colour; the token then ceases to exist (704.5d)', () => {
  let s = table([{ hand: ['Big Score', 'Wastes', 'Grizzly Bears'], battlefield: lands('Mountain', 4) }, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Big Score') });
  s = answer(s, [find(s, 'Wastes')]);
  s = passRound(s);
  s = act(s, 0, { type: 'cast', id: find(s, 'Grizzly Bears') });
  assert.equal(all(s, 'Treasure').length, 0, 'both Treasures sacrificed and gone');
  assert.equal(s.stack.length, 1);
});

test('core: Swords to Plowshares uses last known information of the exiled creature (608.2h)', () => {
  let s = table([{ hand: ['Swords to Plowshares'], battlefield: ['Plains'] }, { battlefield: ['Hill Giant'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Swords to Plowshares') });
  s = passRound(s);
  assert.ok(find(s, 'Hill Giant', 'exile'));
  assert.equal(s.players[1].life, 43);
});

test('core: auto-pass skips steps where nobody can act; stops and full control halt', () => {
  let s = table([{ battlefield: ['Forest'] }, {}, {}, {}], { fullControl: false });
  s = pass(s);
  assert.equal(s.turn.n, 2, 'nobody can do anything: on to the next turn');
  assert.equal(s.turn.active, 1);
  s = table([{ battlefield: ['Forest'] }, { hand: ['Giant Growth'], battlefield: ['Forest', 'Grizzly Bears'] }, {}, {}], { fullControl: false });
  s = pass(s);
  assert.deepEqual([s.turn.active, s.turn.step, s.turn.priority], [1, 'main1', 1], 'player 2 holds an instant: by default people stop only in their own main phases (reported)');
  s = table([{ battlefield: ['Forest'] }, { battlefield: ['Evolving Wilds', 'Grizzly Bears'], library: ['Forest'] }, {}, {}], { fullControl: false });
  s.players[1].settings.stops = { own: [...STOP_STEPS], opp: [...STOP_STEPS] }; // every step, set by the player
  const steps = [];
  for (s = pass(s); s.turn.active === 0; s = pass(s)) steps.push(s.turn.priority === 1 && s.turn.step);
  assert.deepEqual(steps, ['main1', 'begincombat', 'attackers', 'endcombat', 'main2', 'end'], 'Evolving Wilds: a priority round in every step of the opponent\'s turn (reported)');
  s = table([{ battlefield: ['Forest'] }, { hand: ['Giant Growth'], battlefield: ['Forest', 'Grizzly Bears'] }, {}, {}], { fullControl: false });
  s = act(s, 1, { type: 'settings', settings: { stops: { own: ['main1', 'main2'], opp: ['end'] } } });
  assert.equal(s.turn.priority, 1, 'player 1 had nothing to do; player 2 stops in the end step');
  assert.equal(s.turn.step, 'end');
  s = table([{ battlefield: ['Mountain'], hand: ['Lightning Bolt'] }, { hand: ['Giant Growth'], battlefield: ['Forest', 'Grizzly Bears'] }], { fullControl: false });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision) s = answer(s, s.decision.ask.default);
  assert.equal(s.turn.priority, 1, 'an opponent\'s spell: you may respond');
  s = table([{ battlefield: ['Mountain'], hand: ['Lightning Bolt'] }, { hand: ['Giant Growth'], battlefield: ['Forest', 'Grizzly Bears'] }], { fullControl: false });
  s = act(s, 1, { type: 'settings', settings: { oppRespond: false } });
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  while (s.decision) s = answer(s, s.decision.ask.default);
  assert.deepEqual([s.stack.length, s.turn.active, s.turn.step], [0, 1, 'main1'], 'switched off: their turn runs through, next stop in your own main phase (user wish)');
  for (const bad of [null, { stops: null }, { oppRespond: 'no' }, { stops: { own: 'main1', opp: [] } }, { stops: { own: ['lunch'], opp: [] } }, { fullControl: 'yes' }, { bot: 'hard' }]) {
    assert.throws(() => act(s, 1, { type: 'settings', settings: bad }), Illegal, 'settings from another device are checked');
  }
});

test('core: conceding leaves the game at any time, even during a decision (104.3a)', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, {}, {}]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Lightning Bolt') });
  s = act(s, 0, { type: 'concede' });
  assert.equal(s.players[0].lost, true);
  assert.equal(s.decision, null);
  assert.equal(s.stack.length, 0);
  assert.notEqual(s.turn.priority, 0);
});

test('core: planeswalkers enter with loyalty; one loyalty ability per turn at sorcery speed (306.5b, 606.3)', () => {
  let s = table([{ hand: ['Garruk Wildspeaker'], battlefield: lands('Forest', 4) }, { battlefield: ['Grizzly Bears'] }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Garruk Wildspeaker') });
  s = passRound(s);
  const g = find(s, 'Garruk Wildspeaker', 'battlefield');
  assert.equal(s.objs[g].counters.LOYALTY, 3);
  s = act(s, 0, { type: 'activate', id: g, ab: 'A1' });
  assert.equal(s.objs[g].counters.LOYALTY, 2, 'cost paid on activation');
  assert.equal(legalActions(s, 0).filter(a => a.type === 'activate').length, 0, 'not with a spell on the stack, and only once a turn');
  s = passRound(s);
  assert.equal(all(s, 'Beast', 'battlefield').length, 1);
  assert.equal(legalActions(s, 0).filter(a => a.type === 'activate').length, 0);
});
