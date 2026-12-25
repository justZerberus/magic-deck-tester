// Moving objects between zones (400). Every zone change makes a new object with a new id (400.7); the old id keeps
// its last known information in s.lki (608.2h, 113.7a) until the cleanup step.
import { ch, zoneOf, isCommander, log, thisTurn, newObj } from './state.js';
import { ask } from './ask.js';
import { def } from './db.js';

export function snapshot(s, o) {
  const c = ch(s, o);
  return { id: o.id, def: o.def, card: o.card, name: c.name, owner: o.owner, ctrl: o.ctrl, zone: o.zone, token: !!o.token,
    types: c.types, subtypes: c.subtypes, supertypes: c.supertypes, colors: c.colors, keywords: c.keywords, p: c.p, t: c.t, cmc: c.cmc,
    counters: { ...o.counters }, attachedTo: o.attachedTo ?? null, ...(o.zone === 'battlefield' && { attachedBy: Object.values(s.objs).filter(a => a.attachedTo === o.id && a.zone === 'battlefield').map(a => a.id) }), noAbilities: !!c.noAbilities, chosen: o.chosen, lki: true,
    ...(c.grantedTriggers?.length && { grantedTriggers: c.grantedTriggers }), // 603.10a: granted "when this dies" triggers look back too
    ...(o.remembered?.length && { remembered: [...o.remembered] }), // "when this leaves, return the exiled card" (Hofri Ghostforge's tokens)
    ...(o.zone === 'stack' && o.targets && { targets: o.targets }), // a resolved spell's targets: "a spell that targets only a single creature deals damage" (Imodane)
    ...(s.combat && o.zone === 'battlefield' && { blocking: Object.keys(s.combat.attackers).filter(k => s.combat.attackers[k].blockers.includes(o.id)).map(Number) }) }; // "the creature it's blocking" after it left (Tinder Wall)
}

/** Object or its last known information. */
export const obj = (s, id) => (typeof id === 'object' && id ? id : s.objs[id] || s.lki[id] || null); // an object itself: a card as the spell it would be (game.js castable)
/** Where a card that changed zones this turn is now (Forge keeps a card's identity; 400.7: an effect finds the card it moved); the old id if it is gone.
 * shortcut: only within the turn (s.lki is cleared as a turn starts), enough for "exile it, then return it"; keep a longer map if a card needs it. */
export function current(s, id) {
  let r = id;
  while (!s.objs[r] && s.lki[r]?.next != null) r = s.lki[r].next;
  return s.objs[r] ? r : id;
}

/**
 * 702.140c, 731.2: the mutating spell so merges with the permanent t (same object, 731.2c), on top or below.
 * The top component gives the characteristics; o.merged lists every component, top first: {card, def, face, token}.
 */
export function merge(s, so, t, top) {
  const o = s.objs[t], me = { card: so.card, def: so.def, face: so.face || 0, token: !!so.token }, onto = ch(s, o).name;
  o.merged ||= [{ card: o.card, def: o.def, face: o.face || 0, token: !!o.token }];
  if (top) { o.merged.unshift(me); Object.assign(o, { card: me.card, def: me.def, face: me.face, token: me.token || undefined }); } // 731.2d: a token only if the top is one
  else o.merged.push(me);
  if (!o.token) delete o.token;
  unlink(s, so);
  s.lki[so.id] = { ...snapshot(s, so), next: o.id };
  delete s.objs[so.id];
  log(s, `${def(so.def)?.name} mutiert ${top ? 'auf' : 'unter'} ${onto}`);
  s.events.push({ type: 'Mutates', card: o.id, mutator: so.id }); // 702.140d
}

function unlink(s, o) {
  const list = zoneOf(s, o.zone, o.owner);
  const i = list.indexOf(o.id);
  if (i >= 0) list.splice(i, 1);
  if (o.zone === 'battlefield') removeFromCombat(s, o.id);
}

/** 506.4: a permanent stops being an attacking, blocking or blocked creature. */
export function removeFromCombat(s, id) {
  if (!s.combat) return;
  delete s.combat.attackers[id];
  delete s.combat.blockers[id];
  for (const a of Object.values(s.combat.attackers)) a.blockers = a.blockers.filter(b => b !== id);
}

/**
 * 702.26b: a phased-out permanent is treated as though it doesn't exist. Same object, no zone change (702.26d): it waits in s.phased
 * with zone 'phased'. Its Auras and Equipment phase out with it, indirectly (702.26g).
 */
