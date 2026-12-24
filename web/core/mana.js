// Mana abilities (605), mana pool and automatic payment. Uses web/engine/mana.js for paying from a pool.
import { pay, COLORS } from '../engine/mana.js';
import { ch, probe } from './state.js';
import { def } from './db.js';
import { parseCost } from './costs.js';
import { readOnly, cantActivate, tapSick } from './statics.js';
import { valid, defined, amount, conditionsHold, restriction } from './forge/eval.js';
import { runtime } from './forge/ability.js';
import { support } from './forge/registry.js';
import { hooks as zoneHooks } from './zones.js';
import { tapBonus, inPhases } from './triggers.js';

const BASIC = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** 903.4: a player's commander colour identity. */
export const identity = (s, seat) => [...new Set(s.players[seat].commanders.flatMap(c => def(s.cards[c].def)?.colorIdentity || []))];

/** Multisets of size n from colours ("Combo W B", Amount 2 -> WW, WB, BB). */
function combos(colors, n) {
  if (n === 0) return [[]];
  return colors.flatMap((c, i) => combos(colors.slice(i), n - 1).map(rest => [c, ...rest]));
}

/** Produced$ (+ Amount$) -> options, each a symbol list. "Any": n mana of one colour; "Combo …": any combination. */
export function produced(s, seat, p, chosen = null) {
  const amt = /^\d+$/.test(p.Amount || '') ? +p.Amount : 1;
  const v = (p.Produced || '').trim();
  const list = w => (w === 'Any' ? COLORS : w === 'ColorIdentity' ? identity(s, seat) : w.split(/\s+/));
  if (v === 'Chosen' || v === 'ChosenColor') { const c = chosen?.color; return c ? [Array(amt).fill(c)] : []; } // "add one mana of the chosen color"
  if (v === 'Special LastNotedType') { const c = chosen?.noted; return c ? [Array(amt).fill(c)] : []; } // Jeweled Amulet
  const each = /^\d+$/.test(p.Each || '') ? +p.Each : 1; // "add X {G} or X {W}" (Brigid, Doun's Mind)
  if (v.startsWith('Combo ')) return each ? combos(list(v.slice(6)), amt).map(o => o.flatMap(c => Array(each).fill(c))) : [];
  let opts;
  if (v === 'Any') opts = COLORS.map(c => [c]);
  else if (/^[WUBRGC](\s+[WUBRGC])*$/.test(v)) opts = [v.split(/\s+/)];
  else return null;
  return opts.map(o => Array.from({ length: amt }, () => o).flat());
}

/**
 * 106.7: "mana of any color/type that <these> could produce" (ReflectProperty$ Produce) or "of their colors" (Is): options, one symbol each.
 * Reflecting abilities of the other permanents are ignored, so two of them never ask each other (106.7: they produce nothing).
 */
export function reflected(s, o, p) {
  const sa = runtime(s, { src: o.id, ctrl: o.ctrl, def: o.def, face: o.face, ability: true, remembered: o.remembered });
  const v = (p.Valid || '').trim(), sac = v === 'Defined.Sacrificed' && parseCost(p.Cost).find(x => x.kind === 'Sac'); // Squandered Resources: what the land to be sacrificed could produce
  // shortcut: the mana is chosen before the land, from all lands that could be sacrificed, upgrade if a deck needs the pairing enforced
  const from = sac ? s.battlefield.filter(id => s.objs[id].ctrl === o.ctrl && valid(s, id, sac.valid, sa)) : v.startsWith('Defined.') ? defined(s, sa, v.slice(8)) : s.battlefield.filter(id => valid(s, id, v, sa));
  const objs = from.map(r => s.objs[r] || s.lki[r]).filter(Boolean);
  let cs;
  if (p.ReflectProperty === 'Is') cs = objs.flatMap(x => ch(s, x).colors);
  else if (p.ReflectProperty === 'Produce') cs = objs.filter(x => x.zone === 'battlefield').flatMap(x => manaAbilities(s, x, true).flatMap(a => a.opts.flat()));
  else return null;
  const n = amount(s, sa, p.Amount ?? 1);
  return [...new Set(cs)].filter(c => c !== 'C' || p.ColorOrType === 'Type').sort().map(c => Array(n).fill(c)); // colorless is a type, not a color (105.1)
}

