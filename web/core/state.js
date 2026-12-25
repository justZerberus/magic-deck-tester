// The game state: one plain JSON object shared by all players (docs/PLAN.md §2.1). Helpers to read it.
import { def } from './db.js';
import { emptyPool } from '../engine/mana.js';
import { key } from '../engine/deck.js';

export const STEPS = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'attackers', 'blockers', 'firststrike', 'damage', 'endcombat', 'main2', 'end', 'cleanup'];
export const PRIVATE_ZONES = ['library', 'hand', 'graveyard'];

/**
 * Settings a player can change at any time; stops: steps where auto-pass halts with an empty stack.
 * Bots above 'easy' also stop where they use instants: attackers and blockers (removal, tricks), an opponent's end step.
 */
export const STOP_STEPS = ['upkeep', 'draw', 'main1', 'begincombat', 'attackers', 'blockers', 'damage', 'endcombat', 'main2', 'end']; // steps with priority
export const defaultSettings = bot => ({
  fullControl: false,
  confirmPay: !bot,
  oppRespond: true, // false: in opponents' turns their spells and triggers don't stop you either (user wish); blocking is still asked
  // people stop in their own main phases only (one click on to combat, one on to the end step); more stops in the settings
  stops: !bot ? { own: ['main1', 'main2'], opp: [] } : bot === 'easy' ? { own: ['main1', 'main2'], opp: [] } : { own: ['main1', 'blockers', 'main2'], opp: ['attackers', 'blockers', 'end'] },
});

/**
 * New game. players: [{name, cards: [{name, qty}], commanders: [name], bot?: 'easy'|'medium'|'hard', dummy?: true}], seed: integer.
 * A dummy is a goldfish opponent (solo mode): no cards, no turns, always passes, never asked; it can be attacked and lose.
 * The game starts with the mulligan (game.js start()).
 */
export function createState({ players, seed = 1 }) {
  const s = {
    v: 1, rng: seed >>> 0, nextId: 1, ts: 1,
    players: [], battlefield: [], stack: [], exile: [], command: [],
    objs: {}, cards: {}, lki: {}, effects: [], pending: [], events: [], left: [], delayed: [],
    turn: { n: 0, active: 0, step: 'mulligan', priority: null, passes: 0 },
    combat: null, decision: null, log: [], over: false, winner: null,
  };
  players.forEach((p, seat) => {
    const pl = freshPlayer(seat, p);
    s.players.push(pl);
    const cmd = new Set((p.commanders || []).map(key));
    for (const e of p.cards) for (let i = 0; i < e.qty; i++) {
      const k = key(e.name), isCmd = cmd.has(k) && !pl.commanders.some(c => s.cards[c].def === k);
      const card = `c${Object.keys(s.cards).length + 1}`;
      s.cards[card] = { def: k, owner: seat, commander: isCmd, tax: 0 };
      const o = newObj(s, { card, def: k, owner: seat, ctrl: seat, zone: isCmd ? 'command' : 'library' });
      if (isCmd) { pl.commanders.push(card); s.command.push(o.id); } else pl.library.push(o.id); // 903.6
    }
    pl.startingDeck = pl.library.length + pl.commanders.length; // "cards in your starting deck" (Whtz)
  });
  return s;
}

/** A player as a game starts (103): also when it restarts (728). */
export const freshPlayer = (seat, p) => ({ seat, name: p.name, bot: p.bot || null, dummy: !!p.dummy, life: 40, poison: 0, lost: false, library: [], hand: [], graveyard: [],
  pool: emptyPool(), landsPlayed: 0, lastTurn: -1, cmdDamage: {}, drewEmpty: false, commanders: [], settings: defaultSettings(p.bot) });

/** fn(id) with a hypothetical object visible to Valid checks (a token about to be created, a spell as if cast), removed again after. */
export function probe(s, props, fn) {
  const id = '?probe';
  s.objs[id] = { ...props, id };
  try { return fn(id); } finally { delete s.objs[id]; }
}

export function newObj(s, props) {
  const o = { id: s.nextId++, ts: s.ts++, face: 0, ...props };
  s.objs[o.id] = o;
  return o;
}

