// Token (111, 701.7 create).
import { effect, affectedObjects, atEOT, lasting, paramsOf } from '../ability.js';
import { amount, defined, valid } from '../eval.js';
import { createTokens, seatOf, isPlayerRef, attach, playerRef, addCounters } from '../../ops.js';
import { modOf } from '../../statics.js';
import { enterAttacking, enterBlocking } from '../../combat.js';
import { obj } from '../../zones.js';
import { ask } from '../../ask.js';
import { ch, is, living } from '../../state.js';
import { def } from '../../db.js';
import { key } from '../../../engine/deck.js';

effect('Token', ['TokenTypes', 'TokenColors', 'RememberSource', 'TokenAmount', 'TokenScript', 'LockTokenScript', 'TokenOwner', 'TokenTapped', 'RememberTokens', 'ImprintTokens', 'TokenPower', 'TokenToughness', 'PumpKeywords', 'PumpDuration',
  'TokenAttacking', 'AtEOT', 'AtEOTCondition', 'AttachedTo', 'RememberOriginalTokens', 'TokenBlocking', 'WithCountersType', 'WithCountersAmount', 'TokenRemembered'], (s, sa, p) => {
  const n = amount(s, sa, p.TokenAmount ?? 1);
  const owners = p.TokenOwner ? defined(s, sa, p.TokenOwner).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  const made = [];
  for (const seat of owners) {
    const scripts = p.TokenScript.split(','), mine = createTokens(s, scripts.map(sc => ({ def: `@${sc.trim()}`, n })), seat, { tapped: p.TokenTapped === 'True',
      ...(p.WithCountersType && { counters: { [p.WithCountersType]: amount(s, sa, p.WithCountersAmount ?? 1) } }) }); // "enters with X +1/+1 counters" (Printlifter Ooze)
    made.push(...mine);
    if (p.RememberOriginalTokens) sa.remembered.push(...mine.slice(0, n * scripts.length)); // not those a replacement added. shortcut: the first ones made count as the originals
  }
  if (!made.length) return;
  if (p.AttachedTo) { const [to] = defined(s, sa, p.AttachedTo); if (to != null) for (const id of made) attach(s, id, to); } // an Aura/Equipment token created attached (303.4f)
  // "create an X/X token": the X is fixed as the token is created
  // shortcut: chosen color and type as an effect on the token, not as its copiable values (111.4); upgrade when such a token is copied
  if (p.TokenTypes || p.TokenColors) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { AddType: p.TokenTypes, SetColor: p.TokenColors }), until: null }); // "a 2/2 creature token of the chosen color and type" (Volrath's Laboratory)
  if (p.TokenPower != null || p.TokenToughness != null) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { SetPower: p.TokenPower, SetToughness: p.TokenToughness }), until: null });
  created(s, sa, p, made);
});

/** What happens to new tokens: remembered, attacking (508.4), keywords for a while, exiled/sacrificed at the next end step. */
function created(s, sa, p, made) {
  for (const id of made) {
    if (p.RememberTokens) sa.remembered.push(id);
    if (p.RememberSource === 'True') s.objs[id].remembered = [sa.src]; // "slime counters on Gutter Grime": the token's Remembered
    if (p.TokenRemembered) s.objs[id].remembered = [...defined(s, sa, p.TokenRemembered)]; // the token remembers the exiled card (Hofri Ghostforge)
    if (p.ImprintTokens && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(id); // "when that token leaves the battlefield" (Ugin, the Ineffable)
    if (p.TokenAttacking && p.TokenAttacking !== 'False') // 508.4: attacking the given player, else what the source attacks
      enterAttacking(s, id, s.objs[id].ctrl, p.TokenAttacking === 'True' ? s.combat?.attackers[sa.src]?.target : defined(s, sa, p.TokenAttacking)[0]);
    if (p.TokenBlocking) enterBlocking(s, id, defined(s, sa, p.TokenBlocking)[0]); // "that's blocking that creature" (Brimaz)
  }
  if (p.PumpKeywords) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { AddKeyword: p.PumpKeywords }), ...lasting(s, sa, p.PumpDuration) });
  atEOT(s, sa, p.AtEOT, made, p.AtEOTCondition); // 603.7
  // shortcut: AtEOTTrig$ gives the token its own end-step trigger (707.9b: copies of it keep it); done as a delayed trigger, upgrade when a card copies such a token
  atEOT(s, sa, p.AtEOTTrig, made);
}

