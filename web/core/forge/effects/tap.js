// Tap, Untap (701.26), TapAll, UntapAll, PutCounter (122).
import { effect, affectedObjects } from '../ability.js';
import { amount, valid } from '../eval.js';
import { addCounters } from '../../ops.js';

effect('Tap', ['Defined', 'ETB'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p)) if (s.objs[id]) s.objs[id].tapped = true; });
effect('Untap', ['Defined'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p)) if (s.objs[id]) s.objs[id].tapped = false; });
effect('TapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) s.objs[id].tapped = true; });
effect('UntapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) s.objs[id].tapped = false; });
effect('PutCounter', ['CounterType', 'CounterNum', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.CounterNum ?? 1);
  for (const id of affectedObjects(s, sa, p)) addCounters(s, id, p.CounterType, n);
});
