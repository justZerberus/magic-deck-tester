// Primitive game actions used by rules and card effects (701 keyword actions, 120 damage, 119 life).
import { ch, hasKw, is, newObj, isCommander, log } from './state.js';
import { move, obj, entryCounters, hooks as zoneHooks } from './zones.js';
import { shuffle as rngShuffle } from './rng.js';

const P = seat => `p${seat}`;
export const isPlayerRef = r => typeof r === 'string' && r[0] === 'p';
export const seatOf = r => +r.slice(1);
export { P as playerRef };

export function draw(s, seat, n = 1) {
  const p = s.players[seat];
  for (let i = 0; i < n; i++) {
    if (!p.library.length) { p.drewEmpty = true; continue; } // 704.5b
    const c = move(s, p.library[0], 'hand');
    if (c) s.events.push({ type: 'Drawn', card: c.id, player: seat, number: (p.drawn = (p.drawn || 0) + 1) });
  }
}

export function shuffleLibrary(s, seat) { rngShuffle(s, s.players[seat].library); }

export function gainLife(s, seat, n) {
  if (n <= 0 || s.players[seat].lost) return 0;
  s.players[seat].life += n;
  s.players[seat].gained = (s.players[seat].gained || 0) + n;
  s.events.push({ type: 'LifeGained', player: seat, amount: n });
  log(s, `${s.players[seat].name} erhält ${n} Leben`);
  return n;
}

export function loseLife(s, seat, n) {
  if (n <= 0 || s.players[seat].lost) return 0;
  s.players[seat].life -= n;
  s.events.push({ type: 'LifeLost', player: seat, amount: n });
  log(s, `${s.players[seat].name} verliert ${n} Leben`);
  return n;
}

/**
 * 120.3: damage from source (object id or LKI) to a player or permanent. combat: combat damage (510).
 * Returns the damage dealt.
 */
export function dealDamage(s, srcId, target, n, combat = false) {
  if (n <= 0) return 0;
  const src = obj(s, srcId);
  if (!src) return 0;
  const sc = s.objs[srcId] ? ch(s, src) : src;
  if (isPlayerRef(target)) {
    const p = s.players[seatOf(target)];
    if (p.lost) return 0; // 800.4e
    if (hasKw(sc, 'Infect')) p.poison += n; // 120.3b, 702.90b
    else { p.life -= n; s.events.push({ type: 'LifeLost', player: p.seat, amount: n }); } // 120.3a
    if (combat && src.card && s.cards[src.card]?.commander) p.cmdDamage[src.card] = (p.cmdDamage[src.card] || 0) + n; // 903.10a
    log(s, `${sc.name} fügt ${p.name} ${n} Schaden zu`);
  } else {
    const t = s.objs[target];
    if (!t || t.zone !== 'battlefield') return 0;
    const tc = ch(s, t);
    if (protectedFrom(s, tc, sc)) return 0; // 702.16e: damage is prevented
    if (is(tc, 'Creature')) { // 120.3d–e, 702.90c infect / 702.80c wither: -1/-1 counters instead
      if (hasKw(sc, 'Infect') || hasKw(sc, 'Wither')) addCounters(s, t.id, 'M1M1', n); else t.damage = (t.damage || 0) + n;
      if (hasKw(sc, 'Deathtouch')) t.deathtouched = true; // 704.5h
    }
    if (is(tc, 'Planeswalker')) t.counters.LOYALTY = Math.max(0, (t.counters.LOYALTY || 0) - n); // 120.3c
    if (is(tc, 'Battle')) t.counters.DEFENSE = Math.max(0, (t.counters.DEFENSE || 0) - n); // 120.3h
    log(s, `${sc.name} fügt ${tc.name} ${n} Schaden zu`);
  }
  s.events.push({ type: 'DamageDone', source: srcId, target, amount: n, combat });
  if (hasKw(sc, 'Lifelink')) gainLife(s, src.ctrl, n); // 702.15b
  return n;
}

