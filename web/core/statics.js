// Static abilities (604) and the layer system (613): Forge S: lines and continuous effects from resolved abilities.
// ch() in state.js calls applyLayers for objects on the battlefield.
import { layers } from './state.js';
import { def } from './db.js';
import { amount, valid, defined, conditionsHold } from './forge/eval.js';
import { runtime } from './forge/ability.js';
import { support } from './forge/registry.js';

const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
const SUPERTYPES = ['Basic', 'Legendary', 'Snow', 'World'];
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const COLOR = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
const words = v => String(v).split(/\s*&\s*|\s*,\s*/).filter(Boolean);

/** Evaluate the layer parameters of a static or effect into a modification {AddPower: 2, AddKeyword: […] …}. */
export function modOf(s, sa, p) {
  const m = {};
  for (const k of ['AddPower', 'AddToughness', 'SetPower', 'SetToughness']) if (p[k] != null) m[k] = amount(s, sa, p[k]);
  for (const k of ['AddKeyword', 'RemoveKeyword']) if (p[k]) m[k] = p[k].split(/\s*&\s*/);
  if (p.AddType) m.AddType = words(p.AddType);
  for (const k of ['SetColor', 'AddColor']) if (p[k]) m[k] = words(p[k]).flatMap(c => (c === 'All' ? Object.values(COLOR) : COLOR[c] ? [COLOR[c]] : []));
  for (const k of ['RemoveCardTypes', 'RemoveCreatureTypes', 'RemoveSubTypes', 'RemoveLandTypes', 'RemoveAllAbilities', 'CharacteristicDefining'])
    if (p[k] === 'True') m[k] = true;
  return m;
}

/** 613.1: apply modifications (each {ts, mod}) layer by layer, in timestamp order within a layer (613.7). */
// shortcut: no dependencies (613.8) and no copy (1) or control (2) layers here, add them with Clone/GainControl statics
export function applyMods(c, mods, counters) {
  mods.sort((a, b) => a.ts - b.ts);
  for (const { mod: m } of mods) { // layer 4: type
    if (m.RemoveCardTypes) c.types = [];
    if (m.RemoveCreatureTypes || m.RemoveSubTypes) c.subtypes = [];
    if (m.RemoveLandTypes) c.subtypes = c.subtypes.filter(t => !BASIC_TYPES.includes(t));
    for (const w of m.AddType || []) {
      if (w === 'AllBasicLandType') c.subtypes.push(...BASIC_TYPES.filter(t => !c.subtypes.includes(t)));
      else if (CARD_TYPES.includes(w)) { if (!c.types.includes(w)) c.types.push(w); }
      else if (SUPERTYPES.includes(w)) { if (!c.supertypes.includes(w)) c.supertypes.push(w); }
      else if (!c.subtypes.includes(w)) c.subtypes.push(w);
    }
  }
  for (const { mod: m } of mods) { // layer 5: color
    if (m.SetColor) c.colors = [...m.SetColor];
    for (const x of m.AddColor || []) if (!c.colors.includes(x)) c.colors.push(x);
  }
  for (const { mod: m } of mods) { // layer 6: abilities
    if (m.RemoveAllAbilities) { c.keywords = []; c.noAbilities = true; }
    if (m.RemoveKeyword) c.keywords = c.keywords.filter(k => !m.RemoveKeyword.includes(k));
    if (m.AddKeyword) c.keywords.push(...m.AddKeyword);
  }
  for (const pass of [true, false]) for (const { mod: m } of mods) { // 7a characteristic-defining, then 7b set
    if (!!m.CharacteristicDefining !== pass) continue;
    if (m.SetPower != null) c.p = m.SetPower;
    if (m.SetToughness != null) c.t = m.SetToughness;
  }
  const n = (counters?.P1P1 || 0) - (counters?.M1M1 || 0); // 7c: counters and modifications
  if (c.p != null) c.p += n;
  if (c.t != null) c.t += n;
  for (const { mod: m } of mods) {
    if (m.AddPower && c.p != null) c.p += m.AddPower;
    if (m.AddToughness && c.t != null) c.t += m.AddToughness;
  }
  return c;
}

