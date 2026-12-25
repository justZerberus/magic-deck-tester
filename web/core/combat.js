// Combat (506–511) for multiplayer: attack any opponent or their planeswalkers (802), blockers in APNAP order
// (802.4), first-strike damage step (510.4), damage divided among blockers as the attacker's controller chooses (510.1c).
import { ch, is, hasKw, opponents, apnap, sick, log, thisTurn } from './state.js';
import { ask } from './ask.js';
import { dealDamages, playerRef, isPlayerRef, seatOf, protectedFrom, tap } from './ops.js';
import { support } from './forge/registry.js';
import { EXACTLY_ONE, cantBlock, cantBeBlockedBy, mustAttack, mustAttackRefs, cantAttack, goadedBy, attackTaxes, blockTaxes, activeStatics, readOnly, blockerLimits, attacksDespiteDefender, combatPower, playerStatics } from './statics.js';
import { hooks } from './forge/ability.js';
import { valid } from './forge/eval.js';

const LURE = 'All creatures able to block CARDNAME do so.', MUST = 'CARDNAME must be blocked if able.';
// Keywords the rules code handles (combat, targeting, damage, state-based actions, timing).
support(...['Flying', 'Reach', 'First Strike', 'Double Strike', 'Trample', 'Deathtouch', 'Lifelink', 'Vigilance', 'Haste', 'Defender',
  'Hexproof', 'Shroud', 'Indestructible', 'Menace', 'Flash', 'Protection', 'Landwalk', 'Infect', 'Wither', 'Fear', 'Intimidate', 'Shadow', 'Horsemanship', 'Skulk', 'Changeling',
  "HIDDEN CARDNAME can't block.", "HIDDEN CARDNAME can't attack or block.", ...[LURE, MUST].flatMap(k => [k, `HIDDEN ${k}`]), "HIDDEN CARDNAME can't attack.", "CARDNAME can't block.", "CARDNAME can't attack.", "CARDNAME can't attack or block.", "HIDDEN This card doesn't untap during your next untap step.", 'You may choose not to untap CARDNAME during your untap step.'].map(k => `kw:${k}`));

/** Who a target ref belongs to (attacked player, or controller of an attacked planeswalker/battle). */
export const defenderOf = (s, t) => (t == null ? null : isPlayerRef(t) ? seatOf(t) : s.objs[t]?.protector ?? s.objs[t]?.ctrl ?? null); // 310.9d: a battle's protector

/** A creature that came under its controller's control this turn attacks this target only as though it had haste: "can attack your opponents … as though those creatures had haste" (Frenzied Saddlebrute). */
const hasteFor = (s, o, t) => !sick(s, o) || hasKw(ch(s, o), 'Haste') || activeStatics(s, 'CanAttackIfHaste').some(({ st, sa }) => (!st.ValidCard || valid(s, o.id, st.ValidCard, sa)) && (!st.ValidTarget || valid(s, t, st.ValidTarget, sa)));
export function canAttack(s, o) {
  const c = ch(s, o);
  return is(c, 'Creature') && !o.tapped && (!sick(s, o) || hasKw(c, 'Haste') || activeStatics(s, 'CanAttackIfHaste').some(({ st, sa }) => !st.ValidCard || valid(s, o.id, st.ValidCard, sa))) && (!hasKw(c, 'Defender') || attacksDespiteDefender(s, o.id)) && !hasKw(c, "CARDNAME can't attack.") && !hasKw(c, "CARDNAME can't attack or block."); // 508.1a, 302.6
}

/** What the active player's creatures can attack: opponents and their planeswalkers and battles (802.1). */
export const attackTargets = (s, a) => [...opponents(s, a).map(playerRef),
  ...s.battlefield.filter(id => { const o = s.objs[id], c = ch(s, o); return is(c, 'Battle') ? (o.protector ?? o.ctrl) !== a : o.ctrl !== a && is(c, 'Planeswalker'); })]; // 310.9b: not by its protector; a Siege by its controller

/** 508.4: a creature put onto the battlefield attacking; its controller chooses what it attacks. It was never declared (no "attacks" triggers). */
/** A creature put onto the battlefield blocking (509.3b); 506.3e: only if that creature attacks its controller, their planeswalker or battle. */
export function enterBlocking(s, id, attacker) {
  const a = s.combat?.attackers[attacker];
  if (!a || defenderOf(s, a.target) !== s.objs[id]?.ctrl) return;
  s.combat.blockers[id] ??= +attacker;
  a.blockers.push(+id);
  a.blocked = true;
  s.events.push({ type: 'Blocks', blocker: +id, attacker: +attacker }); (thisTurn(s).blocked ||= []).push(+id); (thisTurn(s).blocks ||= []).push([+id, +attacker]);
  bandBlocks(s);
}

export function enterAttacking(s, id, seat, prefer, same = false) {
  if (!s.combat || s.turn.active !== seat) return;
  const targets = attackTargets(s, seat);
  if (!targets.length) return;
  if (same && targets.includes(prefer)) { s.combat.attackers[id] = { target: prefer, blockers: [], blocked: false }; return; } // 702.49c: the same one
  const [t] = ask(s, { seat, kind: 'choose', prompt: `Was greift ${ch(s, s.objs[id]).name}${s.objs[id].token ? ' (Spielstein)' : ''} an?`, options: targets, min: 1, max: 1, card: id, default: [targets.includes(prefer) ? prefer : targets[0]] }); // card: shown in the dialog, with the attackers so far
  s.combat.attackers[id] = { target: t, blockers: [], blocked: false };
}