/** Mana abilities of a permanent: [{key, params, cost, opts, pen}]. noReflect: without ManaReflected ones (106.7). */
export function manaAbilities(s, o, noReflect = false) {
  const c = ch(s, o), out = [];
  const lands = c.subtypes.filter(t => BASIC[t]);
  if (lands.length && !cantActivate(s, o.ctrl, o.id, { AB: 'Mana' })) out.push({ key: 'L', params: { AB: 'Mana', Cost: 'T' }, cost: parseCost('T'), opts: lands.map(t => [BASIC[t]]), pen: 0 }); // 305.6
  const abilities = [...(c.noAbilities ? [] : c.face.abilities.map((p, i) => [p, `A${i}`])), ...(c.grantedAbilities || []).map(g => [g.params, g.key])]; // 613.1f
  for (const [p, key] of abilities) {
    if ((p.AB !== 'Mana' && (p.AB !== 'ManaReflected' || noReflect)) || p.ValidTgts || cantActivate(s, o.ctrl, o.id, p)) continue;
    let opts;
    const num = k => (/^\d*$/.test(p[k] || '') ? p[k] : String(amount(s, runtime(s, { src: o.id, ctrl: o.ctrl, def: o.def, face: o.face, ability: true }), p[k])));
    try { opts = p.AB === 'Mana' ? produced(s, o.ctrl, { ...p, Amount: num('Amount'), Each: num('Each') }, o.chosen) : reflected(s, o, p); } catch { opts = null; } // an unsupported Valid$ or Amount$ ("UrzaAmount"): not offered
    if (!opts) continue;
    const cost = parseCost(p.Cost || '');
    const pen = (p.SubAbility ? 2 : 0) + (cost.some(x => x.kind === 'Sac') ? 5 : 0) + (cost.some(x => x.kind === 'mana') ? 1 : 0);
    out.push({ key, params: p, cost, opts, pen });
  }
  for (const a of out) if (a.cost.some(x => x.kind === 'T') && a.opts) a.opts = zoneHooks.producingMana?.(s, o, a.opts) ?? a.opts; // 106.12: tapped for mana (Nyxbloom Ancient)
  return out;
}

/** Can this ability be activated just by tapping (and maybe sacrificing itself / paying mana)? */
/** Costs automatic payment can use (605.3a): {T}, mana, sacrificing the source itself. Other mana abilities are activated by hand. */
export const simpleCost = cost => cost.every(x => x.kind === 'T' || x.kind === 'mana' || (x.kind === 'Sac' && x.self));

/**
 * 106.6: may mana with this restriction (Forge RestrictValid$, from source src) pay for ctx: {spell: id} or {src: id} (an ability)?
 * shortcut: restrictions other than "Spell…"/"Activated…" and the ones named below never allow spending.
 */
export function restrictionOk(s, seat, r, ctx) {
  if (!r.valid) return true; // only tagged (TriggersWhenSpent$, AddsCounters$ …): spendable on anything
  const sa = { ctrl: seat, src: r.src, svars: def(s.objs[r.src]?.def ?? s.lki[r.src]?.def)?.faces[0]?.svars || {} };
  return r.valid.split(',').some(v => {
    if (v.trim() === 'CantPayGenericCosts') return true; // capped by offered()
    if (v.trim() === 'nonSpell') return ctx.spell == null; // "can't be spent to cast spells" (Thran Turbine)
    if (v.trim() === 'CostContainsX') return !!ctx.x; // "spend this mana only on costs that contain {X}"
    if (v.trim() === 'CumulativeUpkeep') return ctx.special === 'CumulativeUpkeep'; // Snowfall, Adarkar Unicorn
    if (v.trim() === 'CantCastSpellFromHand') { const o = s.objs[ctx.spell]; return ctx.spell == null || (!!o && (o.zone === 'stack' ? o.from : o.zone) !== 'hand'); } // "can't be spent to cast spells from your hand" (Archaeomancer's Spade)
    if (v.trim() === 'CantCastNonArtifactSpells') return ctx.spell == null || restrictionOk(s, seat, { ...r, valid: 'Spell.Artifact' }, ctx); // Karn, Legacy Reforged: abilities or artifact spells
    const [head, ...rest] = v.trim().split('.'), what = ['Card', ...rest].join('.');
    if (head === 'Static') { const [kind, ...more] = rest.join('.').split('+'); return (kind === ctx.special || (ctx.special === 'isTurnFaceUp' && /^(MorphUp|ManifestUp)$/.test(kind))) && (!more.length || valid(s, ctx.id, ['Card', ...more].join('+'), sa)); } // special actions; shortcut: MorphUp/ManifestUp count as any turning face up, split them when a card needs it
    try {
      const o = s.objs[ctx.spell];
      if (head === 'Spell' && o && o.zone !== 'stack') return probe(s, { ...o, zone: 'stack', from: o.zone, ctrl: seat, ...(ctx.face != null && { face: ctx.face }) }, id => valid(s, id, what, sa)); // not cast yet: as it will be, with the face it is cast with (Fuzz 177: an MDFC's back face)
      if (head === 'Spell') return ctx.spell != null && valid(s, ctx.spell, what, sa);
      if (head === 'Activated') return ctx.spell == null && ctx.src != null && valid(s, ctx.src, what, sa);
    } catch { /* unsupported property: not allowed */ }
    return false;
  });
}