export function phaseOut(s, id, indirect = false) {
  const o = s.objs[id];
  if (o?.zone !== 'battlefield') return;
  unlink(s, o); // removed from combat (506.4)
  Object.assign(o, { zone: 'phased', phasedBy: o.ctrl, indirect });
  (s.phased ||= []).push(id);
  s.events.push({ type: 'PhaseOut', card: id }); // "whenever one or more other permanents phase out" (The War Doctor)
  for (const a of Object.values(s.objs)) if (a.attachedTo === id && a.zone === 'battlefield') phaseOut(s, a.id, true);
}
/** 502.1: what phased out under the active player's control phases in, with what phased out indirectly along with it. */
export function phaseIn(s, seat) {
  for (const id of [...(s.phased || [])]) if (s.objs[id]?.zone === 'phased' && s.objs[id].phasedBy === seat && !s.objs[id].indirect && !s.objs[id].noPhaseIn && !hooks.cantPhaseIn?.(s, id)) phaseInObj(s, id); // noPhaseIn: "until Oubliette leaves the battlefield"
}
/** One phased-out object phases in, with what phased out indirectly along with it. */
export function phaseInObj(s, id) {
  const o = s.objs[id];
  s.phased.splice(s.phased.indexOf(id), 1);
  o.zone = 'battlefield';
  delete o.phasedBy; delete o.indirect; delete o.noPhaseIn;
  s.battlefield.push(id);
  s.events.push({ type: 'PhaseIn', card: id }); // "whenever … phases in" (King of the Oathbreakers)
  for (const a of Object.values(s.objs)) if (a.attachedTo === id && a.zone === 'phased' && a.indirect) phaseInObj(s, a.id);
}

/** Set by replace.js: replacement effects for zone changes (614). */
export const hooks = { moving: null, entering: null, damage: null, lifeLocked: null }; // lifeLocked: statics.js

/**
 * Move object `id` to zone `to` (for library/hand/graveyard: its owner's). opts: {ctrl, pos: 'top'|'bottom'|index, tapped, face, carry}
 * (carry: properties the new permanent keeps from the spell, e.g. kicked, x).
 * Returns the new object (or null if a commander went to the command zone instead, or a token ceased to exist).
 */
