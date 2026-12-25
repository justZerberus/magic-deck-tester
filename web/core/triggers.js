// Triggered abilities (603). Engine code records events in s.events; before a player would receive priority the
// events are matched against Forge triggers (T: lines, keyword triggers, delayed triggers), and the triggered
// abilities go on the stack in APNAP order, each player ordering their own (603.3b).
// Leaves-the-battlefield triggers "look back in time" (603.10a): objects that left the battlefield since the last
// check (s.left, with their last known information) still see the events.
import { ch, hasKw, apnap, log, living, is, thisTurn, STEPS, opponents } from './state.js';
import { def } from './db.js';
import { ask, Illegal, BadAnswer } from './ask.js';
import { shuffle } from './rng.js';
import { obj, hooks } from './zones.js';
import { valid, amount, conditionsHold, CMP, chosenOf, defined, compare } from './forge/eval.js';
import { support } from './forge/registry.js';
import { chooseTargets, runtime, nodes, modeNodes, repeatModes, paramsOf, apiOf, execute, usedModes, noteModes, treeOf, targetOptions } from './forge/ability.js';
import { playerRef, isPlayerRef } from './ops.js';
import { kwTriggers } from './keywords.js';
import { activeStatics, readOnly } from './statics.js';

const Z = { Battlefield: 'battlefield', Graveyard: 'graveyard', Hand: 'hand', Library: 'library', Exile: 'exile', Stack: 'stack', Command: 'command' };
const zonesOf = v => (v || '').split(',').map(z => Z[z.trim()]).filter(Boolean);
const inZones = (v, zone) => !v || v === 'Any' || zonesOf(v).includes(zone);

export const PHASES = { untap: ['Untap'], upkeep: ['Upkeep'], draw: ['Draw'], main1: ['Main1', 'Main'], begincombat: ['BeginCombat'],
  attackers: ['Declare Attackers'], blockers: ['Declare Blockers'], firststrike: [], damage: ['Combat Damage'], endcombat: ['EndCombat'],
  main2: ['Main2', 'Main'], end: ['End of Turn', 'End Of Turn'], cleanup: ['Cleanup'] };
/** "ActivationPhases$ Upkeep->BeginCombat,Main2->Cleanup": is step one of them (ranges include both ends)? */
export function inPhases(step, spec) {
  const at = name => STEPS.findIndex(k => PHASES[k].includes(name.trim())), i = STEPS.indexOf(step);
  return spec.split(',').some(part => { const [a, b = a] = part.split('->'); return at(a) >= 0 && at(a) <= i && i <= (b.trim() ? at(b) : STEPS.length - 1); }); // "Upkeep->": from the upkeep on
}

/** 700.13: casting a spell, activating an ability or putting a trigger on the stack that targets an opponent, or a spell, permanent or graveyard card of theirs, is a crime. */
export function crime(s, seat, targets) {
  const theirs = r => { if (isPlayerRef(r)) return r !== playerRef(seat); const o = s.objs[r]; return !!o && (o.zone === 'graveyard' ? o.owner : ['battlefield', 'stack'].includes(o.zone) ? o.ctrl : seat) !== seat; };
  if (!targets.some(theirs)) return;
  const c = thisTurn(s).crimes ||= {};
  c[seat] = (c[seat] || 0) + 1;
  s.events.push({ type: 'CommitCrime', player: seat });
}
/** Record an event; it is matched against triggers before the next priority. */
export function emit(s, ev) { s.events.push(ev); }

// --- trigger modes -----------------------------------------------------------------------------------------------
// match(s, t, ev, ctx) -> data for the triggered ability (Forge's Triggered… objects) or null.
const MODES = {};
const COMMON = ['Execute', 'TriggerZones', 'OptionalDecider', 'CheckOnTriggeredCard', 'ManaSpent', 'ManaNotSpent', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone',
  'NoResolvingCheck', 'Secondary', 'Static', 'TriggerController', 'ActivationLimit', 'ResolvedLimit', 'NotThisAbility', 'OneOff', 'GameActivationLimit'];
function mode(name, params, event, match) {
  MODES[name] = { event, match };
  support(`trig:${name}`, ...[...COMMON, ...params].map(p => `trig:${name}.${p}`));
}
const v = (s, ref, expr, ctx) => !expr || (ref != null && valid(s, ref, expr, ctx));
const isRef = r => r != null;

mode('ChangesZone', ['ValidCard', 'Origin', 'Destination', 'ExcludedDestinations', 'ExcludedOrigins', 'ValidCause', 'InvertValidCause'], 'ChangesZone', (s, t, ev, ctx) => {
  if (!causeOk(s, t, ev, ev, ctx)) return null;
  if (!inZones(t.Origin, ev.origin) || !inZones(t.Destination, ev.destination) || (t.ExcludedDestinations && inZones(t.ExcludedDestinations, ev.destination)) || (t.ExcludedOrigins && inZones(t.ExcludedOrigins, ev.origin))) return null; // "leaves the battlefield other than to the graveyard"
  const ref = ev.origin === 'battlefield' || ev.id == null ? ev.old : ev.id; // 603.10a: leaving objects as they last existed
  if (!v(s, ref, t.ValidCard, ctx)) return null;
  return { Card: [ev.id ?? ev.old], CardLKICopy: [ev.destination === 'battlefield' ? ref : ev.old ?? ev.id], NewCardLKICopy: [ev.id ?? ev.old], CardController: [playerRef(obj(s, ref)?.ctrl ?? 0)] };
});
mode('Exiled', ['ValidCard', 'Origin', 'WhileKeyword'], 'ChangesZone', (s, t, ev, ctx) => { // "whenever a creature is exiled from the battlefield"
  if (ev.destination !== 'exile' || !inZones(t.Origin, ev.origin) || (t.WhileKeyword === 'Ability.Craft' && !ev.craft)) return null; // "while you're activating a craft ability" (Market Gnome)
  const ref = ev.origin === 'battlefield' || ev.id == null ? ev.old : ev.id;
  return v(s, ref, t.ValidCard, ctx) ? { Card: [ev.id ?? ev.old], CardLKICopy: [ev.old ?? ev.id] } : null;
});
/** ValidCause$: "enter … without being played" (Deep Gnome Terramancer: LandAbility, inverted), "a spell or ability you control exiles …" (Hero of Bretagard: SpellAbility.YouCtrl, by its source's controller). */
function causeOk(s, t, ev, m, ctx) {
  if (!t.ValidCause || t.ValidCause === 'True') return true;
  const by = m.byCtrl ?? (m.by != null ? obj(s, m.by)?.ctrl : null); // by: the effect's source or the resolving object (zones.js move)
  const hit = t.ValidCause === 'LandAbility' ? !!ev.played?.includes(m.id)
    : t.ValidCause === 'SpellAbility.YouCtrl' ? by === ctx.ctrl
    : t.ValidCause === 'SpellAbility.OppCtrl' ? by != null && opponents(s, ctx.ctrl).includes(by) // "a spell or ability an opponent controls causes …" (Sacred Ground)
    : (() => { throw new Error(`ValidCause nicht unterstützt: ${t.ValidCause}`); })();
  return hit !== (t.InvertValidCause === 'True');
}
mode('ChangesZoneAll', ['ValidCards', 'Origin', 'Destination', 'FirstTime', 'ValidCause', 'InvertValidCause'], 'ChangesZoneAll', (s, t, ev, ctx) => {
  const ids = ev.moves.filter(m => inZones(t.Origin, m.origin) && inZones(t.Destination, m.destination) && v(s, m.origin === 'battlefield' ? m.old : m.id ?? m.old, t.ValidCards, ctx)
    && causeOk(s, t, ev, m, ctx));
  if (ids.length && t.FirstTime === 'True') { // "for the first time each turn": no such card moved like this earlier this turn (Crawling Sensation)
    const now = new Set(ev.moves.map(m => m.id));
    if ((thisTurn(s).moved || []).some(([id, from, to]) => !now.has(id) && inZones(t.Origin, from) && inZones(t.Destination, to) && v(s, id, t.ValidCards, ctx))) return null;
  }
  return ids.length ? { Cards: ids.map(m => m.id ?? m.old), Old: ids.map(m => m.old ?? m.id), Amount: ids.length } : null; // Old: as they last existed there
});
const lastTurnOk = (s, t) => (!t.WerewolfTransformCondition || s.turn.lastSpells?.every(n => n === 0)) // "if no spells were cast last turn"
  && (!t.WerewolfUntransformCondition || s.turn.lastSpells?.some(n => n >= 2)); // "if a player cast two or more spells last turn"
mode('Phase', ['Phase', 'ValidPlayer', 'FirstUpkeep', 'FirstCombat', 'PhaseCount', 'WerewolfTransformCondition', 'WerewolfUntransformCondition', 'APlayerHasMostCardsInHand'], 'Phase', (s, t, ev, ctx) => !(t.FirstUpkeep === 'True' && ev.extra) &&
  !(t.APlayerHasMostCardsInHand === 'True' && (n => n.filter(k => k === Math.max(...n)).length !== 1)(living(s).map(x => s.players[x].hand.length))) && /* "if a player has more cards in hand than each other player" (Sokenzan Renegade) */ !(t.FirstCombat === 'True' && ev.count !== 1) && lastTurnOk(s, t) && // FirstCombat: "at the end of the first combat phase" (Zariel)
  !(t.PhaseCount && ev.count !== +t.PhaseCount) &&
  (t.Phase || 'Upkeep').split(',').some(p => (p.includes('->') ? inPhases(ev.step, p) : PHASES[ev.step].includes(p.trim()))) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null);
