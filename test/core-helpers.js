// Helpers for tests of the new core (web/core): card database, hand-built game situations, driving the game.
import { readFileSync } from 'node:fs';
import { loadForge, loadCards } from '../web/core/db.js';
import { createState, newObj, ch } from '../web/core/state.js';
import { act } from '../web/core/game.js';
import { key } from '../web/engine/deck.js';

loadForge(readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8'), readFileSync(new URL('../web/forge/tokens.txt', import.meta.url), 'utf8'));
loadCards(JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf8')));

/**
 * A game in progress. spec: one entry per seat {hand, battlefield, graveyard, library, commander, life} (card names);
 * opts: {active, step, fullControl}. Permanents on the battlefield are not summoning-sick; every player has priority
 * stops everywhere (fullControl) unless fullControl: false.
 */
export function table(spec, { active = 0, step = 'main1', fullControl = true, seed = 7 } = {}) {
  const s = createState({ players: spec.map((p, i) => ({ name: `P${i + 1}`, cards: [], commanders: [], dummy: p.dummy })), seed });
  spec.forEach((p, seat) => {
    const pl = s.players[seat];
    pl.settings.fullControl = fullControl;
    pl.settings.confirmPay = false;
    if (p.life != null) pl.life = p.life;
    const add = (name, zone, extra = {}) => {
      const card = `c${Object.keys(s.cards).length + 1}`;
      s.cards[card] = { def: key(name), owner: seat, commander: zone === 'command', tax: 0 };
      const o = newObj(s, { card, def: key(name), owner: seat, ctrl: seat, zone, ...extra });
      (['library', 'hand', 'graveyard'].includes(zone) ? pl[zone] : s[zone]).push(o.id);
      if (zone === 'command') pl.commanders.push(card);
      return o;
    };
    for (const n of p.hand || []) add(n, 'hand');
    for (const n of p.battlefield || []) add(n, 'battlefield', { tapped: false, since: -1, damage: 0, counters: {} });
    for (const n of p.graveyard || []) add(n, 'graveyard');
    for (const n of p.library || Array(20).fill('Wastes')) add(n, 'library');
    if (p.commander) add(p.commander, 'command');
    pl.lastTurn = seat === active ? 1 : 0;
  });
  s.turn = { n: 1, round: 1, first: active, active, step, priority: active, passes: 0 };
  return s;
}

/** Id of the first object named `name` (in zone, if given). */
export function find(s, name, zone) {
  const o = Object.values(s.objs).find(o => !o.ability && ch(s, o).name === name && (!zone || o.zone === zone));
  if (!o) throw new Error(`${name} nicht gefunden${zone ? ` (${zone})` : ''}`);
  return o.id;
}
export const all = (s, name, zone) => Object.values(s.objs).filter(o => !o.ability && ch(s, o).name === name && (!zone || o.zone === zone)).map(o => o.id);

export const pass = s => act(s, s.turn.priority, { type: 'pass' });
/** Everyone passes once in turn order (with full control, that resolves the top of the stack or ends the step). */
export function passRound(s) { for (let i = 0, n = s.players.filter(p => !p.lost).length; i < n && !s.decision; i++) s = pass(s); return s; }
export const answer = (s, value) => act(s, s.decision.seat, { type: 'answer', value });
