// Tap, Untap (701.26), TapAll, UntapAll, PutCounter (122).
import { effect, affectedObjects, affectedPlayers, affected, share, allValid } from '../ability.js';
import { amount, valid, defined, ZONES } from '../eval.js';
import { ch, hasKw } from '../../state.js';
import { obj, hooks } from '../../zones.js';
import { activeStatics, tapPower, sharedKeywords } from '../../statics.js';
import { support } from '../registry.js';
support('static:CanAdapt', 'static:CanAdapt.ValidCard');
import { addCounters, removeCounters, isPlayerRef, seatOf, playerRef, tap, untap } from '../../ops.js';
import { ask } from '../../ask.js';
import { int } from '../../rng.js';

effect('Tap', ['Tapper', 'Defined', 'ETB', 'CardChoices', 'AnyNumber', 'ChoiceAmount', 'ChoicePrompt', 'RememberTapped'], (s, sa, p) => {
  const by = p.Tapper ? defined(s, sa, p.Tapper).filter(isPlayerRef).map(seatOf)[0] : undefined, was = s.actor; // "that player taps" (Tangle Wire): they tap them, for "whenever a player taps"
  let ids = affectedObjects(s, sa, p);
  if (p.CardChoices) { // "tap any number of untapped Gates you control" (Guild Summit)
    const opts = s.battlefield.filter(id => valid(s, id, p.CardChoices, sa)), n = Math.min(opts.length, amount(s, sa, p.ChoiceAmount ?? 1));
    ids = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: p.ChoicePrompt || `Bis zu ${n} tappen`, options: opts, min: p.AnyNumber === 'True' ? 0 : n, max: n, default: opts.slice(0, n) });
  }
  if (p.RememberTapped === 'True') sa.remembered.push(...ids.filter(id => s.objs[id] && !s.objs[id].tapped));
  if (by == null) { for (const id of ids) tap(s, id); return; }
  s.actor = by;
  try { for (const id of ids) tap(s, id); } finally { if (was == null) delete s.actor; else s.actor = was; }
});
effect('Untap', ['Defined', 'UntapUpTo', 'UntapType', 'Amount', 'ETB', 'UntapExactly'], (s, sa, p) => { // UntapExactly ("untap a creature"): picking an untapped one does nothing, so the tapped ones are the choices
  if (p.UntapType) { // "untap up to N lands": each defined player chooses among their tapped ones (Forge UntapEffect)
    for (const seat of affectedPlayers(s, sa, p, 'You')) {
      const opts = s.battlefield.filter(id => s.objs[id].tapped && s.objs[id].ctrl === seat && valid(s, id, p.UntapType, sa)), n = Math.min(amount(s, sa, p.Amount ?? 1), opts.length);
      for (const id of ask(s, { seat, kind: 'choose', prompt: `Bis zu ${n} enttappen`, options: opts, min: p.UntapUpTo === 'True' ? 0 : n, max: n, default: opts.slice(0, n) })) untap(s, id);
    }
    return;
  }
  for (const id of affectedObjects(s, sa, p)) untap(s, id);
});
effect('TapAll', ['ValidCards', 'Defined', 'RememberTapped', 'TapperController'], (s, sa, p) => { // TapperController$: tapped by their controller; shortcut: nothing asks who tapped it
  for (const id of allValid(s, sa, p)) { const was = s.objs[id].tapped; tap(s, id); if (p.RememberTapped === 'True' && !was) sa.remembered.push(id); } }); // Monsoon: "damage equal to the number tapped this way"
