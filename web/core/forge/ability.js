// Running Forge abilities: the ability tree (SubAbility chain), targets (115, 601.2c, 608.2b) and resolution (608.2c).
// A stack object stores {ab, face, targets: {nodeKey: [ref]}, x}; at runtime it becomes an "sa" with helpers.
import { svarParams } from './parse.js';
import { support, SUPPORTED } from './registry.js';
import { valid, amount, defined, conditionsHold, CMP } from './eval.js';
import { ch, hasKw, is, log, living, thisTurn } from '../state.js';
import { obj } from '../zones.js';
import { isPlayerRef, seatOf, playerRef, protectedFrom, hexproofFrom } from '../ops.js';
import { ask, Ask, Illegal } from '../ask.js';
import { int } from '../rng.js';
import { def, TYPE_WORDS } from '../db.js';
import { manual } from '../manual.js';
import { nodeFeatures, missing } from './features.js';
import { kwParams } from '../keywords.js';
import { readOnly, playerKeywords, playerProtected, activeStatics } from '../statics.js';

const EFFECTS = {};

/**
 * Register an effect type: effect('Draw', ['NumCards', 'Defined'], (s, sa, p) => …).
 * The listed parameters become supported features ("api:Draw.NumCards").
 */
export function effect(api, paramNames, fn) {
  EFFECTS[api] = fn;
  support(`api:${api}`, ...paramNames.map(p => `api:${api}.${p}`));
}

// Parameters every effect understands (handled here).
support('api:*.XMin'); // "X can't be 0" (Katara): the lowest X to announce (game.js chooseX)
support('api:*.ShowCurrentCard'); // which card a prompt shows: the UI names it anyway
support('api:*.TargetingPlayer', 'api:*.TargetingPlayerControls');
support(...['ValidAfterStack', 'TargetsWithRelatedProperty', 'TargetsWithSharedCardType', 'TargetsWithSharedTypes', 'SubAbility', 'ValidTgts', 'TargetMin', 'TargetMax', 'TargetType', 'TgtZone', 'TargetUnique', 'TargetsWithSameController', 'TargetsWithDifferentControllers', 'TargetsWithoutSameCreatureType', 'TargetsWithDifferentCMC', 'TargetsWithDifferentNames', 'TargetsWithEqualToughness', 'TargetsWithDefinedController', 'TargetsWithSameCreatureType', 'TargetsWithSameCardType', 'MaxTotalTargetCMC', 'MaxTotalTargetPower', 'TargetsForEachPlayer', 'TargetValidTargeting', 'TargetsWithControllerProperty', 'Cost', 'RememberObjects', 'RememberTargets', 'ForgetOtherTargets', 'StackDescription', 'SpellDescription', 'XMax']
  .map(p => `api:*.${p}`));

export const apiOf = p => p.SP || p.AB || p.DB || p.ST || null; // ST$: an effect's ability (game.js activatedAbilities)

/** Params of an ability key on a face: 'A2' -> face.abilities[2]; svar name -> parsed svar. */
export function paramsOf(face, k) {
  if (/^A\d+$/.test(k)) return face.abilities[+k.slice(1)];
  if (k === 'L') return { AB: 'Mana', Cost: 'T' };
  if (k.startsWith('K:')) return kwParams(k.slice(2)); // keyword abilities (702)
  return face.svars[k] ? svarParams(face.svars[k]) : null;
}

/** The ability tree in execution order: [{key, p}] (root then SubAbility chain). */
export function nodes(face, rootKey, root = paramsOf(face, rootKey)) {
  const out = [];
  for (let k = rootKey, p = root, guard = 0; p && guard < 50; guard++) {
    out.push({ key: k, p });
    k = p.SubAbility;
    p = k ? svarParams(face.svars[k] || '') : null;
  }
  return out;
}

/**
 * Runtime spell ability. stackObj: a spell (card on the stack) or ability object; for abilities that do not use
 * the stack (mana abilities) a plain {src, ctrl, def, face, ab} works too.
 */
export function runtime(s, so) {
  const d = def(so.def);
  let face = d.faces[so.face || 0];
  const o0 = s.objs[so.src ?? so.id], stored = o0?.announced ? { ...o0.stored, ...o0.announced } : o0?.stored; // values the card noted (StoreSVar) or announced as it was cast (601.2b)
  if (so.extraSvars || stored) face = { ...face, svars: { ...face.svars, ...so.extraSvars, ...stored } }; // keyword abilities bring their own svars
  const sa = {
    src: so.src ?? so.id, ctrl: so.ctrl, def: so.def, face, faceIndex: so.face || 0, svars: face.svars, extraSvars: so.extraSvars || null, ab: so.ab, trig: so.data || null, id: so.id,
    targets: so.targets || {}, divided: so.divided || {}, x: so.x || 0, remembered: [...(so.remembered || [])], sacrificed: so.sacrificed || [], ...(so.counterPut && { counterPut: so.counterPut }), costMana: so.costMana, manaFrom: so.manaFrom, collected: so.collected || [], discarded: so.discarded || [], exiled: so.exiled || [], tapped: so.tapped || [], returned: so.returned || [], revealed: so.revealed || [], costCounters: so.costCounters || 0, rememberedNumber: so.rememberedNumber ?? null, chain: [], cur: null,
    self: so.ability || so.zone !== 'stack' ? null : so.id, // 115.5: a spell can't target itself
  };
  if (so.host != null) sa.host = so.host; // OriginalHost: the card that granted this ability (613.1f)
  sa.targetsFor = () => { for (let i = sa.chain.length - 1; i >= 0; i--) if (sa.targets[sa.chain[i]]) return sa.targets[sa.chain[i]]; return []; };
  sa.parentTargets = () => { for (let i = sa.chain.length - 2; i >= 0; i--) if (sa.targets[sa.chain[i]]) return sa.targets[sa.chain[i]]; return []; }; // the nearest node above the current one (the last in chain) with targets
  return sa;
}