support('valid:CantPayGenericCosts', 'valid:CantCastSpellFromHand', 'valid:CantCastNonArtifactSpells', 'valid:CostContainsX', 'valid:nonSpell');

/** "Spend only mana produced by creatures to cast this spell" (Myr Superion; Hogaak: no mana at all): which sources may pay for ctx.spell, or null. */
export function onlyFrom(s, seat, ctx) {
  const o = ctx?.spell != null && s.objs[ctx.spell], st = o && def(o.def)?.faces[ctx.face ?? o.face ?? 0]?.statics.find(x => x.Mode === 'ManaRestriction');
  if (!st) return null;
  const sa = { ctrl: seat, src: o.id, svars: {} };
  return id => { try { return valid(s, id, st.ValidSource, sa) !== (st.InvertValidSource === 'True'); } catch { return false; } };
}
support('static:ManaRestriction', 'static:ManaRestriction.ValidSource', 'static:ManaRestriction.InvertValidSource');

/** Restricted mana that may pay for ctx; "can't be spent to pay generic mana costs" (Jegantha): at most the cost's symbols of that color. */
function offered(s, seat, ctx) {
  const used = {}, only = onlyFrom(s, seat, ctx);
  return ctx ? (s.players[seat].restricted || []).filter(r => (!only || only(r.src)) && restrictionOk(s, seat, r, ctx) && (!/CantPayGenericCosts/.test(r.valid || '') || (used[r.c] = (used[r.c] || 0) + 1) <= (ctx.colored?.[r.c] || 0))) : [];
}

/** Pool usable for ctx: free mana plus restricted mana that may pay for it. */
export function poolFor(s, seat, ctx, fresh = false) { // fresh: the free pool holds only mana just made from allowed sources (payMana)
  const pool = { ...s.players[seat].pool };
  if (!fresh && onlyFrom(s, seat, ctx)) for (const c of Object.keys(pool)) pool[c] = 0; // shortcut: floating mana doesn't know its source, so it can't pay such a spell
  for (const r of offered(s, seat, ctx)) pool[r.c]++;
  return pool;
}

/** After paying from poolFor(…): keep `after`, spending restricted mana first. Returns the restricted mana spent. */
export function settlePool(s, seat, ctx, after) {
  const p = s.players[seat], had = p.restricted || [], use = offered(s, seat, ctx), left = {}, pool = {};
  for (const c of Object.keys(after)) { pool[c] = Math.min(after[c], p.pool[c] ?? 0); left[c] = after[c] - pool[c]; }
  p.restricted = had.filter(r => !use.includes(r) || left[r.c]-- > 0);
  p.pool = pool;
  return had.filter(r => !p.restricted.includes(r));
}

/**
 * Untapped permanents of `seat` usable for automatic payment: [{id, options, pen, abil: [ability index per option], costs}].
 * except: ids that the payment itself taps or sacrifices; ctx: what is paid for (restricted mana abilities only if they may pay for it).
 */
/** 602.5b: may this mana ability be activated now ("only if you control a Swamp", "only during an opponent's turn", "only once each turn")? */
const activeNow = (s, o, p, key) => (!p.ActivationLimit || (o.turnAb?.[key] || 0) < +p.ActivationLimit) && (!p.PlayerTurn || s.turn.active === o.ctrl)
  && (!p.ActivationPhases || inPhases(s.turn.step, p.ActivationPhases))
  && (!(p.IsPresent || p.CheckSVar || p.Activation || p.OpponentTurn) || conditionsHold(s, runtime(s, { src: o.id, ctrl: o.ctrl, def: o.def, face: o.face, ability: true }), restriction(p)));