export function move(s, id, to, opts = {}) {
  const o = s.objs[id];
  if (!o) return null;
  if (o.effect) { vanish(s, id); return null; } // an effect leaving the command zone is gone (Forge "exile this effect": Spark Double)
  if (o.zone === 'stack' && (o.alt === 'Flashback' || o.alt === 'Harmonize' || o.alt === 'Beam me up' || o.alt === 'Jump-start' || o.aftermath) && to !== 'stack') to = 'exile'; // 702.34a, 702.127a, 702.133a
  if (o.zone === 'stack' && o.exileInstead && to === 'graveyard') to = 'exile'; // "if that spell would be put into your graveyard, exile it instead"; shortcut: only as it leaves the stack, not later that turn
  const asked = to; // 903.9c: only the commander card of a merged permanent goes to the command zone
  // 903.9b: a commander that would go to its owner's hand or library may go to the command zone instead
  if ((to === 'hand' || to === 'library') && isCommander(s, o) && o.zone !== 'command' &&
      ask(s, { seat: o.owner, kind: 'yesno', prompt: `${def(o.def).name} in die Kommandozone statt ${to === 'hand' ? 'auf die Hand' : 'in die Bibliothek'}?`, default: true })) to = 'command';
  // 122.1h; shortcut: applied before other replacements, the affected player doesn't choose the order (616.1)
  if (to === 'exile' && o.zone === 'battlefield' && hooks.cantExile?.(s, id)) return null; // "triggered abilities you control can't cause you to exile …" (The Master, Multiplied)
  if (to === 'graveyard' && o.zone === 'battlefield' && o.counters?.FINALITY > 0) to = 'exile';
  if ((o.unearthed || o.exileOnLeave) && o.zone === 'battlefield' && to !== 'exile') to = 'exile'; // 702.84a; shortcut: like finality, before other replacements
  if (to === 'graveyard' && o.zone === 'battlefield' && s.effects.some(e => e.exileIfDies?.includes(o.id))) to = 'exile'; // "if it would die this turn, exile it instead" (DealDamage ReplaceDyingDefined$)
  if (hooks.moving && hooks.moving(s, o, to) === null) return null; // 614: the move was replaced
  s.lki[id] = snapshot(s, o);
  unlink(s, o);
  delete s.objs[id];
  if (o.zone === 'battlefield') for (const a of Object.values(s.objs)) if (a.attachedTo === id) { a.attachedTo = null; (s.lki[id].attachments ||= []).push(a.id); } // 704.5m/n check later; LKI: "an Equipment that was attached to it"
  // 400.7: a new object, so copy effects on the old one end
  const n = { id: s.nextId++, ts: s.ts++, card: o.card, def: o.card ? s.cards[o.card].def : o.def, owner: o.owner, zone: to, face: opts.face ?? 0,
    ctrl: to === 'battlefield' || to === 'stack' ? opts.ctrl ?? o.owner : o.owner };
  if (o.token) n.token = true;
  if (to === 'battlefield' && s.dayNight === 'night' && !n.face && def(n.def)?.mode === 'DoubleFaced' && def(n.def).faces[0].keywords.includes('Daybound')) n.face = 1; // 702.145b
  if (opts.faceDown || (o.hidden && to === 'battlefield')) { n.hidden = o.hidden || { def: n.def, face: n.face }; n.def = o.hidden ? o.def : opts.faceDown; n.face = 0; } // 708.3: it stays face down
  if (opts.lookers && n.hidden) n.lookers = opts.lookers; // "you may look at it for as long as it remains exiled" (view.js)
  if (to === 'battlefield' && def(n.def)?.room) { if (opts.face == null) n.face = 3; else s.events.push({ type: 'UnlockDoor', card: n.id, player: n.ctrl, door: n.face }); } // 709.5d, 709.5h: the door cast is unlocked
  n.entered = [s.turn?.n, o.zone]; // "entered … this turn"
  if (to === 'battlefield') n.enteredUnder = n.ctrl; // "entered under your control" (EnteredUnder)
  if (to === 'exile' && s.actor != null) n.exiledBy = s.actor; // "exiled by an ability you controlled" (ExiledByYou); shortcut: not set when exiled as a cost
  if (s.turn) (thisTurn(s).moved ||= []).push([n.id, o.zone, to]); // Count$ThisTurnEntered (read via LKI once it moved on)
  if (to === 'exile' && opts.by != null) n.exiledWith = opts.by; // 406.6: exiled with that source
  if (to === 'exile' && opts.exiler != null) n.exiler = opts.exiler; // the player who exiled it ("cards they exiled with Shared Fate")
  if (o.copy) { if (to === 'battlefield') n.token = true; else n.copy = true; } // 608.3f; elsewhere it ceases to exist (704.5e)
  if (to === 'battlefield') { Object.assign(n, { tapped: !!opts.tapped, since: s.turn.n, damage: 0 }, opts.carry, s.resolving && { via: s.resolving }); n.counters = entryCounters(s, n); } // after carry: compleated reads it
  // "counters remain on it as it moves to any zone other than a player's hand or library" (Skullbriar); shortcut: only its own static (ValidCard$ Card.Self), as all such cards have
  if (!['hand', 'library'].includes(to) && !o.hidden && def(o.def)?.faces[o.face || 0]?.statics.some(st => st.Mode === 'CountersRemain')) n.counters = Object.fromEntries(Object.entries({ ...o.counters, ...n.counters }).map(([k]) => [k, (o.counters?.[k] || 0) + (n.counters?.[k] || 0)]));
  if (n.extraCounters) { for (const [k, v] of Object.entries(n.extraCounters)) n.counters[k] = (n.counters[k] || 0) + v; delete n.extraCounters; } // "enters with additional counters" (614.1c)
  if (to === 'graveyard' || to === 'exile') { if (isCommander(s, n)) n.cmdReturn = true; } // 704.6d
  s.objs[n.id] = n;
  s.lki[id].next = n.id; // current()
  if (o.zone === 'stack' && to === 'battlefield') {
    for (const e of s.effects) if (e.ids?.includes(id)) e.ids.push(n.id); // 400.7a: effects on a permanent spell continue on the permanent it becomes
    for (const x of s.exile) if (s.objs[x].exiledWith === id) s.objs[x].exiledWith = n.id; // 607.2q: cards exiled while paying its cost are "exiled with" the permanent
  }
  for (const m of opts.materials || []) { const x = s.objs[current(s, m)]; if (x?.zone === 'exile' && x.id !== n.id) x.exiledWith = n.id; } // 702.167c: already as it enters (Apex Observatory's choice)
  if (to === 'battlefield') hooks.entering?.(s, n, o.zone); // 614.12
  s.events.push({ type: 'ChangesZone', id: n.id, old: id, origin: o.zone, destination: to, ...((opts.by ?? s.cause) != null && { by: opts.by ?? s.cause, byCtrl: obj(s, opts.by ?? s.cause)?.ctrl }), ...(opts.craft && { craft: true }) }); // craft: exiled paying a craft cost (Market Gnome) // by: the source of the spell or ability that moved it
  if (o.zone === 'battlefield') { s.left.push(id); const t = thisTurn(s); if (!(t.leftCtrl ||= []).includes(o.ctrl)) t.leftCtrl.push(o.ctrl); if (!ch(s, o).types.includes('Land')) t.leftNonland = true; } // 603.10a look-back; revolt, void
  if (to === 'battlefield' && s.turn && ch(s, n).types.includes('Land')) { const t = thisTurn(s); if (!(t.landfall ||= []).includes(n.ctrl)) t.landfall.push(n.ctrl); } // landfall: "if you had a land enter the battlefield under your control this turn"
  const list = zoneOf(s, to, n.owner);
  if (to === 'library' && typeof opts.pos === 'number') list.splice(opts.pos, 0, n.id); // "seventh from the top": LibraryPosition$ 6
  else if (to === 'library' && opts.pos !== 'bottom') list.unshift(n.id); // index 0 is the top
  else list.push(n.id); // stack: last is the top
  if (o.merged && o.zone === 'battlefield') for (const x of o.merged.slice(1)) { // 731.3: each component goes there; tokens cease to exist (111.8); shortcut: the others via exile, as with melded cards
    if (!x.card) continue;
    const c = s.cards[x.card], b = newObj(s, { card: x.card, def: c.def, owner: c.owner, ctrl: c.owner, zone: 'exile', face: 0 });
    s.exile.push(b.id);
    move(s, b.id, to === 'command' ? asked : to, { pos: opts.pos });
  }
  if (o.melded && o.zone === 'battlefield') { // 713.8: two cards go there; shortcut: the other one from exile, so "dies" triggers once and "a card is put into a graveyard" twice
    const c = s.cards[o.melded], b = newObj(s, { card: o.melded, def: c.def, owner: c.owner, ctrl: c.owner, zone: 'exile', face: 0 });
    s.exile.push(b.id);
    move(s, b.id, to, { pos: opts.pos });
  }
  if (!HIDDEN.includes(o.zone) || !HIDDEN.includes(to)) log(s, `${n.hidden ? 'Verdeckte Karte' : s.lki[id].name || def(n.def)?.name}: ${ZONE[o.zone]} → ${ZONE[to]}`); // hidden moves stay out of the public log
  return n;
}