effect('UntapAll', ['ValidCards', 'Defined', 'ControllerUntaps', 'RememberUntapped'], (s, sa, p) => { // Defined$: only those players' permanents (Reins of Power)
  for (const id of allValid(s, sa, p)) { untap(s, id); if (p.RememberUntapped === 'True' && !s.objs[id]?.tapped) (sa.remembered ||= []).push(id); } // "simultaneously untap … and tap all untapped" (Breaking Wave)
});
for (const api of ['TapOrUntapAll', 'TaporUntapAll']) effect(api, ['ValidCards', 'Defined', 'ValidMessage'], (s, sa, p) => { // Turnabout: tap all of them or untap all of them; Forge reads API names case-insensitively (Faces of the Past)
  const ids = allValid(s, sa, p);
  if (!ids.length) return;
  const [how] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Alle tappen oder alle enttappen?', options: [{ i: 0, label: `Tappen (${ids.filter(id => !s.objs[id].tapped).length})` }, { i: 1, label: `Enttappen (${ids.filter(id => s.objs[id].tapped).length})` }], min: 1, max: 1, default: [0] });
  for (const id of ids) how ? untap(s, id) : tap(s, id);
});
// ETB$ True: put on as the object enters (used by "enters with … counters" replacements, where it is entering right now)
effect('PutCounter', ['ChooseDifferent', 'TriggeredCounterMap', 'CounterMapValues', 'PutOnDefined', 'OnlyNewKind', 'Mandatory', 'SpecifyCounter', 'CounterTypes', 'SharedKeywords', 'SharedKeywordsDefined', 'SharedKeywordsZone', 'SharedRestrictions', 'PutOnEachOther', 'RemovePhase', 'RandomType', 'UniqueType', 'Evolves', 'TypeList', 'MaxFromEffect', 'UpTo', 'EachExistingCounter', 'CounterType', 'CounterNum', 'Support', 'Defined', 'Adapt', 'ETB', 'DividedAsYouChoose', 'DividedUpTo', 'Choices', 'ChoiceAmount', 'MinChoiceAmount', 'ChoiceZone', 'ChoiceOptional', 'Chooser', 'Monstrosity', 'Bolster', 'Station', 'EachFromSource', 'Placer', 'RememberCards', 'CounterTypes', 'RememberPut', 'RememberAmount', 'CounterNumPerDefined', 'Optional', 'RememberCostMana', 'ForColor'], function putCounter(s, sa, p) {
  if (p.SharedKeywords) { // "a flying counter if a card discarded this way has flying; the same is true for first strike, …" (Indominus Rex, 122.1b)
    const list = p.SharedKeywords.split(/\s*&\s*/), cards = defined(s, sa, p.SharedKeywordsDefined).map(r => obj(s, r)).filter(Boolean);
    let total = 0; // RememberAmount$: all counters put this way (Kathril: "a +1/+1 counter on Kathril for each counter put on a creature this way")
    for (const k of p.SharedKeywordsZone ? sharedKeywords(s, sa, p, list) : list.filter(k => cards.some(c => hasKw(ch(s, c), k)))) { sa.rememberedNumber = 0; putCounter(s, sa, { ...p, SharedKeywords: undefined, CounterType: k }); total += sa.rememberedNumber || 0; } // SharedKeywordsZone$: among the cards there (Kathril: your graveyard)
    if (p.RememberAmount) sa.rememberedNumber = total;
    return;
  }
  if (p.SpecifyCounter && p.CounterTypes?.startsWith('EachType_')) { // "for each kind of counter among creatures you control, put a counter of that kind on either of those tokens" (Exotic Pets)
    const kinds = [...new Set(s.battlefield.filter(id => valid(s, id, p.CounterTypes.slice(9), sa)).flatMap(id => Object.keys(s.objs[id].counters || {}).filter(k => s.objs[id].counters[k] > 0)))];
    for (const k of kinds) {
      const opts = s.battlefield.filter(id => valid(s, id, p.Choices || 'Card.Self', sa));
      const [to] = opts.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `${k}-Marke auf welche Kreatur?`, options: opts, min: 1, max: 1, default: [opts[0]] }) : opts;
      if (to != null) addCounters(s, to, k, 1);
    }
    return;
  }
  if (p.TriggeredCounterMap === 'True') { // "put that many of each of those kinds of counters" (Captain Marvel); CounterMapValues$: one of each (Aragorn)
    for (const [kind, n] of Object.entries(sa.trig?.CounterMap || {})) putCounter(s, sa, { ...p, TriggeredCounterMap: undefined, CounterType: kind, CounterNum: p.CounterMapValues ?? String(n) });
    return;
  }
  if (p.ForColor === 'True') { // "for each color, put a +1/+1 counter on a Dragon you control of that color" (Call the Spirit Dragons): each color in turn is the chosen one
    const had = sa.chosen, before = sa.remembered.length;
    for (const color of ['W', 'U', 'B', 'R', 'G']) { sa.chosen = { ...had, color }; putCounter(s, sa, { ...p, ForColor: undefined }); }
    sa.chosen = had;
    sa.remembered = [...sa.remembered.slice(0, before), ...new Set(sa.remembered.slice(before))]; // "on five Dragons": each Dragon once
    return;
  }
  const src = s.objs[sa.src], noted = Object.keys(sa.costMana || {})[0];
  if (p.RememberCostMana === 'True' && src && noted) src.chosen = { ...src.chosen, noted }; // read by Produced$ Special LastNotedType (mana.js)
  if (p.CounterType === 'EachFromSource') { // 122.8: the same number of each kind the other object had (as it last existed)
    const from = defined(s, sa, p.EachFromSource).map(r => obj(s, r)).find(Boolean)?.counters || {};
    for (const r of affectedObjects(s, sa, p)) for (const [k, n] of Object.entries(from)) if (n > 0) addCounters(s, r, k, n);
    return;
  }
  if (p.CounterType === 'ExistingCounter' && (p.PutOnEachOther || p.PutOnDefined)) { // PutOnDefined$: on the target instead, OnlyNewKind$ if it has none of that kind (Aven Courier) // "choose a kind of counter on a creature you control and put a counter of that kind on each other creature you control" (Contractual Safeguard)
    const opts = s.battlefield.filter(id => valid(s, id, p.Choices, sa) && Object.values(s.objs[id].counters || {}).some(v => v > 0));
    const [from] = opts.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Bleibende Karte mit Marke wählen', options: opts, min: 1, max: 1, default: opts.slice(0, 1) }) : [];
    if (from == null) return;
    const kinds = Object.keys(s.objs[from].counters).filter(k => s.objs[from].counters[k] > 0);
    const [i] = kinds.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Markenart', options: kinds.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] }) : [0];
    const to = p.PutOnDefined ? defined(s, sa, p.PutOnDefined).filter(id => s.objs[id]?.zone === 'battlefield' && !(p.OnlyNewKind === 'True' && s.objs[id].counters?.[kinds[i]] > 0))
      : s.battlefield.filter(id => id !== from && valid(s, id, p.PutOnEachOther, sa));
    for (const id of to) addCounters(s, id, kinds[i], 1);
    return;
  }
  if (p.CounterType === 'ExistingCounter' && p.EachExistingCounter === 'True') { // "for each kind of counter on target permanent or player, give it another" (Maulfist Revolutionary)
    const n = amount(s, sa, p.CounterNum ?? 1);
    for (const r of affected(s, sa, p, 'Self')) {
      if (!isPlayerRef(r)) { for (const [k, v] of Object.entries(s.objs[r]?.counters || {})) if (v > 0) addCounters(s, r, k, n); continue; }
      const pl = s.players[seatOf(r)];
      for (const type of [...(pl.poison ? ['POISON'] : []), ...Object.keys(pl.counters || {}).filter(k => pl.counters[k] > 0)]) { // 122.1
        const k = hooks.addingCounters?.(s, r, type, n, {}) ?? n;
        if (k > 0) { if (type === 'POISON') pl.poison += k; else pl.counters[type] += k; s.events.push({ type: 'CounterAdded', card: r, kind: type, amount: k, by: s.actor ?? sa.ctrl }); }
      }
    }
    return;
  }
  const n = p.Station ? (sa.tapped || []).reduce((a, id) => a + tapPower(s, id, 'Station'), 0) // 702.184a: the tapped creature's power
    : amount(s, sa, p.Adapt ?? p.Monstrosity ?? p.Bolster ?? p.CounterNum ?? 1), type = p.Adapt || p.Monstrosity || p.Bolster ? 'P1P1' : p.CounterType;
  if (p.Optional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${type}-Marke legen?`, default: true })) return;
  let placed = 0;
  for (const r of p.Choices || p.Bolster ? chosen(s, sa, p) : affected(s, sa, p, 'Self')) {
    if (isPlayerRef(r)) { // 122.1; replacement effects may change how many (614.1)
      const pl = s.players[seatOf(r)], k = hooks.addingCounters?.(s, r, type, n, {}) ?? n;
      if (k > 0) { if (type === 'POISON') pl.poison += k; else (pl.counters ||= {})[type] = (pl.counters[type] || 0) + k; s.events.push({ type: 'CounterAdded', card: r, kind: type, amount: k, by: s.actor ?? sa.ctrl }); }
      continue;
    }
    if (p.Adapt && s.objs[r]?.counters?.P1P1 > 0 && !activeStatics(s, 'CanAdapt').some(({ st, sa: x }) => valid(s, r, st.ValidCard || 'Card.Self', x))) continue; // 701.46a adapt: only without +1/+1 counters (unless "as though it had none": Biomancer's Familiar)
    if (p.Monstrosity && (s.objs[r]?.zone !== 'battlefield' || s.objs[r].monstrous != null)) continue; // 701.37a
    const actor = s.actor; // "each player puts a counter": that player puts it (Placer$)
    if (p.Placer) s.actor = defined(s, sa, p.Placer).filter(isPlayerRef).map(seatOf)[0] ?? actor;
    // CounterTypes$: one counter of each kind
    let most = p.CounterNumPerDefined ? amount(s, { ...sa, src: r }, p.CounterNumPerDefined) : n; // "equal to that creature's toughness": X of each object
    if (p.MaxFromEffect) most = Math.min(most, Math.max(0, amount(s, sa, p.MaxFromEffect) - (s.objs[r]?.counters?.[type] || 0))); // "can't cause the total … to be greater than seven" (Clockwork Beast)
    const each = p.UpTo === 'True' && most > 0 ? ask(s, { seat: sa.ctrl, kind: 'number', prompt: `Wie viele ${type}-Marken auf ${ch(s, s.objs[r]).name}?`, min: 0, max: most, default: most }) : most; // "up to three lore counters" (Terra)
    let put = 0;
    const fromList = () => { const kinds = p.TypeList.split(','); return kinds[ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Welche Marke?', options: kinds.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] })[0]]; }; // TypeList$ (Elspeth Resplendent)
    let kinds = p.CounterTypes?.split(',').map(x => x.trim()) ?? [type];
    if (p.ChooseDifferent) { const opts = type.split(','), k = Math.min(+p.ChooseDifferent, opts.length); kinds = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `${k} verschiedene Marken wählen`, options: opts.map((x, i) => ({ i, label: x })), min: k, max: k, default: opts.map((x, i) => i).slice(0, k) }).map(i => opts[i]); } // "your choice of two different counters" (Grimdancer)
    if (p.RandomType) { const opts = type.split(',').filter(k => !(p.UniqueType && s.objs[r]?.counters?.[k] > 0)); kinds = opts.length ? [opts[int(s, opts.length)]] : []; } // "a kind of counter at random that it doesn't have" (Crystalline Giant)
    try { for (const k of kinds) put += addCounters(s, r, k === 'ChosenFromList' ? fromList() : k, share(sa, p, r, each)); } finally { s.actor = actor; if (s.actor === undefined) delete s.actor; }
    placed += put;
    if (p.RemovePhase === 'Cleanup' && put > 0) (s.cleanupRemove ||= []).push([r, type, put]); // "remove those counters at the beginning of the next cleanup step" (Bounty of the Hunt): game.js cleanup
    else if (p.RemovePhase && put > 0) s.delayed.push({ t: { Mode: 'Phase', Phase: p.RemovePhase, Execute: 'RemoveThem' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, // "at the beginning of the next end step" (Shambling Swarm)
      svars: { RemoveThem: `DB$ RemoveCounter | Defined$ DelayTriggerRemembered | CounterType$ ${type} | CounterNum$ ${put}` }, remembered: [r], thisTurn: false, after: null, number: null });
    if (p.Evolves && put > 0) s.events.push({ type: 'Evolved', card: r }); // 702.100b: it evolves (Evolve$: keywords.js)
    if (p.RememberCards || (p.RememberPut && put > 0)) sa.remembered.push(r); // RememberPut: "each creature that had a counter put on it this way"
    if (p.RememberAmount) sa.rememberedNumber = placed;
    if (p.Adapt) s.events.push({ type: 'Adapt', card: r }); // "the next time it adapts"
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

/** "remove all time counters from each permanent", "a time counter from each suspended card you own" (ValidZone$ Exile). */
effect('RemoveCounterAll', ['ValidCards', 'CounterType', 'CounterNum', 'AllCounters', 'AllCounterTypes', 'ValidZone', 'RememberAmount'], (s, sa, p) => {
  const zone = ZONES[p.ValidZone || 'Battlefield'], all = p.AllCounters === 'True' || p.AllCounterTypes === 'True';
  let total = 0;
  for (const id of (zone === 'battlefield' || zone === 'exile' ? s[zone] : s.players.flatMap(pl => pl[zone])).filter(id => valid(s, id, p.ValidCards, sa))) {
    const o = s.objs[id];
    for (const k of p.AllCounterTypes === 'True' ? Object.keys(o.counters || {}) : [p.CounterType]) {
      const n = Math.min(o.counters?.[k] || 0, all ? Infinity : amount(s, sa, p.CounterNum ?? 1));
      if (n > 0) { removeCounters(s, id, k, n); total += n; }
    }
  }
  if (p.RememberAmount) sa.rememberedNumber = total;
});

effect('RemoveCounter', ['CounterType', 'CounterNum', 'Defined', 'RememberRemoved', 'UpTo', 'Choices', 'ChoiceZone', 'ChoiceOptional', 'ChoiceNum', 'RememberAmount', 'Optional', 'CounterNumShared'], (s, sa, p) => {
  let ids = affectedObjects(s, sa, p), total = 0;
  if (p.Optional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${p.CounterType || ''}-Marken entfernen?`, default: true })) ids = []; // "you may remove …" (Primal Amulet)
  if (p.Choices) { // "from each of any number of Sagas you control" (ChoiceOptional: any number, else one)
    const zone = ZONES[p.ChoiceZone || 'Battlefield'], opts = (zone === 'battlefield' || zone === 'exile' ? s[zone] : s.players.flatMap(pl => pl[zone])).filter(id => valid(s, id, p.Choices, sa));
    const num = p.ChoiceNum != null ? amount(s, sa, p.ChoiceNum) : null; // "from each of two creatures you control" (Dyadrine): exactly that many, or none
    const max = num != null ? (opts.length >= num ? num : 0) : p.ChoiceOptional ? opts.length : Math.min(1, opts.length);
    ids = max ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Marken entfernen von', options: opts, min: p.ChoiceOptional ? 0 : max, max, default: opts.slice(0, max) }) : [];
  }
  let left = p.CounterNumShared === 'True' ? amount(s, sa, p.CounterNum ?? 1) : null; // "up to three stun counters from among all permanents" (Sensational Spider-Man)
  for (const id of ids) {
    if (!s.objs[id]) continue;
    if (left != null) {
      const k = p.CounterType.toUpperCase(), have = Math.min(left, s.objs[id].counters?.[k] || 0);
      const n = have && ask(s, { seat: sa.ctrl, kind: 'number', prompt: `${ch(s, s.objs[id]).name}: wie viele ${p.CounterType}-Marken? (noch ${left})`, min: p.UpTo === 'True' ? 0 : have, max: have, default: have });
      if (n) { removeCounters(s, id, k, n); left -= n; total += n; if (p.RememberRemoved) sa.removedCounters = (sa.removedCounters || 0) + n; }
      continue;
    }
    for (const [k, n] of counterChoice(s, sa, p, id, 'entfernen')) {
      removeCounters(s, id, k, n);
      if (p.RememberRemoved) sa.removedCounters = (sa.removedCounters || 0) + n;
      total += n;
    }
  }
  if (p.RememberAmount) { sa.rememberedNumber = total; if (total) sa.rememberedAmount = true; } // Forge remembers the number itself, once (Count$RememberedSize: Primal Amulet)
});