/** 700.2d: a mode chosen more than once runs once per choice, each time with its own targets (keys "Mode#2"). */
export const modeNodes = (face, modes) => { const seen = {}; return modes.flatMap(m => { const n = seen[m] = (seen[m] || 0) + 1; return nodes(face, m).map(x => (n > 1 ? { ...x, key: `${x.key}#${n}` } : x)); }); };
/** "You may choose the same mode more than once": n modes asked one at a time; returns option indices. */
export const repeatModes = (s, seat, prompt, opts, n) => Array.from({ length: n }, (_, k) =>
  ask(s, { seat, kind: 'mode', prompt: `${prompt} (${k + 1}/${n})`, options: opts, min: 1, max: 1, default: [opts[k % opts.length].i] })[0]);

/** The nodes a stack object runs: its chosen modes (700.2) or its ability. */
export function treeOf(so) {
  let face = def(so.def).faces[so.face || 0];
  if (so.extraSvars) face = { ...face, svars: { ...face.svars, ...so.extraSvars } }; // keyword abilities bring their own svars
  const tree = so.modes ? modeNodes(face, so.modes) : so.ab ? nodes(face, so.ab) : [];
  return so.awaken ? [...tree, ...nodes(face, 'AwakenPut')] : tree; // 702.113a: the awaken part comes last
}

/** Characteristics of the source for protection/hexproof checks: the spell itself or the ability's source (LKI). */
function sourceChars(s, sa) {
  const o = obj(s, sa.src);
  return !o ? { colors: [], types: [], keywords: [] } : s.objs[sa.src] ? { ...ch(s, o), ctrl: o.ctrl } : o;
}

/** 115, 702.11 hexproof, 702.18 shroud, 702.16b protection: can sa target ref? */
export function canTarget(s, ref, sa) {
  if (isPlayerRef(ref)) { // 702.11d, 702.18d, 702.16b: a player with hexproof, shroud or protection
    const seat = seatOf(ref), kws = playerKeywords(s, seat);
    return !s.players[seat].lost && !kws.includes('Shroud') && !(kws.includes('Hexproof') && seat !== sa.ctrl && !ignoresHexproof(s, ref, sa)) && !playerProtected(s, seat, sourceChars(s, sa), sa.ctrl) && !cantTarget(s, ref, sa, null);
  }
  const o = s.objs[ref];
  if (!o) return false;
  if (cantTarget(s, ref, sa, o.zone)) return false;
  if (o.zone !== 'battlefield') return true;
  const c = ch(s, o);
  if (hasKw(c, 'Shroud')) return false;
  if (o.ctrl !== sa.ctrl && hexproofFrom(s, c, sourceChars(s, sa)) && !ignoresHexproof(s, ref, sa)) return false; // 702.11b
  if (protectedFrom(s, c, sourceChars(s, sa))) return false;
  return true;
}

const ZONES = { Battlefield: 'battlefield', Stack: 'stack', Graveyard: 'graveyard', Exile: 'exile', Hand: 'hand' };

/** Static "can't be the target of [spells/abilities] [from sources] [an opponent controls]" (Forge CantTarget; AffectedZone$, battlefield by default). */
function cantTarget(s, ref, sa, zone) {
  const sts = activeStatics(s, 'CantTarget');
  if (!sts.length) return false;
  const kind = sa.self != null ? 'Spell' : s.objs[sa.id]?.trigger || sa.trig ? 'Triggered' : 'Activated';
  return sts.some(({ st, sa: own }) => (zone == null || (st.AffectedZone || 'Battlefield').split(',').some(z => ZONES[z.trim()] === zone))
    && (!st.ValidTarget || valid(s, ref, st.ValidTarget, own)) && (!st.ValidSA || st.ValidSA.split(',').some(k => k.trim() === kind))
    && (!st.ValidSource || (obj(s, sa.src) && valid(s, sa.src, st.ValidSource, own))) && (!st.Activator || valid(s, playerRef(sa.ctrl), st.Activator, own)));
}
support('static:CantTarget', ...['ValidTarget', 'ValidSA', 'ValidSource', 'Activator', 'AffectedZone'].map(k => `static:CantTarget.${k}`));
/** "… can be the targets of spells and abilities you control as though they didn't have hexproof" (Detection Tower, Glaring Spotlight). */
const ignoresHexproof = (s, ref, sa) => activeStatics(s, 'IgnoreHexproof').some(({ st, sa: own }) => (!st.Activator || valid(s, playerRef(sa.ctrl), st.Activator, own))
  && (!st.ValidEntity || st.ValidEntity.split(',').some(v => valid(s, ref, v.trim(), own))));
support('static:IgnoreHexproof', 'static:IgnoreHexproof.Activator', 'static:IgnoreHexproof.ValidEntity');

