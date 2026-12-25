// 614 replacement effects from Forge R: lines: zone changes (614.1, 614.12 "enters tapped/with counters"), damage
// (614.1a, 615 prevention; 616 order) and "can't happen" untaps (Layer$ CantHappen). Effects (Forge Effect$ with
// ReplacementEffects$) carry their own in the command zone.
import { hooks, entryCounters, obj, move } from './zones.js';
import { def } from './db.js';
import { ch, log, thisTurn, probe } from './state.js';
import { ask, Ask, Illegal } from './ask.js';
import { valid, conditionsHold, ZONES, amount, CMP, defined } from './forge/eval.js';
import { addCounters, isPlayerRef, seatOf, playerRef, mill, sacrifice, prevent } from './ops.js';
import { runtime, nodes, execute, paramsOf, apiOf } from './forge/ability.js';
import { support } from './forge/registry.js';
import { inPhases } from './triggers.js';
import { cantPrevent, readOnly, cantPutCounter } from './statics.js';

const zoneOk = (v, zone) => !v || v === 'Any' || v === 'All' || v.split(',').some(z => ZONES[z.trim()] === zone);
const applied = new Set(); // 614.5: a replacement effect applies to an event only once (per running replacement)

/** Replacement effects of one object for an event: a card's R: lines (none if it lost its abilities), an effect's own. */
function replacementsOf(s, o, event, granted) {
  if (o.effect) return (o.replacements || []).some(r => r.Event === event) ? o.replacements : [];
  const own = def(o.def)?.faces[o.face || 0]?.replacements || [], c = (own.length || granted) && ch(s, o);
  const list = [...(c && !c.noAbilities ? own : []), ...(c?.grantedReplacements || [])]; // "Enchanted creature has 'If this creature would …'" (613.1f)
  return list.some(r => r.Event === event) ? list : [];
}
/** Whether anything grants replacement effects (AddReplacementEffect, Animate Replacements$); skips computing characteristics otherwise. */
const granting = s => s.effects.some(e => e.mod?.AddReplacementEffect) || s.battlefield.some(id => def(s.objs[id].def)?.faces.some(f => f.statics?.some(st => st.AddReplacementEffect)));

/** Replacement effects for an event that could apply to o: its own (614.12, from wherever it is), those of permanents and of effects. */
function candidates(s, o, event) { return readOnly(s, () => candidatesNow(s, o, event)); } // a read: characteristics once, not once per object (they depend on all statics)
function candidatesNow(s, o, event) {
  const out = [];
  const g = granting(s), add = (src, self) => replacementsOf(s, src, event, g).forEach((r, i) => {
    if (r.Event !== event || src.shieldLeft === 0 || (!src.effect && /Card\.Self\b/.test(r.ValidCard || '') !== self)) return; // shieldLeft 0: a used-up shield (615.7), gone at end of turn
    if (!self && !src.effect && r.ActiveZones && !zoneOk(r.ActiveZones, 'battlefield')) return; // shortcut: replacements active outside the battlefield only for the card itself
    out.push({ src, r, k: `${src.id}:${i}`, svars: r.grantSvars ?? (src.effect ? src.svars : undefined) });
  });
  if (o) add(o, true);
  for (const id of [...s.battlefield, ...s.command.filter(id => s.objs[id].effect)]) if (id !== o?.id) add(s.objs[id], false);
  return out;
}

const sourceSa = (s, c, extra) => Object.assign(runtime(s, { src: c.src.id, ctrl: c.src.ctrl ?? c.src.owner, def: c.src.def, face: c.src.face, ab: c.r.ReplaceWith, extraSvars: c.svars,
  ability: true, remembered: c.src.remembered }), extra);

/** 616.1: if several apply, the affected player (or the affected object's controller) chooses one. */
const pick = (s, seat, list) => (list.length === 1 ? list[0] : list[ask(s, { seat, kind: 'mode', prompt: 'Welcher Ersatzeffekt zuerst?',
  options: list.map((x, i) => ({ i, label: x.r.Description || def(x.src.def).name })), min: 1, max: 1, default: [0] })[0]]);

function applyAll(s, o, list, run) {
  let todo = list;
  while (todo.length) {
    const c = pick(s, o.ctrl ?? o.owner, todo);
    applied.add(c.k);
    try { if (run(c) === false) return false; } finally { applied.delete(c.k); }
    todo = todo.filter(x => x !== c);
  }
  return true;
}

/**
 * Damage about to be dealt (ops.js dealDamages): d = {src, target, n, combat}. Each applicable effect is applied once (614.5),
 * in the order the affected player chooses (616.1); after each, the rest are checked again (616.1e: the target may have changed).
 * Prevent$: 615 prevents it all; ReplaceWith$: ReplaceEffect (amount, target) and ReplaceDamage (prevent some) update d,
 * anything else replaces the damage (614.6).
 */
hooks.damage = (s, d) => guard(s, s.objs[d.src] || { def: null }, () => {
  const done = new Set();
  while (d.n > 0) {
    const noPrevent = cantPrevent(s, d); // 615.12
    const list = candidates(s, null, 'DamageDone').filter(c => !(noPrevent && (c.r.Prevent === 'True' || c.r.PreventionEffect === 'True' || c.r.ShieldTarget != null)) && !done.has(c.k) && (guard(s, c.src, () => damageApplies(s, c, d)) || (done.add(c.k), false)));
    if (!list.length) return;
    const c = pick(s, isPlayerRef(d.target) ? seatOf(d.target) : s.objs[d.target]?.ctrl ?? 0, list), name = def(c.src.def)?.name;
    done.add(c.k);
    if (c.r.Prevent === 'True') { log(s, `${name}: ${d.n} Schaden verhindert`); prevent(d); return; }
    if (c.r.ShieldTarget != null) { // 615.7
      const k = Math.min(d.n, c.src.shield); prevent(d, k); c.src.shield -= k; log(s, `${name}: ${k} Schaden verhindert`);
      if (c.src.prevSub && k > 0) { const sa = sourceSa(s, c, { shieldEffectTarget: c.src.prevTarget }); sa.svars = { ...sa.svars, PreventedDamage: `Number$${k}` }; execute(s, sa, nodes(sa.face, c.src.prevSub)); } // "… for each 1 damage prevented this way"; shortcut: the effect is the source of what it does, not the card
      continue;
    }
    const sa = sourceSa(s, c, { replacing: d }), before = d.n;
    d.updated = false;
    execute(s, sa, nodes(sa.face, c.r.ReplaceWith));
    if (c.r.PreventionEffect === 'True' && d.n < before) d.prevented = (d.prevented || 0) + before - Math.max(d.n, 0); // ReplaceDamage: "prevent N of that damage"
    if (!d.updated && c.r.ReplacementResult !== 'Updated') { log(s, `${name}: Schaden ersetzt`); if (c.r.PreventionEffect === 'True') prevent(d); else d.n = 0; return; }
    if (d.n !== before) log(s, `${name}: Schaden ${before} → ${d.n}`);
  }
});

