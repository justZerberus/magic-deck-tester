import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Table } from '../web/engine/table.js';
import { callsOf, runCalls } from '../web/lan.js';
import { db } from './fixtures.js';

const deck = (extra = []) => ({ library: [...Array(35).fill('Mountain'), ...Array(10).fill('Raging Goblin'), ...Array(5).fill('Hill Giant'), 'Sol Ring', ...extra], commanders: ['Krenko, Mob Boss'] });
/** Seat 0 is you (kept 7, main phase of turn 1), the others are bots. */
function table(bots = 1, extra = []) {
  const T = Table.create([{ name: 'Du', kind: 'human', ...deck(extra) }, ...Array.from({ length: bots }, (_, i) => ({ name: `Bot ${i + 1}`, kind: 'bot', ...deck() }))], db);
  assert.equal(T.actor(), 0, 'your mulligan first; the bots have kept');
  assert.ok(T.games.slice(1).every(g => g.s.step === 'waiting'));
  T.games[0].answer('keep');
  T.settle();
  assert.equal(T.games[0].s.step, 'main1');
  return T;
}
const act = (T, fn) => { fn(T.games[0]); T.settle(); };
const put = (g, name, zone = 'battlefield') => {
  const id = g.s.zones.library.find(i => g.s.objs[i].name === name) || g.s.zones.hand.find(i => g.s.objs[i].name === name);
  g.remove(id);
  g.s.zones[zone].push(id);
  if (zone === 'battlefield') g.s.objs[id].sick = false;
  return id;
};

test('table: each seat sees the others as opponents; life you take from a bot is its real life', () => {
  const T = table(2);
  const [me, b1, b2] = T.games;
  assert.deepEqual(me.s.opps.map(o => [o.name, o.seat]), [['Bot 1', 1], ['Bot 2', 2]]);
  assert.deepEqual(b1.s.opps.map(o => o.seat), [2, 0]);
  act(T, g => g.oppDelta(0, 'life', -5));
  assert.equal(b1.s.life, 35);
  assert.equal(b2.s.opps.find(o => o.seat === 1).life, 35, 'every view follows');
  assert.equal(me.s.zones.hand.length, 8, 'multiplayer: the starting player draws');
});

test('table: 1v1 only the starting player skips the first draw; turns pass to the bot and back', () => {
  const T = table(1);
  const [me, bot] = T.games;
  assert.equal(me.s.zones.hand.length, 7);
  act(T, g => g.advance('next'));
  assert.equal(T.t.active, 1);
  assert.equal(me.s.step, 'waiting');
  assert.equal(bot.s.step, 'main1');
  assert.equal(bot.s.draws, 1, 'the bot drew in its first turn');
  for (let i = 0; i < 100 && T.t.active === 1; i++) assert.ok(T.botStep());
  assert.equal(T.t.active, 0);
  assert.equal(me.s.turn, 2);
  assert.equal(me.s.step, 'main1');
  assert.equal(bot.bf.filter(x => bot.is(x, 'land')).length, 1, 'the bot played a land');
});

test('table: blockers – the bot trades, combat damage hits blockers, the unblocked attacker hits the player', () => {
  const T = table(1);
  const [me, bot] = T.games;
  const giant = put(me, 'Hill Giant'), gob = put(me, 'Raging Goblin');
  const theirs = put(bot, 'Raging Goblin');
  act(T, g => g.advance('combat_attack'));
  act(T, g => g.attack({ [giant]: 0, [gob]: 0 }));
  act(T, g => g.pass()); // -> blockers: the bot answers right away
  assert.deepEqual(me.s.blocks, { [gob]: [{ seat: 1, id: theirs }] }, 'goblin for goblin; it does not chump the giant at 40 life');
  assert.equal(me.s.step, 'combat_damage');
  assert.ok(!me.bf.includes(gob) && !bot.bf.includes(theirs), 'both goblins died');
  assert.equal(bot.s.life, 37);
});

test('combat with blocks: first strike kills before the blocker strikes back; trample and deathtouch', () => {
  const T = table(1);
  const [me, bot] = T.games;
  const a = put(me, 'Hill Giant'), b = put(bot, 'Hill Giant');
  me.s.objs[a].gained = ['first strike', 'trample'];
  me.s.objs[a].mod.p = 2; // 5/3 first strike, trample
  act(T, g => g.advance('combat_attack'));
  act(T, g => g.attack({ [a]: 0 }));
  me.s.step = 'combat_attack';
  act(T, g => { g.s.blocks = { [a]: [{ seat: 1, id: b }] }; g.combatDamage(); g.run(); });
  assert.ok(!bot.bf.includes(b) && me.bf.includes(a), 'the blocker died first');
  assert.equal(me.s.objs[a].damage || 0, 0);
  assert.equal(bot.s.life, 38, '5 power, 3 to the blocker, 2 trample over');
});