const ALONE = 'CARDNAME can only attack alone.', NOT_ALONE_A = ['CARDNAME can\'t attack alone.', 'CARDNAME can\'t attack or block alone.'], NOT_ALONE_B = ['CARDNAME can\'t block alone.', 'CARDNAME can\'t attack or block alone.'];
const notAlone = (s, id, kws) => kws.some(k => hasKw(ch(s, s.objs[id]), k)); // 506.5: it can't be the only creature declared as an attacker (or blocker)
support('static:CanBlockIfReach', 'static:CanBlockIfReach.ValidAttacker', 'static:CanBlockIfReach.ValidBlocker', 'static:PlayerMustAttack', 'static:PlayerMustAttack.ValidPlayer', 'static:PlayerMustAttack.MustAttack', 'static:CanBlockIfShadow', 'static:CanBlockIfShadow.ValidAttacker', 'static:CanBlockIfShadow.ValidBlocker');
support(...[...new Set([...NOT_ALONE_A, ...NOT_ALONE_B])].map(k => `kw:${k}`));
support('static:IgnoreLandWalk', 'static:IgnoreLandWalk.ValidKeyword', 'static:IgnoreLandWalk.ValidBlocker', ...['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map(t => `valid:Landwalk:${t}`)); // ValidKeyword$: the keyword, compared as written
support(`kw:${ALONE}`, `kw:${EXACTLY_ONE}`, 'kw:MustBeBlockedBy', 'kw:MustBeBlockedByAll', "kw:HIDDEN CARDNAME can't attack alone.", `kw:HIDDEN ${ALONE}`); // "must be blocked by a … if able": requirements()
/** 701.15b: a goaded creature attacks a player other than the goading players if able (508.1d: the most requirements). */
function goadTargets(s, id, targets) {
  const only = s.objs[id].attacksIfAble; // 702.141a encore: that opponent, if able
  if (only != null && targets.includes(only)) return [only];
  for (const refs of mustAttackRefs(s, id)) { const pref = targets.filter(t => refs.includes(String(t))); if (pref.length) targets = pref; } // 508.1d: "attacks that player if able"
  const by = goadedBy(s, id);
  if (!by.length) return targets;
  const pref = targets.filter(t => isPlayerRef(t) && !by.includes(seatOf(t)));
  return pref.length ? pref : targets;
}

/** The lowest MaxAttackers$/MaxBlockers$ of the AttackRestrict/BlockRestrict statics in play (Silent Arbiter), else Infinity. */
const most = (s, mode, k) => Math.min(Infinity, ...activeStatics(s, mode).filter(({ st }) => !st.ValidDefender).map(({ st }) => +st[k]).filter(n => n >= 0));
support('static:MustBlock', 'static:MustBlock.ValidCreature', 'static:AttackRestrict', 'static:AttackRestrict.MaxAttackers', 'static:AttackRestrict.ValidDefender', 'static:BlockRestrict', 'static:BlockRestrict.MaxBlockers', 'static:BlockRestrict.ValidDefender', 'static:AssignCombatDamageAsUnblocked', 'static:AssignCombatDamageAsUnblocked.ValidCard', 'static:AssignCombatDamageAsUnblocked.Optional');

/** 508.1: the active player declares attackers. */
export function declareAttackers(s) {
  const a = s.turn.active;
  s.combat = { attackers: {}, blockers: {}, dealtFirst: [] };
  if (s.players[a].lost) return;
  const { cands, must, max, caps } = readOnly(s, () => { // reading only: characteristics once for all candidates
    const all = attackTargets(s, a);
    const cands = s.battlefield.map(id => s.objs[id]).filter(o => o.ctrl === a && canAttack(s, o))
      .map(o => ({ id: o.id, targets: goadTargets(s, o.id, all.filter(t => !cantAttack(s, o.id, t) && hasteFor(s, o, t) && (!hasKw(ch(s, o), 'Defender') || attacksDespiteDefender(s, o.id, t)))) })).filter(x => x.targets.length); // 508.1c restrictions
    const must = cands.filter(x => mustAttack(s, x.id)).map(x => x.id); // 508.1d: requirements, as many as possible
    const max = most(s, 'AttackRestrict', 'MaxAttackers'); // 508.1c "no more than one creature can attack each combat"
    // shortcut: per-defender caps are not weighed against attack requirements (508.1d); upgrade if a must-attack creature meets Crawlspace
    const caps = {}; // "no more than two creatures can attack you each combat" (Crawlspace)
    for (const { st, sa } of activeStatics(s, 'AttackRestrict')) if (st.ValidDefender) for (const t of all) if (isPlayerRef(t) && valid(s, t, st.ValidDefender, sa)) caps[t] = Math.min(caps[t] ?? Infinity, +st.MaxAttackers);
    return { cands, must, max, caps };
  });
  s.combat.couldAttack = cands.map(x => x.id); // "except for creatures that couldn't attack" (Season of the Witch); shortcut: ignores attack costs and caps, upgrade if a deck pairs them
  if (!cands.length) return;
  // 508.1d: "if a creature [ValidCard] attacks, all creatures [ValidAttacker] attack if able" (War's Toll, Viashino Bey, Ekundu Cyclops, Magnetic Web)
  // shortcut: bots don't know it, a declaration it rejects falls back to the default (no attack), teach bot.js attackers when a deck needs it
  const ifAny = activeStatics(s, 'AttackRequirement').filter(({ st }) => st.ValidCard && st.ValidAttacker);
  const unmet = v => ifAny.some(({ st, sa }) => v.some(x => valid(s, +x.id, st.ValidCard, sa)) && cands.some(c => !v.some(x => String(x.id) === String(c.id)) && valid(s, c.id, st.ValidAttacker, sa)));
  // shortcut: with more requirements than the limit allows, any attackers up to the limit are accepted
  const by = playerStatics(s, a).find(x => x.st.DeclaresAttackers), seat = by ? by.sa.ctrl : a; // "you choose which creatures attack this turn" (Master Warcraft)
  // "each opponent must attack [you or a planeswalker you control] with at least one creature each combat if able" (Seeker of Slaanesh, Trove of Temptation): the ones some creature can meet
  // shortcut: even if only a creature with an attack tax could; at the attack limit the rest are accepted
  const ones = max > 0 ? activeStatics(s, 'PlayerMustAttack').filter(({ st, sa }) => valid(s, playerRef(a), st.ValidPlayer, sa)).map(({ st, sa }) => t => !st.MustAttack || valid(s, t, st.MustAttack, sa)).filter(ok => cands.some(c => c.targets.some(ok))) : [];
  const dflt = must.slice(0, max).map(id => { const ts = cands.find(x => x.id === id).targets; return { id, target: ts.find(t => ones.every(ok => ok(t))) ?? ts[0] }; });
  for (const ok of ones) if (dflt.length < max && !dflt.some(x => ok(x.target))) { const c = cands.find(c => !dflt.some(x => x.id === c.id) && c.targets.some(ok)); if (c) dflt.push({ id: c.id, target: c.targets.find(ok) }); }
  const decl = ask(s, { seat, kind: 'attackers', prompt: seat === a ? 'Angreifer bestimmen' : `Angreifer für ${s.players[a].name} bestimmen`, options: cands.map(x => ({ ...x, must: must.includes(x.id) })), limit: max === Infinity ? null : max, ...(Object.keys(caps).length && { caps }),
    default: dflt,
    validate: v => (!Array.isArray(v) ? 'Liste erwartet'
      : v.some(x => !cands.find(o => String(o.id) === String(x.id))?.targets.map(String).includes(String(x.target))) ? 'ungültiger Angreifer oder ungültiges Ziel'
      : new Set(v.map(x => String(x.id))).size !== v.length ? 'doppelt'
      : v.length > max ? `Höchstens ${max} Angreifer`
      : v.length > 1 && v.some(x => hasKw(ch(s, s.objs[x.id]), ALONE)) ? 'Diese Kreatur kann nur allein angreifen' // 506.5, 508.1c
      : v.length === 1 && notAlone(s, v[0].id, NOT_ALONE_A) ? 'Diese Kreatur kann nicht allein angreifen' // 506.5
      : Object.entries(caps).some(([t, n]) => v.filter(x => String(x.target) === t).length > n) ? 'Zu viele Angreifer gegen diesen Spieler'
      : v.length < max && must.some(id => !v.some(x => String(x.id) === String(id))) ? 'Diese Kreatur greift an, falls möglich'
      : v.length < max && unmet(v) ? 'Greift eine dieser Kreaturen an, greifen alle an, falls möglich'
      : v.length < max && ones.some(ok => !v.some(x => ok(x.target))) ? 'Mindestens eine Kreatur muss angreifen' : null) }).filter(Boolean);
  const mark = s.events.length, tapAll = () => decl.filter(d => !hasKw(ch(s, s.objs[d.id]), 'Vigilance')).map(d => (tap(s, +d.id, true), +d.id)); // 508.1f
  let tapped = tapAll();
  if (!payAttackTaxes(s, a, decl)) { // 508.1h: not paid, undone; the others attack
    for (const id of tapped) s.objs[id].tapped = false;
    s.events.length = mark;
    tapped = tapAll();
  }
  for (const { id } of decl) for (const { st, sa } of activeStatics(s, 'OptionalAttackCost').filter(({ st, sa }) => valid(s, +id, st.ValidCard || 'Card.Self', sa))) // "you may exert it as it attacks" (701.43a)
    if (hooks.payOptional(s, a, st.Cost, +id, st.Description || st.Cost) && st.Trigger) // "when you do, …" (603.12)
      s.pending.push({ src: sa.src, ctrl: a, def: sa.def, face: sa.faceIndex, key: 'immediate', exec: st.Trigger, svars: sa.svars, data: null, remembered: [] });
  for (let i = decl.length - 1; i >= 0; i--) if (s.objs[decl[i].id]?.zone !== 'battlefield') decl.splice(i, 1); // 506.4: a creature that left while its attack costs were paid doesn't attack
  for (const { id, target } of decl) s.combat.attackers[id] = { target: isPlayerRef(target) ? target : +target, blockers: [], blocked: false, ...(must.includes(+id) && { forced: true }) }; // forced: it had to attack (Firkraag's hadToAttackThisCombat)
  formBands(s, a, decl);
  const before = new Set((thisTurn(s).attacked || []).map(([id]) => id));
  (thisTurn(s).attacked ||= []).push(...decl.map(d => [+d.id, a, defenderOf(s, s.combat.attackers[d.id].target), s.combat.attackers[d.id].target])); // [attacker, attacking player, defending player, what it attacked]: Count$AttackersDeclared, OpponentsAttackedThisTurn
  const defenders = [...new Set(decl.map(({ id }) => defenderOf(s, s.combat.attackers[id].target)).filter(d => d != null))];
  for (const { id, target } of decl) s.events.push({ type: 'Attacks', defenders, attacker: +id, target: s.combat.attackers[id].target, defender: defenderOf(s, s.combat.attackers[id].target), count: decl.length, first: !before.has(+id), firstCombat: (thisTurn(s).combats || 1) === 1 }); // 508.1m
  if (decl.length) {
    s.events.push({ type: 'AttackersDeclared', attackers: decl.map(d => +d.id), targets: decl.map(d => s.combat.attackers[d.id].target), player: a, firstCombat: (thisTurn(s).combats || 1) === 1 });
    for (const tg of new Set(decl.map(d => s.combat.attackers[d.id].target))) s.events.push({ type: 'AttackersDeclaredOneTarget', attackers: decl.filter(d => s.combat.attackers[d.id].target === tg).map(d => +d.id), target: tg, player: a });
    log(s, `${s.players[a].name} greift mit ${decl.length} Kreatur(en) an`);
  }
}

const banding = (s, id) => hasKw(ch(s, s.objs[id]), 'Banding');
/** "Bands with other <Valid>[:text]" (702.22b): the qualities this creature bands with. */
const bandsWith = (s, id) => ch(s, s.objs[id]).keywords.filter(k => k.startsWith('Bands with other:')).map(k => k.split(':')[1]);
/** 702.22j, k: these creatures (blockers of one attacker, or attackers one creature blocks) use banding: one has banding, or one "bands with other Q" and another is Q. */
const bandsAgainst = (s, ids) => ids.some(id => banding(s, id) || bandsWith(s, id).some(q => ids.some(x => x !== id && valid(s, x, q, { ctrl: s.objs[id].ctrl, src: id }))));
/** 702.22c, d: as attackers are declared, a creature with banding may form a band with other attackers of the same player, planeswalker or battle (at most one without banding);
 * one with "bands with other Q" with any number of other Q attackers. */
function formBands(s, a, decl) {
  const A = s.combat.attackers;
  for (const { id } of decl) {
    const q = bandsWith(s, id);
    if (A[id].band != null || (!banding(s, id) && !q.length)) continue;
    const isQ = x => q.some(v => valid(s, x, v, { ctrl: a, src: +id }));
    const opts = decl.map(d => +d.id).filter(x => x !== +id && A[x].band == null && A[x].target === A[id].target && (banding(s, id) || isQ(x)));
    if (!opts.length) continue;
    const pick = ask(s, { seat: a, kind: 'choose', prompt: `${ch(s, s.objs[id]).name}: Gruppe bilden mit … (Banding; keine: greift allein an)`, options: opts, min: 0, max: opts.length, default: [],
      validate: v => (banding(s, id) && v.filter(x => !banding(s, +x)).length > 1 ? 'Höchstens eine Kreatur ohne Banding in der Gruppe' : null) });
    if (pick.length) for (const x of [+id, ...pick.map(Number)]) A[x].band = +id; // 702.22e: lasts for the rest of combat
  }
}
/** 702.22h, i: a creature that blocks one member of a band blocks all of them; one blocked by an effect blocks the whole band. shortcut: no Blocks events for the other members */
function bandBlocks(s) {
  const A = s.combat.attackers;
  for (const [id, a] of Object.entries(A)) {
    if (a.band == null) continue;
    for (const [m, b] of Object.entries(A)) {
      if (m === id || b.band !== a.band) continue;
      for (const x of a.blockers) if (!b.blockers.includes(x)) b.blockers.push(x);
      if (a.blocked) b.blocked = true;
    }
  }
}

/**
 * 508.1g–h: total the costs to attack (Ghostly Prison, Propaganda …) and offer them once; numbers are added up. Attackers are already
 * tapped (508.1f), so they can't pay. false: not paid, the taxed creatures were taken out of decl.
 * shortcut: if they aren't paid, the taxed creatures just don't attack (instead of declaring again, 508.1h); upgrade if players need to re-pick
 */
const payAttackTaxes = (s, a, decl) => payTaxes(s, a, decl, d => attackTaxes(s, +d.id, isPlayerRef(d.target) ? d.target : +d.target), 'greifen an', 'Angriffskosten');
// 509.1d: the same for blocks (a creature blocking several attackers pays once). shortcut: unpaid, those creatures just don't block
function payTaxes(s, a, decl, taxesOf, doing, what) {
  const seen = new Set(), taxed = decl.filter(d => !seen.has(String(d.id)) && seen.add(String(d.id))).map(d => ({ d, taxes: taxesOf(d) })).filter(x => x.taxes.length);
  if (!taxed.length) return true;
  const all = taxed.flatMap(x => x.taxes), generic = all.filter(t => /^\d+$/.test(t.cost)).reduce((n, t) => n + +t.cost, 0);
  const merged = {}; // "sacrifice a land for each": Sac<1/Land> twice is Sac<2/Land>, one choice over all lands (Flooded Woodlands)
  for (const t of all.filter(t => !/^\d+$/.test(t.cost))) { const m = t.cost.match(/^(\w+)<(\d+)\/(.+)>$/), k = m ? [m[1], m[3]] : [t.cost]; merged[k.join('|')] = { k, n: (merged[k.join('|')]?.n || 0) + (m ? +m[2] : 1) }; }
  const cost = [generic ? String(generic) : '', ...Object.values(merged).flatMap(({ k, n }) => (k.length > 1 ? [`${k[0]}<${n}/${k[1]}>`] : Array(n).fill(k[0])))].filter(Boolean).join(' ');
  if (!cost || hooks.payUnless(s, a, cost, all[0].sa, { UnlessSwitched: 'True', SpellDescription: `${taxed.length} Kreatur(en) ${doing}` })) return true;
  log(s, `${s.players[a].name} bezahlt die ${what} nicht`);
  for (const x of taxed) for (let i = decl.length - 1; i >= 0; i--) if (String(decl[i].id) === String(x.d.id)) decl.splice(i, 1);
  return false;
}

/** The attackers creature id blocks (509.1a: more than one if it can block additional creatures). */
export const blocked = (s, id) => Object.entries(s.combat?.attackers || {}).filter(([, a]) => a.blockers.includes(+id)).map(([k]) => +k);

/** Can blocker b block attacker a? (509.1a/b: flying 702.9b, reach, protection 702.16f, menace checked as a whole) */
export function canBlock(s, b, a) {
  const bc = ch(s, b), ac = ch(s, a);
  if (!is(bc, 'Creature') || (b.tapped && !activeStatics(s, 'BlockTapped').some(({ st, sa }) => valid(s, b.id, st.ValidCard, sa))) || cantBlock(s, b.id) || cantBeBlockedBy(s, a.id, b.id)) return false; // 509.1b; "tapped creatures you control can block as though they were untapped" (Masako)
  if (bc.keywords.includes('Unleash') && b.counters?.P1P1 > 0) return false; // 702.98a
  if (hasKw(bc, "CARDNAME can't block.") || hasKw(bc, "CARDNAME can't attack or block.") || hasKw(bc, 'Decayed')) return false; // 702.147a
  if (hasKw(ac, 'Flying') && !hasKw(bc, 'Flying') && !hasKw(bc, 'Reach') && !activeStatics(s, 'CanBlockIfReach').some(({ st, sa }) => valid(s, a.id, st.ValidAttacker, sa) && valid(s, b.id, st.ValidBlocker, sa))) return false; // "can block Dragons as though it had reach" (Dragon Hunter)
  if (hasKw(ac, 'Horsemanship') && !hasKw(bc, 'Horsemanship')) return false; // 702.31b
  if (hasKw(ac, 'Shadow') !== hasKw(bc, 'Shadow') && !(hasKw(ac, 'Shadow') && activeStatics(s, 'CanBlockIfShadow').some(({ st, sa }) => valid(s, a.id, st.ValidAttacker, sa) && valid(s, b.id, st.ValidBlocker, sa)))) return false; // 702.28b; "can block creatures with shadow as though it had shadow" (Heartwood Dryad)
  if (hasKw(ac, 'Fear') && !is(bc, 'Artifact') && !bc.colors.includes('B')) return false; // 702.36b
  if (hasKw(ac, 'Intimidate') && !is(bc, 'Artifact') && !bc.colors.some(x => ac.colors.includes(x))) return false; // 702.13b
  if (hasKw(ac, 'Skulk') && (bc.p ?? 0) > (ac.p ?? 0)) return false; // 702.118b
  if (protectedFrom(s, ac, { ...bc, ctrl: b.ctrl })) return false;
  if (hasKw(ac, 'Unblockable') || hasKw(ac, "CARDNAME can't be blocked.")) return false;
  const basics = () => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].filter(t => s.battlefield.some(id => s.objs[id].ctrl === a.ctrl && ch(s, s.objs[id]).subtypes.includes(t))); // domain: its controller's basic land types
  const ignored = activeStatics(s, 'IgnoreLandWalk').filter(({ st, sa }) => !st.ValidBlocker || valid(s, b.id, st.ValidBlocker, sa)).map(({ st }) => st.ValidKeyword || 'Landwalk'); // "can be blocked as though they didn't have swampwalk" (Quagmire)
  for (const k of ac.keywords.filter(x => x.startsWith('Landwalk:') && !ignored.some(i => i === 'Landwalk' || i === x))) // 702.14c
    for (const w of k === 'Landwalk:YourBasic' ? basics() : [k.split(':')[1]])
      if (s.battlefield.some(id => s.objs[id].ctrl === b.ctrl && valid(s, id, w.includes('.') ? w : `Land.${w}`, { ctrl: b.ctrl, src: b.id, svars: {} }))) return false;
  return true;
}

/** 509.1, 802.4: each defending player in APNAP order declares blockers for creatures attacking them. */
export function declareBlockers(s) {
  for (const d of apnap(s).filter(x => x !== s.turn.active)) {
    const mine = Object.entries(s.combat.attackers).filter(([, a]) => defenderOf(s, a.target) === d).map(([id]) => +id);
    if (!mine.length) continue;
    const opts = readOnly(s, () => s.battlefield.map(id => s.objs[id]).filter(o => o.ctrl === d) // reading only: characteristics once for all pairs
      .map(o => ({ id: o.id, attackers: mine.filter(a => canBlock(s, o, s.objs[a])), max: Math.min(99, 1 + (ch(s, o).extraBlocks || 0)) })).filter(o => o.attackers.length)); // max: how many it may block
    if (!opts.length) continue;
    const own = Math.min(Infinity, ...activeStatics(s, 'BlockRestrict').filter(({ st, sa }) => st.ValidDefender && valid(s, playerRef(d), st.ValidDefender, sa)).map(({ st }) => +st.MaxBlockers)); // "each opponent can't block with more than one creature" (Mirri)
    const req = readOnly(s, () => requirements(s, opts, mine)), max = Math.min(most(s, 'BlockRestrict', 'MaxBlockers') - Object.keys(s.combat.blockers).length, own);
    const need = Object.fromEntries(mine.map(a => [a, blockerLimits(s, a).min ?? 99]).filter(([, n]) => n > 1)); // attackers that need several blockers (bots skip them)
    const by = playerStatics(s, d).find(x => x.st.DeclaresBlockers), seat = !by ? d : by.st.DeclaresBlockers === 'AttackingPlayer' ? s.turn.active : by.sa.ctrl; // "you choose which creatures block this combat" (Odric, Melee)
    // shortcut: a bot that chooses another player's blocks uses its usual blocking plan, upgrade if bots should exploit Odric
    const decl = [...ask(s, { seat, kind: 'blockers', prompt: seat === d ? 'Blocker bestimmen' : `Blocker für ${s.players[d].name} bestimmen`, options: opts, default: req.forced.filter((x, i, v) => new Set(v.slice(0, i + 1).map(y => String(y.id))).size <= max), limit: max === Infinity ? null : Math.max(0, max), need, // Fuzz 195: requirements, but no more blockers than allowed (509.1c)
      validate: v => readOnly(s, () => { // Fuzz 199: one ch() per object, not per blocker × attacker (150 permanents took seconds)
        if (!Array.isArray(v)) return 'Liste erwartet';
        if (new Set(v.map(x => `${x.id}:${x.attacker}`)).size !== v.length) return 'doppelt';
        for (const id of new Set(v.map(x => String(x.id)))) if (v.filter(x => String(x.id) === id).length > 1 + (ch(s, s.objs[id]).extraBlocks || 0)) return 'Jeder Blocker blockt nur eine Kreatur'; // 509.1a, unless it can block more
        if (v.some(x => !opts.some(o => String(o.id) === String(x.id) && o.attackers.map(String).includes(String(x.attacker))))) return 'ungültiger Block';
        if (new Set(v.map(x => String(x.id))).size > max) return `Höchstens ${max} Blocker`; // 509.1b "no more than one creature can block each combat"
        if (new Set(v.map(x => String(x.id))).size === 1 && notAlone(s, v[0].id, NOT_ALONE_B)) return 'Diese Kreatur kann nicht allein blocken'; // 506.5
        for (const a of mine) { // 702.111b menace
          const n = v.filter(x => String(x.attacker) === String(a)).length;
          if (n === 1 && hasKw(ch(s, s.objs[a]), 'Menace')) return `${ch(s, s.objs[a]).name} hat Bedrohlichkeit`;
          if (!n) continue;
          const { min, max } = blockerLimits(s, a), all = s.battlefield.filter(id => s.objs[id].ctrl === d && is(ch(s, s.objs[id]), 'Creature')).length;
          if (n < (min ?? all)) return `${ch(s, s.objs[a]).name}: mindestens ${min ?? all} Blocker`;
          if (n > max) return `${ch(s, s.objs[a]).name}: höchstens ${max} Blocker`;
        }
        // shortcut: with as many blockers as the limit allows (Silent Arbiter), any of them are accepted, not only those that obey the most requirements (509.1c); upgrade if a deck pairs a lure with a block limit
        return new Set(v.map(x => String(x.id))).size >= max ? null : req.error(v);
      }) })]; // a copy: payTaxes may take blockers out, the journal keeps the answer
    payTaxes(s, d, decl, x => blockTaxes(s, +x.id, decl.filter(y => String(y.id) === String(x.id)).map(y => +y.attacker)), 'blocken', 'Blockkosten');
    for (const { id, attacker } of decl) {
      s.combat.blockers[id] ??= +attacker; // the first one; all of them are in the attackers' lists (blocked())
      s.combat.attackers[attacker].blockers.push(+id);
      s.combat.attackers[attacker].blocked = true; // 509.1h
      s.events.push({ type: 'Blocks', blocker: +id, attacker: +attacker }); (thisTurn(s).blocked ||= []).push(+id); (thisTurn(s).blocks ||= []).push([+id, +attacker]); // 509.1i
    }
  }
  bandBlocks(s);
  for (const [id, a] of Object.entries(s.combat.attackers)) {
    s.events.push(a.blocked ? { type: 'AttackerBlocked', attacker: +id, blockers: [...a.blockers], defender: defenderOf(s, a.target) } : { type: 'AttackerUnblocked', attacker: +id, target: a.target });
  }
  const held = Object.entries(s.combat.attackers).filter(([, a]) => a.blocked && a.blockers.length);
  if (held.length) s.events.push({ type: 'BlockersDeclared', blockers: [...new Set(held.flatMap(([, a]) => a.blockers))], attackers: held.map(([id]) => +id) }); // "whenever one or more creatures block" (Tide of War)
  const free = Object.entries(s.combat.attackers).filter(([, a]) => !a.blocked); // "whenever one or more creatures … aren't blocked": once per combat
  if (free.length) s.events.push({ type: 'AttackerUnblockedOnce', attackers: free.map(([id]) => +id), targets: [...new Set(free.map(([, a]) => a.target))], player: s.turn.active });
}

/**
 * 509.1c: blocking requirements ("all creatures able to block it do so", "must be blocked if able"): what they force
 * (the default) and the first one a declaration breaks.
 * shortcut: each requirement is checked on its own instead of maximizing over all declarations; requirements on attackers
 * with menace are not enforced, and "must be blocked" only counts blockers no lure binds. Enough for single lures.
 */
function requirements(s, opts, mine) {
  const kw = (a, k) => hasKw(ch(s, s.objs[a]), k) && !hasKw(ch(s, s.objs[a]), 'Menace');
  // "must be blocked if able", "… by a Dalek if able" (MustBeBlockedBy <Valid>): which blockers can satisfy it, null if none is needed
  const mustBy = a => (kw(a, MUST) || kw(a, EXACTLY_ONE) ? 'Creature' : (!hasKw(ch(s, s.objs[a]), 'Menace') && ch(s, s.objs[a]).keywords.find(k => k.startsWith('MustBeBlockedBy '))?.slice(16).trim()) || null);
  const can = (o, a) => { const by = mustBy(a); try { return !!by && o.attackers.includes(a) && valid(s, o.id, by, { ctrl: s.objs[a].ctrl, src: a }); } catch { return false; } };
  const name = id => ch(s, s.objs[id]).name, same = (a, b) => String(a) === String(b);
  const bound = o => (m => (m?.turn === s.turn.n ? m.attackers : []))(s.objs[o.id].mustBlock); // "blocks this creature this turn if able" (MustBlock)
  const allBy = (o, a) => { const k = ch(s, s.objs[a]).keywords.find(k => k.startsWith('MustBeBlockedByAll:')); try { return !!k && valid(s, o.id, k.split(':')[1], { ctrl: s.objs[a].ctrl, src: a }); } catch { return false; } }; // "all Walls able to block it do so" (Marble Priest)
  const menace = a => hasKw(ch(s, s.objs[a]), 'Menace'); // shortcut: a requirement to block a menace attacker is dropped (one blocker alone can't, 509.1c), upgrade to pair forced blockers
  const lures = o => o.attackers.filter(a => !menace(a) && (kw(a, LURE) || bound(o).some(b => same(b, a)) || allBy(o, a)));
  const forced = opts.filter(o => lures(o).length).map(o => ({ id: o.id, attacker: lures(o)[0] }));
  const free = opts.filter(o => !lures(o).length);
  for (const a of mine.filter(a => mustBy(a) && !forced.some(x => same(x.attacker, a)))) {
    const o = free.find(o => can(o, a) && !forced.some(x => same(x.id, o.id)));
    if (o) forced.push({ id: o.id, attacker: a });
  }
  const musts = activeStatics(s, 'MustBlock'), mustBlock = o => o.attackers.some(a => !menace(a)) && musts.some(({ st, sa }) => { try { return valid(s, o.id, st.ValidCreature, sa); } catch { return false; } }); // "blocks this turn if able" (509.1c): any attacker
  for (const o of free.filter(o => mustBlock(o) && !forced.some(x => same(x.id, o.id)))) forced.push({ id: o.id, attacker: o.attackers.find(a => !menace(a)) });
  const error = v => {
    const blocks = id => v.find(x => same(x.id, id));
    for (const o of opts) if (lures(o).length && !lures(o).some(a => same(blocks(o.id)?.attacker, a))) return `${name(o.id)} muss ${name(lures(o)[0])} blocken`;
    const spare = (o, a) => can(o, a) && !(blocks(o.id) && mustBy(blocks(o.id).attacker)); // not busy with another such attacker
    for (const a of mine) if (mustBy(a) && free.some(o => spare(o, a)) && !v.some(x => same(x.attacker, a) && can(opts.find(o => same(o.id, x.id)) || { attackers: [] }, a))) return `${name(a)} muss geblockt werden`;
    for (const o of free) if (mustBlock(o) && !blocks(o.id)) return `${name(o.id)} muss blocken`;
    return null;
  };
  return { forced, error };
}

const strikes = (c, first) => (first ? hasKw(c, 'First Strike') || hasKw(c, 'Double Strike') : true);
export const anyFirstStrike = s => readOnly(s, () => [...Object.keys(s.combat?.attackers || {}), ...Object.keys(s.combat?.blockers || {})]
  .some(id => s.objs[id] && (hasKw(ch(s, s.objs[id]), 'First Strike') || hasKw(ch(s, s.objs[id]), 'Double Strike'))));

/** Lethal damage for assignment (702.2c deathtouch: 1 is lethal; damage already marked counts, 510.1c). */
const lethal = (s, b, src) => { const c = ch(s, b); return hasKw(ch(s, src), 'Deathtouch') ? 1 : Math.max(0, (c.lethalByPower ? c.p : c.t) - (b.damage || 0)); };

/** 510.1: assign combat damage, then deal it all at once (510.2). first: the first-strike step (510.4). */
export function combatDamage(s, first) {
  const c = s.combat, deals = [];
  const takesPart = id => {
    const o = s.objs[id];
    if (!o) return false;
    const oc = ch(s, o);
    if (first) return strikes(oc, true);
    return !c.dealtFirst.includes(id) || hasKw(oc, 'Double Strike'); // 510.4
  };
  const info = readOnly(s, () => Object.fromEntries([...Object.keys(c.attackers), ...Object.keys(c.blockers)].map(Number).map(id => [id, takesPart(id) && { oc: ch(s, s.objs[id]), power: combatPower(s, id),
    asUnblocked: c.attackers[id]?.blocked && activeStatics(s, 'AssignCombatDamageAsUnblocked').find(({ st, sa }) => { try { return valid(s, id, st.ValidCard, sa); } catch { return false; } }) }]))); // only reads: computed once (big boards)
  for (const [id, a] of Object.entries(c.attackers).map(([k, v]) => [+k, v])) {
    if (!info[id]) continue;
    const o = s.objs[id], { oc, power, asUnblocked } = info[id];
    if (power <= 0) continue;
    const blockers = a.blockers.filter(b => s.objs[b]);
    const trample = hasKw(oc, 'Trample');
    if (!a.blocked) { if (a.target != null) deals.push([id, a.target, power]); continue; } // 510.1a // "you may have it assign its combat damage as though it weren't blocked" (Thorn Elemental)
    if (asUnblocked && a.target != null && (asUnblocked.st.Optional !== 'True' || ask(s, { seat: o.ctrl, kind: 'yesno', prompt: `${oc.name}: Kampfschaden zuteilen, als wäre sie nicht geblockt?`, default: true }))) { deals.push([id, a.target, power]); continue; }
    if (!blockers.length) { if (trample && a.target != null) deals.push([id, a.target, power]); continue; } // 510.1c, 702.19e
    if (blockers.length === 1 && !trample) { deals.push([id, blockers[0], power]); continue; }
    const need = Object.fromEntries(blockers.map(b => [b, lethal(s, s.objs[b], o)]));
    const dflt = {}; let left = power;
    for (const b of blockers) { const n = Math.min(left, need[b]); dflt[b] = n; left -= n; }
    if (left > 0) { if (trample && a.target != null) dflt[a.target] = left; else dflt[blockers.at(-1)] += left; }
    const recipients = [...blockers, ...(trample && a.target != null ? [a.target] : [])];
    // 702.22j: blocked by a creature with banding, the defending player divides it
    const split = ask(s, { seat: bandsAgainst(s, blockers) ? s.objs[blockers[0]].ctrl : o.ctrl, kind: 'damage', prompt: `Schaden von ${oc.name} verteilen (${power})`, attacker: id, amount: power, recipients, lethal: need, default: dflt,
      validate: v => {
        const keys = Object.keys(v || {});
        if (keys.some(k => !recipients.map(String).includes(k))) return 'ungültiger Empfänger';
        if (Object.values(v).some(n => !Number.isInteger(n) || n < 0)) return 'ungültige Zahl';
        if (Object.values(v).reduce((x, y) => x + y, 0) !== power) return `genau ${power} Schaden verteilen`;
        if (trample && v[a.target] > 0 && blockers.some(b => (v[b] || 0) < need[b])) return 'Trampelschaden erst nach tödlichem Schaden an allen Blockern'; // 702.19c
        return null;
      } });
    for (const [k, n] of Object.entries(split)) if (n > 0) deals.push([id, isPlayerRef(k) ? k : +k, n]);
  }
  for (const id of Object.keys(c.blockers).map(Number)) {
    const p = info[id] ? info[id].power : 0, them = blocked(s, id).filter(a => s.objs[a]);
    if (p <= 0 || !them.length) continue;
    if (them.length === 1) { deals.push([id, them[0], p]); continue; } // 510.1d
    const dflt = { [them[0]]: p }; // 510.1d: a creature blocking several attackers divides its damage among them
    // 702.22k: blocking a creature with banding, the active player divides it
    const split = ask(s, { seat: bandsAgainst(s, them) ? s.turn.active : s.objs[id].ctrl, kind: 'damage', prompt: `Schaden von ${ch(s, s.objs[id]).name} verteilen (${p})`, attacker: id, amount: p, recipients: them,
      lethal: Object.fromEntries(them.map(a => [a, lethal(s, s.objs[a], s.objs[id])])), default: dflt,
      validate: v => (Object.keys(v || {}).some(k => !them.map(String).includes(k)) ? 'ungültiger Empfänger'
        : Object.values(v).some(n => !Number.isInteger(n) || n < 0) ? 'ungültige Zahl' : Object.values(v).reduce((x, y) => x + y, 0) !== p ? `genau ${p} Schaden verteilen` : null) });
    for (const [k, n] of Object.entries(split)) if (n > 0) deals.push([id, +k, n]);
  }
  dealDamages(s, deals.map(([src, target, n]) => ({ src, target, n, combat: true }))); // 510.2: all at once
  if (first) c.dealtFirst = [...new Set(deals.map(d => d[0]))];
}
support('static:AttackRequirement', 'static:AttackRequirement.ValidCard', 'static:AttackRequirement.ValidAttacker', 'kw:Banding', 'kw:Bands with other', 'static:OptionalAttackCost', ...['ValidCard', 'Cost', 'Trigger'].map(k => `static:OptionalAttackCost.${k}`));
