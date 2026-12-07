// Random legal play with the bundled decks: no crash, no invariant violation. Reaches actions bots never choose
// (core-bots.test.js plays whole games with bots).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './core-helpers.js';
import { newGame, act, legalActions } from '../web/core/game.js';
import { invariants } from '../web/core/invariants.js';
import { parseDeck, commandersOf } from '../web/engine/deck.js';

const db = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf8'));
const dir = new URL('../web/decks/', import.meta.url);
const decks = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).map(({ file }) => {
  const cards = parseDeck(readFileSync(new URL(file, dir), 'utf8'));
  return { name: file.replace('.txt', ''), cards, commanders: commandersOf(cards, db) };
});

test('core: random legal play with four bundled decks keeps the invariants', () => {
  let r = 12345;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let g = 0; g < 4; g++) {
    let s = newGame({ players: [0, 1, 2, 3].map(i => decks[(g + i) % decks.length]), seed: 100 + g });
    for (let i = 0; i < 3000 && !s.over && s.turn.n <= 15; i++) {
      if (s.decision) {
        const q = s.decision.ask;
        let v = q.default;
        if (q.kind === 'attackers') v = q.options.filter(o => o.must || rnd() < 0.6).map(o => ({ id: o.id, target: o.targets[Math.floor(rnd() * o.targets.length)] }));
        s = act(s, s.decision.seat, { type: 'answer', value: v });
      } else {
        const acts = legalActions(s, s.turn.priority).filter(a => a.type !== 'pass');
        s = act(s, s.turn.priority, acts.length && rnd() < 0.8 ? acts[Math.floor(rnd() * acts.length)] : { type: 'pass' });
      }
      assert.deepEqual(invariants(s), [], `Partie ${g}, Zug ${s.turn.n}, ${s.turn.step}`);
    }
    assert.ok(s.turn.n > 15 || s.over, `Partie ${g} kommt voran`);
  }
});
