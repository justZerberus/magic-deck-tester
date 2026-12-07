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
const COLOR_INDEX_R = 3; // W U B R G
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
  g.cast(vault); // nobody can respond: resolves right away
  assert.equal(g.zoneOf(vault), 'battlefield');
  g.tapForMana(vault, 0, 0);
  assert.equal(g.s.pool.C, 3);

  g.advance('next'); // stops at the upkeep question
  assert.equal(g.s.turn, 2);
  assert.equal(g.s.step, 'upkeep');
  assert.equal(g.s.objs[vault].tapped, true, "Mana Vault doesn't untap");
  assert.equal(g.s.prompt.type, 'mayPay');
  const snap = JSON.stringify(g.s);
  assert.throws(() => g.answer(true), /Nicht genug Mana/); // only one Mountain
  g.s = JSON.parse(snap); // the UI rolls back illegal actions
  g.answer(false); // advance continues: draw step trigger, Mana Vault is tapped
  assert.equal(g.s.step, 'main1');
  assert.equal(g.s.life, 39);
});

test('Mana Vault: paying {4} in upkeep untaps it, then no damage', () => {
  const g = start(['Mana Vault']);
  const vault = put(g, 'Mana Vault', 'battlefield');
  lands(g, 4);
  g.s.objs[vault].tapped = true;
  g.playLand(g.s.zones.hand[0]); // hand back to 7, no discard in cleanup
  g.advance('next');
  g.answer(true);
  assert.equal(g.s.objs[vault].tapped, false);
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].tapped).length, 4);
  assert.equal(g.s.pool.C, 0);
  assert.equal(g.s.step, 'main1');
  assert.equal(g.s.life, 40);
});

test('commander tax and commander zone replacement', () => {
  const g = start();
  lands(g, 6);
  const krenko = g.s.zones.command[0];
  g.cast(krenko);
  assert.equal(g.zoneOf(krenko), 'battlefield');
  g.moveTo(krenko, 'graveyard');
  assert.equal(g.s.prompt.type, 'commanderZone');
  g.answer(true);
  assert.equal(g.zoneOf(krenko), 'command');
  assert.deepEqual(g.costOf(krenko), ['4', 'R', 'R']);
  assert.throws(() => g.cast(krenko), /Nicht genug Mana/); // 2 Mountains left untapped
});

test('ETB and "whenever a creature enters" triggers; tokens', () => {
  const g = start(['Impact Tremors', 'Goblin Instigator']);
  put(g, 'Impact Tremors', 'battlefield');
  lands(g, 2);
  g.cast(put(g, 'Goblin Instigator')); // resolves with all triggers: ETB token, Tremors twice
  assert.equal(g.s.stack.length, 0);
  assert.deepEqual(g.s.opps.map(o => o.life), [38, 38, 38]);
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].token).length, 1);
});

test('sorcery timing, search, combat with haste', () => {
  const g = start(['Rampant Growth', 'Forest', 'Raging Goblin', 'Lightning Bolt', 'Divination']);
  lands(g, 3);
  const rg = put(g, 'Rampant Growth');
  g.s.pool.G = 1; // pretend a green source
  g.cast(rg);
  assert.equal(g.s.prompt.type, 'search');
  assert.throws(() => g.cast(put(g, 'Raging Goblin')), /offene Frage/);
  const forest = put(g, 'Forest', 'library');
  assert.throws(() => g.answer([put(g, 'Lightning Bolt', 'library')]), /passt nicht/);
  g.s.prompt = { type: 'search', modal: true, filter: 'basic land', max: 1, dest: 'battlefield', tapped: true };
  g.answer([forest]);
  assert.equal(g.zoneOf(forest), 'battlefield');
  assert.equal(g.s.objs[forest].tapped, true);
  assert.equal(g.zoneOf(rg), 'graveyard');

  const gob = g.s.zones.hand.find(i => g.s.objs[i].name === 'Raging Goblin');
  g.cast(gob);
  g.advance('combat_attack');
  g.s.pool.U = 3;
  assert.throws(() => g.cast(put(g, 'Divination')), /Hauptphase/);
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
  if (g.s.prompt) g.answer(g.s.zones.hand.filter(i => g.s.objs[i].name === 'Mountain').slice(0, g.s.prompt.n)); // cleanup discard, then on to main 1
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
  g.playLand(g.s.zones.hand.find(i => g.s.objs[i].name === 'Mountain')); // the opening hand is random
  const g2 = new Game(JSON.parse(JSON.stringify(g.s)), db);
  g2.advance('next');
  assert.equal(g2.s.turn, 2);
});