const HIDDEN = ['library', 'hand'];
export const ZONE = { library: 'Bibliothek', hand: 'Hand', graveyard: 'Friedhof', battlefield: 'Schlachtfeld', stack: 'Stapel', exile: 'Exil', command: 'Kommandozone' };

/** 306.5b, 310.4b: planeswalkers enter with loyalty counters, battles with defense counters. */
export function entryCounters(s, o) {
  const c = ch(s, { ...o, zone: 'library' }), out = {};
  const loyalty = c.loyalty === 'X' ? o.x || 0 : c.loyalty; // "Loyalty:X": the X paid (Nissa, Steward of Elements; 107.3m)
  if (c.types.includes('Planeswalker') && typeof loyalty === 'number') out.LOYALTY = Math.max(0, loyalty - (c.keywords.includes('Compleated') ? 2 * (o.phyrexianLife || 0) : 0)); // 702.150a
  if (c.types.includes('Battle') && typeof c.face?.defense === 'number') out.DEFENSE = c.face.defense;
  return out;
}

/** Remove an object from the game entirely (tokens off the battlefield 704.5d, players leaving 800.4a). */
export function vanish(s, id, lki) {
  const o = s.objs[id];
  if (!o) return;
  s.lki[id] = lki || snapshot(s, o);
  unlink(s, o);
  delete s.objs[id];
}