// shortcut: statics are recomputed on every ch() call (about 5x slower games); cache per read-only query when bots need speed (M5)
// While statics are being evaluated, ch() answers without statics (their conditions and affected sets read the
// unmodified objects). shortcut: wrong only when one static's affected set depends on another static (613.8), rare.
let busy = 0;

/** Static abilities of a mode that apply now: [{src, st, sa}]. Sources: permanents, objects in the command zone. */
export function activeStatics(s, mode) {
  busy++;
  try {
    const out = [];
    for (const id of [...s.battlefield, ...s.command]) {
      const o = s.objs[id], f = def(o.def)?.faces[o.face || 0];
      for (const st of f?.statics || []) {
        if (st.Mode !== mode) continue;
        const zone = st.EffectZone || 'Battlefield';
        if (o.zone === 'command' ? !['Command', 'All'].includes(zone) : !['Battlefield', 'All'].includes(zone)) continue;
        const sa = runtime(s, { src: id, ctrl: o.ctrl ?? o.owner, def: o.def, face: o.face, ability: true });
        try { if (conditionsHold(s, sa, st)) out.push({ src: o, st, sa }); } catch { /* unsupported condition: inactive */ }
      }
    }
    const lost = new Set(out.filter(x => x.st.RemoveAllAbilities === 'True').flatMap(x => affectedBy(s, x))); // 613.1f
    return lost.size ? out.filter(x => !lost.has(x.src.id)) : out;
  } finally { busy--; }
}

/** Objects on the battlefield a Continuous static affects. */
function affectedBy(s, { st, sa }) {
  let ids = st.AffectedDefined ? defined(s, sa, st.AffectedDefined).filter(r => typeof r === 'number')
    : st.Affected && (!st.AffectedZone || st.AffectedZone === 'Battlefield') ? s.battlefield : [];
  if (st.Affected) ids = ids.filter(id => s.objs[id]?.zone === 'battlefield' && valid(s, id, st.Affected, sa));
  return ids;
}

/** Layer modifications that apply to o: statics, then resolved effects (s.effects). */
layers.apply = (s, o, c) => {
  const mods = [];
  if (!busy) {
    for (const x of activeStatics(s, 'Continuous')) {
      busy++;
      try { if (affectedBy(s, x).includes(o.id)) mods.push({ ts: x.src.ts, mod: modOf(s, x.sa, x.st) }); } catch { /* unsupported part: skipped */ } finally { busy--; }
    }
  }
  for (const e of s.effects) if (e.ids.includes(o.id)) mods.push(e);
  return applyMods(c, mods, o.counters);
};

/** Continuous statics that affect a player (Affected$ You / Player / Opponent). */
export function playerStatics(s, seat) {
  return activeStatics(s, 'Continuous').filter(x => x.st.Affected && valid(s, `p${seat}`, x.st.Affected, x.sa));
}
/** 305.2: lands a player may play this turn. */
export const landLimit = (s, seat) => 1 + playerStatics(s, seat).reduce((n, x) => n + (+x.st.AdjustLandPlays || 0), 0);
/** 402.2: maximum hand size (Infinity for "no maximum hand size"). */
export const maxHandSize = (s, seat) => (playerStatics(s, seat).some(x => x.st.SetMaxHandSize === 'Unlimited') ? Infinity : 7);

support('static:Continuous', ...['Affected', 'AffectedDefined', 'AffectedZone', 'EffectZone', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness',
  'AddKeyword', 'RemoveKeyword', 'AddType', 'SetColor', 'AddColor', 'RemoveCardTypes', 'RemoveCreatureTypes', 'RemoveSubTypes', 'RemoveLandTypes',
  'RemoveAllAbilities', 'CharacteristicDefining', 'AdjustLandPlays', 'SetMaxHandSize', 'AddSVar'].map(p => `static:Continuous.${p}`),
  'static:*.EffectZone');
