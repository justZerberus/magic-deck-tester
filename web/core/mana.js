// Mana abilities (605), mana pool and automatic payment. Uses web/engine/mana.js for paying from a pool.
import { pay, COLORS } from '../engine/mana.js';
import { ch, is, sick, hasKw } from './state.js';
import { def } from './db.js';
import { parseCost } from './costs.js';
import { readOnly } from './statics.js';

const BASIC = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** 903.4: a player's commander colour identity. */
export const identity = (s, seat) => [...new Set(s.players[seat].commanders.flatMap(c => def(s.cards[c].def)?.colorIdentity || []))];

/** Multisets of size n from colours ("Combo W B", Amount 2 -> WW, WB, BB). */
function combos(colors, n) {
  if (n === 0) return [[]];
  return colors.flatMap((c, i) => combos(colors.slice(i), n - 1).map(rest => [c, ...rest]));
}

/** Produced$ (+ Amount$) -> options, each a symbol list. "Any": n mana of one colour; "Combo …": any combination. */
export function produced(s, seat, p) {
  const amt = /^\d+$/.test(p.Amount || '') ? +p.Amount : 1;
  const v = (p.Produced || '').trim();
  const list = w => (w === 'Any' ? COLORS : w === 'ColorIdentity' ? identity(s, seat) : w.split(/\s+/));
  if (v.startsWith('Combo ')) return combos(list(v.slice(6)), amt);
  let opts;
  if (v === 'Any') opts = COLORS.map(c => [c]);
  else if (/^[WUBRGC](\s+[WUBRGC])*$/.test(v)) opts = [v.split(/\s+/)];
  else return null;
  return opts.map(o => Array.from({ length: amt }, () => o).flat());
}

/** Mana abilities of a permanent: [{key, params, cost, opts, pen}]. */
export function manaAbilities(s, o) {
  const c = ch(s, o), out = [];
  const lands = c.subtypes.filter(t => BASIC[t]);
  if (lands.length) out.push({ key: 'L', params: { AB: 'Mana', Cost: 'T' }, cost: parseCost('T'), opts: lands.map(t => [BASIC[t]]), pen: 0 }); // 305.6
  const abilities = [...(c.noAbilities ? [] : c.face.abilities.map((p, i) => [p, `A${i}`])), ...(c.grantedAbilities || []).map(g => [g.params, g.key])]; // 613.1f
  for (const [p, key] of abilities) {
    if (p.AB !== 'Mana' || p.ValidTgts) continue;
    const opts = produced(s, o.ctrl, p);
    if (!opts) continue;
    const cost = parseCost(p.Cost || '');
    const pen = (p.SubAbility ? 2 : 0) + (cost.some(x => x.kind === 'Sac') ? 5 : 0) + (cost.some(x => x.kind === 'mana') ? 1 : 0);
    out.push({ key, params: p, cost, opts, pen });
  }
  return out;
}

/** Can this ability be activated just by tapping (and maybe sacrificing itself / paying mana)? */
const simpleCost = cost => cost.every(x => x.kind === 'T' || x.kind === 'mana' || (x.kind === 'Sac' && x.self));

/**
 * Untapped permanents of `seat` usable for automatic payment: [{id, options, pen, abil: [ability index per option], costs}].
 * except: ids that the payment itself taps or sacrifices.
 */
export const manaSources = (s, seat, except = []) => readOnly(s, () => sourcesOf(s, seat, except));
function sourcesOf(s, seat, except) {
  const out = [];
  for (const id of s.battlefield) {
    const o = s.objs[id];
    if (o.ctrl !== seat || o.tapped || except.includes(id)) continue;
    if (is(ch(s, o), 'Creature') && sick(s, o) && !hasKw(ch(s, o), 'Haste')) continue; // 302.6
    const src = { id, options: [], pen: [], abil: [], costs: [] };
    for (const a of manaAbilities(s, o)) {
      if (!a.cost.some(x => x.kind === 'T') || !simpleCost(a.cost)) continue;
      const mana = a.cost.filter(x => x.kind === 'mana').flatMap(x => x.syms);
      for (const opt of a.opts) { src.options.push(opt); src.pen.push(a.pen); src.abil.push(a.key); src.costs.push(mana); }
    }
    if (src.options.length) out.push(src);
  }
  return out;
}

const fits = (opt, need) => (need === 'generic' ? opt.length > 0 : need.split('/').some(c => opt.includes(c)));

/**
 * Sources to tap so that pool + their mana pays `cost` (symbols, X already resolved as numbers): [{id, opt}] or null.
 * A source that costs mana itself (Signets, filter lands) pays that cost from the mana chosen before it (605.3a),
 * so sources are activated in the order of the plan.
 * shortcut: greedy (cheapest penalty, fewest colours first); misses exotic solutions; the player can tap by hand.
 */
export function plan(pool, cost, sources) {
  let p = { ...pool };
  const out = [], used = new Set();
  for (;;) {
    const r = pay(p, cost, 0);
    if (r.ok) return out;
    const cands = [];
    for (const s of sources) {
      if (used.has(s.id)) continue;
      s.options.forEach((o, i) => {
        if (!fits(o, r.need)) return;
        if (s.costs[i].length && (o.length <= s.costs[i].length && r.need === 'generic' || !pay(p, s.costs[i], 0).ok)) return;
        cands.push({ s, i, pen: s.pen[i] + s.costs[i].length, colors: new Set(s.options.flat()).size });
      });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.pen - b.pen || a.colors - b.colors);
    const { s, i } = cands[0];
    used.add(s.id);
    out.push({ id: s.id, opt: i });
    if (s.costs[i].length) p = pay(p, s.costs[i], 0).pool;
    for (const c of s.options[i]) p[c]++;
  }
}

/** Run a plan on a copy of the pool (free sources first, then those that cost mana): the pool afterwards, or null. */
export function simulate(pool, steps, sources) {
  let p = { ...pool };
  for (const { src, opt } of orderPlan(steps, sources)) {
    if (src.costs[opt].length) { const r = pay(p, src.costs[opt], 0); if (!r.ok) return null; p = r.pool; }
    for (const c of src.options[opt]) p[c]++;
  }
  return p;
}

export function orderPlan(steps, sources) {
  return steps.map(({ id, opt }) => ({ src: sources.find(x => String(x.id) === String(id)), opt }))
    .sort((a, b) => a.src.costs[a.opt].length - b.src.costs[b.opt].length);
}

/** Largest X for which `cost` (with X symbols) can be paid from pool + sources. */
export function maxX(pool, cost, sources) {
  const xs = cost.filter(c => c === 'X').length;
  if (!xs) return 0;
  const free = Object.values(pool).reduce((a, b) => a + b, 0) + sources.reduce((n, s) => n + Math.max(0, ...s.options.map((o, i) => o.length - s.costs[i].length)), 0);
  for (let x = Math.floor(free / xs); x > 0; x--) if (plan(pool, cost.flatMap(c => (c === 'X' ? [String(x)] : [c])), sources)) return x;
  return 0;
}

export const withX = (cost, x) => cost.flatMap(c => (c === 'X' ? (x ? [String(x)] : []) : [c]));
export { pay };
