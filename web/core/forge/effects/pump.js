// Pump / PumpAll: +N/+N and keywords until end of turn (layer 6 and 7c, 613; 611.2c locks the affected set).
import { effect, affectedObjects, affectedPlayers, atEOT, lasting } from '../ability.js';
import { amount, valid } from '../eval.js';
import { ask } from '../../ask.js';
import { ch } from '../../state.js';

function pump(s, sa, p, ids) {
  const zone = (p.PumpZone || 'Battlefield').toLowerCase();
  ids = ids.filter(id => s.objs[id]?.zone === zone);
  if (!ids.length) return;
  const n = (v, id, stat) => (v === 'Double' ? ch(s, s.objs[id])[stat] ?? 0 : amount(s, sa, v ?? 0)); // "double its power": +X where X is its power (701.10)
  const mod = { AddPower: n(p.NumAtt, ids[0], 'p'), AddToughness: n(p.NumDef, ids[0], 't') };
  if (p.KW) mod.AddKeyword = p.KW.split(/\s*&\s*/);
  if (p.KWChoice) { const ks = p.KWChoice.split(','); mod.AddKeyword = [...(mod.AddKeyword || []), ks[ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Fähigkeit wählen', options: ks.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] })[0]]]; }
  const last = lasting(s, sa, p.Duration);
  if (p.NumAtt === 'Double' || p.NumDef === 'Double') for (const id of ids) s.effects.push({ ts: s.ts++, ids: [id], mod: { ...mod, AddPower: n(p.NumAtt, id, 'p'), AddToughness: n(p.NumDef, id, 't') }, ...last });
  else s.effects.push({ ts: s.ts++, ids, mod, ...last });
  atEOT(s, sa, p.AtEOT, ids);
}

effect('Pump', ['NumAtt', 'NumDef', 'KW', 'KWChoice', 'Defined', 'Duration', 'AtEOT'], (s, sa, p) => {
  const players = affectedPlayers(s, sa, p, 'Self'); // "you gain protection from everything": keywords of players (statics.js playerKeywords)
  if (players.length && p.KW) s.effects.push({ ts: s.ts++, ids: [], players, mod: { AddKeyword: p.KW.split(/\s*&\s*/) }, ...lasting(s, sa, p.Duration) });
  pump(s, sa, p, affectedObjects(s, sa, p));
});
effect('PumpAll', ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration', 'AtEOT'], (s, sa, p) => pump(s, sa, p, s.battlefield.filter(id => valid(s, id, p.ValidCards, sa))));

/** "Target creature loses flying until end of turn" (Forge Debuff). */
effect('Debuff', ['Keywords', 'Defined', 'Duration'], (s, sa, p) => {
  const ids = affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield');
  if (ids.length) s.effects.push({ ts: s.ts++, ids, mod: { RemoveKeyword: p.Keywords.split(/\s*&\s*/) }, ...lasting(s, sa, p.Duration) });
});