/** Candidate targets of a node. */
export const targetOptions = (s, sa, p, targeting = true) => readOnly(s, () => optionsOf(s, sa, p, targeting));
function optionsOf(s, sa, p, targeting) {
  const zones = p.TgtZone ? p.TgtZone.split(',').map(z => ZONES[z.trim()]) : /Spell|Activated|Triggered/.test(p.TargetType || '') ? ['stack']
    : apiOf(p) === 'ChangeZone' && p.Origin && !p.Origin.includes('Battlefield') ? p.Origin.split(',').map(z => ZONES[z.trim()]).filter(Boolean) : ['battlefield']; // "target creature card from your graveyard"
  const ids = zones.flatMap(z => (z === 'graveyard' || z === 'hand' ? s.players.flatMap(pl => pl[z]) : s[z]));
  if (zones.includes('stack') && p.TargetType && !/Activated|Triggered|SpellAbility/.test(p.TargetType)) ids.splice(0, ids.length, ...ids.filter(id => !s.objs[id].ability));
  const tt = (p.TargetType || '').split(',').map(x => x.trim()); // "Spell.singleTarget", "Activated.YouCtrl": properties of the spell or ability
  if (zones.includes('stack') && tt.some(x => x.includes('.'))) ids.splice(0, ids.length, ...ids.filter(id => tt.some(x => !x.includes('.') || valid(s, id, `Card.${x.slice(x.indexOf('.') + 1)}`, sa))));
  const refs = [...living(s).map(playerRef), ...ids];
  const after = p.ValidAfterStack?.startsWith('Ability.IsTargeting ') && p.ValidAfterStack.slice(20); // "target opponent who had more life than you as you activated" (Keepers); shortcut: checked while choosing, not after the costs are paid (601.2h), upgrade for a cost that changes it
  return refs.filter(r => r !== sa.self && valid(s, r, p.ValidTgts, sa) && (!targeting || canTarget(s, r, sa)) && (!after || valid(s, r, after, sa))
    && (!p.TargetValidTargeting || Object.values(s.objs[r]?.targets || {}).flat().some(t => valid(s, t, p.TargetValidTargeting, sa))) // "target spell that targets you"
    && (!p.TargetsWithControllerProperty || ctrlProperty(s, r, p.TargetsWithControllerProperty))
    && (!p.TargetsWithSharedCardType || (!isPlayerRef(r) && (ws => !ws.length || ws.some(w => ch(s, obj(s, w)).types.some(t => ch(s, s.objs[r]).types.includes(t) && (!p.TargetsWithSharedTypes || p.TargetsWithSharedTypes.split(',').includes(t))))))(defined(s, sa, p.TargetsWithSharedCardType).filter(w => !isPlayerRef(w) && obj(s, w)))) // TargetsWithSharedTypes$: only these types count (Legerdemain) // "a permanent … that shares a card type with it" (Daring Thief)
    && (!p.TargetsWithRelatedProperty || relatedOk(s, sa, r, p)) // "with less or equal mana value" (Puca's Mischief)
    && (!p.TargetsWithDefinedController || (!isPlayerRef(r) && (seats => !seats.length && !sa.chain?.length || seats.includes(s.objs[r].zone === 'battlefield' ? s.objs[r].ctrl : s.objs[r].owner))(definedSeats(s, sa, p.TargetsWithDefinedController))))); // the precheck (no chain yet) doesn't know the parent's target
}
/** TargetsWithRelatedProperty$ LECMC / LEPower: compared with the object of Defined$ (the parent's target); without one yet (the precheck) anything goes. */
function relatedOk(s, sa, r, p) {
  const m = p.TargetsWithRelatedProperty.match(/^(EQ|NE|LT|LE|GT|GE)(CMC|Power)$/);
  if (!m) throw new Error(`TargetsWithRelatedProperty$ ${p.TargetsWithRelatedProperty} nicht unterstützt`);
  const of = x => (m[2] === 'CMC' ? ch(s, x).cmc : ch(s, x).p), ref = (defined(s, sa, p.Defined || 'ParentTarget') || []).map(x => !isPlayerRef(x) && obj(s, x)).find(Boolean);
  return isPlayerRef(r) ? false : !ref || CMP[m[1]](of(s.objs[r]), of(ref));
}
/** Seats named by a Defined$ (players, or the controllers of objects): "target creature that player controls". */
const definedSeats = (s, sa, d) => defined(s, sa, d).map(r => (isPlayerRef(r) ? seatOf(r) : (obj(s, r) || s.lki[r])?.ctrl)).filter(x => x != null);
/** "with mana value less than or equal to the number of cards in its controller's graveyard" (Drown in the Loch). */
function ctrlProperty(s, r, prop) {
  const m = prop.match(/^(cmc|power)(EQ|NE|LT|LE|GT|GE)CardsInGraveyard$/);
  if (!m) throw new Error(`TargetsWithControllerProperty ${prop} nicht unterstützt`);
  const o = s.objs[r], c = o && ch(s, o);
  return !!c && CMP[m[2]](m[1] === 'cmc' ? c.cmc : c.p, s.players[o.ctrl].graveyard.length);
}

/** 702.96a overload: "target" becomes "each": every object that could have been chosen, decided on resolution (no targeting). */
export function overloadTargets(s, sa, tree) {
  for (const { key, p } of tree) if (p.ValidTgts) { sa.chain.push(key); sa.targets[key] = targetOptions(s, sa, p, false); sa.chain.pop(); }
}

