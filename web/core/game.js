// The rules engine: actions, priority (117), turn structure (500–514), casting (601), activating (602),
// resolving (608). act() is the only way to change a game: (state, seat, action) -> new state.
import { STEPS, createState, freshPlayer, ch, is, hasKw, apnap, nextSeat, living, log, thisTurn, opponents, newObj, probe } from './state.js';
import { def, forgeCost, cmcOf, colorsOf, creatureTypes } from './db.js';
import { ask, Ask, Illegal, withAnswers } from './ask.js';
import { move, vanish, phaseIn, phaseOut, obj, merge, hooks as zoneHooks } from './zones.js';
import { draw, mill, radiation, shuffleLibrary, loseLife, gainLife, dealDamage, playerRef, isPlayerRef, sacrifice, canSacrifice, discard, addCounters, removeCounters, attach, dayNight, setDayTime, tap, untap, venture, seatOf } from './ops.js';
import { int } from './rng.js';
import { sba, leave, getBlessing } from './sba.js';
import { putOnStack, conditionHolds, triggersOf, tappedForMana, inPhases, crime } from './triggers.js';
import { cantUntap, untapReplaced, cantTurnFaceUp, skipsStep, skipsExtraTurn, lostManaBecomes } from './replace.js';
import { cantCrew, zoneConversions, tapPower, ignores, keepsDamage, activationLimit, keptMana, playerKeywords, landLimit, maxHandSize, endEffects, expireEffects, forgetOnCast, costReduction, costFloor, relativeReduction, bestRelativeReduction, cantPlayLand, colorReduction, extraCosts, cantBeCast, castWithFlash, flashOnlyIf, ownAltCosts, altCostUsable, mayPlay, mayPlayStatics, readOnly, activeStatics, equipAltCosts, cantActivate, controlLayer, playPermission, usePermission, permittedCost, untapsInOtherStep, tapSick, convertMana } from './statics.js';
import { kwActivated, kwAltCosts, kickers, suspendOf, unmorphCost, exileActionOf } from './keywords.js';
import { declareAttackers, declareBlockers, combatDamage, anyFirstStrike, enterAttacking } from './combat.js';
import { manaSources, plan, maxX, withX, pay, manaAbilities, simulate, orderPlan, poolFor, settlePool, simpleCost, onlyFrom } from './mana.js';
import { parseCost, manaOf, tapsSelf, COST_KINDS } from './costs.js';
import { manual, editError, applyEdits } from './manual.js';
import { runtime, nodes, modeNodes, repeatModes, paramsOf, chooseTargets, checkTargets, execute, apiOf, targetOptions, overloadTargets, hooks, treeOf, atEOT, usedModes, noteModes } from './forge/ability.js';
export { treeOf };
import { defined, conditionsHold, restriction } from './forge/eval.js';
import { valid, amount, asCast, CMP } from './forge/eval.js';
import { svarParams } from './forge/parse.js';
import { support } from './forge/registry.js';
import { emptyPool, COLORS } from '../engine/mana.js';
import './forge/effects/index.js';
import { gainControl, flipCoin, rollDice } from './forge/effects/misc.js';

export { Illegal };
const clone = x => structuredClone(x);
const plain = q => JSON.parse(JSON.stringify(q)); // questions keep no functions in the state

// ---------------------------------------------------------------------------------------------------------------
// act: one action, replayed from its base state with the answers given so far (docs/PLAN.md §2.2)

/** New game; runs the mulligan up to the first decision. opts: see createState. */
export function newGame(opts) {
  return runUnit(createState(opts), { seat: null, action: { type: 'start' }, answers: [] });
}

/**
 * Apply an action of `seat`. Actions: pass, play {id, face}, cast {id, face, ab}, activate {id, ab}, mana {id, opt},
 * answer {value}, cancel, concede, settings {settings}. Throws Illegal for illegal actions (the old state stays valid).
 */
export function act(s0, seat, action) {
  if (s0.over) throw new Illegal('Das Spiel ist vorbei.');
  if (action.type === 'settings') checkSettings(action.settings);
  if (action.type === 'settings' && s0.decision) { // settings never wait for the decision
    const s = clone(s0);
    for (const st of [s, s.decision.base]) Object.assign(st.players[seat].settings, action.settings);
    return s;
  }
  if (action.type === 'concede') { // 104.3a: any time; a half-done action of this unit is undone
    const base = s0.decision ? s0.decision.base : s0;
    return runUnit(base, { seat, action, answers: [] });
  }
  const d = s0.decision;
  if (d) {
    if (action.type === 'cancel') {
      if (seat !== d.journal.seat || !d.cancelable) throw new Illegal('Abbrechen ist jetzt nicht möglich.');
      return clone(d.base);
    }
    if (action.type !== 'answer' || seat !== d.seat) throw new Illegal(`Platz ${d.seat} muss zuerst entscheiden.`);
    return runUnit(d.base, { ...d.journal, answers: [...d.journal.answers, { seat, value: action.value }] });
  }
  return runUnit(s0, { seat, action, answers: [] });
}

/** Settings come from other devices too: only known keys with valid values (a bad stop list would break auto-pass). */
function checkSettings(v) {
  const ok = v && typeof v === 'object' && Object.entries(v).every(([k, x]) => (['fullControl', 'confirmPay', 'oppRespond'].includes(k) ? typeof x === 'boolean'
    : k === 'stops' && x && typeof x === 'object' && ['own', 'opp'].every(side => Array.isArray(x[side]) && x[side].every(st => STEPS.includes(st)))));
  if (!ok) throw new Illegal('Ungültige Einstellungen.');
}

function runUnit(base, journal, auto = false) {
  const s = clone(base);
  let inAction = true;
  try {
    withAnswers([...journal.answers], () => {
      doAction(s, journal.seat, journal.action);
      inAction = false;
      advance(s);
    }, auto);
    return s;
  } catch (e) {
    if (!(e instanceof Ask)) throw e;
    s.decision = { seat: e.q.seat, ask: plain(e.q), base, journal, cancelable: inAction && ['cast', 'activate'].includes(journal.action.type) };
    return s;
  }
}

/** Answer the pending decision with its default (bots, tests). */
export const answerDefault = s => act(s, s.decision.seat, { type: 'answer', value: s.decision.ask.default });