export const zoneOf = (s, zone, seat) => (PRIVATE_ZONES.includes(zone) ? s.players[seat][zone] : s[zone]);
export const living = s => s.players.filter(p => !p.lost).map(p => p.seat);
/** What happened this turn (activations, resolutions); reset by beginTurn. */
export const thisTurn = s => (s.turn.record ||= { activated: [], resolved: {} });
/** Seats still in the game in turn order, starting with `from` (APNAP order from the active player, 101.4). */
export function apnap(s, from = s.turn.active) {
  const n = s.players.length, out = [];
  for (let i = 0; i < n; i++) { const seat = (from + i) % n; if (!s.players[seat].lost) out.push(seat); }
  return out;
}
export const nextSeat = (s, seat) => apnap(s, (seat + 1) % s.players.length)[0];
/** The next living player to the left (turn order, as Forge) or to the right. */
export const seatInDirection = (s, seat, dir) => { const n = s.players.length; for (let k = 1; k < n; k++) { const x = (seat + (dir === 'Right' ? -k : k) + n * n) % n; if (!s.players[x].lost) return x; } return seat; };
export const opponents = (s, seat) => living(s).filter(p => p !== seat);
export const log = (s, text) => { s.log.push(text); if (s.log.length > 300) s.log.splice(0, s.log.length - 300); };


/** Set by statics.js: the layer system (613). */
export const layers = { apply: null };

/** Characteristics of an object now (613): its face, counters and continuous effects in timestamp order. */
export function ch(s, o) {
  const d = def(o.def), f = d?.faces[o.face || 0];
  if (!f) return { name: o.def, types: [], subtypes: [], supertypes: [], colors: [], keywords: [], abilities: [], p: null, t: null, cost: null, cmc: 0 };
  const c = { name: f.name, types: [...f.types], subtypes: [...f.subtypes], supertypes: [...f.supertypes], colors: [...f.colors],
    keywords: [...f.keywords], p: f.p, t: f.t, loyalty: f.loyalty, cost: f.cost, cmc: f.cmc, face: f };
  // shortcut: "*" power/toughness count as 0 outside the battlefield; there the characteristic-defining static sets them (7a)
  if (o.prototype) Object.assign(c, o.prototype); // 718.3b
  if (c.keywords.includes('Devoid')) c.colors = []; // 702.114a
  if (typeof c.p === 'string') c.p = 0;
  if (typeof c.t === 'string') c.t = 0;
  if (o.face > 0 && d.mode === 'DoubleFaced') c.cmc = d.faces[0].cmc; // 712.6d
  if (o.face > 0 && d.mode === 'Flip') Object.assign(c, { cost: d.faces[0].cost, cmc: d.faces[0].cmc, colors: [...d.faces[0].colors] }); // 710.1c: color and mana cost don't change
  if (o.melded) c.cmc = d.faces[0].cmc + (def(s.cards[o.melded]?.def)?.faces[0].cmc || 0); // 713.5c
  if (o.zone === 'stack' && o.x) c.cmc += o.x * (c.cost || []).filter(y => y === 'X').length; // 202.3e: X on the stack
  if (o.bestowed) Object.assign(c, { types: [...c.types.filter(x => x !== 'Creature' && x !== 'Enchantment'), 'Enchantment'], subtypes: ['Aura'], keywords: [...c.keywords, 'Enchant:Creature'], p: null, t: null }); // 702.103b
  if (o.zone === 'battlefield' && o.counters?.LOYALTY != null) c.loyalty = o.counters.LOYALTY;
  return layers.apply ? layers.apply(s, o, c) : c; // also off the battlefield: statics with AffectedZone$, effects on cards in other zones
  return c;
}

export const is = (c, type) => c.types.includes(type);
/** Keyword check: hasKw(c, 'Flying'); prefix match for parametrised ones ('Protection', 'Ward'). */
/** Forge's "HIDDEN …" keywords are rules text without reminder; they match without the prefix. */
export const hasKw = (c, k) => c.keywords.some(x => { if (x.startsWith('HIDDEN ')) x = x.slice(7); return x === k || x.startsWith(k + ':') || x.startsWith(k + ' '); });
export const isCommander = (s, o) => !!(o.card && s.cards[o.card]?.commander);

/** Summoning sickness (302.6): not controlled continuously since its controller's most recent turn began. */
export const sick = (s, o) => o.since >= s.players[o.ctrl].lastTurn;

/** 724.5: who makes the decisions of this player now (the one controlling them during their turn, else they themselves); app.js routes by it. */
export const playerController = (s, seat) => {
  const t = s.turn, by = t?.controller ?? (t?.combatController != null && STEPS.indexOf(t.step) >= 4 && STEPS.indexOf(t.step) <= 9 ? t.combatController : null); // "during their next combat phase" (Secret of Bloodbending); shortcut: every combat phase of that turn
  return by != null && t.active === seat && !s.players[by]?.lost ? by : seat;
};