// --- copies (707) -------------------------------------------------------------------------------------------------
// RemoveKeywords: "loses soulbond" (Mirage Phalanx)
const EXCEPTIONS = ['RemoveKeywords', 'AddStaticAbilities', 'AddTriggers', 'AddAbilities', 'AddColors', 'AddTypes', 'AddKeywords', 'SetPower', 'SetToughness', 'SetColor', 'SetCreatureTypes', 'NewName', 'SetLoyalty', 'NonLegendary', 'RemoveCardTypes', 'RemoveSubTypes', 'RemoveCost'];
/** 707.9: "except it's …": the exceptions become part of the copy's copiable values. */
function exceptions(s, sa, p) {
  const m = modOf(s, sa, { AddType: [p.AddTypes, p.SetCreatureTypes].filter(Boolean).join(' & ') || undefined, AddKeyword: p.AddKeywords, RemoveKeyword: p.RemoveKeywords?.replace(/\s*,\s*/g, ' & '), SetPower: p.SetPower, SetToughness: p.SetToughness,
    AddTrigger: p.AddTriggers?.replace(/\s*,\s*/g, ' & '), AddAbility: p.AddAbilities?.replace(/\s*,\s*/g, ' & '), SetColor: p.SetColor, AddColor: p.AddColors, RemoveCardTypes: p.RemoveCardTypes, RemoveCreatureTypes: p.SetCreatureTypes ? 'True' : undefined, RemoveSubTypes: p.RemoveSubTypes });
  if (p.NewName) m.SetName = p.NewName;
  if (p.SetLoyalty) m.SetLoyalty = +p.SetLoyalty;
  if (p.NonLegendary === 'True') m.NonLegendary = true;
  if (p.RemoveCost === 'True') m.RemoveCost = true; // "with no mana cost" (embalm 702.128a, eternalize 702.129a)
  if (p.Embalmed === 'True') m.Embalmed = true; // marks the embalm token (Vizier of Many Faces)
  if (p.AddStaticAbilities) m.AddStatic = p.AddStaticAbilities.split(/\s*[&,]\s*/).map(n => sa.svars[n]).filter(Boolean); // "except it has …" (Sakashima); read in computeStatics
  if (p.GainThisAbility === 'True') Object.assign(m, thisAbility(s, sa)); // 707.9a: "except it has this ability"
  return m;
}
/** The ability that is resolving, as a granted ability or trigger with the svars of its card (kept if it copies again). */
function thisAbility(s, sa) {
  const so = s.objs[sa.id];
  if (so?.trigger) {
    const t = /^T\d+$/.test(so.tkey || '') ? { t: sa.face.triggers[+so.tkey.slice(1)], svars: sa.svars } : ch(s, obj(s, sa.src) || {}).grantedTriggers?.find(g => g.key === so.tkey);
    return t?.t ? { AddTrigger: [{ key: 'G:ThisAbility', params: t.t, svars: t.svars, src: sa.src }] } : {};
  }
  const root = sa.ab && paramsOf(sa.face, sa.ab);
  if (!root) return {};
  const text = Object.entries(root).map(([k, v]) => `${k}$ ${v}`).join(' | ');
  return { AddAbility: [{ key: 'ThisAbility', params: root, svars: { ...sa.svars, ThisAbility: text }, src: sa.src }] };
}
/** 707.2–707.3: the copiable values of an object: its card face and the copy effects on it (as it last existed, if it left). */
function copiable(s, id, extra) {
  const o = obj(s, id);
  if (!o) return null;
  const m = { ...o.copyMod };
  // shortcut: an identical gained ability is kept once; strictly a copy of itself "with this ability" has it twice (707.9b), which doubles Vesuvan Doppelganger's upkeep triggers each turn (Fuzz 169)
  const same = (x, y) => JSON.stringify(x?.params ?? x) === JSON.stringify(y?.params ?? y); // the same ability text, whoever granted it
  for (const [k, v] of Object.entries(extra)) m[k] = Array.isArray(v) && Array.isArray(m[k]) ? [...m[k], ...v.filter(x => !m[k].some(y => same(x, y)))] : v;
  return { def: o.def, face: o.face || 0, copyMod: Object.keys(m).length ? m : undefined };
}
const ZONE = { Battlefield: 'battlefield', Graveyard: 'graveyard', Exile: 'exile', Hand: 'hand' };
const inZone = (s, zone) => (['graveyard', 'hand'].includes(zone) ? s.players.flatMap(pl => pl[zone]) : [...s[zone]]);
const pick = (s, sa, ids, prompt, optional = false, seat = sa.ctrl) => (ids.length ? ask(s, { seat, kind: 'choose', prompt, options: ids, min: optional ? 0 : 1, max: 1, default: ids.slice(0, 1) })[0] : undefined);

