// Destroy (701.8), DestroyAll, Sacrifice (701.21), SacrificeAll.
import { effect, affectedObjects, affectedPlayers, allValid } from '../ability.js';
import { valid, amount, defined } from '../eval.js';
import { destroy, sacrifice, canSacrifice, regenerate } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch, thisTurn } from '../../state.js';
import { int } from '../../rng.js';

const remember = (sa, p, ids) => { if (p.RememberDestroyed || p.RememberSacrificed) sa.remembered.push(...ids); };

effect('Destroy', ['Defined', 'NoRegen', 'RememberDestroyed', 'Sacrifice', 'RememberLKI'], (s, sa, p) => {
  const out = [];
  for (const id of affectedObjects(s, sa, p)) {
    const n = p.Sacrifice ? sacrifice(s, id) : destroy(s, id, p.NoRegen === 'True', sa.ctrl);
    if (n) out.push(n.id);
    if (n && p.RememberLKI) sa.remembered.push(id); // the destroyed permanent as it last existed
  }
  remember(sa, p, out);
});

effect('DestroyAll', ['ValidCards', 'NoRegen', 'NoRegenValid', 'RememberDestroyed', 'RememberAllObjects', 'Zone', 'Hidden'], (s, sa, p) => { // NoRegenValid$: "creatures destroyed this way can't be regenerated" (Catastrophe: land creatures) // Zone$ Battlefield: the only zone permanents are destroyed in; Hidden$: an AI hint
  const ids = allValid(s, sa, p); // 701.8: all at once
  const noRegen = ids.filter(id => p.NoRegen === 'True' || (p.NoRegenValid && valid(s, id, p.NoRegenValid, sa)));
  if (p.RememberAllObjects) sa.remembered.push(...ids); // all of them, destroyed or not (Angrath: "their total power")
  const out = ids.map(id => destroy(s, id, noRegen.includes(id), sa.ctrl)).filter(Boolean).map(o => o.id);
  remember(sa, p, out);
});

// 701.19: a regeneration shield for this turn (used by destroy in ops.js; cleared in cleanup)
const shield = (s, ids) => { for (const id of ids) if (s.objs[id]?.zone === 'battlefield') s.objs[id].regen = (s.objs[id].regen || 0) + 1; };
effect('Regeneration', ['Defined'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield')) regenerate(s, id); }); // "if it would be destroyed, regenerate it": now, no shield (701.19a)
effect('HealDamage', ['Defined'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p)) if (s.objs[id]) { s.objs[id].damage = 0; delete s.objs[id].deathtouched; } }); // "remove all damage from it" (Dr. McCoy)
effect('Regenerate', ['Defined', 'RegenerationAbility'], (s, sa, p) => {
  const ids = affectedObjects(s, sa, p, 'Self');
  shield(s, ids);
  if (p.RegenerationAbility) for (const id of ids.filter(id => s.objs[id]?.zone === 'battlefield')) { // "you gain control of that creature if it regenerates this way" (Debt of Loyalty): runs as this shield is used
    const tag = s.ts++;
    (s.objs[id].regenTags ||= []).push(tag);
    s.delayed.push({ t: { Mode: 'Regenerated', Shield: tag, Execute: p.RegenerationAbility, Static: 'True' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: sa.extraSvars, remembered: [...sa.remembered] });
  }
});
effect('RegenerateAll', ['ValidCards'], (s, sa, p) => shield(s, allValid(s, sa, p)));

effect('Sacrifice', ['Random', 'ShowSacrificedCards', 'SacValid', 'Defined', 'Amount', 'RememberSacrificed', 'SacMessage', 'Optional', 'Exploit', 'ChangeNum', 'StrictAmount', 'SacEachValid', 'Destroy', 'Mandatory', 'Mode', 'ValidCard'], (s, sa, p) => { // ValidCard$ Card.Self (Departed Deckhand): an older spelling of the default, the source; // Mode$ TgtChoose: each player chooses their own (the default)
  const n = amount(s, sa, p.Amount ?? p.ChangeNum ?? 1), out = []; // ChangeNum$: Forge's older spelling of Amount$ (Glacial Chasm)
  const may = seat => !p.Optional || ask(s, { seat, kind: 'yesno', prompt: `${p.SacMessage || p.SacValid || 'Diese Karte'} opfern?`, default: true });
  if ((p.SacValid || 'Self') === 'Self' || p.SacValid === 'Card.Self') {
    if (!may(sa.ctrl)) return;
    const n2 = sacrifice(s, sa.src);
    if (n2) out.push(n2.id);
  } else {
    const kill = p.Destroy === 'True' ? id => destroy(s, id, false, sa.ctrl) : id => sacrifice(s, id); // "chooses a creature they control. Destroy that creature." (Imperial Edict)
    seats: for (const seat of affectedPlayers(s, sa, p)) {
      const pick = [];
      for (const [i, v] of (p.SacEachValid === 'True' ? p.SacValid.split(' & ') : [p.SacValid]).entries()) { // "sacrifices an artifact and a land": a different permanent for each
        const opts = s.battlefield.filter(id => !pick.includes(id) && s.objs[id].ctrl === seat && (p.Destroy === 'True' || canSacrifice(s, id)) && valid(s, id, v, { ...sa, ctrl: seat }));
        if (p.StrictAmount === 'True' && opts.length < n) continue seats; // "you may sacrifice two Foods": all of them or none
        if (i === 0 && opts.length && !may(seat)) continue seats;
        const k = Math.min(n, opts.length);
        if (p.Random === 'True') { const pool = [...opts]; for (let j = 0; j < k; j++) pick.push(...pool.splice(int(s, pool.length), 1)); continue; } // "sacrifices a permanent at random" (Tyrant of Discord)
        pick.push(...ask(s, { seat, kind: 'choose', prompt: `${k} ${p.Destroy === 'True' ? 'zerstören' : 'opfern'} (${v})`, options: opts, min: k, max: k,
          default: [...opts].sort((a, b) => (ch(s, s.objs[a]).cmc - ch(s, s.objs[b]).cmc)).slice(0, k) }));
      }
      for (const id of pick) {
        const o = kill(id);
        if (o) out.push(o.id);
        if (o && p.Exploit) { s.events.push({ type: 'Exploited', card: id, source: sa.src }); (thisTurn(s).exploited ||= []).push(id); } // 702.110b: "when it exploits a creature"; id stays readable as LKI
      }
    }
  }
  remember(sa, p, out);
});

effect('SacrificeAll', ['ValidCards', 'Defined', 'Controller', 'RememberSacrificed'], (s, sa, p) => {
  let ids = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : affectedObjects(s, sa, p);
  if (p.Controller) { const who = defined(s, sa, p.Controller); ids = ids.filter(id => s.objs[id]?.zone === 'battlefield' && who.includes(`p${s.objs[id].ctrl}`)); } // 701.21a: only your own
  remember(sa, p, ids.map(id => sacrifice(s, id)?.id).filter(id => id != null));
});
