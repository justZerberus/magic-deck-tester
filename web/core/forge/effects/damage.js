// DealDamage (120), DamageAll.
import { effect, affected, share } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { dealDamages, playerRef, isPlayerRef } from '../../ops.js';
import { living, ch, is } from '../../state.js';

effect('DealDamage', ['NumDmg', 'Defined', 'DamageSource', 'DividedAsYouChoose', 'DamageMap'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const src = p.DamageSource ? defined(s, sa, p.DamageSource)[0] : sa.src;
  const list = affected(s, sa, p).map(target => ({ src, target, n: share(sa, p, target, n) }));
  if (p.DamageMap) sa.damageMap ||= []; // dealt together by DamageResolve (120.3)
  if (sa.damageMap) { sa.damageMap.push(...list); return; } // RepeatEach DamageMap$: dealt together afterwards
  sa.lastAmount = dealDamages(s, list).reduce((a, b) => a + b, 0); // 120.3: at once
});

effect('DamageAll', ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const objs = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : [];
  const players = p.ValidPlayers ? living(s).map(playerRef).filter(r => valid(s, r, p.ValidPlayers, sa)) : [];
  const list = [...objs, ...players].map(target => ({ src: sa.src, target, n }));
  if (sa.damageMap) sa.damageMap.push(...list); else dealDamages(s, list);
});

effect('DamageResolve', [], (s, sa) => { const map = sa.damageMap || []; delete sa.damageMap; dealDamages(s, map); }); // all damage of the DamageMap$ at once

// 701.14: fight. Fighters as Forge picks them: Defined first, then the target (or two Defined, or two targets).
effect('Fight', ['Defined'], (s, sa, p) => {
  const objs = refs => refs.filter(r => !isPlayerRef(r));
  const tg = p.ValidTgts ? objs(sa.targets[sa.cur] || []) : [], df = p.Defined ? objs(defined(s, sa, p.Defined)) : [];
  const [a, b] = df.length > 1 && !tg.length ? df : df.length ? [df[0], tg[0]] : tg;
  const ok = id => s.objs[id]?.zone === 'battlefield' && is(ch(s, s.objs[id]), 'Creature');
  if (a == null || b == null || !ok(a) || !ok(b)) return; // 701.14b
  const pw = id => Math.max(0, ch(s, s.objs[id]).p ?? 0);
  dealDamages(s, a === b ? [{ src: a, target: a, n: 2 * pw(a) }] : [{ src: a, target: b, n: pw(a) }, { src: b, target: a, n: pw(b) }]); // 701.14c, d: not combat damage
});
