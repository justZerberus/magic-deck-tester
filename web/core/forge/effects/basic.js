// Draw, life, mana, mill, cleanup.
import { effect, affectedPlayers, hooks } from '../ability.js';
import { amount, defined, chosenOf, valid } from '../eval.js';
import { draw, gainLife, loseLife, mill, addCounters, sacrifice, isPlayerRef, seatOf } from '../../ops.js';
import { produced, reflected } from '../../mana.js';
import { ask } from '../../ask.js';
import { def } from '../../db.js';
import { ch, log, living } from '../../state.js';
import { move, hooks as zoneHooks } from '../../zones.js';

effect('Draw', ['NumCards', 'Defined', 'Upto', 'RememberDrawn', 'Reveal'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p.Defined ? { Defined: p.Defined } : p)) { // 121; "up to N": the drawing player chooses; Defined$ before the targets, as in Forge's DrawEffect (Keeper of the Mind)
    if (p.OptionalDecider === 'True' && !ask(s, { seat, kind: 'yesno', prompt: `${def(sa.def)?.name}: ${n === 1 ? 'eine Karte' : `${n} Karten`} ziehen?`, default: true })) continue; // "each player may draw"
    const got = draw(s, seat, p.Upto === 'True' ? ask(s, { seat, kind: 'number', prompt: `Bis zu ${n} Karten ziehen`, min: 0, max: n, default: n }) : n);
    if (p.RememberDrawn) sa.remembered.push(...got);
    if (p.Reveal === 'True' && got.length) log(s, `${s.players[seat].name} zeigt ${got.map(id => ch(s, s.objs[id]).name).join(', ')}`); // "draw a card and reveal it" (Pact Weapon)
  }
});

effect('GainLife', ['LifeAmount', 'Defined'], (s, sa, p) => {
  const n = amount(s, sa, p.LifeAmount);
  for (const seat of affectedPlayers(s, sa, p)) gainLife(s, seat, n, sa.src);
});

effect('LoseLife', ['LifeAmount', 'Defined', 'NumCards'], (s, sa, p) => { // NumCards$: a stray parameter in one script (Baba Lysaga), Forge ignores it too
  const n = amount(s, sa, p.LifeAmount);
  let total = 0;
  for (const seat of affectedPlayers(s, sa, p)) total += loseLife(s, seat, n);
  sa.lastAmount = total;
});

const setLife = (s, seat, n) => { const d = n - s.players[seat].life; if (d > 0) gainLife(s, seat, d); else loseLife(s, seat, -d); }; // 119.5: gains or loses the difference
effect('SetLife', ['LifeAmount', 'Defined', 'PlayerChoices', 'ChoiceAmount', 'ChoicePrompt', 'Redistribute'], (s, sa, p) => {
  if (p.Redistribute === 'True') { // "redistribute any number of players' life totals" (Reverse the Sands): each of them gets one of those totals back
    const all = living(s).filter(q => valid(s, `p${q}`, p.PlayerChoices || 'Player', sa));
    const who = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Lebenspunktestände welcher Spieler neu verteilen?', options: all.map(q => `p${q}`), min: 0, max: all.length, default: all.map(q => `p${q}`) }).map(seatOf);
    const left = who.map(q => s.players[q].life), next = [];
    for (const q of who) { const [i] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `Welchen Lebenspunktestand bekommt ${s.players[q].name}?`, options: left.map((n, i) => ({ i, label: String(n) })), min: 1, max: 1, default: [left.length - 1] }); next.push(left.splice(i, 1)[0]); }
    who.forEach((q, i) => setLife(s, q, next[i])); // all at once, after every choice
    return;
  }
  const n = amount(s, sa, p.LifeAmount);
  for (const seat of affectedPlayers(s, sa, p)) setLife(s, seat, n);
});