function damageApplies(s, c, d) {
  const r = c.r;
  if (r.IsCombat && (r.IsCombat === 'True') !== !!d.combat) return false;
  if (r.PlayerTurn === 'True' && s.turn.active !== c.src?.ctrl) return false; // "during your turn, prevent all damage that would be dealt to it"
  if (r.ShieldTarget != null && (String(r.ShieldTarget) !== String(d.target) || !c.src.shield)) return false;
  const sa = sourceSa(s, c, { replacing: d });
  if (r.ValidSource && !valid(s, d.src, r.ValidSource, sa)) return false;
  if (r.ValidTarget && !valid(s, d.target, r.ValidTarget, sa)) return false;
  if (r.ValidCause && (s.cause == null || !valid(s, s.cause, r.ValidCause.replace(/^SpellAbility\b/, 'Card'), sa))) return false; // "a spell or ability that targets that creature" (Silhouette): the resolving object
  if (r.CauseIsSource === 'True' && String(d.src) !== String(s.cause)) return false; // "damage dealt by spells that target it" (Bronze Horse)
  if (r.DamageTarget) { // 614.9: damage is only redirected to a player in the game or a creature, planeswalker or battle on the battlefield
    const to = r.DamageTarget === 'ReplacedSourceController' ? [playerRef(obj(s, d.src)?.ctrl)] : defined(s, sa, r.DamageTarget);
    if (to.some(x => (isPlayerRef(x) ? s.players[seatOf(x)]?.lost !== false : obj(s, x)?.zone !== 'battlefield' || !['Creature', 'Planeswalker', 'Battle'].some(t => ch(s, obj(s, x)).types.includes(t))))) return false;
  }
  if (r.DamageAmount) { const m = r.DamageAmount.match(/^(EQ|NE|LT|LE|GT|GE)(.+)$/); if (!CMP[m[1]](d.n, amount(s, sa, m[2]))) return false; }
  return conditionsHold(s, sa, r);
}

support(...['CheckSVar', 'SVarCompare', 'Adamant', 'Revolt', 'IsPresent', 'PresentCompare', 'ValidCard'].map(c => `kw:etbCounter.${c}`));
/** The condition of K:etbCounter (its 4th part, Forge condition params): "CheckSVar$ WasKicked" (kicker), "Adamant$ White", "Revolt$ True", "IsPresent$ …", "ValidCard$ Card.Self+escaped". No "$": none (a description). */
function etbCondition(s, sa, n, cond) {
  if (!cond.includes('$')) return true;
  const p = Object.fromEntries(cond.split('|').map(x => [x.slice(0, x.indexOf('$')).trim(), x.slice(x.indexOf('$') + 1).trim()])); // only the first "$": "CheckSVar$ Count$Presence_Dragon.1.0"
  if (p.ValidCard && !valid(s, n.id, p.ValidCard, sa)) return false;
  if (p.Adamant && !amount(s, sa, `Count$Adamant.${p.Adamant}.1.0`)) return false; // 207.2c adamant
  if (p.Revolt && !amount(s, sa, 'Count$Revolt.1.0')) return false;
  return conditionsHold(s, sa, { ...p, ValidCard: undefined, Adamant: undefined, Revolt: undefined });
}

/** Unsupported parts of a replacement are logged and skipped (like effects in execute). */
function guard(s, o, fn) {
  try { return fn(); } catch (e) {
    if (e instanceof Ask || e instanceof Illegal) throw e;
    log(s, `Nicht automatisch: Ersatzeffekt (${def(o.def)?.name}): ${e.message}`);
  }
}

/** A replacement that puts the card somewhere itself ("you may discard a land instead; if you do, put it onto the battlefield"): it
 * replaces the whole move, also one to the battlefield (other "enters" replacements change the entering object, see hooks.entering). */
const movesItself = c => !!c.r.ReplaceWith && nodes(def(c.src.def)?.faces[c.src.face || 0], c.r.ReplaceWith).some(({ p }) => /^ChangeZone/.test(apiOf(p)) && p.Defined === 'ReplacedCard');

/** An object is about to move from its zone to `to`: replaced moves return null, else undefined.
 * shortcut: a move the replacement does itself loses what the original move carried (controller, kicked, X, "was cast"). */
hooks.moving = (s, o, to) => guard(s, o, () => moving(s, o, to));
/** ValidCause$ of a discard: "if a spell or ability an opponent controls causes you to discard" (Obstinate Baloth, Wilt-Leaf Liege). */
function discardCause(s, c) {
  if (!c.r.ValidCause) return true;
  if (c.r.Discard !== 'True' || c.r.ValidCause !== 'SpellAbility.OppCtrl') throw new Error(`ValidCause nicht unterstützt: ${c.r.ValidCause}`);
  return s.discarding?.by != null && s.discarding.by !== (c.src.ctrl ?? c.src.owner);
}
/** ValidCause$ of an "enters" replacement: how it got there (game.js s.entryCause: a land play or a resolving permanent spell).
 * "LandAbility.YouCtrl" (Fetching Garden), "Spell.wasCast+Permanent+CastSa Spell.OppCtrl" (Uphill Battle), "…MayPlaySource" (Jorn, Lightstall Inquisitor). */
function entryCause(s, c) {
  if (!c.r.ValidCause) return true;
  const e = s.entryCause, me = c.src.ctrl ?? c.src.owner;
  return !!e && c.r.ValidCause.split(',').some(v => {
    const [head, ...rest] = v.trim().split('.'), kind = { LandAbility: !!e.land, Spell: !!e.spell, SpellAbility: !!(e.land || e.spell) }[head];
    if (kind === undefined) throw new Error(`ValidCause nicht unterstützt: ${v}`);
    return !!kind && rest.join('.').split('+').filter(Boolean).every(x => {
      if (/(^|\.)YouCtrl$/.test(x)) return e.ctrl === me;
      if (/(^|\.)OppCtrl$/.test(x)) return e.ctrl !== me;
      if (x === 'MayPlaySource') return e.via === c.src.id;
      if (['wasCast', 'Permanent', 'CastSa Spell'].includes(x)) return !!e.spell;
      throw new Error(`ValidCause nicht unterstützt: ${v}`);
    });
  });
}
function moving(s, o, to) {
  const list = candidates(s, o, 'Moved').filter(c => !applied.has(c.k) && (to !== 'battlefield' || movesItself(c) || c.r.Prevent === 'True') && zoneOk(c.r.Destination, to) && !(c.r.ExcludeDestination && zoneOk(c.r.ExcludeDestination, to)) && zoneOk(c.r.Origin, o.zone) && (c.r.Fizzle !== 'False' || o.resolved) && (c.r.Cycling !== 'False' || !s.cycling) &&
    (c.r.FoundSearchingLibrary !== 'True' || s.searching != null) && (c.r.Discard !== 'True' || (s.discarding && (c.r.EffectOnly !== 'True' || s.discarding.effect))) && discardCause(s, c) && (!c.r.ValidCard || valid(s, o.id, c.r.ValidCard, sourceSa(s, c))) && (!c.r.ValidLKI || valid(s, o.id, c.r.ValidLKI, sourceSa(s, c))) && conditionsHold(s, sourceSa(s, c), c.r)); // ValidLKI: as it last existed, i.e. now
  if (!list.length) return undefined;
  let replaced = false;
  applyAll(s, o, list, c => {
    if (c.r.Prevent === 'True') { replaced = true; log(s, `${def(c.src.def)?.name}: ${ch(s, o).name} bleibt, wo sie ist`); return false; } // "can't enter the battlefield" (Grafdigger's Cage): the move doesn't happen
    const sa = sourceSa(s, c, { replaced: o.id });
    execute(s, sa, nodes(sa.face, c.r.ReplaceWith));
    if (c.r.ReplacementResult !== 'Updated') { replaced = true; return false; }
  });
  return replaced ? null : undefined;
}

