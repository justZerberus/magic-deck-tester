// DealDamage (120), DamageAll.
import { effect, affected, share, allValid } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { dealDamages, playerRef, isPlayerRef, seatOf } from '../../ops.js';
import { living, ch, is, hasKw } from '../../state.js';
import { obj, current } from '../../zones.js';
import { ask } from '../../ask.js';

effect('DealDamage', ['RememberRedirectedExcess', 'DividerOnResolution', 'CardChoices', 'PlayerChoices', 'NumDmg', 'Defined', 'DamageSource', 'DividedAsYouChoose', 'DivideEvenly', 'DamageMap', 'RememberDamaged', 'ReplaceDyingDefined', 'ExcessDamage', 'ExcessDamageCondition', 'RememberAmount', 'NoPrevention', 'ExcessSVar', 'ExcessSVarCondition'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg);
  const src = p.DamageSource ? defined(s, sa, p.DamageSource)[0] : sa.src;
  const opts = p.CardChoices || p.PlayerChoices ? [...(p.CardChoices ? s.battlefield.filter(id => valid(s, id, p.CardChoices, sa)) : []), ...(p.PlayerChoices ? living(s).map(playerRef).filter(r => valid(s, r, p.PlayerChoices, sa)) : [])] : null;
  const chosen = opts && (opts.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Wem Schaden zufügen?', options: opts, min: 1, max: 1, default: [opts.find(r => isPlayerRef(r) && r !== playerRef(sa.ctrl)) ?? opts[0]] }) : []); // "to a creature or player of your choice": chosen, not targeted (Comet)
  const split = p.DividerOnResolution && divideNow(s, sa, p, affected(s, sa, p), n);
  const list = excess(s, sa, p, (chosen ?? affected(s, sa, p)).map(target => ({ src, target, n: split ? split.get(target) : share(sa, p, target, n), ...(p.NoPrevention === 'True' && { noPrevent: true }) })).filter(d => !split || d.n > 0)); // "this damage can't be prevented"
  if (p.DamageMap) sa.damageMap ||= []; // dealt together by DamageResolve (120.3)
  if (sa.damageMap) { sa.damageMap.push(...list); return; } // RepeatEach DamageMap$: dealt together afterwards
  const dealt = dealNoting(s, sa, p, list); // 120.3: at once
  sa.lastAmount = dealt.reduce((a, b) => a + b, 0);
  if (p.RememberAmount === 'True') sa.rememberedNumber = (sa.rememberedNumber ?? 0) + sa.lastAmount; // "you gain life equal to the damage dealt this way"
  afterDamage(s, sa, p, list, dealt);
});

/** "divided as its controller chooses among any number of those Wolves" (Master of the Wild Hunt): that player splits n at resolution. */
function divideNow(s, sa, p, targets, n) {
  const seat = defined(s, sa, p.DividerOnResolution).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl, out = new Map();
  let left = n;
  targets.forEach((t, i) => {
    const k = i === targets.length - 1 ? left : ask(s, { seat, kind: 'number', prompt: `Schaden für ${isPlayerRef(t) ? s.players[seatOf(t)].name : ch(s, obj(s, t)).name} (noch ${left})`, min: 0, max: left, default: left });
    out.set(t, k);
    left -= k;
  });
  return out;
}

/** Deal the damage at once; ExcessSVar$ notes the excess damage dealt to creatures (120.10: "if … is dealt excess damage this way"). */
function dealNoting(s, sa, p, list) {
  const lethal = p.ExcessSVar && list.map(d => lethalOf(s, d));
  const dealt = dealDamages(s, list);
  if (p.ExcessSVar) sa.svars = { ...sa.svars, [p.ExcessSVar]: String(list.reduce((n, d, i) => n + (lethal[i] != null && (!p.ExcessSVarCondition || valid(s, d.target, p.ExcessSVarCondition, sa)) ? Math.max(0, dealt[i] - lethal[i]) : 0), 0)) };
  return dealt;
}

/** 120.4a: damage beyond lethal to a creature goes to ExcessDamage$ instead ("if it has trample, excess damage is dealt to that creature's controller"). */
function excess(s, sa, p, list) {
  const src = obj(s, list[0]?.src), to = p.ExcessDamage && defined(s, sa, p.ExcessDamage)[0];
  if (to == null || !src || (p.ExcessDamageCondition && !valid(s, src.id, p.ExcessDamageCondition, sa))) return list;
  return list.flatMap(d => {
    const lethal = lethalOf(s, d);
    if (lethal == null || d.n <= lethal) return [d];
    if (p.RememberRedirectedExcess === 'True') sa.rememberedNumber = (sa.rememberedNumber ?? 0) + d.n - lethal; // "if excess damage would be dealt … you convert NICKNAME" (Megatron)
    return [{ ...d, n: lethal }, { src: d.src, target: to, n: d.n - lethal }];
  });
}
/** 120.4a, 702.2c: lethal damage for a creature, null for anything else. */
function lethalOf(s, d) {
  const o = !isPlayerRef(d.target) && s.objs[d.target], c = o && ch(s, o), src = obj(s, d.src);
  if (!c || !is(c, 'Creature')) return null;
  const left = Math.max(0, c.t - (o.damage || 0));
  return left && src && hasKw(ch(s, src), 'Deathtouch') ? 1 : left;
}