// 701.12c: each gains or loses the life to equal the other's previous total; one target: with you
effect('ExchangeLife', ['Defined', 'RememberDifference', 'RememberOwnLoss'], (s, sa, p) => {
  const ps = affectedPlayers(s, sa, p), [a, b] = ps.length > 1 ? ps : [sa.ctrl, ...ps];
  if (b == null || a === b || s.players[a].lost) return; // 701.12a: the whole exchange or nothing
  const la = s.players[a].life, lb = s.players[b].life;
  setLife(s, a, lb); setLife(s, b, la);
  if (p.RememberDifference) sa.rememberedNumber = la - lb; // "X is the difference between those players' life totals" (Profane Transfusion; /Abs in the script)
  if (p.RememberOwnLoss) { const mine = { [a]: la, [b]: lb }[sa.ctrl]; sa.rememberedNumber = mine == null ? 0 : Math.max(0, mine - s.players[sa.ctrl].life); } // "if you lose life this way, draw that many" (Mister Negative)
});
// "exchange your life total with this creature's toughness": the creature's base value is set (613.4b)
effect('ExchangeLifeVariant', ['Mode', 'Defined'], (s, sa, p) => {
  const o = s.objs[sa.src], [seat] = affectedPlayers(s, sa, p, 'You');
  if (!o || o.zone !== 'battlefield' || seat == null) return; // 701.12a
  const k = p.Mode === 'Power' ? 'p' : 't', stat = ch(s, o)[k] ?? 0, life = s.players[seat].life;
  setLife(s, seat, stat);
  s.effects.push({ ts: s.ts++, ids: [o.id], mod: { [k === 'p' ? 'SetPower' : 'SetToughness']: life }, until: null });
});

effect('Radiation', ['Num', 'Defined'], (s, sa, p) => { // 122.1i, 729: rad counters (a negative Num removes them)
  const n = amount(s, sa, p.Num ?? 0);
  for (const seat of affectedPlayers(s, sa, p)) {
    const c = (s.players[seat].counters ||= {}), k = n > 0 ? zoneHooks.addingCounters?.(s, `p${seat}`, 'RAD', n, {}) ?? n : n;
    c.RAD = Math.max(0, (c.RAD || 0) + k);
  }
});

effect('Mill', ['NumCards', 'Defined', 'RememberMilled', 'Optional', 'Mode', 'Imprint', 'ShowMilledCards'], (s, sa, p) => { // Mode$ TgtChoose (Vicious Rumors): copied from its Discard, milling has no choice
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) {
    if (p.Optional && !ask(s, { seat, kind: 'yesno', prompt: `${n} Karte(n) millen?`, default: true })) continue;
    const milled = mill(s, seat, n).filter(Boolean);
    if (p.RememberMilled) sa.remembered.push(...milled.map(o => o.id));
    if (p.Imprint && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...milled.map(o => o.id)); // "… from among them"
  }
});

// Mana abilities resolve immediately (605.3); sa.manaSyms is the option picked by the payment plan.
effect('Mana', ['Each', 'Chooser', 'Produced', 'Amount', 'RestrictValid', 'Defined', 'AddsNoCounter', 'TriggersWhenSpent', 'AddsCounters', 'CombatMana', 'InstantSpeed', 'AddsKeywords', 'AddsKeywordsValid', 'AddsKeywordsUntil', 'PersistentMana'], (s, sa, p) => {
  // "its controller adds an additional {G}"; Defined$ before targets (Forge getDefinedPlayersOrTargeted: Jeska's Will targets an opponent, you add the mana)
  const seat = (p.Defined ? defined(s, sa, p.Defined) : p.ValidTgts ? sa.targets[sa.cur] || [] : []).filter(isPlayerRef).map(seatOf).find(x => !s.players[x].lost) ?? sa.ctrl; // ValidTgts$ Player: "target player adds" (Radiant Lotus)
  // 106.6; AddsNoCounter$, TriggersWhenSpent$, AddsCounters$: what happens when it is spent travels with the mana (game.js payMana)
  const tags = { ...(p.AddsNoCounter && { noCounter: p.AddsNoCounter }), ...(p.TriggersWhenSpent && { whenSpent: p.TriggersWhenSpent }), ...(p.AddsCounters && { addsCounters: p.AddsCounters }), ...(p.CombatMana && { combat: true }), ...(p.PersistentMana && { eot: true }),
    ...(p.AddsKeywords && { addsKeywords: { kw: p.AddsKeywords.split(/\s*&\s*/), valid: p.AddsKeywordsValid || 'Card', eot: p.AddsKeywordsUntil === 'UntilEOT' } }) }; // Arena of Glory // combat: kept until end of combat
  const pl = s.players[seat], add = c => (p.RestrictValid || Object.keys(tags).length ? (pl.restricted ||= []).push({ c, valid: p.RestrictValid, src: sa.src, ...tags }) : pl.pool[c]++);
  if (sa.manaSyms) { for (const c of sa.manaSyms) add(c); return; }
  const opts = produced(s, seat, { ...p, Amount: String(amount(s, sa, p.Amount ?? 1)), ...(p.Each != null && { Each: String(amount(s, sa, p.Each)) }) }, chosenOf(s, sa)) || [];
  let i = 0;
  if (opts.length > 1) {
    [i] = ask(s, { seat: p.Chooser === 'You' ? sa.ctrl : seat, kind: 'mode', prompt: 'Welches Mana?', options: opts.map((o, j) => ({ i: j, label: o.map(c => `{${c}}`).join('') })), min: 1, max: 1, default: [0] });
  }
  for (const c of opts[i] || []) add(c);
});

