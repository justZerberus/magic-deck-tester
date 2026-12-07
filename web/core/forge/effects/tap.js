// Tap, Untap (701.26), TapAll, UntapAll, PutCounter (122).
import { effect, affectedObjects } from '../ability.js';
import { amount, valid } from '../eval.js';
import { addCounters } from '../../ops.js';
import { ask } from '../../ask.js';

effect('Tap', ['Defined', 'ETB'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p)) if (s.objs[id]) s.objs[id].tapped = true; });
effect('Untap', ['Defined', 'UntapUpTo', 'UntapType', 'Amount'], (s, sa, p) => {
  let ids = affectedObjects(s, sa, p);
  if (p.UntapType) { // "untap up to N lands": the controller chooses among tapped ones
    const opts = s.battlefield.filter(id => s.objs[id].tapped && valid(s, id, `${p.UntapType}.YouCtrl`, sa)), n = Math.min(amount(s, sa, p.Amount ?? 1), opts.length);
    ids = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Bis zu ${n} enttappen`, options: opts, min: p.UntapUpTo === 'True' ? 0 : n, max: n, default: opts.slice(0, n) });
  }
  for (const id of ids) if (s.objs[id]) s.objs[id].tapped = false;
});
effect('TapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) s.objs[id].tapped = true; });
effect('UntapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) s.objs[id].tapped = false; });
effect('PutCounter', ['CounterType', 'CounterNum', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.CounterNum ?? 1);
  for (const id of affectedObjects(s, sa, p)) addCounters(s, id, p.CounterType, n);
});
