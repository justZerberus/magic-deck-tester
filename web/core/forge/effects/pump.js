// Pump / PumpAll: +N/+N and keywords until end of turn (layer 6 and 7c, 613; 611.2c locks the affected set).
import { effect, affectedObjects } from '../ability.js';
import { amount, valid } from '../eval.js';

function pump(s, sa, p, ids) {
  ids = ids.filter(id => s.objs[id]?.zone === 'battlefield');
  if (!ids.length) return;
  const e = { ts: s.ts++, ids, p: amount(s, sa, p.NumAtt ?? 0), t: amount(s, sa, p.NumDef ?? 0), until: p.Duration === 'Permanent' ? null : 'eot' };
  if (p.KW) e.kw = p.KW.split(/\s*&\s*/);
  s.effects.push(e);
}

effect('Pump', ['NumAtt', 'NumDef', 'KW', 'Defined', 'Duration'], (s, sa, p) => pump(s, sa, p, affectedObjects(s, sa, p)));
effect('PumpAll', ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration'], (s, sa, p) => pump(s, sa, p, s.battlefield.filter(id => valid(s, id, p.ValidCards, sa))));
