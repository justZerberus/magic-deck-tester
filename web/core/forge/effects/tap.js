// Tap, Untap (701.26), TapAll, UntapAll, PutCounter (122).
import { effect, affectedObjects, affected, share } from '../ability.js';
import { amount, valid } from '../eval.js';
import { addCounters, isPlayerRef, seatOf } from '../../ops.js';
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
// ETB$ True: put on as the object enters (used by "enters with … counters" replacements, where it is entering right now)
effect('PutCounter', ['CounterType', 'CounterNum', 'Defined', 'Adapt', 'ETB', 'DividedAsYouChoose'], (s, sa, p) => {
  const n = amount(s, sa, p.Adapt ?? p.CounterNum ?? 1), type = p.Adapt ? 'P1P1' : p.CounterType;
  for (const r of affected(s, sa, p, 'Self')) {
    if (isPlayerRef(r)) { const pl = s.players[seatOf(r)]; if (type === 'POISON') pl.poison += n; else (pl.counters ||= {})[type] = (pl.counters[type] || 0) + n; continue; } // 122.1
    if (p.Adapt && s.objs[r]?.counters?.P1P1 > 0) continue; // 701.46a adapt: only without +1/+1 counters
    addCounters(s, r, type, share(sa, p, r, n));
  }
});

effect('RemoveCounter', ['CounterType', 'CounterNum', 'Defined'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id], have = o?.counters?.[p.CounterType] || 0;
    const n = Math.min(have, p.CounterNum === 'All' ? have : amount(s, sa, p.CounterNum ?? 1));
    if (!n) continue;
    o.counters[p.CounterType] -= n;
    s.events.push({ type: 'CounterRemoved', card: id, kind: p.CounterType, amount: n });
  }
});

/** "Double the number of each kind of counter on …" (701.10e: putting that many more counters). */
effect('MultiplyCounter', ['CounterType', 'Defined', 'Multiplier'], (s, sa, p) => {
  const m = amount(s, sa, p.Multiplier ?? 2);
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o) continue;
    for (const [type, n] of Object.entries({ ...o.counters })) if (n > 0 && (!p.CounterType || p.CounterType === type)) addCounters(s, id, type, n * (m - 1));
  }
});
