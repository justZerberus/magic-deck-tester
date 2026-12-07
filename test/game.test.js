import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../web/engine/game.js';
import { db } from './fixtures.js';

/** New game, keep 7, now in main phase 1 of turn 1. `extra` cards go into the library. */
function start(extra = [], opponents = 3) {
  const library = [...Array(40).fill('Mountain'), ...extra];
  const g = Game.create({ library, commanders: ['Krenko, Mob Boss'], opponents }, db);
  assert.equal(g.s.prompt.type, 'mulligan');
  g.answer('keep');
  assert.equal(g.s.step, 'main1');
  return g;
}
/** Move a card (by name) from library to `zone` without rules (test setup). */
function put(g, name, zone = 'hand') {
  const id = g.s.zones.library.find(i => g.s.objs[i].name === name) || g.s.zones.hand.find(i => g.s.objs[i].name === name);
  g.remove(id);
  g.s.zones[zone].push(id);
  return id;
}
const lands = (g, n) => { for (let i = 0; i < n; i++) put(g, 'Mountain', 'battlefield'); };

test('turn 1 in multiplayer draws a card; only one land per turn', () => {
  const g = start();
  assert.equal(g.s.zones.hand.length, 8);
  const [a, b] = g.s.zones.hand;
  g.playLand(a);
  assert.throws(() => g.playLand(b), /schon dein Land/);
  assert.equal(g.s.zones.battlefield.length, 1);
});

test('1v1: the starting player skips the first draw', () => {
  assert.equal(start([], 1).s.zones.hand.length, 7);
});

test('mulligan: first one is free in multiplayer, second puts one card on the bottom', () => {
  const g = Game.create({ library: Array(60).fill('Mountain'), commanders: ['Krenko, Mob Boss'] }, db);
  g.answer('mull');
  g.answer('mull');
  g.answer('keep');
  assert.equal(g.s.prompt.type, 'bottom');
  assert.equal(g.s.prompt.n, 1);
  g.answer([g.s.zones.hand[0]]);
  assert.equal(g.s.zones.hand.length, 7); // 6 kept + draw of turn 1
  assert.equal(g.s.step, 'main1');
});

test('Mana Vault: stays tapped, upkeep asks to pay {4}, draw step deals 1 damage', () => {
  const g = start(['Mana Vault']);
  const vault = put(g, 'Mana Vault');
  g.playLand(g.s.zones.hand.find(i => g.s.objs[i].name === 'Mountain'));
  g.cast(vault);
  g.pass(); // resolve
  assert.equal(g.zoneOf(vault), 'battlefield');
  g.tapForMana(vault, 0, 0);
  assert.equal(g.s.pool.C, 3);

  g.advance('next'); // stops at the upkeep trigger
  assert.equal(g.s.turn, 2);
  assert.equal(g.s.step, 'upkeep');
  assert.equal(g.s.objs[vault].tapped, true, "Mana Vault doesn't untap");
  assert.equal(g.s.stack.length, 1);
  g.pass();
  assert.equal(g.s.prompt.type, 'mayPay');
  assert.throws(() => g.answer(true), /Nicht genug Mana/); // only one Mountain
  g.s.prompt ??= { type: 'mayPay' }; // UI restores the snapshot on errors; keep going without paying
  g.s.prompt = null;
  g.advance('main1'); // draw step trigger: Mana Vault is tapped
  assert.equal(g.s.step, 'draw');
  g.pass();
  assert.equal(g.s.life, 39);
});

test('Mana Vault: paying {4} in upkeep untaps it, then no damage', () => {
  const g = start(['Mana Vault']);
  const vault = put(g, 'Mana Vault', 'battlefield');
  lands(g, 4);
  g.s.objs[vault].tapped = true;
  g.playLand(g.s.zones.hand[0]); // hand back to 7, no discard in cleanup
  g.advance('next');
  g.pass();
  g.answer(true);
  assert.equal(g.s.objs[vault].tapped, false);
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].tapped).length, 4);
  assert.equal(g.s.pool.C, 0);
  g.advance('main1');
  assert.equal(g.s.step, 'main1');
  assert.equal(g.s.life, 40);
});