test('cost reductions and increases: Ruby Medallion, Thalia, commander tax', () => {
  const g = start(['Ruby Medallion', 'Thalia, Guardian of Thraben', 'Lightning Bolt', 'Divination', 'Goblin Instigator']);
  put(g, 'Ruby Medallion', 'battlefield');
  const krenko = g.s.zones.command[0], bolt = put(g, 'Lightning Bolt'), div = put(g, 'Divination');
  assert.deepEqual(g.costOf(krenko), ['1', 'R', 'R']);
  assert.deepEqual(g.costOf(put(g, 'Goblin Instigator')), ['R']);
  assert.deepEqual(g.costOf(bolt), ['R'], 'only generic mana is reduced');
  assert.deepEqual(g.costOf(div), ['2', 'U'], 'Divination is blue');
  put(g, 'Thalia, Guardian of Thraben', 'battlefield');
  assert.deepEqual(g.costOf(div), ['3', 'U']);
  assert.deepEqual(g.costOf(bolt), ['R']);
  lands(g, 3);
  g.cast(krenko);
  assert.equal(g.zoneOf(krenko), 'battlefield');
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].tapped).length, 3);
  g.moveTo(krenko, 'command', { force: true });
  assert.deepEqual(g.costOf(krenko), ['3', 'R', 'R']);
});

test('static effects: lord, equipment, aura; aura without creature goes to the graveyard', () => {
  const g = start(['Goblin Chieftain', 'Goblin Instigator', 'Llanowar Elves', 'Bonesplitter', 'Rancor', 'Forest']);
  const chief = put(g, 'Goblin Chieftain', 'battlefield'), inst = put(g, 'Goblin Instigator', 'battlefield');
  const elf = put(g, 'Llanowar Elves', 'battlefield');
  assert.deepEqual([g.power(inst), g.toughness(inst), g.kw(inst, 'haste')], [2, 2, true]);
  assert.equal(g.power(chief), 2, '"other" excludes the lord itself');
  assert.deepEqual([g.power(elf), g.kw(elf, 'haste')], [1, false]);
  const bs = put(g, 'Bonesplitter', 'battlefield');
  lands(g, 1);
  g.equip(bs, inst);
  assert.equal(g.power(inst), 4);
  put(g, 'Forest', 'battlefield');
  const rancor = put(g, 'Rancor');
  g.cast(rancor);
  assert.equal(g.s.prompt.type, 'attach');
  g.answer([chief]);
  assert.deepEqual([g.power(chief), g.kw(chief, 'trample')], [4, true]);
  g.moveTo(chief, 'graveyard');
  assert.equal(g.zoneOf(rancor), 'hand', '704.5m puts it into the graveyard, its own trigger returns it');
  assert.deepEqual([g.power(inst), g.toughness(inst)], [3, 1]);
});

test('"until end of turn" pumps end in the cleanup step', () => {
  const g = start(['Raging Goblin']);
  const gob = put(g, 'Raging Goblin', 'battlefield');
  g.doStep({ op: 'pump', p: 2, t: 2, kw: ['trample'], src: gob });
  assert.deepEqual([g.power(gob), g.kw(gob, 'trample')], [3, true]);
  g.advance('next');
  if (g.s.prompt) g.answer(g.s.zones.hand.slice(0, g.s.prompt.n));
  assert.deepEqual([g.power(gob), g.kw(gob, 'trample')], [1, false]);
});

test('the commander starts in the command zone, never in the library', () => {
  const g = Game.create({ library: ['Krenko, Mob Boss', ...Array(60).fill('Mountain')], commanders: ['Krenko, Mob Boss'] }, db);
  assert.equal(g.s.zones.command.length, 1);
  assert.ok(![...g.s.zones.library, ...g.s.zones.hand].some(id => g.s.objs[id].name === 'Krenko, Mob Boss'));
});