mode('Attacks', ['ValidCard', 'Attacked', 'Alone', 'FirstAttack', 'FirstCombat', 'ValidSource', 'TargetMin', 'TargetMax', 'DefendingPlayerPoisoned', 'AttackDifferentPlayers'], 'Attacks', // TargetMin/Max: written on the trigger, its Execute targets one creature anyway (The Tarrasque). ValidSource: unused by Forge's Attacks trigger (Tectonic Giant shares it with its BecomesTarget twin)
  (s, t, ev, ctx) => {
  if (!v(s, ev.attacker, t.ValidCard, ctx) || (t.Attacked && !v(s, ev.target, t.Attacked, ctx))) return null;
  if ((t.Alone && ev.count !== 1) || (t.FirstAttack === 'True' && !ev.first) || (t.FirstCombat === 'True' && ev.firstCombat === false)) return null;
  if (t.AttackDifferentPlayers === 'True' && !(ev.defenders || []).some(d => d !== ev.defender)) return null; // "~ and another creature attack different players" (Canal Courier)
  if (t.DefendingPlayerPoisoned === 'True' && !(s.players[ev.defender]?.poison > 0)) return null; // "if defending player is poisoned" (Septic Rats) // "attacks for the first time each turn", "during the first combat phase"
  return { Attacker: [ev.attacker], AttackerLKICopy: [ev.attacker], Card: [ev.attacker], Defender: [ev.target], DefendingPlayer: [playerRef(ev.defender)], Attacked: [ev.target],
    PlayersDefenders: (ev.defenders || []).map(playerRef) }; // melee (702.121a): the players attacked this combat
});
mode('AttackersDeclared', ['AttackingPlayer', 'ValidAttackers', 'AttackedTarget', 'ValidAttackersAmount', 'FirstCombat'], 'AttackersDeclared', (s, t, ev, ctx) => {
  if (!v(s, playerRef(ev.player), t.AttackingPlayer, ctx) || (t.FirstCombat === 'True' && ev.firstCombat === false)) return null; // "if it's the first combat phase of the turn"
  const idx = ev.attackers.map((a, i) => i).filter(i => v(s, ev.attackers[i], t.ValidAttackers, ctx) && v(s, ev.targets?.[i], t.AttackedTarget, ctx)); // "whenever enchanted player is attacked"
  const att = idx.map(i => ev.attackers[i]);
  if (t.ValidAttackersAmount && !CMP[t.ValidAttackersAmount.slice(0, 2)](att.length, +t.ValidAttackersAmount.slice(2))) return null; // "attacks you with two or more creatures"
  const tgts = [...new Set(idx.map(i => ev.targets[i]))];
  return att.length ? { Attackers: att, AttackingPlayer: [playerRef(ev.player)], AttackedTarget: tgts, PlayersAttackedTarget: tgts.filter(isPlayerRef), Amount: att.length } : null; // PlayersAttackedTarget: "the number of players being attacked" (Commander Liara Portyr)
});
mode('AttackersDeclaredOneTarget', ['AttackingPlayer', 'ValidAttackers', 'AttackedTarget', 'ValidAttackersAmount'], 'AttackersDeclaredOneTarget', (s, t, ev, ctx) => { // "whenever you attack a player": once for each player, planeswalker or battle attacked
  if (!v(s, playerRef(ev.player), t.AttackingPlayer, ctx) || !v(s, ev.target, t.AttackedTarget, ctx)) return null;
  const att = ev.attackers.filter(a => v(s, a, t.ValidAttackers, ctx));
  if (t.ValidAttackersAmount && !CMP[t.ValidAttackersAmount.slice(0, 2)](att.length, +t.ValidAttackersAmount.slice(2))) return null; // "two or more creatures you control attack a player" (Horn of the Mark)
  return att.length ? { Attackers: att, AttackingPlayer: [playerRef(ev.player)], AttackedTarget: [ev.target], Amount: att.length } : null;
});
mode('CommitCrime', ['ValidPlayer'], 'CommitCrime', (s, t, ev, ctx) => v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null);
mode('Shuffled', ['ValidPlayer', 'ShuffleFromEffect', 'ShuffleBySelfControlled'], 'Shuffled', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (t.ShuffleFromEffect !== 'True' || ev.by != null) && (t.ShuffleBySelfControlled !== 'True' || ev.by === ev.player) ? { Player: [playerRef(ev.player)] } : null)); // 701.24
for (const m of ['Crewed', 'Saddled']) mode(m, ['ValidCrew'], m, (s, t, ev, ctx) => { // "whenever this creature crews a Vehicle / saddles a Mount" (Canyon Vaulter, Tiana)
  const crew = ev.crew.filter(id => v(s, id, t.ValidCrew, ctx));
  return crew.length ? { Card: [ev.vehicle], CardLKICopy: [ev.vehicle], Crew: crew } : null;
});
mode('BlockersDeclared', [], 'BlockersDeclared', (s, t, ev) => ({ Blockers: ev.blockers, Attackers: ev.attackers })); // 509
mode('Blocks', ['ValidCard', 'ValidBlocked'], 'Blocks', (s, t, ev, ctx) =>
  v(s, ev.blocker, t.ValidCard, ctx) && v(s, ev.attacker, t.ValidBlocked, ctx) ? { Blocker: [ev.blocker], BlockerLKICopy: [ev.blocker], Attacker: [ev.attacker], Card: [ev.blocker] } : null);
mode('AttackerBlocked', ['ValidCard', 'ValidBlocker', 'ValidBlockerAmount'], 'AttackerBlocked', (s, t, ev, ctx) =>
  v(s, ev.attacker, t.ValidCard, ctx) && (!t.ValidBlocker || ev.blockers.some(b => v(s, b, t.ValidBlocker, ctx)))
  && (!t.ValidBlockerAmount || CMP[t.ValidBlockerAmount.slice(0, 2)](ev.blockers.filter(b => v(s, b, t.ValidBlocker, ctx)).length, +t.ValidBlockerAmount.slice(2))) /* "becomes blocked by two or more creatures" (Seifer) */ ? { Attacker: [ev.attacker], Blockers: ev.blockers, Card: [ev.attacker], DefendingPlayer: ev.defender != null ? [playerRef(ev.defender)] : [] } : null);
mode('AttackerBlockedByCreature', ['ValidCard', 'ValidBlocker'], 'Blocks', (s, t, ev, ctx) => // once per blocker
  v(s, ev.attacker, t.ValidCard, ctx) && v(s, ev.blocker, t.ValidBlocker, ctx) ? { Attacker: [ev.attacker], Blocker: [ev.blocker], Card: [ev.attacker] } : null);
// shortcut: ValidResult$ Highest never matches, until a card needs it
const dieOk = (vr, n) => !vr || (/^(EQ|NE|LT|LE|GT|GE)\d/.test(vr) ? CMP[vr.slice(0, 2)](n, +vr.slice(2)) : vr.split(',').map(Number).includes(n));
mode('RolledDie', ['ValidPlayer', 'ValidResult', 'ValidSides', 'Natural', 'Number'], 'RolledDie', (s, t, ev, ctx) =>
  v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (!t.ValidSides || +t.ValidSides === ev.sides) && (!t.Number || +t.Number === ev.number) && dieOk(t.ValidResult, t.Natural === 'True' ? ev.natural : ev.result)
    ? { Player: [playerRef(ev.player)], Result: ev.result } : null);
mode('RolledDieOnce', ['ValidPlayer'], 'RolledDieOnce', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], Result: ev.result, Results: ev.results || [ev.result] } : null));
mode('FlippedCoin', ['ValidPlayer', 'ValidResult'], 'FlippedCoin', (s, t, ev, ctx) =>
  v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (!t.ValidResult || t.ValidResult === ev.result) ? { Player: [playerRef(ev.player)] } : null);
mode('Transformed', ['ValidCard'], 'Transformed', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null)); // 701.27f "whenever this transforms into …"
mode('Clashed', ['ValidPlayer', 'Won'], 'Clashed', (s, t, ev, ctx) => v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (t.Won == null || (t.Won === 'True') === ev.won) ? { Player: [playerRef(ev.player)] } : null); // 701.30
mode('FlippedCoinOnce', ['ValidPlayer'], 'FlippedCoinOnce', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null));
mode('AttackerUnblockedOnce', ['ValidAttackingPlayer', 'ValidDefenders'], 'AttackerUnblockedOnce', (s, t, ev, ctx) =>
  v(s, playerRef(ev.player), t.ValidAttackingPlayer, ctx) && ev.targets.some(x => v(s, x, t.ValidDefenders, ctx)) ? { AttackingPlayer: [playerRef(ev.player)], Attackers: ev.attackers } : null);
mode('AttackerUnblocked', ['ValidCard', 'ValidDefender'], 'AttackerUnblocked', (s, t, ev, ctx) => (v(s, ev.attacker, t.ValidCard, ctx) && v(s, ev.target, t.ValidDefender, ctx) ? { Attacker: [ev.attacker], Card: [ev.attacker], Defender: [ev.target] } : null)); // ValidDefender$ Player: "attacks a player and isn't blocked" (Master of Cruelties)
/** "that targets …": one of the stack object's targets matches. */
const targetsOk = (s, id, tv, ctx) => !tv || Object.values(s.objs[id]?.targets || {}).flat().some(x => v(s, x, tv, ctx));
/** "a spell with a mana cost that contains {X}" / "an ability whose activation cost contains {X}" (Unbound Flourishing). */
const oneTarget = (s, id) => new Set(Object.values(s.objs[id]?.targets || {}).flat()).size === 1; // "that targets only a single …" (Zada, Bill Potts)
/** CanTargetOtherCondition$: "if you control one or more other creatures that spell could target" (Beamsplitter Mage). */
const canTargetOther = (s, id, cond, ctx) => {
  const o = s.objs[id], node = o && treeOf(o).find(x => x.p.ValidTgts && o.targets?.[x.key]?.length);
  if (!node) return false;
  const osa = runtime(s, o);
  osa.chain = [node.key];
  return targetOptions(s, osa, node.p, false).some(r => !o.targets[node.key].includes(r) && typeof r === 'number' && v(s, r, cond, ctx));
};
const xCost = (s, id) => { const o = s.objs[id]; return !!o && (o.ability ? /(^| )X( |$)/.test(paramsOf(def(o.def)?.faces[o.face || 0], o.ab)?.Cost || '') : !!ch(s, o).cost?.includes('X')); };
/** ActivatorThisTurnCastEach$: for some ValidCard alternative the spell is, the number of such spells its caster cast this turn compares. */
const castEach = (s, t, ev, ctx) => (t.ValidCard || 'Card').split(',').filter(alt => v(s, ev.card, alt, ctx)).some(alt =>
  CMP[t.ActivatorThisTurnCastEach.slice(0, 2)]((thisTurn(s).cast || []).filter(id => obj(s, id)?.ctrl === ev.player && v(s, id, alt, ctx)).length, +t.ActivatorThisTurnCastEach.slice(2)));
for (const [m, event] of [['SpellCast', 'SpellCast'], ['SpellCopy', 'SpellCopy'], ['SpellCastOrCopy', ['SpellCast', 'SpellCopy']]]) {
  mode(m, ['ValidCard', 'ValidSA', 'ValidSAonCard', 'ValidActivatingPlayer', 'ActivatorThisTurnCast', 'ActivatorThisTurnCastEach', 'TargetsValid', 'HasXManaCost', 'IsSingleTarget', 'CanTargetOtherCondition', 'NoColoredMana'], event, (s, t, ev, ctx) =>
    (t.HasXManaCost !== 'True' || xCost(s, ev.card)) && (t.NoColoredMana !== 'True' || !['W', 'U', 'B', 'R', 'G'].some(c => s.objs[ev.card]?.spent?.[c])) /* "if no colored mana was spent to cast it" (Void Mirror) */ && (!t.CanTargetOtherCondition || canTargetOther(s, ev.card, t.CanTargetOtherCondition, ctx)) && (t.IsSingleTarget !== 'True' || oneTarget(s, ev.card)) && v(s, ev.card, t.ValidCard, ctx) && v(s, ev.card, t.ValidSA?.replace(/^Spell\b/, 'Card'), ctx) && v(s, ev.card, t.ValidSAonCard?.replace(/^Spell\b/g, 'Card').replace(/,Spell\b/g, ',Card'), ctx) && v(s, playerRef(ev.player), t.ValidActivatingPlayer, ctx) && targetsOk(s, ev.card, t.TargetsValid, ctx)
    && (!t.ActivatorThisTurnCast || CMP[t.ActivatorThisTurnCast.slice(0, 2)](ev.nth, +t.ActivatorThisTurnCast.slice(2))) // "your second spell each turn"
    && (!t.ActivatorThisTurnCastEach || castEach(s, t, ev, ctx)) // "the first instant, the first sorcery or the first Otter spell you've cast this turn" (Alania)
      ? { Card: [ev.card], SpellAbility: [ev.card], Activator: [playerRef(ev.player)], Player: [playerRef(ev.player)] } : null);
}
/** "Whenever you cast a spell or activate an ability" (Unbound Flourishing, Grip of Chaos): ValidSA$ Activated matches abilities, the rest spells. */
mode('SpellAbilityCast', ['ValidSA', 'ValidActivatingPlayer', 'TargetsValid', 'HasXManaCost', 'ValidCard', 'IsSingleTarget'], 'SpellAbilityCast', (s, t, ev, ctx) => {
  const sa = ev.ability ?? ev.card, ok = !t.ValidSA || t.ValidSA.split(',').some(a => (ev.ability != null ? /^Activated\b|^SpellAbility\b/.test(a) && v(s, sa, a.replace(/^(SpellAbility|Activated)/, 'Card'), ctx)
    : !/^Activated\b/.test(a) && v(s, sa, a.replace(/^(Spell|SpellAbility)\b/, 'Card'), ctx)));
  return ok && (t.HasXManaCost !== 'True' || xCost(s, sa)) && (t.IsSingleTarget !== 'True' || oneTarget(s, sa)) && v(s, ev.source ?? ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidActivatingPlayer, ctx) && targetsOk(s, sa, t.TargetsValid, ctx)
    ? { Card: [ev.source ?? ev.card], SpellAbility: [sa], Activator: [playerRef(ev.player)], Player: [playerRef(ev.player)] } : null;
});
// "whenever a spell or ability is put onto the stack" as a copy (Grip of Chaos; 707.10)
mode('SpellAbilityCopy', ['IsSingleTarget'], ['SpellCopy', 'AbilityCopy'], (s, t, ev, ctx) => {
  const sa = ev.ability ?? ev.card;
  return t.IsSingleTarget !== 'True' || oneTarget(s, sa) ? { Card: [ev.source ?? ev.card], SpellAbility: [sa], Activator: [playerRef(ev.player)], Player: [playerRef(ev.player)] } : null;
});
// ValidSAonCard$ Activated.YouCtrl: "an ability of an artifact they control" (Avalanche of Sector 7); shortcut: that is the only Activated form in use, others aren't read
mode('AbilityCast', ['ValidCard', 'ValidActivatingPlayer', 'TargetsValid', 'ValidSA', 'ValidSAonCard'], 'AbilityCast', (s, t, ev, ctx) =>
  v(s, ev.source, t.ValidCard, ctx) && (t.ValidSAonCard !== 'Activated.YouCtrl' || obj(s, ev.source)?.ctrl === ev.player) && (!t.ValidSA || t.ValidSA.split(',').some(a => !/^Spell\b/.test(a) && v(s, ev.ability, a.replace(/^(SpellAbility|Activated)/, 'Card'), ctx))) && v(s, playerRef(ev.player), t.ValidActivatingPlayer, ctx) && targetsOk(s, ev.ability, t.TargetsValid, ctx)
    ? { Card: [ev.source], SpellAbility: [ev.ability], Activator: [playerRef(ev.player)] } : null);
