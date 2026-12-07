// Token (111, 701.7 create).
import { effect } from '../ability.js';
import { amount, defined } from '../eval.js';
import { createToken, seatOf, isPlayerRef } from '../../ops.js';
import { modOf } from '../../statics.js';
import { enterAttacking } from '../../combat.js';

effect('Token', ['TokenAmount', 'TokenScript', 'TokenOwner', 'TokenTapped', 'RememberTokens', 'TokenPower', 'TokenToughness', 'PumpKeywords', 'PumpDuration',
  'TokenAttacking', 'AtEOT'], (s, sa, p) => {
  const n = amount(s, sa, p.TokenAmount ?? 1);
  const owners = p.TokenOwner ? defined(s, sa, p.TokenOwner).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  const made = [];
  for (const seat of owners) for (const script of p.TokenScript.split(',')) for (let i = 0; i < n; i++) {
    const t = createToken(s, `@${script.trim()}`, seat, { tapped: p.TokenTapped === 'True' });
    if (!t) continue;
    made.push(t.id);
    if (p.RememberTokens) sa.remembered.push(t.id);
    if (p.TokenAttacking === 'True') enterAttacking(s, t.id, seat, s.combat?.attackers[sa.src]?.target); // 508.4
  }
  if (!made.length) return;
  // "create an X/X token": the X is fixed as the token is created
  if (p.TokenPower != null || p.TokenToughness != null) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { SetPower: p.TokenPower, SetToughness: p.TokenToughness }), until: null });
  if (p.PumpKeywords) s.effects.push({ ts: s.ts++, ids: made, mod: modOf(s, sa, { AddKeyword: p.PumpKeywords }), until: p.PumpDuration === 'Permanent' ? null : 'eot' });
  if (p.AtEOT) { // 603.7: "exile/sacrifice those tokens at the beginning of the next end step"
    const exec = p.AtEOT === 'Sacrifice' ? 'DB$ SacrificeAll | Defined$ DelayTriggerRemembered' : 'DB$ ChangeZone | Defined$ DelayTriggerRemembered | Origin$ Battlefield | Destination$ Exile';
    s.delayed.push({ t: { Mode: 'Phase', Phase: 'End of Turn', Execute: 'AtEOTDo' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: { AtEOTDo: exec }, remembered: made });
  }
});