const hand = (g, name) => g.s.zones.hand.find(i => g.s.objs[i].name === name);

test('card text order: Faithless Looting draws first, then you choose the discards', () => {
  const g = start(['Faithless Looting']);
  const fl = put(g, 'Faithless Looting');
  g.s.pool.R = 1;
  const top2 = g.s.zones.library.slice(0, 2);
  g.cast(fl);
  assert.equal(g.s.prompt.type, 'pick');
  assert.ok(top2.every(id => g.s.prompt.ids.includes(id)), 'the two new cards can be discarded');
  g.answer(top2);
  assert.deepEqual(g.s.zones.graveyard.sort(), [...top2, fl].sort());
});

test('card text order: Cathartic Reunion discards first (additional cost), then draws three', () => {
  const g = start(['Cathartic Reunion']);
  lands(g, 2);
  const cr = put(g, 'Cathartic Reunion'), top3 = g.s.zones.library.slice(0, 3), n = g.s.zones.hand.length;
  g.cast(cr);
  assert.equal(g.s.prompt.type, 'pick');
  assert.ok(!top3.some(id => g.s.prompt.ids.includes(id)), 'nothing drawn yet');
  g.answer(g.s.prompt.ids.slice(0, 2));
  assert.equal(g.s.zones.hand.length, n - 1 - 2 + 3);
  assert.ok(top3.every(id => g.s.zones.hand.includes(id)));
});

test('Krenko: X = Goblins you control; modal Kolaghan\'s Command; Wrath of God', () => {
  const g = start(["Kolaghan's Command", 'Wrath of God', 'Goblin Instigator']);
  const krenko = g.s.zones.command[0];
  g.moveTo(krenko, 'battlefield');
  g.s.objs[krenko].sick = false;
  g.activate(krenko, 0); // 1 Goblin (Krenko) -> 1 token
  g.s.objs[krenko].tapped = false;
  g.activate(krenko, 0); // 2 Goblins -> 2 tokens
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].token).length, 3);

  const inst = put(g, 'Goblin Instigator', 'graveyard');
  Object.assign(g.s.pool, { B: 1, R: 1, C: 1 });
  g.cast(put(g, "Kolaghan's Command"));
  assert.equal(g.s.prompt.type, 'mode');
  g.answer([3, 0]); // modes still happen in printed order
  assert.equal(g.zoneOf(inst), 'hand', 'only one creature card in the graveyard: no question');
  assert.equal(g.s.prompt.type, 'chooseOpp');
  g.answer(2);
  assert.deepEqual(g.s.opps.map(o => o.life), [40, 40, 38]);

  g.s.pool.W = 2; g.s.pool.C = 2;
  g.cast(put(g, 'Wrath of God'));
  assert.equal(g.s.prompt.type, 'commanderZone');
  g.answer(true);
  assert.equal(g.s.zones.battlefield.filter(i => g.is(i, 'creature')).length, 0);
  assert.equal(g.zoneOf(krenko), 'command');
});

test('Jaws: combat damage creates "that many" Blood tokens; sacrificing one pings each opponent', () => {
  const g = start(['Jaws, Relentless Predator']);
  const jaws = put(g, 'Jaws, Relentless Predator', 'battlefield');
  lands(g, 1);
  g.advance('combat_attack');
  g.attack({ [jaws]: 0 });
  g.pass(); // combat damage
  const blood = g.s.zones.battlefield.filter(i => g.s.objs[i].name === 'Blood');
  assert.equal(blood.length, 5);
  assert.equal(g.s.opps[0].life, 35);
  const n = g.s.zones.hand.length;
  g.activate(blood[0], 0); // {1}, {T}, Discard a card, Sacrifice: Draw a card
  assert.equal(g.s.prompt.type, 'pick');
  g.answer([g.s.zones.hand[0]]);
  assert.equal(g.s.zones.hand.length, n);
  assert.deepEqual(g.s.opps.map(o => o.life), [34, 39, 39]);
});