// shortcut: the event is the ability going on the stack (Forge does the same), so a trigger whose targets can't be chosen never counts
mode('AbilityTriggered', ['ValidSpellAbility', 'ValidMode', 'ValidSource', 'TriggeredOwnAbility', 'ValidDestination'], 'AbilityTriggered', (s, t, ev, ctx) => {
  if (t.ValidSpellAbility === 'Triggered.LastChapter' && !ev.lastChapter) return null; // the only form in use (Historian's Boon)
  if (t.ValidMode && !t.ValidMode.split(',').includes(ev.mode)) return null;
  if (t.ValidDestination && !t.ValidDestination.toLowerCase().split(',').includes(String(ev.dest).toLowerCase())) return null;
  const causes = ev.cards.filter(c => (t.TriggeredOwnAbility !== 'True' || obj(s, c)?.id === obj(s, ev.source)?.id || c === ev.source) && v(s, c, t.ValidSource, ctx));
  return causes.length ? { SpellAbility: [ev.ability], Card: causes, Source: [ev.source] } : null;
});
mode('DamageDone', ['ValidSource', 'ValidTarget', 'CombatDamage', 'DamageAmount', 'ValidCause', 'TargetRelativeToCause', 'TargetRelativeToSource'], 'DamageDone', (s, t, ev, ctx) => {
  if (t.CombatDamage === 'True' && !ev.combat) return null;
  const tough = () => { const o = !isPlayerRef(ev.target) && obj(s, ev.target); return o ? (o.lki ? o : ch(s, o)).t ?? 0 : NaN; }; // "damage equal to that creature's toughness" (Taii Wakeen)
  if (t.DamageAmount && !CMP[t.DamageAmount.slice(0, 2)](ev.amount, t.DamageAmount.slice(2) === 'TargetToughness' ? tough() : amount(s, ctx, t.DamageAmount.slice(2)))) return null; // "deals 5 or more damage"
  if (t.CombatDamage === 'False' && ev.combat) return null;
  if (!v(s, ev.source, t.ValidSource, ctx) || !v(s, ev.target, t.ValidTarget, ctx)) return null;
  // "an instant or sorcery spell … that targets only a single creature deals damage to that creature" (Imodane): the cause is the spell dealing it; shortcut: no separate cause for abilities
  if (t.ValidCause && !v(s, ev.source, t.ValidCause.replace(/^Spell\b/, 'Card'), ctx)) return null;
  if (t.TargetRelativeToSource === 'Player.CardOwner' && String(ev.target) !== playerRef(obj(s, ev.source)?.owner)) return null; // "deals combat damage to its owner" (The Beast, Deathless Prince); shortcut: the only form on a DamageDone trigger
  if (t.TargetRelativeToCause && !(v(s, ev.target, t.TargetRelativeToCause.replace(/\.targetedBy$/, ''), ctx) && Object.values(obj(s, ev.source)?.targets || {}).flat().map(String).includes(String(ev.target)))) return null;
  return { Source: [ev.source], SourceLKICopy: [ev.source], Target: [ev.target], Card: [ev.source], DamageAmount: ev.amount, Amount: ev.amount };
});
/** 715.2d: a Saga's final chapter number, the greatest among its chapter abilities (Forge K:Chapter:N:…). */
const finalChapter = (s, o) => +(ch(s, o).keywords.find(k => k.startsWith('Chapter:'))?.split(':')[1] || 0);
/** "Whenever the final chapter ability of a Saga you control resolves" (Tom Bombadil, Narci): game.js resolveTop. shortcut: ValidSpellAbility$ reads Ability/Triggered/Activated and LastChapter only */
mode('AbilityResolves', ['ValidSource', 'ValidSpellAbility'], 'AbilityResolves', (s, t, ev, ctx) => {
  const [head, ...props] = (t.ValidSpellAbility || 'Ability').split(/[.+]/);
  if (head === 'SpellAbility' && props.join() === 'ManaAbility') return ev.mana && v(s, ev.card, t.ValidSource, ctx) ? { Card: [ev.card], Source: [ev.card], AmountManaProduced: ev.amount } : null; // 605.3: mana abilities resolve at once (Tyvar the Bellicose)
  if (ev.mana) return null;
  if ((head === 'Triggered' && !ev.trigger) || (head === 'Activated' && ev.trigger) || !['Ability', 'Triggered', 'Activated'].includes(head)) return null;
  if (props.some(x => x !== 'LastChapter') || (props.includes('LastChapter') && !ev.lastChapter) || !v(s, ev.card, t.ValidSource, ctx)) return null;
  return { Card: [ev.card], Source: [ev.card] };
});
support('valid:LastChapter');
/** 120.10: "whenever a creature … is dealt excess damage" (Toralf, God of Fury); ops.js dealDamages */
mode('ExcessDamage', ['ValidTarget', 'ValidSource', 'CombatDamage'], 'ExcessDamage', (s, t, ev, ctx) => {
  if ((t.CombatDamage === 'True' && !ev.combat) || (t.CombatDamage === 'False' && ev.combat)) return null;
  if (!v(s, ev.target, t.ValidTarget, ctx) || (t.ValidSource && !ev.sources.some(x => v(s, x, t.ValidSource, ctx)))) return null;
  return { Target: [ev.target], Card: [ev.target], Source: ev.sources, DamageAmount: ev.amount, Amount: ev.amount };
});
mode('ExcessDamageAll', ['ValidTarget', 'CombatDamage'], 'ExcessDamageAll', (s, t, ev, ctx) => {
  const hit = ev.excess.filter(e => (t.CombatDamage !== 'True' || e.combat) && (t.CombatDamage !== 'False' || !e.combat) && v(s, e.target, t.ValidTarget, ctx));
  return hit.length ? { Targets: hit.map(e => e.target), DamageAmount: hit.reduce((a, e) => a + e.amount, 0) } : null;
});
const batch = (s, t, ev, ctx) => ev.deals.filter(d => (t.CombatDamage !== 'True' || d.combat) && (t.CombatDamage !== 'False' || !d.combat) && v(s, d.source, t.ValidSource, ctx) && v(s, d.target, t.ValidTarget, ctx));
const sum = ds => ds.reduce((n, d) => n + d.amount, 0);
mode('DamageDoneOnce', ['ValidSource', 'ValidTarget', 'CombatDamage', 'DamageAmount'], 'DamageBatch', (s, t, ev, ctx) => { // once per recipient
  const ds = batch(s, t, ev, ctx);
  if (t.DamageAmount && ds.length && !CMP[t.DamageAmount.slice(0, 2)](sum(ds), amount(s, ctx, t.DamageAmount.slice(2)))) return null; // "deals 4 or more damage" (Spinneret and Spiderling)
  return ds.length ? { Sources: [...new Set(ds.map(d => d.source))], Target: [ds[0].target], TargetLKICopy: [ds[0].target], DamageAmount: sum(ds), Amount: sum(ds) } : null;
});
mode('DamagePreventedOnce', ['ValidTarget', 'ValidSource'], 'DamagePrevented', (s, t, ev, ctx) => (v(s, ev.target, t.ValidTarget, ctx) && (!t.ValidSource || ev.sources.some(id => v(s, id, t.ValidSource, ctx)))
  ? { Target: [ev.target], DamageAmount: ev.amount, Amount: ev.amount } : null)); // once per recipient and damage event (615)