/** 601.2c: choose targets for every node of the tree that targets. Throws Illegal if a required target is missing. */
/** payable(targets): false if the cost could not be paid with these targets (601.2f reductions that depend on them). */
/** keep: earlier targets by ability key, preselected if still possible (707.10c: a copy may keep any of its targets). */
export function chooseTargets(s, sa, tree, seat, payable = null, keep = null, optional = false, only = null) { // only: a filter on the new targets (ChangeTargets TargetRestriction$)
  for (const { key, p } of tree) {
    if (!p.ValidTgts) continue;
    const may = optional && !Object.keys(sa.targets).length; // "you may … target …": no target chosen = declined (stackTrigger)
    sa.chain.push(key);
    const all = targetOptions(s, sa, p).filter(r => !only || only(r));
    // "that player chooses target …" (Oath of Druids, The Abyss); "target creature of an opponent's choice they control" (Preacher): you choose the opponent, among those who have one (Fuzz 152)
    const choosers = p.TargetingPlayer ? defined(s, sa, p.TargetingPlayer).filter(isPlayerRef).map(seatOf) : [], able = p.TargetingPlayerControls === 'True' ? choosers.filter(c => all.some(r => s.objs[r]?.ctrl === c)) : choosers;
    const chooser = able.length > 1 ? able[ask(s, { seat, kind: 'mode', prompt: 'Welcher Spieler wählt das Ziel?', options: able.map((c, i) => ({ i, label: s.players[c].name })), min: 1, max: 1, default: [0] })[0]] : able[0] ?? choosers[0] ?? seat;
    const opts = all.filter(r => p.TargetingPlayerControls !== 'True' || s.objs[r]?.ctrl === chooser);
    const total = p.DividedAsYouChoose != null ? amount(s, sa, p.DividedAsYouChoose) : Infinity; // 601.2d: at least one to each target
    const min = p.TargetMin != null ? amount(s, sa, p.TargetMin) : 1, max = Math.max(min, Math.min(total, p.TargetMax != null ? amount(s, sa, p.TargetMax) : 1));
    const used = p.TargetUnique ? Object.values(sa.targets).flat().map(String) : [];
    const free = opts.filter(o => !used.includes(String(o)));
    if (free.length < min) throw new Illegal(`Keine gültigen Ziele (${p.TgtPrompt || p.ValidTgts})`);
    const ok = payable ? free.filter(t => payable([t])) : free;
    const shown = payable && max === 1 && ok.length >= min ? ok : free; // one target and a cost that depends on it: only the ones you can pay for (Ghostfire Blade)
    const old = keep?.[key]?.filter(r => free.some(o => String(o) === String(r)));
    const ctrls = v => v.map(r => (isPlayerRef(r) ? seatOf(r) : s.objs[r]?.zone === 'battlefield' ? s.objs[r].ctrl : s.objs[r]?.owner)); // "controlled by / in the graveyard of the same / different players"
    const cmcs = v => v.map(r => (isPlayerRef(r) ? null : ch(s, s.objs[r]).cmc)); // "each with a different mana value" (Agadeem's Awakening)
    const apart = v => (p.TargetsWithSameController && new Set(ctrls(v)).size > 1 ? 'Die Ziele müssen denselben Beherrscher haben'
      : (p.TargetsWithDifferentControllers || p.TargetsForEachPlayer) && new Set(ctrls(v)).size < v.length ? 'Die Ziele müssen verschiedene Beherrscher haben'
        : p.TargetsWithDifferentCMC && new Set(cmcs(v)).size < v.length ? 'Die Ziele brauchen verschiedene Manawerte'
        : p.TargetsWithDifferentNames && new Set(v.map(r => ch(s, s.objs[r]).name)).size < v.length ? 'Die Ziele brauchen verschiedene Namen' // Behold the Sinister Six!
        : p.TargetsWithEqualToughness && new Set(v.map(r => ch(s, s.objs[r]).t)).size > 1 ? 'Die Ziele brauchen gleiche Widerstandskraft' // V.A.T.S.
          : p.TargetsWithSameCreatureType && !shareCreatureType(s, v) ? 'Die Ziele müssen einen Kreaturtyp gemeinsam haben'
          : p.TargetsWithoutSameCreatureType && v.length > 1 && shareCreatureType(s, v) ? 'Die Ziele dürfen keinen Kreaturtyp gemeinsam haben' // Rivals' Duel (two targets)
          : p.TargetsWithSameCardType && v.length > 1 && !CARD_TYPES.some(t => v.every(r => ch(s, s.objs[r]).types.includes(t))) ? 'Die Ziele müssen einen Kartentyp gemeinsam haben' // "that share a permanent type" (Shifting Loyalties)
            : p.MaxTotalTargetCMC != null && cmcs(v).reduce((n, k) => n + (k || 0), 0) > amount(s, sa, p.MaxTotalTargetCMC) ? `Zusammen höchstens Manawert ${amount(s, sa, p.MaxTotalTargetCMC)}`
            : p.MaxTotalTargetPower != null && v.reduce((n, r) => n + (ch(s, s.objs[r]).p || 0), 0) > amount(s, sa, p.MaxTotalTargetPower) ? `Zusammen höchstens Stärke ${amount(s, sa, p.MaxTotalTargetPower)}` : null); // "with total mana value X or less", "total power 10 or less" (Nethroi)
    // "an opponent must choose at least one Flagbearer as a target if able" (Standard Bearer); shortcut: required in the first target slot that can take one, ValidSA$ read as "spells and activated abilities of an opponent"
    const flags = readOnly(s, () => (sa.trig || Object.values(sa.targets).flat().some(r => flagOf(s, sa, r)) ? [] : free.filter(r => flagOf(s, sa, r)))); // Fuzz 199: statics once, not per candidate
    const together = v => (flags.length && v.length && !v.some(r => flags.includes(r)) ? 'Mindestens ein Fahnenträger muss Ziel sein' : apart(v)); // none at all: "up to one" or declining a "may"
    const fit = v => { // a valid default: as many targets as v, filled up from the other options
      if (flags.length && !v.some(r => flags.includes(r))) v = [flags[0], ...v.slice(0, Math.max(0, v.length - 1))];
      if (!together(v)) return v;
      const out = [];
      for (const r of [...v, ...free]) if (out.length < v.length && !out.includes(r) && !together([...out, r])) out.push(r);
      return out;
    };
    if (p.TargetsAtRandom === 'True') { const pool = [...shown]; sa.targets[key] = Array.from({ length: Math.min(max, pool.length) }, () => pool.splice(int(s, pool.length), 1)[0]); continue; } // "target … at random": the game picks (seeded)
    sa.targets[key] = ask(s, { seat: chooser, kind: 'choose', prompt: `${srcName(s, sa)}${p.TgtPrompt || `Ziel wählen (${p.ValidTgts})`}${may ? ' – keins: verzichten' : ''}`, options: shown, min: may ? 0 : min, max: Math.min(max, shown.length), target: true, ...(sa.about && { about: sa.about }), harmful: harmful(p),
      default: fit(old?.length >= min && old.length <= max ? old : defaultTargets(s, sa, p, ok.length >= min ? ok : free, min)),
      validate: v => together(v) || (payable && !payable(v) ? 'Mit diesem Ziel sind die Kosten nicht bezahlbar' : null) });
    if (may && !sa.targets[key].length) { sa.declined = true; break; }
    if (total !== Infinity && sa.targets[key].length > (p.DividedUpTo === 'True' ? 0 : 1)) (sa.divided ||= {})[key] = divide(s, sa.targets[key], total, seat, p.DividedUpTo === 'True');
  }
  sa.chain = [];
  const spell = sa.id != null && s.objs[sa.id] && !s.objs[sa.id].ability;
  const by = s.turn ? (thisTurn(s).targetedBy ||= {}) : {}; // "for the first time each turn" (FirstTime$), valiant: by a spell or ability you control
  for (const r of new Set(Object.values(sa.targets).flat())) {
    const before = by[r] || [];
    by[r] = [...before, sa.ctrl];
    s.events.push({ type: 'BecomesTarget', target: r, source: sa.src, sa: sa.id, spell, first: !before.length, valiant: !before.includes(sa.ctrl) }); // 115.10, ward
  }
}

