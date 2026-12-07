// What one player may see (docs/PLAN.md §2.6): other hands and all libraries hidden, no random seed, no replay base.
import { ch } from './state.js';
import { legalActions } from './game.js';
import { readOnly } from './statics.js';

export function chars(s, o) {
  const c = ch(s, o);
  return { name: c.name, types: c.types, subtypes: c.subtypes, supertypes: c.supertypes, colors: c.colors, p: c.p, t: c.t,
    loyalty: c.loyalty, keywords: c.keywords, cmc: c.cmc, cost: c.cost, text: c.face?.text || '', image: c.face?.image || null };
}

/** View for `seat` (null: spectator). */
export function view(s, seat = null) {
  return readOnly(s, () => viewOf(s, seat));
}
function viewOf(s, seat) {
  const d = s.decision, mine = d && d.seat === seat;
  const ids = new Set([...s.battlefield, ...s.stack, ...s.exile, ...s.command, ...s.players.flatMap(p => p.graveyard),
    ...(seat != null ? s.players[seat].hand : [])]);
  if (mine) for (const x of [...(d.ask.options || []), ...(d.ask.reveal || [])]) if (s.objs[x?.id ?? x]) ids.add(x?.id ?? x); // searched or revealed cards
  const objs = {}, cards = {};
  for (const id of ids) { const o = s.objs[id]; if (o) { objs[id] = { ...o, ch: chars(s, o) }; if (o.card) cards[o.card] = s.cards[o.card]; } }
  for (const p of s.players) for (const c of p.commanders) cards[c] = s.cards[c]; // commanders are public (903.6); the rest of a deck is not
  return {
    seat,
    players: s.players.map(p => ({ ...p, library: p.library.length, hand: p.seat === seat ? [...p.hand] : p.hand.length,
      settings: p.seat === seat ? p.settings : undefined })),
    battlefield: [...s.battlefield], stack: [...s.stack], exile: [...s.exile], command: [...s.command],
    objs, cards, turn: { ...s.turn }, combat: s.combat, log: s.log.slice(-100), over: s.over, winner: s.winner,
    decision: d ? (mine ? { seat: d.seat, ask: d.ask, cancelable: d.cancelable && d.journal.seat === seat } : { seat: d.seat, kind: d.ask.kind }) : null,
    actions: seat != null ? legalActions(s, seat) : [],
  };
}