mode('DamageDealtOnce', ['ValidSource', 'ValidTarget', 'CombatDamage', 'AtLeastOneInstance'], 'DamageDealtBatch', (s, t, ev, ctx) => { // once per source
  const ds = batch(s, t, ev, ctx), per = new Map(ds.map(d => [String(d.target), 0]));
  for (const d of ds) per.set(String(d.target), per.get(String(d.target)) + d.amount);
  if (t.AtLeastOneInstance && ![...per.values()].some(n => CMP[t.AtLeastOneInstance.slice(0, 2)](n, +t.AtLeastOneInstance.slice(2)))) return null; // "if at least one permanent or player was dealt exactly 2 damage this way" (Matoc)
  return ds.length ? { Source: [ds[0].source], SourceLKICopy: [ds[0].source], Card: [ds[0].source], Targets: ds.map(d => d.target), Target: ds.map(d => d.target), DamageAmount: sum(ds), Amount: sum(ds) } : null;
});
mode('DamageAll', ['ValidSource', 'ValidTarget', 'CombatDamage'], 'DamageAll', (s, t, ev, ctx) => { // once per damage event, however many sources and recipients
  const ds = batch(s, t, ev, ctx), targets = [...new Set(ds.map(d => d.target))];
  return ds.length ? { Sources: [...new Set(ds.map(d => d.source))], Targets: targets, PlayersTargets: targets.filter(isPlayerRef), DamageAmount: sum(ds), Amount: sum(ds) } : null;
});
support('count:TriggeredPlayersTargets.Amount');
mode('MilledAll', ['ValidPlayer', 'ValidCard'], 'MilledAll', (s, t, ev, ctx) => {
  const ms = ev.mills.filter(m => v(s, playerRef(m.player), t.ValidPlayer, ctx) && v(s, m.card, t.ValidCard, ctx));
  return ms.length ? { Cards: ms.map(m => m.card), Player: [...new Set(ms.map(m => playerRef(m.player)))], Amount: ms.length } : null;
});
mode('Milled', ['ValidPlayer', 'ValidCard'], 'MilledOne', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null)); // Glowing One
mode('MilledOnce', ['ValidPlayer', 'ValidCard'], 'MilledOnce', (s, t, ev, ctx) => {
  const ids = ev.cards.filter(id => v(s, id, t.ValidCard, ctx));
  return ids.length && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Cards: ids, Player: [playerRef(ev.player)], Amount: ids.length } : null;
});
/** "Whenever one or more … become tapped" (Deeproot Pilgrimage) and "whenever you untap one or more permanents during your untap step" (The Millennium Calendar): one batch per collection. */
mode('TapAll', ['ValidCards'], 'TapAll', (s, t, ev, ctx) => { const ids = ev.cards.filter(id => v(s, id, t.ValidCards, ctx)); return ids.length ? { Cards: ids, Amount: ids.length } : null; });
mode('UntapAll', ['ValidCards', 'ValidPlayer', 'Phase', 'PlayerTurn'], 'UntapAll', (s, t, ev, ctx) => {
  if (t.Phase && !t.Phase.split(',').some(p => PHASES[ev.step]?.includes(p.trim()))) return null;
  if (t.PlayerTurn === 'True' && s.turn.active !== ctx.ctrl) return null;
  const ids = ev.cards.filter(id => v(s, id, t.ValidCards, ctx) && v(s, playerRef(s.objs[id]?.ctrl ?? -1), t.ValidPlayer, ctx));
  return ids.length ? { Cards: ids, Amount: ids.length } : null;
});
mode('TokenCreatedOnce', ['ValidToken', 'OnlyFirst'], 'TokenCreatedOnce', (s, t, ev, ctx) => { if (t.OnlyFirst && !ev.first?.some(p => v(s, p, t.OnlyFirst, ctx))) return null; const ids = ev.cards.filter(id => v(s, id, t.ValidToken, ctx)); return ids.length ? { Cards: ids, Amount: ids.length } : null; });
mode('SacrificedOnce', ['ValidCard', 'ValidPlayer'], 'SacrificedOnce', (s, t, ev, ctx) => {
  const sc = ev.sacs.filter(e => v(s, e.old, t.ValidCard, ctx) && v(s, playerRef(e.player), t.ValidPlayer, ctx));
  return sc.length ? { Cards: sc.map(e => e.old), Amount: sc.length, Player: [...new Set(sc.map(e => playerRef(e.player)))] } : null;
});
mode('LifeLostAll', ['ValidPlayer', 'ValidAmountEach'], 'LifeLostAll', (s, t, ev, ctx) => { // "whenever one or more opponents (each) lose (exactly 1) life"
  const by = {};
  for (const e of ev.losses) if (v(s, playerRef(e.player), t.ValidPlayer, ctx)) by[e.player] = (by[e.player] || 0) + e.amount;
  const seats = Object.keys(by).filter(k => !t.ValidAmountEach || CMP[t.ValidAmountEach.slice(0, 2)](by[k], +t.ValidAmountEach.slice(2)));
  return seats.length ? { Player: seats.map(k => playerRef(+k)), Amount: seats.reduce((n, k) => n + by[k], 0) } : null;
});
mode('CounterTypeAddedAll', ['ValidObject', 'FirstTime'], 'CounterTypeAddedAll', (s, t, ev, ctx) => (!isPlayerRef(ev.card) && v(s, ev.card, t.ValidObject, ctx) && (!t.FirstTime || ev.first) ? { Object: [ev.card], Card: [ev.card], Amount: ev.amount } : null));
mode('BecomeMonarch', ['ValidPlayer', 'BeginTurn'], 'BecomeMonarch', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (t.BeginTurn !== 'You' || s.turn.monarchAtStart === ctx.ctrl) ? { Player: [playerRef(ev.player)] } : null)); // BeginTurn$ You: "if you were the monarch as the turn began" (Knights of the Black Rose)
mode('TakesInitiative', ['ValidPlayer'], 'TakesInitiative', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null)); // 727.2
mode('Forage', ['ValidPlayer'], 'Forage', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null)); // 701.61
mode('Vote', ['List'], 'Vote', (s, t, ev, ctx) => { // "whenever players finish voting" (Model of Unity, Grudge Keeper): opponents who voted for a choice you voted for, or for one you didn't
  const mine = new Set(ev.votes.filter(([q]) => q === ctx.ctrl).map(x => x[1])), opp = ev.votes.filter(([q]) => q !== ctx.ctrl && opponents(s, ctx.ctrl).includes(q));
  const by = same => [...new Set(opp.filter(x => mine.has(x[1]) === same).map(([q]) => playerRef(q)))];
  return { OpponentVotedSame: by(true), OpponentVotedDiff: by(false), PlayersOpponentVotedDiff: by(false) };
});
mode('PhaseOutAll', ['ValidCards'], 'PhaseOutAll', (s, t, ev, ctx) => { const hit = ev.cards.filter(c => v(s, c, t.ValidCards, ctx)); return hit.length ? { Cards: hit } : null; }); // 702.26, once for all at a time
mode('PhaseIn', ['ValidCard'], 'PhaseIn', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null)); // 702.26
// shortcut: a Static$ ForReveal trigger ("reveal it as you draw it", Inquisitor Eisenhorn) runs after the effect that drew; a card that effect already discarded may be missed. Upgrade: run it inside draw()
mode('Drawn', ['ValidCard', 'ValidPlayer', 'Number', 'FirstCardInDrawStep', 'ForReveal'], 'Drawn', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (!t.Number || +t.Number === ev.number)
  && (!t.FirstCardInDrawStep || (t.FirstCardInDrawStep === 'True') === !!ev.firstInStep) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
mode('Scry', ['ValidPlayer', 'ToBottom'], 'Scry', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (t.ToBottom !== 'True' || ev.bottom > 0) // 701.22b: scry 0 is no scry
  ? { Player: [playerRef(ev.player)], ScryNum: ev.amount, ScryBottom: ev.bottom, Amount: ev.amount } : null));
mode('FacesDilemma', ['ValidPlayer'], 'FacesDilemma', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null));
mode('Proliferate', ['ValidPlayer'], 'Proliferate', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null));
mode('Surveil', ['ValidPlayer'], 'Surveil', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], Amount: ev.amount } : null));
mode('LifeGained', ['ValidPlayer', 'FirstTime', 'ValidSource', 'Spell'], 'LifeGained', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (!t.FirstTime || ev.first)
  && (!t.ValidSource || (ev.source != null && v(s, ev.source, t.ValidSource, ctx))) && (t.Spell !== 'True' || ev.spell) ? { Player: [playerRef(ev.player)], LifeAmount: ev.amount, Amount: ev.amount } : null));
mode('LosesGame', ['ValidPlayer'], 'LosesGame', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, { ...ctx, lookBack: true }) ? { Player: [playerRef(ev.player)] } : null));
mode('PayLife', ['ValidPlayer'], 'PayLife', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], LifeAmount: ev.amount, Amount: ev.amount } : null)); // 119.4
mode('LifeLost', ['ValidPlayer', 'FirstTime'], 'LifeLost', (s, t, ev, ctx) => ((!t.FirstTime || ev.first) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], LifeAmount: ev.amount, Amount: ev.amount } : null));
mode('DungeonCompleted', ['ValidPlayer'], 'DungeonCompleted', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null)); // 309.7
// Origin$ Any | Destination$ Battlefield on four cards (Trail of Crumbs) mean nothing here: a sacrificed permanent always goes from the battlefield to the graveyard (701.21a)
mode('PayCumulativeUpkeep', ['ValidCard', 'Paid'], 'PayCumulativeUpkeep', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (t.Paid == null || (t.Paid === 'True') === ev.paid) ? { Card: [ev.card], Player: [playerRef(ev.player)], PayingMana: ev.mana } : null)); // 702.24
mode('Sacrificed', ['ValidCard', 'ValidPlayer', 'Origin', 'Destination'], 'Sacrificed', (s, t, ev, ctx) => (v(s, ev.old, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.id ?? ev.old], CardLKICopy: [ev.old] } : null));
mode('Destroyed', ['ValidCards', 'ValidCard', 'ValidCauser'], 'Destroyed', (s, t, ev, ctx) => (v(s, ev.old, t.ValidCards ?? t.ValidCard, ctx) && (!t.ValidCauser || (ev.causer != null && v(s, playerRef(ev.causer), t.ValidCauser, ctx)))
  ? { Card: [ev.id ?? ev.old], CardLKICopy: [ev.old], Causer: ev.causer != null ? [playerRef(ev.causer)] : [] } : null)); // "a spell or ability an opponent controls destroys" (Karmic Justice)
// Produced$: "tapped for {C}", "for mana of the chosen color"
const producedOk = (s, t, ev, ctx) => !t.Produced || [].concat(ev.produced || []).some(c => String(c).includes(t.Produced === 'ChosenColor' ? chosenOf(s, ctx).color : t.Produced));
mode('TapsForMana', ['ValidCard', 'Activator', 'Produced'], 'TapsForMana', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.Activator, ctx) && producedOk(s, t, ev, ctx)
  ? { Card: [ev.card], Activator: [playerRef(ev.player)], Player: [playerRef(ev.player)], Produced: ev.produced } : null));
mode('ManaAdded', ['ValidSource', 'ValidSA', 'Produced', 'Player'], 'ManaAdded', (s, t, ev, ctx) => // "whenever a land's ability causes you to add mana"
  v(s, ev.source, t.ValidSource, ctx) && (!t.ValidSA || /!ManaAbility/.test(t.ValidSA) !== ev.manaAbility) && producedOk(s, t, ev, ctx) && v(s, playerRef(ev.player), t.Player, ctx)
    ? { Card: [ev.source], Player: [playerRef(ev.player)], Produced: ev.produced } : null);
mode('Foretell', ['ValidCard', 'ValidPlayer'], 'Foretell', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
mode('BecomesPlotted', ['ValidCard', 'ValidPlayer'], 'BecomesPlotted', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
mode('BecomeMonstrous', ['ValidCard'], 'BecomeMonstrous', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card], Amount: ev.amount } : null)); // 701.37c
mode('ClassLevelGained', ['ValidCard', 'ClassLevel'], 'ClassLevelGained', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (!t.ClassLevel || +t.ClassLevel === ev.level) ? { Card: [ev.card] } : null)); // 717.2a
mode('DayTimeChanges', [], 'DayTimeChanges', () => ({})); // 732.1a
mode('RingTemptsYou', ['ValidCard', 'ValidPlayer'], 'RingTemptsYou', (s, t, ev, ctx) => ((!t.ValidCard || (ev.card != null && v(s, ev.card, t.ValidCard, ctx))) && v(s, playerRef(ev.player), t.ValidPlayer, ctx)
  ? { Card: ev.card != null ? [ev.card] : [], Player: [playerRef(ev.player)] } : null)); // 701.54d
mode('Connives', ['ValidCard'], 'Connives', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
mode('Explores', ['ValidCard', 'ValidExplored'], 'Explores', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (!t.ValidExplored || (ev.explored != null && v(s, ev.explored, t.ValidExplored, ctx)))
  ? { Card: [ev.card], Explored: ev.explored != null ? [ev.explored] : [], Player: [playerRef(ev.player)] } : null));
mode('Mutates', ['ValidCard'], 'Mutates', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null)); // 702.140d
mode('Discarded', ['ValidCard', 'ValidPlayer', 'ValidCause'], 'Discarded', (s, t, ev, ctx) => {
  if (t.ValidCause && (t.ValidCause !== 'SpellAbility.OppCtrl' ? (() => { throw new Error(`ValidCause nicht unterstützt: ${t.ValidCause}`); })() : ev.by == null || ev.by === ctx.ctrl)) return null; // "when a spell or ability an opponent controls causes you to discard this card" (Orvar)
  return v(s, ev.id, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.id], Player: [playerRef(ev.player)] } : null;
});
mode('DiscardedAll', ['ValidPlayer', 'ValidCard'], 'DiscardedAll', (s, t, ev, ctx) => {
  const ids = v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? ev.cards.filter(id => v(s, id, t.ValidCard, ctx)) : [];
  return ids.length ? { Cards: ids, Amount: ids.length, Player: [playerRef(ev.player)] } : null;
});
// ValidCause$ SpellAbility.YouCtrl: "whenever you turn a permanent face up" (Growing Dread); shortcut: only the YouCtrl part is read, as in every such card
mode('TurnFaceUp', ['ValidCard', 'ValidCause'], 'TurnFaceUp', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (!/YouCtrl/.test(t.ValidCause || '') || ev.by === ctx.ctrl) ? { Card: [ev.card] } : null)); // 708.8
mode('Countered', ['ValidCard', 'ValidCause', 'ValidSA'], 'Countered', (s, t, ev, ctx) => (v(s, ev.old, t.ValidCard, ctx) && v(s, ev.old, t.ValidSA, ctx) && (!t.ValidCause || (ev.cause != null && v(s, ev.cause, t.ValidCause.replace(/^SpellAbility/, 'Card'), ctx))) ? { Card: [ev.id ?? ev.old] } : null));
// CounterAmount$ EQ12: one of the counter totals passed on the way (Forge counts each counter added).
const passes = (ev, spec) => { const cmp = CMP[spec.slice(0, 2)], n = +spec.slice(2); for (let k = ev.total - ev.amount + 1; k <= ev.total; k++) if (cmp(k, n)) return true; return false; };
mode('CounterAdded', ['ValidCard', 'CounterType', 'CounterAmount', 'ValidSource'], 'CounterAdded', (s, t, ev, ctx) => (!isPlayerRef(ev.card) && v(s, ev.card, t.ValidCard, ctx) && (!t.CounterType || t.CounterType === ev.kind) && (!t.ValidSource || v(s, playerRef(ev.by), t.ValidSource, ctx))
  && (!t.Chapter || (ev.total - ev.amount < t.Chapter && t.Chapter <= ev.total && !(s.objs[ev.card]?.readAhead === s.turn.n && ev.total !== t.Chapter))) && (!t.CounterAmount || passes(ev, t.CounterAmount)) ? { Card: [ev.card], Amount: ev.amount } : null)); // 715.2c: chapters passed; 702.155a read ahead: only the chosen chapter the turn it entered