/** 614.12: o has just been put onto the battlefield (not yet in the zone list, no event seen): "enters tapped" etc. */
hooks.entering = (s, n, from) => {
  for (const [k, v] of Object.entries(n.counters || {})) n.counters[k] = hooks.addingCounters(s, n.id, k, v, {}); // 122.6: "enters with" counters, doubled etc. (614.1)
  const entering = () => guard(s, n, () => candidates(s, n, 'Moved').filter(c => !movesItself(c) && c.r.Prevent !== 'True' && zoneOk(c.r.Destination, 'battlefield') && (!c.r.Origin || zoneOk(c.r.Origin, from)) &&
    (!c.r.ValidCard || valid(s, n.id, c.r.ValidCard, sourceSa(s, c))) && entryCause(s, c) && conditionsHold(s, sourceSa(s, c), c.r))) || [];
  const apply = c => { const sa = sourceSa(s, c, { replaced: n.id, etb: n.id }); execute(s, sa, nodes(sa.face, c.r.ReplaceWith)); };
  const list = entering();
  applyAll(s, n, list, apply);
  const before = n.def;
  const others = s.battlefield.filter(id => def(s.objs[id].def)?.faces[s.objs[id].face || 0]?.keywords.some(k => k.startsWith('ETBReplacement:'))).map(id => s.objs[id]);
  // Forge K:ETBReplacement:<layer>:<SVar>[:Optional|Mandatory[:<ActiveZones>:<ValidCard>]]: "as this enters, …" (614.1c, 614.12);
  // with ActiveZones it is a permanent's effect on others entering ("each other creature you control enters with an additional counter")
  for (const layer of ['Copy', 'Other']) for (const [src, k] of [n, ...others].flatMap(o => ch(s, o).keywords.map(k => [o, k]))) {
    const [name, l, svar, opt, zones, validCard] = k.split(':');
    if (name !== 'ETBReplacement' || l !== layer || (src === n) === !!zones || (zones && !zoneOk(zones, 'battlefield'))) continue;
    const sa = Object.assign(runtime(s, { src: src.id, ctrl: src.ctrl, def: src.def, face: src.face, ability: true, x: src.x, remembered: src.remembered }), { replaced: n.id, etb: n.id });
    if (validCard && !guard(s, src, () => valid(s, n.id, validCard, sa))) continue;
    if (opt === 'Optional' && !ask(s, { seat: n.ctrl, kind: 'yesno', prompt: `${ch(s, src).name}: ${paramsOf(sa.face, svar)?.SpellDescription || svar}?`, default: true })) continue;
    guard(s, n, () => execute(s, sa, nodes(sa.face, svar)));
    if (sa.remembered.length && s.objs[src.id]) s.objs[src.id].remembered = sa.remembered; // "as it enters, choose two players": its abilities know them (Sower of Discord)
  }
  applyAll(s, n, entering().filter(c => !list.some(x => x.k === c.k)), apply); // made by an "as it enters" choice (Spark Double's extra counter, 614.12)
  if (n.def !== before) Object.assign(n.counters, entryCounters(s, n)); // entered as a copy of a planeswalker (707.9)
  if (ch(s, n).subtypes.includes('Saga')) { // 715.3a; 702.155b read ahead: enters with a chosen number of lore counters
    const last = ch(s, n).keywords.includes('Read ahead') ? +(ch(s, n).keywords.find(k => k.startsWith('Chapter:'))?.split(':')[1] || 1) : 1;
    const lore = last > 1 ? ask(s, { seat: n.ctrl, kind: 'number', prompt: `${ch(s, n).name}: mit welchem Kapitel beginnen? (Vorauslesen)`, min: 1, max: last, default: 1 }) : 1;
    if (last > 1) n.readAhead = s.turn.n;
    addCounters(s, n.id, 'LORE', lore);
  }
  for (const k of ch(s, n).keywords) { // 702.54a bloodthirst N: enters with N +1/+1 counters if an opponent was dealt damage this turn
    const [name, num] = k.split(':');
    if (name === 'Graft') guard(s, n, () => addCounters(s, n.id, 'P1P1', +num || 1)); // 702.58a: enters with N +1/+1 counters
    if (name === 'Bloodthirst' && (thisTurn(s).damage || []).some(d => isPlayerRef(d[1]) && seatOf(d[1]) !== n.ctrl)) guard(s, n, () => addCounters(s, n.id, 'P1P1', +num || 1));
  }
  for (const k of ch(s, n).keywords) { // 702.? etbCounter: "enters with N counters" (Forge K:etbCounter:<type>:<n>[:<condition>])
    const [name, type, num = '1', cond = ''] = k.split(':');
    if (name !== 'etbCounter') continue;
    const sa = runtime(s, { src: n.id, ctrl: n.ctrl, def: n.def, face: n.face, ability: true, x: n.x });
    guard(s, n, () => { if (etbCondition(s, sa, n, cond)) addCounters(s, n.id, type, amount(s, sa, num)); });
  }
  for (const k of ch(s, n).keywords) { // 702.104a tribute N: an opponent of your choice may put N +1/+1 counters on it as it enters
    const [name, num] = k.split(':');
    if (name !== 'Tribute') continue;
    const opps = s.players.filter(p => !p.lost && p.seat !== n.ctrl).map(p => p.seat);
    if (!opps.length) { n.tributed = false; continue; }
    const [opp] = opps.length > 1 ? ask(s, { seat: n.ctrl, kind: 'choose', prompt: `${ch(s, n).name}: Tribut – welcher Gegner entscheidet?`, options: opps.map(seat => `p${seat}`), min: 1, max: 1, default: [`p${opps[0]}`] }).map(r => +r.slice(1)) : opps;
    n.tributed = ask(s, { seat: opp, kind: 'yesno', prompt: `${ch(s, n).name}: Tribut zahlen – ${num} +1/+1-Marke(n) darauf legen? (sonst wirkt die Fähigkeit)`, default: false });
    if (n.tributed) guard(s, n, () => addCounters(s, n.id, 'P1P1', +num || 1));
  }
  for (const k of ch(s, n).keywords) if (k === 'Unleash' && ask(s, { seat: n.ctrl, kind: 'yesno', prompt: `${ch(s, n).name}: Entfesseln – mit einer +1/+1-Marke? (kann dann nicht blocken)`, default: true })) addCounters(s, n.id, 'P1P1', 1); // 702.98a
  for (const k of ch(s, n).keywords) { // 702.82a devour N: sacrifice any number of other creatures as it enters, N +1/+1 counters for each
    const [name, num] = k.split(':');
    if (name !== 'Devour' || !(+num > 0 || num === 'X')) continue; // X: "where X is the number of creatures devoured this way" (Thromok, the only one)
    const opts = s.battlefield.filter(id => id !== n.id && s.objs[id].ctrl === n.ctrl && ch(s, s.objs[id]).types.includes('Creature'));
    const pick = opts.length ? ask(s, { seat: n.ctrl, kind: 'choose', prompt: `${ch(s, n).name}: Verschlingen ${num} – Kreaturen opfern`, options: opts, min: 0, max: opts.length, default: [] }) : [];
    let k2 = 0;
    for (const id of pick) if (sacrifice(s, id)) k2++;
    n.devoured = (n.devoured || 0) + k2; // 702.82b
    if (k2) addCounters(s, n.id, 'P1P1', (num === 'X' ? k2 : +num) * k2);
  }
  for (const k of ch(s, n).keywords) { // 702.38a amplify N: reveal cards from your hand sharing a creature type, N +1/+1 counters for each
    const [name, num] = k.split(':');
    if (name !== 'Amplify' || !(+num > 0)) continue;
    const mine = ch(s, n).subtypes, opts = s.players[n.ctrl].hand.filter(id => ch(s, s.objs[id]).types.includes('Creature') && ch(s, s.objs[id]).subtypes.some(t => mine.includes(t)));
    const pick = opts.length ? ask(s, { seat: n.ctrl, kind: 'choose', prompt: `${ch(s, n).name}: Verstärken ${num} – Karten mit gemeinsamem Kreaturentyp offenlegen`, options: opts, min: 0, max: opts.length, default: [] }) : [];
    if (pick.length) { log(s, `${s.players[n.ctrl].name} legt offen: ${pick.map(id => ch(s, s.objs[id]).name).join(', ')}`); guard(s, n, () => addCounters(s, n.id, 'P1P1', +num * pick.length)); }
  }
  for (const k of ch(s, n).keywords) if (k === 'Riot') { // 702.136a: a +1/+1 counter, or haste; 702.136b: each instance separately
    if (ask(s, { seat: n.ctrl, kind: 'yesno', prompt: `${ch(s, n).name}: Krawall – mit einer +1/+1-Marke? (sonst Eile)`, default: true })) addCounters(s, n.id, 'P1P1', 1);
    else s.effects.push({ ts: s.ts++, ids: [n.id], mod: { AddKeyword: ['Haste'] }, until: null });
  }
  for (const k of ch(s, n).keywords) { // 702.43a modular N, 702.63a vanishing N, 702.32a fading N: enters with N counters
    const [name, num] = k.split(':'), type = { Modular: 'P1P1', Vanishing: 'TIME', Fading: 'FADE' }[name];
    if (type && +num > 0) guard(s, n, () => addCounters(s, n.id, type, +num));
    if (name === 'Ravenous' && n.x > 0) guard(s, n, () => addCounters(s, n.id, 'P1P1', n.x)); // 702.156a: enters with X +1/+1 counters
    const sun = name === 'Sunburst' && Object.keys(n.spent || {}).filter(c => c !== 'C').length; // 702.44a: a counter for each color of mana spent to cast it
    if (sun) guard(s, n, () => addCounters(s, n.id, ch(s, n).types.includes('Creature') ? 'P1P1' : 'CHARGE', sun));
  }
};