test('commander tax and commander zone replacement', () => {
  const g = start();
  lands(g, 6);
  const krenko = g.s.zones.command[0];
  g.cast(krenko);
  g.pass();
  assert.equal(g.zoneOf(krenko), 'battlefield');
  g.moveTo(krenko, 'graveyard');
  assert.equal(g.s.prompt.type, 'commanderZone');
  g.answer(true);
  assert.equal(g.zoneOf(krenko), 'command');
  assert.deepEqual(g.costOf(krenko), ['2', 'R', 'R', '2']);
  assert.throws(() => g.cast(krenko), /Nicht genug Mana/); // 2 Mountains left untapped
});

test('ETB and "whenever a creature enters" triggers; tokens', () => {
  const g = start(['Impact Tremors', 'Goblin Instigator']);
  put(g, 'Impact Tremors', 'battlefield');
  lands(g, 2);
  g.cast(put(g, 'Goblin Instigator'));
  g.pass(); // Instigator resolves -> ETB + Tremors trigger
  assert.equal(g.s.stack.length, 2);
  g.pass(); g.pass(); // Tremors (top) then ETB creates a Goblin -> another Tremors trigger
  assert.equal(g.s.stack.length, 1);
  g.pass();
  assert.deepEqual(g.s.opps.map(o => o.life), [38, 38, 38]);
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].token).length, 1);
});

test('sorcery timing, search, combat with haste', () => {
  const g = start(['Rampant Growth', 'Forest', 'Raging Goblin', 'Lightning Bolt']);
  lands(g, 3);
  const rg = put(g, 'Rampant Growth');
  g.s.pool.G = 1; // pretend a green source
  g.cast(rg);
  assert.throws(() => g.cast(put(g, 'Raging Goblin')), /Hauptphase bei leerem Stapel/);
  g.pass();
  assert.equal(g.s.prompt.type, 'search');
  const forest = put(g, 'Forest', 'library');
  assert.throws(() => g.answer([put(g, 'Lightning Bolt', 'library')]), /passt nicht/);
  g.s.prompt = { type: 'search', modal: true, filter: 'basic land', max: 1, dest: 'battlefield', tapped: true };
  g.answer([forest]);
  assert.equal(g.zoneOf(forest), 'battlefield');
  assert.equal(g.s.objs[forest].tapped, true);
  assert.equal(g.zoneOf(rg), 'graveyard');

  const gob = g.s.zones.hand.find(i => g.s.objs[i].name === 'Raging Goblin');
  g.cast(gob);
  g.pass();
  g.advance('combat_attack');
  g.attack({ [gob]: 1 });
  g.pass();
  assert.equal(g.s.opps[1].life, 39);
  assert.equal(g.s.step, 'combat_damage');
});

test('lands entering tapped: shock pays life, check land looks at basic types', () => {
  const g = start(['Stomping Ground', 'Rootbound Crag']);
  const sg = put(g, 'Stomping Ground');
  g.playLand(sg);
  assert.equal(g.s.prompt.type, 'yesno');
  g.answer(true);
  assert.equal(g.s.life, 38);
  assert.equal(g.s.objs[sg].tapped, false);
  g.advance('next');
  if (g.s.prompt) g.answer(g.s.zones.hand.slice(0, g.s.prompt.n)); // cleanup discard, then on to main 1
  const crag = put(g, 'Rootbound Crag');
  g.playLand(crag);
  assert.equal(g.s.objs[crag].tapped, false, 'Stomping Ground is a Mountain Forest');
});

test('cleanup: discard down to seven', () => {
  const g = start();
  g.drawCards(3);
  g.advance('next');
  assert.equal(g.s.prompt.type, 'discard');
  assert.equal(g.s.prompt.n, 4);
  g.answer(g.s.zones.hand.slice(0, 4));
  assert.equal(g.s.zones.hand.length, 8); // 7 + draw of turn 2
  assert.equal(g.s.turn, 2);
});

test('drawing from an empty library loses the game', () => {
  const g = start();
  g.drawCards(g.s.zones.library.length + 1);
  assert.match(g.s.over, /leeren Bibliothek/);
});

test('state survives a JSON round trip (save/undo)', () => {
  const g = start(['Mana Vault']);
  g.playLand(g.s.zones.hand[0]);
  const g2 = new Game(JSON.parse(JSON.stringify(g.s)), db);
  g2.advance('next');
  assert.equal(g2.s.turn, 2);
});