mode('CounterAddedOnce', ['ValidCard', 'CounterType', 'ValidSource', 'ValidPlayer'], 'CounterAdded', (s, t, ev, ctx) => ((t.ValidPlayer ? isPlayerRef(ev.card) && v(s, ev.card, t.ValidPlayer, ctx) : !isPlayerRef(ev.card) && v(s, ev.card, t.ValidCard, ctx)) // ValidPlayer$: "whenever you get one or more {E}" && (!t.CounterType || t.CounterType === ev.kind) && (!t.ValidSource || v(s, playerRef(ev.by), t.ValidSource, ctx))
  ? { Card: [ev.card], Amount: ev.amount, Source: [playerRef(ev.by)] } : null)); // "whenever you put one or more counters"
// "whenever you put one or more counters on a permanent or player"; shortcut: once per counter kind, Forge once for all kinds put at once (rare)
mode('CounterAddedAll', ['CounterType', 'Valid', 'ValidSource'], 'CounterAddedBatch', (s, t, ev, ctx) => { // "whenever you put one or more +1/+1 counters on one or more Humans you control" (Invisible Woman)
  const hits = ev.adds.filter(a => (!t.CounterType || t.CounterType === a.kind) && v(s, a.card, t.Valid, ctx));
  return hits.length && v(s, playerRef(ev.by), t.ValidSource, ctx) ? { Objects: [...new Set(hits.map(a => a.card))], Amount: hits.reduce((n, a) => n + a.amount, 0), Source: [playerRef(ev.by)] } : null;
});
mode('CounterPlayerAddedAll', ['ValidObject', 'ValidSource'], 'CounterAdded', (s, t, ev, ctx) => (v(s, ev.card, t.ValidObject, ctx) && v(s, playerRef(ev.by), t.ValidSource, ctx)
  ? { Object: [ev.card], Amount: ev.amount, Source: [playerRef(ev.by)], CounterMap: { [ev.kind]: ev.amount } } : null)); // CounterMap: TriggeredCounterMap$ (Captain Marvel)
mode('UnlockDoor', ['ValidPlayer', 'ValidCard', 'ThisDoor'], 'UnlockDoor', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && v(s, ev.card, t.ValidCard, ctx) && (t.ThisDoor !== 'True' || t.Door === ev.door) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null)); // 709.5h
mode('FullyUnlock', ['ValidPlayer', 'ValidCard'], 'FullyUnlock', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) && v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null)); // 709.5i
mode('LandPlayed', ['ValidCard', 'ValidSA', 'Origin', 'ValidActivatingPlayer'], 'LandPlayed', (s, t, ev, ctx) => (inZones(t.Origin, ev.origin) && v(s, playerRef(ev.player), t.ValidActivatingPlayer, ctx) && v(s, ev.card, t.ValidCard, ctx) && v(s, ev.card, t.ValidSA?.replace(/^SpellAbility\b/, 'Card'), ctx) ? { Card: [ev.card] } : null));
mode('TokenCreated', ['ValidToken', 'ValidPlayer'], 'TokenCreated', (s, t, ev, ctx) => (v(s, ev.card, t.ValidToken, ctx) && (!t.ValidPlayer || (s.objs[ev.card] && v(s, playerRef(s.objs[ev.card].ctrl), t.ValidPlayer, ctx))) ? { Card: [ev.card] } : null));
mode('Exerted', ['ValidCard', 'ValidPlayer'], 'Exerted', (s, t, ev, ctx) => // 701.43
  (v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
/** ValidSource$ of a targeting trigger: "Activated"/"Triggered" is about the ability on the stack, the rest about its source card. */
const targetSource = (s, t, ev, ctx) => (/^(Activated|Triggered)\b/.test(t.ValidSource || '') ? v(s, ev.sa, t.ValidSource, ctx) : v(s, ev.source, t.ValidSource, ctx));
mode('BecomesTarget', ['ValidTarget', 'ValidSource', 'SourceType', 'FirstTime', 'Valiant'], 'BecomesTarget', (s, t, ev, ctx) => {
  if (!v(s, ev.target, t.ValidTarget, ctx) || !targetSource(s, t, ev, ctx)) return null;
  if ((t.FirstTime === 'True' && !ev.first) || (t.Valiant === 'True' && !ev.valiant)) return null;
  if (t.SourceType === 'Spell' && !ev.spell) return null;
  return { Target: [ev.target], Source: [ev.source], SourceSA: [ev.sa], SpellAbility: [ev.sa] };
});
mode('BecomesTargetOnce', ['ValidTarget', 'ValidSource', 'ValidCause'], 'BecomesTargetOnce', (s, t, ev, ctx) => { // "whenever one or more … become the target of …"
  const ids = ev.targets.filter(r => v(s, r, t.ValidTarget, ctx));
  return ids.length && targetSource(s, t, ev, ctx) && (!t.ValidCause || v(s, ev.cause, t.ValidCause, ctx)) ? { Targets: ids, Source: [ev.source], SourceSA: [ev.sa], SpellAbility: [ev.sa] } : null;
});
for (const [m, key] of [['FightOnce', 'Fighters'], ['AttackerBlockedOnce', 'Attackers']]) mode(m, ['ValidCard'], m, (s, t, ev, ctx) => { const ids = ev.cards.filter(id => v(s, id, t.ValidCard, ctx)); return ids.length ? { [key]: ids, Cards: ids } : null; });
mode('CounterRemoved', ['ValidCard', 'CounterType', 'NewCounterAmount', 'ValidPlayer'], 'CounterRemoved', (s, t, ev, ctx) => // once per counter (ops.js removeCounters)
  v(s, ev.card, t.ValidCard, ctx) && (!t.CounterType || t.CounterType === ev.kind) && (t.NewCounterAmount == null || +t.NewCounterAmount === ev.left) && (!t.ValidPlayer || (ev.by != null && v(s, playerRef(ev.by), t.ValidPlayer, ctx))) ? { Card: [ev.card] } : null); // ValidPlayer: "whenever you remove a time counter" (Watcher of Hours)
mode('Enlisted', ['ValidCard', 'ValidEnlisted'], 'Enlisted', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, ev.enlisted, t.ValidEnlisted, ctx) ? { Card: [ev.card], Enlisted: [ev.enlisted] } : null)); // "whenever ~ enlists a creature" (Guardian of New Benalia)
mode('Mentored', ['ValidSource', 'ValidCard'], 'Mentored', (s, t, ev, ctx) => (v(s, ev.source, t.ValidSource, ctx) && v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card], CardLKICopy: [ev.card], Source: [ev.source] } : null)); // "whenever equipped creature mentors a creature" (Aegis of the Legion)
mode('GiveGift', ['ValidPlayer'], 'GiveGift', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null)); // "whenever you give a gift" (Jolly Gerbils)
mode('Discover', ['ValidPlayer'], 'Discover', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], Amount: ev.amount } : null));
mode('ManifestDread', ['ValidPlayer'], 'ManifestDread', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)], Cards: ev.cards, Card: ev.card != null ? [ev.card] : [] } : null)); // "whenever you manifest dread" (Paranormal Analyst)
mode('CounterRemovedOnce', ['ValidCard', 'CounterType'], 'CounterRemovedOnce', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (!t.CounterType || t.CounterType === ev.kind) ? { Card: [ev.card], Amount: ev.amount } : null)); // Chandra, Fire Artisan: "that much"
mode('Championed', ['ValidCard', 'ValidSource'], 'Championed', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && v(s, ev.source, t.ValidSource, ctx) ? { Card: [ev.card], Championed: [ev.card], Source: [ev.source] } : null)); // Mistbind Clique
mode('Fight', ['ValidCard'], 'Fighter', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Fighter: [ev.card], Card: [ev.card] } : null)); // "whenever a creature you control fights": once per creature (Foe-Razer Regent)
mode('ManaExpend', ['Amount', 'Player'], 'ManaExpend', (s, t, ev, ctx) => (ev.before < +t.Amount && ev.after >= +t.Amount && v(s, playerRef(ev.player), t.Player, ctx) ? { Player: [playerRef(ev.player)] } : null)); // 700.14 "whenever you expend 4"
// shortcut: ValidActivatingPlayer$ reads the tapped permanent's controller (who taps it nearly always), upgrade if a card taps others' permanents for a Taps trigger
mode('Taps', ['ValidCard', 'Attacker', 'ValidActivatingPlayer', 'ValidPlayer', 'Teamwork'], 'Taps', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (t.Attacker == null || (t.Attacker === 'True') === !!ev.attacker) && (t.Teamwork !== 'True' || ev.teamwork) && (!t.ValidPlayer || v(s, playerRef(ev.by), t.ValidPlayer, ctx)) // ValidPlayer$: who tapped it (Hylda)
  && v(s, playerRef(ev.player), t.ValidActivatingPlayer, ctx) ? { Card: [ev.card] } : null)); // Attacker$ False: "if it isn't being declared as an attacker" (Verity Circle)
mode('Regenerated', ['ValidCard', 'Shield'], 'Regenerated', (s, t, ev, ctx) => (t.Shield != null ? ev.shield === t.Shield : v(s, ev.card, t.ValidCard, ctx)) ? { Card: [ev.card], Regenerated: true } : null); // 701.19; Shield: a RegenerationAbility's delayed trigger
mode('Adapt', ['ValidCard'], 'Adapt', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null)); // 701.46
mode('Evolved', ['ValidCard'], 'Evolved', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null)); // 702.100b: "whenever this creature evolves" (Watchful Radstag)
mode('BecomesCrewed', ['ValidCard', 'FirstTimeCrewed', 'ValidCrewAmount'], 'BecomesCrewed', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (t.FirstTimeCrewed !== 'True' || ev.first) && (!t.ValidCrewAmount || ev.crew === +t.ValidCrewAmount) ? { Card: [ev.card], Vehicle: [ev.card], Crew: ev.crewers || [] } : null)); // 702.122e
mode('BecomesSaddled', ['ValidSaddled', 'FirstTimeSaddled'], 'BecomesSaddled', (s, t, ev, ctx) => (v(s, ev.card, t.ValidSaddled, ctx) && (t.FirstTimeSaddled !== 'True' || ev.first) ? { Card: [ev.card] } : null));
mode('Untaps', ['ValidCard'], 'Untaps', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null));
mode('Unattached', ['ValidAttachment', 'ValidObject'], 'Unattached', (s, t, ev, ctx) => (v(s, ev.attachment, t.ValidAttachment, ctx) && v(s, ev.object, t.ValidObject, ctx) ? { Attach: [ev.attachment], Object: [ev.object], Card: [ev.object] } : null));
mode('Attached', ['ValidSource', 'ValidTarget', 'TargetRelativeToSource'], 'Attached', (s, t, ev, ctx) => (v(s, ev.attachment, t.ValidSource, ctx) && v(s, ev.object, t.ValidTarget, ctx)
  && v(s, ev.object, t.TargetRelativeToSource, { ...ctx, src: ev.attachment }) ? { Source: [ev.attachment], Target: [ev.object] } : null)); // "with mana value less than or equal to that Aura's" (Eriette)
