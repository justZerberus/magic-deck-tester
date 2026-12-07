// DealDamage (120), DamageAll.
import { effect, affected } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { dealDamages, playerRef } from '../../ops.js';
import { living } from '../../state.js';

effect('DealDamage', ['NumDmg', 'Defined', 'DamageSource'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const src = p.DamageSource ? defined(s, sa, p.DamageSource)[0] : sa.src;
  sa.lastAmount = dealDamages(s, affected(s, sa, p).map(target => ({ src, target, n }))).reduce((a, b) => a + b, 0); // 120.3: at once
});

effect('DamageAll', ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const objs = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : [];
  const players = p.ValidPlayers ? living(s).map(playerRef).filter(r => valid(s, r, p.ValidPlayers, sa)) : [];
  dealDamages(s, [...objs, ...players].map(target => ({ src: sa.src, target, n })));
});
