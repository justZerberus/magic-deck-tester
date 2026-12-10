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

// 701.3d: unattach (reconfigure 702.151a, "unattach Equipment")
effect('Unattach', ['Defined'], (s, sa, p) => {
  for (const id of affected(s, sa, p, 'Self')) {
    const o = s.objs[id];
    if (o?.attachedTo == null) continue;
    s.events.push({ type: 'Unattached', attachment: id, object: o.attachedTo });
    o.attachedTo = null;
  }
});