mode('SearchedLibrary', ['ValidPlayer', 'SearchOwnLibrary'], 'SearchedLibrary', (s, t, ev, ctx) => // 701.23
  v(s, playerRef(ev.player), t.ValidPlayer, ctx) && (t.SearchOwnLibrary !== 'True' || ev.player === ev.owner) ? { Player: [playerRef(ev.player)] } : null);
mode('BecomeRenowned', ['ValidCard'], 'BecomeRenowned', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) ? { Card: [ev.card] } : null));
mode('Exploited', ['ValidCard', 'ValidSource'], 'Exploited', (s, t, ev, ctx) => // 702.110b
  v(s, ev.card, t.ValidCard, ctx) && v(s, ev.source, t.ValidSource, ctx) ? { Card: [ev.card], CardLKICopy: [ev.card], Exploited: [ev.card], Source: [ev.source] } : null); // Exploited: "the exploited creature's toughness" (Profaner of the Dead)
/** "When you lose control of …" / "whenever an opponent gains control of a permanent from you": ValidOriginalController$ is the player who had it. */
mode('ChangesController', ['ValidCard', 'ValidOriginalController'], 'ChangesController', (s, t, ev, ctx) =>
  v(s, ev.card, t.ValidCard, ctx) && v(s, playerRef(ev.from), t.ValidOriginalController, ctx) ? { Card: [ev.card], OriginalController: [playerRef(ev.from)] } : null);
const FIRST_BY = { Taps: 'Card', CounterAddedOnce: 'Card', DamageDoneOnce: 'Target', DiscardedAll: '', Surveil: '', Investigated: '', Cycled: '' }; // modes whose FirstTime$ is counted here (the others set ev.first)
support(...Object.keys(FIRST_BY).map(k => `trig:${k}.FirstTime`));
mode('Cycled', ['ValidCard', 'ValidPlayer'], 'Cycled', (s, t, ev, ctx) => (v(s, ev.card, t.ValidCard, ctx) && (!t.ValidPlayer || v(s, playerRef(ev.player), t.ValidPlayer, ctx)) ? { Card: [ev.card], Player: [playerRef(ev.player)] } : null));
mode('Investigated', ['ValidPlayer'], 'Investigated', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null)); // 701.36
mode('NewTurn', [], 'NewTurn', () => ({}));
mode('TurnBegin', ['ValidPlayer'], 'NewTurn', (s, t, ev, ctx) => (v(s, playerRef(ev.player), t.ValidPlayer, ctx) ? { Player: [playerRef(ev.player)] } : null));

// --- keyword triggers (CardFactoryUtil in Forge) -----------------------------------------------------------------
/** Triggers a keyword adds: [{key, t, svars}] with Forge-style params. */
function keywordTriggers(kws) {
  const out = [];
  for (const k of kws) {
    const [name, arg] = k.split(':');
    if (name === 'Ward') out.push({ key: `K:${k}`, t: { Mode: 'BecomesTarget', ValidTarget: 'Card.Self', ValidSource: 'Card.OppCtrl,Emblem.OppCtrl', TriggerZones: 'Battlefield', Execute: 'WardCounter' },
      svars: { WardCounter: `DB$ Counter | Defined$ TriggeredSpellAbility | UnlessCost$ ${arg} | UnlessPayer$ TriggeredSpellAbilityController` } }); // 702.21
    if (name === 'Prowess') out.push({ key: `K:${k}`, t: { Mode: 'SpellCast', ValidCard: 'Card.nonCreature', ValidActivatingPlayer: 'You', TriggerZones: 'Battlefield', Execute: 'ProwessPump' },
      svars: { ProwessPump: 'DB$ Pump | Defined$ Self | NumAtt$ +1 | NumDef$ +1' } }); // 702.108
    if (name === 'Chapter') k.split(':')[2].split(',').forEach((exec, i) => out.push({ key: `K:${k}#${i}`, svars: {}, // 715.2b
      t: { Mode: 'CounterAdded', ValidCard: 'Card.Self', CounterType: 'LORE', Chapter: i + 1, TriggerZones: 'Battlefield', Execute: exec.trim() } }));
    [kwTriggers(k)].flat().forEach((kt, i) => kt && out.push({ key: i ? `K:${k}#${i}` : `K:${k}`, ...kt }));
  }
  return out;
}
support('valid:LandAbility', 'kw:Ward', 'kw:Prowess', 'kw:Chapter', 'static:Panharmonicon', ...['ValidMode', 'ValidCard', 'ValidCause', 'ValidActivator', 'Origin', 'Destination', 'ValidZone', 'ValidSource', 'ValidTarget', 'CombatDamage', 'ValidTurned', 'ValidPlayer'].map(p => `static:Panharmonicon.${p}`));

/** Triggers of an object (printed + keyword); each {key, t, svars}. */
export function triggersOf(s, o) {
  const c = o.lki ? o : ch(s, o);
  const face = def(o.def)?.faces[o.face || 0];
  if (!face) return [];
  const printed = o.effect ? (o.triggers || []).map((t, i) => ({ key: `E${i}`, t, svars: o.svars ? { ...face.svars, ...o.svars } : face.svars })) // an effect's own (Forge Effect$ Triggers$); a rules effect brings its svars (Paradigm)
    : (c.noAbilities ? [] : face.triggers).map((t, i) => ({ key: `T${i}`, t, svars: o.stored ? { ...face.svars, ...o.stored } : face.svars })); // StoreSVar values in its conditions (Desert Were-Worm)
  return [...printed, ...(c.grantedTriggers || []), ...keywordTriggers(c.keywords || [])];
}

/** 603.4 intervening "if" (Forge CheckSVar / IsPresent conditions on the trigger). */
export const conditionHolds = (s, t, sa) => conditionsHold(s, sa, t);

/** Zones a trigger works from: TriggerZones$, else the battlefield; "when you cast this spell" works on the stack (601.2i). */
const homeZones = t => (t.TriggerZones || t.ActiveZones ? zonesOf(t.TriggerZones || t.ActiveZones) : /^SpellCast/.test(t.Mode) && /Card\.Self/.test(t.ValidCard || '') ? ['stack']
  : t.Mode === 'Discarded' && t.ValidCard === 'Card.Self' ? ['graveyard', 'exile'] : ['battlefield']); // "when you discard this card": seen where it went (madness: exile; Metrognome)

/** Objects whose triggers can see the current events: battlefield, objects that just left it (LKI), other zones on request. */
function candidates(s) {
  const out = [];
  for (const id of s.battlefield) out.push({ o: s.objs[id], zone: 'battlefield' });
  for (const id of s.left) if (s.lki[id]) out.push({ o: s.lki[id], zone: 'battlefield' });
  for (const id of s.command) if (s.objs[id].effect && s.objs[id].triggers?.length) out.push({ o: s.objs[id], zone: 'command' });
  const granted = new Set(s.effects.filter(e => e.mod?.AddTrigger).flatMap(e => e.ids)); // an exiled card that gained a trigger (Alaundo the Seer)
  for (const o of Object.values(s.objs)) {
    if (o.zone === 'battlefield' || o.ability || o.effect) continue; // effects were added above, with their own triggers
    const f = def(o.def)?.faces[o.face || 0];
    if (granted.has(o.id) || f?.triggers.some(t => homeZones(t).some(z => z !== 'battlefield')) || (o.zone === 'stack' && ch(s, o).keywords.some(k => k === 'Storm' || k === 'Gravestorm' || k === 'Cascade' || k === 'Demonstrate' || k.startsWith('Replicate:') || k.startsWith('Casualty:') || k.startsWith('Ripple:') || k === 'Conspire')) || (o.zone === 'hand' && f?.keywords.some(k => k.startsWith('Miracle:'))) ||
      (o.zone === 'exile' && (hasKw(ch(s, o), 'Suspend') || hasKw(ch(s, o), 'Madness'))) || (o.zone === 'graveyard' && f?.keywords.some(k => k.startsWith('Recover:') || k.startsWith('Haunt:'))) || (o.zone === 'exile' && o.haunting != null)) out.push({ o, zone: o.zone }); // haunt: 702.55
  }
  return out;
}

/** 603.2d Panharmonicon-like statics: "… causes a triggered ability of a permanent you control to trigger, it triggers an additional time". */
function extraTriggers(s, o, t, ev) {
  if (o.lki) return 0;
  const spell = ['SpellCast', 'SpellCopy', 'SpellCastOrCopy'].includes(t.Mode), moved = ['ChangesZone', 'ChangesZoneAll'].includes(t.Mode); // Veyran: casting or copying a spell
  const moves = moved ? ev.moves || [ev] : [];
  const causes = spell ? [ev.card] : moved ? moves.map(m => (m.origin === 'battlefield' ? m.old : m.id ?? m.old)) : t.Mode === 'Attacks' ? [ev.attacker] : /^AttackersDeclared/.test(t.Mode) ? ev.attackers || [] : [];
  let n = 0;
  for (const { st, sa } of activeStatics(s, 'Panharmonicon')) {
    if (st.ValidMode && !st.ValidMode.split(',').includes(t.Mode)) continue; // none: any triggered ability of those permanents
    if (!zonesOf(st.ValidZone || 'Battlefield').includes(o.zone)) continue; // "a colorless spell you control or another colorless permanent"
    if (moved && !moves.some(m => inZones(st.Origin, m.origin) && inZones(st.Destination, m.destination))) continue;
    try {
      if (st.ValidCard && !valid(s, o.id, st.ValidCard, sa)) continue;
      if (st.ValidCause && !causes.some(c => c != null && valid(s, c, st.ValidCause, sa))) continue; // "a creature attacking", "a permanent entering"
      if (st.ValidTurned && !(t.Mode === 'TurnFaceUp' && valid(s, ev.card, st.ValidTurned, sa))) continue; // "turning a face-down permanent face up" (Panoptic Projektor)
      if (st.ValidActivator && !(spell && valid(s, playerRef(ev.player), st.ValidActivator, sa))) continue;
      if (st.ValidPlayer && !(ev.player != null && valid(s, playerRef(ev.player), st.ValidPlayer, sa))) continue; // "if you gaining life causes …" (Dr. Beverly Crusher)
      const deals = ev.deals || (ev.type === 'DamageDone' ? [ev] : []); // Felix Five-Boots: "a creature you control dealing combat damage to a player"
      if ((st.ValidSource || st.ValidTarget || st.CombatDamage) && !deals.some(d => (st.CombatDamage !== 'True' || d.combat) && (!st.ValidSource || valid(s, d.source, st.ValidSource, sa)) && (!st.ValidTarget || valid(s, d.target, st.ValidTarget, sa)))) continue;
    } catch { continue; }
    n++;
  }
  return n;
}

/**
 * "Creatures entering don't cause abilities to trigger" (Torpor Orb, Elesh Norn; Forge DisableTriggers): the event without the moves that
 * can't cause this trigger, or null when none is left.
 */
function unblocked(s, o, t, ev, dis) {
  if (!dis.length || !['ChangesZone', 'ChangesZoneAll'].includes(ev.type)) return ev;
  const moves = ev.type === 'ChangesZoneAll' ? ev.moves : [ev];
  const left = moves.filter(m => !dis.some(({ st, sa }) => {
    if (st.ValidTrigger || (st.ValidMode && !st.ValidMode.split(',').includes(t.Mode))) return false; // ValidTrigger (ward): in collect
    if (!inZones(st.Origin, m.origin) || !inZones(st.Destination, m.destination)) return false;
    try { return (!st.ValidCard || valid(s, o.id, st.ValidCard, sa)) && valid(s, m.origin === 'battlefield' ? m.old : m.id ?? m.old, st.ValidCause, sa); } catch { return false; }
  }));
  return !left.length ? null : ev.type === 'ChangesZoneAll' ? { ...ev, moves: left } : ev;
}
support('static:DisableTriggers', ...['ValidCause', 'ValidMode', 'Origin', 'Destination', 'ValidCard', 'ValidTrigger'].map(p => `static:DisableTriggers.${p}`), 'valid:Ward'); // valid:Ward: only in ValidTrigger$ Triggered.Ward