/** 111.10, 707.2: "create a token that's a copy of …"; Populate: of a creature token you control (701.36). */
effect('CopyPermanent', ['TokenBlocking', 'AttachedTo', 'TokenRemembered', 'WithCountersType', 'WithCountersAmount', 'Defined', 'NumCopies', 'Controller', 'TokenTapped', 'TokenAttacking', 'RememberTokens', 'AtEOT', 'AtEOTCondition', 'ImprintTokens', 'AtEOTTrig', 'PumpKeywords', 'PumpDuration', 'Populate', 'Choices', 'ChoiceTitle', 'Optional', 'DefinedName', 'WithDifferentNames', 'Chooser', ...EXCEPTIONS], (s, sa, p) => {
  const choosers = p.Chooser ? defined(s, sa, p.Chooser).filter(isPlayerRef) : []; // "a creature they control" (Zndrsplt's Judgment: per friend in a RepeatEach)
  if (p.Optional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: 'Kopie als Spielstein erschaffen?', default: true })) return;
  let from;
  if (p.Populate) from = [pick(s, sa, s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === sa.ctrl && ch(s, s.objs[id]).types.includes('Creature')), 'Spielstein zum Bevölkern')];
  else if (p.Choices && p.WithDifferentNames === 'True') { // "any number of artifact tokens and/or creature tokens you control with different names" (Battle for Bretagard)
    const opts = s.battlefield.filter(id => p.Choices.split(',').some(v => valid(s, id, v.trim(), sa))), nm = id => ch(s, s.objs[id]).name;
    from = opts.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: p.ChoiceTitle || 'Beliebig viele mit verschiedenen Namen', options: opts, min: 0, max: opts.length,
      default: opts.filter((id, i) => opts.findIndex(x => nm(x) === nm(id)) === i), validate: v => (new Set(v.map(nm)).size === v.length ? null : 'Nur verschiedene Namen') }) : [];
  } else if (p.Choices) from = [pick(s, sa, (p.Defined ? affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield') : s.battlefield).filter(id => valid(s, id, p.Choices, sa)), p.ChoiceTitle || 'Bleibende Karte zum Kopieren', false, choosers.length ? seatOf(choosers[0]) : sa.ctrl)]; // with Defined$: one of those
  else from = affectedObjects(s, sa, p);
  const ctrls = p.Controller ? defined(s, sa, p.Controller).filter(isPlayerRef).map(seatOf) : [], n = amount(s, sa, p.NumCopies ?? 1), ex = exceptions(s, sa, p), made = [];
  const named = p.DefinedName && def(key(p.DefinedName.trim())) ? { def: key(p.DefinedName.trim()), face: 0, copyMod: Object.keys(ex).length ? ex : undefined } : null; // "create a Mutavault token": a copy of a card by name (Mutable Explorer)
  const vs = p.DefinedName ? [named].filter(Boolean) : from.filter(x => x != null).map(id => copiable(s, id, ex)).filter(Boolean);
  for (const ctrl of p.Controller ? ctrls : [sa.ctrl]) made.push(...createTokens(s, vs.map(v => ({ ...v, n })), ctrl, { tapped: p.TokenTapped === 'True', by: sa.def, ...(p.WithCountersType && { counters: { [p.WithCountersType]: amount(s, sa, p.WithCountersAmount ?? 1) } }) })); // "each player other than its controller" (Fractured Identity)
  if (p.AttachedTo) { const [to] = defined(s, sa, p.AttachedTo); if (to != null) for (const id of made) attach(s, id, to); } // "a token that's a copy of Pacifism attached to it" (303.4f)
  if (made.length) created(s, sa, p, made);
});

/** 702.116a myriad: for each opponent other than the defending player, you may create a token copy tapped and attacking that player; exiled at end of combat. */
effect('Myriad', [], (s, sa) => {
  const at = s.combat?.attackers[sa.src]?.target, made = [];
  if (at == null) return;
  const defender = isPlayerRef(at) ? seatOf(at) : s.objs[at]?.ctrl, v = copiable(s, sa.src, {});
  // shortcut: the copy attacks the player, never a planeswalker they control
  for (const seat of living(s)) if (v && seat !== sa.ctrl && seat !== defender && ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `Myriad: Kopie greift ${s.players[seat].name} an?`, default: true })) {
    for (const id of createTokens(s, [{ ...v, n: 1 }], sa.ctrl, { tapped: true, by: sa.def })) { enterAttacking(s, id, sa.ctrl, playerRef(seat)); made.push(id); }
  }
  atEOT(s, sa, 'ExileCombat', made);
});