function doAction(s, seat, a) {
  if (a.type === 'start') return start(s);
  if (a.type === 'concede') return leave(s, seat, 'gibt auf');
  if (a.type === 'settings') { Object.assign(s.players[seat].settings, a.settings); return; }
  if (s.turn.priority !== seat) throw new Illegal('Du hast keine Priorität.');
  switch (a.type) {
    case 'manual': { // M8: tools for what the engine can't do; a player with priority may use them
      const err = editError(s, seat, a.edits);
      if (err) throw new Illegal(err);
      applyEdits(s, seat, a.edits);
      s.turn.passes = 0;
      return;
    }
    case 'pass': return pass(s, seat);
    case 'play': return playLand(s, seat, a);
    case 'cast': return castSpell(s, seat, a);
    case 'activate': return activate(s, seat, a);
    case 'mana': return manualMana(s, seat, a);
    case 'suspend': return suspend(s, seat, a);
    case 'foretell': case 'plot': return exileAction(s, seat, a);
    case 'turnUp': return turnUp(s, seat, a);
    case 'unlock': return unlock(s, seat, a);
    case 'ignore': return ignoreEffect(s, seat, a);
    case 'revert': return revertEffect(s, seat, a);
    default: throw new Illegal(`Unbekannte Aktion ${a.type}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Game loop: state-based actions, priority with auto-pass, steps

function advance(s) {
  for (let guard = 0; ; guard++) {
    if (guard > 20000) throw new Error('Engine: keine Entscheidung nach 20000 Schritten');
    if (s.over) return;
    const t = s.turn;
    if (t.priority == null) { nextStep(s); continue; }
    if (checkState(s)) continue; // 117.5
    if (autoPass(s, t.priority)) { pass(s, t.priority); continue; }
    return;
  }
}

/** 701.43a exert: it won't untap during its controller's next untap step. */
export function exert(s, id) {
  const o = s.objs[id];
  o.exerted = s.turn.n; // "notExertedThisTurn"
  s.effects.push({ ts: s.ts++, ids: [id], mod: { AddKeyword: [`HIDDEN ${NO_UNTAP}`] }, until: null });
  s.events.push({ type: 'Exerted', card: id, player: o.ctrl });
  log(s, `${ch(s, o).name}: erschöpft`);
}
/** "doesn't untap during your next untap step": true once; the granting effect then ends for this object. */
const NO_UNTAP = "This card doesn't untap during your next untap step.";
function skipsUntap(s, id) {
  if (!hasKw(ch(s, s.objs[id]), NO_UNTAP)) return false;
  for (const e of s.effects.filter(e => e.ids.includes(id) && e.mod.AddKeyword?.some(k => k.replace(/^HIDDEN /, '') === NO_UNTAP))) {
    e.ids = e.ids.filter(x => x !== id);
    const rest = e.mod.AddKeyword.filter(k => k.replace(/^HIDDEN /, '') !== NO_UNTAP);
    if (rest.length || Object.entries(e.mod).some(([k, v]) => k !== 'AddKeyword' && v)) s.effects.push({ ...e, ids: [id], mod: { ...e.mod, AddKeyword: rest } });
  }
  s.effects = s.effects.filter(e => e.ids.length);
  return true;
}

/** "You may choose not to untap CARDNAME during your untap step." */
const MAY_UNTAP = 'You may choose not to untap CARDNAME during your untap step.';
function untapAnyway(s, id) {
  const o = s.objs[id], c = ch(s, o);
  return !o.tapped || !hasKw(c, MAY_UNTAP) || ask(s, { seat: o.ctrl, kind: 'yesno', prompt: `${c.name} enttappen?`, default: true });
}

/** 117.5: state-based actions until none apply, then triggered abilities go on the stack. True if anything happened. */
function checkState(s) {
  let any = false;
  for (let i = 0; i < 100 && (expireEffects(s), controlLayer(s) | dayNight(s) | sba(s)); i++) any = true;
  return putOnStack(s) || any;
}

const holder = s => (s.players[s.turn.active].lost ? nextSeat(s, s.turn.active) : s.turn.active); // 800.4j

/** 117.3d / 117.4 */
function pass(s, seat) {
  const t = s.turn;
  t.passes++;
  if (t.passes < living(s).length) { t.priority = nextSeat(s, seat); return; }
  t.passes = 0;
  if (s.stack.length) { resolveTop(s); if (!s.over) t.priority = t.ending ? null : holder(s); } // 117.3b; 723.1d: an ended turn goes on to its cleanup step
  else t.priority = null; // the step ends
}

function nextStep(s) {
  const t = s.turn;
  t.ending = false;
  const inCombat = ['begincombat', 'attackers', 'blockers', 'firststrike', 'damage'].includes(t.step);
  // 500.4; firebending: until end of combat; persistent mana: until end of turn
  for (const [i, p] of s.players.entries()) { if (Object.values(p.pool).some(Boolean)) { const keep = keptMana(s, i), pool = emptyPool(), as = Object.values(p.pool).some(Boolean) && lostManaBecomes(s, i); for (const c of keep) pool[c] = p.pool[c] || 0; if (as) pool[as] += Object.keys(pool).reduce((n, c) => n + (keep.has(c) ? 0 : p.pool[c] || 0), 0); const lost = as ? 0 : Object.keys(pool).reduce((n, c) => n + (keep.has(c) ? 0 : p.pool[c] || 0), 0); p.pool = pool; if (lost && !p.lost && readOnly(s, () => activeStatics(s, 'ManaBurn').length)) loseLife(s, i, lost); } p.restricted = (p.restricted || []).filter(r => (r.eot && t.step !== 'cleanup') || (inCombat && r.combat)); } // 500.4; shortcut: restricted mana is still lost (LoseMana), upgrade if a card needs it
  if (t.step === 'endcombat') { s.combat = null; endEffects(s, 'combat'); endEffects(s, `combat:${t.active}`); } // 511.3; "until end of combat on your next turn" (Brazen Cannonade)
  if (t.step === 'end') thisTurn(s).endsDone = (thisTurn(s).endsDone || 0) + 1; // "if it's the first end step of the turn" (Y'shtola Rhul)
  if (t.step === 'main2') thisTurn(s).postMainsDone = (thisTurn(s).postMainsDone || 0) + 1; // "after the first postcombat main phase this turn" (World at War)
  const noAttackers = () => !s.combat || !Object.keys(s.combat.attackers).length;
  const skip = n => ['blockers', 'firststrike', 'damage'].includes(n) && noAttackers() || (n === 'firststrike' && !anyFirstStrike(s)) || readOnly(s, () => skipsStep(s, n)) || skipsNext(s, n); // 508.8, 510.4, 614.1b
  const added = (t.added || []).filter(x => x.after === t.step && !t.again); // 500.8: added phases come directly after the specified one
  if (added.length) { t.added = t.added.filter(x => !added.includes(x)); t.queue = [...added.flatMap(x => x.steps), ...(t.queue || [])]; t.resume ??= STEPS.indexOf(t.step) + 1; }
  while (t.queue?.length && skip(t.queue[0])) t.queue.shift();
  let extra = false;
  if (t.queue?.length && !t.again) { t.step = t.queue.shift(); extra = true; }
  else {
    let i = t.step === 'cleanup' && t.again ? STEPS.indexOf('cleanup') : t.resume ?? STEPS.indexOf(t.step) + 1;
    t.again = false;
    t.resume = null;
    if (i <= 0 || i >= STEPS.length) { beginTurn(s); i = 0; }
    while (skip(STEPS[i])) i++;
    t.step = STEPS[i];
  }
  t.passes = 0;
  t.priority = holder(s);
  const a = t.active;
  switch (t.step) {
    case 'untap': { // 502.3
      const phasing = readOnly(s, () => s.battlefield.filter(id => s.objs[id].ctrl === a && hasKw(ch(s, s.objs[id]), 'Phasing'))); // 702.26a: at the same time as the others phase in
      phaseIn(s, a); // 502.1
      for (const id of phasing) phaseOut(s, id);
      const others = untapsInOtherStep(s);
      let ids = readOnly(s, () => s.battlefield.filter(id => (s.objs[id].ctrl === a || others.has(id)) && !cantUntap(s, s.objs[id]) && (s.objs[id].ctrl !== a || !skipsUntap(s, id))));
      for (const k of playerKeywords(s, a)) { // "can't untap more than one land during their untap steps" (Winter Orb): the player chooses which
        if (k.startsWith('OnlyUntapChosen:')) { // "chooses artifact, creature, or land during their untap step; can untap only permanents of the chosen type" (Storage Matrix)
          const types = k.slice(16).split(','), [i] = ask(s, { seat: a, kind: 'mode', prompt: 'Nur bleibende Karten dieses Typs enttappen', options: types.map((x, j) => ({ i: j, label: x })), min: 1, max: 1, default: [types.indexOf('Land') >= 0 ? types.indexOf('Land') : 0] });
          ids = readOnly(s, () => ids.filter(id => s.objs[id].ctrl !== a || is(ch(s, s.objs[id]), types[i])));
          continue;
        }
        const m = k.match(/^UntapAdjust:([^:]+):(\d+)$/), hit = m ? readOnly(s, () => ids.filter(id => s.objs[id].tapped && s.objs[id].ctrl === a && valid(s, id, m[1], { ctrl: a, svars: {} }))) : [];
        if (!m || hit.length <= +m[2]) continue;
        const keep = ask(s, { seat: a, kind: 'choose', prompt: `Höchstens ${m[2]} enttappen (${m[1]})`, options: hit, min: +m[2], max: +m[2], default: hit.slice(0, +m[2]) });
        ids = ids.filter(id => !hit.includes(id) || keep.includes(id));
      }
      const may = readOnly(s, () => new Set(ids.filter(id => s.objs[id].tapped && hasKw(ch(s, s.objs[id]), MAY_UNTAP)))); // Fuzz 199: statics once for the whole untap step
      for (const id of ids) if ((!may.has(id) || untapAnyway(s, id)) && !(s.objs[id].tapped && untapReplaced(s, s.objs[id]))) untap(s, id);
      t.priority = null; // 502.4
      break;
    }
    case 'draw': draw(s, a, 1, true); break; // 504.1, 103.8c
    case 'main1': for (const id of readOnly(s, () => s.battlefield.filter(id => s.objs[id].ctrl === a && ch(s, s.objs[id]).subtypes.includes('Saga')))) addCounters(s, id, 'LORE', 1); radiation(s, a); break; // 715.3c
    case 'begincombat': thisTurn(s).combats = (thisTurn(s).combats || 0) + 1; break; // "the first combat phase of the turn"
    case 'attackers': declareAttackers(s); break;
    case 'blockers': declareBlockers(s); break;
    case 'firststrike': combatDamage(s, true); break;
    case 'damage': combatDamage(s, false); break;
    case 'cleanup': cleanup(s); delete s.players[a].combatHit; break;
    case 'upkeep': endEffects(s, `upkeep:${a}`); if (s.players[a].initiative) venture(s, a, true); // 727.2; shortcut: as the step begins, not as a triggered ability
      for (const e of s.players[a].epic || []) { // 702.50a, 707.10: a copy "except for its epic ability"; shortcut: put on the stack as the step begins (no trigger to respond to), same targets
        const c = newObj(s, { ...structuredClone(e), card: null, copy: true, epicCopy: true, ctrl: a, owner: a, ts: s.ts++ });
        s.stack.push(c.id);
        s.events.push({ type: 'SpellCopy', card: c.id, player: a });
        log(s, `${s.players[a].name} kopiert ${ch(s, c).name} (Epos)`);
      }
      break;
    case 'end': endEffects(s, `end:${a}`); endEffects(s, 'anyend'); if (s.players[a].monarch) draw(s, a, 1); break; // 724.2; shortcut: drawn as the step begins, not as a triggered ability
  }
  const pc = thisTurn(s).phaseCount ||= {}, pk = t.step.startsWith('main') ? 'main' : t.step; // "your second main phase" (505.1)
  pc[pk] = (pc[pk] || 0) + 1;
  if (t.step !== 'cleanup') s.events.push({ type: 'Phase', step: t.step, player: a, extra, count: pc[pk] }); // "at the beginning of …" (503.1, 513.1 …)
}

/** Delayed triggers of the extra turn just taken from the stack (AddTurn ExtraTurnDelayedTrigger$) start to watch, or go with a skipped turn. */
function armExtra(s, take) {
  for (const d of s.delayed.filter(d => d.extraSlot === s.extraTurns.length)) {
    if (!take) { s.delayed.splice(s.delayed.indexOf(d), 1); continue; }
    delete d.extraSlot;
    d.thisTurn = d.t.ThisTurn === 'True';
  }
}

/** 614.10a: a skip from SkipPhase ("their next untap step") is used up by the first such step or phase of that player's turns. */
function skipsNext(s, n) {
  const p = s.players[s.turn.active];
  p.skips = p.skips?.filter(e => e.turn == null || e.turn === s.turn.n);
  const e = p.skips?.find(x => x.steps.includes(n));
  if (!e) return false;
  if (!e.all && (e.steps.length < 6 || n === 'endcombat')) p.skips.splice(p.skips.indexOf(e), 1); // a whole combat phase: all of its steps
  return true;
}

function beginTurn(s) {
  const t = s.turn;
  const prev = t.active;
  while (s.extraTurns?.length && (s.players[s.extraTurns.at(-1)].lost || skipsExtraTurn(s, s.extraTurns.at(-1)))) {
    const seat = s.extraTurns.pop();
    armExtra(s, false);
    s.extraSkipUntap = s.extraSkipUntap?.filter(i => i < s.extraTurns.length);
    if (!s.players[seat].lost) log(s, `${s.players[seat].name} überspringt den zusätzlichen Zug`);
  }
  if (t.n > 0 && s.extraTurns?.length) { t.base ??= t.active; t.active = s.extraTurns.pop(); armExtra(s, true); if (s.extraSkipUntap?.includes(s.extraTurns.length)) (s.players[t.active].skips ||= []).push({ steps: ['untap'] }); s.extraSkipUntap = s.extraSkipUntap?.filter(i => i < s.extraTurns.length); } // 500.7: the most recently created extra turn first
  else if (t.n > 0) {
    t.active = t.base ?? t.active; delete t.base;
    const was = t.active, rel = x => (x - t.first + s.players.length) % s.players.length;
    const skips = seat => s.players[seat].skipTurns > 0 && (s.players[seat].skipTurns--, log(s, `${s.players[seat].name} überspringt den Zug`), true); // 614.10 "skip your next turn"
    do t.active = nextSeat(s, t.active); while (s.players[t.active].dummy || skips(t.active)); // 800.4k: players who left get no turn; dummies get none
    if (rel(t.active) <= rel(was)) t.round++; // a round (display only) ends when turn order wraps past the first player; extra turns don't count
  } else { t.first = t.active; t.round = 1; }
  t.n++;
  s.players[t.active].lastTurn = t.n;
  for (const p of s.players) { p.lifeAtTurn = p.life; p.handAtTurn = p.hand.length; } // handAtTurn: "if you had no cards in hand at the beginning of this turn" (Mindstorm Crown) // "that player's life total as the turn began" (Sengir, the Dark Baron)
  t.monarchAtStart = s.players.findIndex(p => p.monarch && !p.lost); // "if you were the monarch as the turn began"
  t.untappedLands = readOnly(s, () => s.battlefield.filter(id => s.objs[id].ctrl === t.active && !s.objs[id].tapped && is(ch(s, s.objs[id]), 'Land')).length); // "untapped lands they controlled at the beginning of this turn" (Power Surge), before the untap step
  s.players[t.active].turns = (s.players[t.active].turns || 0) + 1; // Count$YourTurns
  endEffects(s, `next:${t.active}`); // 611.2b "until your next turn"
  s.players[t.active].landsPlayed = 0;
  delete t.controller; delete t.combatController; // 724.1: control of a player ends as the next turn begins
  const steer = s.controlNext?.find(c => c.seat === t.active);
  if (steer) { // 724.1: the next turn the affected player actually takes (724.1b); 800.4a: not by a player who left
    s.controlNext = s.controlNext.filter(c => c !== steer);
    if (!s.players[steer.by].lost && steer.by !== t.active) { t[steer.combat ? 'combatController' : 'controller'] = steer.by; log(s, `${s.players[steer.by].name} steuert ${s.players[t.active].name} ${steer.combat ? 'im Kampf' : 'in diesem Zug'}`); }
  }
  for (const id of s.battlefield) { delete s.objs[id].activated; delete s.objs[id].turnAb; delete s.objs[id].boasted; } // "only once each turn" (606.3, ActivationLimit$, 702.142a)
  if (t.n > 1 && s.players[prev]) Object.assign(s.players[prev], { attackedLast: [...new Set((t.record?.attacked || []).map(x => x[2]))], attackersLast: (t.record?.attacked || []).map(x => x[0]) }); // "players who attacked you during their last turn", "if it attacked during your last turn"
  t.lastMoved = t.record?.moved || []; // "if another creature entered the battlefield under your control last turn" (Ephara)
  t.lastDamage = t.record?.damage || []; // "each opponent who was dealt noncombat damage last turn" (Command the Stage)
  t.record = { activated: [], resolved: {} };
  Object.assign(t, { added: [], queue: [], resume: null });
  t.lastSpells = s.players.map(p => p.spells || 0); // "spells cast last turn" (werewolves)
  if (t.n > 1 && s.dayNight === 'day' && !t.lastSpells[prev]) setDayTime(s, 'night'); // 732.2a
  else if (t.n > 1 && s.dayNight === 'night' && t.lastSpells[prev] >= 2) setDayTime(s, 'day'); // 732.2b
  for (const p of s.players) { p.lostLastTurn = p.lostLife || 0; p.drawn = 0; p.gained = 0; p.lostLife = 0; p.spells = 0; p.discards = 0; } // lostLastTurn: "if an opponent lost life last turn" (Feast on the Fallen)
  s.lki = {};
  s.events.push({ type: 'NewTurn', player: t.active });
  s.combat = null;
  log(s, `— Zug ${t.n}: ${s.players[t.active].name} —`);
}

/** 514 */
function cleanup(s) {
  const t = s.turn, p = s.players[t.active];
  const max = maxHandSize(s, p.seat);
  if (!p.lost && p.hand.length > max) { // 514.1
    const n = p.hand.length - max;
    const pick = ask(s, { seat: p.seat, kind: 'choose', prompt: `${n} Karte(n) abwerfen (Handkartenlimit)`, options: [...p.hand], min: n, max: n, default: cheapest(s, p.hand, n, true) });
    for (const id of pick) discard(s, id, false);
  }
  for (const [id, k, n] of s.cleanupRemove || []) if (s.objs[id]?.zone === 'battlefield') removeCounters(s, id, k, n); // shortcut: done as cleanup starts, not as a delayed trigger that gives priority (514.3a)
  delete s.cleanupRemove;
  const keep = readOnly(s, () => new Set(s.battlefield.filter(id => keepsDamage(s, id))));
  for (const id of s.battlefield) { if (!keep.has(id)) s.objs[id].damage = 0; delete s.objs[id].deathtouched; delete s.objs[id].regen; delete s.objs[id].regenTags; } // 514.2: also "this turn" shields (701.19a)
  s.delayed = s.delayed.filter(d => d.t.Mode !== 'Regenerated'); // their shields are gone
  endEffects(s, 'eot');
  endEffects(s, `eot:${t.active}`); // "until the end of your next turn"
  endEffects(s, `combat:${t.active}`); // a next turn without combat: ends with it (shortcut, 611.2)
  s.delayed = s.delayed.filter(d => !d.thisTurn);
  t.priority = null;
  if (checkState(s)) { t.again = true; t.priority = holder(s); } // 514.3a
}

const cheapest = (s, ids, n, desc) => readOnly(s, () => [...ids].sort((a, b) => (ch(s, s.objs[a]).cmc - ch(s, s.objs[b]).cmc) * (desc ? -1 : 1)).slice(0, n));

// ---------------------------------------------------------------------------------------------------------------
// Start: 103

function start(s) {
  const real = s.players.filter(p => !p.dummy).map(p => p.seat);
  s.turn.active = real[int(s, real.length)]; // 103.1
  opening(s);
}
/** 103.3–103.6: shuffle, draw seven, mulligans, opening hand actions; s.turn.active starts. */
function opening(s) {
  const n = s.players.length;
  const real = s.players.filter(p => !p.dummy && !p.lost).map(p => p.seat);
  for (const seat of real) { shuffleLibrary(s, seat); draw(s, seat, 7); } // 103.3, 103.5
  const mulls = Array(n).fill(0), kept = new Set(s.players.filter(p => p.dummy || p.lost).map(p => p.seat));
  for (let round = 0; kept.size < n; round++) { // 103.5: declare in turn order, then all mulligans at once
    const again = [];
    for (const seat of apnap(s, s.turn.active)) {
      if (kept.has(seat)) continue;
      const keep = mulls[seat] >= 7 || ask(s, { seat, kind: 'yesno', prompt: mulls[seat] ? `Hand behalten? (${mulls[seat]}. Mulligan)` : 'Starthand behalten?', mulligan: true,
        default: keepDefault(s, seat, mulls[seat]) });
      if (keep) kept.add(seat); else { again.push(seat); mulls[seat]++; }
    }
    for (const seat of again) {
      for (const id of [...s.players[seat].hand]) move(s, id, 'library');
      shuffleLibrary(s, seat);
      draw(s, seat, 7);
    }
  }
  for (const seat of apnap(s, s.turn.active)) {
    const k = Math.max(0, mulls[seat] - 1); // 103.5c: the first mulligan is free in multiplayer
    if (!k) continue;
    const hand = s.players[seat].hand;
    const pick = ask(s, { seat, kind: 'choose', prompt: `${k} Karte(n) unter die Bibliothek legen`, options: [...hand], min: k, max: k, default: cheapest(s, hand, k, true) });
    for (const id of pick) move(s, id, 'library', { pos: 'bottom' });
  }
  for (const seat of apnap(s, s.turn.active)) openingHandActions(s, seat);
  log(s, `${s.players[s.turn.active].name} beginnt.`);
}

/** 103.6: "if this card is in your opening hand, you may begin the game with it on the battlefield" (Forge K:MayEffectFromOpeningHand:<SVar>[:!PlayFirst]). */
/**
 * 728 restart the game (Karn Liberated): it ends, a new one starts (103) with every card of the players still in it, except those in keep (728.5):
 * they stay where they are. The player who restarted it goes first (728.1a); the rest of the effect follows just before the first untap step (728.4).
 */
hooks.restart = (s, seat, keep) => {
  const kept = new Set(keep), cards = new Set();
  for (const o of Object.values(s.objs)) if (!kept.has(o.id) && !o.ability && !o.effect && !o.copy && !s.players[o.owner]?.lost)
    for (const c of o.merged ? o.merged.map(m => m.card) : [o.card]) if (c && s.cards[c]) cards.add(c); // 728.2: phased-out ones and merged cards too; tokens cease to exist
  Object.assign(s, { objs: Object.fromEntries(keep.map(id => [id, s.objs[id]])), battlefield: [], stack: [], exile: [...keep], command: [], effects: [], pending: [], events: [], left: [], delayed: [],
    combat: null, phased: [], extraTurns: [], extraSkipUntap: [], controlNext: [], paradigms: [], cleanupRemove: [] });
  delete s.dayNight;
  s.players = s.players.map(p => (p.lost ? p : { ...freshPlayer(p.seat, p), settings: p.settings, commanders: p.commanders, startingDeck: p.startingDeck }));
  for (const c of cards) { // 903.6: commanders start in the command zone (also from the battlefield, Forge's Karn ruling), unless exempt (728.5a)
    const card = s.cards[c], o = newObj(s, { card: c, def: card.def, owner: card.owner, ctrl: card.owner, zone: card.commander ? 'command' : 'library' });
    card.tax = 0; // 903.8 counts this game's casts
    (card.commander ? s.command : s.players[card.owner].library).push(o.id);
  }
  for (const k of Object.keys(s.turn)) delete s.turn[k];
  Object.assign(s.turn, { n: 0, active: seat, step: 'mulligan', priority: null, passes: 0, ending: true }); // ending: nobody gets priority after this resolves (728.4)
  log(s, 'Das Spiel beginnt neu (728)');
  opening(s);
};
function openingHandActions(s, seat) {
  for (const id of [...s.players[seat].hand]) {
    const o = s.objs[id], c = o?.zone === 'hand' && ch(s, o), k = c && c.keywords.find(x => x.startsWith('MayEffectFromOpeningHand:'));
    if (!k) continue;
    const [, svar, cond] = k.split(':');
    if ((cond === '!PlayFirst' && seat === s.turn.active) || (cond === 'PlayFirst' && seat !== s.turn.active)) continue;
    const tree = nodes(c.face, svar);
    if (!tree.length || !ask(s, { seat, kind: 'yesno', prompt: `${c.name} aus der Starthand nutzen (ins Spiel bringen)?`, default: true })) continue;
    execute(s, runtime(s, { src: id, ctrl: seat, def: o.def, face: o.face, ability: true }), tree);
  }
}
support('kw:MayEffectFromOpeningHand', 'api:*.Activator'); // Activator$: activatable()

function keepDefault(s, seat, mulls) {
  const lands = s.players[seat].hand.filter(id => is(ch(s, s.objs[id]), 'Land')).length;
  return mulls >= 2 || (lands >= 2 && lands <= 5);
}

// ---------------------------------------------------------------------------------------------------------------
// Spells and abilities

const PERMANENT = ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'];
export const isPermanentFace = f => f.types.some(t => PERMANENT.includes(t)); // 110.4

/**
 * Ways to cast or play a card: [{type: 'cast'|'play', face, ab, alt?, zone}] (ab: spell ability key, null for a permanent spell;
 * alt: alternative cost from a keyword, e.g. Flashback; zone: where the card must be).
 */
/** Alternative costs of a card: its keywords (the front face's too: disturb), its own, and "it becomes plotted" (702.170d). */
/** Its keywords where it is (Underworld Breach: escape in the graveyard) and as a spell on the stack ("Dinosaur spells you cast have prowl": Hunting Velociraptor). shortcut: cast by its owner. */
const castKeywords = (s, o) => (o.zone === 'stack' ? ch(s, o).keywords : [...new Set([...ch(s, o).keywords, ...probe(s, { ...o, zone: 'stack', from: o.zone, ctrl: o.owner }, id => ch(s, s.objs[id]).keywords)])]);
const altCostsOf = (s, o, face) => [...kwAltCosts(castKeywords(s, o)), ...def(o.def).faces.flatMap(f => kwAltCosts(f.keywords)), ...ownAltCosts(face), ...plotted(s, o)];
/** 702.170d: a card an effect plotted (AlterAttribute Plotted) is cast like one plotted with the keyword. */
const plotted = (s, o) => [...(o.plotted != null && o.zone === 'exile' && !def(o.def).faces.some(f => f.keywords.some(k => k.startsWith('Plot'))) ? kwAltCosts(['Plot']) : []),
  ...(o.foretoldCost && o.foretold != null && o.zone === 'exile' ? kwAltCosts([`Foretell:${foretoldCost(def(o.def).faces[0].cost || [])}`]) : [])];
// "its foretell cost is its mana cost reduced by {2}" (Ethereal Valkyrie)
const foretoldCost = syms => { const g = syms.filter(x => /^\d+$/.test(x)).reduce((a, x) => a + +x, 0), rest = syms.filter(x => !/^\d+$/.test(x)); return [...(g > 2 || !rest.length ? [Math.max(0, g - 2)] : []), ...rest].join(' '); };
export function spellOptions(s, o, free = false) {
  const d = def(o.def);
  if (!d) return [];
  const faces = o.prepareOf != null ? [1] : ['Split', 'Modal', 'Adventure', 'Omen'].includes(d.mode) ? [0, 1] : [0]; // 716.3, 721.3: normally or as Adventure/Omen; 723.3c the prepare spell
  const out = [];
  for (const f of faces) {
    const face = d.faces[f];
    if (!face) continue;
    if (face.types.includes('Land')) { out.push({ type: 'play', face: f }); continue; }
    if (face.cost == null && !free) continue; // 118.6: no mana cost is unpayable, unless cast without paying it (118.6a: suspend, cascade)
    const abs = spellAbs(face);
    for (const ab of abs) {
      const home = face.keywords.includes('Aftermath') ? 'graveyard' : o.prepareOf != null || o.warped != null ? 'exile' : 'hand'; // 702.127a: that half only from a graveyard
      out.push({ type: 'cast', face: f, ab, zone: home });
      for (const a of [...kwAltCosts(f === (o.face || 0) ? castKeywords(s, o) : face.keywords), ...ownAltCosts(face), ...plotted(s, o)]) out.push({ type: 'cast', face: a.face ?? f, ab: a.ab || (a.face != null ? spellAbs(d.faces[a.face])[0] : ab), zone: a.zone || 'hand', alt: a.alt });
      if (o.airbent != null && o.zone === 'exile') out.push({ type: 'cast', face: f, ab, zone: 'exile', alt: 'Airbend' }); // 701.65a
      if (mayPlayStatics(s).some(x => x.st.MayPlayDontGrantZonePermissions === 'True')) out.push({ type: 'cast', face: f, ab, zone: home, alt: 'MayPlay' }); // castable checks the permission
      if (d.mode === 'Adventure' && f === 0) out.push({ type: 'cast', face: 0, ab, zone: 'exile', adventure: true }); // 716.3d: not as an Adventure again
    }
  }
  return out;
}

/** The spell abilities a face is cast with: a permanent's (null, or its Aura's Attach), else each SP ability. */
function spellAbs(face) {
  const sp = face.abilities.map((p, i) => [p, `A${i}`]).filter(([p]) => p.SP);
  const enchant = face.keywords.find(k => k.startsWith('Enchant:'));
  return isPermanentFace(face) ? [sp.find(([p]) => ['Attach', 'PermanentCreature', 'PermanentNoncreature'].includes(p.SP))?.[1] ?? (enchant ? `K:${enchant}` : null)] : sp.map(([, k]) => k); // Permanent…: a permanent spell with its own costs
}

const sorceryTime = (s, seat) => s.turn.active === seat && (s.turn.step === 'main1' || s.turn.step === 'main2') && !s.stack.length; // 307.1

/** 702.61a: while a split-second spell is on the stack, no spells and no non-mana abilities (special actions stay legal). */
const splitSecond = s => s.stack.some(id => !s.objs[id].ability && hasKw(ch(s, s.objs[id]), 'Split second'));

/** 117.1a, 702.8 flash */
function timingOk(s, seat, o, face) {
  if (splitSecond(s)) return false;
  return instantSpeed(s, seat, o, face) || !!flashCost(face) || sorceryTime(s, seat);
}
const instantSpeed = (s, seat, o, face) => face.types.includes('Instant') || hasKw({ keywords: face.keywords }, 'Flash') || face.keywords.includes('MayFlashSac') || castWithFlash(s, seat, o.id)
  || [false, true].some(d => playPermission(s, seat, o.id, undefined, d)?.st.MayPlayWithFlash === 'True'); // "you may cast it as though it had flash" (Mystic Forge-like permissions); shortcut: also when cast another way from that zone
/** "You may cast this spell as though it had flash if you pay {2} more" (Forge MayFlashCost): the extra cost only when nothing else allows it now. */
const flashCost = face => face.keywords.find(k => k.startsWith('MayFlashCost:'))?.slice(13);
const flashTax = (s, seat, o, face, parts) => (flashCost(face) && !sorceryTime(s, seat) && !instantSpeed(s, seat, o, face) ? withCost(parts, flashCost(face)) : parts);

/** The tree of a stack object or ability: Charm modes, else the ability's SubAbility chain. */
/** Full cost of casting: Forge Cost$ of the spell ability (includes the mana cost) or the face's mana cost, + commander tax. */
function spellCost(s, o, face, ab, from, alt) {
  const p = ab ? paramsOf(face, ab) : null;
  const altOf = alt && altCostsOf(s, o, face).find(a => a.alt === alt), altCost = altOf?.cost; // disturb: the front face's keyword
  const parts = alt === 'Airbend' ? [{ kind: 'mana', syms: ['2'] }] : altCost ? [...(altOf.withManaCost ? [{ kind: 'mana', syms: [...face.cost || []] }] : []), ...parseCost(altCost)] : p?.Cost ? parseCost(p.Cost) : [{ kind: 'mana', syms: [...face.cost || []] }]; // no mana cost: only reached when cast for free
  const tax = from === 'command' ? 2 * s.cards[o.card].tax : 0; // 903.8
  if (tax) { const m = parts.find(x => x.kind === 'mana'); if (m) m.syms = [...m.syms, String(tax)]; else parts.unshift({ kind: 'mana', syms: [String(tax)] }); }
  return parts;
}

// ValidSA$ Spell.Warp: "you may cast it from your graveyard using its warp ability" (Timeline Culler); without it the normal cost
const permits = (x, alt) => !!x && (x.st.ValidSA ? x.st.ValidSA.split(',').some(v => v === 'Spell' || v === `Spell.${alt}`) : !alt || alt === 'MayPlay');
function castable(s, seat, o, opt, may) {
  if (s.players[seat].epic?.length) return false; // 702.50a: "for the rest of the game, you can't cast spells"
  if (opt.alt === 'MayPlay' && !playPermission(s, seat, o.id, may, true)) return false;
  if (o.zone === 'command') { if (o.owner !== seat || !s.cards[o.card]?.commander || opt.zone !== 'hand') return false; } // 903.8; 601.2b: alternative costs that aren't tied to a zone (mutate, dash, evoke …)
  else if (!(o.owner === seat && o.zone === opt.zone) && !(opt.zone === 'hand' && permits(playPermission(s, seat, o.id, may), opt.alt))) return false; // 601.3b
  if (!(o.owner === seat && o.zone === opt.zone) && !opt.face) { // ValidAfterStack$ checked on the card already, unless X can change it (Fuzz 95: "creature spells with power 4 or greater")
    const perm = playPermission(s, seat, o.id, may), after = perm?.st.ValidAfterStack;
    if (after && !(def(o.def).faces[0].cost || []).includes('X') && !safe(() => valid(s, o.id, after.replace(/^Spell\b/, 'Card'), perm.sa))) return false;
  }
  if (opt.adventure && !o.onAdventure) return false;
  if (opt.alt === 'Foretell' && !(o.foretold < s.turn.n)) return false; // 702.143a: a later turn
  if (opt.alt === 'Mayhem' && o.discarded !== s.turn.n) return false; // 702.187b: if you discarded it this turn
  if (o.zone === 'exile' && o.warped != null && !(o.warped < s.turn.n)) return false; // 702.185a: after the current turn
  if (opt.alt === 'Plot' && !(o.plotted < s.turn.n && sorceryTime(s, seat))) return false; // 702.170d: a later turn, main phase, empty stack
  if (opt.alt === 'Spectacle' && !opponents(s, seat).some(x => s.players[x].lostLife > 0)) return false; // 702.137a: an opponent lost life this turn
  if (opt.alt === 'Surge' && !(thisTurn(s).cast || []).some(id => obj(s, id)?.ctrl === seat)) return false; // 702.117a: you cast another spell this turn (shortcut: no teammates)
  if (opt.alt === 'Prowl' && !(thisTurn(s).damage || []).some(([src, tg, combat]) => { // 702.76a: combat damage to a player this turn by a creature you controlled that shares a creature type with it
    const d = combat && typeof tg === 'string' && (s.objs[src] || s.lki[src]);
    return d && d.ctrl === seat && (d.lki ? d : ch(s, d)).subtypes.some(t => ch(s, o).subtypes.includes(t));
  })) return false;
  if (opt.alt === 'Freerunning' && !(thisTurn(s).damage || []).some(([src, tg, combat]) => { // 702.173a: combat damage to a player this turn by an Assassin or a commander you controlled
    const o = combat && typeof tg === 'string' && (s.objs[src] || s.lki[src]);
    return o && o.ctrl === seat && ((o.lki ? o : ch(s, o)).subtypes.includes('Assassin') || s.cards[o.card]?.commander);
  })) return false;
  if (cantBeCast(s, seat, o.id)) return false; // 101.2
  const face = def(o.def).faces[opt.face];
  if (opt.alt === 'Sneak' ? !(s.turn.step === 'blockers' && s.turn.active === seat && !splitSecond(s)) : opt.alt === 'Offering' ? splitSecond(s) : !timingOk(s, seat, o, face)) return false; // 702.190a: in your declare blockers step; 702.48a: offering as an instant
  if (/^S\d+$/.test(opt.alt || '') && !altCostUsable(s, seat, o.id, face.statics[+opt.alt.slice(1)])) return false;
  let parts = spellParts(s, seat, o, face, opt, may);
  const kws = opt.face === (o.face || 0) ? ch(s, { ...o, zone: 'stack', from: o.zone, ctrl: seat }).keywords : face.keywords; // as the spell it would be: "artifact spells you cast have convoke" (Chief Engineer)
  if (kws.includes('Delve')) parts = reduceGeneric(parts, s.players[seat].graveyard.length); // 702.66a
  // shortcut: convoke counts every untapped creature as {1} here, even one that is also needed for mana; paying then fails and the cast is refused
  if (kws.includes('Convoke')) parts = reduceGeneric(parts, convokers(s, seat).length);
  if (kws.includes('Improvise')) parts = reduceGeneric(parts, convokers(s, seat, 'Artifact').length); // 702.126a
  if (opt.alt === 'Harmonize') parts = reduceGeneric(parts, Math.max(0, ...convokers(s, seat).map(id => ch(s, s.objs[id]).p || 0))); // 702.180a: the strongest untapped creature
  let skip = [];
  if (opt.alt === 'Emerge') { const id = emergeChoice(s, seat, face, parts, o.id); if (id == null) return false; parts = reduceGeneric(parts, ch(s, s.objs[id]).cmc); skip = [id]; } // 702.119a
  if (opt.alt === 'Offering') { const opts = offerings(s, seat, face); if (!opts.length) return false; parts = minusCost(parts, ch(s, s.objs[biggest(s, opts)]).cost); } // 702.48a; shortcut: checked with the offering of the highest mana value
  const root = opt.ab ? paramsOf(face, opt.ab) : {};
  parts = withExtraCosts(s, seat, o.id, parts, root);
  const aac = altAdditional(face)?.filter(c => canPay(s, seat, withCost(parts, c), null, o.id));
  if (aac) { if (!aac.length) return false; parts = withCost(parts, aac[0]); }
  for (const st of optionalCosts(s, seat, o, face).filter(st => st.ReduceColor)) { // the Defilers: paying life instead of the colored symbol
    const cheaper = withCost(parts, st.Cost), m = cheaper.find(x => x.kind === 'mana'), i = m ? m.syms.indexOf(st.ReduceColor) : -1;
    if (i >= 0) { m.syms.splice(i, 1); if (!canPay(s, seat, parts, null, o.id) && canPay(s, seat, cheaper, null, o.id)) parts = cheaper; }
  }
  const sa = { ...runtime(s, { def: o.def, face: opt.face, ab: opt.ab, ctrl: seat, id: o.id, zone: 'hand' }), self: o.id };
  if (!spreeOk(s, seat, o, face, root, parts, sa)) return false;
  if (root?.ActivationPhases && !inPhases(s.turn.step, root.ActivationPhases)) return false; // "cast this spell only during combat"
  if (root?.ValidTgts && !canPay(s, seat, parts, null, o.id)) parts = reduceGeneric(parts, bestRelativeReduction(s, seat, o.id, () => targetOptions(s, sa, root)));
  else if (!root?.ValidTgts) parts = reduceGeneric(parts, asCast(o.id, seat, () => relativeReduction(s, seat, o.id, []), false, permissionFor(s, seat, o, opt, may)?.src.id)); // no targets: known now (Fuzz 178: Mavinda's {8} more)
  parts.face = opt.face; // the face it is cast with (106.6: "spend only on creature spells of the chosen type", an MDFC's back face)
  return canPay(s, seat, parts, null, o.id, skip) && (opt.alt === 'Overload' || targetsAvailable(s, sa, face, opt.ab ? treeFor(face, opt.ab) : [], hasX(parts) ? xMax(s, seat, parts, null, o.id) : null))
    && conditionsHold(s, sa, restriction(root || {})); // "cast only if …"
}

support('api:Effect.ExileOnLost', 'kw:Epic'); // "exile the effect when its controller loses": leave() already removes what that player owns (800.4a)

const treeFor = (face, ab) => nodes(face, ab);
/** 601.2b: "as an additional cost, pay one of these" (Forge K:AlternateAdditionalCost:<cost>:<cost>). */
const altAdditional = face => face.keywords.find(k => k.startsWith('AlternateAdditionalCost:'))?.split(':').slice(1) || null;
/** A cost with another one added (601.2f: the total cost). */
function withCost(parts, extra) {
  const out = parts.map(p => (p.kind === 'mana' ? { ...p, syms: [...p.syms] } : p));
  for (const part of parseCost(extra)) { const m = out.find(x => x.kind === 'mana'); if (part.kind === 'mana' && m) m.syms.push(...part.syms); else out.push(part); }
  return out;
}
const costLabel = cost => parseCost(cost).map(p => (p.label || (p.kind === 'mana' ? p.syms.map(x => `{${x}}`).join('') : p.kind === 'T' || p.kind === 'Q' ? `{${p.kind}}` : [p.n, p.desc || p.valid, COST_WORD[p.kind] || p.kind].filter(x => x !== '' && x != null).join(' ')))).join(', ');
/** Cast from elsewhere only by a permission (601.3b): not the card's own zone for this option. */
const permissionFor = (s, seat, o, opt, may) => (opt.alt === 'MayPlay' ? playPermission(s, seat, o.id, may, true) : o.zone === 'command' || (o.owner === seat && o.zone === opt.zone) ? null : playPermission(s, seat, o.id, may));
/** 601.2f: the total cost of casting o with this option, after reductions and what a permission changes. */
/** For legality checks: a spell's cost plus the extra costs that don't depend on targets (Alabaster Leech); announce adds them for real (601.2f). */
const withExtraCosts = (s, seat, id, parts, params) => extraCosts(s, seat, id, { spell: true, params, targets: null }).reduce(withCost, parts);
const spellParts = (s, seat, o, face, opt, may) => asCast(o.id, seat, () => lifeFor(s, seat, permittedCost(spellReduction(s, seat, o.id, flashTax(s, seat, o, face, spellCost(s, o, face, opt.ab, o.zone, opt.alt))), permissionFor(s, seat, o, opt, may), face.cmc, o.zone === 'command' && opt.alt === 'MayPlay' ? 2 * s.cards[o.card].tax : 0)), !!(opt.alt && kwAltCosts(face.keywords).find(a => a.alt === opt.alt)?.faceDown), null, opt.alt);
/** 601.2f: a spell's cost with generic and colored reductions (and generic increases). */
// shortcut: X counts as 0 and a hybrid or Phyrexian symbol as 1 for the floor; relative reductions applied once targets are known (601.2f) are not raised again, add it when a card needs it
const raiseTo = (s, seat, id, ps) => {
  const floor = costFloor(s, seat, id), total = ps.filter(p => p.kind === 'mana').flatMap(p => p.syms).reduce((a, x) => a + (/^\d+$/.test(x) ? +x : x === 'X' ? 0 : 1), 0);
  return total < floor ? reduceGeneric(ps, total - floor) : ps;
};
const spellReduction = (s, seat, id, parts) => raiseTo(s, seat, id, colorReduction(s, seat, id).reduce((ps, { c, spill }) => {
  if (/^\d+$/.test(c)) return reduceGeneric(ps, +c);
  const m = ps.find(p => p.kind === 'mana'), i = m ? m.syms.findIndex(x => x.split('/').includes(c)) : -1;
  return i >= 0 ? ps.map(p => (p === m ? { ...p, syms: m.syms.filter((_, j) => j !== i) } : p)) : spill ? reduceGeneric(ps, 1) : ps;
}, reduceGeneric(parts, costReduction(s, seat, id, { spell: true }))));

/** 601.2c: can the targets be chosen? Targets that depend on X ("mana value X") need some X from 0 to xmax to have them. */
function targetsAvailable(s, sa, face, tree, xmax = null) {
  const root = tree[0]?.p;
  if (root && apiOf(root) === 'Charm') { // at least the minimum number of modes must be choosable
    const choices = root.Choices.split(','), n = amount(s, sa, root.MinCharmNum ?? root.CharmNum ?? 1);
    return choices.filter(c => targetsAvailable(s, sa, face, nodes(face, c), xmax)).length >= (root.CanRepeatModes === 'True' ? Math.min(1, n) : n);
  }
  const picked = []; // TargetUnique$: a later target must differ from the earlier ones (picked greedily)
  let prev = []; // the previous target's options: "another target creature that player controls" (Breaking of the Fellowship, Fuzz 95)
  const ctrlOf = r => (isPlayerRef(r) ? null : s.objs[r]?.zone === 'battlefield' ? s.objs[r].ctrl : s.objs[r]?.owner);
  for (const { p } of tree) {
    if (!p.ValidTgts) continue;
    const xs = xTargets(p) && xmax != null ? Array.from({ length: Math.min(xmax, 30) + 1 }, (_, i) => i) : [sa.x || 0];
    const ok = xs.some(x => {
      const sx = { ...sa, x };
      const min = p.TargetMin != null ? amount(s, sx, p.TargetMin) : 1;
      if (p.TargetMax != null) amount(s, sx, p.TargetMax); // throws for unsupported amounts (the card is then not offered)
      if (min <= 0) return true;
      let opts = targetOptions(s, sx, p).filter(o => !p.TargetUnique || !picked.includes(String(o)));
      if (/^(Parent)?TargetedController$/.test(p.TargetsWithDefinedController || '') && prev.length) opts = opts.filter(o => prev.some(q => String(q) !== String(o) && ctrlOf(q) === ctrlOf(o)));
      if (opts.length < min) return false;
      picked.push(...opts.slice(0, min).map(String));
      prev = opts;
      return true;
    });
    if (!ok) return false;
  }
  return true;
}
const X_TARGET = /(EQ|NE|LT|LE|GT|GE)X\b/;
// targets whose legality or number depend on X ("X target creatures", "with mana value X or less")
const xTargets = p => p.ValidTgts && (X_TARGET.test(p.ValidTgts) || (p.TargetMin != null && !/^\d+$/.test(p.TargetMin)));

/** 107.3, 601.2b: the largest X the player can pay for (mana and X in other costs: sacrifice X, remove X counters …). */
function xMax(s, seat, parts, src, spell = null) {
  const mana = manaOf(parts), xParts = parts.filter(x => x.kind !== 'mana' && x.n === 'X'), ctx = payCtx(src, spell, parts);
  const totals = parts.filter(x => totalCmc(x)?.[2] === 'X').map(x => cmcSum(s, costChoices(s, seat, x, src)));
  let max = mana.includes('X') ? maxX(poolFor(s, seat, ctx), convertMana(s, seat, ctx, mana), manaSources(s, seat, tapsSelf(parts) && src != null ? [src] : [], ctx), xColorOf(parts)) : Infinity;
  for (const x of xParts) max = Math.min(max, x.kind === 'PayLife' ? s.players[seat].life : x.kind === 'SubCounter' ? s.objs[src]?.counters?.[x.counter] || 0
    : x.kind === 'PayEnergy' ? s.players[seat].counters?.ENERGY || 0 : COST_WORD[x.kind] ? costChoices(s, seat, x, src).length
    : x.kind === 'CollectEvidence' ? s.players[seat].graveyard.reduce((n, id) => n + (ch(s, s.objs[id]).cmc || 0), 0) // 701.59a: up to the total mana value there
    : x.kind === 'Waterbend' ? waterbenders(s, seat, src).length + maxX(poolFor(s, seat, ctx), convertMana(s, seat, ctx, ['X']), manaSources(s, seat, [], ctx)) : 0); // shortcut: a creature may count as mana and as a waterbender, the payment checks
  for (const t of totals) max = Math.min(max, t);
  return max === Infinity ? 0 : max;
}
const hasX = parts => manaOf(parts).includes('X') || parts.some(x => x.kind !== 'mana' && (x.n === 'X' || totalCmc(x)?.[2] === 'X')); // "with total mana value X" (Fabrication Foundry)

/** A face-down card outside the battlefield (exiled face down, 406.3) as the card it is: what can be played from it. */
const faceUp = o => (o?.hidden && o.zone !== 'battlefield' ? { ...o, def: o.hidden.def, face: o.hidden.face, hidden: undefined } : o);

/** 601.2 */
function castSpell(s, seat, a) {
  const o = faceUp(s.objs[a.id]);
  if (!o) throw new Illegal('Karte nicht gefunden.');
  if (a.manual) {
    const opt = manualCast(s, seat, o, a.face ?? 0);
    if (!opt) throw new Illegal(`${ch(s, o).name} kann jetzt nicht von Hand gewirkt werden.`);
    return cast(s, seat, o, opt, opt.parts, { manual: true });
  }
  const opt = spellOptions(s, o).filter(x => x.type === 'cast' && x.face === (a.face ?? 0) && (a.ab === undefined || x.ab === a.ab) && (x.alt ?? null) === (a.alt ?? null))
    .find(x => castable(s, seat, o, x)); // e.g. from hand or from exile after an Adventure
  if (!opt) throw new Illegal(`${ch(s, o).name} kann jetzt nicht gewirkt werden.`);
  const face = def(o.def).faces[opt.face], parts = spellParts(s, seat, o, face, opt); // 601.2f
  const perm = permissionFor(s, seat, o, opt);
  const onlyIf = !sorceryTime(s, seat) && !face.types.includes('Instant') && !hasKw({ keywords: face.keywords }, 'Flash') ? flashOnlyIf(s, seat, o.id) : null; // shortcut: other flash sources (MayPlayWithFlash) beside it aren't considered, add when a card combines them
  usePermission(s, perm);
  cast(s, seat, o, opt, parts, perm ? { mayPlayVia: perm.src.id } : {}); // MayPlaySource already while its costs are determined (601.2f)
  if (onlyIf && !valid(s, s.stack.at(-1), onlyIf.st.ValidSA.replace(/^Spell\b/, 'Card'), onlyIf.sa)) throw new Illegal(`${ch(s, o).name} darf jetzt nur so gewirkt werden: ${onlyIf.st.Description || onlyIf.st.ValidSA}`);
  if (perm) s.objs[s.stack.at(-1)].mayPlayVia = perm.src.id; // MayPlaySource: cast with this permission
  if (perm?.st.ReplaceGraveyard === 'Exile') s.objs[s.stack.at(-1)].exileInstead = true; // "if a spell cast this way would be put into your graveyard, exile it instead" (Kess)
  const after = perm?.st.ValidAfterStack; // the spell on the stack has to fit as well (X counts, 202.3e); otherwise the cast is undone (601.2e)
  if (after && !valid(s, s.stack.at(-1), after, perm.sa)) throw new Illegal(`${ch(s, o).name} darf so nicht gewirkt werden: ${perm.st.Description || after}`);
}

/** 702.172a spree (and tiered): when every mode has its own cost, some mode with its cost must be payable and have its targets. */
function spreeOk(s, seat, o, face, root, parts, sa) {
  const costed = root?.Choices?.split(',').filter(c => paramsOf(face, c)?.ModeCost);
  return !(costed?.length && costed.length === root.Choices.split(',').length) || costed.some(c => canPay(s, seat, withCost(parts, paramsOf(face, c).ModeCost), null, o.id) && targetsAvailable(s, sa, face, nodes(face, c)));
}

/** Cast a spell while another resolves (Forge Play$, 608.2g): timing doesn't matter; free: without paying its mana cost (118.9). */
hooks.castNow = (s, seat, id, { free = false, check = false, extra = {}, alt = undefined, cost = null, reduce = 0 } = {}) => { // cost: paid instead of its mana cost (Play PlayCost$); reduce: generic mana less (PlayReduceCost$)
  const o = faceUp(s.objs[id]);
  for (const opt of spellOptions(s, o, free).filter(x => x.type === 'cast' && x.alt === alt)) {
    const face = def(o.def).faces[opt.face];
    let parts = spellCost(s, o, face, opt.ab, o.zone, alt);
    parts = free ? parts.filter(x => x.kind !== 'mana') : cost ? spellReduction(s, seat, o.id, [...parts.filter(x => x.kind !== 'mana'), ...parseCost(cost.replace(/ConvertedManaCost/g, ch(s, o).cmc || 0))]) : spellReduction(s, seat, o.id, parts);
    if (reduce) parts = reduceGeneric(parts, reduce); // "it costs {2} less to cast" (God-Eternal Kefnet)
    const sa = { ...runtime(s, { def: o.def, face: opt.face, ab: opt.ab, ctrl: seat, id: o.id, zone: 'hand' }), self: o.id };
    const root = opt.ab ? paramsOf(face, opt.ab) : {};
    if (!safe(() => canPay(s, seat, withExtraCosts(s, seat, o.id, parts, root), null, o.id) && targetsAvailable(s, sa, face, opt.ab ? treeFor(face, opt.ab) : []) && spreeOk(s, seat, o, face, root, parts, sa))) continue; // a free spree spell still pays its mode costs (Fuzz 182: Metamorphic Blast copied by Eye of the Storm)
    if (!check) cast(s, seat, o, opt, parts, extra);
    return true;
  }
  return false;
};

/** parts plus one more cost part (mana joins the mana part), without changing parts. */
const withPart = (parts, part) => { const m = parts.findIndex(x => x.kind === 'mana');
  return part.kind === 'mana' && m >= 0 ? parts.map((x, i) => (i === m ? { ...x, syms: [...x.syms, ...part.syms] } : x)) : [...parts, part]; };

function cast(s, seat, o, opt, parts, extra = {}) {
  const from = o.zone, card = o.card, sorcery = sorceryTime(s, seat);
  if (o.prepareOf != null && s.objs[o.prepareOf]) delete s.objs[o.prepareOf].prepared; // 723.3c: unprepared as the copy becomes cast
  let face = def(o.def).faces[opt.face];
  const down = opt.alt && kwAltCosts(face.keywords).find(a => a.alt === opt.alt)?.faceDown ? (opt.alt === 'Disguise' ? '@facedown-ward' : '@facedown') : undefined; // 702.37c
  const fromZone = readOnly(s, () => zoneConversions(s, seat, o.id, 'Spell', true)); // "spend colorless mana as though it were any color to cast that spell" (from exile)
  const sp = Object.assign(move(s, o.id, 'stack', { ctrl: seat, face: opt.face, faceDown: down }), extra); // 601.2a
  const via = sp && s.objs[sp.mayPlayVia];
  if (via?.remembered?.some(r => String(r) === String(o.id))) via.remembered.push(sp.id); // the permission's "that card" is still "that spell" (Forge keeps one card object; Mavinda)
  const conv = [o.manaConversion, ...fromZone].filter(Boolean).join(' ');
  if (conv) sp.manaConversion = conv; // Tinybones: mana of any type for this spell
  if (down) face = def(sp.def).faces[0];
  if (s.turn.active === seat && (s.turn.step === 'main1' || s.turn.step === 'main2')) sp.mainPhase = true; // "if you cast it during your main phase"
  Object.assign(sp, { ab: opt.ab, targets: {}, x: 0, from });
  if (opt.alt) sp.alt = opt.alt; // 118.9
  if (opt.alt === 'Warp') thisTurn(s).warped = true;
  if (!sorcery && face.keywords.includes('MayFlashSac') && !face.types.includes('Instant')) sp.flashSac = true; // "if you cast it any time a sorcery couldn't have been cast …"
  if (opt.alt === 'Harmonize') { // 702.180a: you may tap an untapped creature you control to reduce the generic cost by its power
    const m = parts.find(x => x.kind === 'mana'), generic = (m?.syms || []).filter(x => /^\d+$/.test(x)).reduce((n, x) => n + +x, 0);
    const opts = generic ? s.battlefield.filter(id => s.objs[id].ctrl === seat && !s.objs[id].tapped && is(ch(s, s.objs[id]), 'Creature') && ch(s, s.objs[id]).p > 0) : [];
    const [id] = opts.length ? ask(s, { seat, kind: 'choose', prompt: 'Harmonisieren: eine Kreatur tappen, um die Kosten um ihre Stärke zu senken?', options: opts, min: 0, max: 1, default: [] }) : [];
    if (id != null) {
      s.objs[id].tapped = true;
      const left = Math.max(0, generic - ch(s, s.objs[id]).p);
      m.syms = [...(left ? [String(left)] : []), ...m.syms.filter(x => !/^\d+$/.test(x))];
    }
  }
  if (opt.alt === 'Awaken') { // 702.113a: also N +1/+1 counters on target land you control, which becomes a 0/0 Elemental creature with haste (still a land)
    const n = face.keywords.find(k => k.startsWith('Awaken:')).split(':')[1];
    sp.awaken = true;
    sp.extraSvars = { AwakenPut: `DB$ PutCounter | ValidTgts$ Land.YouCtrl | TgtPrompt$ Erwecken: Zielland, das du kontrollierst | CounterType$ P1P1 | CounterNum$ ${n} | SubAbility$ AwakenAnimate`,
      AwakenAnimate: 'DB$ Animate | Defined$ ParentTarget | Power$ 0 | Toughness$ 0 | Types$ Creature,Elemental | Keywords$ Haste | Duration$ Permanent' };
  }
  if (opt.alt === 'Emerge') { // 702.119a: sacrifice a creature; the emerge cost is reduced by its mana value
    const opts = emergeFodder(s, seat, face), m = parts.find(x => x.kind === 'mana');
    const [id] = ask(s, { seat, kind: 'choose', prompt: 'Auftauchen: welche Kreatur opfern?', options: opts, min: 1, max: 1, default: [emergeChoice(s, seat, face, parts, o.id) ?? opts[0]] });
    if (m) m.syms = reduceGeneric([m], ch(s, s.objs[id]).cmc)[0].syms;
    sacrifice(s, id); // shortcut: sacrificed while announcing, not with the other costs (601.2h); same result unless something triggers on it mid-cast
    sp.emerged = [id]; // old id stays readable via LKI ("Emerged$CardToughness")
  }
  if (opt.alt === 'Offering') { // 702.48a: sacrifice a permanent of that quality; pay the difference in mana costs
    const opts = offerings(s, seat, face), m = parts.find(x => x.kind === 'mana');
    const [id] = ask(s, { seat, kind: 'choose', prompt: `${face.name}: welche bleibende Karte opfern (Opfergabe)?`, options: opts, min: 1, max: 1, default: [biggest(s, opts)] });
    if (m) m.syms = minusCost([m], ch(s, s.objs[id]).cost)[0].syms;
    sacrifice(s, id); // shortcut: sacrificed while announcing, as with emerge
  }
  if (opt.alt === 'Prototype') { // 718.3b: its mana cost, color and power/toughness are the prototype's while on the stack and the battlefield
    const [, c, p, t] = face.keywords.find(k => k.startsWith('Prototype:')).split(':'), cost = forgeCost(c);
    sp.prototype = { cost, cmc: cmcOf(cost), colors: colorsOf(cost), p: +p, t: +t };
  } // void: "or a spell was warped this turn"
  if (opt.alt === 'Bestow') sp.bestowed = true; // 702.103b
  if (from === 'graveyard' && face.keywords.includes('Aftermath')) sp.aftermath = true; // 702.127a: exiled when it leaves the stack
  for (const k of extra.manual ? [] : kickers(face.keywords)) { // 702.33, 702.27: an optional additional cost, chosen while announcing (601.2b)
    const kick = parseCost(k.cost);
    if (canPay(s, seat, [...parts, ...kick], null, sp.id) && ask(s, { seat, kind: 'yesno', prompt: k.prompt || `${k.label} ${k.cost} bezahlen?`, default: k.flag === 'teamwork' ? !sorceryTime(s, seat) : k.default ?? true })) { // teamwork: tapping is cheap outside your main phase (and may be what grants flash)
      sp[k.flag] = k.n ? [...(sp[k.flag] || []), k.n] : true; // kicked: which kicker costs were paid (702.33d)
      for (const part of kick) { const m = parts.find(x => x.kind === 'mana'); if (part.kind === 'mana' && m) m.syms = [...m.syms, ...part.syms]; else parts.push(k.flag === 'teamwork' ? { ...part, teamwork: true } : part); }
    }
  }
  for (const st of extra.manual ? [] : optionalCosts(s, seat, sp, face)) { // 601.2b: "as an additional cost to cast this spell, you may …" (also the Defilers' "white permanent spells")
    const more = withCost(parts, st.Cost), m = more.find(x => x.kind === 'mana'), i = m && st.ReduceColor ? m.syms.indexOf(st.ReduceColor) : -1;
    if (i >= 0) m.syms.splice(i, 1); // "costs {W} less if you paid life this way"
    if (!canPay(s, seat, more, null, sp.id) || !ask(s, { seat, kind: 'yesno', prompt: `${face.name}: ${st.Description || `zusätzlich ${st.Cost} bezahlen?`}`, default: true })) continue;
    sp.optionalPaid = true;
    parts.splice(0, parts.length, ...more);
  }
  for (const [kw, label] of extra.manual ? [] : [['Multikicker', 'Multikicker'], ['Replicate', 'Replizieren'], ['Squad', 'Trupp']]) { // 702.33c, 702.56a, 702.157a: paid any number of times
    const multi = face.keywords.find(k => k.startsWith(`${kw}:`))?.slice(kw.length + 1);
    if (!multi) continue;
    const kick = parseCost(multi), times = n => Array(n).fill(kick).flat().reduce((acc, part) => withPart(acc, part), parts);
    let max = 0;
    while (max < 20 && canPay(s, seat, times(max + 1), null, sp.id)) max++;
    const kicked = n => { const was = sp.kicked; sp.kicked = Array(n).fill(1); try { return targetsAvailable(s, runtime(s, sp), face, treeOf(sp)); } finally { sp.kicked = was; } };
    while (kw === 'Multikicker' && max && !kicked(max)) max--; // 601.2c: "another target for each time it was kicked" (Comet Storm)
    const n = max ? ask(s, { seat, kind: 'number', prompt: `${label} ${multi}: wie oft bezahlen?`, min: 0, max, default: max }) : 0;
    if (!n) continue;
    if (kw === 'Replicate') sp.replicated = n; else if (kw === 'Squad') sp.squad = n; else sp.kicked = Array(n).fill(1);
    parts.splice(0, parts.length, ...times(n));
  }
  if (!extra.manual && face.keywords.includes('Gift') && opponents(s, seat).length) { // 702.174a: "you may choose an opponent" as an additional cost
    const opps = opponents(s, seat), what = svarParams(face.svars.GiftAbility || '')?.GiftDescription || 'ein Geschenk';
    const [i] = ask(s, { seat, kind: 'mode', prompt: `Geschenk versprechen (${what})?`, options: [{ i: 0, label: 'Nein' }, ...opps.map((o, j) => ({ i: j + 1, label: s.players[o].name }))], min: 1, max: 1, default: [0] });
    if (i) sp.promised = opps[i - 1]; // 702.174k
  }
  const splice = extra.manual ? [] : s.players[seat].hand.flatMap(id => { // 702.47a: splice onto Arcane (or onto instant or sorcery)
    const f = def(s.objs[id].def).faces[0], [, types, cost] = f.keywords.find(k => k.startsWith('Splice:'))?.split(':') || [], ab = spellAbs(f)[0];
    return cost && ab && types.split(',').some(t => face.types.includes(t) || face.subtypes.includes(t)) ? [{ id, cost, def: s.objs[id].def, ab }] : [];
  });
  if (splice.length) {
    const fits = v => canPay(s, seat, v.reduce((c, id) => withCost(c, splice.find(x => x.id === id).cost), parts), null, sp.id);
    const pick = ask(s, { seat, kind: 'choose', prompt: 'Spleißen: Karten aus der Hand offenlegen und ihre Spleißkosten bezahlen', options: splice.map(x => x.id), min: 0, max: splice.length, default: [],
      validate: v => (fits(v) ? null : 'Diese Spleißkosten sind nicht bezahlbar') });
    for (const id of pick) { const x = splice.find(y => y.id === id); parts.splice(0, parts.length, ...withCost(parts, x.cost)); (sp.spliced ||= []).push({ def: x.def, ab: x.ab, targets: {} }); }
    if (pick.length) log(s, `${s.players[seat].name} spleißt ${pick.map(id => ch(s, s.objs[id]).name).join(', ')}`); // 702.47c: the cards stay in hand
  }
  // 702.102a: fuse: cast both halves of a split card from hand, paying both costs. shortcut: only offered while casting the left half
  // (it resolves first, 702.102d), and the spell keeps the left half's characteristics (702.102c)
  const right = !extra.manual && from === 'hand' && !opt.face && def(sp.def).mode === 'Split' && face.keywords.includes('Fuse') ? def(sp.def).faces[1] : null;
  if (right && canPay(s, seat, withCost(parts, right.cost.join(' ') || '0'), null, sp.id)
    && ask(s, { seat, kind: 'yesno', prompt: `Fusionieren: auch ${right.name} wirken (${right.cost.map(x => `{${x}}`).join('')})?`, default: false })) {
    parts.splice(0, parts.length, ...withCost(parts, right.cost.join(' ') || '0'));
    (sp.spliced ||= []).push({ def: sp.def, face: 1, ab: spellAbs(right)[0], targets: {} });
    sp.fused = true;
  }
  const aac = extra.manual ? null : altAdditional(face)?.filter(c => canPay(s, seat, withCost(parts, c), null, sp.id));
  if (aac?.length) { // 601.2b: choose which additional cost to pay
    const pick = aac.length > 1 ? aac[ask(s, { seat, kind: 'mode', prompt: 'Zusätzliche Kosten wählen', options: aac.map((c, i) => ({ i, label: costLabel(c) })), min: 1, max: 1, default: [0] })[0]] : aac[0];
    parts.splice(0, parts.length, ...withCost(parts, pick));
  }
  const kws = ch(s, sp).keywords; // granted to the spell too (Chief Engineer)
  if (kws.includes('Delve')) delve(s, seat, parts);
  if (kws.includes('Convoke')) convoke(s, seat, parts, sp.id);
  if (kws.includes('Improvise')) convoke(s, seat, parts, sp.id, 'Artifact');
  log(s, `${s.players[seat].name} wirkt ${face.name || 'eine verdeckte Kreatur'}${sp.manual ? ' (von Hand)' : ''}`);
  if (sp.manual) announceManual(s, seat, sp, parts, null);
  else announce(s, seat, sp, face, parts); // 601.2b–h
  forgetOnCast(s, sp.id);
  if (from === 'command') s.cards[card].tax++; // 903.8
  s.players[seat].spells = (s.players[seat].spells || 0) + 1;
  s.players[seat].spellsGame = (s.players[seat].spellsGame || 0) + 1; // Count$YouCastThisGame (Once Upon a Time)
  (thisTurn(s).cast ||= []).push(sp.id); // "spells cast this turn" (read via LKI)
  const nth = thisTurn(s).cast.filter(id => (s.objs[id] ?? s.lki[id])?.ctrl === seat).length;
  s.events.push({ type: 'SpellCast', card: sp.id, player: seat, from, nth }); // 601.2i
  s.turn.passes = 0; // 117.3c
}

/** 601.2b modes and X, 601.2c targets, 601.2f–h costs; for spells and activated abilities alike (602.2b). */
/** 107.3, 601.2b: the value of X, among those with legal targets. */
function chooseX(s, seat, so, face, parts, src) {
  const tree = treeOf(so), cap = tree[0]?.p?.XMax, max = Math.min(xMax(s, seat, parts, src, so.ability ? null : so.id), cap ? amount(s, runtime(s, so), cap) : Infinity); // "X can't be greater than …"
  const fits = x => !tree.some(n => xTargets(n.p)) || targetsAvailable(s, runtime(s, { ...so, x }), face, tree);
  const min = parts.find(x => x.kind === 'XMin')?.n ?? +(tree[0]?.p?.XMin ?? 0), xs = Array.from({ length: max + 1 }, (_, i) => i).filter(x => x >= min && fits(x));
  if (!xs.length) throw new Illegal('Für kein X gibt es ein gültiges Ziel.');
  return ask(s, { seat, kind: 'number', prompt: 'X wählen', min, max, default: manaOf(parts).includes('X') ? xs.at(-1) : xs[0],
    validate: x => (fits(x) ? null : 'Für dieses X gibt es kein gültiges Ziel') });
}
function announce(s, seat, so, face, parts, src = null, adjust = null) {
  const root = so.ab ? paramsOf(face, so.ab) : null;
  if (root?.AnnounceType) { // 601.2b: "choose a creature type" / "an opponent" as it is cast or activated, before targets (Aphetto Dredging, Bargaining Table)
    const cs = ((so.ability ? s.objs[so.src] : so).chosen ||= {});
    if (root.AnnounceType === 'CreatureType') {
      const opts = creatureTypes(), mine = s.players[seat].graveyard.flatMap(id => ch(s, s.objs[id]).types.includes('Creature') ? ch(s, s.objs[id]).subtypes : []);
      const best = opts.reduce((b, t, i) => (mine.filter(x => x === t).length > mine.filter(x => x === opts[b]).length ? i : b), 0); // the most common type among your graveyard's creatures
      cs.type = opts[ask(s, { seat, kind: 'mode', prompt: 'Kreaturtyp ansagen', options: opts.map((label, i) => ({ i, label })), min: 1, max: 1, default: [best] })[0]];
    } else if (root.AnnounceType === 'Opponent') {
      const opts = opponents(s, seat).map(playerRef), most = [...opts].sort((a, b) => s.players[seatOf(b)].hand.length - s.players[seatOf(a)].hand.length);
      if (opts.length) cs.player = ask(s, { seat, kind: 'choose', prompt: 'Gegner ansagen', options: opts, min: 1, max: 1, default: most.slice(0, 1) })[0];
    } else throw new Error(`AnnounceType$ ${root.AnnounceType} nicht unterstützt`);
  }
  let asked = false; const askX = () => { if (!asked && hasX(parts)) so.x = chooseX(s, seat, so, face, parts, src); asked = true; };
  if (root?.Announce === 'X') askX(); // "Choose X": X is announced before the modes (601.2b)
  const altSt = !so.ability && /^S\d+$/.test(so.alt || '') ? face.statics[+so.alt.slice(1)] : null;
  if (altSt?.Announce === 'X') { // the Shoals: "exile a red card with mana value X from your hand rather than pay this spell's mana cost" (X: that card's mana value)
    const part = parts.find(p => p.valid?.includes('cmcEQX'));
    const vals = part ? [...new Set(costChoices(s, seat, { ...part, valid: part.valid.replace('+cmcEQX', '') }, so.id).map(id => ch(s, s.objs[id]).cmc))] : [];
    if (!vals.length) throw new Illegal('Keine passende Karte zum Verbannen.');
    so.x = ask(s, { seat, kind: 'number', prompt: `${face.name}: X wählen (Manawert der verbannten Karte)`, min: Math.min(...vals), max: Math.max(...vals), default: Math.max(...vals), validate: x => (vals.includes(x) ? null : 'Keine Karte mit diesem Manawert') });
    parts = parts.map(p => (p === part ? { ...p, valid: p.valid.replace('cmcEQX', `cmcEQ${so.x}`) } : p));
  }
  if (root && apiOf(root) === 'Charm') { // 700.2
    const choices = root.Choices.split(','), sa0 = runtime(s, so);
    const n = amount(s, sa0, root.CharmNum ?? 1), min = root.MinCharmNum != null ? amount(s, sa0, root.MinCharmNum) : n;
    const used = usedModes(s, src ?? so.id, root);
    const opts = choices.map((c, i) => ({ i, label: paramsOf(face, c)?.SpellDescription || c })).filter(o => !used.includes(choices[o.i]) && targetsAvailable(s, sa0, face, nodes(face, choices[o.i]))); // 601.2c
    if (opts.length < (root.CanRepeatModes === 'True' ? Math.min(1, min) : min)) throw new Illegal('Kein Modus hat gültige Ziele.');
    const entwine = face.keywords.find(k => k.startsWith('Entwine:'))?.slice(8); // 702.42a: all modes, for an additional cost
    if (entwine && !so.ability && opts.length === choices.length && canPay(s, seat, withCost(parts, entwine), src, so.id)
      && ask(s, { seat, kind: 'yesno', prompt: `Kombinieren (${costLabel(entwine)}): alle Modi wählen?`, default: false })) { so.modes = [...choices]; so.entwined = true; parts = withCost(parts, entwine); }
    else {
      const esc = so.ability ? null : face.keywords.find(k => k.startsWith('Escalate:'))?.slice(9); // 702.120a: the cost again for each mode beyond the first
      const modeCost = i => paramsOf(face, choices[i])?.ModeCost; // 702.172a spree: each chosen mode adds its own cost
      const costly = !!esc || opts.some(o => modeCost(o.i)), max = Math.min(n, opts.length);
      const total = v => { let c = parts; for (let i = 1; i < v.length; i++) c = withCost(c, esc); for (const i of v) if (modeCost(i)) c = withCost(c, modeCost(i)); return c; };
      const fit = [];
      for (const o of opts) if (fit.length < max && (!costly || canPay(s, seat, total([...fit, o.i]), src, so.id))) fit.push(o.i); // as many modes as can be paid, in order
      if (costly && fit.length < min) throw new Illegal('Keine bezahlbare Kombination von Modi.');
      if (root.Pawprint) { // 700.2i: modes worth up to N pawprints; the same mode more than once (700.2d)
        const paw = i => +(paramsOf(face, choices[i])?.Pawprint || 1);
        let left = amount(s, sa0, root.Pawprint);
        so.modes = [];
        for (let fit; left > 0 && (fit = opts.filter(o => paw(o.i) <= left)).length;) {
          const [i] = ask(s, { seat, kind: 'mode', prompt: `Modus wählen (noch ${left} 🐾)`, options: fit.map(o => ({ ...o, label: `${'🐾'.repeat(paw(o.i))} ${o.label}` })), min: 0, max: 1, default: [fit[0].i] });
          if (i == null) break;
          so.modes.push(choices[i]); left -= paw(i);
        }
        so.modes.sort((a, b) => choices.indexOf(a) - choices.indexOf(b)); // 608.2c: in the order written
      }
      else if (root.CanRepeatModes === 'True' && !costly) so.modes = repeatModes(s, seat, 'Modus wählen', opts, n).map(i => choices[i]); // 700.2d
      else if (root.Chooser === 'Opponent') { // "an opponent chooses one": you pick which opponent (shortcut: no costs per mode with it)
        const opps = opponents(s, seat).map(playerRef), [who] = opps.length > 1 ? ask(s, { seat, kind: 'choose', prompt: 'Welcher Gegner wählt den Modus?', options: opps, min: 1, max: 1, default: opps.slice(0, 1) }) : opps;
        so.choosingPlayer = seatOf(who);
        so.modes = ask(s, { seat: so.choosingPlayer, kind: 'mode', prompt: `${face.name}: Modus wählen`, options: opts, min, max, default: fit }).map(i => choices[i]);
      }
      else so.modes = ask(s, { seat, kind: 'mode', prompt: 'Modus wählen', options: opts.map(o => (modeCost(o.i) ? { ...o, label: `+${costLabel(modeCost(o.i))}: ${o.label}` } : o)), min, max, default: fit,
        ...(costly && { validate: v => (canPay(s, seat, total(v), src, so.id) ? null : 'Diese Modi sind nicht bezahlbar') }) }).map(i => choices[i]);
      if (costly) parts = total(so.modes.map(c => choices.indexOf(c)));
    }
    noteModes(s, src ?? so.id, root, so.modes, seat);
  }
  if (!so.ability && root?.Announce && root.Announce !== 'X') { // 601.2b: "you may pay … any number of times", "exile any number of white cards": how many, before X
    const o = s.objs[so.id], total = () => withExtraCosts(s, seat, so.id, reduceGeneric(parts, relativeReduction(s, seat, so.id, [])), root);
    for (const name of root.Announce.split(',')) {
      const fits = n => { o.announced = { ...o.announced, [name]: String(n) }; try { return canPay(s, seat, total(), src, so.id); } catch { return false; } };
      let max = 0; while (max < 20 && fits(max + 1)) max++;
      const n = ask(s, { seat, kind: 'number', prompt: `${face.name}: ${root.AnnounceTitle ? `wie viele? (${root.AnnounceTitle})` : 'wie oft die Zusatzkosten bezahlen?'}`, min: 0, max, default: 0 });
      o.announced = { ...o.announced, [name]: String(n) };
    }
  }
  askX();
  const sa = runtime(s, so), strive = so.ability ? null : face.keywords.find(k => k.startsWith('Strive:'))?.slice(7); // 207.2c strive: more for each target beyond the first
  const nm = so.name || face.name;
  sa.about = { src: src ?? so.id, text: `${nm}: ${(so.ab && paramsOf(face, so.ab)?.SpellDescription) || face.text || ''}`.replace(/CARDNAME|NICKNAME/g, nm) }; // shown while choosing targets
  const striven = ts => { let c = parts; for (let i = 1; i < new Set(ts.map(String)).size; i++) c = withCost(c, strive); return c; };
  const paid = new Map(), once = (c, f) => { const k = JSON.stringify(c); if (!paid.has(k)) paid.set(k, f(c)); return paid.get(k); }; // the cost rarely depends on the target: one check per distinct cost (Fuzz 130: minutes per target choice on a large board)
  const fits = adjust ? (ts => once(readOnly(s, () => adjust(ts)), c => canPay(s, seat, c, src))) : strive ? (ts => once(striven(ts), c => canPay(s, seat, c, src, so.id))) : null;
  if (so.alt !== 'Overload') chooseTargets(s, sa, treeOf(so), seat, fits); // 601.2c; 702.96a: overload has no targets
  for (const sc of so.spliced || []) { const one = { ...so, def: sc.def, face: sc.face || 0, ab: sc.ab, modes: undefined, targets: {} }, sa2 = runtime(s, one); chooseTargets(s, sa2, treeOf(one), seat); sc.targets = sa2.targets; } // 702.47b
  if (strive) parts = striven(Object.values(sa.targets).flat());
  so.targets = sa.targets;
  so.divided = sa.divided;
  crime(s, seat, Object.values(so.targets).flat());
  if (adjust) parts = adjust(Object.values(so.targets).flat()); // 601.2f: reductions that depend on the targets
  else if (!so.ability) { // 601.2f: X's value is part of the total cost the reduction applies to
    const r = relativeReduction(s, seat, so.id, Object.values(so.targets).flat());
    parts = reduceGeneric(r > 0 && so.x ? parts.map(p => (p.kind === 'mana' ? { ...p, syms: p.syms.map(y => (y === 'X' ? String(so.x) : y)) } : p)) : parts, r);
  }
  for (const c of extraCosts(s, seat, so.ability ? src : so.id, { spell: !so.ability, params: root ?? {}, targets: Object.values(so.targets).flat() })) parts = withCost(parts, c); // 601.2f
  if (so.ability && root?.TapCreaturesForMana === 'True') { parts = parts.map(p => (p.kind === 'mana' ? { ...p } : p)); convoke(s, seat, parts, null); } // "for each mana in this ability's activation cost, you may tap an untapped creature you control rather than pay that mana" (Heirloom Epic)
  payCost(s, seat, parts, { src, x: so.x, label: face.name, sa, spell: so.ability ? null : so.id, craft: root?.Craft === 'True', cycling: root?.Cycling === 'True' });
  if (sa.sacrificed) so.sacrificed = sa.sacrificed;
  if (sa.rolled != null) so.x = sa.rolled;
  if (sa.counterPut) so.counterPut = sa.counterPut;
  if (sa.costMana) so.costMana = sa.costMana;
  if (sa.manaFrom && so.ability) so.manaFrom = sa.manaFrom;
  if (sa.discarded) so.discarded = sa.discarded;
  if (sa.exiled) so.exiled = sa.exiled;
  if (sa.tapped) so.tapped = sa.tapped;
  if (sa.returned) so.returned = sa.returned;
  if (sa.collected) so.collected = sa.collected;
  if (sa.revealed) so.revealed = sa.revealed;
  if (sa.costCounters) so.costCounters = sa.costCounters;
}

/** 601.2f: the cost minus n generic mana (never below zero). */
function reduceGeneric(parts, n) {
  if (n < 0) { // 601.2f: cost increases (applied before reductions; costReduction already netted them)
    const m = parts.find(p => p.kind === 'mana');
    return m ? parts.map(p => (p === m ? { ...p, syms: [...p.syms, String(-n)] } : p)) : [{ kind: 'mana', syms: [String(-n)] }, ...parts];
  }
  if (!(n > 0)) return parts;
  return parts.map(p => {
    if (p.kind !== 'mana') return p;
    const syms = [];
    for (const sym of p.syms) {
      if (!/^\d+$/.test(sym) || !n) { syms.push(sym); continue; }
      const k = Math.min(n, +sym);
      n -= k;
      if (+sym > k) syms.push(String(+sym - k));
    }
    return { ...p, syms };
  });
}

/** 702.66a delve: exile cards from your graveyard; each pays for {1} (chosen while paying, 601.2g). */
function delve(s, seat, parts) {
  const m = parts.find(p => p.kind === 'mana'), generic = (m?.syms || []).filter(x => /^\d+$/.test(x)).reduce((a, b) => a + +b, 0);
  const gy = s.players[seat].graveyard, max = Math.min(generic, gy.length);
  if (!max) return;
  const pick = ask(s, { seat, kind: 'choose', prompt: `Delve: bis zu ${max} Karten aus dem Friedhof ins Exil (je {1})`, options: [...gy], min: 0, max, default: gy.slice(0, max) });
  for (const id of pick) move(s, id, 'exile');
  m.syms = reduceGeneric([m], pick.length)[0].syms;
}

/** 702.51a convoke: untapped creatures you control, each tapped pays {1} or one mana of its color. 702.126a improvise: untapped artifacts, each pays {1}. */
/** Optional additional costs from statics (Mode$ OptionalCost): the spell's own, and those of permanents for spells like it. */
const optionalCosts = (s, seat, sp, face) => [...face.statics.filter(st => st.Mode === 'OptionalCost' && st.ValidCard === 'Card.Self'),
  ...readOnly(s, () => activeStatics(s, 'OptionalCost').filter(({ st, sa }) => st.ValidCard !== 'Card.Self' && sa.ctrl === seat && valid(s, sp.id, st.ValidCard, sa)).map(x => x.st))];
support(...['', '.ValidCard', '.ValidSA', '.Cost', '.Activator', '.ReduceColor'].map(k => `static:OptionalCost${k}`));
/** 702.48a: what an offering spell may sacrifice ("Offering:Goblin", "Offering:Artifact"). */
const offerings = (s, seat, face) => { const type = face.keywords.find(k => k.startsWith('Offering:'))?.slice(9) || 'Creature'; return s.battlefield.filter(id => s.objs[id].ctrl === seat && valid(s, id, `Permanent.${type}`, { ctrl: seat, svars: {} }) && canSacrifice(s, id)); };
const biggest = (s, ids) => ids.reduce((a, b) => (ch(s, s.objs[b]).cmc > ch(s, s.objs[a]).cmc ? b : a));
/** A cost minus a mana cost (702.48a): a colored symbol it lacks reduces the generic part instead (118.7c). */
function minusCost(parts, off) {
  return parts.map(p => {
    if (p.kind !== 'mana') return p;
    let syms = [...p.syms], generic = 0;
    for (const c of off || []) {
      if (/^\d+$/.test(c)) { generic += +c; continue; }
      const i = syms.findIndex(x => x === c || x.split('/').some(y => c.split('/').includes(y)));
      if (i >= 0) syms.splice(i, 1); else generic++;
    }
    return reduceGeneric([{ ...p, syms }], generic)[0];
  });
}
/** 702.119a: what an emerge spell may sacrifice (a creature; "Emerge:cost:Artifact" for the artifact variant). */
const emergeFodder = (s, seat, face) => { const type = face.keywords.find(k => k.startsWith('Emerge:'))?.split(':')[2] || 'Creature'; return s.battlefield.filter(id => s.objs[id].ctrl === seat && is(ch(s, s.objs[id]), type) && canSacrifice(s, id)); };
/** The emerge sacrifice with the highest mana value that still leaves the cost payable (a mana creature can't tap for it once sacrificed). */
const emergeChoice = (s, seat, face, parts, spell) => emergeFodder(s, seat, face).sort((a, b) => ch(s, s.objs[b]).cmc - ch(s, s.objs[a]).cmc)
  .find(id => canPay(s, seat, reduceGeneric(parts, ch(s, s.objs[id]).cmc), null, spell, [id])) ?? null;
/** 119.4: "whenever you pay life" (Font of Agonies): triggers.js PayLife */
const paidLife = (s, seat, n) => { if (n > 0) s.events.push({ type: 'PayLife', player: seat, amount: n }); };
/** "Spend only black mana on X" (XColor$, Crypt Rats): the color X must be paid with, kept on the mana part. */
const X_COLOR = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
const xColored = (parts, c) => (c ? parts.map(p => (p.kind === 'mana' ? { ...p, xColor: X_COLOR[c] || c } : p)) : parts);
const xColorOf = parts => parts.find(p => p.kind === 'mana')?.xColor ?? null;
support('api:*.XColor');
const convokers = (s, seat, type = 'Creature') => s.battlefield.filter(id => { const o = s.objs[id]; return o.ctrl === seat && !o.tapped && is(ch(s, o), type); });
function convoke(s, seat, parts, spell, type = 'Creature') {
  const m = parts.find(p => p.kind === 'mana'), crs = convokers(s, seat, type);
  if (!m || !crs.length) return;
  const rest = ids => { // the mana symbols left after the creatures paid; null if one of them pays nothing
    const syms = [...m.syms];
    for (const id of ids) {
      const cols = type === 'Creature' ? ch(s, s.objs[id]).colors : [], i = syms.findIndex(x => !/^\d+$/.test(x) && x !== 'X' && x.split('/').some(c => cols.includes(c)));
      const g = syms.findIndex(x => /^\d+$/.test(x) && +x > 0);
      if (i >= 0) syms.splice(i, 1); else if (g >= 0) syms[g] = String(+syms[g] - 1); else return null;
    }
    return syms.filter(x => x !== '0');
  };
  const payableWith = ids => { // check with those creatures tapped
    const r = rest(ids);
    if (!r) return false;
    ids.forEach(id => { s.objs[id].tapped = true; });
    try { return canPay(s, seat, [{ ...m, syms: r }, ...parts.filter(p => p !== m)], null, spell); } finally { ids.forEach(id => { s.objs[id].tapped = false; }); }
  };
  const order = [...crs.filter(id => !manaAbilities(s, s.objs[id]).length), ...crs.filter(id => manaAbilities(s, s.objs[id]).length)];
  let k = 0;
  while (k < order.length && !payableWith(order.slice(0, k))) k++;
  const pick = ask(s, { seat, kind: 'choose', prompt: type === 'Creature' ? 'Einberufen: Kreaturen tappen (je {1} oder ein Mana ihrer Farbe)' : 'Improvisieren: Artefakte tappen (je {1})', options: crs, min: 0, max: crs.length, default: order.slice(0, k),
    validate: v => (rest(v) ? null : 'Eine dieser Kreaturen bezahlt nichts mehr') });
  for (const id of pick) tap(s, id);
  if (type === 'Creature' && s.objs[spell]) s.objs[spell].convoked = pick; // "each creature that convoked it"
  m.syms = rest(pick);
}

const isManaAbility = p => ['Mana', 'ManaReflected'].includes(p.AB) && !p.ValidTgts; // 605.1a
/**
 * Activated abilities of a permanent (or card in another zone): [{ab, params, cost, mana?}]. Mana abilities only if their cost
 * is not one automatic payment can use (Phyrexian Altar, Lion's Eye Diamond, Spirit Guides): those are activated here (mana: true).
 */
export function activatedAbilities(s, o) {
  const c = ch(s, o);
  if (c.noAbilities) return []; // 613.1f
  if (o.effect) return (o.done ? [] : o.abilities || []).map(k => ({ ab: k, params: paramsOf(c.face, k) })).filter(x => x.params) // an effect's own abilities (Forge Effect Abilities$)
    .map(x => ({ ...x, params: { ...x.params, AB: x.params.AB || x.params.ST }, cost: parseCost(x.params.Cost || '') })); // shortcut: ST$ (no stack in Forge) uses the stack here, upgrade when a card's timing depends on it
  return [...c.face.abilities.map((p, i) => ({ ab: `A${i}`, params: p.ST && !p.AB ? { ...p, AB: p.ST } : p })), // A:ST$ as above (Circling Vultures)
    ...kwActivated(c.keywords, o.zone),
    ...(c.grantedAbilities || []).map(g => ({ ab: g.key, params: g.params, svars: g.svars, host: g.src }))] // 613.1f: svars of the granting card
    .filter(x => !(c.removedAbilities || []).includes(x.ab)) // "loses this ability" (Licids)
    .filter(x => x.params.AB && (x.params.ActivationZone || (x.params.Forecast ? 'Hand' : 'Battlefield')).toLowerCase() === o.zone) // 702.57a: forecast from the hand
    .map(x => ({ ...x, cost: xColored(onlyChosenColor(parseCost(x.params.Cost || ''), x.params.ManaRestriction, o), x.params.XColor) }))
    .filter(x => !isManaAbility(x.params) || !simpleCost(x.cost) || o.zone !== 'battlefield' || /CantPayGenericCosts/.test(x.params.RestrictValid || '')) // Jegantha: automatic payment leaves it out (mana.js)
    .map(x => (isManaAbility(x.params) ? { ...x, mana: true } : x));
}
/** "Spend only mana of the chosen color to activate this ability": its generic mana becomes that color's (Throne of Eldraine). */
// shortcut: cost reductions then no longer apply to that part, upgrade when a card reduces such a cost
const onlyChosenColor = (cost, r, o) => (r === 'ChosenColor' && o.chosen?.color
  ? cost.map(p => (p.kind === 'mana' ? { ...p, syms: p.syms.flatMap(x => (/^\d+$/.test(x) ? Array(+x).fill(o.chosen.color) : [x])) } : p)) : cost);
support('api:*.ManaRestriction');
/** The face an ability's tree is read from: a granted ability's svars come along. */
const abilityFace = (c, x) => (x.svars ? { ...c.face, svars: { ...c.face.svars, ...x.svars } } : c.face);

/** 606.3: loyalty abilities of a permanent once each turn; NumLoyaltyAct statics: "twice" (Twice$) or Additional$ more times. */
function loyaltyLimit(s, o) {
  const sts = activeStatics(s, 'NumLoyaltyAct').filter(({ st, sa }) => valid(s, o.id, st.ValidCard || 'Card.Self', sa));
  return (sts.some(({ st }) => st.Twice === 'True') ? 2 : 1) + sts.reduce((n, { st }) => n + (+st.Additional || 0), 0);
}
function activatable(s, seat, o, x) {
  const p = x.params;
  if (p.Activator ? !((o.zone === 'battlefield' || o.effect) && valid(s, playerRef(seat), p.Activator.replace(/\.$/, ''), { ctrl: o.ctrl, src: o.id, svars: {}, remembered: o.remembered || [] })) // 602.2: "any player may activate this ability"
    : o.zone === 'battlefield' ? o.ctrl !== seat : o.owner !== seat) return false;
  if (cantActivate(s, seat, o.id, p) || splitSecond(s)) return false; // 602.5, 702.61a
  if ((p.SorcerySpeed || p.Planeswalker) && !sorceryTime(s, seat)) return false; // 602.5d, 606.3
  if (p.Planeswalker && (o.activated || 0) >= loyaltyLimit(s, o)) return false; // 606.3
  if (p.ActivationLimit && (o.turnAb?.[x.ab] || 0) >= +p.ActivationLimit) return false; // per ability (602.5b: it stays with the object)
  if (p.GameActivationLimit && (o.once?.[x.ab] || 0) >= +p.GameActivationLimit) return false; // "activate only once" (for this object's life)
  if (p.Forecast && (s.turn.active !== seat || s.turn.step !== 'upkeep' || thisTurn(s).activated.some(a => a.src === o.id && a.forecast))) return false; // 702.57b: only during your upkeep and only once each turn
  if (p.PlayerTurn && s.turn.active !== seat) return false;
  if (p.OpponentTurn === 'True' && s.turn.active === seat) return false; // "activate only during an opponent's turn"
  if (p.ActivationGameTypes && !p.ActivationGameTypes.split(',').includes('Commander')) return false; // this app only plays Commander (903)
  if (p.ActivationPhases && !inPhases(s.turn.step, p.ActivationPhases)) return false; // "activate only during combat"
  if (p.ActivationFirstCombat && (thisTurn(s).combats || 0) > 1) return false; // "… before the first combat damage step": not in a later combat
  if ((p.PowerUp || p.Exhaust) && (o.once?.[x.ab] || 0) >= (p.PowerUp ? activationLimit(s, seat, o, 'PowerUp') : 1)) return false; // 702.193a, 702.177a: only once
  if (p.Boast && (!(thisTurn(s).attacked || []).some(([id]) => id === o.id) || (o.boasted || 0) >= activationLimit(s, seat, o, 'Boast'))) return false; // 702.142a: attacked this turn, once each turn
  if (p.ClassLevelUp && (o.classLevel || 1) !== +p.ClassLevelUp - 1) return false; // 717.2a
  const sa = { ...runtime(s, { def: o.def, face: o.face, ab: x.ab, ctrl: seat, src: o.id, ability: true, extraSvars: x.svars }) };
  const tapFor = parts => (x.params.TapCreaturesForMana ? reduceGeneric(parts, convokers(s, seat).length) : parts); // Heirloom Epic: creatures may pay its mana
  const cost = tapFor(abilityCost(s, seat, o, x)), face = abilityFace(ch(s, o), x);
  if (!canPay(s, seat, cost, o.id)) return false;
  if (!canPay(s, seat, tapFor(abilityCost(s, seat, o, x, [])), o.id)) { // payable only with a reduction for some targets (Ghostfire Blade: colorless creatures; Fuzz 96)
    const tp = nodes(face, x.ab).find(n => n.p.ValidTgts)?.p;
    if (!tp || !targetOptions(s, sa, tp).some(t => canPay(s, seat, abilityCost(s, seat, o, x, [t]), o.id))) return false;
  }
  return targetsAvailable(s, sa, face, nodes(face, x.ab), hasX(cost) ? xMax(s, seat, cost, o.id) : null)
    && conditionsHold(s, sa, restriction(p)); // 602.5b: "activate only if …"
}

/** 602.2 */
/** 602.2b, 601.2f: generic mana an ability costs less (statics, and its own ReduceCost$ "costs {1} less for each …"). */
const abilityReduction = (s, seat, o, x, targets = null) => { const own = k => amount(s, Object.assign(runtime(s, { def: o.def, face: o.face, ab: x.ab, ctrl: seat, src: o.id, ability: true, extraSvars: x.svars }), targets && { targets: { all: targets } }), x.params[k]);
  return costReduction(s, seat, o.id, { spell: false, params: x.params, targets }) + (x.params.ReduceCost && !x.params.ReduceAmount ? own('ReduceCost') : 0) - (x.params.RaiseCost ? Math.max(0, own('RaiseCost')) : 0); }; // RaiseCost$: "costs {1} more to activate for each card in your hand" (Loreseeker's Stone) // targets: "if both targets are creatures you control" (Wayta)

const abilityCost = (s, seat, o, x, targets = null) => lifeFor(s, seat, powerUp(s, o, x, reduceSyms(reduceGeneric(x.cost, abilityReduction(s, seat, o, x, targets)), x.params.ReduceAmount && amount(s, runtime(s, { def: o.def, face: o.face, ab: x.ab, ctrl: seat, src: o.id, ability: true, extraSvars: x.svars }), x.params.ReduceAmount) > 0 ? parseCost(x.params.ReduceCost) : [])));
/** "This ability costs {1}{U} less to activate if …" (Flying Drone; Forge ReduceCost$ <mana> with ReduceAmount$ 0/1): those symbols off the cost, generic first. */
function reduceSyms(parts, less) {
  const syms = less.filter(p => p.kind === 'mana').flatMap(p => p.syms);
  if (!syms.length) return parts;
  parts = reduceGeneric(parts, syms.filter(x => /^\d+$/.test(x)).reduce((n, x) => n + +x, 0));
  const colored = syms.filter(x => !/^\d+$/.test(x));
  return parts.map(p => { if (p.kind !== 'mana') return p; const left = [...p.syms]; for (const c of colored) { const i = left.indexOf(c); if (i >= 0) left.splice(i, 1); } return { ...p, syms: left }; });
}
/** "For each {B} in a cost, you may pay 2 life rather than pay that mana" (K'rrik): those symbols become Phyrexian (107.4f). */
// shortcut: paid with mana while there is some (as Phyrexian symbols are), not by choice, upgrade when the auto-payment asks about Phyrexian mana
function lifeFor(s, seat, parts) {
  const colors = playerKeywords(s, seat).filter(k => k.startsWith('PayLifeInsteadOf:')).map(k => k.split(':')[1]);
  return colors.length ? parts.map(p => (p.kind === 'mana' ? { ...p, syms: p.syms.map(x => (colors.includes(x) ? `${x}/P` : x)) } : p)) : parts;
}
support('kw:PayLifeInsteadOf', 'kw:MayFlashSac', 'kw:MayFlashCost', 'kw:Phasing', 'api:*.Pawprint');

/** 702.193a, b: a power-up ability costs less by the permanent's mana cost the turn it entered: each colored symbol pays the same symbol, the rest generic mana (118.7). */
function powerUp(s, o, x, parts) {
  const m = x.params.PowerUp && o.entered?.[0] === s.turn.n && parts.find(p => p.kind === 'mana');
  if (!m) return parts;
  const syms = [...m.syms];
  let generic = 0;
  // shortcut: a colored symbol doesn't pay a hybrid one ({R} for {R/G}), it reduces generic mana instead; rare on power-up costs
  for (const sym of def(o.def).faces[o.face]?.cost || []) { const i = /^\d+$/.test(sym) ? -1 : syms.indexOf(sym); if (i >= 0) syms.splice(i, 1); else generic += /^\d+$/.test(sym) ? +sym : 1; }
  return reduceGeneric(parts.map(p => (p === m ? { ...p, syms } : p)), generic);
}

const altCosts = (s, seat, x) => [...(x.params.Equip ? equipAltCosts(s, seat) : []), ...(x.params.AlternateCost ? [x.params.AlternateCost] : [])];

function activate(s, seat, a) {
  const o = s.objs[a.id];
  let x = o && activatedAbilities(s, o).find(y => y.ab === a.ab);
  if (x && a.alt != null) { // 118.9: an alternative cost for an equip ability (Bruenor Battlehammer), "{3},{T} or {U},{T}" (Crystal Shard)
    if (!altCosts(s, seat, x).includes(a.alt)) throw new Illegal('Diese alternativen Kosten gibt es nicht.');
    x = { ...x, cost: parseCost(a.alt) };
  }
  if (!x || !(a.manual ? manualActivatable(s, seat, o, x) : activatable(s, seat, o, x))) throw new Illegal('Diese Fähigkeit kann jetzt nicht aktiviert werden.');
  if (x.mana) return activateMana(s, seat, o, x);
  const c = ch(s, o);
  const ab = { ability: true, src: o.id, def: o.def, face: o.face, ab: x.ab, ctrl: seat, owner: seat, zone: 'stack', targets: {}, x: 0, name: c.name, card: null,
    ...(x.svars && { extraSvars: x.svars }), ...(x.host != null && { host: x.host }), ...(o.remembered && { remembered: [...o.remembered] }) };
  const props = [['Loyalty', x.params.Planeswalker], ...['Exhaust', 'PowerUp', 'Ninjutsu', 'Outlast', 'Boast', 'Cycling', 'Eternalize', 'Embalm'].map(k => [k, x.params[k]]), ['hasTapCost', x.cost.some(c => c.kind === 'T')]].filter(([, on]) => on).map(([k]) => k);
  const so = { id: s.nextId++, ts: s.ts++, ...ab, ...(props.length && { props }) }; // props: "Activated.Loyalty", "…hasTapCost" (valid() in eval.js)
  s.objs[so.id] = so;
  s.stack.push(so.id); // 602.2a
  o.activated = (o.activated || 0) + 1;
  (o.turnAb ||= {})[x.ab] = (o.turnAb[x.ab] || 0) + 1;
  if (x.params.PowerUp || x.params.Exhaust || x.params.GameActivationLimit) (o.once ||= {})[x.ab] = (o.once[x.ab] || 0) + 1;
  if (x.params.Boast) o.boasted = (o.boasted || 0) + 1;
  thisTurn(s).activated.push({ seat, src: o.id, equip: !!x.params.Equip, cycling: !!x.params.Cycling, loyalty: !!x.params.Planeswalker, zone: o.zone, ...(x.params.Forecast && { forecast: true }) });
  log(s, `${s.players[seat].name} aktiviert ${c.name}${a.manual ? ' (von Hand)' : ''}`);
  if (a.manual) { so.manual = true; announceManual(s, seat, so, x.cost, o.id); }
  else announce(s, seat, so, abilityFace(c, x), x.cost, o.id, targets => abilityCost(s, seat, o, x, targets));
  s.events.push({ type: 'AbilityCast', source: o.id, ability: so.id, player: seat }); // 602.2e
  if (x.params.Cycling) s.events.push({ type: 'Cycled', card: o.id, player: seat }); // 702.29d
  s.turn.passes = 0;
}

// ---------------------------------------------------------------------------------------------------------------
// M8 manual fallback: a spell or ability the engine can't cast or activate is put on the stack by hand. The engine
// pays what it can (mana, {T}, life …), the player does the rest of the cost and, on resolution, the effect.

/** Script parts the engine can't run (db.js gaps) of face f: of ability ab, or (ab null) of casting the card itself. */
function gapsAt(o, f, ab) {
  const d = def(o.def), part = g => g.part.replace(/^\d+:/, '');
  return (d.gaps || []).filter(g => g.face === f && (ab ? part(g) === ab : g.part === 'card' || paramsOf(d.faces[f], part(g))?.SP));
}

/** The parts of a cost the engine pays itself (known kinds whose choices it can evaluate) and the rest. */
function splitCost(s, seat, parts, src) {
  const auto = [], rest = [];
  for (const c of parts) (c.kind === 'mana' || (COST_KINDS.includes(c.kind) && safe(() => (canPay(s, seat, [c], src), true))) ? auto : rest).push(c);
  return { auto, rest };
}

/** Can card o (face f) be cast by hand now? {face, ab, parts} or null. Only cards with gaps in casting them (or no script). */
function manualCast(s, seat, o, f) {
  const face = def(o.def).faces[f];
  if (!face || face.cost == null || face.types.includes('Land') || !(o.owner === seat && (o.zone === 'hand' || (o.zone === 'command' && s.cards[o.card]?.commander)))) return null;
  if (!gapsAt(o, f, null).length || !safe(() => timingOk(s, seat, o, face))) return null;
  const ab = spellOptions(s, o).find(x => x.type === 'cast' && x.face === f && !x.alt)?.ab ?? null;
  const parts = safe(() => spellReduction(s, seat, o.id, spellCost(s, o, face, ab, o.zone, null))) || spellCost(s, o, face, ab, o.zone, null);
  return canPay(s, seat, splitCost(s, seat, parts, null).auto, null, o.id) ? { face: f, ab: null, parts } : null;
}

function manualActivatable(s, seat, o, x) {
  if ((o.zone === 'battlefield' ? o.ctrl !== seat : o.owner !== seat) || splitSecond(s)) return false;
  if ((x.params.SorcerySpeed || x.params.Planeswalker) && !sorceryTime(s, seat)) return false; // 602.5d, 606.3
  if (x.params.Planeswalker && (o.activated || 0) >= loyaltyLimit(s, o)) return false;
  return canPay(s, seat, splitCost(s, seat, x.cost, o.id).auto, o.id);
}

/** 601.2b–h for a spell or ability put on the stack by hand: X, the costs the engine can pay; targets and the rest by hand. */
function announceManual(s, seat, so, parts, src) {
  const { auto, rest } = splitCost(s, seat, parts, src);
  if (hasX(auto)) { const max = xMax(s, seat, auto, src); so.x = ask(s, { seat, kind: 'number', prompt: 'X wählen', min: auto.find(x => x.kind === 'XMin')?.n ?? 0, max, default: max }); }
  const sa = runtime(s, so);
  payCost(s, seat, auto, { src, x: so.x, label: so.name || def(so.def).faces[so.face || 0].name, sa, spell: so.ability ? null : so.id });
  if (rest.length) manual(s, sa, { SpellDescription: `Restliche Kosten von Hand bezahlen: ${rest.map(c => c.desc || `${c.kind} ${c.n} ${c.valid}`).join(', ')}` }, rest.map(c => `cost:${c.kind}`));
}

/** 702.62a, 116.2f: suspend a card from hand (a special action): pay its suspend cost, exile it with N time counters. */
function suspendable(s, seat, o) {
  const sus = o?.zone === 'hand' && o.owner === seat && suspendOf(def(o.def).faces[0].keywords)[0];
  return sus && timingOk(s, seat, o, def(o.def).faces[0]) && canPay(s, seat, parseCost(sus.cost), null, o.id) ? sus : null;
}
function suspend(s, seat, a) {
  const o = s.objs[a.id], sus = suspendable(s, seat, o);
  if (!sus) throw new Illegal('Diese Karte kann jetzt nicht ausgesetzt werden.');
  payCost(s, seat, parseCost(sus.cost), { src: null, x: 0, label: def(o.def).name, sa: null });
  const n = move(s, o.id, 'exile');
  if (n) addCounters(s, n.id, 'TIME', sus.n);
  s.turn.passes = 0;
}

/** 709.5e: the locked doors of a Room you control that you can unlock now (a special action at sorcery timing, paying that door's mana cost). */
const doorCost = (s, o, door) => specialAction(reduceGeneric(parseCost(def(o.def).faces[door].cost?.join(' ') || '0'), costReduction(s, o.ctrl, o.id, { spell: false, params: { Static: 'Unlock' } })), 'Unlock'); // Inquisitive Glimmer
function unlockable(s, seat, o) {
  if (!def(o.def)?.room || o.zone !== 'battlefield' || o.ctrl !== seat || o.face === 2 || !sorceryTime(s, seat)) return [];
  return [0, 1].filter(door => door !== o.face && canPay(s, seat, doorCost(s, o, door), null, o.id));
}
/** 116.2d: pay to ignore a static ability's effect until end of turn ("any player may pay {2} …", Leonin Arbiter): a special action. */
const ignorable = (s, seat) => activeStatics(s, 'Continuous').filter(x => x.st.IgnoreEffectCost && x.st.Affected && valid(s, playerRef(seat), x.st.Affected, x.sa) && !ignores(s, seat, x)
  && canPay(s, seat, parseCost(x.st.IgnoreEffectCost), null));
/** 116.2c: "you may pay {U} to end this effect" (Licids): a special action of the effect's controller, any time they have priority. */
const revertible = (s, seat) => s.effects.filter(e => e.revert?.seat === seat && s.objs[e.revert.src]?.zone === 'battlefield' && canPay(s, seat, parseCost(e.revert.cost), null)); // gone: the effect applies to nothing any more (Fuzz 174)
function revertEffect(s, seat, a) {
  const e = revertible(s, seat).find(e => e.ts === a.ts);
  if (!e) throw new Illegal('Dieser Effekt kann jetzt nicht beendet werden.');
  payCost(s, seat, parseCost(e.revert.cost), { src: null, x: 0, label: ch(s, obj(s, e.revert.src) || { def: null }).name, sa: null });
  s.effects = s.effects.filter(x => x !== e);
  log(s, `${s.players[seat].name} beendet den Effekt von ${def(obj(s, e.revert.src)?.def)?.name || '?'}`);
  s.turn.passes = 0;
}
function ignoreEffect(s, seat, a) {
  const x = ignorable(s, seat).find(x => x.src.id === a.id);
  if (!x) throw new Illegal('Dieser Effekt kann jetzt nicht ignoriert werden.');
  payCost(s, seat, parseCost(x.st.IgnoreEffectCost), { src: null, x: 0, label: ch(s, x.src).name, sa: null });
  s.ignoring = [...(s.ignoring || []).filter(i => i.turn === s.turn.n), { seat, src: a.id, turn: s.turn.n }];
  log(s, `${s.players[seat].name} ignoriert ${ch(s, x.src).name} bis zum Ende des Zuges`);
  s.turn.passes = 0;
}
function unlock(s, seat, a) {
  const o = s.objs[a.id];
  if (!o || !unlockable(s, seat, o).includes(a.door)) throw new Illegal('Diese Tür kann jetzt nicht aufgeschlossen werden.');
  payCost(s, seat, doorCost(s, o, a.door), { src: null, x: 0, label: def(o.def).faces[a.door].name, sa: null });
  hooks.unlockDoor(s, seat, o, a.door);
  s.turn.passes = 0;
}
/** 709.5h: a door becomes unlocked (also by an effect: Ghostly Dancers); 709.5i: both unlocked. */
hooks.unlockDoor = (s, seat, o, door) => {
  const full = o.face !== 3;
  o.face = full ? 2 : door;
  log(s, `${s.players[seat].name} schließt ${def(o.def).faces[door].name} auf`);
  s.events.push({ type: 'UnlockDoor', card: o.id, player: seat, door });
  if (full) s.events.push({ type: 'FullyUnlock', card: o.id, player: seat });
};

/** 116.2h, 702.143a foretell: during your turn, pay {2}, exile it face down. 116.2k, 702.170a plot: at sorcery speed, pay its plot cost, exile it face up. Cast on a later turn. */
function exileActionFor(s, seat, o) {
  const top = o?.zone === 'library' && s.players[seat].library[0] === o.id && readOnly(s, () => activeStatics(s, 'PlotZone').some(({ st, sa }) => sa.ctrl === seat && valid(s, o.id, st.ValidCard || 'Card', sa))); // 702.170f: "plot nonland cards from the top of your library" (Fblthp)
  const x0 = (o?.zone === 'hand' || top) && o.owner === seat && exileActionOf(top ? ch(s, o).keywords : def(o.def).faces[0].keywords);
  const x = x0 && x0.kind === 'plot' && x0.cost === 'CardManaCost' ? { ...x0, cost: (ch(s, o).cost || []).join(' ') || '0' } : top && x0?.kind !== 'plot' ? null : x0; // "the plot cost is equal to its mana cost"
  if (!x || (x.kind === 'foretell' ? s.turn.active !== seat && !readOnly(s, () => activeStatics(s, 'ForetellAnyTurn').some(({ st, sa }) => valid(s, playerRef(seat), st.ValidPlayer || 'You', sa))) : !sorceryTime(s, seat))) return null; // "can be done on any player's turn" (Cosmos Charger)
  return canPay(s, seat, specialCost(s, seat, o, x), null, o.id) ? x : null;
}
const specialCost = (s, seat, o, x) => specialAction(reduceGeneric(parseCost(x.cost), x.kind === 'plot' || x.kind === 'foretell' ? costReduction(s, seat, o.id, { spell: false, params: { Static: x.kind === 'plot' ? 'Plotting' : 'Foretelling' } }) : 0), x.kind === 'plot' ? 'Plotting' : 'Foretelling'); // Doc Aurlock, Cosmos Charger
function exileAction(s, seat, a) {
  const o = s.objs[a.id], x = exileActionFor(s, seat, o);
  if (!x || x.kind !== a.type) throw new Illegal('Das geht mit dieser Karte jetzt nicht.');
  payCost(s, seat, specialCost(s, seat, o, x), { src: null, x: 0, label: def(o.def).name, sa: null });
  const n = move(s, o.id, 'exile', x.kind === 'foretell' ? { faceDown: '@facedown' } : {});
  if (x.kind === 'foretell') s.players[seat].foretoldTurn = s.turn.n; // "the first card you foretell each turn" (Ranar)
  if (n) { n[x.kind === 'foretell' ? 'foretold' : 'plotted'] = s.turn.n; s.events.push({ type: x.kind === 'foretell' ? 'Foretell' : 'BecomesPlotted', card: n.id, player: seat }); }
  s.turn.passes = 0;
}

/** 116.2b, 702.37e: turn a face-down permanent you control face up (a special action): pay its morph/disguise cost. Same object, no stack. */
function unmorphable(s, seat, o) {
  const face = o?.hidden && def(o.hidden.def).faces[o.hidden.face || 0];
  const up = o?.zone === 'battlefield' && o.hidden && o.ctrl === seat && (unmorphCost(face.keywords) // 701.40b, 701.58b: a manifested or cloaked creature card also for its mana cost
    || (o.manifested && face.types.includes('Creature') && face.cost ? { cost: face.cost.join(' ') || '0' } : null));
  return up && !cantTurnFaceUp(s, o) && canPay(s, seat, upCost(s, seat, o, up), o.id) ? up : null;
}
const upCost = (s, seat, o, up) => specialAction(reduceGeneric(parseCost(up.cost), costReduction(s, seat, o.id, { spell: false, params: { Static: 'isTurnFaceUp' } })), 'isTurnFaceUp'); // "costs {2} less to turn face up"
function turnUp(s, seat, a) {
  const o = s.objs[a.id], up = unmorphable(s, seat, o);
  if (!up) throw new Illegal('Diese Karte kann jetzt nicht aufgedeckt werden.');
  payCost(s, seat, upCost(s, seat, o, up), { src: o.id, x: 0, label: 'Aufdecken', sa: null });
  Object.assign(o, o.hidden);
  delete o.hidden;
  log(s, `${s.players[seat].name} deckt ${ch(s, o).name} auf`);
  if (up.mega) addCounters(s, o.id, 'P1P1', 1); // 702.37b
  zoneHooks.turnedFaceUp?.(s, o);
  o.faceUpTurn = s.turn.n; s.events.push({ type: 'TurnFaceUp', card: o.id, by: seat }); // 708.8; by: the player who turned it up (special action, 116.2b)
  s.turn.passes = 0;
}

/** A land its owner may play without a permission: from the hand, or discarded this turn with mayhem (702.187c). */
const ownLand = (s, seat, o) => o.owner === seat && (o.zone === 'hand' || (o.zone === 'graveyard' && o.discarded === s.turn.n && hasKw(ch(s, o), 'Mayhem')));

/** 305: playing a land is a special action (116.2a). */
function playLand(s, seat, a) {
  const o = faceUp(s.objs[a.id]);
  const opt = o && spellOptions(s, o).find(x => x.type === 'play' && x.face === (a.face ?? 0));
  if (!opt || !(ownLand(s, seat, o) || o.zone !== 'hand' && mayPlay(s, seat, o.id)) || !sorceryTime(s, seat)) throw new Illegal('Land kann jetzt nicht gespielt werden.');
  if (s.players[seat].landsPlayed >= landLimit(s, seat)) throw new Illegal('Du hast in diesem Zug schon ein Land gespielt.'); // 305.2
  if (cantPlayLand(s, seat, o.id)) throw new Illegal('Du kannst dieses Land nicht spielen.');
  const perm = ownLand(s, seat, o) ? null : playPermission(s, seat, o.id);
  usePermission(s, perm);
  s.players[seat].landsPlayed++;
  const from = o.zone;
  s.entryCause = { land: true, ctrl: seat, via: perm?.src.id }; // ValidCause$ LandAbility (Fetching Garden)
  let land; try { land = move(s, o.id, 'battlefield', { face: opt.face }); } finally { delete s.entryCause; }
  if (land && perm) land.mayPlayVia = perm.src.id; // MayPlaySource
  if (land) s.events.push({ type: 'LandPlayed', card: land.id, player: seat, origin: from });
  s.turn.passes = 0;
}

/** 608 */
function resolveTop(s) {
  const id = s.stack.at(-1), so = s.objs[id];
  const d = def(so.def), face = d.faces[so.face || 0];
  const sa = runtime(s, so), tree = treeOf(so);
  const removeAbility = () => { const i = s.stack.indexOf(id); if (i >= 0) s.stack.splice(i, 1); delete s.objs[id]; };
  if (so.manual && (so.ability || !isPermanentFace(face))) { // M8: put on the stack by hand; the player carries out its effect
    manual(s, sa, so.ability ? paramsOf(face, so.ab) : null, gapsAt(so, so.face || 0, so.ability ? so.ab : null).flatMap(g => g.missing));
    if (so.ability) removeAbility(); else if (s.objs[id]?.zone === 'stack') move(s, id, 'graveyard'); // 608.2n
    return;
  }
  if (so.alt === 'Mutate') { // 702.140b, c
    const t = sa.targets?.[so.ab]?.[0];
    if (t != null && checkTargets(s, sa, tree) && s.objs[t]?.zone === 'battlefield') {
      const [i] = ask(s, { seat: so.ctrl, kind: 'mode', prompt: `${face.name} mutiert: oben oder unten?`, options: [{ i: 0, label: `oben (Werte von ${face.name})` }, { i: 1, label: `unten (Werte von ${ch(s, s.objs[t]).name})` }], min: 1, max: 1, default: [0] });
      merge(s, so, t, i === 0);
      return;
    }
    so.ab = null; // its target is illegal: it resolves as a creature spell
  }
  if (so.bestowed && !checkTargets(s, sa, tree)) { delete so.bestowed; so.ab = null; } // 702.103e: resolves as a creature spell
  else if (so.alt === 'Overload') overloadTargets(s, sa, tree);
  else if (!checkTargets(s, sa, tree)) { // 608.2b
    log(s, `${so.ability ? so.name : face.name}: alle Ziele ungültig`);
    if (so.ability) removeAbility(); else move(s, id, 'graveyard');
    return;
  }
  if (!so.ability && !isPermanentFace(face) && face.keywords.includes('Ascend')) getBlessing(s, so.ctrl); // 702.131b: as it resolves
  if (!so.ability && isPermanentFace(face)) { // 608.3
    const carry = { x: so.x || 0 };
    if (!so.copy && so.from) carry.cast = { by: so.ctrl, from: so.from }; // "if it was cast" (wasCast…)
    if (so.kicked) carry.kicked = so.kicked;
    if (so.convoked) carry.convoked = so.convoked;
    if (so.phyrexianLife) carry.phyrexianLife = so.phyrexianLife;
    if (so.prototype) carry.prototype = so.prototype;
    if (so.bargained) carry.bargained = true; // "if it was bargained"
    if (so.offspring) carry.offspring = true;
    if (so.squad) carry.squad = so.squad;
    if (so.promised != null) carry.promised = so.promised; // 702.174b: its enter trigger gives the gift
    for (const m of so.manaCounters || []) (carry.extraCounters ||= {})[m.kind] = (carry.extraCounters[m.kind] || 0) + amount(s, { ctrl: so.ctrl, src: m.src, svars: def(m.def)?.faces[0]?.svars || {} }, m.num);
    if (so.alt === 'Evoke') carry.evoked = true;
    if (so.emerged) carry.emerged = so.emerged;
    if (so.optionalPaid) carry.optionalPaid = true;
    if (so.alt === 'Escape') carry.escaped = true; // 702.138c "escaped"
    if (so.alt === 'Surge') carry.surged = true;
    if (so.alt === 'Madness') carry.madness = true; // "if its madness cost was paid" (Grave Scrabbler)
    if (so.alt === 'Spectacle') carry.spectacle = true; // 702.137
    if (so.alt === 'Web-slinging') Object.assign(carry, { webSlinged: true, returned: so.returned }); // "if they were cast using web-slinging"; "the returned creature's mana value" (Scarlet Spider)
    if (so.alt === 'Sneak') carry.sneaked = true; // 702.190: "if it was sneaked"
    if (so.alt === 'Impending') { carry.impending = true; (carry.extraCounters ||= {}).TIME = (carry.extraCounters.TIME || 0) + +face.keywords.find(k => k.startsWith('Impending:')).split(':')[1]; } // 702.176a: enters with N time counters
    if (so.bestowed) carry.bestowed = true; // 702.103b
    if (so.spent) carry.spent = so.spent; // converge, "mana spent to cast it"
    if (so.manaFrom) carry.manaFrom = so.manaFrom;
    if (so.chosen) carry.chosen = { ...so.chosen }; // chosen as it was cast (Caller of the Hunt's creature type)
    if (so.copy && so.copyMod) carry.copyMod = so.copyMod; // 707.10: the token a copied permanent spell becomes keeps the copy's exceptions
    if (face.keywords.some(k => k.startsWith('Echo:'))) carry.echoDue = true; // 702.30a
    s.entryCause = { spell: true, ctrl: so.ctrl, via: so.mayPlayVia }; // ValidCause$ of "enters" replacements (Uphill Battle)
    let n; try { n = move(s, id, 'battlefield', { ctrl: so.ctrl, face: so.face, carry }); } finally { delete s.entryCause; }
    if (n && so.alt === 'Dash') { s.effects.push({ ts: s.ts++, ids: [n.id], mod: { AddKeyword: ['Haste'] }, until: null }); atEOT(s, sa, 'Hand', [n.id]); } // 702.109a
    if (n && so.alt === 'Warp') atEOT(s, sa, 'Warp', [n.id]); // 702.185a
    if (n && so.alt === 'Sneak') { n.tapped = true; enterAttacking(s, n.id, so.ctrl, so.returned?.[0]?.target, true); } // 702.190b: tapped and attacking what the returned creature attacked
    if (n && so.alt === 'Blitz') { // 702.152a: haste, "when it dies, draw a card", sacrificed at the next end step
      const dies = svarParams(`Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self | Execute$ BlitzDraw | TriggerDescription$ Blitz: stirbt sie, ziehst du eine Karte.`);
      s.effects.push({ ts: s.ts++, ids: [n.id], mod: { AddKeyword: ['Haste'], AddTrigger: [{ key: 'G:BlitzDies', params: dies, svars: { BlitzDraw: 'DB$ Draw | Defined$ You | NumCards$ 1' }, src: n.id }] }, until: null });
      atEOT(s, sa, 'Sacrifice', [n.id]);
    }
    // "… its controller sacrifices it at the beginning of the next cleanup step"; shortcut: at the beginning of the next end step
    if (n && so.flashSac) atEOT(s, sa, 'Sacrifice', [n.id]); // shortcut: sacrificed at the end step, the card says "next cleanup step"; upgrade if a card cares
    for (const m of n ? so.manaKeywords || [] : []) s.effects.push({ ts: s.ts++, ids: [n.id], mod: { AddKeyword: m.kw }, until: m.eot ? 'eot' : null });
    const passive = (d.gaps || []).filter(g => g.face === (so.face || 0) && !/^(\d+:)?A\d+$/.test(g.part)); // abilities ask when used; statics and triggers can't
    if (n && passive.length) log(s, `⚠ ${face.name}: von Hand – ${passive.map(g => g.text).join(' · ')}`);
    const root = so.ab && paramsOf(face, so.ab);
    if (n && root && apiOf(root) === 'Attach' && sa.targets[so.ab]?.[0] != null) attach(s, n.id, sa.targets[so.ab][0]); // 303.4f
    else if (n && so.manual && face.subtypes.includes('Aura')) { // 303.4f: an Aura cast by hand: the player names what it enchants
      const opts = [...s.battlefield.filter(x => x !== n.id), ...living(s).map(i => `p${i}`)];
      const [to] = ask(s, { seat: so.ctrl, kind: 'choose', prompt: `${face.name}: was verzaubert sie?`, options: opts, min: 1, max: 1, default: opts.slice(0, 1) });
      attach(s, n.id, to);
    }
    // 702.62a: a creature cast with suspend has haste. shortcut: kept while it stays on the battlefield, also after a change of control
    if (n && so.suspended) s.effects.push({ ts: s.ts++, ids: [n.id], mod: { AddKeyword: ['Haste'] }, until: null });
    return;
  }
  if (so.trigger && !triggerStillApplies(s, so, sa)) { removeAbility(); return; }
  const root = so.trigger && paramsOf(sa.face, so.ab);
  if (root?.AB && root.Cost) { // a triggered ability with a cost: "you may pay …; if you do, …" (603.5 + 117.12)
    let parts = parseCost(root.Cost).map(x => ({ ...x, trig: sa.trig })); // "Sac<1/Card.TriggeredSources>"
    const times = root.Announce && parts.find(x => x.kind === 'Mana' && String(x.n).endsWith(`\\${root.Announce}`));
    if (times) { // "you may pay {1}{W} any number of times" (Intrepid Adversary): Mana<1 W\NumTimes>, the count is the announced SVar
      const unit = parseCost(String(times.n).split('\\')[0])[0]?.syms || [], withN = n => parts.flatMap(x => (x === times ? (n ? [{ kind: 'mana', syms: Array(n).fill(unit).flat() }] : []) : [x]));
      let max = 0;
      while (max < 20 && canPay(s, so.ctrl, withN(max + 1), so.src)) max++;
      const n = ask(s, { seat: so.ctrl, kind: 'number', prompt: `${so.name}: wie oft {${unit.join('}{')}} bezahlen?`, min: 0, max: root.AnnounceMax ? Math.min(max, +root.AnnounceMax) : max, default: root.AnnounceMax ? Math.min(max, +root.AnnounceMax) : max });
      sa.svars = { ...sa.svars, [root.Announce]: String(n) };
      if (!n) { removeAbility(); return; }
      payCost(s, so.ctrl, withN(n), { src: so.src, x: 0, label: so.name, sa });
      parts = null;
    } else if (manaOf(parts).includes('X')) { // "you may pay any amount of {R}" (Leyline Tyrant: XColor$): X is chosen as the cost is paid (601.2f via 603.5)
      const withN = n => parts.map(x => (x.kind === 'mana' ? { ...x, syms: x.syms.flatMap(c => (c === 'X' ? Array(n).fill(X_COLOR[root.XColor] || root.XColor || '1') : [c])) } : x));
      let max = 0;
      while (max < 40 && canPay(s, so.ctrl, withN(max + 1), so.src)) max++;
      sa.x = so.x = ask(s, { seat: so.ctrl, kind: 'number', prompt: `${so.name}: X wählen${root.XAnnounceTitle ? ` (${root.XAnnounceTitle})` : ''}`, min: 0, max, default: max });
      parts = withN(sa.x);
    } else if (hasX(parts)) { // "you may collect evidence X" (Incinerator of the Guilty): X of a cost that isn't mana, read through Count$xPaid
      const max = xMax(s, so.ctrl, parts, so.src);
      sa.x = so.x = ask(s, { seat: so.ctrl, kind: 'number', prompt: `${so.name}: X wählen${root.XAnnounceTitle ? ` (${root.XAnnounceTitle})` : ''}`, min: 0, max, default: max });
    }
    if (parts && (!canPay(s, so.ctrl, parts, so.src) || (!/^Mandatory\b/.test(root.Cost) && !ask(s, { seat: so.ctrl, kind: 'yesno', prompt: `${so.name}: ${root.Cost} bezahlen? (${root.SpellDescription || apiOf(root)})`, default: true })))) { removeAbility(); return; } // Mandatory: "sacrifice it. If you do, …" (Dark Depths)
    if (parts) payCost(s, so.ctrl, parts, { src: so.src, x: 0, label: so.name, sa });
  }
  if (so.ability) { const r = thisTurn(s).resolved, k = `${so.src}:${so.ab}`; r[k] = (r[k] || 0) + 1; }
  if (!so.ability && so.promised != null && face.svars.GiftAbility) execute(s, sa, nodes(face, 'GiftAbility')); // 702.174j: the gift first
  if (so.trigger) s.resolving = `${so.src}:${so.ab}`; // permanents it puts onto the battlefield remember it (NotThisAbility$)
  s.actor = so.ctrl; s.cause = id; // cause: the resolving object (ValidCause$ of CantSacrifice/CantExile)
  try { execute(s, sa, tree); } finally { delete s.resolving; delete s.actor; delete s.cause; }
  if ((!so.ability && so.promised != null && face.svars.GiftAbility) || (so.trigger && so.ab === 'GiftAbility')) s.events.push({ type: 'GiveGift', player: so.ctrl }); // 702.174c: the spell or the gift trigger resolved
  if (so.trigger && so.ab === 'MentorCounter') for (const card of Object.values(so.targets || {}).flat()) s.events.push({ type: 'Mentored', source: so.src, card }); // 702.134c
  if (so.ability && s.objs[so.src]?.zone === 'battlefield') s.objs[so.src].remembered = sa.remembered; // Forge: a permanent's abilities share what it remembers (Planetarium: once each turn)
  // 702.47b: then the spliced cards' effects, in order. shortcut: their targets don't count toward "all targets illegal" (608.2b); add if a deck needs it
  for (const sc of so.spliced || []) { const one = { ...so, def: sc.def, face: sc.face || 0, ab: sc.ab, modes: undefined, targets: sc.targets }; execute(s, runtime(s, one), treeOf(one)); }
  const crewed = so.ability && /^Crew</.test(tree[0]?.p?.Cost || '') && s.objs[so.src]?.zone === 'battlefield' ? s.objs[so.src] : null; // 702.122e: "becomes crewed" means its crew ability resolves
  if (crewed) { s.events.push({ type: 'BecomesCrewed', card: crewed.id, first: crewed.crewedTurn !== s.turn.n, crew: (so.tapped || []).length, crewers: [...(so.tapped || [])] }); crewed.crewedTurn = s.turn.n; }
  if (so.ability) { s.events.push({ type: 'AbilityResolves', card: so.src, trigger: !!so.trigger, lastChapter: !!so.lastChapter }); removeAbility(); }
  else if (s.objs[id]?.zone === 'stack') { // 608.2n
    if (!so.epicCopy && hasKw(ch(s, so), 'Epic')) { const { id: _, ts: __, ...rest } = structuredClone(so); (s.players[so.ctrl].epic ||= []).push(rest); } // 702.50a: copied each upkeep for the rest of the game
    so.resolved = true; // "as it resolves" replacements (Fizzle$ False): not when countered or all its targets are illegal
    const as = so.copy || !so.face ? null : d.mode; // a copy is an Adventure/Omen too, but ceases to exist (704.5e)
    if (as === 'Adventure') { const n = move(s, id, 'exile'); if (n?.zone === 'exile') n.onAdventure = true; } // 716.3d
    else if (as === 'Omen') { move(s, id, 'library'); shuffleLibrary(s, so.owner, so.ctrl); } // 721.3d
    else if (so.buyback) move(s, id, 'hand'); // 702.27a
    else if (so.from === 'hand' && !so.copy && ch(s, so).keywords.includes('Rebound')) { // also granted (Cast Through Time) // 702.88a: exile it; at your next upkeep you may cast it from exile for free
      const n = move(s, id, 'exile');
      if (n?.zone === 'exile') s.delayed.push({ t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', Execute: 'ReboundCast' }, src: n.id, ctrl: so.ctrl, def: so.def, face: so.face || 0,
        svars: { ReboundCast: 'DB$ Play | Defined$ DelayTriggerRemembered | WithoutManaCost$ True | Optional$ True' }, remembered: [n.id], after: s.turn.n });
    }
    else if (ch(s, so).keywords.includes('Paradigm')) paradigm(s, so, id);
    else if (!so.copy && face.keywords.includes('Cipher') && cipher(s, so, id)) { /* encoded */ }
    else move(s, id, 'graveyard');
  }
}
/**
 * 702.192a: exile this spell; the first time a spell you control with this name resolves, at the beginning of each of your precombat
 * main phases you may cast a copy of it for free (an effect with that trigger, as in Forge).
 * shortcut: the copy is made from the exiled card; once that card leaves exile there are no more copies, until a deck needs it
 */
function paradigm(s, so, id) {
  const name = ch(s, so).name, n = move(s, id, 'exile'), key = `${so.ctrl}|${name}`;
  if ((s.paradigms ||= []).includes(key)) return;
  s.paradigms.push(key);
  const o = newObj(s, { card: null, def: so.def, face: so.face || 0, owner: so.ctrl, ctrl: so.ctrl, zone: 'command', effect: true, until: null, statics: [], replacements: [], remembered: [],
    triggers: [{ Mode: 'Phase', Phase: 'Main1', ValidPlayer: 'You', Execute: 'ParadigmCopy' }], svars: { ParadigmCopy: 'DB$ Play | Defined$ EffectSource | WithoutManaCost$ True | Optional$ True | CopyCard$ True' },
    host: n?.id ?? null, effectName: `${name}: Paradigm` });
  s.command.push(o.id);
}
support('kw:Paradigm');

/** 702.99a: you may exile the cipher card encoded on a creature you control; whenever that creature deals combat damage to a player, its controller may cast a copy for free (702.99b). */
function cipher(s, so, id) {
  const cr = s.battlefield.filter(c => s.objs[c].ctrl === so.ctrl && is(ch(s, s.objs[c]), 'Creature'));
  if (!cr.length) return false;
  const [c] = ask(s, { seat: so.ctrl, kind: 'choose', prompt: `${so.name}: auf einer Kreatur verschlüsseln?`, options: cr, min: 0, max: 1, default: [cr[0]] });
  if (c == null) return false;
  const n = move(s, id, 'exile');
  if (n?.zone !== 'exile') return true;
  n.encodedOn = c; // 702.99c: encoded while it stays in exile and that creature on the battlefield (a new id ends it, 400.7)
  const t = svarParams(`Mode$ DamageDone | ValidSource$ Card.Self | ValidTarget$ Player | CombatDamage$ True | OptionalDecider$ You | Execute$ CipherCast | TriggerDescription$ Verschlüsselt: ${so.name}`);
  s.effects.push({ ts: s.ts++, ids: [c], mod: { AddTrigger: [{ key: `G:Cipher${n.id}`, params: t, svars: { CipherCast: `DB$ Play | Defined$ Encoded_${n.id} | WithoutManaCost$ True | CopyCard$ True` }, src: c }] }, until: null });
  log(s, `${so.name} wird auf ${ch(s, s.objs[c]).name} verschlüsselt`);
  return true;
}
/** 603.4 intervening "if" is checked again on resolution; "you may" (OptionalDecider$) is asked now. */
function triggerStillApplies(s, so, sa) {
  if (so.recheck) {
    const src = s.objs[so.src] || s.lki[so.src];
    const t0 = src && triggersOf(s, src).find(x => x.key === so.recheck)?.t, only = t0?.ResolvingCheck?.split(',').flatMap(n => [n, ...['Zone', 'Compare', 'Player'].map(k => `Present${k}${n.slice(9)}`)]);
    const t = only ? Object.fromEntries(Object.entries(t0).filter(([k]) => only.includes(k))) : t0; // ResolvingCheck$ IsPresent2: only that part again
    if (t && !conditionHolds(s, t, sa)) { log(s, `${so.name}: Bedingung nicht mehr erfüllt`); return false; }
  }
  const done = so.limitKey ? (thisTurn(s).resolvedTriggers ||= {}) : null;
  if (done && (done[so.limitKey] || 0) >= so.limit) return false; // "only once each turn": another instance already did it
  if (so.optional) {
    const who = so.optional === 'You' ? so.ctrl : (defined(s, sa, so.optional).filter(r => typeof r === 'string').map(r => +r.slice(1))[0] ?? so.ctrl);
    if (!ask(s, { seat: who, kind: 'yesno', prompt: `${so.name}: ${(paramsOf(sa.face, so.ab) || {}).SpellDescription || 'Fähigkeit ausführen'}?`, default: true })) return false;
  }
  if (done) done[so.limitKey] = (done[so.limitKey] || 0) + 1;
  return true;
}

/** "… unless [player] pays [cost]": offered to the payer if they can pay. */
/** An unless cost with its amounts filled in ("X" from an svar, "Sac<X/…>"). */
const unlessStr = (s, sa, costStr) => (costStr === 'DefinedCost_Self' ? (s.objs[sa.src] ? ch(s, s.objs[sa.src]).cost?.join(' ') ?? null : '0') // "unless you pay its mana cost" (Essence Leak); 118.6: none (a token) can't be paid
  : /^[A-Z]\w*$/.test(costStr) && sa.svars[costStr] ? String(amount(s, sa, costStr)) : costStr)?.replace(/<([A-Za-z]\w*)(?=[>/])/g, (m, v) => `<${amount(s, sa, v)}`);
/** Could seat pay this unless cost now? (GenericChoice drops choices whose cost can't be paid) */
support('cost:DefinedCost_Self', 'api:*.UnlessColor');
hooks.canPayUnless = (s, seat, costStr, sa) => !s.players[seat].lost && unlessStr(s, sa, costStr) != null && canPay(s, seat, parseCost(unlessStr(s, sa, costStr)), null);
hooks.payUnless = (s, seat, costStr, sa, p) => {
  if (s.players[seat].lost) return false;
  let str = unlessStr(s, sa, costStr);
  if (str == null) return false;
  if (p.UnlessColor && /^\d+$/.test(str)) str = Array(+str).fill(p.UnlessColor).join(' ') || '0'; // "pay {G} for each wind counter" (Cyclone)
  const parts = parseCost(str).map(x => ({ ...x, trig: sa.trig, host: sa.src })); // "tapXType<1/Card.TriggeredCard/that card>" (Charismatic Conqueror); host: "exile this spell" (Dragon's Approach)
  if (p.special) specialAction(parts, p.special); // whose restricted mana may pay it ("only to pay cumulative upkeep costs")
  if (!canPay(s, seat, parts, null)) return false;
  const what = p.SpellDescription || p.StackDescription || (p.ETB ? 'kommt getappt ins Spiel' : apiOf(p));
  const shown = costLabel(str);
  if (!ask(s, { seat, kind: 'yesno', prompt: `${shown} bezahlen? (${p.UnlessSwitched === 'True' ? 'dann' : 'sonst'}: ${what})`, default: p.UnlessAI !== 'Never' })) return false; // UnlessAI$ Never: the script's hint never to pay by default
  payCost(s, seat, parts, { src: null, x: 0, label: `${def(sa.def).name}`, sa });
  log(s, `${s.players[seat].name} bezahlt ${shown}`);
  return true;
};

/** An optional cost for an object (exert as it attacks): asks, pays; true if paid. */
hooks.payOptional = (s, seat, costStr, src, what) => {
  const parts = parseCost(costStr);
  if (!canPay(s, seat, parts, src) || !ask(s, { seat, kind: 'yesno', prompt: `${ch(s, s.objs[src]).name}: ${what}?`, default: true })) return false;
  payCost(s, seat, parts, { src, x: 0, label: ch(s, s.objs[src]).name, sa: null });
  return true;
};

support('static:NumLoyaltyAct', 'static:NumLoyaltyAct.ValidCard', 'static:NumLoyaltyAct.Twice', 'static:NumLoyaltyAct.Additional', 'static:NumLoyaltyAct.OnlySourceAbs'); // OnlySourceAbs: ValidCard names the source already (Comet)
support('api:*.ReduceAmount', 'api:*.IsPresent', 'api:*.PresentCompare', 'api:*.PresentZone', 'api:*.ReduceCost', 'api:*.ActivationZone', 'mode:Split', 'mode:Modal', 'mode:Adventure', 'mode:Omen', 'mode:Prepare', 'api:Charm', 'api:Charm.Optional', 'api:*.NonBasicSpell', 'api:Charm.Choices', 'api:Charm.CharmNum', 'api:Charm.MinCharmNum', 'api:Charm.CanRepeatModes',
  'api:*.ActivationAfterBlockers', 'api:*.AnnounceType', 'valid:withTotalCMC#cmp', 'valid:withTotalPower#cmp', 'valid:withTotalManaSymbols', // "cast only during combat after blockers are declared": ActivationPhases$ Declare Blockers-> already says it
  'api:*.SorcerySpeed', 'api:*.AlternateCost', 'api:*.Planeswalker', 'api:*.ActivationLimit', 'api:*.GameActivationLimit', 'api:*.Forecast', 'api:*.PowerUp', 'api:*.Exhaust', 'api:*.Boast', 'api:*.PlayerTurn', 'api:*.OpponentTurn', 'api:*.Ultimate', 'api:*.CheckSVar', 'api:*.SVarCompare', 'api:*.ActivationGameTypes', 'api:*.ActivationPhases', 'api:*.ActivationFirstCombat', 'api:*.Activation');

// ---------------------------------------------------------------------------------------------------------------
// Costs (118, 601.2g–h)

const canPay = (s, seat, parts, src, spell = null, skip = []) => readOnly(s, () => payable(s, seat, parts, src, spell, skip)); // skip: permanents gone before mana is paid (an emerge sacrifice)
function payable(s, seat, parts, src, spell, skip = []) {
  const p = s.players[seat], o = src != null ? s.objs[src] : null, me = src ?? spell; // me: a spell's own card is not one of its cost choices ("other")
  for (const x of parts) {
    switch (x.kind) {
      case 'mana': break;
      case 'Mana': { // "exile a creature card from your graveyard and pay its mana cost" (Back from the Brink); "pay enchanted creature's mana cost" (Merseine)
        const ex = parts.find(y => y.kind === 'ExileFromGrave'), costOf = id => [{ kind: 'mana', syms: ch(s, s.objs[id]).cost || [] }], ref = String(x.n).split('\\')[1];
        if (ref === 'Exiled' ? !ex || !costChoices(s, seat, ex, me).some(id => payable(s, seat, costOf(id), src, spell)) : ref === 'EnchantedCost' ? o?.attachedTo == null || !payable(s, seat, costOf(o.attachedTo), src, spell) : true) return false;
        if (ref !== 'Exiled' && ref !== 'EnchantedCost') return false;
        break;
      }
      case 'T': if (!o || o.tapped || tapSick(s, o)) return false; break; // 302.6
      case 'XMin': if (xMax(s, seat, parts, src, spell) < x.n) return false; break; // 107.3: X must be at least 1 (or 4: "craft with four or more")
      case 'Q': if (!o || !o.tapped || tapSick(s, o)) return false; break;
      case 'PayLife': { const n = amount(s, { ctrl: seat, svars: {} }, x.n); if (p.life < n || (n > 0 && (zoneHooks.lifeLocked?.(s, seat, 'lose') || ((spell ?? src) != null && zoneHooks.cantPayLife?.(s, seat))))) return false; break; } // 119.4, 119.8; Angel of Jubilation: not to cast or activate (payUnless passes neither)
      case 'PayEnergy': if ((p.counters?.ENERGY || 0) < num(x.n)) return false; break; // 107.14
      case 'ChooseCreatureType': break; // shortcut: a later part that reads ChosenType (Celestial Reunion's Behold) is checked before the choice, so that optional cost is offered only if a type was chosen before; check per type when it matters
      case 'RevealChosen': if (o?.chosen?.[x.n.toLowerCase()] == null) return false; break; // "reveal the creature type you chose" (A Killer Among Us)
      case 'Sac': if (!x.self && (distinctNames(s, x, costChoices(s, seat, x, me)) ?? costChoices(s, seat, x, me)).length < num(x.n)) return false; if (x.self && (!o || !canSacrifice(s, src))) return false; break;
      case 'Exile': case 'Return': if (x.self ? !o : costChoices(s, seat, x, me).length < num(x.n) || !totalReachable(s, seat, x, me)) return false; break;
      case 'Crew': case 'Saddle': if (crewPower(s, x.kind, costChoices(s, seat, x, me)) < num(x.n)) return false; break; // 702.122a, 702.171a
      case 'ExileFromGrave': case 'PutCardToLibFromGrave': if (x.self ? o?.zone !== 'graveyard' : costChoices(s, seat, x, me).length < num(x.n) || !totalReachable(s, seat, x, me)) return false; break;
      case 'PutCardToLibFromHand': if (costChoices(s, seat, x, me).filter(id => id !== spell).length < num(x.n)) return false; break;
      case 'PutCardToLibFromBattlefield': if (!x.self || o?.zone !== 'battlefield') return false; break; // "put this on the bottom of its owner's library" (Timestream Navigator)
      case 'ExileCtrlOrGrave': case 'ExileFromStack': { const c = costChoices(s, seat, x, me); if (c.length < num(x.n) || (x.valid?.includes('withSharedCardType') && !c.some((a, i) => c.some((b, j) => j > i && sharesType(s, [a, b]))))) return false; break; } // shortcut: a shared pair is enough, also for more than two
      case 'ExileAnyGrave': case 'ExiledMoveToGrave': if (costChoices(s, seat, x, me).length < num(x.n)) return false; break;
      case 'ExileSameGrave': if (!sameGraves(s, costChoices(s, seat, x, me), num(x.n)).length) return false; break;
      case 'Discard': if (x.self ? !o || o.zone !== 'hand' : (c => c.length < (x.valid === 'Hand' ? 0 : num(x.n)) || sameName(s, x, c, num(x.n))?.length === 0)(costChoices(s, seat, x, me).filter(id => id !== spell))) return false; break;
      case 'Blight': if (!costChoices(s, seat, x, me).length) return false; break;
      case 'GainLife': if (!s.players.some(q => q.seat !== seat && !q.lost)) return false; break;
      case 'AddMana': break;
      case 'Forage': if (s.players[seat].graveyard.filter(id => id !== spell).length < 3 && !foods(s, seat).length) return false; break; // 701.61a
      case 'CollectEvidence': if (costChoices(s, seat, x, me).reduce((n, id) => n + ch(s, s.objs[id]).cmc, 0) < num(x.n)) return false; break; // 701.59a
      case 'Behold': case 'BeholdExile': if (costChoices(s, seat, x, me).filter(id => id !== spell).length < num(x.n)) return false; break;
      case 'DamageYou': break;
      case 'GainControl': if (costChoices(s, seat, x, me).length < num(x.n)) return false; break;
      case 'FlipCoin': case 'RollDice': break; // "flip a coin" as a cost (Karplusan Minotaur's cumulative upkeep) // "gain control of a land you don't control" (Herald of Leshrac)
      case 'untapYType': if (costChoices(s, seat, x, me).length < num(x.n)) return false; break;
      case 'tapXType': if (costChoices(s, seat, x, me).filter(id => id !== src || !parts.some(c => c.kind === 'T')).length < num(x.n)) return false; break; // {T} taps the source already (Heap Gate)
      case 'ExileFromHand': case 'Reveal': if (x.self ? o?.zone !== 'hand' : costChoices(s, seat, x, me).filter(id => id !== spell).length < num(x.n)) return false; break;
      case 'Draw': case 'Waterbend': break; // 119? drawing from an empty library is allowed (704.5b later); waterbend: with the mana below
      case 'Mill': case 'ExileFromTop': if (p.library.length < num(x.n)) return false; break; // 701.17b: not with fewer cards in the library
      case 'SubCounter': if (!o || (o.counters?.[x.counter] || 0) < num(x.n)) return false; break;
      case 'RemoveAnyCounter': if (counterHolders(s, seat, x, src).reduce((a, id) => a + counterKinds(s, id, x.counter).reduce((b, k) => b + s.objs[id].counters[k], 0), 0) < num(x.n)) return false; break;
      case 'AddCounter': case 'Exert': if (!o) return false; break;
      case 'Unattach': if (unattachable(s, x, src) == null) return false; break;
      default: return false; // unknown cost part: not payable automatically
    }
  }
  const bend = parts.reduce((n, x) => n + (x.kind === 'Waterbend' ? num(x.n) : 0), 0), wb = bend && Math.max(0, bend - waterbenders(s, seat, src).length); // shortcut: counts every untapped artifact and creature, like convoke; only read with a waterbend part (it reads every permanent)
  const mana = [...manaOf(parts).filter(c => c !== 'X'), ...(wb ? [String(wb)] : [])];
  if (!mana.length) return true;
  const ctx = payCtx(src, spell, parts);
  return !!plan(poolFor(s, seat, ctx), convertMana(s, seat, ctx, mana), manaSources(s, seat, [...(tapsSelf(parts) && src != null ? [src] : []), ...skip], ctx));
}
/** What a payment is for (106.6 restricted mana): a spell (card or stack object) or an ability of src. */
/** 106.6: the cost of a special action ("spend this mana only to unlock a door or turn a permanent face up"): its kind travels with the cost parts. */
const specialAction = (parts, kind) => Object.assign(parts, { special: kind });
const payCtx = (src, spell, parts) => ({ ...(spell != null ? { spell } : { src }), ...(parts?.face != null && { face: parts.face }), ...(parts?.special && { special: parts.special, id: spell ?? src }), ...(parts && manaOf(parts).includes('X') && { x: true }),
  colored: Object.fromEntries('WUBRG'.split('').map(c => [c, manaOf(parts || []).filter(y => String(y).split('/').includes(c)).length])) }); // colored symbols (Jegantha's mana) // x: the cost contains {X} (Elementalist's Palette)

const num = n => (typeof n === 'number' ? n : 0); // shortcut: X in non-mana costs counts as 0 for the check

/** "Unattach Leonin Bola": the Equipment that granted the ability (statics.js writes its id in the cost), if it is still attached to the source.
 * shortcut: only that form; "Unattach<Equipment.Attached+…>" (Captain America) is never payable yet. */
function unattachable(s, x, src) {
  const id = /^OriginalHost:\d+$/.test(x.n) ? +x.n.split(':')[1] : null;
  return id != null && s.objs[id]?.attachedTo === src ? id : null;
}
const foods = (s, seat) => s.battlefield.filter(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).subtypes.includes('Food') && canSacrifice(s, id));
/** "any number of cards with total mana value 30 or greater" (The Capitoline Triad: <1+/…+withTotalCMCGE30>, Fabrication Foundry: EQX). */
// [match, comparator, amount, color]: also "with fifteen or more black mana symbols among their mana costs" (Baron Helmut Zemo: withTotalManaSymbols_Black_GE15)
const totalCmc = x => { const m = x.valid?.match(/\+withTotal(?:CMC|(Power)|ManaSymbols_(\w+?)_)(EQ|NE|LT|LE|GT|GE)(\d+|X)/); return m && [m[0], m[3], m[4], m[1] || m[2]]; }; // Power: "with total power 10 or greater" (Mossbridge Troll, teamwork)
const cmcSum = (s, ids, color) => ids.reduce((n, id) => n + (color === 'Power' ? Math.max(0, ch(s, s.objs[id]).p || 0) : color ? (ch(s, s.objs[id]).face?.cost || []).filter(y => y.split('/').includes({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' }[color])).length : ch(s, s.objs[id]).cmc), 0);
function totalReachable(s, seat, x, src) { // shortcut: EQX is checked once X is announced (payCost validates); GE/GT with all choices together
  const m = totalCmc(x);
  return !m || m[2] === 'X' || !/^G/.test(m[1]) || CMP[m[1]](cmcSum(s, costChoices(s, seat, x, src), m[3]), +m[2]);
}
function costChoices(s, seat, x, src) {
  const sa = { ctrl: seat, src, svars: {}, remembered: [], trig: x.trig };
  const v = x.valid.replace(/;/g, ',').replace('+WithDifferentNames', '').replace('+WithSameName', '').replace('+withSharedCardType', '').replace(/\+withTotal\w+/, ''); // group conditions: distinctNames, sharesType, totalCmc
  if (x.kind === 'GainControl') return s.battlefield.filter(id => valid(s, id, v, sa));
  if (x.kind === 'Discard') return s.players[seat].hand.filter(id => x.valid === 'Hand' || x.valid === 'Random' || valid(s, id, v, sa));
  if (x.kind === 'ExileFromHand' || x.kind === 'Reveal' || x.kind === 'PutCardToLibFromHand') return s.players[seat].hand.filter(id => valid(s, id, v.replace('+cmcEQX', ''), sa)); // the Shoals: X is announced later (announce() puts in the value)
  if (x.kind === 'CollectEvidence') return s.players[seat].graveyard.filter(id => id !== src);
  if (x.kind === 'Behold' || x.kind === 'BeholdExile') return [...s.battlefield.filter(id => s.objs[id].ctrl === seat), ...s.players[seat].hand].filter(id => id !== src && valid(s, id, v, sa)); // 701.4a: choose a permanent you control or reveal a card from your hand
  if (x.kind === 'Blight') return s.battlefield.filter(id => s.objs[id].ctrl === seat && is(ch(s, s.objs[id]), 'Creature'));
  if (x.kind === 'untapYType') return s.battlefield.filter(id => id !== src && s.objs[id].tapped && valid(s, id, v, sa)); // "untap a tapped creature you control" (Halo Fountain)
  if (x.kind === 'tapXType') return s.battlefield.filter(id => s.objs[id].ctrl === seat && !s.objs[id].tapped && valid(s, id, v, sa));
  if (x.kind === 'Crew' || x.kind === 'Saddle') return s.battlefield.filter(id => id !== src && s.objs[id].ctrl === seat && !s.objs[id].tapped && is(ch(s, s.objs[id]), 'Creature') && !(x.kind === 'Crew' && cantCrew(s, id))); // summoning sick ones too (702.122c)
  if (x.kind === 'ExileFromGrave' || x.kind === 'PutCardToLibFromGrave') return s.players[seat].graveyard.filter(id => id !== src && valid(s, id, v, sa));
  if (x.kind === 'ExileFromStack') return s.stack.filter(id => !s.objs[id].ability && s.objs[id].ctrl === seat && valid(s, id, v, { ...sa, src: x.host ?? src })); // a spell (not an ability); Card.Self: the resolving spell (Dragon's Approach)
  if (x.kind === 'ExileCtrlOrGrave') return [...s.battlefield.filter(id => s.objs[id].ctrl === seat), ...s.players[seat].graveyard].filter(id => id !== src && valid(s, id, v, sa)); // 702.167b: a permanent of that type or such a card
  if (x.kind === 'ExileAnyGrave' || x.kind === 'ExileSameGrave') return s.players.flatMap(pl => pl.graveyard).filter(id => valid(s, id, v, sa)); // "exile it" (Academy Rector): from any graveyard
  if (x.kind === 'ExiledMoveToGrave') return s.exile.filter(id => valid(s, id, v, sa)); // "put a card an opponent owns from exile into that player's graveyard"
  return s.battlefield.filter(id => s.objs[id].ctrl === seat && valid(s, id, v, sa) && (x.kind !== 'Sac' || canSacrifice(s, id)));
}

/** "Sacrifice three artifact tokens with different names" (Transmutation Font): ids that keep one per name, or null without the condition. */
support('valid:WithDifferentNames');
/** "two that share a card type" (Eye of Ojer Taq's craft): every chosen card shares one card type. */
const sharesType = (s, ids) => !ids.length || ch(s, s.objs[ids[0]]).types.some(t => ids.every(id => ch(s, s.objs[id]).types.includes(t)));
/** "Discard two nonland cards with the same name" (Sphinx of the Chimes): the first n cards of one name, or null without the condition. */
const sameName = (s, x, ids, n) => (x.valid?.includes('WithSameName') ? readOnly(s, () => ids.map(id => ids.filter(o => ch(s, s.objs[o]).name === ch(s, s.objs[id]).name)).find(g => g.length >= n)?.slice(0, n) ?? []) : null);
support('valid:WithSameName');
const distinctNames = (s, x, ids) => (x.valid?.includes('WithDifferentNames') ? ids.filter((id, i) => ids.findIndex(o => ch(s, s.objs[o]).name === ch(s, s.objs[id]).name) === i) : null);

/** RemoveAnyCounter: kinds of counters on a permanent that qualify ("Any": every kind), and the permanents that have them. */
const counterKinds = (s, id, type) => Object.entries(s.objs[id]?.counters || {}).filter(([k, n]) => n > 0 && (type === 'Any' || k === type)).map(([k]) => k);
const counterHolders = (s, seat, x, src) => (x.self ? [src].filter(id => s.objs[id]) : costChoices(s, seat, x, src)).filter(id => counterKinds(s, id, x.counter).length);

/** Pay a cost: mana first (601.2g: mana abilities), then the other parts. */
function payCost(s, seat, parts, { src, x = 0, label, sa, spell = null, craft = false, cycling = false }) {
  if (!canPay(s, seat, parts, src, spell)) throw new Illegal(`${label}: Kosten können nicht bezahlt werden.`);
  const mana = [...withX(manaOf(parts), x, xColorOf(parts)), ...waterbend(s, seat, parts, { src, x, label, sa })];
  const pc = payCtx(src, spell, parts), spent = mana.length ? payMana(s, seat, convertMana(s, seat, pc, mana), tapsSelf(parts) && src != null ? [src] : [], label, pc) : null;
  if (spent && sa) { sa.costMana = spent; if (pc.manaFrom) sa.manaFrom = pc.manaFrom; } // "note the type of mana spent to pay this activation cost" (Jeweled Amulet)
  if (spent && spell != null && s.objs[spell]) { const so = s.objs[spell]; so.spent ||= {}; for (const [c, n] of Object.entries(spent)) so.spent[c] = (so.spent[c] || 0) + n; } // "mana spent to cast it"
  if (spent && spell != null) { // 700.14 expend: mana spent this turn to cast spells, before and after this cost
    const ex = thisTurn(s).expended ||= {}, before = ex[seat] || 0;
    ex[seat] = before + Object.values(spent).reduce((a, b) => a + b, 0);
    if (ex[seat] > before) s.events.push({ type: 'ManaExpend', player: seat, before, after: ex[seat] });
  }
  const o = src != null ? s.objs[src] : null;
  for (const part of parts) {
    const n = typeof part.n === 'number' || part.kind === 'Unattach' || part.kind === 'Mana' ? part.n : part.n === '1+' || part.n === 'Any' ? 1 : part.n === 'All' && part.kind === 'SubCounter' ? o?.counters?.[part.counter] || 0 : part.n === 'All' ? costChoices(s, seat, part, src ?? spell).length : amount(s, sa, part.n); // "sacrifice all creatures you control" (Soulblast)
    switch (part.kind) {
      case 'T': tap(s, o.id); break;
      case 'Q': untap(s, o.id); break;
      case 'PayLife': paidLife(s, seat, loseLife(s, seat, n)); break; // 119.4
      case 'AddMana': for (let i = 0; i < n; i++) s.players[seat].pool[part.valid]++; break; // "cumulative upkeep — add {R}" (Braid of Fire)
      case 'Mana': { // the mana cost of the card just exiled for this cost, or of the enchanted creature; paid after the other parts; shortcut: an unpayable card can still be picked (the action is then refused), filter the choice if it confuses players
        const of = String(part.n).endsWith('\\Exiled') ? obj(s, (sa?.exiled || []).at(-1)) : s.objs[o?.attachedTo], syms = (of && ch(s, of).cost) || [];
        if (syms.length) payMana(s, seat, convertMana(s, seat, payCtx(src, spell, parts), syms), [], label, payCtx(src, spell, parts));
        break;
      }
      case 'DamageYou': dealDamage(s, src ?? spell ?? sa?.src, playerRef(seat), n); break; // "this deals N damage to you" as a cost
      case 'Blight': { // 701.68a: blight N = put N -1/-1 counters on a creature you control
        const opts = costChoices(s, seat, part, src ?? spell);
        const [id] = ask(s, { seat, kind: 'choose', prompt: `${label}: Fäulnis ${n} – auf welche deiner Kreaturen ${n} -1/-1-Marke(n)?`, options: opts, min: 1, max: 1, default: [opts.reduce((a, b) => (ch(s, s.objs[b]).t > ch(s, s.objs[a]).t ? b : a))] });
        addCounters(s, id, 'M1M1', n);
        if (sa) (sa.counterPut ||= []).push(id); // Defined$ CounterPutCards: "a copy of the blighted creature" (Grub)
        break;
      }
      case 'GainLife': { // "an opponent gains 3 life" (Invigorate); Player.Other: each other player (Reverent Silence)
        const others = s.players.filter(q => q.seat !== seat && !q.lost).map(q => playerRef(q.seat));
        const who = /Other/.test(part.valid) ? others : ask(s, { seat, kind: 'choose', prompt: `${label}: welcher Gegner erhält ${n} Leben?`, options: others, min: 1, max: 1, default: others.slice(0, 1) });
        for (const r of who) gainLife(s, +r.slice(1), n);
        break;
      }
      case 'Forage': { // 701.61a: exile three cards from your graveyard or sacrifice a Food
        const grave = s.players[seat].graveyard.filter(id => id !== spell), food = foods(s, seat);
        if (grave.length >= 3 && (!food.length || ask(s, { seat, kind: 'yesno', prompt: `${label}: Futtersuche – drei Karten aus deinem Friedhof ins Exil? (Nein: ein Food opfern)`, default: true })))
          for (const id of ask(s, { seat, kind: 'choose', prompt: `${label}: Futtersuche – drei Karten aus deinem Friedhof ins Exil`, options: grave, min: 3, max: 3, default: grave.slice(0, 3) })) move(s, id, 'exile');
        else sacrifice(s, ask(s, { seat, kind: 'choose', prompt: `${label}: Futtersuche – welches Food opfern?`, options: food, min: 1, max: 1, default: food.slice(0, 1) })[0]);
        s.events.push({ type: 'Forage', player: seat }); // "whenever you forage" (Corpseberry Cultivator)
        break;
      }
      case 'CollectEvidence': { // 701.59a: exile cards with total mana value N or greater from your graveyard
        const opts = costChoices(s, seat, part, src ?? spell), mv = ids => ids.reduce((a, id) => a + ch(s, s.objs[id]).cmc, 0);
        const greedy = [...opts].sort((a, b) => ch(s, s.objs[b]).cmc - ch(s, s.objs[a]).cmc).reduce((acc, id) => (mv(acc) >= n ? acc : [...acc, id]), []);
        const ids = ask(s, { seat, kind: 'choose', prompt: `${label}: Beweise sammeln ${n} – Karten mit zusammen Manawert ${n} oder mehr ins Exil`, options: opts, min: n > 0 ? 1 : 0, max: opts.length, default: greedy, // 701.59a: any number; for 0 none (Fuzz 102)
          validate: v => (mv(v) >= n ? null : `Zusammen mindestens Manawert ${n}`) });
        for (const id of ids) { if (sa) (sa.collected ||= []).push(move(s, id, 'exile')?.id ?? id); }
        break;
      }
      case 'FlipCoin': flipCoin(s, sa ?? { ctrl: seat, src, svars: {}, remembered: [] }, { Amount: String(n) }); break;
      case 'RollDice': { const r = { ctrl: seat, src, svars: {}, remembered: [] }; rollDice(s, r, { Amount: String(n), Sides: part.valid, ResultSVar: 'R' }); if (sa) sa.rolled = +r.svars.R; break; } // RollDice<1/8/X>: X is the result (Clay Golem)
      case 'GainControl': { // a cost (Herald of Leshrac's cumulative upkeep); shortcut: for good, as its leave trigger gives the lands back
        const opts = costChoices(s, seat, part, src ?? spell);
        for (const id of ask(s, { seat, kind: 'choose', prompt: `${label}: Kontrolle übernehmen (${part.desc || part.valid})`, options: opts, min: n, max: n, default: opts.slice(0, n) })) gainControl(s, { src, ctrl: seat }, {}, id, seat);
        break;
      }
      case 'RevealChosen': log(s, `${s.players[seat].name} deckt auf: ${o?.chosen?.[part.n.toLowerCase()]}`); break;
      case 'ChooseCreatureType': { // 601.2f "as an additional cost to cast this spell, choose a creature type" (Caller of the Hunt): the permanent keeps it
        const opts = creatureTypes(), mine = s.battlefield.flatMap(id => (is(ch(s, s.objs[id]), 'Creature') ? ch(s, s.objs[id]).subtypes : []));
        const best = opts.reduce((b, t, i) => (mine.filter(x => x === t).length > mine.filter(x => x === opts[b]).length ? i : b), 0);
        ((spell != null ? s.objs[spell] : o) ?? {}).chosen = { ...(spell != null ? s.objs[spell] : o)?.chosen, type: opts[ask(s, { seat, kind: 'mode', prompt: `${label}: Kreaturtyp wählen`, options: opts.map((label, i) => ({ i, label })), min: 1, max: 1, default: [best] })[0]] };
        break;
      }
      case 'Behold': case 'BeholdExile': { // 701.4a; BeholdExile: "behold an Elf and exile it", exiled with the spell (607.2q)
        const opts = costChoices(s, seat, part, src ?? spell).filter(id => id !== spell);
        for (const id of ask(s, { seat, kind: 'choose', prompt: `${label}: vorzeigen (${part.desc || part.valid})`, options: opts, min: n, max: n, default: opts.slice(0, n) })) {
          log(s, `${s.players[seat].name} zeigt ${ch(s, s.objs[id]).name} vor`);
          if (sa) (sa.revealed ||= []).push(id); // "the power of the creature you chose or the card you revealed" (Monstrous Emergence)
          if (part.kind === 'BeholdExile') move(s, id, 'exile', { by: spell ?? src });
        }
        break;
      }
      case 'PayEnergy': { const c = (s.players[seat].counters ||= {}); c.ENERGY = (c.ENERGY || 0) - n; if (n > 0) (thisTurn(s).countersRemoved ||= []).push([`p${seat}`, 'ENERGY', n]); break; } // paying {E}0 without any energy
      case 'SubCounter': removeCounters(s, o.id, part.counter, n); if (sa) sa.costCounters = (sa.costCounters || 0) + n; break; // "X is the number of counters removed" (Geometric Nexus)
      case 'RemoveAnyCounter': for (let i = 0; i < n; i++) { // one at a time: from which permanent, then which kind
        const opts = counterHolders(s, seat, part, src);
        const [id] = opts.length > 1 ? ask(s, { seat, kind: 'choose', prompt: `${label}: eine Marke entfernen von`, options: opts, min: 1, max: 1, default: opts.slice(0, 1) }) : opts;
        const kinds = counterKinds(s, id, part.counter);
        const k = kinds.length > 1 ? kinds[ask(s, { seat, kind: 'mode', prompt: `${label}: welche Marke?`, options: kinds.map((label, i) => ({ i, label })), min: 1, max: 1, default: [0] })[0]] : kinds[0];
        removeCounters(s, id, k, 1);
      } break;
      case 'AddCounter': addCounters(s, o.id, part.counter, n, { cost: true }); break;
      case 'Draw': draw(s, seat, n); break;
      case 'Mill': mill(s, seat, n); break;
      case 'ExileFromTop': for (const id of s.players[seat].library.slice(0, n)) { move(s, id, 'exile'); if (sa) (sa.exiled ||= []).push(id); } break; // "exile the top card of your library": the exiled card's mana value via LKI
      case 'Exert': exert(s, o.id); break;
      case 'Unattach': { const id = unattachable(s, part, src); s.events.push({ type: 'Unattached', attachment: id, object: src }); s.objs[id].attachedTo = null; break; }
      case 'Crew': case 'Saddle': {
        const opts = costChoices(s, seat, part, src);
        const pick = ask(s, { seat, kind: 'choose', prompt: `${label}: Kreaturen mit Stärke ${n} oder mehr tappen`, options: opts, min: 1, max: opts.length,
          default: crewDefault(s, part.kind, opts, n), validate: v => (crewPower(s, part.kind, v) >= n ? null : `Zusammen mindestens Stärke ${n}`) });
        for (const id of pick) { tap(s, id); if (sa) (sa.tapped ||= []).push(id); } // "crewed by exactly two creatures" (Mighty Servant of Leuk-o)
        const t = (thisTurn(s)[part.kind === 'Saddle' ? 'saddlers' : 'crewers'] ||= {}); t[src] = [...(t[src] || []), ...pick]; // 702.171c, 702.122: they saddled (crewed) it this turn
        s.events.push({ type: part.kind === 'Crew' ? 'Crewed' : 'Saddled', vehicle: src, crew: pick }); // 702.122b, 702.171b: they crew (saddle) it as they're tapped to pay
        break;
      }
      case 'Sac': case 'Exile': case 'Return': case 'Discard': case 'tapXType': case 'untapYType': case 'ExileFromHand': case 'Reveal': case 'ExileFromGrave': case 'ExileAnyGrave': case 'ExileSameGrave': case 'ExiledMoveToGrave': case 'ExileCtrlOrGrave': case 'PutCardToLibFromBattlefield': case 'PutCardToLibFromGrave': case 'PutCardToLibFromHand': case 'ExileFromStack': {
        let ids;
        if (part.self) ids = [o.id];
        else if (part.valid === 'Hand') ids = [...s.players[seat].hand];
        else {
          const opts = costChoices(s, seat, part, src ?? spell), one = distinctNames(s, part, opts), tot = totalCmc(part);
          if (tot) { const goal = tot[2] === 'X' ? x : +tot[2], ok = v => CMP[tot[1]](cmcSum(s, v, tot[3]), goal);
            const greedy = [...opts].sort((a, b) => cmcSum(s, [b], tot[3]) - cmcSum(s, [a], tot[3])).reduce((acc, id) => (ok(acc) ? acc : [...acc, id]), []);
            ids = ask(s, { seat, kind: 'choose', prompt: `${label}: ${COST_WORD[part.kind]} (${part.desc || part.valid})`, options: opts, min: 1, max: opts.length, default: ok(greedy) ? greedy : opts.slice(0, 1),
              validate: v => (ok(v) ? null : `Zusammen ${tot[3] === 'Power' ? 'Stärke' : 'Manawert'} ${tot[1]} ${goal}`) });
          } else if (part.kind === 'ExileSameGrave') { // "exile two creature cards from a single graveyard" (Night Soil): an opponent's first by default
            const graves = sameGraves(s, opts, n), from = graves.find(g => g !== seat) ?? graves[0];
            ids = ask(s, { seat, kind: 'choose', prompt: `${label}: ${COST_WORD[part.kind]} (${part.desc || part.valid})`, options: opts, min: n, max: n, default: opts.filter(id => s.objs[id].owner === from).slice(0, n),
              validate: v => (new Set(v.map(id => s.objs[id].owner)).size > 1 ? 'Alle aus demselben Friedhof' : null) });
          } else ids = ask(s, { seat, kind: 'choose', prompt: `${label}: ${COST_WORD[part.kind]} (${part.desc || part.valid})`, options: opts, min: n, max: n, default: sameName(s, part, opts, n) ?? cheapest(s, one ?? opts, n),
            ...(sameName(s, part, opts, n) && { validate: v => (new Set(readOnly(s, () => v.map(id => ch(s, s.objs[id]).name))).size > 1 ? 'Die Karten brauchen denselben Namen' : null) }),
            ...(one && { validate: v => (distinctNames(s, part, v).length < v.length ? 'Die Karten brauchen verschiedene Namen' : null) }),
            ...(part.valid?.includes('withSharedCardType') && { default: (opts.flatMap((a, i) => opts.filter((b, j) => j > i && sharesType(s, [a, b])).map(b => [a, b]))[0] || opts).slice(0, n), validate: v => (sharesType(s, v) ? null : 'Die Karten brauchen einen gemeinsamen Kartentyp') }) });
        }
        for (const id of ids) {
          if (part.kind === 'Sac') { sacrifice(s, id); if (sa) (sa.sacrificed ||= []).push(id); } // old id stays readable via LKI
          else if (part.kind === 'Exile' || part.kind === 'ExileFromHand' || part.kind === 'ExileFromGrave' || part.kind === 'ExileAnyGrave' || part.kind === 'ExileSameGrave' || part.kind === 'ExileCtrlOrGrave' || part.kind === 'ExileFromStack') { move(s, id, 'exile', { craft }); if (sa) (sa.exiled ||= []).push(id); } // "the exiled creature's mana value" (Food Chain), via LKI
          else if (part.kind === 'ExiledMoveToGrave') move(s, id, 'graveyard');
          else if (part.pos) move(s, id, 'library', { pos: part.pos }); // "put a card from your hand on top of your library" (PutCardToLib…)
          else if (part.kind === 'Reveal') { log(s, `${s.players[seat].name} deckt ${ch(s, s.objs[id]).name} auf`); if (sa) (sa.revealed ||= []).push(id); } // "the revealed card's power" (Titan's Presence)
          else if (part.kind === 'Return') { if (sa) (sa.returned ||= []).push({ id, target: s.combat?.attackers[id]?.target }); move(s, id, 'hand'); } // ninjutsu: what it attacked
          else if (part.kind === 'Discard') { s.cycling = cycling; try { discard(s, id, false); } finally { delete s.cycling; } if (sa) (sa.discarded ||= []).push(id); } // cycling: "and it wasn't cycled" (Abandoned Sarcophagus, replace.js) // "if the discarded card wasn't a land card"
          else if (part.kind === 'untapYType') untap(s, id);
          else { tap(s, id); if (sa) (sa.tapped ||= []).push(id); if (part.teamwork && s.events.at(-1)?.card === id) s.events.at(-1).teamwork = true; } // "the tapped creature" (Station); "tapped to pay a teamwork cost" (Agent Maria Hill)
        }
      }
    }
  }
}
/** 701.67a waterbend: untapped artifacts and creatures that may each pay {1} of a waterbend cost. */
const waterbenders = (s, seat, src) => s.battlefield.filter(id => { const o = s.objs[id], c = ch(s, o); return id !== src && o.ctrl === seat && !o.tapped && (is(c, 'Artifact') || is(c, 'Creature')); });
/** Taps the artifacts and creatures the player picks for the waterbend parts; returns the generic mana left to pay (701.67b: only that part). */
function waterbend(s, seat, parts, { src, x, label, sa }) {
  const n = parts.reduce((a, p) => a + (p.kind !== 'Waterbend' ? 0 : p.n === 'X' ? x : typeof p.n === 'number' ? p.n : amount(s, sa || { ctrl: seat, svars: {} }, p.n)), 0);
  if (!n) return [];
  const opts = waterbenders(s, seat, src);
  const mana = id => manaAbilities(s, s.objs[id]).length > 0, dflt = [...opts.filter(id => !mana(id)), ...opts.filter(mana)].slice(0, n); // keep mana sources for the mana
  const pick = ask(s, { seat, kind: 'choose', prompt: `${label}: Wasserbändigen ${n} – Artefakte/Kreaturen tappen (je {1})`, options: opts, min: 0, max: Math.min(n, opts.length), default: dflt });
  for (const id of pick) tap(s, id);
  return n > pick.length ? [String(n - pick.length)] : [];
}
const crewPower = (s, kind, ids) => readOnly(s, () => ids.reduce((a, id) => a + tapPower(s, id, kind), 0));
/** A few creatures that are enough, strongest first (bots and the dialog's suggestion). */
const crewDefault = (s, kind, opts, n) => {
  const pick = [];
  for (const id of [...opts].sort((a, b) => crewPower(s, kind, [a]) - crewPower(s, kind, [b])).reverse()) { if (crewPower(s, kind, pick) >= n) break; pick.push(id); }
  return pick;
};
/** Seats whose graveyard holds at least n of these cards. */
const sameGraves = (s, ids, n) => s.players.map((_, i) => i).filter(i => ids.filter(id => s.objs[id].owner === i).length >= n);
const COST_WORD = { PayLife: 'Leben', PayEnergy: 'Energie', ExileFromStack: 'vom Stapel verbannen', PutCardToLibFromBattlefield: 'unter die Bibliothek legen', PutCardToLibFromGrave: 'aus dem Friedhof unter die Bibliothek', PutCardToLibFromHand: 'aus der Hand auf die Bibliothek', ExileCtrlOrGrave: 'als Material ins Exil', untapYType: 'enttappen', ExileFromGrave: 'aus dem Friedhof ins Exil', ExileAnyGrave: 'aus einem Friedhof ins Exil', ExileSameGrave: 'aus demselben Friedhof ins Exil', ExiledMoveToGrave: 'aus dem Exil in den Friedhof', Sac: 'opfern', Exile: 'ins Exil', Return: 'auf die Hand', Discard: 'abwerfen', tapXType: 'tappen', ExileFromHand: 'aus der Hand ins Exil', Reveal: 'aufdecken', Mill: 'millen' };

/** Tap sources (automatic plan, or the player's choice in the payment dialog) and pay `cost` from the pool. */
function payMana(s, seat, cost, except, label, ctx) {
  const p = s.players[seat], srcs = manaSources(s, seat, except, ctx), pool = poolFor(s, seat, ctx);
  const dflt = plan(pool, cost, srcs);
  let choice = dflt;
  if (p.settings.confirmPay) {
    choice = ask(s, { seat, kind: 'pay', prompt: `${label} bezahlen`, cost, pool, sources: srcs, plan: dflt, default: dflt,
      validate: v => checkPlan(pool, cost, srcs, v) });
  }
  if (!choice) throw new Illegal(`${label}: nicht genug Mana.`);
  const steps = orderPlan(choice, srcs), held = onlyFrom(s, seat, ctx) && { ...p.pool }; // held: floating mana, set aside while a "spend only mana produced by …" spell is paid
  if (held) for (const c of Object.keys(p.pool)) p.pool[c] = 0;
  for (const { src, opt } of steps) runMana(s, seat, s.objs[src.id], src.abil[opt], src.own[opt]);
  const before = poolFor(s, seat, ctx, !!held), r = pay(before, cost, 0);
  if (!r.ok) throw new Illegal(`${label}: nicht genug Mana.`);
  const spentR = settlePool(s, seat, ctx, r.pool), so = ctx?.spell != null ? s.objs[ctx.spell] : null;
  if (held) for (const [c, n] of Object.entries(held)) p.pool[c] = (p.pool[c] || 0) + n;
  // which sources the mana came from ("if mana from a Treasure was spent"); shortcut: what was tapped for this payment plus restricted mana, not unrestricted mana floating from before
  if (ctx) {
    const restricted = spentR.map(m => m.src), left = [...restricted]; // restricted mana knows its source; don't count a tapped source twice for it
    const tapped = steps.flatMap(({ src, opt }) => Array(src.options[opt].length).fill(src.id)).filter(id => { const i = left.indexOf(id); return i < 0 || !left.splice(i, 1); });
    (so ?? ctx).manaFrom = [...((so ?? ctx).manaFrom || []), ...restricted, ...tapped]; // an ability's: payCost hands it to sa ("mana from a Treasure spent to activate", Forsworn Paladin)
  }
  if (so && spentR.some(m => m.noCounter && (m.noCounter === 'True' || valid(s, so.id, `Card.${m.noCounter}`, { ctrl: seat, src: m.src, svars: {} })))) so.noCounter = true; // Cavern of Souls
  for (const m of so ? spentR.filter(m => m.whenSpent || m.addsCounters) : []) { // "when that mana is spent to cast …" (Path of Ancestry), "… it enters with counters" (Opal Palace)
    const d = s.objs[m.src]?.def ?? s.lki[m.src]?.def, face = def(d)?.faces[0], sa = { ctrl: seat, src: m.src, svars: face?.svars || {} };
    const t = m.whenSpent && svarParams(face?.svars[m.whenSpent] || '');
    if (t && (!t.ValidCard || valid(s, so.id, t.ValidCard, sa))) s.pending.push({ src: m.src, ctrl: seat, def: d, face: 0, key: 'delayed', exec: t.Execute, svars: null, data: { Card: [so.id] } });
    const [who, kind, num] = (m.addsCounters || '').split('_');
    if (num && valid(s, so.id, who, sa)) (so.manaCounters ||= []).push({ kind, num, src: m.src, def: d }); // counted as it enters
  }
  for (const m of so ? spentR.filter(m => m.addsKeywords && valid(s, so.id, m.addsKeywords.valid.replace(/^Spell\b/, 'Card'), { ctrl: seat, src: m.src, svars: {} })) : []) if (!(so.manaKeywords ||= []).some(x => x.src === m.src)) so.manaKeywords.push({ ...m.addsKeywords, src: m.src }); // "it gains haste": as it enters, once per source
  if (r.life) { paidLife(s, seat, loseLife(s, seat, r.life)); if (so) so.phyrexianLife = (so.phyrexianLife || 0) + r.life / 2; } // 107.4f Phyrexian mana; compleated counts it
  return Object.fromEntries(Object.keys(before).map(c => [c, before[c] - r.pool[c]]).filter(([, n]) => n > 0)); // what was spent, per color
}

function checkPlan(pool, cost, srcs, v) {
  if (!Array.isArray(v)) return 'Liste erwartet';
  const seen = new Set();
  for (const x of v) {
    const src = srcs.find(y => String(y.id) === String(x?.id));
    if (!src || seen.has(src.id) || !src.options[x.opt]) return 'ungültige Manaquelle';
    seen.add(src.id);
  }
  const p = simulate(pool, v, srcs);
  return p && pay(p, cost, 0).ok ? null : 'reicht nicht';
}

/** Activate a mana ability (605): pay its cost, add the mana, run its other effects right away (605.3). */
function runMana(s, seat, o, abKey, syms) {
  const c = ch(s, o), g = c.grantedAbilities?.find(x => x.key === abKey), face = g ? abilityFace(c, g) : c.face;
  const p = g ? g.params : paramsOf(c.face, abKey), cost = parseCost(p.Cost || '');
  const own = manaOf(cost);
  if (own.length) { const r = pay(s.players[seat].pool, own, 0); if (!r.ok) throw new Illegal('Manafähigkeit: Kosten fehlen'); s.players[seat].pool = r.pool; }
  if (cost.some(x => x.kind === 'T')) tap(s, o.id);
  if (p.ActivationLimit) (o.turnAb ||= {})[abKey] = (o.turnAb[abKey] || 0) + 1; // "activate only once each turn" (mana.js checks it)
  const sa = runtime(s, { src: o.id, ctrl: seat, def: o.def, face: o.face, ab: abKey, extraSvars: g?.svars });
  sa.manaSyms = syms;
  execute(s, sa, abKey === 'L' ? [{ key: 'L', p }] : nodes(face, abKey));
  tappedForMana(s, o.id, seat, syms, cost.some(x => x.kind === 'T')); // 106.12: "tapped for mana"
  if (cost.some(x => x.kind === 'Sac' && x.self)) sacrifice(s, o.id);
}

/** A mana ability with a cost automatic payment can't use (sacrifice a creature, discard, exile from hand): 605.3a, no stack. */
function activateMana(s, seat, o, x) {
  const c = ch(s, o), m = manaAbilities(s, o).find(y => y.key === x.ab);
  if (!m?.opts.length) throw new Illegal('Diese Fähigkeit erzeugt jetzt kein Mana.');
  const late = x.cost.some(y => ['Sac', 'Exile', 'Discard'].includes(y.kind) && !y.self); // "X is 1 plus the exiled creature's mana value" (Food Chain): counted after paying
  const [i] = m.opts.length > 1 && !late ? ask(s, { seat, kind: 'mode', prompt: `${c.name}: welches Mana?`, options: m.opts.map((op, j) => ({ i: j, label: op.map(y => `{${y}}`).join('') })), min: 1, max: 1, default: [0] }) : [0];
  const sa = runtime(s, { src: o.id, ctrl: seat, def: o.def, face: o.face, ab: x.ab, ability: true, extraSvars: x.svars });
  o.activated = (o.activated || 0) + 1;
  (o.turnAb ||= {})[x.ab] = (o.turnAb[x.ab] || 0) + 1;
  log(s, `${s.players[seat].name} aktiviert ${c.name}`);
  payCost(s, seat, abilityCost(s, seat, o, x), { src: o.id, label: c.name, sa });
  if (!late) sa.manaSyms = m.opts[i];
  execute(s, sa, nodes(abilityFace(c, x), x.ab));
  tappedForMana(s, o.id, seat, m.opts[i], x.cost.some(y => y.kind === 'T')); // 106.12
}

/** Tapping a mana source by hand while holding priority (117.1d). */
function manualMana(s, seat, a) {
  const src = manaSources(s, seat).find(x => String(x.id) === String(a.id));
  if (!src || !src.options[a.opt ?? 0]) throw new Illegal('Keine Manaquelle.');
  const opt = a.opt ?? 0;
  if (src.costs[opt].length && !pay(s.players[seat].pool, src.costs[opt], 0).ok) throw new Illegal('Manafähigkeit: Kosten fehlen');
  runMana(s, seat, s.objs[src.id], src.abil[opt], src.own[opt]);
}

// ---------------------------------------------------------------------------------------------------------------
// What a player can do; auto-pass

/** Legal actions of seat now (only with priority): [{type, id, face?, ab?, label}]. Always includes pass. */
export function legalActions(s, seat) {
  if (s.over || s.decision || s.turn.priority !== seat) return [];
  return readOnly(s, () => actionsOf(s, seat));
}
function actionsOf(s, seat) {
  const out = [{ type: 'pass', label: 'Weiter' }];
  const p = s.players[seat];
  const may = mayPlayStatics(s);
  const others = may.length ? [...s.exile, ...s.players.filter(x => x !== p).flatMap(x => x.graveyard), ...s.players.map(x => x.library[0]).filter(id => id != null)] : []; // 601.3b: cards you may play from elsewhere (top of a library: Courser of Kruphix)
  const adventures = s.exile.filter(id => (s.objs[id].onAdventure || s.objs[id].prepareOf != null || s.objs[id].foretold != null || s.objs[id].plotted != null || s.objs[id].warped != null || s.objs[id].airbent != null) && s.objs[id].owner === seat && !others.includes(id)); // 716.3d, 723.3c, 702.143a, 702.170d
  for (const id of [...p.hand, ...p.graveyard, ...s.command.filter(id => s.objs[id].owner === seat), ...others, ...adventures]) {
    const o = faceUp(s.objs[id]);
    for (const opt of spellOptions(s, o)) {
      const name = def(o.def).faces[opt.face].name;
      if (opt.type === 'play') {
        if ((ownLand(s, seat, o) || o.zone !== 'hand' && mayPlay(s, seat, id, may)) && sorceryTime(s, seat) && p.landsPlayed < landLimit(s, seat) && !cantPlayLand(s, seat, id)) out.push({ type: 'play', id, face: opt.face, label: `${name} spielen` });
      } else if (safe(() => castable(s, seat, o, opt, may))) {
        const f = def(o.def).faces[opt.face], alt = opt.alt ? altCostsOf(s, o, f).find(a => a.alt === opt.alt) : null; // disturb: the front face's keyword
        const free = opt.alt === 'Airbend' ? 'für {2}' : opt.alt === 'MayPlay' && (playPermission(s, seat, id, may, true).st.MayPlayWithoutManaCost === 'True' ? 'ohne Manakosten' : 'alternative Kosten');
        out.push({ type: 'cast', id, face: opt.face, ab: opt.ab, ...((alt || free) && { alt: opt.alt }), label: `${name} wirken${alt || free ? ` (${alt?.label || free || 'alternative Kosten'})` : ''}` });
      }
    }
  }
  const offered = new Set(out.map(a => a.id));
  for (const id of [...p.hand, ...s.command.filter(id => s.objs[id].owner === seat)]) { // M8: cards the engine can't cast are cast by hand
    if (offered.has(id)) continue;
    const o = s.objs[id], d = def(o.def);
    for (const f of d.mode === 'Split' || d.mode === 'Modal' ? [0, 1] : [0]) {
      if (manualCast(s, seat, o, f)) out.push({ type: 'cast', id, face: f, manual: true, label: `${d.faces[f].name} wirken (von Hand)` });
    }
  }
  for (const id of p.hand) if (safe(() => suspendable(s, seat, s.objs[id]))) out.push({ type: 'suspend', id, label: `${def(s.objs[id].def).name} aussetzen` });
  for (const id of [...p.hand, ...p.library.slice(0, 1)]) { const x = safe(() => exileActionFor(s, seat, s.objs[id])); if (x) out.push({ type: x.kind, id, label: `${def(s.objs[id].def).name} ${x.label}` }); }
  for (const id of s.battlefield) for (const door of safe(() => unlockable(s, seat, s.objs[id])) || []) out.push({ type: 'unlock', id, door, label: `${def(s.objs[id].def).faces[door].name} aufschließen ({${def(s.objs[id].def).faces[door].cost.join('}{')}})` });
  for (const e of safe(() => revertible(s, seat)) || []) out.push({ type: 'revert', ts: e.ts, id: e.revert.src, label: `${costLabel(e.revert.cost)} zahlen: Effekt von ${def(obj(s, e.revert.src)?.def)?.name || '?'} beenden` });
  for (const x of safe(() => ignorable(s, seat)) || []) out.push({ type: 'ignore', id: x.src.id, label: `${costLabel(x.st.IgnoreEffectCost)} zahlen: ${ch(s, x.src).name} bis zum Zugende ignorieren` });
  for (const id of s.battlefield) { const up = s.objs[id].hidden && safe(() => unmorphable(s, seat, s.objs[id])); if (up) out.push({ type: 'turnUp', id, label: `${def(s.objs[id].hidden.def).name} aufdecken (${up.cost})` }); }
  for (const id of [...s.battlefield, ...p.hand, ...p.graveyard, ...s.command.filter(id => s.objs[id].abilities?.length)]) { // abilities of cards in hand/graveyard: ActivationZone$; of effects
    const o = s.objs[id], theirs = (o.zone === 'battlefield' || o.effect) && o.ctrl !== seat;
    for (const x of theirs ? activatedAbilities(s, o).filter(x => x.params.Activator) : activatedAbilities(s, o)) {
      const label = `${ch(s, o).name}: ${x.params.SpellDescription || x.params.AB}`;
      if (safe(() => activatable(s, seat, o, x))) out.push({ type: 'activate', id, ab: x.ab, label, ...(x.mana && { mana: true }) });
      else if (gapsAt(o, o.face || 0, x.ab).length && safe(() => manualActivatable(s, seat, o, x))) out.push({ type: 'activate', id, ab: x.ab, manual: true, label: `${label} (von Hand)` });
      for (const alt of altCosts(s, seat, x)) if (safe(() => activatable(s, seat, o, { ...x, cost: parseCost(alt) }))) out.push({ type: 'activate', id, ab: x.ab, alt, label: `${label} (für ${costLabel(alt)})` });
    }
  }
  return out;
}

/** A card using an unsupported Forge feature in its targets or costs is not offered normally (it is offered by hand). */
function safe(fn) { try { return fn(); } catch (e) { if (e instanceof Ask || e instanceof Illegal) throw e; return false; } }

/** Arena-style auto-pass: halt only when the player can do something and wants to (stops, stack, full control). */
function autoPass(s, seat) {
  const p = s.players[seat];
  if (p.dummy) return true;
  if (p.settings.fullControl) return false;
  const top = s.stack.length && (s.objs[s.stack.at(-1)].ctrl === seat || (p.settings.oppRespond === false && s.turn.active !== seat)); // your own spell on top: let it resolve
  if (top) return true; // before listing actions: the answer is the same, and a hundred own triggers stay fast (Fuzz 179)
  if (legalActions(s, seat).filter(a => !a.mana).length <= 1) return true; // a mana ability alone is no reason to stop (Arena)
  if (s.stack.length) return false;
  return !p.settings.stops[s.turn.active === seat ? 'own' : 'opp'].includes(s.turn.step);
}

// ---------------------------------------------------------------------------------------------------------------
// Driving a game without a UI (tests, simulations)

/** Answer all decisions with their defaults and pass priority until `until(s)` or the game ends. */
export function autoplay(s, until = () => false, limit = 5000) {
  for (let i = 0; i < limit && !s.over && !until(s); i++) {
    s = s.decision ? answerDefault(s) : act(s, s.turn.priority, { type: 'pass' });
  }
  return s;
}

export { manaAbilities, COLORS };