/** Which counters to take off a (CounterType$ Any: one kind chosen; All: every kind. CounterNum$ Any: as many as chosen; All: all): [[kind, n]] with n > 0. */
function counterChoice(s, sa, p, a, verb, to = '') {
  const o = s.objs[a], have = Object.keys(o.counters || {}).filter(k => o.counters[k] > 0);
  let kinds = p.CounterType === 'All' || p.CounterType === 'Any' ? have : [p.CounterType];
  if (p.CounterType === 'Any' && kinds.length > 1) kinds = [kinds[ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `Welche Marken ${verb}?`, options: kinds.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] })[0]]];
  const out = [];
  for (const k of kinds) {
    const max = o.counters?.[k] || 0;
    const n = p.CounterNum === 'All' ? max : p.CounterNum === 'Any' ? (max ? ask(s, { seat: sa.ctrl, kind: 'number', prompt: `Wie viele ${k}-Marken ${verb} (${ch(s, o).name}${to})?`, min: p.NonZero === 'True' ? 1 : 0, max, default: max }) : 0) // NonZero$: "one or more" (Goldberry)
      : p.UpTo ? (max ? ask(s, { seat: sa.ctrl, kind: 'number', prompt: `Wie viele ${k}-Marken ${verb} (${ch(s, o).name}${to})?`, min: 0, max: Math.min(max, amount(s, sa, p.CounterNum ?? 1)), default: Math.min(max, amount(s, sa, p.CounterNum ?? 1)) }) : 0) // "up to three"
      : Math.min(max, amount(s, sa, p.CounterNum ?? 1));
    if (n > 0) out.push([k, n]);
  }
  return out;
}