test('tokens that are tapped and attacking deal combat damage', () => {
  const g = start(['Hero of Bladehold']);
  const hero = put(g, 'Hero of Bladehold', 'battlefield');
  g.advance('combat_attack');
  g.attack({ [hero]: 2 });
  const soldiers = g.s.zones.battlefield.filter(i => g.s.objs[i].name === 'Soldier');
  assert.equal(soldiers.length, 2);
  assert.ok(soldiers.every(i => g.s.objs[i].tapped && g.s.objs[i].attacking === 2));
  g.pass();
  assert.ok(g.s.opps[2].life <= 35); // shortcut: battle cry isn't modelled
});

test('Chrome Mox remembers the exiled card and taps for its colors', () => {
  const g = start(['Chrome Mox', 'Lightning Bolt', "Kolaghan's Command"]);
  const mox = put(g, 'Chrome Mox'), bolt = put(g, 'Lightning Bolt');
  g.cast(mox);
  assert.equal(g.s.prompt.type, 'pick');
  assert.ok(g.s.prompt.upTo && g.s.prompt.ids.includes(bolt) && !g.s.prompt.ids.some(i => g.is(i, 'land')));
  g.answer([bolt]);
  assert.equal(g.zoneOf(bolt), 'exile');
  assert.deepEqual(g.s.objs[mox].linked, [bolt]);
  assert.deepEqual(g.manaOpts(mox, g.info(mox).mana[0]), [['R']]);
  g.tapForMana(mox, 0, 0);
  assert.equal(g.s.pool.R, 1);

  const mox2 = put(g, 'Kolaghan\'s Command', 'hand') && g.s.zones.hand.find(i => g.s.objs[i].name === "Kolaghan's Command");
  g.remove(mox2); g.s.zones.exile.push(mox2);
  g.s.objs[mox].linked = [mox2]; // a two-colour card offers both colours
  g.s.objs[mox].tapped = false;
  assert.deepEqual(g.manaOpts(mox, g.info(mox).mana[0]), [['B'], ['R']]);
});

test('Mox Diamond discards a land or goes to the graveyard; Doubling Season doubles tokens', () => {
  const g = start(['Mox Diamond', 'Doubling Season', 'Goblin Instigator']);
  const md = put(g, 'Mox Diamond'), land = g.s.zones.hand.find(i => g.is(i, 'land'));
  g.cast(md);
  assert.equal(g.s.prompt.type, 'pick');
  g.answer([land]);
  assert.equal(g.zoneOf(md), 'battlefield');
  assert.equal(g.zoneOf(land), 'graveyard');
  assert.equal(g.manaOpts(md, g.info(md).mana[0]).length, 5);

  put(g, 'Doubling Season', 'battlefield');
  g.s.pool.R = 2;
  g.cast(put(g, 'Goblin Instigator'));
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].token).length, 2);
});

test('Brainstorm: draw three, then put two back in the chosen order', () => {
  const g = start(['Brainstorm']);
  const bs = put(g, 'Brainstorm'), n = g.s.zones.hand.length;
  g.s.pool.U = 1;
  g.cast(bs);
  assert.equal(g.s.prompt.type, 'pick');
  const back = g.s.prompt.ids.slice(0, 2);
  g.answer(back);
  while (g.s.prompt?.type === 'scry') g.answer({ top: g.s.prompt.ids, bottom: [] });
  assert.equal(g.s.zones.hand.length, n - 1 + 3 - 2);
  assert.deepEqual(new Set(g.s.zones.library.slice(0, 2)), new Set(back));
});

test('Blasphemous Act costs less per creature and kills everything', () => {
  const g = start(['Blasphemous Act', 'Goblin Instigator']);
  const krenko = g.s.zones.command[0];
  g.moveTo(krenko, 'battlefield');
  g.createTokens({ kind: null, creature: { name: 'Goblin', colors: ['R'], keywords: [], typeLine: 'Token Creature — Goblin', power: '1', toughness: '1', text: '' }, n: 4 });
  const ba = put(g, 'Blasphemous Act');
  assert.deepEqual(g.costOf(ba), ['3', 'R']);
  Object.assign(g.s.pool, { R: 1, C: 3 });
  g.cast(ba);
  if (g.s.prompt?.type === 'commanderZone') g.answer(true);
  assert.equal(g.s.zones.battlefield.filter(i => g.is(i, 'creature')).length, 0);
});

