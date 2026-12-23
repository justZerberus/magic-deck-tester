// Replacement and prevention effects (614, 615): ReplaceEffect and ReplaceDamage change the event being replaced (sa.replacing, replace.js); Fog adds a prevention effect.
import { effect, affected, share } from '../ability.js';
import { amount, defined, valid } from '../eval.js';
import { ask } from '../../ask.js';
import { newObj } from '../../state.js';
import { isPlayerRef, seatOf } from '../../ops.js';

// Forge ReplaceEffect: set one value of the event. Damage: DamageAmount (doubling, +1 …) or Affected (redirection, 614.9).
effect('ReplaceEffect', ['VarName', 'VarValue', 'VarType'], (s, sa, p) => {
  if (sa.replacingLife && (p.VarName === 'LifeGained' || p.VarName === 'Amount')) { sa.replacingLife.n = Math.max(0, amount(s, sa, p.VarValue)); sa.replacingLife.updated = true; return; } // GainLife, LifeReduced
  if (sa.replacingNumber && (p.VarName === 'Number' || p.VarName === 'Num' || p.VarName === 'Amount')) { sa.replacingNumber.n = Math.max(0, amount(s, sa, p.VarValue)); return; } // Mill, Proliferate
  if (sa.replacingNumber && p.VarName === 'Ignore') { sa.replacingNumber.ignore = Math.max(0, amount(s, sa, p.VarValue)); return; } // RollDice: ignore the lowest rolls
  const d = sa.replacing;
  if (!d) throw new Error('ReplaceEffect nur für Schaden und Leben unterstützt');
  if (p.VarName === 'DamageAmount') d.n = Math.max(0, amount(s, sa, p.VarValue));
  else if (p.VarName === 'Affected') { const [t] = defined(s, sa, p.VarValue); if (t != null) d.target = t; }
  else throw new Error(`ReplaceEffect ${p.VarName} nicht unterstützt`);
  d.updated = true;
});

const TIMES = { Twice: n => 2 * n, Thrice: n => 3 * n, HalfDown: n => Math.floor(n / 2), HalfUp: n => Math.ceil(n / 2) };

// 614.1: "twice that many counters", "that many plus one" (replace.js addingCounters): other counter types are left as they are
effect('ReplaceCounter', ['Amount', 'ValidCounterType', 'ChooseCounter', 'ValidSource'], (s, sa, p) => { // ValidSource$: checked by the replacement (replace.js)
  const d = sa.replacingCounters;
  if (!d) throw new Error('ReplaceCounter ohne Marken');
  d.updated = true;
  if (!p.ValidCounterType || p.ValidCounterType.split(',').includes(d.kind)) d.n = Math.max(0, amount(s, sa, p.Amount ?? d.n));
});

// 614.1: tokens about to be created (replace.js creatingTokens): twice that many, others instead, more besides, another controller
effect('ReplaceToken', ['Type', 'Amount', 'TokenScript', 'NewController', 'ValidChoices'], (s, sa, p) => {
  const { batch, items } = sa.replacingTokens || {};
  if (!batch) throw new Error('ReplaceToken ohne Spielsteine');
  const total = items.reduce((a, it) => a + it.n, 0), scripts = () => p.TokenScript.split(',').map(x => x.trim());
  if (p.TokenScript === 'Chosen') { // "that many tokens that are copies of …" (Moonlit Meditation, Mirrormind Crown): 707.2 copiable values of the chosen permanent
    const opts = s.battlefield.filter(id => valid(s, id, p.ValidChoices || 'Card', sa));
    const [id] = opts.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Kopien wovon?', options: opts, min: 1, max: 1, default: [opts[0]] }) : opts;
    const o = s.objs[id];
    if (o) batch.items = [...batch.items.filter(it => !items.includes(it)), { def: o.def, face: o.face || 0, copyMod: o.copyMod, n: total }];
    return;
  }
  if (p.Type === 'Amount') for (const it of items) it.n = TIMES[p.Amount ?? 'Twice'] ? TIMES[p.Amount ?? 'Twice'](it.n) : amount(s, sa, p.Amount);
  else if (p.Type === 'ReplaceToken') batch.items = [...batch.items.filter(it => !items.includes(it)), ...scripts().map(x => ({ def: `@${x}`, n: total }))]; // "that many … instead"
  else if (p.Type === 'AddToken') batch.items.push(...scripts().map(x => ({ def: `@${x}`, n: p.Amount != null ? amount(s, sa, p.Amount) : total }))); // "plus that many / plus one"
  else if (p.Type === 'ReplaceController') { const [to] = defined(s, sa, p.NewController); if (isPlayerRef(to)) batch.ctrl = seatOf(to); }
  else throw new Error(`ReplaceToken Type$ ${p.Type} nicht unterstützt`);
});

// 614.9 "the next 1 damage that would be dealt to CARDNAME this turn is dealt to target creature you control instead" (en-Kor, Carom): 1 of it is
// dealt there (ops.js dealDamages deals d.split with the rest), then the effect is used up. shortcut: VarName$ (the next N) and DivideShield$ not supported
effect('ReplaceSplitDamage', ['DamageTarget'], (s, sa, p) => {
  const d = sa.replacing, [to] = d ? defined(s, sa, p.DamageTarget) : [];
  if (!d || to == null) return;
  d.n -= 1;
  (d.split ||= []).push({ src: d.src, target: to, n: 1, ...(d.combat && { combat: true }) });
  d.updated = true;
  if (s.objs[sa.src]?.effect) { s.command.splice(s.command.indexOf(sa.src), 1); delete s.objs[sa.src]; }
});

// 615.7: prevent some of the damage ("prevent the next N", "prevent 1 of that damage").
// shortcut: a shield that counts down over several events (Amount$ is a Number$ SVar) prevents its full amount each time; build with Effect counters
effect('ReplaceDamage', ['Amount'], (s, sa, p) => {
  const d = sa.replacing;
  if (!d) return;
  d.n -= Math.min(d.n, amount(s, sa, p.Amount ?? 1));
  d.updated = d.n > 0; // all prevented: the event is gone
});

// 615.7: "prevent the next N damage that would be dealt to any target this turn": a shield per target, used up as it prevents
effect('PreventDamage', ['Amount', 'Defined', 'DividedAsYouChoose', 'InstantSpeed'], (s, sa, p) => { // InstantSpeed$: an activated ability's timing anyway (Guardian Angel)
  for (const t of affected(s, sa, p, 'Self')) {
    const n = share(sa, p, t, amount(s, sa, p.Amount ?? 1));
    const o = newObj(s, { card: null, def: sa.def, face: sa.faceIndex, owner: sa.ctrl, ctrl: sa.ctrl, zone: 'command', effect: true, statics: [], remembered: [], shield: n,
      replacements: [{ Event: 'DamageDone', ActiveZones: 'Command', ShieldTarget: t, Description: `Verhindert die nächsten ${n} Schaden` }], until: 'eot', host: sa.src });
    s.command.push(o.id);
  }
});

// Fog (615): "prevent all combat damage that would be dealt this turn", an effect in the command zone until end of turn.
effect('Fog', [], (s, sa) => {
  const o = newObj(s, { card: null, def: sa.def, face: sa.faceIndex, owner: sa.ctrl, ctrl: sa.ctrl, zone: 'command', effect: true, statics: [], remembered: [],
    replacements: [{ Event: 'DamageDone', ActiveZones: 'Command', IsCombat: 'True', Prevent: 'True', Description: 'Kampfschaden verhindert' }], until: 'eot', host: sa.src });
  s.command.push(o.id);
});
