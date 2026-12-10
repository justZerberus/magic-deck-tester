// Mana costs, the mana pool and paying costs from it.
export const COLORS = ['W', 'U', 'B', 'R', 'G'];
export const emptyPool = () => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

/** "{2}{G}{W/U}" -> ['2','G','W/U'] */
export const parseCost = (str = '') => [...str.matchAll(/\{([^}]+)\}/g)].map(m => m[1].toUpperCase());

export const hasX = cost => cost.includes('X');

/**
 * Pay `cost` (symbol list) from `pool`. Returns {ok, pool, life} or {ok:false, need}
 * where need is the first symbol that could not be paid ('W', 'C', 'W/U', 'generic').
 * Phyrexian symbols use mana the generic part doesn't need, else 2 life (phyLife false: mana only).
 */
export function pay(pool, cost, x = 0, phyLife = true) {
  const p = { ...pool };
  let generic = 0, life = 0;
  const hybrid = [];
  for (const s of cost) {
    if (/^\d+$/.test(s)) generic += +s;
    else if (s === 'X') generic += x;
    else if (s === 'S') generic += 1; // shortcut: snow mana is treated as generic
    else if (p[s] !== undefined) { if (p[s] > 0) p[s]--; else return { ok: false, need: s }; }
    else hybrid.push(s);
  }
  hybrid.sort((a, b) => a.endsWith('/P') - b.endsWith('/P')); // Phyrexian last: it knows what the generic part still needs
  for (const h of hybrid) {
    const parts = h.split('/');
    if (parts.at(-1) === 'P') {
      const c = parts.slice(0, -1).find(c => p[c] > 0), spare = Object.values(p).reduce((a, b) => a + b, 0) > generic;
      if (c && (spare || !phyLife)) p[c]--; else if (phyLife) life += 2; else return { ok: false, need: h };
    } else if (/^\d+$/.test(parts[0])) {
      if (p[parts[1]] > 0) p[parts[1]]--; else generic += +parts[0];
    } else {
      const c = parts.filter(c => p[c] > 0).sort((a, b) => p[b] - p[a])[0];
      if (!c) return { ok: false, need: h };
      p[c]--;
    }
  }
  for (; generic > 0; generic--) {
    const c = p.C > 0 ? 'C' : COLORS.filter(c => p[c] > 0).sort((a, b) => p[b] - p[a])[0];
    if (!c) return { ok: false, need: 'generic' };
    p[c]--;
  }
  return { ok: true, pool: p, life };
}

const fits = (opt, need) =>
  need === 'generic' ? opt.length > 0 : need.split('/').some(c => opt.includes(c));

/**
 * Pick untapped mana sources so that pool + their mana pays `cost`.
 * sources: [{id, options: [[symbols]], pen: [penalty per option]}] -> [{id, opt}] or null.
 * shortcut: greedy (fewest-colour sources first), can miss exotic solutions; the player can still tap by hand.
 */
export function autoTapPlan(pool, cost, x, sources) {
  const p = { ...pool }, plan = [], used = new Set();
  for (;;) {
    const r = pay(p, cost, x);
    if (r.ok) return plan;
    const cands = [];
    for (const s of sources) {
      if (used.has(s.id)) continue;
      let opt = -1;
      s.options.forEach((o, i) => { if (fits(o, r.need) && (opt < 0 || (s.pen?.[i] || 0) < (s.pen?.[opt] || 0))) opt = i; });
      if (opt >= 0) cands.push({ s, opt, pen: s.pen?.[opt] || 0, colors: new Set(s.options.flat()).size });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.pen - b.pen || a.colors - b.colors);
    const { s, opt } = cands[0];
    used.add(s.id);
    plan.push({ id: s.id, opt });
    for (const c of s.options[opt]) p[c]++;
  }
}

/** Text after "Add " -> list of options (each a symbol list), or null if not a fixed amount. */
export function parseAdd(text, identity = COLORS) {
  const t = text.trim().replace(/\.$/, '');
  if (/^(\{[WUBRGC]\})+$/i.test(t)) return [parseCost(t)];
  if (/^(\{[WUBRGC]\})+((, | or |, or )(\{[WUBRGC]\})+)+$/i.test(t)) return t.split(/,? or |, /).map(parseCost);
  if (/^one mana of any color in your commander's color identity$/i.test(t)) return identity.map(c => [c]);
  if (/^one mana of any (color|type that a land you control could produce)$/i.test(t)) return COLORS.map(c => [c]);
  const m = t.match(/^(two|three) mana of any one color$/i);
  if (m) return COLORS.map(c => Array(m[1].toLowerCase() === 'two' ? 2 : 3).fill(c));
  return null;
}

/** Colours of a mana cost string ("{1}{R/G}" -> ['R','G']). */
export const colorsIn = (cost = '') => COLORS.filter(c => cost.includes(c));

/** Raise (d > 0) or lower (d < 0) the generic part of a cost; it never drops below 0 (601.2f). */
export function addGeneric(cost, d) {
  const g = cost.filter(c => /^\d+$/.test(c)).reduce((n, c) => n + +c, 0) + d;
  return [...(g > 0 ? [String(g)] : []), ...cost.filter(c => !/^\d+$/.test(c))];
}
