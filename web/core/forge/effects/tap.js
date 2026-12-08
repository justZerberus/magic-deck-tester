// Tap, Untap (701.26), TapAll, UntapAll, PutCounter (122).
import { effect, affectedObjects, affectedPlayers, affected, share } from '../ability.js';
import { amount, valid, defined, ZONES } from '../eval.js';
import { ch } from '../../state.js';
import { obj, hooks } from '../../zones.js';
import { addCounters, isPlayerRef, seatOf, tap, untap } from '../../ops.js';
import { ask } from '../../ask.js';

effect('Tap', ['Defined', 'ETB'], (s, sa, p) => { for (const id of affectedObjects(s, sa, p)) tap(s, id); });
effect('Untap', ['Defined', 'UntapUpTo', 'UntapType', 'Amount'], (s, sa, p) => {
  if (p.UntapType) { // "untap up to N lands": each defined player chooses among their tapped ones (Forge UntapEffect)
    for (const seat of affectedPlayers(s, sa, p, 'You')) {
      const opts = s.battlefield.filter(id => s.objs[id].tapped && s.objs[id].ctrl === seat && valid(s, id, p.UntapType, sa)), n = Math.min(amount(s, sa, p.Amount ?? 1), opts.length);
      for (const id of ask(s, { seat, kind: 'choose', prompt: `Bis zu ${n} enttappen`, options: opts, min: p.UntapUpTo === 'True' ? 0 : n, max: n, default: opts.slice(0, n) })) untap(s, id);
    }
    return;
  }
  for (const id of affectedObjects(s, sa, p)) untap(s, id);
});
effect('TapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) tap(s, id); });
effect('UntapAll', ['ValidCards'], (s, sa, p) => { for (const id of s.battlefield) if (valid(s, id, p.ValidCards, sa)) untap(s, id); });
// ETB$ True: put on as the object enters (used by "enters with … counters" replacements, where it is entering right now)
effect('PutCounter', ['CounterType', 'CounterNum', 'Defined', 'Adapt', 'ETB', 'DividedAsYouChoose', 'Choices', 'ChoiceAmount', 'MinChoiceAmount', 'ChoiceZone', 'ChoiceOptional', 'Chooser', 'Monstrosity', 'Bolster', 'Station'], (s, sa, p) => {
  const n = p.Station ? (sa.tapped || []).reduce((a, id) => a + Math.max(0, ch(s, obj(s, id) || {}).p ?? 0), 0) // 702.184a: the tapped creature's power
    : amount(s, sa, p.Adapt ?? p.Monstrosity ?? p.Bolster ?? p.CounterNum ?? 1), type = p.Adapt || p.Monstrosity || p.Bolster ? 'P1P1' : p.CounterType;
  for (const r of p.Choices || p.Bolster ? chosen(s, sa, p) : affected(s, sa, p, 'Self')) {
    if (isPlayerRef(r)) { // 122.1; replacement effects may change how many (614.1)
      const pl = s.players[seatOf(r)], k = hooks.addingCounters?.(s, r, type, n, {}) ?? n;
      if (k > 0) { if (type === 'POISON') pl.poison += k; else (pl.counters ||= {})[type] = (pl.counters[type] || 0) + k; }
      continue;
    }
    if (p.Adapt && s.objs[r]?.counters?.P1P1 > 0) continue; // 701.46a adapt: only without +1/+1 counters
    if (p.Monstrosity && (s.objs[r]?.zone !== 'battlefield' || s.objs[r].monstrous != null)) continue; // 701.37a
    addCounters(s, r, type, share(sa, p, r, n));
    if (p.Monstrosity) { s.objs[r].monstrous = n; s.events.push({ type: 'BecomeMonstrous', card: r, amount: n }); } // 701.37b, c
  }
});

/** Choices$ (chosen as the effect resolves, not targeted) and bolster (701.39a: a creature you control with the least toughness). */
function chosen(s, sa, p) {
  const seat = p.Chooser ? defined(s, sa, p.Chooser).filter(isPlayerRef).map(seatOf)[0] : sa.ctrl;
  if (seat == null) return [];
  const zone = ZONES[p.ChoiceZone || 'Battlefield'];
  let opts = (zone === 'battlefield' || zone === 'exile' ? s[zone] : s.players.flatMap(pl => pl[zone])).filter(id => valid(s, id, p.Bolster ? 'Creature.YouCtrl' : p.Choices, sa));
  if (p.Bolster) { const t = id => ch(s, s.objs[id]).t ?? 0, least = Math.min(...opts.map(t)); opts = opts.filter(id => t(id) === least); }
  const max = Math.min(p.Bolster ? 1 : amount(s, sa, p.ChoiceAmount ?? 1), opts.length);
  const min = p.ChoiceOptional ? 0 : Math.min(p.Bolster ? 1 : amount(s, sa, p.MinChoiceAmount ?? p.ChoiceAmount ?? 1), max);
  if (!max) return [];
  return ask(s, { seat, kind: 'choose', prompt: `${max === 1 ? 'Eine Karte' : `${max} Karten`} für die Marken wählen`, options: opts, min, max, default: opts.slice(0, max) });
}

effect('RemoveCounter', ['CounterType', 'CounterNum', 'Defined'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id], have = o?.counters?.[p.CounterType] || 0;
    const n = Math.min(have, p.CounterNum === 'All' ? have : amount(s, sa, p.CounterNum ?? 1));
    if (!n) continue;
    o.counters[p.CounterType] -= n;
    s.events.push({ type: 'CounterRemoved', card: id, kind: p.CounterType, amount: n });
  }
});

/** "Double the number of each kind of counter on …" (701.10e: putting that many more counters). */
effect('MultiplyCounter', ['CounterType', 'Defined', 'Multiplier'], (s, sa, p) => {
  const m = amount(s, sa, p.Multiplier ?? 2);
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o) continue;
    for (const [type, n] of Object.entries({ ...o.counters })) if (n > 0 && (!p.CounterType || p.CounterType === type)) addCounters(s, id, type, n * (m - 1));
  }
});