export const manaSources = (s, seat, except = [], ctx = null) => readOnly(s, () => sourcesOf(s, seat, except, ctx));
function sourcesOf(s, seat, except, ctx) {
  const out = [], bonus = tapBonus(s, seat), only = onlyFrom(s, seat, ctx);
  for (const id of s.battlefield) {
    const o = s.objs[id];
    if (o.ctrl !== seat || o.tapped || except.includes(id) || only && !only(id)) continue;
    if (tapSick(s, o)) continue; // 302.6
    const utility = (def(o.def)?.faces[o.face || 0]?.abilities || []).filter(p => p.AB && p.AB !== 'Mana').length; // keep utility lands (War Room) for their other abilities
    const src = { id, options: [], own: [], pen: [], abil: [], costs: [], utility }; // own: what the ability itself makes (options add the bonus below)
    for (const a of manaAbilities(s, o)) {
      if (!activeNow(s, o, a.params, a.key)) continue;
      if (!a.cost.some(x => x.kind === 'T') || !simpleCost(a.cost) || a.params.InstantSpeed) continue; // "activate only as an instant": not while paying (Lion's Eye Diamond)
      if (a.params.RestrictValid && ctx && !restrictionOk(s, seat, { valid: a.params.RestrictValid, src: id }, ctx)) continue;
      if (/CantPayGenericCosts/.test(a.params.RestrictValid || '')) continue; // shortcut: not used by automatic payment (it can't keep it off generic costs), tap it by hand first
      const mana = a.cost.filter(x => x.kind === 'mana').flatMap(x => x.syms);
      for (let opt of a.opts) {
        src.own.push(opt);
        // 605.1b: "whenever … is tapped for mana, add …" (Utopia Sprawl); only a bonus without a choice (one option) is planned
        for (const { p, chosen } of bonus(id, opt)) { const b = /^\d*$/.test(p.Amount || '') && produced(s, seat, p, chosen); if (b?.length === 1) opt = [...opt, ...b[0]]; }
        src.options.push(opt); src.pen.push(a.pen); src.abil.push(a.key); src.costs.push(mana); }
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
export function plan(pool, cost, sources) { return planWith(pool, cost, sources, false) ?? planWith(pool, cost, sources, true); } // mana for Phyrexian symbols if the sources allow it, else life
function planWith(pool, cost, sources, phyLife) {
  let p = { ...pool };
  const out = [], used = new Set();
  for (;;) {
    const r = pay(p, cost, 0, phyLife);
    if (r.ok) return out;
    const cands = [];
    for (const s of sources) {
      if (used.has(s.id)) continue;
      const mine = [];
      s.options.forEach((o, i) => {
        if (!fits(o, r.need)) return;
        if (s.costs[i].length && (o.length <= s.costs[i].length && r.need === 'generic' || !pay(p, s.costs[i], 0).ok)) return;
        mine.push({ s, i, n: o.length - s.costs[i].length, pen: s.pen[i] + s.costs[i].length, colors: new Set(s.options.flat()).size, utility: s.utility || 0 });
      });
      const most = Math.max(0, ...mine.map(c => c.n)); // generic: a source's most productive option ({C}{C} rather than one colored mana, Elementalist's Palette)
      cands.push(...(r.need === 'generic' ? mine.filter(c => c.n === most) : mine));
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.pen - b.pen || a.colors - b.colors || a.utility - b.utility);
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
export function maxX(pool, cost, sources, color = null) { // color: "spend only black mana on X" (XColor$)
  const xs = cost.filter(c => c === 'X').length;
  if (!xs) return 0;
  const free = Object.values(pool).reduce((a, b) => a + b, 0) + sources.reduce((n, s) => n + Math.max(0, ...s.options.map((o, i) => o.length - s.costs[i].length)), 0);
  for (let x = Math.floor(free / xs); x > 0; x--) if (plan(pool, withX(cost, x, color), sources)) return x;
  return 0;
}

export const withX = (cost, x, color = null) => cost.flatMap(c => (c !== 'X' ? [c] : color ? Array(x).fill(color) : x ? [String(x)] : []));
export { pay };