/** 702.141a encore: for each opponent, a token copy with haste that attacks that opponent this turn if able; sacrificed at the next end step. */
effect('Encore', [], (s, sa) => {
  const v = copiable(s, sa.src, {}), made = [];
  if (v) for (const seat of living(s)) if (seat !== sa.ctrl) for (const id of createTokens(s, [{ ...v, n: 1 }], sa.ctrl, { by: sa.def })) { s.objs[id].attacksIfAble = playerRef(seat); made.push(id); }
  created(s, sa, { PumpKeywords: 'Haste', AtEOT: 'Sacrifice' }, made);
});

/** 707.2: an object becomes a copy of another ("enter as a copy of", "becomes a copy of … until end of turn"). */
// AddSVars$: the gained ability brings the svars of its card anyway
effect('Clone', ['PumpKeywords', 'PumpDuration', 'CloneZone', 'RememberCloneOrigin', 'AiChoiceLogic', 'Defined', 'Choices', 'ChoiceZone', 'ChoiceTitle', 'CloneTarget', 'Duration', 'Optional', 'IntoPlayTapped', 'GainThisAbility', 'AddSVars', 'ChoiceOptional', 'ExcludeChosen', 'Embalm', ...EXCEPTIONS], (s, sa, p) => {
  if (p.Embalm === 'True' && !s.objs[sa.src]?.copyMod?.Embalmed) p = Object.fromEntries(Object.entries(p).filter(([k]) => !EXCEPTIONS.includes(k))); // "except if it was embalmed, …"
  const from = p.Choices ? pick(s, sa, inZone(s, ZONE[p.ChoiceZone || 'Battlefield']).filter(id => id !== sa.src && valid(s, id, p.Choices, sa)), p.ChoiceTitle || 'Karte zum Kopieren', p.ChoiceOptional === 'True')
    : affectedObjects(s, sa, p, 'Targeted')[0];
  if (from == null || (p.CloneZone && s.objs[from]?.zone !== p.CloneZone.toLowerCase())) return; // CloneZone$: only while the original is there (Permeating Mass)
  if (p.Optional && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `Kopie von ${ch(s, obj(s, from)).name} werden?`, default: true })) return;
  if (p.RememberCloneOrigin) sa.remembered.push(from); // "if a creature you control was copied this way" (Undercover Operative)
  const last = p.Duration ? lasting(s, sa, p.Duration) : {}, ends = last.until != null || last.dependsOn != null; // without Duration$: for good
  const into = (p.CloneTarget ? defined(s, sa, p.CloneTarget) : p.Choices && p.ValidTgts ? sa.targets[sa.cur] || [] : [sa.src]).filter(id => !p.ExcludeChosen || id !== from); // "each other token becomes a copy" (Brudiclad)
  const v = copiable(s, from, exceptions(s, sa, p));
  for (const id of into) {
    const o = s.objs[id];
    if (!o || isPlayerRef(id) || !v) continue;
    if (ends) s.effects.push({ ts: s.ts++, ids: [], mod: {}, ...last, clone: { id, prev: { def: o.def, face: o.face, copyMod: o.copyMod } } });
    Object.assign(o, v);
    if (!o.copyMod) delete o.copyMod;
    if (p.IntoPlayTapped) o.tapped = true;
  }
  if (p.PumpKeywords && v) s.effects.push({ ts: s.ts++, ids: into.filter(id => s.objs[id]), mod: modOf(s, sa, { AddKeyword: p.PumpKeywords }), ...lasting(s, sa, p.PumpDuration) }); // "it gains haste until end of turn" (The Fourteenth Doctor)
});

