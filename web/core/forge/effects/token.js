// Token (111, 701.7 create).
import { effect, affectedObjects } from '../ability.js';
import { amount, defined, valid } from '../eval.js';
import { createToken, seatOf, isPlayerRef, attach } from '../../ops.js';
import { modOf } from '../../statics.js';
import { enterAttacking } from '../../combat.js';
import { obj } from '../../zones.js';
import { ask } from '../../ask.js';
import { ch } from '../../state.js';

effect('Token', ['TokenAmount', 'TokenScript', 'TokenOwner', 'TokenTapped', 'RememberTokens', 'TokenPower', 'TokenToughness', 'PumpKeywords', 'PumpDuration',
  'TokenAttacking', 'AtEOT', 'AttachedTo'], (s, sa, p) => {
  const n = amount(s, sa, p.TokenAmount ?? 1);
  const owners = p.TokenOwner ? defined(s, sa, p.TokenOwner).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  const made = [];
  for (const seat of owners) for (const script of p.TokenScript.split(',')) for (let i = 0; i < n; i++) {
    const t = createToken(s, `@${script.trim()}`, seat, { tapped: p.TokenTapped === 'True' });
    if (!t) continue;
    made.push(t.id);
  }
  if (!made.length) return;
  if (p.AttachedTo) { const [to] = defined(s, sa, p.AttachedTo); if (to != null) for (const id of made) attach(s, id, to); } // an Aura/Equipment token created attached (303.4f)
  // "create an X/X token": the X is fixed as the token is created
  if (p.TokenPower != null || p.TokenToughness != null) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { SetPower: p.TokenPower, SetToughness: p.TokenToughness }), until: null });
  created(s, sa, p, made);
});

/** What happens to new tokens: remembered, attacking (508.4), keywords for a while, exiled/sacrificed at the next end step. */
function created(s, sa, p, made) {
  for (const id of made) {
    if (p.RememberTokens) sa.remembered.push(id);
    if (p.TokenAttacking && p.TokenAttacking !== 'False') // 508.4: attacking the given player, else what the source attacks
      enterAttacking(s, id, s.objs[id].ctrl, p.TokenAttacking === 'True' ? s.combat?.attackers[sa.src]?.target : defined(s, sa, p.TokenAttacking)[0]);
  }
  if (p.PumpKeywords) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { AddKeyword: p.PumpKeywords }), until: p.PumpDuration === 'Permanent' ? null : 'eot' });
  if (p.AtEOT) { // 603.7: "exile/sacrifice those tokens at the beginning of the next end step"
    const exec = p.AtEOT === 'Sacrifice' ? 'DB$ SacrificeAll | Defined$ DelayTriggerRemembered' : 'DB$ ChangeZone | Defined$ DelayTriggerRemembered | Origin$ Battlefield | Destination$ Exile';
    s.delayed.push({ t: { Mode: 'Phase', Phase: 'End of Turn', Execute: 'AtEOTDo' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: { AtEOTDo: exec }, remembered: made });
  }
}

// --- copies (707) -------------------------------------------------------------------------------------------------
const EXCEPTIONS = ['AddTypes', 'AddKeywords', 'SetPower', 'SetToughness', 'SetColor', 'SetCreatureTypes', 'NewName', 'NonLegendary', 'RemoveCardTypes', 'RemoveSubTypes'];
/** 707.9: "except it's …": the exceptions become part of the copy's copiable values. */
function exceptions(s, sa, p) {
  const m = modOf(s, sa, { AddType: [p.AddTypes, p.SetCreatureTypes].filter(Boolean).join(' & ') || undefined, AddKeyword: p.AddKeywords, SetPower: p.SetPower, SetToughness: p.SetToughness,
    SetColor: p.SetColor, RemoveCardTypes: p.RemoveCardTypes, RemoveCreatureTypes: p.SetCreatureTypes ? 'True' : undefined, RemoveSubTypes: p.RemoveSubTypes });
  if (p.NewName) m.SetName = p.NewName;
  if (p.NonLegendary === 'True') m.NonLegendary = true;
  return m;
}
/** 707.2–707.3: the copiable values of an object: its card face and the copy effects on it (as it last existed, if it left). */
function copiable(s, id, extra) {
  const o = obj(s, id);
  if (!o) return null;
  const m = { ...o.copyMod };
  for (const [k, v] of Object.entries(extra)) m[k] = Array.isArray(v) && Array.isArray(m[k]) ? [...m[k], ...v] : v;
  return { def: o.def, face: o.face || 0, copyMod: Object.keys(m).length ? m : undefined };
}
const ZONE = { Battlefield: 'battlefield', Graveyard: 'graveyard', Exile: 'exile', Hand: 'hand' };
const inZone = (s, zone) => (['graveyard', 'hand'].includes(zone) ? s.players.flatMap(pl => pl[zone]) : [...s[zone]]);
const pick = (s, sa, ids, prompt, optional = false) => (ids.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt, options: ids, min: optional ? 0 : 1, max: 1, default: ids.slice(0, 1) })[0] : undefined);

