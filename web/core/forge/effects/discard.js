// Discard (701.9).
import { effect, affectedPlayers, affectedObjects } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { discard, draw, addCounters, playerRef, createTokens, sacrifice } from '../../ops.js';
import { ask } from '../../ask.js';
import { int } from '../../rng.js';
import { ch, living } from '../../state.js';
import { hooks as zoneHooks } from '../../zones.js';

const cheapest = (s, ids, n) => [...ids].sort((a, b) => ch(s, s.objs[a]).cmc - ch(s, s.objs[b]).cmc).slice(0, n);

effect('Discard', ['Mandatory', 'Mode', 'NumCards', 'Defined', 'DiscardValid', 'RememberDiscarded', 'AnyNumber', 'Optional', 'UnlessType', 'RememberDiscardingPlayers', 'RevealNumber', 'DefinedCards', 'InstantSpeed'], (s, sa, p) => {
  const mode = p.Mode || 'TgtChoose';
  if (mode === 'Defined') { // "discard that card": the defined cards still in a hand
    const ids = defined(s, sa, p.DefinedCards || 'Self').filter(r => s.objs[r]?.zone === 'hand');
    if (ids.length && !(p.Optional && !p.ST /* ST$: Forge confirms the special action, activating it already did */ && !ask(s, { seat: s.objs[ids[0]].owner, kind: 'yesno', prompt: `${ids.length} Karte(n) abwerfen?`, default: false }))) for (const id of ids) { const o = discard(s, id); if (o && p.RememberDiscarded) sa.remembered.push(o.id); }
    return;
  }
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    let hand = s.players[seat].hand;
    if (p.RevealNumber) { const k = Math.min(amount(s, sa, p.RevealNumber), hand.length); hand = ask(s, { seat, kind: 'choose', prompt: `${k} Karte(n) aus der Hand offenlegen`, options: hand, min: k, max: k, default: cheapest(s, hand, k) }); } // "reveals three cards from their hand and you choose one of them"
    let ids = hand.filter(id => !p.DiscardValid || valid(s, id, p.DiscardValid, { ...sa, ctrl: seat }));
    const any = p.AnyNumber && p.NumCards == null; // "discard any number of cards" (Indominus Rex, 22 cards): up to all of them, none is the choice itself
    const n = mode === 'Hand' || any ? ids.length : Math.max(0, Math.min(amount(s, sa, p.NumCards ?? 1), ids.length)); // "keep X, discard the rest" (Breakthrough): never below 0
    if (p.Optional && ((!n && mode !== 'Hand') || (!any && !ask(s, { seat, kind: 'yesno', prompt: mode === 'Hand' ? 'Hand abwerfen?' : `${n} Karte(n) abwerfen?`, default: true })))) continue; // an empty hand may be "discarded" too (Forge)
    if (p.RememberDiscardingPlayers) sa.remembered.push(playerRef(seat)); // "each player who discarded their hand this way draws five"
    let pick;
    if (mode === 'Hand') pick = [...ids];
    else if (mode === 'Random') { pick = []; for (let i = 0; i < n; i++) pick.push(ids.splice(int(s, ids.length), 1)[0]); }
    else if (mode === 'RevealYouChoose' || mode === 'RevealDiscardAll') pick = mode === 'RevealDiscardAll' ? ids : ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Karte zum Abwerfen wählen', options: ids, min: n, max: n, reveal: hand, default: ids.slice(0, n) });
    else if (p.UnlessType && ids.some(id => valid(s, id, p.UnlessType, sa))) { // one card of that type or n cards
      const typed = ids.filter(id => valid(s, id, p.UnlessType, sa));
      pick = ask(s, { seat, kind: 'choose', prompt: `${n} Karten abwerfen oder eine Karte vom Typ ${p.UnlessType}`, options: ids, min: 1, max: n, default: cheapest(s, typed, 1),
        validate: v => (v.length === n || (v.length === 1 && typed.includes(v[0])) ? null : `${n} Karten oder eine Karte vom Typ ${p.UnlessType}`) });
    }
    else pick = ask(s, { seat, kind: 'choose', prompt: any ? 'Beliebig viele Karten abwerfen' : `${n} Karte(n) abwerfen`, options: ids, min: p.AnyNumber ? 0 : n, max: n, default: cheapest(s, ids, n) });
    for (const id of pick) { const o = discard(s, id); if (o && p.RememberDiscarded) sa.remembered.push(o.id); }
  }
});

