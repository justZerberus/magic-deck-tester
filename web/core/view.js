// What one player may see (docs/PLAN.md §2.6): other hands and all libraries hidden, no random seed, no replay base.
import { ch } from './state.js';
import { legalActions } from './game.js';
import { readOnly, mayLookAt, playPermission } from './statics.js';
import { def, creatureTypes, isCreatureType } from './db.js';
import { manaSources } from './mana.js';

export function chars(s, o) {
  const c = ch(s, o), gaps = (def(o.def)?.gaps || []).filter(g => g.face === (o.face || 0)).map(g => g.text); // M8: what is done by hand
  const all = c.subtypes.length > 20 && c.subtypes.filter(isCreatureType).length >= creatureTypes().length; // "is every creature type" (Maskwood Nexus): not ~290 names
  return { name: c.name, types: c.types, subtypes: all ? c.subtypes.filter(t => !isCreatureType(t)) : c.subtypes, ...(all && { allCreatureTypes: true }), supertypes: c.supertypes, colors: c.colors, p: c.p, t: c.t,
    loyalty: c.loyalty, keywords: c.keywords.map(k => k.replace(/^HIDDEN /, '').replace(/CARDNAME/g, c.name)), cmc: c.cmc, cost: c.cost, text: c.face?.text || '', image: c.face?.image || null,
    ...(gaps.length && { gaps }) };
}

/** View for `seat` (null: spectator). */
export function view(s, seat = null) {
  return readOnly(s, () => viewOf(s, seat));
}
/** Cards seat may play from exile or a graveyard, with the source that allows it (601.3b): now, or "cards exiled with it" on your turn (The Temporal Anchor). */
function playableFrom(s, seat) {
  const out = {};
  for (const id of [...s.exile, ...s.players.flatMap(p => p.graveyard)]) {
    const o = s.objs[id], w = o.exiledWith != null && s.objs[o.exiledWith], src = playPermission(s, seat, id)?.src
      ?? (w && w.ctrl === seat && w.zone === 'battlefield' && def(w.def)?.faces[w.face || 0]?.statics.some(st => st.MayPlay === 'True' && /ExiledWith/.test(st.Affected || '')) ? w : null);
    if (src) out[id] = src.effect ? def(src.def)?.name : ch(s, src).name;
  }
  return out;
}
function viewOf(s, seat) {
  const d = s.decision, mine = d && d.seat === seat;
  const ids = new Set([...s.battlefield, ...(s.phased || []), ...s.stack, ...s.exile, ...s.command, ...s.players.flatMap(p => p.graveyard),
    ...(seat != null ? s.players[seat].hand : [])]);
  const peek = seat != null ? mayLookAt(s, seat) : new Set();
  for (const id of peek) ids.add(id);
  if (mine) for (const x of [...(d.ask.options || []), ...(d.ask.reveal || [])]) if (s.objs[x?.id ?? x]) ids.add(x?.id ?? x); // searched or revealed cards
  const objs = {}, cards = {};
  for (const id of ids) {
    const o = s.objs[id];
    if (!o) continue;
    if (o.hidden && o.ctrl !== seat && !peek.has(id) && !o.lookers?.includes(seat)) { const { hidden, card, ...rest } = o; objs[id] = { ...rest, card: null, ch: chars(s, o) }; continue; } // 708.5: only its controller may look at it
    const printed = o.card != null && s.cards[o.card]?.def; // a clone (707.2) is still its own card: show which card copies what
    const copy = printed && printed !== o.def && o.zone === 'battlefield' ? { is: def(printed)?.name, of: def(o.def)?.name }
      : o.token && o.by ? { token: true, of: def(o.def)?.name, by: def(o.by)?.name } : null; // token copies: of what, made by what (Helm of the Host, Loki)
    objs[id] = { ...o, ch: chars(s, o), ...(o.hidden && { real: chars(s, { ...o, ...o.hidden }) }), ...(copy && { copy }), ...(o.merged && { mergedNames: o.merged.map(x => def(x.def)?.name) }) }; // 702.140: the cards of a mutated permanent, top first
    if (o.card) cards[o.card] = s.cards[o.card];
  }
  for (const p of s.players) for (const c of p.commanders) cards[c] = s.cards[c]; // commanders are public (903.6); the rest of a deck is not
  return {
    seat,
    players: s.players.map(p => ({ ...p, library: p.library.length, hand: p.seat === seat ? [...p.hand] : p.hand.length,
      seen: [...p.library.slice(0, 1), ...(p.seat === seat ? [] : p.hand)].filter(id => peek.has(id)), // top of library, revealed hand cards
      settings: p.seat === seat ? p.settings : undefined })),
    battlefield: [...s.battlefield], phased: [...(s.phased || [])], stack: [...s.stack], exile: [...s.exile], command: [...s.command], // phased: 702.26b, shown apart
    objs, cards, turn: { ...s.turn }, combat: s.combat, log: s.log.slice(-100), over: s.over, winner: s.winner, dayNight: s.dayNight, // 732
    decision: d ? (mine ? { seat: d.seat, ask: d.ask, cancelable: d.cancelable && d.journal.seat === seat } : { seat: d.seat, kind: d.ask.kind }) : null,
    actions: seat != null ? legalActions(s, seat) : [],
    playFrom: seat != null ? playableFrom(s, seat) : {},
    mana: seat != null && s.turn.priority === seat && !d && !s.over ? manaSources(s, seat).map(m => ({ id: m.id, options: m.options })) : [], // 605.3a: tap for mana ahead
  };
}