/** Run one replacement of a counted event (counters, tokens) once (614.5), with the event at sa[key]. */
function runOnce(s, c, key, d, optionalSeat) {
  if (c.r.Optional === 'True' && !ask(s, { seat: optionalSeat, kind: 'yesno', prompt: `${c.r.Description || def(c.src.def).name}?`, default: true })) return false;
  const sa = sourceSa(s, c, { [key]: d });
  applied.add(c.k);
  try { execute(s, sa, nodes(sa.face, c.r.ReplaceWith)); } finally { applied.delete(c.k); }
  return true;
}

/**
 * 614.1: counters about to be put on ref (object id or player): the new number. Each applicable effect once, in the order the affected
 * player (the object's controller) chooses (616.1), checked again after each. EffectOnly$: not when counters are put as a cost.
 * ValidSource$: the player putting them (the resolving object's controller, else the object's controller, 122.6).
 */
hooks.addingCounters = (s, ref, kind, n, opts) => (cantPutCounter(s, ref, kind) ? 0 : guard(s, obj(s, ref) || { def: null }, () => {
  const seat = isPlayerRef(ref) ? seatOf(ref) : obj(s, ref)?.ctrl ?? 0, d = { ref, kind, n, by: s.actor ?? seat }, done = new Set();
  const applies = c => {
    const r = c.r, sa = sourceSa(s, c);
    if ((r.EffectOnly === 'True' && opts.cost) || (r.ValidCounterType && !r.ValidCounterType.split(',').includes(kind))) return false;
    if (r.ValidCard && (isPlayerRef(ref) || !valid(s, ref, r.ValidCard, sa))) return false;
    if (r.ValidPlayer && (!isPlayerRef(ref) || !valid(s, ref, r.ValidPlayer, sa))) return false;
    if (r.ValidSource && !valid(s, playerRef(d.by), r.ValidSource, sa)) return false; // "if you would put …", "if an opponent would put …"
    if (r.ValidCause && !(s.cause != null && s.objs[s.cause] && valid(s, s.cause, r.ValidCause, sa))) return false; // the resolving spell or ability (Zabaz: a modular trigger)
    return (!r.ValidObject || valid(s, ref, r.ValidObject, sa)) && conditionsHold(s, sa, r);
  };
  while (d.n > 0) {
    const list = candidates(s, isPlayerRef(ref) ? null : obj(s, ref), 'AddCounter').filter(c => !done.has(c.k) && !applied.has(c.k) && (guard(s, c.src, () => applies(c)) || (done.add(c.k), false)));
    if (!list.length) break;
    const c = pick(s, seat, list);
    done.add(c.k);
    d.updated = false;
    if (runOnce(s, c, 'replacingCounters', d, seat) && !d.updated) d.n = 0; // replaced by something else entirely
  }
  return d.n;
}));