test('Jeska\'s Will with a commander: mana per opponent hand card and impulse draw', () => {
  const g = start(["Jeska's Will"]);
  g.moveTo(g.s.zones.command[0], 'battlefield');
  const jw = put(g, "Jeska's Will"), top3 = g.s.zones.library.slice(0, 3); // after taking it out of the shuffled library
  Object.assign(g.s.pool, { R: 1, C: 2 });
  g.cast(jw);
  assert.equal(g.s.prompt.type, 'mode');
  assert.equal(g.s.prompt.n, 2);
  g.answer([0, 1]);
  assert.ok(g.s.pool.R >= 1);
  assert.ok(top3.every(id => g.zoneOf(id) === 'exile' && g.playable(id).ok));
});

test('Sylvan Library: draw two more, then pay 4 life or put back', () => {
  const g = start(['Sylvan Library']);
  put(g, 'Sylvan Library', 'battlefield');
  g.s.zones.hand.splice(5).forEach(i => g.s.zones.graveyard.push(i)); // no cleanup discard
  g.advance('draw');
  assert.equal(g.s.turn, 2);
  assert.equal(g.s.prompt.type, 'yesno');
  g.answer(true);
  assert.equal(g.s.prompt.type, 'pick');
  assert.equal(g.s.prompt.ids.length, 3, 'only the cards drawn this turn');
  g.answer(g.s.prompt.ids.slice(0, 2));
  g.answer(true); // pay 4 life for the first
  g.answer(false); // put the second back
  assert.equal(g.s.life, 36);
  assert.equal(g.s.zones.hand.length, 7);
});

test('Nykthos adds mana equal to devotion of the chosen colour; Urza\'s Saga gains abilities per chapter', () => {
  const g = start(['Nykthos, Shrine to Nyx', "Urza's Saga", 'Goblin Chieftain', 'Sol Ring']);
  const ny = put(g, 'Nykthos, Shrine to Nyx', 'battlefield');
  put(g, 'Goblin Chieftain', 'battlefield');
  g.s.pool.C = 2;
  g.activate(ny, 0);
  assert.equal(g.s.prompt.type, 'mode');
  g.answer([COLOR_INDEX_R]);
  assert.equal(g.s.pool.R, 2);

  const saga = put(g, "Urza's Saga");
  g.playLand(saga);
  assert.equal(g.s.objs[saga].counters.lore, 1);
  assert.equal(g.info(saga).mana.length, 1, 'chapter I: {T}: Add {C}');
});

test('Clone copies a creature (and its enter trigger); Panharmonicon doubles it', () => {
  const g = start(['Clone', 'Goblin Instigator', 'Panharmonicon']);
  put(g, 'Panharmonicon', 'battlefield');
  Object.assign(g.s.pool, { R: 1, C: 1 });
  g.cast(put(g, 'Goblin Instigator'));
  const goblins = () => g.s.zones.battlefield.filter(i => g.s.objs[i].name === 'Goblin').length;
  assert.equal(goblins(), 2, 'Panharmonicon: the enter trigger happens twice');
  Object.assign(g.s.pool, { U: 1, C: 3 });
  const clone = put(g, 'Clone');
  g.cast(clone);
  assert.equal(g.s.prompt.type, 'pick');
  g.answer([g.s.zones.battlefield.find(i => g.s.objs[i].name === 'Goblin Instigator')]);
  assert.equal(g.face(clone).name, 'Goblin Instigator');
  assert.equal(g.power(clone), 1);
  assert.equal(goblins(), 4, 'the copy has the enter trigger, doubled too');
  g.moveTo(clone, 'hand');
  assert.equal(g.face(clone).name, 'Clone', 'a copy ends when it leaves');
});

test('Animate Dead returns a creature and attaches; it dies when the aura leaves', () => {
  const g = start(['Animate Dead', 'Goblin Chieftain']);
  const gc = put(g, 'Goblin Chieftain', 'graveyard');
  Object.assign(g.s.pool, { B: 1, C: 1 });
  const ad = put(g, 'Animate Dead');
  g.cast(ad);
  assert.equal(g.zoneOf(gc), 'battlefield');
  assert.equal(g.s.objs[ad].attached, gc);
  assert.equal(g.power(gc), 1, '-1/-0');
  g.moveTo(ad, 'graveyard');
  assert.equal(g.zoneOf(gc), 'graveyard');
});