/** 701.50: draw N, discard N; a +1/+1 counter for each nonland card discarded (if the conniver is still there). */
effect('Connive', ['Defined', 'ConniveNum'], (s, sa, p) => {
  const n = amount(s, sa, p.ConniveNum ?? 1);
  for (const id of affectedObjects(s, sa, p, 'Self')) {
    const o = s.objs[id];
    if (!o || zoneHooks.keywordAction?.(s, 'Connive', id)) continue; // 614.1 (Leader, Super-Genius)
    const seat = o.ctrl, hand = s.players[seat].hand;
    draw(s, seat, n);
    const k = Math.min(n, hand.length);
    const nonland = ids => ids.filter(x => !ch(s, s.objs[x]).types.includes('Land'));
    const pick = ask(s, { seat, kind: 'choose', prompt: `${k} Karte(n) abwerfen (Nichtländer: +1/+1-Marke)`, options: [...hand], min: k, max: k, default: cheapest(s, hand, k) });
    const counters = nonland(pick).length;
    for (const x of pick) discard(s, x);
    if (counters && s.objs[id]?.zone === 'battlefield') addCounters(s, id, 'P1P1', counters);
    s.events.push({ type: 'Connives', card: id, player: seat });
  }
});

/** Recruit: draw a card, then discard a card; if it was a nonland card, create a 1/1 white Human Soldier token. */
effect('Recruit', [], (s, sa) => {
  const hand = s.players[sa.ctrl].hand;
  draw(s, sa.ctrl, 1);
  if (!hand.length) return;
  const [x] = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Eine Karte abwerfen (Nichtland: 1/1-Mensch-Soldat)', options: [...hand], min: 1, max: 1, default: cheapest(s, hand, 1) });
  const land = ch(s, s.objs[x]).types.includes('Land');
  discard(s, x);
  if (!land) createTokens(s, [{ def: '@w_1_1_human_soldier', n: 1 }], sa.ctrl);
});

/** 701.48a learn; shortcut: no Lesson cards from outside the game (Commander has no sideboard here), only "discard a card, then draw a card". */
effect('Learn', [], (s, sa) => {
  const hand = s.players[sa.ctrl].hand;
  if (!hand.length) return;
  const [id] = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Lernen: eine Karte abwerfen, um eine zu ziehen?', options: [...hand], min: 0, max: 1, default: [] });
  if (id == null) return;
  discard(s, id);
  draw(s, sa.ctrl, 1);
});

// "each player chooses as many lands they control as the player who controls the fewest, then sacrifices the rest"; Zone$ Hand: discards (Balance, Restore Balance)
effect('Balance', ['Valid', 'Zone'], (s, sa, p) => {
  const hand = p.Zone === 'Hand', seats = living(s);
  const own = seat => (hand ? [...s.players[seat].hand] : s.battlefield.filter(id => s.objs[id].ctrl === seat && valid(s, id, p.Valid || 'Permanent', sa)));
  const keep = Math.min(...seats.map(seat => own(seat).length));
  const gone = seats.flatMap(seat => { const ids = own(seat), n = ids.length - keep; return n > 0 ? ask(s, { seat, kind: 'choose', prompt: hand ? `${n} Karte(n) abwerfen` : `${n} opfern`, options: ids, min: n, max: n, default: cheapest(s, ids, n) }) : []; });
  for (const id of gone) if (hand) discard(s, id); else sacrifice(s, id); // all at once, after every choice
});