/** "Add one mana of any type that land produced" (Mana Reflection, Zendikar Resurgent): from what the trigger's source made. */
effect('ManaReflected', ['ColorOrType', 'ReflectProperty', 'Defined', 'Valid', 'Amount', 'Produced', 'RestrictValid'], (s, sa, p) => {
  const give = (seat, c) => (p.RestrictValid ? (s.players[seat].restricted ||= []).push({ c, valid: p.RestrictValid, src: sa.src }) : s.players[seat].pool[c]++); // "spend this mana only to activate abilities of creatures" (Tazri)
  if (sa.manaSyms) { for (const c of sa.manaSyms) give(sa.ctrl, c); return; } // an activated one: the option chosen when paying (mana.js reflected)
  const seat = affectedPlayers(s, sa, p, 'You')[0] ?? sa.ctrl;
  const opts = p.ReflectProperty === 'Produced' ? [...new Set(sa.trig?.Produced || [])].filter(c => p.ColorOrType === 'Type' || c !== 'C').map(c => [c]) // 105.1: colorless is no color
    : (s.objs[sa.src] || s.lki[sa.src]) && reflected(s, s.objs[sa.src] || s.lki[sa.src], p) || [];
  if (!opts.length) return;
  if (p.Produced === 'Combo') { // "three mana in any combination of its colors" (Omnath, Locus of All): one at a time
    const cols = [...new Set(opts.flat())], n = amount(s, sa, p.Amount ?? '1');
    for (let k = 0; k < n; k++) {
      const [i] = cols.length > 1 ? ask(s, { seat, kind: 'mode', prompt: `Welches Mana? (${k + 1}/${n})`, options: cols.map((c, j) => ({ i: j, label: `{${c}}` })), min: 1, max: 1, default: [k % cols.length] }) : [0];
      give(seat, cols[i]);
    }
    return;
  }
  const [i] = opts.length > 1 ? ask(s, { seat, kind: 'mode', prompt: 'Welches Mana?', options: opts.map((o, j) => ({ i: j, label: o.map(c => `{${c}}`).join('') })), min: 1, max: 1, default: [0] }) : [0];
  for (const c of opts[i]) give(seat, c);
});

const CLEAR = { ClearNamedCard: 'name', ClearChosenCard: 'cards', ClearChosenType: 'type', ClearChosenColor: 'color', ClearChosenPlayer: 'player' };
effect('Cleanup', ['ClearRemembered', 'ClearImprinted', 'ForgetDefined', 'ClearTriggered', 'ClearCoinFlips', ...Object.keys(CLEAR)], (s, sa, p) => {
  if (p.ClearRemembered) sa.remembered = [];
  if (p.ClearCoinFlips) delete sa.coinFlips;
  if (p.ClearTriggered) s.delayed = s.delayed.filter(d => d.src !== sa.src); // Forge: the source's delayed triggers end (Seraph, Krovikan Vampire)
  if (p.ForgetDefined) { const f = defined(s, sa, p.ForgetDefined).map(String); sa.remembered = sa.remembered.filter(r => !f.includes(String(r))); }
  for (const [k, field] of Object.entries(CLEAR)) if (p[k]) for (const c of [s.objs[sa.src]?.chosen, sa.chosen]) if (c) delete c[field];
  if (p.ClearImprinted && s.objs[sa.src]) s.objs[sa.src].imprinted = [];
});

// 603.7: delayed triggered abilities ("at the beginning of the next end step, …").
/** 702.24a cumulative upkeep: an age counter, then pay the cost once for each age counter or sacrifice it. */
effect('CumulativeUpkeep', ['UpkeepCost'], (s, sa, p) => {
  const o = s.objs[sa.src];
  if (o?.zone !== 'battlefield') return;
  addCounters(s, o.id, 'AGE', 1);
  const n = o.counters?.AGE || 0, c = p.UpkeepCost;
  const cost = /^\w+<\d+/.test(c) ? c.replace(/^(\w+)<(\d+)/, (m, k, a) => `${k}<${a * n}`) : Array(n).fill(c).join(' '); // PayLife<1> -> PayLife<n>; {1} -> {1} n times
  const paid = hooks.payUnless(s, sa.ctrl, cost, sa, { SpellDescription: 'opfern', special: 'CumulativeUpkeep' });
  s.events.push({ type: 'PayCumulativeUpkeep', card: o.id, player: sa.ctrl, paid, mana: paid ? sa.costMana || {} : {} });
  if (!paid) sacrifice(s, o.id);
});