/** 614.1: tokens about to be created (ops.js createTokens): batch {ctrl, items: [{def, face, copyMod, n}]} is changed in place (ReplaceToken). */
hooks.creatingTokens = (s, batch) => guard(s, { def: null }, () => {
  const done = new Set();
  const matching = c => {
    const r = c.r, sa = sourceSa(s, c);
    if ((r.ValidPlayer && !valid(s, playerRef(batch.ctrl), r.ValidPlayer, sa)) || (r.PlayerTurn === 'True' && s.turn.active !== sa.ctrl) || !conditionsHold(s, sa, r)) return []; // PlayerTurn$: "during each of your turns" (Esix)
    return r.ValidToken ? batch.items.filter(it => probe(s, { card: null, def: it.def, face: it.face || 0, copyMod: it.copyMod, owner: batch.ctrl, ctrl: batch.ctrl, zone: 'battlefield', token: true, counters: {}, damage: 0 },
      id => valid(s, id, r.ValidToken, sa))) : batch.items;
  };
  for (;;) {
    const list = candidates(s, null, 'CreateToken').filter(c => !done.has(c.k) && !applied.has(c.k) && (guard(s, c.src, () => matching(c).length > 0) || (done.add(c.k), false)));
    if (!list.length) return;
    const c = pick(s, batch.ctrl, list);
    done.add(c.k);
    runOnce(s, c, 'replacingTokens', { batch, items: matching(c) }, batch.ctrl);
  }
});

/**
 * 614.1, 121.6: one card about to be drawn by seat: true if the draw was replaced. Applicable effects (R:Event$ Draw, and dredge cards
 * in the graveyard, 702.52a/b) are offered in the order the player chooses (616.1); an optional one declined lets the next apply.
 */
hooks.drawing = (s, seat, first, firstExtra) => guard(s, { def: null }, () => {
  const ref = playerRef(seat), pl = s.players[seat], done = new Set();
  const applies = c => {
    const r = c.r, sa = sourceSa(s, c);
    return (!r.ValidPlayer || valid(s, ref, r.ValidPlayer, sa)) && !(r.NotFirstCardInDrawStep && first) && (r.FirstExtraCardDrawnThisTurn !== 'True' || firstExtra) && (!r.ActivePhases || inPhases(s.turn.step, r.ActivePhases)) // "during your draw step" (Island Sanctuary)
      && (r.PlayerTurn !== 'True' || s.turn.active === sa.ctrl) && conditionsHold(s, sa, r);
  };
  const dredges = () => readOnly(s, () => pl.graveyard.flatMap(id => ch(s, s.objs[id]).keywords.filter(k => k.startsWith('Dredge:')).map(k => +k.slice(7)) // readOnly: a big graveyard on every draw (Fuzz 199)
    .filter(n => pl.library.length >= n).map(n => ({ src: s.objs[id], r: { Description: `Ausbaggern ${n}: ${ch(s, s.objs[id]).name}` }, dredge: n, k: `${id}:dredge` }))));
  for (;;) {
    const list = [...candidates(s, null, 'Draw').filter(c => !done.has(c.k) && !applied.has(c.k) && (guard(s, c.src, () => applies(c)) || (done.add(c.k), false))),
      ...dredges().filter(c => !done.has(c.k))];
    if (!list.length) return false;
    const c = pick(s, seat, list);
    done.add(c.k);
    if (c.dredge) { // 702.52a: you may mill N instead; if you do, return this card to your hand
      if (!ask(s, { seat, kind: 'yesno', prompt: `${c.r.Description} – statt zu ziehen?`, default: false })) continue;
      mill(s, seat, c.dredge);
      move(s, c.src.id, 'hand');
      return true;
    }
    if (c.r.Prevent === 'True') { log(s, `${s.players[seat].name} zieht nicht (${c.r.Description || ch(s, c.src).name})`); return true; } // "skip that draw" (614.10)
    if (runOnce(s, c, 'replacingDraw', { seat }, seat)) return true;
  }
});

