// Token (111, 701.7 create).
import { effect } from '../ability.js';
import { amount, defined } from '../eval.js';
import { createToken, seatOf, isPlayerRef } from '../../ops.js';

effect('Token', ['TokenAmount', 'TokenScript', 'TokenOwner', 'TokenTapped', 'RememberTokens'], (s, sa, p) => {
  const n = amount(s, sa, p.TokenAmount ?? 1);
  const owners = p.TokenOwner ? defined(s, sa, p.TokenOwner).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  for (const seat of owners) for (const script of p.TokenScript.split(',')) for (let i = 0; i < n; i++) {
    const t = createToken(s, `@${script.trim()}`, seat, { tapped: p.TokenTapped === 'True' });
    if (t && p.RememberTokens) sa.remembered.push(t.id);
  }
});