/** Is r a Flagbearer that a MustTarget static of an opponent of sa's controller points to? */
const flagOf = (s, sa, r) => !isPlayerRef(r) && s.objs[r]?.zone === 'battlefield' && activeStatics(s, 'MustTarget').some(({ st, sa: own }) => own.ctrl !== sa.ctrl && valid(s, r, st.ValidTarget, own));
support('static:MustTarget', 'static:MustTarget.ValidSA', 'static:MustTarget.ValidTarget', 'static:MustTarget.ValidZone');

/** Do these objects share a creature type (changelings have all of them, 702.73a)? */
const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Kindred', 'Land', 'Planeswalker', 'Instant', 'Sorcery'];
function shareCreatureType(s, v) {
  let common = null;
  for (const r of v) { const c = ch(s, s.objs[r]); if (!c.keywords.includes('Changeling')) common = common ? common.filter(x => c.subtypes.includes(x)) : c.subtypes; }
  return common == null || common.length > 0;
}

/** 601.2d: the player divides the amount among the targets as they're chosen, at least one each. */
function divide(s, targets, total, seat, upTo = false) { // upTo: "distribute up to X" (Lathiel), the last target needn't take the rest
  const out = {}, name = r => (isPlayerRef(r) ? s.players[seatOf(r)].name : ch(s, s.objs[r]).name);
  targets.forEach((r, i) => {
    const rest = targets.length - i - 1;
    out[r] = rest || upTo ? ask(s, { seat, kind: 'number', prompt: `Wie viel auf ${name(r)}? (noch ${total})`, min: 1, max: total - rest, default: rest ? Math.floor(total / (rest + 1)) : total }) : total;
    total -= out[r];
  });
  return out;
}

/** The share of a divided amount for one target (601.2d), else the whole amount. */
export const share = (sa, p, ref, n) => (p.DividedAsYouChoose != null ? sa.divided?.[sa.cur]?.[ref] ?? n
  : p.DivideEvenly ? Math.floor(n / (sa.tgtCount?.[sa.cur] || 1)) : n); // "divided evenly, rounded down" (Fireball): among the targets as chosen, also if some became illegal (601.2d)