function afterDamage(s, sa, p, list, dealt) {
  if (p.RememberDamaged) sa.remembered.push(...list.filter((x, i) => dealt[i] > 0).map(x => x.target));
  if (p.ReplaceDyingDefined) { // 614.1a: "if that creature would die this turn, exile it instead" (zones.js)
    const [d, f] = p.ReplaceDyingDefined.split('.');
    const ids = defined(s, sa, d).filter(r => !isPlayerRef(r) && (!f || valid(s, r, `Card.${f}`, sa)));
    if (ids.length) s.effects.push({ ts: s.ts++, ids: [], mod: {}, until: 'eot', exileIfDies: ids });
  }
}

// "each of those creatures deals damage equal to its power to …": NumDmg counted for each damager (Count$CardPower), all at once (120.3)
effect('EachDamage', ['NumDmg', 'DefinedDamagers', 'ValidCards', 'EachToItself', 'Defined', 'ToEachOther'], (s, sa, p) => {
  if (p.ToEachOther) { // "each of those creatures deals damage equal to its toughness to the other" (Grim Contest): the targets of all parts, at once
    const ids = (p.ToEachOther === 'Targeted' ? Object.values(sa.targets).flat() : defined(s, sa, p.ToEachOther)).filter(r => !isPlayerRef(r) && s.objs[r]?.zone === 'battlefield');
    const list = ids.flatMap(src => ids.filter(t => t !== src).map(target => ({ src, target, n: amount(s, { ...sa, src }, p.NumDmg ?? 0) })));
    afterDamage(s, sa, p, list, dealDamages(s, list));
    return;
  }
  const damagers = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : defined(s, sa, p.DefinedDamagers || 'Self').filter(r => !isPlayerRef(r) && s.objs[r]?.zone === 'battlefield');
  const to = p.EachToItself ? null : p.Defined ? defined(s, sa, p.Defined) : affected(s, sa, p);
  const list = damagers.flatMap(src => (to || [src]).filter(t => t !== src || p.EachToItself).map(target => ({ src, target, n: amount(s, { ...sa, src }, p.NumDmg ?? 0) })));
  if (sa.damageMap) sa.damageMap.push(...list); else afterDamage(s, sa, p, list, dealDamages(s, list));
});

effect('DamageAll', ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription', 'RememberDamaged', 'ReplaceDyingDefined', 'DamageSource'], (s, sa, p) => {
  const n = amount(s, sa, p.NumDmg), src = p.DamageSource ? defined(s, sa, p.DamageSource).find(r => !isPlayerRef(r)) : sa.src;
  if (src == null) return; // the source is gone
  const objs = p.ValidCards ? allValid(s, sa, p) : [];
  const players = p.ValidPlayers ? living(s).map(playerRef).filter(r => valid(s, r, p.ValidPlayers, sa)) : [];
  const list = [...objs, ...players].map(target => ({ src, target, n }));
  if (sa.damageMap) sa.damageMap.push(...list); else afterDamage(s, sa, p, list, dealDamages(s, list));
});

effect('DamageResolve', ['NoPrevention'], (s, sa) => { /* NoPrevention$: each entry of the map already carries it (DealDamage) */ const map = sa.damageMap || []; delete sa.damageMap; dealDamages(s, map); }); // all damage of the DamageMap$ at once

// 701.14: fight. Fighters as Forge picks them: Defined first, then the target (or two Defined, or two targets).
effect('Fight', ['Defined', 'ExcessSVar', 'ExcessSVarCondition', 'ReplaceDyingDefined'], (s, sa, p) => {
  const objs = refs => refs.filter(r => !isPlayerRef(r));
  const tg = p.ValidTgts ? objs(sa.targets[sa.cur] || []) : [];
  let df = p.Defined ? objs(defined(s, sa, p.Defined)) : [];
  if (p.Defined === 'Targeted' && df.length < 2 && !tg.length) df = objs([...new Set(Object.values(sa.targets).flat())].map(r => current(s, r))); // "those creatures fight": the targets of the whole chain (Arena)
  const [a, b] = df.length > 1 && !tg.length ? df : df.length ? [df[0], tg[0]] : tg;
  const ok = id => s.objs[id]?.zone === 'battlefield' && is(ch(s, s.objs[id]), 'Creature');
  if (a == null || b == null || !ok(a) || !ok(b)) return; // 701.14b
  const pw = id => Math.max(0, ch(s, s.objs[id]).p ?? 0);
  s.events.push({ type: 'Fight', cards: a === b ? [a] : [a, b] });
  for (const id of new Set([a, b])) { s.objs[id].fought = s.turn.n; s.events.push({ type: 'Fighter', card: id }); } // "a creature that fought this turn" (Boxing Ring) // "whenever one or more creatures you control fight" (Neyith)
  const list = a === b ? [{ src: a, target: a, n: 2 * pw(a) }] : [{ src: a, target: b, n: pw(a) }, { src: b, target: a, n: pw(b) }]; // 701.14c, d: not combat damage
  afterDamage(s, sa, p, list, dealNoting(s, sa, p, list)); // ReplaceDyingDefined$: "if that creature would die this turn, exile it instead"
});