/** 702.35a madness: "When this card is exiled this way, its owner may cast it by paying its madness cost. If that player doesn't, they put it into their graveyard." */
effect('MadnessCast', [], (s, sa) => {
  const o = s.objs[sa.src];
  if (o?.zone !== 'exile') return;
  const can = hooks.castNow(s, o.owner, o.id, { alt: 'Madness', check: true });
  if (can && ask(s, { seat: o.owner, kind: 'yesno', prompt: `${ch(s, o).name} für die Wahnsinnskosten wirken?`, default: true })) hooks.castNow(s, o.owner, o.id, { alt: 'Madness' });
  else move(s, o.id, 'graveyard');
});

/** 702.94a miracle: as it is revealed (the first card drawn this turn), its owner may cast it for its miracle cost. */
effect('MiracleCast', [], (s, sa) => {
  const o = s.objs[sa.src];
  if (o?.zone !== 'hand' || !hooks.castNow(s, o.owner, o.id, { alt: 'Miracle', check: true })) return;
  if (ask(s, { seat: o.owner, kind: 'yesno', prompt: `Wunder: ${ch(s, o).name} für die Wunderkosten wirken?`, default: true })) hooks.castNow(s, o.owner, o.id, { alt: 'Miracle' });
});

effect('EchoPaid', [], (s, sa) => { if (s.objs[sa.src]) delete s.objs[sa.src].echoDue; }); // 702.30a: paid once

// 603.12 reflexive trigger ("when you do, …"): triggers now, goes on the stack the next time a player would receive priority
effect('ImmediateTrigger', ['RememberDiscarded', 'Execute', 'RememberObjects', 'RememberEach', 'TriggerAmount', 'RememberSVarAmount', 'XColor', 'XAnnounceTitle', 'Announce', 'AnnounceMax'], (s, sa, p) => {
  if (p.RememberDiscarded === 'True') sa.remembered.push(...(sa.discarded || [])); // discarded for its UnlessCost$ (Ill-Timed Explosion)
  const remembered = p.RememberObjects ? defined(s, sa, p.RememberObjects) : [...sa.remembered];
  const number = p.RememberSVarAmount ? amount(s, sa, p.RememberSVarAmount) : sa.rememberedNumber;
  // RememberEach: one trigger for each of them, "attach it to …" (Dáin Ironfoot)
  for (let i = amount(s, sa, p.TriggerAmount ?? 1), k = 0; i > 0; i--, k++)
    s.pending.push({ src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, key: 'immediate', exec: p.Execute, svars: sa.svars, data: sa.trig, remembered: p.RememberEach === 'True' ? remembered.slice(k, k + 1) : remembered, number, ...(sa.x && { x: sa.x }) }); // x: "deals that much damage" (Count$xPaid)
});

// svars: a keyword's own svars (Decayed), which the card's face doesn't have
effect('DelayedTrigger', ['Mode', 'Phase', 'ValidPlayer', 'ValidActivatingPlayer', 'Execute', 'RememberObjects', 'ThisTurn', 'ValidCard', 'Origin', 'Destination', 'DelayedTriggerDefinedPlayer', 'NextTurn', 'UpcomingTurn', 'RememberNumber', 'Static', 'Stackable', 'ValidOriginalController', 'ValidSA', 'AttackingPlayer', 'TriggerZones', 'ValidSource', 'ValidTarget', 'CombatDamage'], (s, sa, p) => { // TriggerZones: a delayed trigger doesn't need its source (603.7)
  const t = { ...p };
  delete t.DB; delete t.AB; delete t.SP;
  s.delayed.push({ t, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: sa.extraSvars, ...(sa.trig && { spawner: sa.trig }), remembered: p.RememberObjects ? defined(s, sa, p.RememberObjects) : [...sa.remembered], thisTurn: p.ThisTurn === 'True', after: p.NextTurn === 'True' || p.UpcomingTurn === 'True' ? s.turn.n : null,
    number: p.RememberNumber === 'True' ? sa.rememberedNumber ?? 0 : null });
});

/** "That player loses all unspent mana" (Mana Short): the pool and restricted mana are emptied (106.4). */
effect('DrainMana', ['Defined', 'DrainMana'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p)) { const pl = s.players[seat]; for (const c in pl.pool) pl.pool[c] = 0; pl.restricted = []; }
});
