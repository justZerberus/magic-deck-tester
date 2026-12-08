// Pump / PumpAll: +N/+N and keywords until end of turn (layer 6 and 7c, 613; 611.2c locks the affected set).
import { effect, affectedObjects, atEOT } from '../ability.js';
import { amount, valid } from '../eval.js';

function pump(s, sa, p, ids) {
  const zone = (p.PumpZone || 'Battlefield').toLowerCase();
  ids = ids.filter(id => s.objs[id]?.zone === zone);
  if (!ids.length) return;
  const mod = { AddPower: amount(s, sa, p.NumAtt ?? 0), AddToughness: amount(s, sa, p.NumDef ?? 0) };
  if (p.KW) mod.AddKeyword = p.KW.split(/\s*&\s*/);
  s.effects.push({ ts: s.ts++, ids, mod, until: p.Duration === 'Permanent' ? null : 'eot' });
  atEOT(s, sa, p.AtEOT, ids);
}

effect('Pump', ['NumAtt', 'NumDef', 'KW', 'Defined', 'Duration', 'AtEOT'], (s, sa, p) => pump(s, sa, p, affectedObjects(s, sa, p)));
effect('PumpAll', ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration', 'AtEOT'], (s, sa, p) => pump(s, sa, p, s.battlefield.filter(id => valid(s, id, p.ValidCards, sa))));

/** "Target creature loses flying until end of turn" (Forge Debuff). */
effect('Debuff', ['Keywords', 'Defined', 'Duration'], (s, sa, p) => {
  const ids = affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield');
  if (ids.length) s.effects.push({ ts: s.ts++, ids, mod: { RemoveKeyword: p.Keywords.split(/\s*&\s*/) }, until: p.Duration === 'Permanent' ? null : 'eot' });
});