/** Is a targeted effect bad for its target? (Forge marks the less obvious ones with IsCurse$, e.g. -X/-X pumps.) */
/** Charm ChoiceRestriction$ (700.2): the modes this source already chose this game or this turn, which can't be chosen again. */
// shortcut: "your last combat" is the last combat this source chose in, wrong after a combat it skipped; track combats if a card needs it
const modeKey = (s, r) => (r === 'ThisGame' ? 'game' : r === 'ThisTurn' ? `turn${s.turn.n}` : r === 'YourLastCombat' ? 'lastCombat' : null);
export function usedModes(s, src, root) {
  if (!root.ChoiceRestriction) return [];
  const k = modeKey(s, root.ChoiceRestriction);
  if (!k) throw new Error(`ChoiceRestriction ${root.ChoiceRestriction} nicht unterstützt`);
  return obj(s, src)?.chosenModes?.[k] || [];
}
export function noteModes(s, src, root, modes, seat) {
  if (modes.length && seat != null) { (thisTurn(s).dilemma ||= []).push(seat); s.events.push({ type: 'FacesDilemma', player: seat }); } // "you face a dilemma as you choose one or more modes" (Forge CharmEffect)
  const k = root.ChoiceRestriction && modeKey(s, root.ChoiceRestriction), o = s.objs[src];
  if (k && o) (o.chosenModes ||= {})[k] = [...(k === 'lastCombat' ? [] : o.chosenModes[k] || []), ...modes];
}
support('api:Charm.ChoiceRestriction', 'api:Charm.Random', 'api:Charm.RandomCompareSVar', 'api:Charm.RandomCompare'); // Random$ Compare: at random only while the SVar compares true (Typhoid Mary: unless you discarded a card this turn) // Random: triggers only (triggers.js)

export const harmful = p => p.IsCurse === 'True' || (p.IsCurse !== 'False' && /^(DealDamage|Destroy|ChangeZone|Counter|Discard|LoseLife|Sacrifice|Tap|Mill|PumpCurse|Debuff|TapAll|DamageAll|DestroyAll|SacrificeAll|ChangeZoneAll)$/.test(apiOf(p)));

/** Default target choice: opponents' things for harmful effects, own for helpful ones. */
function defaultTargets(s, sa, p, opts, min) {
  const n = Math.max(min, 1);
  const curse = harmful(p);
  const mine = r => (isPlayerRef(r) ? seatOf(r) === sa.ctrl : s.objs[r]?.ctrl === sa.ctrl);
  const sorted = [...opts].sort((a, b) => (mine(a) === mine(b) ? 0 : mine(a) === curse ? 1 : -1));
  return sorted.slice(0, n);
}

/** 608.2b: is a chosen target still legal? */
export function stillLegal(s, sa, key, p, ref) {
  if (isPlayerRef(ref)) return !s.players[seatOf(ref)].lost && valid(s, ref, p.ValidTgts, sa);
  return !!s.objs[ref] && valid(s, ref, p.ValidTgts, sa) && canTarget(s, ref, sa);
}

/** 608.2b: drop illegal targets; returns false if the spell/ability targets and all its targets are illegal. */
export function checkTargets(s, sa, tree) {
  let any = false, legal = false;
  for (const { key, p } of tree) {
    if (!sa.targets[key]) continue;
    sa.chain.push(key);
    for (const r of sa.targets[key]) { any = true; if (stillLegal(s, sa, key, p, r)) legal = true; }
    (sa.tgtCount ||= {})[key] = sa.targets[key].length;
    sa.targets[key] = sa.targets[key].filter(r => stillLegal(s, sa, key, p, r));
  }
  sa.chain = [];
  return !any || legal || tree.some(({ p }) => p.CantFizzle === 'True'); // CantFizzle$: resolves anyway (Gilded Drake: then sacrifice it)
}

/** 608.2c: follow the instructions in order. A part the engine lacks is done by hand (manual.js). */
export function execute(s, sa, tree) {
  for (const { key, p } of tree) {
    sa.chain.push(key);
    sa.cur = key;
    const api = apiOf(p), fn = EFFECTS[api], gaps = fn ? nodeGaps(def(sa.def).faces[sa.faceIndex], key, p) : [`api:${api}`];
    try {
      if (!conditionsHold(s, sa, p.AB || p.SP ? { ...p, IsPresent: undefined, CheckSVar: undefined } : p)) continue; // IsPresent$/CheckSVar$ of an ability restrict activating it (602.5b)
      if (gaps.length && !manual(s, sa, p, gaps, !!fn)) continue; // M8: the player does it by hand, or lets the engine try
      let last = false; // UnlessResolveSubs$: the subabilities run only when the unless cost was (not) paid
      if (p.UnlessCost) {
        const paid = unlessPaid(s, sa, p), rest = p.UnlessResolveSubs === 'WhenNotPaid' ? !paid : p.UnlessResolveSubs === 'WhenPaid' ? paid : true;
        if (paid !== (p.UnlessSwitched === 'True')) { if (rest) continue; break; } // switched: only if paid
        last = !rest;
      }
      if (p.OptionalDecider && p.OptionalDecider !== 'True' && !optionalYes(s, sa, p)) continue; // "you may"; True: the effect asks each player
      if (p.Optional === 'True' && !p.OptionalDecider && !SUPPORTED.has(`api:${api}.Optional`) && !optionalYes(s, sa, { ...p, OptionalDecider: (api === 'GainControl' && p.Chooser) || 'You' })) continue; // "you may …" where the effect has no Optional$ of its own
      if (p.ForgetOtherTargets === 'True') sa.remembered.length = 0; // only these targets are remembered
      if (p.RememberTargets === 'True') sa.remembered.push(...(sa.targets[key] || [])); // before fn: the old ids stay readable as LKI
      const kept = sa.remembered.length;
      fn(s, sa, p);
      if (p.ForgetOtherRemembered === 'True' && !SUPPORTED.has(`api:${api}.ForgetOtherRemembered`)) sa.remembered.splice(0, Math.min(kept, sa.remembered.length)); // only what this effect remembered stays
      if (p.RememberObjects) sa.remembered.push(...defined(s, sa, p.RememberObjects));
      if (last) break;
    } catch (e) {
      if (e instanceof Ask || e instanceof Illegal) throw e;
      // shortcut: the effect may have done part of its work before failing; the player finishes it by hand
      log(s, `Nicht automatisch: ${api} (${def(sa.def).name}): ${e.message}`);
      manual(s, sa, p, [e.message]);
    }
  }
}