/**
 * Move counters from one permanent onto another (remove, then put). Source$/Defined$ name them; without both, two targets mean
 * "from the first onto the second"; ValidSource$ moves from each of many, ValidDefined$ onto each of many (Forge MoveCounterEffect).
 * CounterType$ Any: one kind chosen; All: every kind. CounterNum$ Any: as many as chosen; All: all.
 */
effect('MoveCounter', ['Source', 'ValidSource', 'Defined', 'ValidDefined', 'CounterType', 'CounterNum', 'RememberAmount', 'RememberPut', 'NonZero'], (s, sa, p) => {
  const on = id => s.objs[id]?.zone === 'battlefield', tg = (sa.targets[sa.cur] || []).filter(on);
  let from, to;
  if (p.ValidSource) { from = s.battlefield.filter(id => valid(s, id, p.ValidSource, sa)); to = defined(s, sa, p.Defined || 'Self').filter(on); }
  else if (p.ValidDefined) { from = defined(s, sa, p.Source || 'Self').filter(on); to = s.battlefield.filter(id => !from.includes(id) && valid(s, id, p.ValidDefined, sa)); }
  else if (!p.Source && !p.Defined && tg.length >= 2) [from, to] = [[tg[0]], [tg[1]]];
  else { from = (p.Source ? defined(s, sa, p.Source) : tg).filter(on); to = (p.Defined ? defined(s, sa, p.Defined) : tg).filter(on); }
  let total = 0;
  for (const a of from) for (const b of to) {
    if (a === b || !on(a) || !on(b)) continue;
    for (const [k, n] of counterChoice(s, sa, p, a, 'verschieben', ` → ${ch(s, s.objs[b]).name}`)) {
      removeCounters(s, a, k, n);
      addCounters(s, b, k, n);
      total += n;
      if (p.RememberPut === 'True' && !sa.remembered.includes(b)) sa.remembered.push(b); // "if you do" (Goldberry: Remembered$Amount)
    }
  }
  if (p.RememberAmount) sa.rememberedNumber = total;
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

/** 701.68a: blight N = put N -1/-1 counters on a creature you control; 701.68b: without a creature nothing happens. */
effect('Blight', ['Defined', 'Num'], (s, sa, p) => {
  const n = amount(s, sa, p.Num ?? 1);
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    const opts = s.battlefield.filter(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).types.includes('Creature'));
    if (!opts.length || n <= 0) continue;
    const [id] = ask(s, { seat, kind: 'choose', prompt: `Fäulnis ${n}: auf welche deiner Kreaturen ${n} -1/-1-Marke(n)?`, options: opts, min: 1, max: 1, default: [opts.reduce((a, b) => (ch(s, s.objs[b]).t > ch(s, s.objs[a]).t ? b : a))] });
    addCounters(s, id, 'M1M1', n);
  }
});

