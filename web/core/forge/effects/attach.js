// Attach: Auras, Equipment, Fortifications (701.3).
import { effect, affected } from '../ability.js';
import { defined } from '../eval.js';
import { attach } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch, is } from '../../state.js';

effect('Attach', ['Object', 'Defined', 'Optional'], (s, sa, p) => {
  let what = (p.Object ? defined(s, sa, p.Object) : [sa.src]).filter(id => s.objs[id]?.zone === 'battlefield');
  const to = affected(s, sa, p, 'Self').find(r => typeof r === 'number' && s.objs[r]?.zone === 'battlefield');
  if (to == null) return;
  if (p.Optional === 'True' && what.length) what = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Beliebig viele anlegen', options: what, min: 0, max: what.length, // "attach any number of …"
    default: s.objs[to].ctrl === sa.ctrl ? what.filter(id => is(ch(s, s.objs[id]), 'Equipment') && s.objs[id].attachedTo !== to) : [] });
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