/** Features of one node of the card's script the engine doesn't support (costs are paid before, not here); cached per face. */
const GAPS = new WeakMap();
function nodeGaps(face, key, p) {
  if (!/^A\d+$/.test(key) && !(key in face.svars)) return []; // keyword abilities and their svars are the engine's own
  let m = GAPS.get(face);
  if (!m) GAPS.set(face, (m = new Map()));
  if (!m.has(key)) m.set(key, missing(nodeFeatures(p, face, TYPE_WORDS)).filter(f => !f.startsWith('cost:')));
  return m.get(key);
}

/** Hooks set by game.js: "… unless [player] pays [cost]" (118.12) and casting a spell during resolution (Play). */
const BACK = 'DB$ ChangeZone | Defined$ DelayTriggerRemembered | Origin$ Battlefield | Destination$';
const AT_EOT = { Sacrifice: 'DB$ SacrificeAll | Defined$ DelayTriggerRemembered', SacrificeCtrl: 'DB$ SacrificeAll | Defined$ DelayTriggerRemembered',
  Destroy: 'DB$ Destroy | Defined$ DelayTriggerRemembered', Exile: `${BACK} Exile`, Warp: `${BACK} Exile | Warped$ True`, Hand: `${BACK} Hand`, Library: `${BACK} Library | Shuffle$ True` };
/** AtEOT$ "Sacrifice", "Exile", "YourExile", "SacrificeCombat", "ExileUpkeep" …: a delayed trigger (603.7) at the next end step (yours), end of combat or upkeep. */
export function atEOT(s, sa, where, ids, cond = null) { // cond: AtEOTCondition$, read as it resolves ("exile that token unless Sauron is your Ring-bearer")
  if (!where || !ids.length) return;
  const [, your, what, when] = where.match(/^(Your)?(\w+?)(Combat|Upkeep)?$/);
  if (!AT_EOT[what]) throw new Error(`AtEOT nicht unterstützt: ${where}`);
  s.delayed.push({ t: { Mode: 'Phase', Phase: when === 'Combat' ? 'EndCombat' : when || 'End of Turn', ...(your && { ValidPlayer: 'You' }), Execute: 'AtEOTDo' },
    src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: { AtEOTDo: AT_EOT[what] + (cond ? ` | ConditionCheckSVar$ ${cond} | ConditionSVarCompare$ GE1` : '') }, remembered: [...ids] });
}

/** Forge Duration$ → when a continuous effect ends (611.2): fields for an effect entry. until: 'eot', 'combat', 'next:<seat>' (your next turn),
 * 'eot:<seat>' (end of your next turn), 'upkeep:<seat>', 'end:<seat>' (end step), null (never); dependsOn: ends when that object leaves
 * the battlefield (dependsCtrl: or changes controller; whileTapped: or untaps); skip: the turn in which `until` doesn't count yet. */
const DURATIONS = { EOT: 'eot', EndOfTurn: 'eot', UntilEndOfTurn: 'eot', ThisTurnAndNextTurn: 'eot', UntilEndOfCombat: 'combat', Permanent: null,
  Perpetual: null, // shortcut: perpetual (digital only) ends when the card leaves the battlefield
  UntilYourNextTurn: 'next', UntilTheEndOfYourNextTurn: 'eotnext', UntilYourNextUpkeep: 'upkeep', UntilTheEndOfYourNextUntap: 'upkeep', UntilYourNextEndStep: 'end', UntilNextEndStep: 'anyend', UntilEndOfCombatYourNextTurn: 'combatnext', // the untap step has no priority: its end is the start of the upkeep
  UntilHostLeavesPlay: null, AsLongAsInPlay: null, AsLongAsControl: null, UntilUntaps: null, UntilTargetedUntaps: null, UntilHostLeavesPlayOrEOT: 'eot', UntilHostLeavesPlayOrEndOfCombat: 'combat', UntilUnattached: null, UntilFacedown: null };