/** "Put a counter on it or remove one from it" (Clockspinning, Kilnmouth-style choices). No CounterType$: a kind already there (Clockspinning).
 *  EachExistingCounter$: once per kind on it. RemoveConditionSVar$: remove when it is above 0, otherwise put ("if an opponent protects it", Portent Tracker) */
effect('AddOrRemoveCounter', ['Defined', 'CounterType', 'CounterNum', 'EachExistingCounter', 'Optional', 'DefinedPlayer', 'RemoveConditionSVar'], (s, sa, p) => {
  const n = amount(s, sa, p.CounterNum ?? 1), who = p.DefinedPlayer ? seatOf(defined(s, sa, p.DefinedPlayer).find(isPlayerRef) ?? playerRef(sa.ctrl)) : sa.ctrl; // DefinedPlayer$: who decides (Lavabrink Floodgates)
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o) continue;
    const have = Object.keys(o.counters || {}).filter(k => o.counters[k] > 0);
    const kinds = p.EachExistingCounter === 'True' ? have : p.CounterType ? [p.CounterType] : have.length ? [have.length > 1 ? have[ask(s, { seat: who, kind: 'mode', prompt: 'Welche Marke?', options: have.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] })[0]] : have[0]] : [];
    for (const kind of kinds) {
      const opts = [{ i: 0, label: `${n} ${kind}-Marke(n) dazulegen` }, ...((o.counters?.[kind] ?? 0) >= 1 ? [{ i: 1, label: `${n} ${kind}-Marke(n) entfernen` }] : []), ...(p.Optional === 'True' ? [{ i: 2, label: 'Nichts tun' }] : [])];
      const [how] = p.RemoveConditionSVar ? [amount(s, sa, p.RemoveConditionSVar) > 0 ? 1 : 0] : opts.length === 1 ? [0] : ask(s, { seat: who, kind: 'mode', prompt: `${ch(s, o).name}: Marke dazulegen oder entfernen?`, options: opts, min: 1, max: 1, default: [0] });
      if (how === 0) addCounters(s, id, kind, n); else if (how === 1) removeCounters(s, id, kind, n);
    }
  }
});