/** 614.1: "if a creature you control would explore (connive), instead …" (Topography Tracker, Leader, Super-Genius): true if replaced; each effect once. */
/** 614.1: "if a creature would be destroyed, instead …": true if replaced. noRegen: it can't be regenerated, so Regeneration$ ones don't apply (701.19c). */
hooks.destroying = (s, id, noRegen) => guard(s, s.objs[id] || { def: null }, () => {
  const o = s.objs[id];
  const c = o && candidates(s, o, 'Destroy').find(c => !applied.has(c.k) && !(c.r.Regeneration === 'True' && noRegen) && (!c.r.ValidCard || valid(s, id, c.r.ValidCard, sourceSa(s, c))) && conditionsHold(s, sourceSa(s, c), c.r)); // shortcut: the first that applies (616.1 lets its controller choose)
  return !!c && runOnce(s, c, 'replaced', id, o.ctrl);
});
support('repl:DamageDone.ValidCause', 'repl:DamageDone.CauseIsSource', 'repl:DamageDone.CheckDefinedPlayer'); // the last: conditionsHold
support('repl:Destroy', ...['ActiveZones', 'ValidCard', 'ReplaceWith', 'Regeneration', 'Description'].map(p => `repl:Destroy.${p}`));
hooks.keywordAction = (s, event, id) => guard(s, s.objs[id] || { def: null }, () => {
  const o = s.objs[id];
  if (!o) return false;
  const c = candidates(s, o, event).find(c => !applied.has(c.k) && valid(s, id, c.r.ValidExplorer || c.r.ValidCard || 'Card', sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
  return !!c && runOnce(s, c, 'replaced', id, o.ctrl);
});
/** 614.1 "as you cascade, you may …" (Averna): each Cascade replacement of the cascading player runs with the exiled cards as ReplacedCards. */
hooks.cascading = (s, seat, cards) => guard(s, { def: null }, () => {
  for (const c of candidates(s, null, 'Cascade')) if (!applied.has(c.k) && (!c.r.ValidPlayer || valid(s, playerRef(seat), c.r.ValidPlayer, sourceSa(s, c))) && conditionsHold(s, sourceSa(s, c), c.r)) runOnce(s, c, 'replacedCards', cards, seat);
});
support('repl:Cascade', 'repl:Cascade.ValidPlayer', 'repl:Cascade.ActiveZones', 'repl:Cascade.ReplaceWith', 'repl:Cascade.ReplacementResult', 'defined:ReplacedCards');
support('repl:Moved.EffectZone', 'repl:Moved.Cycling'); // EffectZone$ Command: an emblem's replacement (Jaya Ballard); effects in the command zone are always candidates
support('repl:Explore', 'repl:Explore.ActiveZones', 'repl:Explore.ValidExplorer', 'repl:Explore.ReplaceWith', 'repl:Connive', 'repl:Connive.ActiveZones', 'repl:Connive.ValidCard', 'repl:Connive.ReplaceWith');

/** 614.1: "if an opponent would draw two or more cards, instead …" (Alms Collector): the whole draw of n cards is replaced; each effect once. */
hooks.drawingCards = (s, seat, n) => guard(s, { def: null }, () => {
  const ref = playerRef(seat), done = new Set();
  for (;;) {
    const list = candidates(s, null, 'DrawCards').filter(c => !done.has(c.k) && !applied.has(c.k) && guard(s, c.src, () => {
      const sa = sourceSa(s, c);
      return (!c.r.ValidPlayer || valid(s, ref, c.r.ValidPlayer, sa)) && (!c.r.Number || CMP[c.r.Number.slice(0, 2)](n, +c.r.Number.slice(2))) && conditionsHold(s, sa, c.r);
    }));
    if (!list.length) return false;
    const c = pick(s, seat, list);
    done.add(c.k);
    if (runOnce(s, c, 'replacingDraw', { seat, n }, seat)) return true;
  }
});

/**
 * 614.1: life about to be gained (event 'GainLife') or lost ('LifeReduced', also through damage: opts.damage) by seat: the new amount.
 * Each applicable effect once, in the order the player chooses (616.1).
 */
hooks.lifeChanging = (s, seat, n, event, opts = {}) => guard(s, { def: null }, () => {
  const d = { seat, n }, done = new Set(), ref = playerRef(seat);
  const applies = c => {
    const r = c.r, sa = sourceSa(s, c);
    if ((r.ValidPlayer && !valid(s, ref, r.ValidPlayer, sa)) || (r.PlayerTurn === 'True' && s.turn.active !== sa.ctrl)) return false;
    if (r.Monarch === 'True' && !s.players[sa.ctrl].monarch) return false;
    if (r.SourceController === 'True' && (opts.src == null || obj(s, opts.src)?.ctrl !== seat)) return false; // "cause its controller to gain life" (Rain of Gore) // "as long as you're the monarch" (Archon of Coronation)
    if ((r.IsDamage && (r.IsDamage === 'True') !== !!opts.damage) || (r.ValidSource && (opts.src == null || !valid(s, opts.src, r.ValidSource, sa)))) return false;
    if (r.Result && !CMP[r.Result.slice(0, 2)](s.players[seat].life - d.n, +r.Result.slice(2))) return false; // "damage that would reduce your life total to less than 1" (Angel's Grace)
    return conditionsHold(s, sa, r);
  };
  while (d.n > 0) {
    const list = candidates(s, null, event).filter(c => !done.has(c.k) && !applied.has(c.k) && (guard(s, c.src, () => applies(c)) || (done.add(c.k), false)));
    if (!list.length) break;
    const c = pick(s, seat, list);
    done.add(c.k);
    if (c.r.Prevent === 'True' || c.r.Layer === 'CantHappen') return 0; // "damage doesn't cause you to lose life"
    d.updated = false;
    if (runOnce(s, c, 'replacingLife', d, seat) && !d.updated) d.n = 0; // replaced by something else entirely
  }
  return d.n;
});

const WUBRG = ['W', 'U', 'B', 'R', 'G'], LETTER = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C' };
const letter = (x, src) => (x === 'Chosen' ? src.chosen?.color : LETTER[x] || x);

/**
 * 106.12, 614.1: "if you tap a permanent for mana, it produces three times as much / {C} instead / B instead" (Event$ ProduceMana,
 * ReplaceMana): the mana options of o's ability with {T} in its cost, as they are after replacement. A pure function of the state,
 * so the payment plan (mana.js manaAbilities) and the mana added agree.
 * shortcut: several replacements apply in the order of the permanents, not in an order the player chooses (616.1).
 */
hooks.producingMana = (s, o, opts) => {
  for (const c of candidates(s, o, 'ProduceMana')) {
    const r = c.r, sa = sourceSa(s, c), rm = paramsOf(def(c.src.def)?.faces[c.src.face || 0], r.ReplaceWith) || {};
    if (apiOf(rm) !== 'ReplaceMana' || r.ValidSA || !guard(s, c.src, () => (!r.ValidCard || valid(s, o.id, r.ValidCard, sa)) && (!r.ValidActivator || valid(s, playerRef(o.ctrl), r.ValidActivator, sa)) && conditionsHold(s, sa, r))) continue;
    const ok = opt => !r.ManaAmount || CMP[r.ManaAmount.slice(0, 2)](opt.length, +r.ManaAmount.slice(2));
    opts = opts.flatMap(opt => {
      if (!ok(opt)) return [opt];
      if (rm.ReplaceMana) return rm.ReplaceMana === 'Any' ? WUBRG.map(x => [x]) : [rm.ReplaceMana.split(/\s+/).map(x => letter(x, c.src))]; // all of it becomes this
      if (rm.ReplaceType === 'Any') return WUBRG.map(x => opt.map(() => x)); // shortcut: all of it one color, not each mana its own
      if (rm.ReplaceType) return [opt.map(() => letter(rm.ReplaceType, c.src))];
      if (rm.ReplaceColor) { const to = letter(rm.ReplaceColor, c.src), only = rm.ReplaceOnly?.split(/\s+/) || WUBRG; return to ? [opt.map(x => (only.includes(x) ? to : x))] : [opt]; }
      if (rm.ReplaceAmount) return [opt.flatMap(x => Array(+rm.ReplaceAmount).fill(x))];
      return [opt];
    });
  }
  return opts.map(o => o.join()).filter((k, i, all) => all.indexOf(k) === i).map(k => k.split(','));
};
support('repl:ProduceMana', ...['ActiveZones', 'ValidActivator', 'ValidCard', 'ManaAmount', 'ReplaceWith', 'Secondary'].map(p => `repl:ProduceMana.${p}`),
  'api:ReplaceMana', ...['ReplaceAmount', 'ReplaceType', 'ReplaceMana', 'ReplaceColor', 'ReplaceOnly'].map(p => `api:ReplaceMana.${p}`));

/**
 * 614.1: a number about to be used for seat's event ('Mill': cards milled, 'Proliferate': times): the new number ("mill twice that many",
 * "proliferate twice instead"). Each applicable effect once, in the order the player chooses (616.1).
 */
hooks.replacingNumber = (s, event, seat, n, more = {}) => guard(s, { def: null }, () => {
  const d = Object.assign(more, { seat, n }), done = new Set(), ref = playerRef(seat);
  const applies = c => { const sa = sourceSa(s, c); return (!c.r.ValidPlayer || valid(s, ref, c.r.ValidPlayer, sa)) && (!c.r.ValidSpell || (d.spell != null && valid(s, d.spell, c.r.ValidSpell, sa))) && conditionsHold(s, sa, c.r); };
  while (d.n > 0) {
    const list = candidates(s, null, event).filter(c => !done.has(c.k) && !applied.has(c.k) && (guard(s, c.src, () => applies(c)) || (done.add(c.k), false)));
    if (!list.length) break;
    const c = pick(s, seat, list);
    done.add(c.k);
    runOnce(s, c, 'replacingNumber', d, seat);
  }
  return d.n;
}) ?? n;
support(...['Mill', 'Proliferate', 'Scry', 'RollDice', 'CopySpell'].flatMap(e => [`repl:${e}`, ...['ActiveZones', 'ValidPlayer', 'ReplaceWith'].map(p => `repl:${e}.${p}`)]), 'repl:CopySpell.ValidSpell', 'count:ReplaceCount.Amount', 'count:ReplaceCount.Number', 'count:ReplaceCount.Num', 'count:ReplaceCount.Ignore');

/** 701.27, 708.8: "As this creature transforms into …" (Sephiroth's emblem), "As this is turned face up, put five +1/+1 counters on it" (Hooded Hydra): its own replacement, applied as it turns over. */
const turning = event => (s, o) => guard(s, o, () => {
  for (const c of candidates(s, o, event).filter(c => c.src.id === o.id && c.r.ReplaceWith)) {
    if (c.r.Optional === 'True' && !ask(s, { seat: o.ctrl, kind: 'yesno', prompt: `${c.r.Description || 'Ersatzeffekt anwenden'}?`, default: true })) continue; // "you may choose another creature" (Vesuvan Shapeshifter)
    execute(s, sourceSa(s, c), nodes(sourceSa(s, c).face, c.r.ReplaceWith));
  }
});
/** "As long as enchanted creature is face down, it can't be turned face up" (Event$ TurnFaceUp | Layer$ CantHappen: Unable to Scream). */
export const cantTurnFaceUp = (s, o) => candidates(s, o, 'TurnFaceUp').some(c => c.r.Layer === 'CantHappen' && valid(s, o.id, c.r.ValidCard || 'Card.Self', sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
hooks.transformed = turning('Transform');
hooks.turnedFaceUp = turning('TurnFaceUp');
hooks.cantTurnFaceUp = (s, o) => cantTurnFaceUp(s, o);
support(...['Transform', 'TurnFaceUp'].flatMap(e => [`repl:${e}`, `repl:${e}.ValidCard`, `repl:${e}.ReplaceWith`, `repl:${e}.ActiveZones`]), 'repl:TurnFaceUp.Layer', 'repl:TurnFaceUp.Optional', 'repl:TurnFaceUp.ReplacementResult'); // ReplacementResult$: Forge bookkeeping

/** "This permanent doesn't untap during your untap step" (Event$ Untap | Layer$ CantHappen). */
export const cantUntap = (s, o) => candidates(s, o, 'Untap').some(c => c.r.Layer === 'CantHappen' && untapApplies(s, o, c));
/** 614.1 "If this creature would untap during your untap step, remove a +1/+1 counter from it instead" (Bewitching Leechcraft): true if replaced. */
export function untapReplaced(s, o) {
  const c = candidates(s, o, 'Untap').find(c => c.r.Layer !== 'CantHappen' && c.r.ReplaceWith && untapApplies(s, o, c));
  if (c) execute(s, sourceSa(s, c, { replaced: o.id }), nodes(sourceSa(s, c).face, c.r.ReplaceWith));
  return !!c;
}
function untapApplies(s, o, c) {
  return valid(s, o.id, c.r.ValidCard || 'Card.Self', sourceSa(s, c)) &&
    (!c.r.ValidStepTurnToController || (c.r.ValidStepTurnToController === 'You' ? s.turn.active === o.ctrl : valid(s, playerRef(s.turn.active), c.r.ValidStepTurnToController, sourceSa(s, c)))) && conditionsHold(s, sourceSa(s, c), c.r); // "during your next untap step" (Player.Activator)
}

/** 500.4, 614.1: "if you would lose unspent mana, that mana becomes colorless instead" (Event$ LoseMana, ReplaceMana): the color it becomes, or null. */
const MANA_WORD = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C' };
export function lostManaBecomes(s, seat) {
  const c = candidates(s, null, 'LoseMana').find(c => v(s, playerRef(seat), c.r.ValidPlayer, sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
  const t = c && paramsOf(def(c.src.def)?.faces[c.src.face || 0], c.r.ReplaceWith)?.ReplaceType;
  return t ? MANA_WORD[t] || t : null;
}
support(...['', '.ValidPlayer', '.ReplacementResult', '.ReplaceWith', '.ActiveZones'].map(p => `repl:LoseMana${p}`));

/** 614.1b, 614.10: "skip your draw step" (Event$ BeginPhase | Phase$ Draw | Skip$ True). */
export const skipsStep = (s, step) => candidates(s, null, 'BeginPhase').some(c => c.r.Skip === 'True' && c.r.Phase && inPhases(step, c.r.Phase)
  && v(s, playerRef(s.turn.active), c.r.ValidPlayer, sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
/** 614.10: "if an opponent would begin an extra turn, that player skips that turn instead" (Trouble in Pairs). */
export const skipsExtraTurn = (s, seat) => candidates(s, null, 'BeginTurn').some(c => c.r.Skip === 'True' && c.r.ExtraTurn === 'True'
  && v(s, playerRef(seat), c.r.ValidPlayer, sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
support('repl:BeginTurn', ...['ActiveZones', 'ValidPlayer', 'ExtraTurn', 'Skip'].map(p => `repl:BeginTurn.${p}`));
support('repl:BeginPhase', ...['ActiveZones', 'ValidPlayer', 'Phase', 'Skip'].map(p => `repl:BeginPhase.${p}`));

/** 104.3, 104.2: "you can't lose the game", "your opponents can't win the game" (Event$ GameLoss/GameWin | Layer$ CantHappen). Conceding still works (104.3a). */
const cantHappen = (s, seat, ev, why) => candidates(s, null, ev).some(c => c.r.Layer === 'CantHappen' && (!c.r.ValidLoseReason || c.r.ValidLoseReason === why) && v(s, playerRef(seat), c.r.ValidPlayer, sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
hooks.cantLose = (s, seat, why) => cantHappen(s, seat, 'GameLoss', why); // why: "for having 0 or less life" (ValidLoseReason$ LifeReachedZero, Pact Weapon)
hooks.cantWin = (s, seat) => cantHappen(s, seat, 'GameWin');
/** "Stun counters can't be removed from permanents your opponents control" (Event$ RemoveCounter | Layer$ CantHappen). */
hooks.cantRemoveCounter = (s, id, kind) => !!s.objs[id] && candidates(s, s.objs[id], 'RemoveCounter').some(c => c.r.Layer === 'CantHappen' && (!c.r.ValidCounterType || c.r.ValidCounterType === kind)
  && valid(s, id, c.r.ValidCard || 'Card.Self', sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
/** "If damage dealt to a planeswalker … would result in all loyalty counters on it being removed, instead all but one are removed" (Deification): how many are removed. */
hooks.removingCounters = (s, id, kind, n, opts = {}) => guard(s, s.objs[id] || { def: null }, () => {
  const o = s.objs[id], has = o?.counters?.[kind] || 0, d = { n: has - Math.min(n, has) }; // d.n: how many are left (Result$)
  for (const c of candidates(s, o, 'RemoveCounter').filter(c => c.r.ReplaceWith && !applied.has(c.k) && (!c.r.ValidCounterType || c.r.ValidCounterType === kind) && (c.r.IsDamage !== 'True' || opts.damage))) {
    const sa = sourceSa(s, c), m = (c.r.Result || '').match(/^(EQ|NE|LT|LE|GT|GE)(.+)$/);
    if (valid(s, id, c.r.ValidCard || 'Card.Self', sa) && (!m || CMP[m[1]](d.n, amount(s, sa, m[2]))) && conditionsHold(s, sa, c.r)) runOnce(s, c, 'replacingNumber', d, c.src.ctrl);
  }
  return Math.max(0, has - d.n);
});
support('repl:RemoveCounter', ...['ActiveZones', 'ValidCard', 'ValidCounterType', 'Layer', 'Result', 'IsDamage', 'ReplaceWith', 'Description'].map(p => `repl:RemoveCounter.${p}`));
/** 614.1: "if you would lose the game, instead …" (The Golden Throne): true if the loss was replaced. */
hooks.replacingLoss = (s, seat) => guard(s, { def: null }, () => {
  const list = candidates(s, null, 'GameLoss').filter(c => c.r.ReplaceWith && !applied.has(c.k) && v(s, playerRef(seat), c.r.ValidPlayer, sourceSa(s, c)) && conditionsHold(s, sourceSa(s, c), c.r));
  return list.length > 0 && runOnce(s, pick(s, seat, list), 'replacingLoss', { player: seat }, seat);
});
for (const e of ['GameLoss', 'GameWin']) support(`repl:${e}`, ...['ActiveZones', 'ValidPlayer', 'Layer', 'Secondary'].map(p => `repl:${e}.${p}`));
support('repl:GameLoss.ValidLoseReason', 'valid:LifeReachedZero', 'valid:Milled');
support('repl:GameLoss.ReplaceWith');

/** "This spell can't be countered" (Event$ Counter | Layer$ CantHappen). */
hooks.uncounterable = (s, o, cause) => candidates(s, o, 'Counter').some(c => c.r.Layer === 'CantHappen' && v(s, o.id, c.r.ValidCard, sourceSa(s, c)) &&
  v(s, o.id, c.r.ValidSA, sourceSa(s, c)) && (!c.r.ValidCause || (cause != null && valid(s, cause, c.r.ValidCause, sourceSa(s, c)))) && conditionsHold(s, sourceSa(s, c), c.r)); // ValidCause: "by blue or black spells" (Autumn's Veil)
const v = (s, id, expr, sa) => !expr || valid(s, id, expr, sa);
/** 614.1: "if a spell or ability you control would counter a spell, instead exile that spell …" (Guile): true if replaced. */
hooks.countering = (s, o, cause) => guard(s, o, () => {
  const c = candidates(s, o, 'Counter').find(c => c.r.ReplaceWith && !applied.has(c.k) && v(s, o.id, c.r.ValidCard, sourceSa(s, c)) && v(s, o.id, c.r.ValidSA, sourceSa(s, c))
    && (!c.r.ValidCause || (cause != null && valid(s, cause, c.r.ValidCause, sourceSa(s, c)))) && conditionsHold(s, sourceSa(s, c), c.r)); // shortcut: the first that applies (616.1)
  return !!c && runOnce(s, c, 'replaced', o.id, c.src.ctrl);
});

/** "As CARDNAME becomes attached to a creature, choose …" (Psychic Paper, Sanctuary Blade): the choice is made as it happens, then it is attached. */
hooks.attaching = (s, o, to) => guard(s, o, () => {
  for (const c of candidates(s, o, 'Attached').filter(c => c.r.ReplaceWith && !applied.has(c.k) && v(s, o.id, c.r.ValidCard, sourceSa(s, c)) && v(s, to, c.r.ValidTarget, sourceSa(s, c)))) runOnce(s, c, 'replaced', o.id, c.src.ctrl);
});
support('repl:Attached', ...['ValidCard', 'ValidTarget', 'ReplaceWith', 'ActiveZones', 'Description'].map(p => `repl:Attached.${p}`));

// shortcut: ExecuteMode$ PerTarget/PerSource (Forge groups simultaneous damage by recipient or source) runs once per damage event here: same totals, more events; group if a trigger counts them
support('repl:DamageDone.ExecuteMode');
support('repl:Counter', ...['ValidCard', 'ValidSA', 'Layer', 'ActiveZones', 'Secondary', 'ValidCause', 'ReplaceWith', 'Description'].map(p => `repl:Counter.${p}`));
support('kw:ETBReplacement', ...['ExcludeDestination', 'ValidCard', 'ValidLKI', 'Destination', 'Origin', 'ReplaceWith', 'ReplacementResult', 'ActiveZones', 'Layer', 'DayTime', 'Prevent', 'Discard', 'EffectOnly', 'Optional', 'ValidCause', 'Fizzle'].map(p => `repl:Moved.${p}`), 'repl:Moved',
  'repl:DamageDone', ...['ValidSource', 'ValidTarget', 'IsCombat', 'DamageAmount', 'Prevent', 'PreventionEffect', 'ReplaceWith', 'ReplacementResult', 'ActiveZones', 'AlwaysReplace', 'DamageTarget', 'PlayerTurn'].map(p => `repl:DamageDone.${p}`),
  'repl:Untap', ...['ValidCard', 'ValidStepTurnToController', 'Layer', 'ActiveZones', 'Secondary', 'ReplaceWith'].map(p => `repl:Untap.${p}`),
  ...['CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentDefined', 'Condition'].map(c => `repl:*.${c}`),
  'repl:AddCounter', ...['ActiveZones', 'ValidCard', 'ValidCounterType', 'ValidPlayer', 'ValidObject', 'ReplaceWith', 'EffectOnly', 'Optional', 'ValidSource', 'ValidCause'].map(p => `repl:AddCounter.${p}`),
  'repl:CreateToken', ...['ActiveZones', 'ValidToken', 'ValidPlayer', 'PlayerTurn', 'ReplaceWith', 'EffectOnly', 'Optional', 'Layer'].map(p => `repl:CreateToken.${p}`),
  'repl:Draw', ...['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Optional', 'NotFirstCardInDrawStep', 'Prevent', 'ActivePhases', 'PlayerTurn', 'FirstExtraCardDrawnThisTurn'].map(p => `repl:Draw.${p}`), 'kw:Dredge',
  'repl:DrawCards', ...['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Number'].map(p => `repl:DrawCards.${p}`),
  ...['GainLife', 'LifeReduced'].flatMap(e => [`repl:${e}`, ...['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'PlayerTurn', 'IsDamage', 'ValidSource', 'Prevent', 'Result', 'Monarch', 'Layer', 'SourceController'].map(p => `repl:${e}.${p}`)]));