test('Laboratory Maniac wins instead of losing on an empty library; Cabal Ritual threshold', () => {
  const g = start(['Laboratory Maniac', 'Cabal Ritual']);
  put(g, 'Laboratory Maniac', 'battlefield');
  const cr = put(g, 'Cabal Ritual');
  Object.assign(g.s.pool, { B: 1, C: 1 });
  g.cast(cr);
  assert.equal(g.s.pool.B, 3, 'fewer than seven cards in the graveyard');
  g.s.zones.library.length = 0;
  g.drawCards(1);
  assert.ok(!g.s.over && g.s.opps.every(o => o.out));
});

test('Ojer Axonil raises Jaws\' 1 damage to 4; Torbran adds 2; opponents order them to their advantage', () => {
  const g = start(['Jaws, Relentless Predator', 'Ojer Axonil, Deepest Might // Temple of Power', 'Torbran, Thane of Red Fell', 'Sol Ring']);
  put(g, 'Jaws, Relentless Predator', 'battlefield');
  const ojer = put(g, 'Ojer Axonil, Deepest Might // Temple of Power', 'battlefield');
  g.createTokens({ kind: 'treasure', n: 2 });
  const [t1, t2] = g.s.zones.battlefield.filter(i => g.s.objs[i].name === 'Treasure');
  g.tapForMana(t1, 0, 3); // {T}, Sacrifice: add one mana -> Jaws trigger
  assert.deepEqual(g.s.opps.map(o => o.life), [36, 36, 36], 'noncombat 1 damage becomes Ojer\'s power 4');

  put(g, 'Torbran, Thane of Red Fell', 'battlefield');
  g.tapForMana(t2, 0, 3);
  assert.deepEqual(g.s.opps.map(o => o.life), [32, 32, 32], '1+2 = 3 < 4 -> 4 (not 4+2 = 6)');

  g.advance('combat_attack');
  g.attack({ [ojer]: 0 });
  g.pass();
  assert.equal(g.s.opps[0].life, 32 - 6, 'combat: Torbran +2 applies, Ojer does not');
});

test('The Reaver Cleaver: equipped creature gets +1/+1, trample and makes "that many" Treasures', () => {
  const g = start(['The Reaver Cleaver', 'Goblin Chieftain']);
  const rc = put(g, 'The Reaver Cleaver', 'battlefield'), gc = put(g, 'Goblin Chieftain', 'battlefield');
  lands(g, 3);
  g.equip(rc, gc);
  assert.equal(g.s.objs[rc].attached, gc);
  assert.equal(g.power(gc), 3);
  assert.ok(g.kw(gc, 'trample'));
  g.advance('combat_attack');
  g.attack({ [gc]: 1 });
  g.pass();
  assert.equal(g.s.opps[1].life, 37);
  assert.equal(g.s.zones.battlefield.filter(i => g.s.objs[i].name === 'Treasure').length, 3);
});

test('Shadowspear: Jaws\' noncombat ping gains life (lifelink is any damage); Anger in the graveyard gives haste', () => {
  const g = start(['Jaws, Relentless Predator', 'Shadowspear', 'Anger', 'Llanowar Elves']);
  const jaws = put(g, 'Jaws, Relentless Predator', 'battlefield'), sp = put(g, 'Shadowspear', 'battlefield');
  g.s.objs[sp].attached = jaws;
  g.createTokens({ kind: 'treasure', n: 1 });
  g.tapForMana(g.s.zones.battlefield.find(i => g.s.objs[i].name === 'Treasure'), 0, 3);
  assert.deepEqual(g.s.opps.map(o => o.life), [39, 39, 39]);
  assert.equal(g.s.life, 43, '1 damage to each of 3 opponents with lifelink');

  const gc = put(g, 'Llanowar Elves', 'battlefield');
  g.s.objs[gc].sick = true;
  const anger = put(g, 'Anger', 'graveyard');
  assert.ok(!g.canAttack(gc), 'no Mountain yet');
  lands(g, 1);
  assert.ok(g.kw(gc, 'haste') && g.canAttack(gc), 'Anger in the graveyard + a Mountain -> haste');
  g.moveTo(anger, 'exile');
  assert.ok(!g.canAttack(gc));
});