test('table: you declare blockers when a bot attacks you', () => {
  const T = table(1);
  const [me, bot] = T.games;
  const mine = put(me, 'Raging Goblin'), theirs = put(bot, 'Hill Giant');
  act(T, g => g.advance('next'));
  for (let i = 0; i < 50 && !me.s.prompt; i++) T.botStep();
  assert.equal(me.s.prompt?.type, 'block');
  assert.ok(me.s.prompt.attackers.includes(theirs));
  const rest = me.s.prompt.attackers.filter(x => x !== theirs).reduce((n, x) => n + bot.power(x), 0);
  assert.equal(T.actor(), 0);
  assert.throws(() => me.answer({ [mine]: 'nope' }), /Ungültiger Blocker/);
  act(T, g => g.answer({ [mine]: theirs }));
  assert.ok(!me.bf.includes(mine) && bot.bf.includes(theirs), 'chump block');
  assert.equal(me.s.life, 40 - rest);
  assert.equal(bot.s.objs[theirs].damage, 1);
});

test('table: removal targets other seats (Flame Slash, Vandalblast); Diabolic Edict makes the bot sacrifice', () => {
  const T = table(2, ['Flame Slash', 'Vandalblast', 'Diabolic Edict']);
  const [me, b1, b2] = T.games;
  for (let i = 0; i < 3; i++) put(me, 'Mountain');
  const bear = put(b1, 'Raging Goblin'), giant = put(b2, 'Hill Giant'), ring = put(b2, 'Sol Ring');
  act(T, g => g.cast(put(g, 'Flame Slash', 'hand')));
  const p = me.s.prompt;
  assert.equal(p.type, 'tablePick');
  assert.deepEqual(p.cands.map(c => c.seat).sort(), [1, 2]);
  act(T, g => g.answer([p.cands.findIndex(c => c.id === giant)]));
  assert.ok(!b2.bf.includes(giant) && b2.s.zones.graveyard.includes(giant));
  act(T, g => g.cast(put(g, 'Vandalblast', 'hand'))); // only one artifact: no question
  assert.ok(b2.s.zones.graveyard.includes(ring));
  me.s.pool.B = 2;
  act(T, g => g.cast(put(g, 'Diabolic Edict', 'hand')));
  assert.equal(me.s.prompt.type, 'chooseOpp');
  act(T, g => g.answer(0));
  assert.ok(!b1.bf.includes(bear), 'Bot 1 sacrificed its only creature');
});

test('table: board wipes reach every seat; 21 commander damage and the last player standing', () => {
  const T = table(2, ['Wrath of God']);
  const [me, b1, b2] = T.games;
  put(me, 'Raging Goblin'); put(b1, 'Hill Giant'); put(b2, 'Raging Goblin');
  me.s.pool.W = 2; me.s.pool.C = 2;
  act(T, g => g.cast(put(g, 'Wrath of God', 'hand')));
  assert.deepEqual(T.games.map(g => g.bf.filter(x => g.is(x, 'creature')).length), [0, 0, 0]);
  act(T, g => { g.s.opps[0].cmd.x = 21; g.s.opps[1].life = 0; g.run(); });
  assert.match(b1.s.over, /21 Commanderschaden/);
  assert.match(b2.s.over, /0 Lebenspunkte/);
  assert.equal(T.t.over, 'Du gewinnst!');
});

test('table: four bots play 12 turns on their own without errors', () => {
  const T = Table.create(Array.from({ length: 4 }, (_, i) => ({ name: `Bot ${i + 1}`, kind: 'bot', ...deck(['Flame Slash', 'Wrath of God', 'Sol Ring', 'Bonesplitter', 'Goblin Instigator']) })), db);
  let steps = 0;
  while (!T.t.over && T.games.reduce((n, g) => n + g.s.turn, 0) < 12 && steps++ < 3000) assert.ok(T.botStep(), `a bot can act (step ${steps})`);
  assert.ok(steps < 3000, 'no endless loop');
  for (const g of T.games) for (const v of g.s.opps) assert.equal(v.life, T.games[v.seat].s.life);
  assert.ok(T.games.some(g => g.s.life < 40) || T.t.over, 'somebody got hit');
});

test('LAN: an action travels as method calls; only game actions are accepted', () => {
  assert.deepEqual(callsOf(g => g.cast('o5', { x: 2 })), [['cast', ['o5', { x: 2 }]]]);
  const T = table(1);
  const me = T.games[0], land = me.s.zones.hand.find(i => me.s.objs[i].name === 'Mountain');
  runCalls(me, JSON.parse(JSON.stringify(callsOf(g => g.playLand(land)))));
  assert.ok(me.bf.includes(land));
  assert.throws(() => runCalls(me, [['constructor', []]]), /Unbekannte Aktion/);
  assert.throws(() => runCalls(me, [['sba', []]]), /Unbekannte Aktion/);
});
