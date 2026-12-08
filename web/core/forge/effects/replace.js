// Replacement and prevention effects (614, 615): ReplaceEffect and ReplaceDamage change the event being replaced (sa.replacing, replace.js); Fog adds a prevention effect.
import { effect, affected, share } from '../ability.js';
import { amount, defined } from '../eval.js';
import { newObj } from '../../state.js';

// Forge ReplaceEffect: set one value of the event. Damage: DamageAmount (doubling, +1 …) or Affected (redirection, 614.9).
effect('ReplaceEffect', ['VarName', 'VarValue', 'VarType'], (s, sa, p) => {
  const d = sa.replacing;
  if (!d) throw new Error('ReplaceEffect nur für Schaden unterstützt');
  if (p.VarName === 'DamageAmount') d.n = Math.max(0, amount(s, sa, p.VarValue));
  else if (p.VarName === 'Affected') { const [t] = defined(s, sa, p.VarValue); if (t != null) d.target = t; }
  else throw new Error(`ReplaceEffect ${p.VarName} nicht unterstützt`);
  d.updated = true;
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
effect('PreventDamage', ['Amount', 'Defined', 'DividedAsYouChoose'], (s, sa, p) => {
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
