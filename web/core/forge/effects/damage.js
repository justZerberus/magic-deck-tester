// DealDamage (120), DamageAll.
import { effect, affected } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { dealDamage, playerRef } from '../../ops.js';
import { living } from '../../state.js';

effect('DealDamage', ['NumDmg', 'Defined', 'DamageSource'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const src = p.DamageSource ? defined(s, sa, p.DamageSource)[0] : sa.src;
  let total = 0;
  for (const t of affected(s, sa, p)) total += dealDamage(s, src, t, n);
  sa.lastAmount = total;
});

effect('DamageAll', ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const objs = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : [];
  const players = p.ValidPlayers ? living(s).map(playerRef).filter(r => valid(s, r, p.ValidPlayers, sa)) : [];
  for (const t of [...objs, ...players]) dealDamage(s, sa.src, t, n); // shortcut: dealt one by one, not as one simultaneous event (120.3), M9 with damage replacement
});
