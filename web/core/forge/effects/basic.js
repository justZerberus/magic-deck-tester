// Draw, life, mana, mill, cleanup.
import { effect, affectedPlayers } from '../ability.js';
import { amount } from '../eval.js';
import { draw, gainLife, loseLife, mill } from '../../ops.js';
import { produced } from '../../mana.js';
import { ask } from '../../ask.js';

effect('Draw', ['NumCards', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) draw(s, seat, n); // 121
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

effect('Mill', ['NumCards', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) mill(s, seat, n);
});

// Mana abilities resolve immediately (605.3); sa.manaSyms is the option picked by the payment plan.
effect('Mana', ['Produced', 'Amount'], (s, sa, p) => {
  if (sa.manaSyms) { for (const c of sa.manaSyms) s.players[sa.ctrl].pool[c]++; return; }
  const opts = produced(s, sa.ctrl, p) || [];
  let i = 0;
  if (opts.length > 1) {
    [i] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Welches Mana?', options: opts.map((o, j) => ({ i: j, label: o.map(c => `{${c}}`).join('') })), min: 1, max: 1, default: [0] });
  }
  for (const c of opts[i] || []) s.players[sa.ctrl].pool[c]++;
});

effect('Cleanup', ['ClearRemembered', 'ClearImprinted', 'ClearChosenCard', 'ClearChosenType'], (s, sa, p) => {
  if (p.ClearRemembered) sa.remembered = [];
});