/** 702.16: protection from a quality of the source ("Protection from red", Forge "Protection:Artifact", "Protection:Card.MultiColor"). */
export function protectedFrom(s, tc, sc) {
  const COLOR = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
  const has = w => [...(sc.types || []), ...(sc.subtypes || []), ...(sc.supertypes || [])].includes(w);
  for (const k of tc.keywords) {
    let m = k.match(/^Protection from (.+)$/i);
    if (m) {
      const q = m[1].toLowerCase();
      if (q === 'everything') return true;
      if (q === 'all colors' || q === 'each color') { if (sc.colors?.length) return true; continue; }
      if (COLOR[q] && sc.colors?.includes(COLOR[q])) return true;
      if (has(q[0].toUpperCase() + q.slice(1).replace(/s$/, ''))) return true;
      continue;
    }
    m = k.match(/^Protection:([^:]+)/);
    if (!m) continue;
    for (const alt of m[1].split(',')) {
      const [head, ...props] = alt.split(/[.+]/);
      if (!['Card', 'Spell', 'Permanent'].includes(head) && !has(head)) continue;
      const ok = props.every(p => (p === 'MultiColor' ? sc.colors?.length > 1 : p === 'MonoColor' ? sc.colors?.length === 1
        : p === 'nonColorless' ? sc.colors?.length > 0 : COLOR[p.toLowerCase()] ? sc.colors?.includes(COLOR[p.toLowerCase()]) : false));
      if (ok) return true;
    }
  }
  return false;
}

/** 701.8: destroy (indestructible 702.12b; regeneration with M4). Returns the new object (graveyard) or null. */
export function destroy(s, id) {
  const o = s.objs[id];
  if (!o || o.zone !== 'battlefield') return null;
  if (hasKw(ch(s, o), 'Indestructible')) return null;
  const n = move(s, id, 'graveyard');
  s.events.push({ type: 'Destroyed', id: n?.id, old: id });
  return n;
}

/** 701.21: sacrifice (only your own permanents; ignores indestructible). */
export function sacrifice(s, id) {
  const o = s.objs[id];
  if (!o || o.zone !== 'battlefield') return null;
  const n = move(s, id, 'graveyard');
  s.events.push({ type: 'Sacrificed', id: n?.id, old: id, player: o.ctrl });
  return n;
}

export function discard(s, id) { // 701.9
  const o = s.objs[id];
  const n = move(s, id, 'graveyard');
  if (n) s.events.push({ type: 'Discarded', id: n.id, player: o.owner });
  return n;
}

export function mill(s, seat, n) {
  const out = [];
  for (let i = 0; i < n && s.players[seat].library.length; i++) out.push(move(s, s.players[seat].library[0], 'graveyard'));
  return out;
}

/** 111: create a token from a definition key ("@w_1_1_soldier") under `ctrl`. */
export function createToken(s, defKey, ctrl, opts = {}) {
  if (s.players[ctrl].lost) return null; // 800.4b
  const o = newObj(s, { card: null, def: defKey, owner: ctrl, ctrl, zone: 'battlefield', token: true,
    tapped: !!opts.tapped, since: s.turn.n, damage: 0, counters: {} });
  o.counters = entryCounters(s, o);
  zoneHooks.entering?.(s, o, null); // 614.12
  s.battlefield.push(o.id);
  s.events.push({ type: 'ChangesZone', id: o.id, old: null, origin: null, destination: 'battlefield' }, { type: 'TokenCreated', card: o.id });
  return o;
}

/** 701.3: attach an Aura/Equipment to an object (moving it from where it was attached). */
export function attach(s, id, to) {
  const o = s.objs[id];
  if (!o || o.attachedTo === to) return;
  if (o.attachedTo != null) s.events.push({ type: 'Unattached', attachment: id, object: o.attachedTo });
  o.attachedTo = to;
  s.events.push({ type: 'Attached', attachment: id, object: to });
}

export function addCounters(s, id, kind, n) {
  const o = s.objs[id];
  if (!o || n <= 0) return;
  o.counters ||= {};
  o.counters[kind] = (o.counters[kind] || 0) + n;
  s.events.push({ type: 'CounterAdded', card: id, kind, amount: n });
}

/** 701.6: counter a spell or ability on the stack. */
export function counter(s, id, cause = null, to = 'graveyard') {
  const o = s.objs[id];
  if (!o || o.zone !== 'stack') return null;
  if (o.ability) { s.stack.splice(s.stack.indexOf(id), 1); delete s.objs[id]; return null; }
  const n = move(s, id, to);
  s.events.push({ type: 'Countered', id: n?.id, old: id, cause });
  return n;
}

export const commanderCard = (s, o) => isCommander(s, o) ? o.card : null;