/** Match recorded events against all triggers; triggered abilities wait in s.pending (603.2). */
export const collect = s => readOnly(s, () => collectNow(s));
hooks.collect = collect;

mode('Always', ['ResolvingCheck'], null, () => null); // state triggers: see stateTriggers
/** 603.8: a state trigger checks the game state, not events; it doesn't trigger again while it waits or is on the stack. */
function stateTriggers(s) {
  let live = null;
  for (const id of s.battlefield) {
    const o = s.objs[id];
    if (!def(o.def)?.faces[o.face || 0]?.triggers.some(t => t.Mode === 'Always')) continue; // shortcut: printed state triggers only
    for (const { key, t, svars } of triggersOf(s, o)) {
      if (t.Mode !== 'Always' || !homeZones(t).includes('battlefield')) continue;
      live ??= new Set([...s.stack.map(x => s.objs[x]?.stateKey), ...s.pending.map(p => p.stateKey)]);
      const stateKey = `${id}:${key}`, ctx = { src: id, ctrl: o.ctrl, svars, remembered: o.remembered || [] };
      if (live.has(stateKey)) continue;
      try { if (!conditionHolds(s, t, ctx)) continue; } catch (e) { if (e instanceof Illegal || e.q) throw e; continue; }
      s.pending.push({ src: id, ctrl: o.ctrl, def: o.def, face: o.face || 0, key, exec: t.Execute, svars: null, data: {}, optional: t.OptionalDecider || null, stateKey, recheck: t.ResolvingCheck ? key : null }); // ResolvingCheck$ IsPresent2: that part is an intervening "if" (603.4)
      live.add(stateKey);
    }
  }
}
function collectNow(s) {
  stateTriggers(s);
  if (!s.events.length && !s.delayed.length) { s.left = []; return; }
  const events = s.events;
  s.events = [];
  const moved = events.filter(e => e.type === 'ChangesZone');
  // "one or more … enter/die" (Forge ChangesZoneAll). shortcut: all zone changes since the last check are one batch (Forge: per action), split when it matters
  if (moved.length) events.push({ type: 'ChangesZoneAll', moves: moved, played: events.filter(e => e.type === 'LandPlayed').map(e => e.card) }); // played: lands played as the special action (305.1)
  for (const player of new Set(events.filter(e => e.type === 'Discarded').map(e => e.player))) // "whenever you discard one or more cards" (same batch shortcut)
    events.push({ type: 'DiscardedAll', player, cards: events.filter(e => e.type === 'Discarded' && e.player === player).map(e => e.id) });
  const milled = events.filter(e => e.type === 'Milled'); // "whenever one or more cards are milled" (same batch shortcut)
  if (milled.length) events.push({ type: 'MilledAll', mills: milled.flatMap(e => e.cards.map(card => ({ card, player: e.player }))) });
  for (const e of milled) for (const card of e.cards) events.push({ type: 'MilledOne', player: e.player, card }); // "whenever a player mills a nonland card": once per card
  for (const player of new Set(milled.map(e => e.player))) events.push({ type: 'MilledOnce', player, cards: milled.filter(e => e.player === player).flatMap(e => e.cards) }); // "a player mills one or more …": once per player
  const of = type => events.filter(e => e.type === type); // more "one or more …" batches (same batch shortcut)
  if (of('TokenCreated').length) { // "for the first time each turn" (Akim): who had made no token this turn before this batch; shortcut: the token's controller is who created it (111.2)
    const makers = thisTurn(s).tokenMakers ||= [], by = [...new Set(of('TokenCreated').map(e => s.objs[e.card]?.ctrl).filter(x => x != null))];
    events.push({ type: 'TokenCreatedOnce', cards: of('TokenCreated').map(e => e.card), first: by.filter(p => !makers.includes(p)).map(playerRef) });
    makers.push(...by.filter(p => !makers.includes(p)));
  }
  if (of('Taps').length) events.push({ type: 'TapAll', cards: of('Taps').map(e => e.card) });
  if (of('PhaseOut').length) events.push({ type: 'PhaseOutAll', cards: of('PhaseOut').map(e => e.card) });
  for (const e of events.filter(x => x.type === 'SpellCast' || x.type === 'AbilityCast')) events.push({ ...e, type: 'SpellAbilityCast' });
  for (const step of new Set(of('Untaps').map(e => e.step))) events.push({ type: 'UntapAll', step, cards: of('Untaps').filter(e => e.step === step).map(e => e.card) });
  if (of('Sacrificed').length) events.push({ type: 'SacrificedOnce', sacs: of('Sacrificed') });
  if (of('Fight').length) events.push({ type: 'FightOnce', cards: [...new Set(of('Fight').flatMap(e => e.cards))] });
  if (of('AttackerBlocked').length) events.push({ type: 'AttackerBlockedOnce', cards: of('AttackerBlocked').map(e => e.attacker) });
  for (const sa of new Set(of('BecomesTarget').map(e => e.sa))) { const es = of('BecomesTarget').filter(e => e.sa === sa); events.push({ type: 'BecomesTargetOnce', sa, source: es[0].source, cause: es[0].cause ?? es[0].source, targets: es.map(e => e.target) }); } // once per spell or ability
  if (of('LifeLost').length) events.push({ type: 'LifeLostAll', losses: of('LifeLost') });
  for (const by of new Set(of('CounterAdded').map(e => e.by))) events.push({ type: 'CounterAddedBatch', by, adds: of('CounterAdded').filter(e => e.by === by) }); // "one or more counters on one or more …", per player putting them
  for (const card of new Set(of('CounterAdded').map(e => e.card))) { // "whenever one or more counters are put on …" (for the first time each turn)
    const seen = s.turn ? (thisTurn(s).countersPut ||= {}) : {}, first = !seen[card];
    seen[card] = true;
    events.push({ type: 'CounterTypeAddedAll', card, first, amount: of('CounterAdded').filter(e => e.card === card).reduce((n, e) => n + e.amount, 0) });
  }
  const dis = activeStatics(s, 'DisableTriggers');
  for (const { o, zone } of candidates(s)) {
    // 603.10a looks back only at leaving; a permanent that left doesn't see what entered after it (a flickered Be'lakor its new self)
    const leftAt = o.lki ? events.findIndex(e => e.type === 'ChangesZone' && e.old === o.id && e.origin === 'battlefield') : null;
    const late = m => leftAt != null && m.destination === 'battlefield' && events.indexOf(m) > leftAt;
    for (const { key, t, svars, host } of triggersOf(s, o)) {
      const m = MODES[t.Mode];
      if (!m || (t.Static === 'True' && (t.Mode === 'TapsForMana' || t.Mode === 'ManaAdded'))) continue; // those resolve as the mana is made (tappedForMana)
      if (!o.effect && !homeZones(t).includes(zone)) continue;
      if (key.startsWith('K:Ward') && dis.some(({ st, sa }) => { try { return st.ValidTrigger === 'Triggered.Ward' && (!st.ValidCard || valid(s, o.id, st.ValidCard, sa)); } catch { return false; } })) continue; // "ward abilities of those creatures don't trigger" (Nowhere to Run)
      const ctx = { src: o.id, ctrl: o.ctrl, svars, remembered: o.remembered || [], ...(host != null && { host }) }; // host: who granted it (OriginalHostRemembered)
      for (const ev0 of events) {
        if (![m.event].flat().includes(ev0.type)) continue;
        if (late(ev0)) continue;
        const ev = unblocked(s, o, t, ev0.type === 'ChangesZoneAll' && ev0.moves.some(late) ? { ...ev0, moves: ev0.moves.filter(m => !late(m)) } : ev0, dis);
        if (!ev || ev.moves?.length === 0) continue;
        let data;
        try { data = m.match(s, t, ev, ctx); if (data && !conditionHolds(s, t, { ...ctx, trig: data })) data = null; }
        catch (e) { // shortcut: a trigger whose condition uses unsupported Forge parts does not trigger (logged), until the part is built (M9)
          if (e instanceof Illegal || e.q) throw e;
          log(s, `Nicht automatisch: Auslöser ${def(o.def)?.name}: ${e.message}`);
          continue;
        }
        if (!data) continue;
        if (t.GameActivationLimit) { if ((o.gameTriggered?.[key] || 0) >= +t.GameActivationLimit) continue; (o.gameTriggered ||= {})[key] = (o.gameTriggered[key] || 0) + 1; } // "this ability triggers only once each game"
        if (t.FirstTime === 'True' && FIRST_BY[t.Mode] !== undefined) { // "for the first time each turn" (per card for taps, counters, damage; else per trigger); shortcut: counts from when this trigger watched, upgrade with a per-turn event log
          const k = `${o.id}|${key}|${FIRST_BY[t.Mode] ? data[FIRST_BY[t.Mode]]?.[0] : ''}`, seen = (thisTurn(s).firstTime ||= []);
          if (seen.includes(k)) continue;
          seen.push(k);
        }
        if (t.OneOff === 'True') { if (o.spent?.includes(key)) continue; (o.spent ||= []).push(key); if (o.effect && (o.abilities || o.oneOff)) Object.assign(o, { done: true, until: 'eot' }); } // the effect is used up: its "unless they pay" ability ends with it (Nafs Asp, Quenchable Fire) // "when you next …": triggers only once
        if (t.Static === 'True') { // Forge static trigger: bookkeeping that happens at once, without the stack ("note the spell was cast")
          try { const sa = runtime(s, { src: o.id, ctrl: o.ctrl, def: o.def, face: o.face || 0, ab: t.Execute, data, extraSvars: /^[KG]:/.test(key) ? svars : null, ability: true, remembered: o.remembered }); execute(s, sa, nodes(sa.face, t.Execute)); if (s.objs[o.id]?.zone === 'battlefield') s.objs[o.id].remembered = sa.remembered; } // as game.js resolveTop: what it remembers stays with the permanent (Territorial Hellkite)
          catch (e) { if (e instanceof Illegal || e.q) throw e; log(s, `Nicht automatisch: Auslöser ${def(o.def)?.name}: ${e.message}`); }
          continue;
        }
        if (t.NotThisAbility === 'True' && ev.card != null && s.objs[ev.card]?.via === `${o.id}:${t.Execute}`) continue; // "if it wasn't put onto the battlefield with this ability"
        const limitKey = t.ResolvedLimit ? `${o.id}:${key}` : null; // "do this only once each turn": counted as it resolves (game.js)
        if (limitKey && (thisTurn(s).resolvedTriggers?.[limitKey] || 0) >= +t.ResolvedLimit) continue;
        if (t.ActivationLimit) { const n = (thisTurn(s).triggered ||= {}), tk = `${o.id}:${key}`; if ((n[tk] || 0) >= +t.ActivationLimit) continue; n[tk] = (n[tk] || 0) + 1; } // "triggers only once each turn"
        for (let k = 1 + extraTriggers(s, o, t, ev); k > 0; k--)
          s.pending.push({ ...(t.Chapter && +t.Chapter === finalChapter(s, o) && { lastChapter: true }), src: o.id, ctrl: t.TriggerController === 'TriggeredOriginalController' && data.OriginalController ? +data.OriginalController[0].slice(1) : o.ctrl, def: o.def, face: o.face || 0, key, exec: t.Execute, svars: /^[KG]:/.test(key) || o.svars ? svars : null, data, host, remembered: o.remembered && [...o.remembered], // keyword and granted triggers bring their svars; an effect its remembered objects // ctrl: TriggerController (Khârn: the player who lost control draws)
            optional: t.OptionalDecider || null, desc: t.TriggerDescription, cause: { mode: t.Mode, cards: data.Attacker || data.Attackers || data.Card || data.Cards || [], dest: ev.destination ?? t.Destination }, recheck: (t.CheckSVar || t.IsPresent) && t.NoResolvingCheck !== 'True' ? key : null, ...(limitKey && { limitKey, limit: +t.ResolvedLimit }) });
      }
    }
  }
  for (const d of [...s.delayed]) { // 603.7 delayed triggers
    const m = MODES[d.t.Mode];
    if (d.after != null && s.turn.n <= d.after || d.extraSlot != null) continue; // "next turn's …"; an extra turn's trigger waits for that turn
    if (d.afterPostMain && !thisTurn(s).postMainsDone) continue; // "at the beginning of that combat" after the first postcombat main phase (World at War)
    for (const ev of events) {
      if (!m || ![m.event].flat().includes(ev.type)) continue;
      const ctx = { src: d.src, ctrl: d.ctrl, svars: d.svars, remembered: d.remembered };
      const data = m.match(s, d.t, ev, ctx);
      if (!data) continue;
      if (d.spawner) data.spawner = d.spawner; // Spawner>: the data of the trigger that created it
      s.delayed.splice(s.delayed.indexOf(d), 1); // delayed triggers trigger only once (603.7c)
      if (d.t.Static === 'True' || d.t.Stackable === 'False') { // at once, without the stack ("the next spell you cast this turn can't be countered"); Stackable$ False: the same (Narset Transcendent)
        try { const sa = runtime(s, { src: d.src, ctrl: d.ctrl, def: d.def, face: d.face, ab: d.t.Execute, data, extraSvars: d.svars, remembered: d.remembered, rememberedNumber: d.number, ability: true }); execute(s, sa, nodes(sa.face, d.t.Execute)); }
        catch (e) { if (e instanceof Illegal || e.q) throw e; log(s, `Nicht automatisch: Auslöser ${def(d.def)?.name}: ${e.message}`); }
        break;
      }
      s.pending.push({ src: d.src, ctrl: d.ctrl, def: d.def, face: d.face, key: 'delayed', exec: d.t.Execute, svars: d.svars, data, remembered: d.remembered, number: d.number });
      break;
    }
  }
  s.left = [];
}

