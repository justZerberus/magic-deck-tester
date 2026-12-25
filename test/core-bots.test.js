// Bots (web/core/bot.js), the invariants (web/core/invariants.js) and the simulation: four bots with the bundled decks
// play until someone wins, every move checked against the invariants and every view for hidden information.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { table, find, pass, passRound, answer } from './core-helpers.js';
import { newGame, act } from '../web/core/game.js';
import { view } from '../web/core/view.js';
import { botAction, botStep, botGame } from '../web/core/bot.js';
import { invariants, leaks } from '../web/core/invariants.js';
import { parseDeck, commandersOf } from '../web/engine/deck.js';

const lands = (name, n) => Array(n).fill(name);
const move = (s, seat, level) => botAction(view(s, seat), level);
const until = (s, done) => { for (let i = 0; i < 200 && !done(s); i++) s = s.decision ? act(s, s.decision.seat, { type: 'answer', value: s.decision.ask.default }) : pass(s); return s; };

test('bots: a land first, then the most expensive spell', () => {
  let s = table([{ hand: ['Forest', 'Llanowar Elves', 'Grazing Gladehart'], battlefield: lands('Forest', 3) }, {}]);
  assert.deepEqual([move(s, 0, 'easy').type, move(s, 0, 'easy').id], ['play', find(s, 'Forest', 'hand')]);
  s = botStep(s, 0, 'easy');
  assert.equal(move(s, 0, 'easy').id, find(s, 'Grazing Gladehart', 'hand'));
});

test('bots: medium and hard counter an expensive spell of an opponent, easy never responds', () => {
  let s = table([{ hand: ['Rampaging Baloths'], battlefield: lands('Forest', 6) }, { hand: ['Counterspell'], battlefield: lands('Island', 2) }]);
  s = act(s, 0, { type: 'cast', id: find(s, 'Rampaging Baloths', 'hand') });
  s = pass(s);
  assert.equal(s.turn.priority, 1);
  assert.equal(move(s, 1, 'easy').type, 'pass');
  for (const level of ['medium', 'hard']) assert.equal(move(s, 1, level).id, find(s, 'Counterspell', 'hand'), level);
  s = passRound(botStep(s, 1, 'medium'));
  assert.ok(find(s, 'Rampaging Baloths', 'graveyard'));
});

test('bots: removal hits the best creature of an opponent', () => {
  let s = table([{ hand: ['Lightning Bolt'], battlefield: ['Mountain'] }, { battlefield: ['Llanowar Elves', 'Krenko, Mob Boss'] }, { battlefield: ['Grazing Gladehart'] }]);
  s = botStep(s, 0, 'easy'); // easy casts instants in its main phase
  assert.equal(s.decision.ask.harmful, true);
  s = botStep(s, 0, 'easy');
  const bolt = s.objs[s.stack.at(-1)];
  assert.deepEqual(Object.values(bolt.targets).flat(), [find(s, 'Krenko, Mob Boss')]);
});

test('bots: block to survive, chump-block only when the damage would kill', () => {
  const at = (life, plunderer = true) => {
    let s = table([{ battlefield: ['Krenko, Mob Boss'] }, { battlefield: ['Llanowar Elves', 'Pitiless Plunderer'], life }]);
    s.objs[find(s, 'Pitiless Plunderer')].tapped = !plunderer;
    s = until(s, x => x.decision?.ask.kind === 'attackers');
    s = answer(s, [{ id: find(s, 'Krenko, Mob Boss'), target: 'p1' }]);
    return until(s, x => x.decision?.ask.kind === 'blockers');
  };
  const block = (s, level) => move(s, 1, level).value.map(b => s.objs[b.id].def);
  assert.deepEqual(block(at(40), 'easy'), ['pitiless plunderer']); // a 1/4 blocks a 3/3 and lives
  assert.deepEqual(block(at(3, false), 'easy'), ['llanowar elves']); // 3 damage at 3 life: chump
  assert.deepEqual(block(at(40, false), 'easy'), []);
});

test('bots: hard attacks the opponent it can kill, not the biggest threat', () => {
  let s = table([{ battlefield: ['Krenko, Mob Boss', 'Grazing Gladehart'] }, { life: 4 }, { battlefield: ['Rampaging Baloths', 'Tatyova, Benthic Druid'] }]);
  s = until(s, x => x.decision?.ask.kind === 'attackers');
  assert.deepEqual(move(s, 0, 'hard').value.map(a => a.target), ['p1', 'p1']);
});

