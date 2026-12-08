// DealDamage (120), DamageAll.
import { effect, affected, share } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { dealDamages, playerRef, isPlayerRef } from '../../ops.js';
import { living, ch, is } from '../../state.js';

effect('DealDamage', ['NumDmg', 'Defined', 'DamageSource', 'DividedAsYouChoose', 'DamageMap', 'RememberDamaged', 'ReplaceDyingDefined'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const src = p.DamageSource ? defined(s, sa, p.DamageSource)[0] : sa.src;
  const list = affected(s, sa, p).map(target => ({ src, target, n: share(sa, p, target, n) }));
  if (p.DamageMap) sa.damageMap ||= []; // dealt together by DamageResolve (120.3)
  if (sa.damageMap) { sa.damageMap.push(...list); return; } // RepeatEach DamageMap$: dealt together afterwards
  const dealt = dealDamages(s, list); // 120.3: at once
  sa.lastAmount = dealt.reduce((a, b) => a + b, 0);
  afterDamage(s, sa, p, list, dealt);
});

function afterDamage(s, sa, p, list, dealt) {
  if (p.RememberDamaged) sa.remembered.push(...list.filter((x, i) => dealt[i] > 0).map(x => x.target));
  if (p.ReplaceDyingDefined) { // 614.1a: "if that creature would die this turn, exile it instead" (zones.js)
    const [d, f] = p.ReplaceDyingDefined.split('.');
    const ids = defined(s, sa, d).filter(r => !isPlayerRef(r) && (!f || valid(s, r, `Card.${f}`, sa)));
    if (ids.length) s.effects.push({ ts: s.ts++, ids: [], mod: {}, until: 'eot', exileIfDies: ids });
  }
}

effect('DamageAll', ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription', 'RememberDamaged', 'ReplaceDyingDefined', 'DamageSource'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg), src = p.DamageSource ? defined(s, sa, p.DamageSource).find(r => !isPlayerRef(r)) : sa.src;
  if (src == null) return; // the source is gone
  const objs = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : [];
  const players = p.ValidPlayers ? living(s).map(playerRef).filter(r => valid(s, r, p.ValidPlayers, sa)) : [];
  const list = [...objs, ...players].map(target => ({ src, target, n }));
  if (sa.damageMap) sa.damageMap.push(...list); else afterDamage(s, sa, p, list, dealDamages(s, list));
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
