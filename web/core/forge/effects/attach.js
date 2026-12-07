// Attach: Auras, Equipment, Fortifications (701.3).
import { effect, affected } from '../ability.js';
import { defined } from '../eval.js';
import { attach } from '../../ops.js';

effect('Attach', ['Object', 'Defined'], (s, sa, p) => {
  const what = (p.Object ? defined(s, sa, p.Object) : [sa.src]).filter(id => s.objs[id]?.zone === 'battlefield');
  const to = affected(s, sa, p, 'Self').find(r => typeof r === 'number' && s.objs[r]?.zone === 'battlefield');
  if (to == null) return;
  for (const id of what) if (id !== to) attach(s, id, to); // 301.5c: an Equipment can't equip itself
});