test('invariants: a sound state has none; broken ones are found', () => {
  const fresh = () => table([{ hand: ['Forest'], battlefield: ['Llanowar Elves'] }, { hand: ['Island'] }]);
  assert.deepEqual(invariants(fresh()), []);
  let s = fresh();
  s.players[0].graveyard.push(find(s, 'Forest', 'hand'));
  assert.ok(invariants(s).some(x => x.includes('zweimal')));
  s = fresh();
  s.objs[find(s, 'Llanowar Elves')].damage = 1; // 704.5g is due
  assert.ok(invariants(s).some(x => x.includes('zustandsbasierte')));
  s = fresh();
  s.pending.push({});
  assert.ok(invariants(s).some(x => x.includes('Auslöser')));
  s = fresh();
  s.players[1].lost = true;
  assert.ok(invariants(s).some(x => x.includes('ausgeschieden')));
  s = fresh();
  const card = s.objs[find(s, 'Forest', 'hand')].card;
  s.objs[find(s, 'Island', 'hand')].card = card;
  assert.ok(invariants(s).some(x => x.includes(`Karte ${card} gibt es 2-mal`)));
});

test('invariants: a view shows no other hand, no library, no seed', () => {
  const s = table([{ hand: ['Forest'], library: ['Swamp'] }, { hand: ['Island'] }]);
  assert.deepEqual(leaks(s, view(s, 0)), []);
  const v = view(s, 0), island = find(s, 'Island', 'hand');
  v.objs[island] = s.objs[island];
  v.players[1].hand = [island];
  v.rng = s.rng;
  assert.equal(leaks(s, v).length, 3);
});

const db = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf8'));
const dir = new URL('../web/decks/', import.meta.url);
const decks = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).map(({ file }) => {
  const cards = parseDeck(readFileSync(new URL(file, dir), 'utf8'));
  return { name: file.replace('.txt', ''), cards, commanders: commandersOf(cards, db) };
});

test('simulation: four bots with the bundled decks play to a winner, invariants hold after every move', () => {
  const LV = ['easy', 'medium', 'hard', 'hard'];
  for (let g = 0; g < 5; g++) { // every deck and every level in every seat once
    const levels = [0, 1, 2, 3].map(i => LV[(g + i) % 4]), ds = [0, 1, 2, 3].map(i => decks[(g + i) % decks.length]);
    let s = newGame({ players: ds.map((d, i) => ({ ...d, bot: levels[i] })), seed: 1000 + g });
    s = botGame(s, levels, { onMove: (n, v, prev) => {
      const bad = [...invariants(n), ...leaks(prev, v)];
      assert.deepEqual(bad, [], `Partie ${g}, Zug ${n.turn.n}, ${n.turn.step}`);
      assert.ok(n.turn.n <= 100, `Partie ${g} endet nicht`);
    } });
    assert.ok(s.over && s.winner != null, `Partie ${g} hat einen Sieger`);
  }
});

test('solo: goldfish dummies take no turns, never decide, and the game is won when they are dead', () => {
  const dummy = i => ({ name: `Gegner ${i}`, cards: [], commanders: [], dummy: true });
  let s = newGame({ players: [{ ...decks[0], name: 'Du' }, dummy(1), dummy(2)], seed: 3 });
  for (let i = 0; i < 3000 && s.turn.n < 7; i++) {
    assert.equal(s.turn.active, 0);
    if (s.decision) assert.equal(s.decision.seat, 0);
    s = s.decision ? act(s, 0, { type: 'answer', value: s.decision.ask.default }) : pass(s);
  }
  assert.ok(s.turn.n >= 7 && !s.players.some(p => p.lost));
  s.players[1].life = 0;
  s.players[2].life = 0;
  s = s.decision ? act(s, 0, { type: 'answer', value: s.decision.ask.default }) : pass(s);
  assert.equal(s.winner, 0);
  assert.ok(s.over);
});

test('Fuzz 199: a bot does not equip with an Equipment that is a creature (301.5c: it would stay unattached)', async () => {
  const { table, find } = await import('./core-helpers.js');
  const { botAction } = await import('../web/core/bot.js');
  const { view } = await import('../web/core/view.js');
  const s = table([{ battlefield: ['Bonesplitter', 'Grizzly Bears', 'Forest', 'Forest', 'Forest', 'March of the Machines'] }, {}], { step: 'main1' });
  const bs = find(s, 'Bonesplitter');
  assert.ok(view(s, 0).objs[bs].ch.types.includes('Creature'));
  const a = botAction(view(s, 0), 'hard', {});
  assert.ok(!(a?.type === 'activate' && a.id === bs), JSON.stringify(a));
});