export function lasting(s, sa, d = 'EOT') {
  if (!(d in DURATIONS)) throw new Error(`Duration$ ${d} nicht unterstützt`);
  const w = DURATIONS[d], seat = sa.ctrl, t = s.turn, mine = t.active === seat, out = {};
  out.until = w === 'next' ? `next:${seat}` : w === 'eotnext' ? `eot:${seat}` : w === 'combatnext' ? `combat:${seat}` : w === 'upkeep' ? `upkeep:${seat}` : w === 'end' ? `end:${seat}` : w;
  if (mine && (w === 'eotnext' || w === 'combatnext' || (w === 'upkeep' && t.step === 'upkeep') || (w === 'end' && (t.step === 'end' || t.step === 'cleanup')))) out.skip = t.n; // "your next …": not this one
  if (d === 'ThisTurnAndNextTurn') out.skip = t.n; // "this turn and next turn" (Peace Talks): ends in the next turn's cleanup
  if (w === 'anyend' && (t.step === 'end' || t.step === 'cleanup')) out.skip = t.n; // "until the next end step" (Niko, Light of Hope): not this one
  if (/Host|AsLong|Untaps|Unattached/.test(d)) out.dependsOn = sa.src;
  if (d === 'UntilUnattached') out.whileAttachedTo = s.objs[sa.src]?.attachedTo ?? null; // "for as long as this Equipment remains attached to it"
  if (d === 'AsLongAsControl') out.dependsCtrl = seat;
  if (d === 'UntilFacedown') Object.assign(out, { dependsOn: sa.src, whileFaceUp: true }); // "until it is turned face down" (Vesuvan Shapeshifter)
  if (d === 'UntilUntaps' || d === 'UntilTargetedUntaps') out.whileTapped = true; // "for as long as it remains tapped"
  if (d === 'UntilTargetedUntaps') out.dependsOn = defined(s, sa, 'Targeted').find(r => !isPlayerRef(r)) ?? sa.src; // Braided Net: the tapped target, not the source
  return out;
}
support(...Object.keys(DURATIONS).map(d => `duration:${d}`));

export const hooks = { payUnless: null, castNow: null };
function optionalYes(s, sa, p) {
  const seat = defined(s, sa, p.OptionalDecider).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl;
  return ask(s, { seat, kind: 'yesno', prompt: `${def(sa.def).name}: ${(p.OptionQuestion || p.SpellDescription || apiOf(p)).replace(/CARDNAME|NICKNAME/g, def(sa.def).name)}?`, default: true });
}
function unlessPaid(s, sa, p) {
  const payers = p.UnlessPayer ? defined(s, sa, p.UnlessPayer).filter(isPlayerRef).map(seatOf) : (sa.targetsFor().length ? defined(s, sa, 'TargetedController') : [playerRef(sa.ctrl)]).map(r => (isPlayerRef(r) ? seatOf(r) : r));
  for (const seat of payers) if (hooks.payUnless(s, seat, p.UnlessCost, sa, p)) return true;
  return false;
}
support('api:*.TargetsAtRandom', 'api:*.ForgetOtherRemembered', 'api:*.Optional', 'api:*.OptionQuestion', 'api:*.Announce', 'api:*.AnnounceTitle', 'api:Charm.Announce', 'api:*.UnlessCost', 'api:*.UnlessPayer', 'api:*.UnlessSwitched', 'api:*.UnlessResolveSubs', 'api:*.OptionalDecider');

/** Helpers for effects: players and objects a node acts on (targets, else Defined, else a default). */
export function affected(s, sa, p, dflt = 'You') {
  const base = p.ValidTgts ? sa.targets[sa.cur] || [] : defined(s, sa, p.Defined || dflt);
  return p.Radiance === 'True' ? radiance(s, sa, p, base) : base;
}
/** Radiance (ability word, 207.2c): "target creature and each other creature that shares a color with it" — the type is ValidTgts' first word (Creature, Enchantment). */
function radiance(s, sa, p, base) {
  const type = (p.ValidTgts || sa.root?.ValidTgts || 'Creature').split(/[.,+ ]/)[0], out = [...base];
  for (const t of base) {
    const o = !isPlayerRef(t) && s.objs[t]?.zone === 'battlefield' && ch(s, s.objs[t]);
    if (o) for (const id of s.battlefield) if (!out.includes(id) && is(ch(s, s.objs[id]), type) && ch(s, s.objs[id]).colors.some(c => o.colors.includes(c))) out.push(id);
  }
  return out;
}
support('api:*.Radiance');
/** "Loki, the Deceiver: " before a target question, so two instances of one trigger are told apart (603.3d: each chooses its own). */
const srcName = (s, sa) => { const o = obj(s, sa.src); return o ? `${(o.lki ? o : ch(s, o)).name}: ` : ''; };
export const affectedPlayers = (s, sa, p, dflt) => affected(s, sa, p, dflt).filter(isPlayerRef).map(seatOf).filter(x => !s.players[x].lost);
/** "… target player controls" on the *All effects: target or Defined$ players limit ValidCards$ to their permanents (Mana Short, Kiora Bests the Sea God). */
export function allValid(s, sa, p, key = 'ValidCards') {
  const who = (p.Defined ? defined(s, sa, p.Defined) : p.ValidTgts ? sa.targets[sa.cur] || [] : []).filter(isPlayerRef).map(seatOf); // Defined$ TargetedAndYou (Reins of Power) before the targets
  return s.battlefield.filter(id => (!who.length || who.includes(s.objs[id].ctrl)) && valid(s, id, p[key], sa));
}
export const affectedObjects = (s, sa, p, dflt = 'Self') => affected(s, sa, p, dflt).filter(r => !isPlayerRef(r));
