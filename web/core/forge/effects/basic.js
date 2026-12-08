// Draw, life, mana, mill, cleanup.
import { effect, affectedPlayers } from '../ability.js';
import { amount, defined, chosenOf } from '../eval.js';
import { draw, gainLife, loseLife, mill } from '../../ops.js';
import { produced } from '../../mana.js';
import { ask } from '../../ask.js';

effect('Draw', ['NumCards', 'Defined', 'Upto'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) // 121; "up to N": the drawing player chooses
    draw(s, seat, p.Upto === 'True' ? ask(s, { seat, kind: 'number', prompt: `Bis zu ${n} Karten ziehen`, min: 0, max: n, default: n }) : n);
});

effect('GainLife', ['LifeAmount', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.LifeAmount);
  for (const seat of affectedPlayers(s, sa, p)) gainLife(s, seat, n);
});

effect('LoseLife', ['LifeAmount', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.LifeAmount);
  let total = 0;
  for (const seat of affectedPlayers(s, sa, p)) total += loseLife(s, seat, n);
  sa.lastAmount = total;
});

effect('Mill', ['NumCards', 'Defined', 'RememberMilled', 'Optional'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) {
    if (p.Optional && !ask(s, { seat, kind: 'yesno', prompt: `${n} Karte(n) millen?`, default: true })) continue;
    const milled = mill(s, seat, n).filter(Boolean);
    if (p.RememberMilled) sa.remembered.push(...milled.map(o => o.id));
  }
});

// Mana abilities resolve immediately (605.3); sa.manaSyms is the option picked by the payment plan.
effect('Mana', ['Produced', 'Amount', 'RestrictValid'], (s, sa, p) => {
  const pl = s.players[sa.ctrl], add = c => (p.RestrictValid ? (pl.restricted ||= []).push({ c, valid: p.RestrictValid, src: sa.src }) : pl.pool[c]++); // 106.6
  if (sa.manaSyms) { for (const c of sa.manaSyms) add(c); return; }
  const opts = produced(s, sa.ctrl, { ...p, Amount: String(amount(s, sa, p.Amount ?? 1)) }, chosenOf(s, sa)) || [];
  let i = 0;
  if (opts.length > 1) {
    [i] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Welches Mana?', options: opts.map((o, j) => ({ i: j, label: o.map(c => `{${c}}`).join('') })), min: 1, max: 1, default: [0] });
  }
  for (const c of opts[i] || []) add(c);
});

effect('Cleanup', ['ClearRemembered', 'ClearImprinted', 'ClearChosenCard', 'ClearChosenType'], (s, sa, p) => {
  if (p.ClearRemembered) sa.remembered = [];
  if (p.ClearImprinted && s.objs[sa.src]) s.objs[sa.src].imprinted = [];
});

// 603.7: delayed triggered abilities ("at the beginning of the next end step, …").
effect('EchoPaid', [], (s, sa) => { if (s.objs[sa.src]) delete s.objs[sa.src].echoDue; }); // 702.30a: paid once

// 603.12 reflexive trigger ("when you do, …"): triggers now, goes on the stack the next time a player would receive priority
effect('ImmediateTrigger', ['Execute', 'RememberObjects', 'TriggerAmount', 'RememberSVarAmount'], (s, sa, p) => {
  const remembered = p.RememberObjects ? defined(s, sa, p.RememberObjects) : [...sa.remembered];
  const number = p.RememberSVarAmount ? amount(s, sa, p.RememberSVarAmount) : sa.rememberedNumber;
  for (let i = amount(s, sa, p.TriggerAmount ?? 1); i > 0; i--)
    s.pending.push({ src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, key: 'immediate', exec: p.Execute, svars: sa.svars, data: sa.trig, remembered, number });
});

effect('DelayedTrigger', ['Mode', 'Phase', 'ValidPlayer', 'Execute', 'RememberObjects', 'ThisTurn', 'ValidCard', 'Origin', 'Destination', 'DelayedTriggerDefinedPlayer', 'NextTurn', 'RememberNumber'], (s, sa, p) => {
  const t = { ...p };
  delete t.DB; delete t.AB; delete t.SP;
  s.delayed.push({ t, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: null, remembered: p.RememberObjects ? defined(s, sa, p.RememberObjects) : [...sa.remembered], thisTurn: p.ThisTurn === 'True', after: p.NextTurn === 'True' ? s.turn.n : null,
    number: p.RememberNumber === 'True' ? sa.rememberedNumber ?? 0 : null });
});