/** 701.63a endure N: its controller creates an N/N white Spirit token unless they put N +1/+1 counters on it (a permanent that left: the token). */
/** 701.71a empower Jace N: a blue Jace planeswalker token with 0 loyalty if you control none, then N loyalty counters on a Jace token you choose. */
effect('Empower', ['Type', 'Num'], (s, sa, p) => {
  if (p.Type !== 'Jace') throw new Error(`Empower ${p.Type} nicht unterstützt`);
  const jaces = () => s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl && s.objs[id].token && is(ch(s, s.objs[id]), 'Planeswalker') && ch(s, s.objs[id]).subtypes.includes('Jace'));
  if (!jaces().length) createTokens(s, [{ def: '@u_empower_jace', n: 1 }], sa.ctrl);
  const opts = jaces();
  const [id] = opts.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Welcher Jace-Spielstein bekommt die Loyalitätsmarken?', options: opts, min: 1, max: 1, default: opts.slice(0, 1) }) : opts;
  if (id != null) addCounters(s, id, 'LOYALTY', amount(s, sa, p.Num ?? 1));
});

effect('Endure', ['Defined', 'Num'], (s, sa, p) => {
  const n = amount(s, sa, p.Num ?? 1);
  if (n <= 0) return; // 701.63b
  for (const id of affectedObjects(s, sa, p, 'Self')) {
    const o = obj(s, id), here = s.objs[id]?.zone === 'battlefield', seat = o?.ctrl ?? sa.ctrl;
    if (here && ask(s, { seat, kind: 'yesno', prompt: `${ch(s, s.objs[id]).name}: Ausdauer ${n} – ${n} +1/+1-Marke(n) darauf? (sonst ein ${n}/${n} Geist)`, default: true })) { addCounters(s, id, 'P1P1', n); continue; }
    const made = createTokens(s, [{ def: '@w_x_x_spirit', n: 1 }], seat);
    if (made.length) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { SetPower: String(n), SetToughness: String(n) }), until: null });
  }
});