/**
 * The extra mana "whenever … is tapped for mana, add …" (605.1b) would add, for the automatic payment plan (mana.js):
 * (src, produced) -> [{p, chosen}]: the Mana effects that would run (mana.js turns them into symbols).
 * shortcut: "any color" bonuses (Zendikar Resurgent) are not planned; the player taps by hand, until a plan can pick the color.
 */
export function tapBonus(s, seat) {
  const hosts = [];
  for (const id of s.battlefield) {
    const o = s.objs[id], face = def(o.def)?.faces[o.face || 0];
    if (!face || (!face.triggers.some(t => t.Mode === 'TapsForMana') && !ch(s, o).grantedTriggers?.length)) continue;
    for (const { t, svars } of triggersOf(s, o)) if (t.Static === 'True' && t.Mode === 'TapsForMana') {
      const p = paramsOf({ ...face, svars: { ...face.svars, ...svars } }, t.Execute);
      if (apiOf(p || {}) === 'Mana' && !p.SubAbility) hosts.push({ id, o, t, p, ctx: { src: id, ctrl: o.ctrl, svars, remembered: o.remembered || [] } });
    }
  }
  return (src, produced) => hosts.flatMap(({ id, o, t, p, ctx }) => {
    const data = MODES.TapsForMana.match(s, t, { type: 'TapsForMana', card: src, player: seat, produced }, ctx);
    if (!data || !conditionHolds(s, t, { ...ctx, trig: data }) || !defined(s, { ...ctx, trig: data }, p.Defined || 'You').includes(playerRef(seat))) return [];
    return [{ p, chosen: chosenOf(s, { src: id, ctrl: o.ctrl }) }];
  });
}

/**
 * A permanent was tapped for mana (106.12). "Whenever … is tapped for mana, add …" is a mana ability itself (605.1b) and
 * resolves at once (605.4a, Forge Static$ True); other such triggers ("Manabarbs deals 1 damage") use the stack (event).
 */
export function tappedForMana(s, src, seat, produced, tapped = true) {
  const ev = { type: 'TapsForMana', card: src, player: seat, produced }, added = { type: 'ManaAdded', source: src, player: seat, produced, manaAbility: true }; // Caged Sun: any mana ability
  const hits = readOnly(s, () => s.battlefield.flatMap(id => triggersOf(s, s.objs[id]) // reading only: characteristics once, not all statics per permanent
    .filter(({ t }) => t.Static === 'True' && ((t.Mode === 'TapsForMana' && tapped) || t.Mode === 'ManaAdded')).map(x => [id, x])));
  for (const [id, { key, t, svars }] of hits) {
    const o = s.objs[id];
    if (!o) continue;
    const ctx = { src: id, ctrl: o.ctrl, svars, remembered: o.remembered || [] };
    const data = MODES[t.Mode].match(s, t, t.Mode === 'ManaAdded' ? added : ev, ctx);
    if (!data || !conditionHolds(s, t, { ...ctx, trig: data })) continue;
    const sa = runtime(s, { src: id, ctrl: o.ctrl, def: o.def, face: o.face || 0, ab: t.Execute, data, extraSvars: /^[KG]:/.test(key) ? svars : null, ability: true });
    execute(s, sa, nodes(sa.face, t.Execute));
  }
  if (tapped) s.events.push(ev);
  if (tapped && s.turn && is(ch(s, s.objs[src] || { def: null }), 'Land')) (thisTurn(s).landForMana ||= []).push(seat); // "each player who tapped a land for mana this turn" (Desolation)
  s.events.push(added, { type: 'AbilityResolves', card: src, mana: true, amount: produced.length });
}

/** 603.3b: put waiting triggered abilities on the stack, APNAP, each player choosing the order of their own. True if any. */
export function putOnStack(s) {
  collect(s);
  if (!s.pending.length) return false;
  const pend = s.pending;
  s.pending = [];
  for (const seat of apnap(s)) {
    let mine = pend.filter(p => p.ctrl === seat);
    if (mine.length > 1 && new Set(mine.map(p => `${p.src}|${p.key}`)).size > 1) {
      // asked in resolution order (what players think in); the stack gets them reversed
      const order = ask(s, { seat, kind: 'order', prompt: 'Auslöser: in welcher Reihenfolge verrechnen? (1 = verrechnet zuerst)',
        options: mine.map((p, i) => ({ i, label: label(s, p), id: ['battlefield', 'graveyard', 'stack', 'command'].includes(s.objs[p.src]?.zone) ? p.src : undefined })), default: mine.map((p, i) => i).reverse() });
      mine = order.map(i => mine[i]).reverse();
    }
    for (const p of mine) stackTrigger(s, p);
  }
  return true;
}

const srcName = (s, p) => { const o = p.src != null && obj(s, p.src); return o ? (o.lki ? o : ch(s, o)).name : def(p.def)?.faces[p.face]?.name ?? '?'; }; // a copy's own name (Sakashima)
const label = (s, p) => { const n = srcName(s, p); return `${n}: ${p.desc?.replace(/CARDNAME|NICKNAME/g, n) || (paramsOf(faceOf(p), p.exec) || {}).SpellDescription || p.exec}`; }; // the trigger's own text names it best
const faceOf = p => (p.svars ? { ...def(p.def).faces[p.face], svars: { ...def(p.def).faces[p.face].svars, ...p.svars } } : def(p.def).faces[p.face]);

/** The keyword a keyword trigger comes from ("K:Cascade" -> Cascade), else null. */
export const kwName = key => /^K:([^:#]+)/.exec(key || '')?.[1] ?? null;

/** 603.3: the ability goes on the stack; its controller chooses modes and targets now (603.3c–d). */
function stackTrigger(s, p) {
  const name = def(p.def)?.faces[p.face]?.name ?? '?';
  const so = { ...(p.lastChapter && { lastChapter: true }), id: s.nextId++, ts: s.ts++, ability: true, trigger: true, src: p.src, def: p.def, face: p.face, ab: p.exec, tkey: p.key, ctrl: p.ctrl, owner: p.ctrl,
    zone: 'stack', targets: {}, x: p.x || 0, name, card: null, data: p.data, optional: p.optional, extraSvars: p.svars, remembered: p.remembered || [], recheck: p.recheck, rememberedNumber: p.number ?? null, stateKey: p.stateKey, ...(p.host != null && { host: p.host }), ...(p.limitKey && { limitKey: p.limitKey, limit: p.limit }) }; // host: OriginalHost of a granted trigger (613.1f)
  s.objs[so.id] = so;
  s.stack.push(so.id);
  s.turn.passes = 0;
  const sa = runtime(s, so), face = sa.face;
  sa.about = { src: p.src, text: label(s, p) }; // the dialogs show what this trigger does (several from one event)
  const root = paramsOf(face, so.ab);
  if (!root) { log(s, `${name}: Auslöser ohne Effekt (${so.ab})`); s.stack.pop(); delete s.objs[so.id]; return; }
  try {
    if (apiOf(root) === 'Charm') {
      const choices = root.Choices.split(','), used = usedModes(s, sa.src, root), opts = choices.map((c, i) => ({ i, label: paramsOf(face, c)?.SpellDescription || c })).filter(o => !used.includes(choices[o.i]));
      const n = Math.min(amount(s, sa, root.CharmNum ?? 1), opts.length);
      if (root.Optional === 'True' && !ask(s, { seat: p.ctrl, kind: 'yesno', prompt: `${name}: ${n} Modi wählen? (sonst nichts)`, about: sa.about, default: true })) { s.stack.splice(s.stack.indexOf(so.id), 1); delete s.objs[so.id]; log(s, `${name}: verzichtet`); return; } // "you may choose two" (Shadrix)
      if (root.Random === 'True' || (root.Random === 'Compare' && compare(s, sa, amount(s, sa, root.RandomCompareSVar), root.RandomCompare))) { so.modes = shuffle(s, [...opts]).slice(0, n).map(x => choices[x.i]); log(s, `${name}: zufällig – ${so.modes.map(c => paramsOf(face, c)?.SpellDescription || c).join('; ')}`); } // "choose one at random"
      else if (root.CanRepeatModes === 'True') so.modes = repeatModes(s, p.ctrl, `${name}: Modus wählen`, opts, amount(s, sa, root.CharmNum ?? 1)).map(i => choices[i]);
      else so.modes = ask(s, { seat: p.ctrl, kind: 'mode', prompt: `${name}: Modus wählen`, about: sa.about, options: opts, min: Math.min(root.MinCharmNum != null ? amount(s, sa, root.MinCharmNum) : n, n), max: n, default: opts.slice(0, n).map(x => x.i) }).map(i => choices[i]);
      noteModes(s, sa.src, root, so.modes, p.ctrl);
    }
    const tree = so.modes ? modeNodes(face, so.modes) : nodes(face, so.ab);
    // 603.5: an optional trigger with targets is declined by choosing none; shortcut: decided when it goes on the stack, not on resolution (same outcome unless the game changes in between)
    chooseTargets(s, sa, tree, p.ctrl, null, null, so.optional === 'You');
    if (sa.declined) { s.stack.splice(s.stack.indexOf(so.id), 1); delete s.objs[so.id]; log(s, `${name}: verzichtet`); return; }
    if (so.optional === 'You' && Object.keys(sa.targets).length) so.optional = null; // chose targets: already decided to use it
    so.targets = sa.targets;
    so.divided = sa.divided;
    crime(s, p.ctrl, Object.values(so.targets).flat());
    log(s, `Auslöser: ${name}${kwName(p.key) ? ` (${kwName(p.key)})` : ''}`);
    if (p.cause) s.events.push({ type: 'AbilityTriggered', ability: so.id, source: p.src, ...p.cause, lastChapter: !!p.lastChapter }); // "whenever … causes a triggered ability to trigger" (Firebender Ascension)
  } catch (e) {
    if (!(e instanceof Illegal) || e instanceof BadAnswer) throw e;
    s.stack.splice(s.stack.indexOf(so.id), 1); // 603.3d: no legal targets -> removed from the stack
    delete s.objs[so.id];
    log(s, `${name}: Auslöser ohne gültige Ziele`);
  }
}