/** 111.10, 707.2: "create a token that's a copy of …"; Populate: of a creature token you control (701.36). */
effect('CopyPermanent', ['Defined', 'NumCopies', 'Controller', 'TokenTapped', 'TokenAttacking', 'RememberTokens', 'AtEOT', 'PumpKeywords', 'PumpDuration', 'Populate', 'Choices', 'ChoiceTitle', ...EXCEPTIONS], (s, sa, p) => {
  let from;
  if (p.Populate) from = [pick(s, sa, s.battlefield.filter(id => s.objs[id].token && s.objs[id].ctrl === sa.ctrl && ch(s, s.objs[id]).types.includes('Creature')), 'Spielstein zum Bevölkern')];
  else if (p.Choices) from = [pick(s, sa, s.battlefield.filter(id => valid(s, id, p.Choices, sa)), p.ChoiceTitle || 'Bleibende Karte zum Kopieren')];
  else from = affectedObjects(s, sa, p);
  const ctrl = p.Controller ? defined(s, sa, p.Controller).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl, n = amount(s, sa, p.NumCopies ?? 1), ex = exceptions(s, sa, p), made = [];
  for (const id of from.filter(x => x != null)) {
    const v = copiable(s, id, ex);
    if (v) for (let i = 0; i < n; i++) { const t = createToken(s, v.def, ctrl, { tapped: p.TokenTapped === 'True', face: v.face, copyMod: v.copyMod }); if (t) made.push(t.id); }
  }
  if (made.length) created(s, sa, p, made);
});

/** 707.2: an object becomes a copy of another ("enter as a copy of", "becomes a copy of … until end of turn"). */
effect('Clone', ['Defined', 'Choices', 'ChoiceZone', 'ChoiceTitle', 'CloneTarget', 'Duration', 'Optional', 'IntoPlayTapped', ...EXCEPTIONS], (s, sa, p) => {
  const from = p.Choices ? pick(s, sa, inZone(s, ZONE[p.ChoiceZone || 'Battlefield']).filter(id => id !== sa.src && valid(s, id, p.Choices, sa)), p.ChoiceTitle || 'Karte zum Kopieren')
    : affectedObjects(s, sa, p, 'Targeted')[0];
  if (from == null) return;
  if (p.Optional && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `Kopie von ${ch(s, obj(s, from)).name} werden?`, default: true })) return;
  const until = p.Duration ? { UntilEndOfTurn: 'eot', EOT: 'eot' }[p.Duration] : null;
  if (until === undefined) throw new Error(`Clone: Duration$ ${p.Duration} nicht unterstützt`); // shortcut: only "until end of turn", other durations when cards need them
  const into = p.CloneTarget ? defined(s, sa, p.CloneTarget) : p.Choices && p.ValidTgts ? sa.targets[sa.cur] || [] : [sa.src];
  const v = copiable(s, from, exceptions(s, sa, p));
  for (const id of into) {
    const o = s.objs[id];
    if (!o || isPlayerRef(id) || !v) continue;
    if (until) s.effects.push({ ts: s.ts++, ids: [], mod: {}, until, clone: { id, prev: { def: o.def, face: o.face, copyMod: o.copyMod } } });
    Object.assign(o, v);
    if (!o.copyMod) delete o.copyMod;
    if (p.IntoPlayTapped) o.tapped = true;
  }
});
