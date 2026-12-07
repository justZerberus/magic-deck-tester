// 614 replacement effects from Forge R: lines: zone changes (614.1, 614.12 "enters tapped/with counters") and
// "can't happen" untaps (Layer$ CantHappen).
import { hooks } from './zones.js';
import { def } from './db.js';
import { ch, log } from './state.js';
import { ask, Ask, Illegal } from './ask.js';
import { valid, conditionsHold, ZONES, amount } from './forge/eval.js';
import { addCounters } from './ops.js';
import { runtime, nodes, execute } from './forge/ability.js';
import { support } from './forge/registry.js';

const zoneOk = (v, zone) => !v || v === 'Any' || v === 'All' || v.split(',').some(z => ZONES[z.trim()] === zone);
const applied = new Set(); // 614.5: a replacement effect applies to an event only once (per running replacement)

/** Replacement effects for an event that could apply to o: its own (614.12, from wherever it is) and those of permanents. */
function candidates(s, o, event) {
  const out = [];
  const add = (src, self) => {
    const f = def(src.def)?.faces[src.face || 0];
    if (!f?.replacements.some(r => r.Event === event) || ch(s, src).noAbilities) return;
    f.replacements.forEach((r, i) => {
      if (r.Event !== event || /Card\.Self\b/.test(r.ValidCard || '') !== self) return;
      if (!self && r.ActiveZones && !zoneOk(r.ActiveZones, 'battlefield')) return; // shortcut: replacements active outside the battlefield only for the card itself
      out.push({ src, r, k: `${src.id}:${i}` });
    });
  };
  add(o, true);
  for (const id of s.battlefield) if (id !== o.id) add(s.objs[id], false);
  return out;
}

const sourceSa = (s, c, extra) => Object.assign(runtime(s, { src: c.src.id, ctrl: c.src.ctrl ?? c.src.owner, def: c.src.def, face: c.src.face, ab: c.r.ReplaceWith, ability: true }), extra);

/** 616.1: if several apply, the affected object's controller chooses one, then the rest are checked again. */
function applyAll(s, o, list, run) {
  let todo = list;
  while (todo.length) {
    const c = todo.length === 1 ? todo[0] : todo[ask(s, { seat: o.ctrl ?? o.owner, kind: 'choose', prompt: 'Welcher Ersatzeffekt zuerst?',
      options: todo.map((x, i) => ({ i, label: x.r.Description || def(x.src.def).name })), min: 1, max: 1, default: [0] })[0].i ?? 0];
    applied.add(c.k);
    try { if (run(c) === false) return false; } finally { applied.delete(c.k); }
    todo = todo.filter(x => x !== c);
  }
  return true;
}

/** Unsupported parts of a replacement are logged and skipped (like effects in execute). */
function guard(s, o, fn) {
  try { return fn(); } catch (e) {
    if (e instanceof Ask || e instanceof Illegal) throw e;
    log(s, `Nicht automatisch: Ersatzeffekt (${def(o.def)?.name}): ${e.message}`);
  }
}

/** An object is about to move from its zone to `to` (not the battlefield): replaced moves return null, else undefined. */
hooks.moving = (s, o, to) => guard(s, o, () => moving(s, o, to));
function moving(s, o, to) {
  if (to === 'battlefield') return undefined;
  const list = candidates(s, o, 'Moved').filter(c => !applied.has(c.k) && zoneOk(c.r.Destination, to) && zoneOk(c.r.Origin, o.zone) &&
    (!c.r.ValidCard || valid(s, o.id, c.r.ValidCard, sourceSa(s, c))) && conditionsHold(s, sourceSa(s, c), c.r));
  if (!list.length) return undefined;
  let replaced = false;
  applyAll(s, o, list, c => {
    const sa = sourceSa(s, c, { replaced: o.id });
    execute(s, sa, nodes(sa.face, c.r.ReplaceWith));
    if (c.r.ReplacementResult !== 'Updated') { replaced = true; return false; }
  });
  return replaced ? null : undefined;
}

/** 614.12: o has just been put onto the battlefield (not yet in the zone list, no event seen): "enters tapped" etc. */
hooks.entering = (s, n, from) => {
  const list = guard(s, n, () => candidates(s, n, 'Moved').filter(c => zoneOk(c.r.Destination, 'battlefield') && (!c.r.Origin || zoneOk(c.r.Origin, from)) &&
    (!c.r.ValidCard || valid(s, n.id, c.r.ValidCard, sourceSa(s, c))) && conditionsHold(s, sourceSa(s, c), c.r))) || [];
  applyAll(s, n, list, c => { const sa = sourceSa(s, c, { replaced: n.id, etb: n.id }); execute(s, sa, nodes(sa.face, c.r.ReplaceWith)); });
  for (const k of ch(s, n).keywords) { // 702.? etbCounter: "enters with N counters" (Forge K:etbCounter:<type>:<n>[:<condition>])
    const [name, type, num = '1', cond] = k.split(':');
    if (name !== 'etbCounter' || (cond && cond !== 'no Condition')) continue;
    const sa = runtime(s, { src: n.id, ctrl: n.ctrl, def: n.def, face: n.face, ability: true, x: n.x });
    guard(s, n, () => addCounters(s, n.id, type, amount(s, sa, num)));
  }
};

/** "This permanent doesn't untap during your untap step" (Event$ Untap | Layer$ CantHappen). */
export function cantUntap(s, o) {
  return candidates(s, o, 'Untap').some(c => c.r.Layer === 'CantHappen' && valid(s, o.id, c.r.ValidCard || 'Card.Self', sourceSa(s, c)) &&
    (c.r.ValidStepTurnToController !== 'You' || s.turn.active === o.ctrl) && conditionsHold(s, sourceSa(s, c), c.r));
}

support(...['ValidCard', 'Destination', 'Origin', 'ReplaceWith', 'ReplacementResult', 'ActiveZones', 'Layer'].map(p => `repl:Moved.${p}`), 'repl:Moved',
  'repl:Untap', ...['ValidCard', 'ValidStepTurnToController', 'Layer'].map(p => `repl:Untap.${p}`),
  ...['CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'Condition'].map(c => `repl:*.${c}`));
