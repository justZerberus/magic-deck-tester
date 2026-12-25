// Evaluating Forge expressions against the game state: Valid$ filters (CardProperty.java), Defined$ references,
// amounts (SVar "Count$…", AbilityUtils.calculateAmount). sa = the running spell/ability (see ability.js).
import { ch, is, hasKw, opponents, living, isCommander, thisTurn, sick, STEPS } from '../state.js';
import { obj, current } from '../zones.js';
import { inPhases } from '../triggers.js';
import { isPlayerRef, seatOf, playerRef, commanderCard, canSacrifice, cantTransform } from '../ops.js';
import { support } from './registry.js';
import { isTypeWord, isCreatureType, creatureTypes, def } from '../db.js';
import { identity } from '../mana.js';
import { enchantable } from '../sba.js';
import { activeStatics, readOnly, cantPutCounter } from '../statics.js';
import { cantTurnFaceUp } from '../replace.js';
import { manaAbilities } from '../mana.js';
import { treeOf, runtime, targetOptions } from './ability.js'; // circular: used at call time only

const COLORS = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
// All: any card, as in "ExileFromHand<1/All>" (Herigast, Erupting Nullkite)
const OBJECT_WORDS = { Card: () => true, Object: () => true, All: () => true, Any: () => true, SpellAbility: () => true, // "a spell or ability": the object it comes from (BecomesTarget ValidSource$)
  Permanent: (o, c) => o.zone === 'battlefield' || ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].some(t => c.types.includes(t)), Spell: o => o.zone === 'stack' && !o.ability, Effect: o => !!o.effect,
  Activated: o => !!o.ability && !o.trigger, Triggered: o => !!o.trigger, Ability: o => !!o.ability }; // abilities on the stack (Summary Dismissal: "counter all abilities") // Permanent elsewhere: a permanent card (110.4)
export const CMP = { EQ: (a, b) => a === b, NE: (a, b) => a !== b, LT: (a, b) => a < b, LE: (a, b) => a <= b, GT: (a, b) => a > b, GE: (a, b) => a >= b };

/** What the source chose ("choose a creature type/color/player/card"): kept on the object, or on the running ability if it is gone. */
export const chosenOf = (s, sa) => ({ ...obj(s, sa.src)?.chosen, ...sa.chosen });

/** Object or LKI plus its characteristics (LKI already holds them). */
const VIEWS = new WeakMap(); // the same characteristics object only while nothing changes (statics.js readOnly memo): its view can be reused (Fuzz 180: Coat of Arms, n² views)
function view(s, o) {
  if (o.lki) return o;
  const c = ch(s, o), v = VIEWS.get(c);
  if (v?.id === o.id) return v;
  const n = { ...c, ...o, name: c.name };
  VIEWS.set(c, n);
  return n;
}

const typeMatch = (c, w) => (/^Non[a-z]/.test(w) ? !typeMatch(c, w[3].toUpperCase() + w.slice(4)) : c.types.includes(w) || hasSubtype(c, w) || c.supertypes.includes(w)); // "choose land or nonland" (Gollum, Scheming Guide)
/** 702.73a changeling: every creature type. */
export const hasSubtype = (c, w) => c.subtypes.includes(w) || (c.keywords.includes('Changeling') && isCreatureType(w));
const creatureTypesOf = c => (c.keywords.includes('Changeling') ? ['*'] : c.subtypes);

// Card properties ("Creature.<prop>+<prop>"); value: (s, o, c, sa, arg) -> boolean.
/** What is attached to o; an object that left the battlefield keeps what was attached as it last existed (LKI attachments). */
const attachedOf = (s, o) => (o.attachments ? o.attachments.map(id => obj(s, id)).filter(Boolean) : s.battlefield.map(id => s.objs[id]).filter(a => a.attachedTo === o.id));
const PROPS = {
  "withDoctor's": (s, o, c, sa, arg) => arg === 'companion' && hasKw(c, "Doctor's companion"), // a keyword of two words (702.124m): "withDoctor's companion" (Rose Noble)
  dealtDamagetoAny: (s, o) => !!o.dealtDamage, // "if it hasn't dealt damage yet" (Karakyk Guardian)
  EnteredUnder: (s, o, c, sa, arg) => defined(s, sa, arg || 'You').includes(playerRef(o.enteredUnder ?? o.ctrl)), // "entered the battlefield under your control this turn" (Shaile)
  DefendingPlayerCtrl: (s, o) => { const d = defenders(s, null); return d.length ? d.includes(o.ctrl) : o.ctrl !== s.turn.active; }, // shortcut: before attackers are declared, any opponent of the active player (Blaze of Glory, two-player wording)
  ExiledByYou: (s, o, c, sa) => o.zone === 'exile' && o.exiledBy === sa.ctrl, // Evelyn, the Covetous; Haldan, Avid Arcanist
  CanBeSacrificedBy: (s, o) => canSacrifice(s, o.id), // shortcut: who sacrifices is ignored, as no card stops only some players (Eumidian Wastewaker)
  NameNotEnchantingEnchantedPlayer: (s, o, c, sa) => { const p = defined(s, sa, 'EnchantedPlayer')[0]; return !s.battlefield.some(id => p != null && s.objs[id].attachedTo === p && view(s, s.objs[id]).name === c.name); }, // Curse of Misfortunes
  IsPrepared: (s, o) => o.prepared != null, prepared: (s, o) => o.prepared != null, // 723.3
  IsSuspected: (s, o) => s.effects.some(e => e.suspect && e.ids.includes(o.id)), // 701.60
  IsSolved: (s, o) => !!o.solved, // 702.169
  harnessed: (s, o) => !!o.harnessed,
  escaped: (s, o) => !!o.escaped, // 702.138c
  surged: (s, o) => !!o.surged || o.alt === 'Surge', // 702.117b: a permanent or a spell
  prowled: (s, o) => o.alt === 'Prowl', // 702.76: the spell, cast for its prowl cost
  Mayhem: (s, o) => o.alt === 'Mayhem', // "if this spell's mayhem cost was paid" (Sandman's Quicksand, 702.187b)
  madness: (s, o) => !!o.madness || o.alt === 'Madness', // 702.35: cast for its madness cost
  surveilledThisTurn: (s, o) => o.surveilled === s.turn.n, // put into the graveyard by surveil this turn (Eye of Duskmantle)
  FullyUnlocked: (s, o) => !!def(o.def)?.room && o.face === 2, // 709.5i
  IsSaddled: (s, o) => o.saddled != null && o.saddled === s.turn?.n, // 702.171b
  SaddledThisTurn: (s, o, c, sa) => (thisTurn(s).saddlers?.[sa.src] || []).includes(o.id), // "a creature that saddled it this turn" (The Gitrog)
  CrewedThisTurn: (s, o, c, sa) => (thisTurn(s).crewers?.[sa.src] || []).includes(o.id), // "a creature that crewed it this turn"
  CrewedBySourceThisTurn: (s, o, c, sa) => (thisTurn(s).crewers?.[o.id] || []).includes(sa.src), // "a Vehicle crewed by this creature this turn" (Balthier and Fran)
  ...Object.fromEntries(['Warp', 'Blitz', 'Sneak', 'Bestow', 'Disturb'].map(k => [k, (s, o) => o.alt === k])), // Disturb: "spend this mana only to pay a disturb cost" (Unblinking Observer); shortcut: the check before casting probes without alt, so such mana can't make a disturb cast affordable, upgrade if it matters // "Spell.Warp": cast for that alternative cost
  impending: (s, o) => !!o.impending, // 702.176a
  cmcEven: (s, o, c) => c.cmc % 2 === 0, cmcOdd: (s, o, c) => c.cmc % 2 === 1,
  powerEven: (s, o, c) => c.p % 2 === 0, powerOdd: (s, o, c) => Math.abs(c.p % 2) === 1, // Zimone's Hypothesis
  equalPT: (s, o, c) => c.p != null && c.p === c.t, // "a creature with equal power and toughness" (Symmetry Matrix)
  hasAbility: (s, o, c, sa, arg) => (def(o.def)?.faces[o.face || 0]?.abilities || []).some(a => a.AB && (!/hasTapCost/.test(arg || '') || /(^| )T( |$)/.test(a.Cost || ''))), // "Activated.hasTapCost" (Magewright's Stone); shortcut: printed abilities only
  hasNonManaActivatedAbility: (s, o) => (def(o.def)?.faces[o.face || 0]?.abilities || []).some(a => a.AB && !/^Mana/.test(a.AB)), // Ravager Wurm; shortcut: printed abilities only, like hasManaAbility
  hasManaAbility: (s, o) => (def(o.def)?.faces[o.face || 0]?.abilities || []).some(a => /^Mana/.test(a.AB || '')), // shortcut: printed mana abilities only, not granted ones
  foretold: (s, o) => o.foretold != null, // 702.143
  suspended: (s, o) => o.zone === 'exile' && (o.counters?.TIME || 0) > 0 && ch(s, o).keywords.some(k => k.startsWith('Suspend')), // 702.62b
  StrictlySelf: (s, o, c, sa) => o.id === sa.src,
  DefenderCtrl: (s, o, c, sa) => defenders(s, sa.src).includes(o.ctrl),
  EquippedByEnchanted: (s, o, c, sa) => { const e = obj(s, sa.src)?.attachedTo; return e != null && !isPlayerRef(e) && s.objs[e]?.attachedTo === o.id; }, // "the creature enchanted Equipment is attached to" (Artificer's Hex)
  DefenderCtrlForRemembered: (s, o, c, sa) => (sa.remembered || []).some(r => !isPlayerRef(r) && defenders(s, current(s, r)).includes(o.ctrl)), // "defending player" of the attacker in hand (Mercadia's Downfall, RepeatEach)
  IsRingbearer: (s, o) => o.zone === 'battlefield' && s.players[o.ctrl]?.ringBearer === o.id, // 701.54e
  PartnerOfSource: (s, o, c, sa) => ch(s, obj(s, sa.src) || {}).keywords?.some(k => k === `Partner with:${c.name}` || k.startsWith(`Partner with:${c.name}:`)), // 702.124j: the named partner
  IsMonstrous: (s, o) => o.monstrous != null, monstrous: (s, o) => o.monstrous != null, // 701.37b
  goaded: (s, o) => s.effects.some(e => e.goad != null && e.ids.includes(o.id)), // 701.15
  IsGoaded: (s, o) => s.effects.some(e => e.goad != null && e.ids.includes(o.id)),
  ExiledWithSource: (s, o, c, sa) => o.exiledWith != null && o.exiledWith === sa.src, // 406.6, 607.2a
  PromisedGift: (s, o) => o.promised != null, // 702.174k
  DrawnThisTurn: (s, o) => o.zone === 'hand' && o.drawnTurn === s.turn.n, // a new object once it leaves the hand (400.7)
  ExiledWithEffectSource: (s, o, c, sa) => o.exiledWith != null && o.exiledWith === s.objs[sa.src]?.host, // "cards exiled with EFFECTSOURCE" (Kayla's Music Box)
  ExiledWithSourceLKI: (s, o, c, sa) => o.exiledWith != null && o.exiledWith === sa.src, // read on the card as it left exile
  HasDevoured: (s, o) => o.devoured > 0, // 702.82b
  IsRenowned: (s, o) => !!o.renowned, notRenowned: (s, o) => !o.renowned, // 702.112b
  casualty: (s, o) => !!o.casualty, // 702.153a: its casualty cost was paid
  tributed: (s, o) => !!o.tributed, // 702.104b
  conspired: (s, o) => !!o.conspired, // 702.78a: its conspire cost was paid
  Teamwork: (s, o) => !!o.teamwork, // 702.194b: cast using teamwork
  faceDown: (s, o) => !!o.hidden, faceUp: (s, o) => !o.hidden, // 708.2
  canReceiveCounters: (s, o, c, sa, arg) => !cantPutCounter(s, o.id, arg.trim()), // "if it can have a +1/+1 counter put on it" (Experimental Lab; 122.1)
  canBeTurnedFaceUp: (s, o) => !!o.hidden && !cantTurnFaceUp(s, o) && !def(o.hidden.def)?.faces[o.hidden.face || 0]?.types.some(t => t === 'Instant' || t === 'Sorcery'), // 701.40e: a manifested instant or sorcery stays face down
  exertedThisTurn: (s, o) => o.exerted === s.turn.n, notExertedThisTurn: (s, o) => o.exerted !== s.turn.n, // 701.43
  manifested: (s, o) => !!o.hidden && !!o.manifested && o.def === '@facedown', cloaked: (s, o) => !!o.hidden && !!o.manifested && o.def === '@facedown-ward',
  IsImprinted: (s, o, c, sa) => (s.objs[sa.src]?.imprinted || []).some(r => r === o.id || (o.zone === 'stack' && current(s, r) === o.id)), // a spell cast from the remembered card is still it (Forge keeps a cast card's identity; "when you cast that card")
  EffectSource: (s, o, c, sa) => s.objs[sa.src]?.host === o.id,
  CanTransform: (s, o) => def(o.def)?.mode === 'DoubleFaced' && o.zone === 'battlefield' && !cantTransform(s, o.id), // 701.27d
  CanBeEnchantedBy: (s, o, c, sa) => { const aura = obj(s, current(s, sa.src)); return !!aura && o.zone === 'battlefield' && enchantable(s, { ...aura, attachedTo: o.id, ctrl: sa.ctrl }, ch(s, aura)); }, // "a creature this Aura could enchant" (Takklemaggot, Infectious Rage); shortcut: protection not checked
  CanEnchantEquippedBy: (s, o, c, sa) => { // "Aura and Equipment cards that could be attached to enchanted creature" (Mantle of the Ancients); shortcut: protection not checked
    const host = s.objs[s.objs[sa.src]?.attachedTo];
    if (!host || host.zone !== 'battlefield') return false;
    return c.subtypes.includes('Equipment') ? is(ch(s, host), 'Creature') : c.subtypes.includes('Aura') && enchantable(s, { ...o, attachedTo: host.id, ctrl: sa.ctrl }, c);
  },
  CastSaSource: (s, o, c, sa) => o.id === sa.src || (o.card != null && o.card === obj(s, sa.src)?.card), // the spell itself ("other spells you've cast")
  RememberedPlayerCtrl: (s, o, c, sa) => (sa.remembered || []).includes(playerRef(o.ctrl)),
  RememberedPlayerOwn: (s, o, c, sa) => (sa.remembered || []).includes(playerRef(o.owner)),
  TargetedPlayerCtrl: (s, o, c, sa) => defined(s, sa, 'TargetedPlayer').includes(playerRef(o.ctrl)),
  TargetedPlayerOwn: (s, o, c, sa) => defined(s, sa, 'TargetedPlayer').includes(playerRef(o.owner)),
  HasCounters: (s, o) => Object.values(o.counters || {}).some(n => n > 0),
  enchanted: (s, o) => attachedOf(s, o).some(a => ch(s, a).subtypes.includes('Aura')),
  Permanent: (s, o, c) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].some(x => c.types.includes(x)), // 110.4: a permanent card (as a property)
  YouCtrl: (s, o, c, sa) => o.ctrl === sa.ctrl,
  cmcChosenEvenOdd: (s, o, c, sa) => chosenOf(s, sa).evenOdd != null && c.cmc % 2 === chosenOf(s, sa).evenOdd, // Mutinous Massacre
  cmcNotChosenEvenOdd: (s, o, c, sa) => chosenOf(s, sa).evenOdd != null && c.cmc % 2 !== chosenOf(s, sa).evenOdd, // Ashling's Prerogative
  hadToAttackThisCombat: (s, o) => !!s.combat?.attackers[o.id]?.forced, // 508.1d: attacked under a requirement, e.g. goaded (Firkraag)
  attackedThisTurn: (s, o) => (thisTurn(s).attacked || []).some(([id]) => id === o.id),
  YourTeamCtrl: (s, o, c, sa) => o.ctrl === sa.ctrl, // 810: no teams in Commander
  firstTurnControlled: (s, o) => o.zone === 'battlefield' && sick(s, o), // not controlled continuously since the controller's most recent turn began (302.6; Total War)
  ActivePlayerCtrl: (s, o) => o.ctrl === s.turn.active, // "creature the active player controls" (Delirium, Total War)
  OppCtrl: (s, o, c, sa) => o.ctrl !== sa.ctrl,
  YouOwn: (s, o, c, sa) => o.owner === sa.ctrl,
  YouDontOwn: (s, o, c, sa) => o.owner !== sa.ctrl,
  ...Object.fromEntries(['Loyalty', 'Exhaust', 'PowerUp', 'Ninjutsu', 'Outlast', 'Boast', 'Cycling', 'Eternalize', 'Embalm', 'hasTapCost'].map(k => [k, (s, o) => !!o.props?.includes(k)])), // an activated ability on the stack ("Activated.Loyalty")
  targetedBy: (s, o, c, sa) => Object.values(sa?.targets || {}).flat().map(String).includes(String(o.id)), // a target of this spell or ability
  ManaAbility: () => false, // 605.3a: mana abilities don't use the stack, so an ability seen here never is one ("Activated.!ManaAbility")
  SacrificedToPay: (s, o) => !!o.sacrificed?.length, // an ability whose cost sacrificed permanents (Ashnod the Uncaring)
  hasXCost: (s, o) => (def(o.def)?.faces[o.face || 0]?.cost || []).includes('X'), // 107.3: X in its mana cost
  OppOwn: (s, o, c, sa) => o.owner !== sa.ctrl,
  YouDontCtrl: (s, o, c, sa) => o.ctrl !== sa.ctrl,
  OwnerDoesntControl: (s, o) => o.ctrl !== o.owner, // Bronze Bombshell
  FoughtThisTurn: (s, o) => o.fought === s.turn.n,
  Other: (s, o, c, sa) => o.id !== sa.src && (sa.src == null || current(s, sa.src) !== o.id), // a dies trigger's "other creature cards" (Moorland Rescuer): not the card it became
  otherAbility: (s, o, c, sa) => o.id !== sa.id, // "all other activated and triggered abilities": not the resolving one (Ulalek)
  StrictlyOther: (s, o, c, sa) => o.id !== sa.src, // ids change with zones (400.7), so "other" never matches an older self
  Above: (s, o, c, sa) => { const g = o.zone === 'graveyard' ? s.players[o.owner].graveyard : []; return g.includes(sa.src) && g.indexOf(o.id) > g.indexOf(sa.src); }, // "above this card in your graveyard" (Ashen Ghoul): later cards are on top
  DirectlyAbove: (s, o, c, sa) => { const g = o.zone === 'graveyard' ? s.players[o.owner].graveyard : []; return g.includes(sa.src) && g.indexOf(o.id) === g.indexOf(sa.src) + 1; }, // Krovikan Horror
  TopGraveyard: (s, o) => o.zone === 'graveyard' && s.players[o.owner].graveyard.at(-1) === o.id, // "the top card of your graveyard"
  BottomGraveyard: (s, o) => o.zone === 'graveyard' && s.players[o.owner].graveyard[0] === o.id, // Phyrexian Furnace
  withAwaken: (s, o, c) => c.keywords.some(k => /^Awaken\b/.test(k)), // Halimar Tidecaller
  withLevel: (s, o, c, sa, arg) => arg === 'up' && c.keywords.some(k => /^Level up\b/.test(k)), // "each creature you control with level up" (Venerated Teacher)
  TopGraveyardCreature: (s, o) => o.zone === 'graveyard' && s.players[o.owner].graveyard.findLast(id => is(ch(s, s.objs[id]), 'Creature')) === o.id, // the newest creature card (graveyards keep their order here; last is the top)
  TopLibrary: (s, o) => o.zone === 'library' && s.players[o.owner].library[0] === o.id,
  withMadness: (s, o, c) => hasKw(c, 'Madness'), // "discard a creature card with madness" (Anje Falkenrath)
  BottomLibrary: (s, o) => o.zone === 'library' && s.players[o.owner].library.at(-1) === o.id, // "all but the bottom card" (Jace, Reality Sculptor)
  DiscardedThisTurn: (s, o) => o.discarded != null && o.discarded === s.turn?.n && o.zone === 'graveyard', // "the cards you discarded this turn" (Shadow of the Grave)
  Historic: (s, o, c) => c.supertypes.includes('Legendary') || c.types.includes('Artifact') || c.subtypes.includes('Saga'), // 700.6
  ControlledBy: (s, o, c, sa, arg) => controllers(s, sa, arg).includes(o.ctrl),
  OwnedBy: (s, o, c, sa, arg) => valid(s, playerRef(o.owner), arg, sa), // "Card.OwnedBy Opponent.!Active"
  ProtectedBy: (s, o, c, sa, arg) => o.protector != null && valid(s, playerRef(o.protector), arg, sa), // 310.9e "Battle.ProtectedBy You"
  OppProtect: (s, o, c, sa) => (o.protector ?? o.ctrl) != null && (o.protector ?? o.ctrl) !== sa.ctrl, // "each battle an opponent protects" (Etched Host Doombringer)
  Self: (s, o, c, sa) => o.id === sa.src,
  ThisTurnCast: (s, o) => (thisTurn(s).cast || []).some(id => id === o.id || current(s, id) === o.id), // "cast this turn": the spell or the permanent it became (Planetarium: once each turn)
  copiedSpell: (s, o) => !!o.copy && o.card == null && !o.token, // a copy of a spell, not a card (707.10; The War Doctor: not counted when it is exiled)
  phasedOutOther: (s, o, c, sa) => o.zone === 'phased' && String(o.id) !== String(sa.src), // (The War Doctor)
  phasedOutPermanent: (s, o) => o.zone === 'phased', // "permanents can't phase in" (The City on the Edge of Forever's Human, Disciple of Caelus Nin)
  token: (s, o) => !!o.token || (!!o.copy && o.card == null), // 108.2: a copy isn't a card either (Forge: "Instant.!token" = an instant card; Eye of the Storm)
  nonToken: (s, o) => !o.token && !(o.copy && o.card == null),
  tapped: (s, o) => !!o.tapped,
  untapped: (s, o) => !o.tapped,
  EnchantedControllerCtrl: (s, o, c, sa) => { const at = obj(s, obj(s, sa.src)?.attachedTo); return !!at && !isPlayerRef(at.id) && (o.zone === 'battlefield' ? o.ctrl : o.owner) === at.ctrl; }, // "… in the graveyard of enchanted creature's controller"
  attackersBandedWith: (s, o, c, sa) => { const A = s.combat?.attackers || {}, b = A[sa.src]?.band; return b != null && String(o.id) !== String(sa.src) && A[o.id]?.band === b; }, // 702.22: other attackers in its band
  attacking: (s, o, c, sa, arg) => { const a = s.combat?.attackers[o.id]; return !!a && (!arg || (a.target != null && valid(s, a.target, arg, sa))); }, // "attacking Player.EnchantedBy"
  attackingYou: (s, o, c, sa) => s.combat?.attackers[o.id]?.target === playerRef(sa.ctrl),
  attackingYouOrYourPW: (s, o, c, sa) => attackingYourSide(s, o, sa),
  attackingYouOrYourPWLKI: (s, o, c, sa) => attackingYourSide(s, o, sa), // attackers are still on the battlefield when this is read
  unblocked: (s, o) => !!s.combat?.attackers[o.id] && ['blockers', 'firststrike', 'damage', 'endcombat'].includes(s.turn.step) && !s.combat.attackers[o.id].blocked, // 509.1h
  blocked: (s, o) => !!s.combat?.attackers[o.id]?.blocked, // 509.1h: a blocked creature (an attacker)
  blocking: (s, o) => !!s.combat?.blockers[o.id],
  attackingAlone: (s, o) => !!s.combat?.attackers[o.id] && Object.keys(s.combat.attackers).length === 1, // 506.5
  blockingAlone: (s, o) => !!s.combat?.blockers[o.id] && Object.keys(s.combat.blockers).length === 1, // 506.5
  ControllerControlsIsland: (s, o) => s.battlefield.some(id => s.objs[id].ctrl === o.ctrl && hasSubtype(ch(s, s.objs[id]), 'Island')), // Seasinger
  spectacle: (s, o) => !!o.spectacle || o.alt === 'Spectacle', // 702.137: "if its spectacle cost was paid"
  blockedRemembered: (s, o, c, sa) => (thisTurn(s).blocks || []).some(([b, a]) => b === o.id && (sa.remembered || []).map(String).includes(String(a))), // "creatures that blocked … it this turn" (Gaze of the Gorgon)
  blockedByRemembered: (s, o, c, sa) => (thisTurn(s).blocks || []).some(([b, a]) => a === o.id && (sa.remembered || []).map(String).includes(String(b))),
  'hasKeywordEnchant:Creature': (s, o, c) => c.keywords.includes('Enchant:Creature'), // "Aura spells with enchant creature" (Rootwater Shaman)
  attackedThisCombat: (s, o, c, sa, arg) => !!s.combat?.attackers[o.id] && (!arg || compare(s, sa, Object.keys(s.combat.attackers).length, arg.trim())), // "GE3": "and at least two other creatures attacked" (Kytheon) // read at end of combat (Clockwork Beast); combat ends after that step (game.js nextStep)
  blockedThisCombat: (s, o) => !!s.combat?.blockers[o.id],
  withProtection: (s, o) => ch(s, o).keywords.some(k => /^Protection( from |:)/i.test(k)), // "creatures you control with protection" (Akroma, Vision of Ixidor; ops.js protectedFrom)
  Attached: (s, o, c, sa) => (o.attachedTo != null && o.attachedTo === sa.src) || (!s.objs[sa.src] && !!s.lki[sa.src]?.attachments?.includes(o.id)), // attached to the source, or was when it left (Zack Fair)
  equipped: (s, o) => attachedOf(s, o).some(a => ch(s, a).subtypes.includes('Equipment')),
  equipping: (s, o) => o.attachedTo != null && ch(s, o).subtypes.includes('Equipment'), // 301.5: an Equipment attached to a creature
  EnchantedBy: (s, o, c, sa, arg) => (arg ? (o.lki ? o.attachedBy || [] : Object.values(s.objs).filter(a => a.attachedTo === o.id && a.zone === 'battlefield').map(a => a.id)).some(a => valid(s, a, arg, sa)) : attachedBySrc(s, o, sa)), // "EnchantedBy Aura.YouCtrl": an Aura you control is (was) attached to it
  withoutForetell: (s, o, c) => !hasKw(c, 'Foretell'), // Dream Devourer
  EquippedBy: (s, o, c, sa) => attachedBySrc(s, o, sa), FortifiedBy: (s, o, c, sa) => attachedBySrc(s, o, sa), // 301.6
  EquippedByValid: (s, o, c, sa, arg) => s.battlefield.some(id => s.objs[id].attachedTo === o.id && ch(s, s.objs[id]).subtypes.includes('Equipment') && valid(s, id, arg, sa)), // "equipped by a legendary Equipment" (Kassandra)
  AttachedBy: (s, o, c, sa) => attachedBySrc(s, o, sa),
  NamedByRememberedPlayer: (s, o, c, sa) => (sa.remembered || []).filter(isPlayerRef).some(r => chosenOf(s, sa).namedBy?.[seatOf(r)] === c.name), // "the card they named" (Conundrum Sphinx, RepeatEach over players)
  couldAttackButNotAttacking: (s, o) => !!s.combat?.couldAttack?.includes(o.id) && !s.combat.attackers[o.id], // Season of the Witch: noted as attackers are declared (combat.js)
  attackedYouThisTurn: (s, o, c, sa) => (thisTurn(s).attacked || []).some(([id, , d]) => d === sa.ctrl && (id === o.id || current(s, id) === o.id)), // Jabari's Influence
  attackingSame: (s, o, c, sa) => { const a = s.combat?.attackers || {}; return !!a[o.id] && !!a[sa.src] && String(a[o.id].target) === String(a[sa.src].target); }, // "attacking the same player or planeswalker" (Kitesail Skirmisher)
  attackingBattle: (s, o) => { const t = s.combat?.attackers?.[o.id]?.target; return t != null && !isPlayerRef(t) && is(ch(s, s.objs[t]), 'Battle'); }, // Rampaging Geoderm
  blockedBySourceThisTurn: (s, o, c, sa) => (thisTurn(s).blocks || []).some(([b, a]) => b === sa.src && a === o.id), // "all creatures it blocked this turn" (Defiant Vanguard)
  exploited: (s, o) => (thisTurn(s).exploited || []).includes(o.id), // "if it was exploited" (Silumgar Scavenger, destroy.js)
  dealtCombatDamagetoAny: (s, o) => !!o.dealtCombat, // "as long as they haven't dealt combat damage yet" (Ruric Thar, Magecrusher): this object, ops.js dealDamages
  AttachedByValid: (s, o, c, sa, arg) => s.battlefield.some(id => s.objs[id].attachedTo === o.id && valid(s, id, arg, sa)), // "each other creature you control with a Communicator attached" (Starfleet Communicator)
  AttachedTo: (s, o, c, sa, arg) => o.attachedTo != null && (arg ? !isPlayerRef(o.attachedTo) && valid(s, o.attachedTo, arg, sa) : o.attachedTo === sa.src), // "AttachedTo Creature"
  AdventureCard: (s, o) => def(o.def)?.mode === 'Adventure', // 715
  Equipped: (s, o) => Object.values(s.objs).some(x => x.attachedTo === o.id && ch(s, x).subtypes.includes('Equipment')),
  Paired: (s, o) => o.pairedWith != null, // 702.95
  MayPlaySource: (s, o, c, sa) => { const via = o.mayPlayVia ?? (casting?.id === o.id ? casting.via : null); return via != null && via === sa.src; }, // cast (or played, or about to be cast) with a play permission of the source
  CanEnchantRemembered: (s, o, c, sa) => c.subtypes.includes('Aura') && (sa.remembered || []).some(r => !isPlayerRef(r) && enchantable(s, { ...o, attachedTo: r }, c)), // "an Aura card that could enchant that creature" (Sovereigns of Lost Alara)
  CanEnchantSource: (s, o, c, sa) => c.subtypes.includes('Aura') && enchantable(s, { ...o, attachedTo: sa.src }, c), // "an Aura card that could enchant it" (Academy Researchers, 303.4)
  CastSa: (s, o, c, sa, arg) => !!castInfo(o) && valid(s, o.id, arg.replace(/^Spell\b/, 'Card'), sa), // "CastSa Spell.ManaSpent EQ0": about the spell it was cast as (Satoru, Urabrask)
  PairedWith: (s, o, c, sa) => o.pairedWith != null && o.pairedWith === sa.src,
  Enchanted: (s, o) => Object.values(s.objs).some(x => x.attachedTo === o.id && ch(s, x).subtypes.includes('Aura')),
  TriggeredSources: (s, o, c, sa) => (sa.trig?.Sources || []).some(r => String(r) === String(o.id)), // "sacrifice one of them" (Descendants' Fury)
  milledThisTurn: (s, o) => (thisTurn(s).milled || []).includes(o.id), // Tato Farmer (the new id in the graveyard)
  IsTriggerRemembered: (s, o, c, sa) => (sa.remembered || []).some(r => String(r) === String(o.id)), // a delayed trigger's remembered objects (its ctx)
  sharesNameWith: (s, o, c, sa, arg) => sharesName(s, o, c, sa, arg),
  dealtDamageToOppThisTurn: (s, o) => (thisTurn(s).damage || []).some(d => d[0] === o.id && isPlayerRef(d[1]) && seatOf(d[1]) !== o.ctrl), // Dunerider Outlaw; shortcut: no teams
  Damaged: (s, o, c, sa) => (thisTurn(s).damage || []).some(d => d[0] === o.id && d[1] === sa.src), // "each creature that dealt damage to it this turn" (Brine Hag)
  sharesOwnerWith: (s, o, c, sa, arg) => defined(s, sa, arg).some(r => !isPlayerRef(r) && obj(s, r)?.owner === o.owner), // "in the graveyard of that creature's owner" (Reincarnation)
  doesNotShareNameWith: (s, o, c, sa, arg) => !sharesName(s, o, c, sa, arg),
  ControllerControlsMoreLand: (s, o, c, sa) => { const lands = x => s.battlefield.filter(id => s.objs[id].ctrl === x && is(ch(s, s.objs[id]), 'Land')).length; return lands(o.ctrl) > lands(sa.ctrl); },
  IsNotChosenType: (s, o, c, sa) => !chosenOf(s, sa).type || !typeMatch(c, chosenOf(s, sa).type),
  HauntedBy: (s, o, c, sa) => s.objs[sa.src]?.haunting === o.id, // 702.55b: "the creature it haunts" (sa.src: the haunting card in exile)
  IsRemembered: (s, o, c, sa) => (sa.remembered || []).some(r => String(r) === String(o.id) || ((o.zone === 'stack' || o.entered?.[1] === 'stack') && String(current(s, r)) === String(o.id))), // as IsImprinted; 400.7a: a remembered permanent spell is the permanent it becomes (Long List of the Ents)
  phasedOutIsRemembered: (s, o, c, sa) => o.zone === 'phased' && PROPS.IsRemembered(s, o, c, sa), // (The Phasing of Zhalfir)
  IsCommander: (s, o) => isCommander(s, o) || !!(o.merged && commanderCard(s, o)), // 903.3c
  evolves: (s, o, c, sa) => { const src = obj(s, sa.src), sc = src && ch(s, src); return !!sc && (c.p > sc.p || c.t > sc.t); }, // 702.100a: greater power and/or toughness than the evolver
  tokenCreated: (s, o) => !!o.token, // shortcut: every token, also one that became a copy; Forge means created as a token
  Multicolor: (s, o, c) => c.colors.length > 1,
  MonoColor: (s, o, c) => c.colors.length === 1,
  MultiColor: (s, o, c) => c.colors.length > 1,
  Colorless: (s, o, c) => c.colors.length === 0,
  AllColors: (s, o, c) => c.colors.length === 5, // "if it's all colors" (105.1)
  DoubleFaced: (s, o) => ['DoubleFaced', 'Modal'].includes(def(o.def)?.mode), // 712.1: transforming and modal double-faced cards
  Transformed: (s, o) => def(o.def)?.mode === 'DoubleFaced' && o.face === 1, // 712.8e: its back face up
  greatestRememberedCMC: (s, o, c, sa) => { const r = (sa.remembered || []).map(x => obj(s, x)).filter(Boolean); return r.some(x => String(x.id) === String(o.id)) && c.cmc === Math.max(...r.map(x => view(s, x).cmc)); }, // "the remembered card with the greatest mana value"
  nonColorless: (s, o, c) => c.colors.length > 0,
  offspring: (s, o) => !!o.offspring, // 702.175a: its offspring cost was paid
  Bargain: (s, o) => !!o.bargained, // "Spell.Bargain": a spell that is bargained (702.166b)
  TriggeredSource: (s, o, c, sa) => [].concat(sa.trig?.Source || []).some(r => String(current(s, r)) === String(o.id)), // "Sac<1/Card.TriggeredSource>" (Foot Chopper)
  kicked: (s, o, c, sa, arg) => (arg ? [].concat(o.kicked || []).includes(+arg) : !!o.kicked), // "kicked 2": with its second kicker cost (702.33d)
  singleTarget: (s, o) => Object.values(o.targets || {}).flat().length === 1, // "spell with a single target" (115.7)
  numTargets: (s, o, c, sa, arg) => compare(s, sa, Object.values(o.targets || {}).flat().length, arg.trim()), // "numTargets EQ1"
  CanBeTargetedByTriggeredSpellAbility: (s, o, c, sa) => { // "other creatures that spell could target" (Feather, Radiant Arbiter): its first targeted part
    const sp = s.objs[sa.trig?.SpellAbility?.[0] ?? sa.trig?.Card?.[0]], node = sp && treeOf(sp).find(x => x.p.ValidTgts && sp.targets?.[x.key]?.length);
    if (!node) return false;
    const osa = runtime(s, sp);
    osa.chain = [node.key];
    return targetOptions(s, osa, node.p, false).includes(o.id);
  },
  activated: (s, o) => thisTurn(s).activated.some(a => a.src === o.id && a.loyalty), // "target planeswalker that was activated this turn" (Cut Short): one of its loyalty abilities
  IsTargeting: (s, o, c, sa, arg) => defined(s, sa, arg.trim().replace(/~/g, '+')).some(r => Object.values(o.targets || {}).flat().map(String).includes(String(r))), // "IsTargeting Self"
  hasABasicLandType: (s, o, c) => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].some(t => c.subtypes.includes(t)), // Boseiju
  ManaCostPartialBlue: (s, o, c) => (c.cost || []).some(y => y.split('/').includes('U')), // "one or more blue mana symbols in its mana cost", hybrid included (Namor)
  hasANonBasicLandType: (s, o, c) => ['Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's"].some(t => c.subtypes.includes(t)), // 205.3i (Wonderscape Sage)
  Outlaw: (s, o, c) => ['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'].some(t => typeMatch(c, t)), // 700.12
  TriggeredCrew: (s, o, c, sa) => (sa.trig?.Crew || []).map(String).includes(String(o.id)), // "a creature that crewed it" (Mindlink Mech)
  wasDealtDamageByThisGame: (s, o, c, sa) => (obj(s, sa.src)?.dealtTo || []).includes(String(o.id)), // "each planeswalker it has dealt damage to this game" (The Fallen)
  webSlinged: (s, o) => !!o.webSlinged || o.alt === 'Web-slinging', // 702.188
  wasDealtExcessDamageThisTurn: (s, o) => (thisTurn(s).excess?.[o.id] || 0) > 0, // 120.10
  Modal: (s, o) => Array.isArray(o.modes),
  Modular: (s, o) => !!o.trigger && o.ab === 'ModularMove', // "a modular triggered ability" (Zabaz; keywords.js names it ModularMove) // 700.2: a spell whose modes were chosen (Riku of Many Paths)
  sneaked: (s, o) => !!o.sneaked || (o.zone === 'stack' && o.alt === 'Sneak'), // 702.190
  evoked: (s, o) => !!o.evoked, echoDue: (s, o) => !!o.echoDue, // keywords.js
  wasDealtDamageThisTurn: (s, o) => damageTo(s, o.id).length > 0,
  dealtDamageThisTurn: (s, o) => (thisTurn(s).damage || []).some(d => String(d[0]) === String(o.id)), // "creature that dealt damage this turn"
  dealtDamageToYouThisTurn: (s, o, c, sa) => (thisTurn(s).damage || []).some(d => String(d[0]) === String(o.id) && d[1] === playerRef(sa.ctrl)),
  blockedThisTurn: (s, o) => (thisTurn(s).blocked || []).includes(o.id), // combat.js
  blockedByThisTurn: (s, o) => (thisTurn(s).blocks || []).some(([, a]) => a === o.id), // "each creature that … was blocked this turn" (Heat Stroke)
  turnedFaceUpThisTurn: (s, o) => o.faceUpTurn === s.turn.n, // Kaust, Eyes of the Glade
  TriggeredAttackers: (s, o, c, sa) => (sa.trig?.Attackers || []).includes(o.id), // Squall, Gunblade Duelist
  bargained: (s, o) => !!o.bargained, Kicked: (s, o) => !!o.kicked, // 702.166b, 702.33d
  ...Object.fromEntries(['Flashback', 'Dash', 'Blitz'].map(k => [k, (s, o) => (o.alt ?? (casting?.id === o.id ? casting.alt : null)) === k])), // cast with that alternative cost (Catalyst Stone, Warbringer)
  Buyback: (s, o) => !!o.buyback, // Memory Crystal
  NoAbilities: (s, o, c) => (c.noAbilities || !['abilities', 'triggers', 'statics', 'replacements'].some(k => def(o.def)?.faces[o.face || 0]?.[k]?.length)) && !c.keywords.length && !c.grantedAbilities?.length && !c.grantedTriggers?.length && !c.grantedReplacements?.length, // 113.1a: "a creature with no abilities" (Muraganda Petroglyphs)
  dealtCombatDamageThisTurn: (s, o, c, sa, arg) => (thisTurn(s).damage || []).some(d => String(d[0]) === String(o.id) && d[2] && (arg !== 'Creature' || (!isPlayerRef(d[1]) && obj(s, d[1]) && is(view(s, obj(s, d[1])), 'Creature')))), // Witch-king of Angmar; "… to a creature" (Thirsting Axe)
  EnchantedPlayerOwn: (s, o, c, sa) => isPlayerRef(s.objs[sa.src]?.attachedTo) && o.owner === seatOf(s.objs[sa.src].attachedTo), // Curses: the enchanted player's cards
  EnchantedPlayerCtrl: (s, o, c, sa) => isPlayerRef(s.objs[sa.src]?.attachedTo) && o.ctrl === seatOf(s.objs[sa.src].attachedTo),
  EnchantedPlayerCtr: (s, o, c, sa) => PROPS.EnchantedPlayerCtrl(s, o, c, sa), // the script's spelling (Curse of Clinging Webs)
  wasDealtNonCombatDamageThisTurn: (s, o) => damageTo(s, o.id).some(d => !d[2]),
  DamagedBy: (s, o, c, sa, arg) => { // "DamagedBy": by this source; "DamagedBy Remembered": by those; "DamagedByCard.YouCtrl;Emblem.YouCtrl": by a source like that
    const by = arg != null ? defined(s, sa, arg).map(String) : null;
    return damageTo(s, o.id).some(([src]) => (by ? by.includes(String(src)) : src === sa.src));
  },
  modified: (s, o) => Object.values(o.counters || {}).some(n => n > 0) || s.battlefield.some(id => { // 700.9: counters, Equipment, or Auras its controller controls
    const x = s.objs[id], xc = x.attachedTo === o.id ? ch(s, x) : null;
    return !!xc && (xc.subtypes.includes('Equipment') || (xc.subtypes.includes('Aura') && x.ctrl === o.ctrl));
  }),
  NamedCard: (s, o, c, sa) => !!chosenOf(s, sa).name && c.name === chosenOf(s, sa).name, // 201.3
  ChosenType: (s, o, c, sa) => !!chosenOf(s, sa).type && typeMatch(c, chosenOf(s, sa).type),
  ChosenColor: (s, o, c, sa) => c.colors.includes(chosenOf(s, sa).color),
  AnyChosenColor: (s, o, c, sa) => c.colors.some(x => (chosenOf(s, sa).colors || [chosenOf(s, sa).color]).includes(x)), // Tablet of the Guilds
  ChosenColorSource: (s, o, c, sa) => c.colors.includes(chosenOf(s, sa).color), // "a source of the chosen color" (Prismatic Circle)
  ChosenCard: (s, o, c, sa) => (chosenOf(s, sa).cards || []).includes(o.id),
  nonChosenCard: (s, o, c, sa) => !(chosenOf(s, sa).cards || []).includes(o.id),
  ChosenCardStrict: (s, o, c, sa) => (chosenOf(s, sa).cards || []).includes(o.id),
  ChosenCtrl: (s, o, c, sa) => chosenOf(s, sa).player === playerRef(o.ctrl),
  attackedLastTurn: (s, o) => (s.players[o.ctrl]?.attackersLast || []).includes(o.id), // "if it attacked during your last turn"
  'numColors#cmp': null, 'numTypes#cmp': null, 'cmc#cmp': null, 'power#cmp': null, 'toughness#cmp': null, 'basePower#cmp': null, 'baseToughness#cmp': null, // handled below
};
// "was cast (from your hand) (by you)": spells on the stack, and permanents that resolved from a cast spell (o.cast)
const castInfo = o => o.cast ?? (o.zone === 'stack' && !o.ability && !o.copy && o.from ? { by: o.ctrl, from: o.from } : casting?.id === o.id ? { by: casting.by, from: o.zone } : null);
/** 601.2f: the total cost is determined with the spell already on the stack; game.js finds it before moving the card, as this spell would be ("spells you cast from exile cost less"). */
let casting = null;
export const isCasting = id => casting?.id === id;
export function asCast(id, by, fn, faceDown = false, via = null, alt = null) { const was = casting; casting = { id, by, faceDown, via, alt }; try { return fn(); } finally { casting = was; } } // via: the source whose play permission it would be cast with
export const castFaceDown = id => casting?.id === id && casting.faceDown; // the cost of a face-down cast is counted from the hand (Dream Chisel)
for (const z of ['', 'Hand', 'Graveyard', 'Exile', 'Library', 'Command']) for (const w of z ? ['', 'Your', 'Their'] : ['']) for (const b of ['', 'ByYou']) {
  PROPS[`wasCast${z && `From${w}${z}`}${b}`] = (s, o, c, sa) => {
    const k = castInfo(o);
    return !!k && (!z || k.from === z.toLowerCase()) && (w !== 'Your' || o.owner === sa.ctrl) && (w !== 'Their' || o.owner === k.by) && (!b || k.by === sa.ctrl);
  };
}
for (const [z, zone] of Object.entries({ Battlefield: 'battlefield', Graveyard: 'graveyard', Hand: 'hand', Library: 'library', Exile: 'exile', Stack: 'stack' })) PROPS[`inZone${z}`] = PROPS[`inRealZone${z}`] = (s, o) => o.zone === zone;
PROPS.inRealZone = (s, o, c, sa, arg) => o.zone === arg.trim().toLowerCase(); // "inRealZone Graveyard"
/** "ControlledBy <Defined>": the players named, or the controllers of the objects named ("TargetedOrController"). */
const MORE_FEWER = /^(with|has)(?:AtLeast(\d+))?(More|Fewer)(Lands|Creatures|Enchantments|Artifacts|Life|CardsInHand)(InPlay|InYard)?Than(\w+)$/;
function controllers(s, sa, d) {
  const refs = d === 'TargetedOrController' ? sa.targetsFor?.() || [] : defined(s, sa, d);
  return refs.map(r => (isPlayerRef(r) ? seatOf(r) : obj(s, r)?.ctrl)).filter(x => x != null);
}
for (const [n, c] of Object.entries(COLORS)) { PROPS[n] = PROPS[`${n}Source`] = (s, o, cc) => cc.colors.includes(c); PROPS[`non${n}`] = (s, o, cc) => !cc.colors.includes(c); }
const KW = ['Flying', 'Reach', 'First Strike', 'Double Strike', 'Trample', 'Deathtouch', 'Lifelink', 'Vigilance', 'Haste', 'Defender', 'Hexproof', 'Shroud', 'Indestructible', 'Menace', 'Flash', 'Suspend', 'Skulk', 'Phasing', 'Foretell', 'Fading', 'Eternalize', 'Emerge', 'Embalm', 'Devoid', 'Warp',
  'Flanking', 'Shadow', 'Toxic', 'Infect', 'Cycling', 'TypeCycling', 'Flashback', 'Morph', 'Megamorph', 'Kicker', 'Multikicker', 'Fear', 'Intimidate', 'Horsemanship', 'Prowess', 'Ward',
  'Changeling', 'Undying', 'Persist', 'Wither', 'Decayed', 'Bushido', 'Exalted', 'Convoke', 'Cascade', 'Storm', 'Rampage', 'Partner', 'Unearth', 'Escape', 'Disguise', 'Mutate', 'Ninjutsu', 'Bestow', 'Disturb', 'Freerunning', 'Modular'];
for (const k of KW) { const n = k.replace(' ', ''); PROPS[`with${n}`] = PROPS[`hasKeyword${n}`] = (s, o, c) => hasKw(c, k); PROPS[`without${n}`] = (s, o, c) => !hasKw(c, k); }
for (const w of ['First', 'Double']) { PROPS[`with${w}`] = (s, o, c, sa, arg) => hasKw(c, `${w} ${arg}`); PROPS[`without${w}`] = (s, o, c, sa, arg) => !hasKw(c, `${w} ${arg}`); } // "withFirst Strike"

const damageTo = (s, ref) => (thisTurn(s).damage || []).filter(d => String(d[1]) === String(ref));

/** 700.8: how many of Cleric, Rogue, Warrior, Wizard your creatures fill, one creature each (a matching). */
function party(s, seat) {
  const kinds = ['Cleric', 'Rogue', 'Warrior', 'Wizard'], sigs = {};
  for (const id of s.battlefield) {
    const c = ch(s, s.objs[id]);
    if (s.objs[id].ctrl !== seat || !c.types.includes('Creature')) continue;
    const k = kinds.filter(t => typeMatch(c, t)).join();
    if (k) sigs[k] = (sigs[k] || 0) + 1;
  }
  const groups = Object.entries(sigs).map(([k, n]) => ({ ts: k.split(','), n }));
  const go = i => (i === kinds.length ? 0 : Math.max(go(i + 1), ...groups.filter(g => g.n && g.ts.includes(kinds[i])).map(g => { g.n--; const r = 1 + go(i + 1); g.n++; return r; })));
  return go(0);
}

export function compare(s, sa, v, rhs) {
  const m = rhs.match(/^(EQ|NE|LT|LE|GT|GE)(.+)$/);
  return m ? CMP[m[1]](v, amount(s, sa, m[2])) : false;
}

/** No creature on the battlefield (controlled by …) has greater/less power or toughness; with ControlledBy, o must be one of theirs. */
function extreme(s, o, sa, p) { return readOnly(s, () => extremeNow(s, o, sa, p)); } // every creature's power: statics once
function extremeNow(s, o, sa, p) {
  const [, which, stat, by] = p.match(/^(greatest|least)(Power|Toughness)(?:ControlledBy(\w+))?$/), k = stat === 'Power' ? 'p' : 't';
  const ctl = by && controllers(s, sa, by);
  const pool = s.battlefield.filter(id => ch(s, s.objs[id]).types.includes('Creature') && (!ctl || ctl.includes(s.objs[id].ctrl)));
  if (ctl && !(ctl.includes(o.ctrl) && ch(s, o).types.includes('Creature'))) return false; // shortcut: a creature that died (LKI) is compared with those still there, upgrade if simultaneous deaths matter
  const mine = ch(s, o)[k] ?? 0;
  return pool.every(id => (which === 'greatest' ? (ch(s, s.objs[id])[k] ?? 0) <= mine : (ch(s, s.objs[id])[k] ?? 0) >= mine));
}

function cardProp(s, o, c, sa, p) {
  const neg = p.startsWith('!');
  if (neg) p = p.slice(1);
  let r;
  const [name, arg] = p.split(/ (.*)/); // "ControlledBy TriggeredTarget"
  if (PROPS[name] && (arg == null || PROPS[name].length > 4)) r = PROPS[name](s, o, c, sa, arg);
  else if (/^non/.test(p) && isTypeWord(p.slice(3))) r = !typeMatch(c, p.slice(3));
  else if (/^cmc(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, c.cmc, p.slice(3));
  else if (/^XCost(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, o.x ?? 0, p.slice(5)); // 107.3: the X chosen for a spell on the stack (Silver Scrutiny)
  else if (/^numColors(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, c.colors.length, p.slice(9)); // "that's exactly two colors"
  else if (/^numTypes(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, c.types.length, p.slice(8)); // "a card with two or more card types" (Rendmaw)
  else if (/^cmcM2[01]$/.test(p)) r = (c.cmc || 0) % 2 === +p.at(-1); // "even/odd mana value" (Forge M2: modulo 2)
  else if (/^ChosenMode/.test(p)) r = o.chosen?.mode === p.slice(10); // GenericChoice SetChosenMode$
  else if (/^TopGraveyard\d+$/.test(p)) r = o.zone === 'graveyard' && s.players[o.owner].graveyard.slice(-p.slice(12)).includes(o.id); // "the top two cards of your graveyard" (Phyrexian Grimoire)
  else if (/^totalPT_(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, (c.p ?? 0) + (c.t ?? 0), p.slice(8)); // "total power and toughness 5 or less"
  else if (/^SharesCMCWith( .+)?$/.test(p)) { const ref = p.slice(14); r = (ref ? defined(s, sa, ref) : [sa.src]).map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).cmc === c.cmc); } // the same mana value as that card
  else if (/^power(EQ|NE|LT|LE|GT|GE)toughness$/.test(p)) r = CMP[p.slice(5, 7)](c.p ?? 0, c.t ?? 0); // "powerLTtoughness"
  else if (/^(power|toughness)NOTbase(Power|Toughness)$/.test(p)) r = (c[p[0]] ?? 0) !== ((p.endsWith('Power') ? c.baseP : c.baseT) ?? 0); // "power that differs from its base power" (Jason Bright)
  else if (/^(power|toughness)(EQ|NE|LT|LE|GT|GE)base(Power|Toughness)$/.test(p)) { const k = p[0] === 'p' ? 5 : 9; r = CMP[p.slice(k, k + 2)](c[p[0]] ?? 0, (p.endsWith('Power') ? c.baseP : c.baseT) ?? 0); } // "power greater than its base power" (Baird, Argivian Recruiter; 208.4b)
  else if (/^CountersRemovedToPay(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, o.costCounters || 0, p.slice(20)); // an ability on the stack: "if you removed two or more loyalty counters to activate it" (Way of the Mind Sculptor)
  else if (/^power(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, c.p ?? 0, p.slice(5));
  else if (/^toughness(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, c.t ?? 0, p.slice(9));
  else if (/^base(Power|Toughness)(EQ|NE|LT|LE|GT|GE)/.test(p)) r = compare(s, sa, (p[4] === 'P' ? c.baseP ?? c.p : c.baseT ?? c.t) ?? 0, p.slice(p[4] === 'P' ? 9 : 13)); // after layer 7b, before counters (Sword of the Squeak)
  else if (/^hasKeyword\w+:/.test(p)) r = hasKw(c, p.slice(10)); // "hasKeywordLandwalk:Island" (islandwalk)
  else if (/^ManaFrom[A-Z]/.test(p)) { const [, what, n = 1] = p.match(/^ManaFrom(.+?)(?:_(\d+))?$/); r = (o.manaFrom || []).filter(id => valid(s, id, what, sa)).length >= +n; } // "if mana from a Treasure / three mana from creatures was spent" (Forge ManaFrom<Valid>[_N])
  else if (/^ManaSpent (EQ|NE|LT|LE|GT|GE)\w+$/.test(p)) r = compare(s, sa, Object.values(o.spent || {}).reduce((n, k) => n + k, 0), p.slice(10)); // "if no mana was spent to cast it"
  else if (/^TopLibrary_[\w.]+$/.test(p)) r = o.zone === 'library' && s.players[o.owner].library.find(id => valid(s, id, p.slice(11), sa)) === o.id; // "the topmost land card in your library"
  else if (/^countersReceivedThisTurn_(EQ|NE|LT|LE|GT|GE)\w+_\w+(_You)?$/.test(p)) { const [, cmp, kind, by] = p.split('_'); r = compare(s, sa, (thisTurn(s).counters || []).filter(([i, k, , who]) => i === o.id && k === kind && (!by || who === sa.ctrl)).reduce((n, [, , m]) => n + m, 0), cmp); } // "that you've put one or more +1/+1 counters on this turn" (Kid Loki)
  else if (/^counters_(EQ|NE|LT|LE|GT|GE)\w+_\w+$/.test(p)) { const [, cmp, kind] = p.split('_'); r = compare(s, sa, o.counters?.[kind] || 0, cmp); } // "counters_GE1_TIME"
  else if (isTypeWord(p)) r = typeMatch(c, p);
  else if (/^sharesCreatureTypeWith(All)?( .+)?$/.test(p)) { // shortcut: all subtypes count, fine for creatures (205.3m), not for kindred cards
    const ref = p.split(' ').slice(1).join(' '), others = (ref ? defined(s, sa, ref) : [sa.src]).map(x => obj(s, x)).filter(Boolean);
    r = others[p.startsWith('sharesCreatureTypeWithAll') ? 'every' : 'some'](x => { const a = creatureTypesOf(view(s, x)), b = creatureTypesOf(c); return a.some(t => t === '*' ? b.length : b.includes(t) || b.includes('*')); });
  }
  else if (/^canProduceManaColor (White|Blue|Black|Red|Green|Colorless)$/.test(p)) { const m = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C' }[p.slice(20)]; r = o.zone === 'battlefield' && manaAbilities(s, o).some(a => a.opts.some(op => op.includes(m))); } // 106.7: "a land that could produce {C}" (Break the Ice)
  else if (/^sharesLandTypeWith .+$/.test(p)) r = defined(s, sa, p.slice(19)).map(x => obj(s, x)).filter(x => x && x.id !== o.id).some(x => view(s, x).subtypes.some(t => c.subtypes.includes(t))); // "a basic land card that doesn't share a land type with a land you control" (Hiveheart Shaman)
  else if (/^sharesControllerWith( .+)?$/.test(p)) { const who = x => x.ctrl ?? x.owner; r = (p.length > 20 ? defined(s, sa, p.slice(21)) : [sa.src]).map(x => obj(s, x)).filter(Boolean).some(x => who(x) === who(o)); } // a card in a graveyard: its owner (Goblin Welder)
  else if (/^sameName( .+)?$/.test(p)) { const ref = p.slice(9); r = !!c.name && (ref ? defined(s, sa, ref) : [sa.src]).map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).name === c.name); } // 201.2: the same name as that card (the source by default)
  else if (/^MostProminentColor (white|blue|black|red|green)$/.test(p)) { // "as long as black is the most common color among all permanents or is tied" (Goham Djinn)
    const n = {}; for (const id of s.battlefield) for (const k of ch(s, s.objs[id]).colors) n[k] = (n[k] || 0) + 1;
    const want = COLORS[p.slice(19, 20).toUpperCase() + p.slice(20)], top = Math.max(0, ...Object.values(n)); r = top > 0 && n[want] === top;
  }
  else if (/^[sS]haresColorWith(Other)?( .+)?$/.test(p)) { // 105.4: shares a color; "…WithOther Remembered": with another of them (Sphinx's Tutelage)
    const ref = p.split(' ').slice(1).join(' '), other = /^SharesColorWithOther/.test(p);
    if (ref === 'MostProminentColor') { // "the most common color among all permanents or a color tied for most common"
      const n = {}; for (const id of s.battlefield) for (const k of ch(s, s.objs[id]).colors) n[k] = (n[k] || 0) + 1;
      const top = Math.max(0, ...Object.values(n)); r = top > 0 && c.colors.some(k => n[k] === top);
    } else if (ref === 'ActivationColor') r = Object.keys(sa.costMana || {}).some(k => sa.costMana[k] > 0 && c.colors.includes(k)); // "shares a color with the mana spent on this activation cost" (Protective Sphere)
    else {
      const refs = (ref ? defined(s, sa, ref) : [sa.src]).filter(x => !other || x !== o.id);
      r = refs.map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).colors.some(k => c.colors.includes(k)));
    }
  }
  else if (/^sharesPermanentTypeWith( .+)?$/.test(p)) { const ref = p.split(' ').slice(1).join(' '), perm = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']; r = (ref ? defined(s, sa, ref) : [sa.src]).map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).types.some(t => perm.includes(t) && c.types.includes(t))); } // Cloudstone Curio
  else if (/^sharesAllCardTypesWithOther .+$/.test(p)) { // "two cards that share all their card types" (Demonic Covenant): the same set of card types as another of them
    const kinds = x => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'].filter(t => view(s, x).types.includes(t)).join();
    r = defined(s, sa, p.split(' ').slice(1).join(' ')).map(x => obj(s, x)).filter(x => x && x.id !== o.id).some(x => kinds(x) === kinds(o));
  }
  else if (/^sharesCardTypeWithOther .+$/.test(p)) r = defined(s, sa, p.slice(24)).filter(x => String(x) !== String(o.id)).map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).types.some(t => c.types.includes(t))); // "two cards that share a card type were milled" (The Tale of Tamiyo)
  else if (/^sharesCardTypeWith( .+)?$/.test(p)) { const ref = p.split(' ').slice(1).join(' '); r = (ref ? defined(s, sa, ref) : [sa.src]).map(x => obj(s, x)).filter(Boolean).some(x => view(s, x).types.some(t => c.types.includes(t))); }
  else if (/^ThisTurnEntered(From_\w+)?$/.test(p)) { const from = p.split('_')[1]; r = o.entered?.[0] === s.turn.n && (!from || o.entered[1] === ZONES[from]); } // "entered (from …) this turn"
  else if (/^Triggered[A-Z]\w*$/.test(p)) r = defined(s, sa, p).includes(o.id); // "!TriggeredAttacker": not that object
  else if (/^NotDefined(Targeted|TriggeredAttackers?|TriggeredCard|TriggeredTarget|Remembered|Imprinted|ParentTarget|OriginalHost)$/.test(p)) r = !(defined(s, sa, p.slice(10)) || []).map(String).includes(String(o.id)); // "Permanent.NotDefinedTriggeredAttacker"
  else if (/^ManaCost\w+$/.test(p)) r = Array.isArray(c.cost) && c.cost.join('') === p.slice(8); // "ManaCost0", "ManaCost1": exactly that mana cost (a card without one has none, 202.1b)
  else if (/^blocked(By)?ValidThisTurn /.test(p)) { // "blocked or was blocked by a Zombie this turn" (Sea Troll, Glyph of Delusion); pairs from combat.js
    const by = p.startsWith('blockedBy'), ref = p.split(' ').slice(1).join(' '), refs = /^(Targeted|ParentTarget|Remembered)$/.test(ref) ? defined(s, sa, ref).map(String) : null;
    r = (thisTurn(s).blocks || []).some(([b, a]) => (by ? a : b) === o.id && (refs ? refs.includes(String(by ? b : a)) : valid(s, by ? b : a, ref, sa)));
  }
  else if (/^hasKeywordCARDNAME /.test(p)) r = hasKw(c, p.slice(10)); // a keyword with spaces: "hasKeywordCARDNAME count as Flame Burst."
  else if (p === 'blockedBySourceLKI') r = (s.combat?.attackers[o.id]?.blockers || []).includes(sa.src) || !!obj(s, sa.src)?.blocking?.includes(o.id); // also once the source is gone (sacrificed as a cost)
  else if (/^blockedBy[A-Z]\w*$/.test(p)) { const by = p.slice(9) === 'Source' ? [sa.src] : defined(s, sa, p.slice(9)); r = (s.combat?.attackers[o.id]?.blockers || []).some(b => by.map(String).includes(String(b))); } // "blockedBySource"
  else if (/^blockingValid /.test(p)) r = Object.entries(s.combat?.attackers || {}).some(([k, a]) => a.blockers.includes(o.id) && valid(s, +k, p.slice(14), sa)); // "blockingValid Goblin": blocking such a creature (Sting)
  else if (/^blocking[A-Z]\w*$/.test(p)) { const by = p.slice(8) === 'Source' ? [sa.src] : defined(s, sa, p.slice(8)); r = Object.entries(s.combat?.attackers || {}).some(([k, a]) => a.blockers.includes(o.id) && by.map(String).includes(k)); } // any attacker it blocks // "blockingTriggeredAttacker", "blockingSource"
  else if (/^(greatest|least)(Power|Toughness)(ControlledBy\w+)?$/.test(p)) r = extreme(s, o, sa, p); // "greatestPowerControlledByYou"
  else if (/^greatestCMC_/.test(p)) r = s.battlefield.filter(id => valid(s, id, p.slice(12), sa)).every(id => ch(s, s.objs[id]).cmc <= c.cmc); // "greatestCMC_Artifact": none of those has a greater mana value
  else if (/^(not)?named/.test(p)) r = ((o.effectName ?? c.name) === p.replace(/^(not)?named/, '').replace(/;/g, ',').replace(/_/g, ' ')) !== p.startsWith('not'); // "namedAether_Burst": '_' for a space inside a Count$ // "namedRune Snag"; an effect by its Name$; Forge writes a name's commas as ';' ("namedGollum; Obsessed Stalker")
  else if (/^DamagedBy\S/.test(p)) r = damageTo(s, o.id).some(([src]) => p.slice(9).split(';').some(v => valid(s, src, v, sa)));
  else throw new Error(`Valid-Eigenschaft nicht unterstützt: ${p}`);
  return neg ? !r : r;
}

/** Forge getDefendingPlayerRelatedTo: the player the source (or what it's attached to) attacks, else every defending player. */
function defenders(s, src) {
  if (!s.combat) return [];
  const at = s.objs[src]?.attachedTo, mine = s.combat.attackers[src] ?? (at != null && !isPlayerRef(at) ? s.combat.attackers[at] : null);
  return (mine ? [mine.target] : Object.values(s.combat.attackers).map(a => a.target)).filter(t => t != null).map(t => (isPlayerRef(t) ? seatOf(t) : s.objs[t]?.protector ?? s.objs[t]?.ctrl));
}

const PLAYER_DAMAGE = ['wasDealtDamageThisTurn', 'wasDealtCombatDamageThisTurn', 'wasDealtNonCombatDamageThisTurn', 'wasDealtCombatDamageThisTurnBySource'];
/** 201.2: same name as one of these ("YourGraveyard", "OtherYourBattlefield", "NonToken" or a Defined). */
function sharesName(s, o, c, sa, arg) {
  const pool = arg === 'YourGraveyard' ? s.players[sa.ctrl].graveyard : arg === 'Graveyard' ? s.players.flatMap(p => p.graveyard) : arg === 'ThisTurnCast' ? thisTurn(s).cast || [] : arg === 'OtherYourBattlefield' ? s.battlefield.filter(id => id !== o.id && s.objs[id].ctrl === sa.ctrl)
    : arg === 'NonToken' ? s.battlefield.filter(id => !s.objs[id].token) : arg === 'Battlefield' ? s.battlefield
    : /^(Card|Permanent|Creature|Artifact|Enchantment|Land|Room|Aura)\./.test(arg || '') ? s.battlefield.filter(id => valid(s, id, arg, sa)) // "a Room you control" (Central Elevator, Fuzz 170)
    : arg ? defined(s, sa, arg) : [sa.affected ?? sa.src]; // affected: the spell a cost static reads (Locket of Yesterdays)
  return !!c.name && pool.some(r => !isPlayerRef(r) && obj(s, r) && view(s, obj(s, r)).name === c.name);
}
support('defined:YourGraveyard', 'defined:OriginalHost', 'defined:OriginalHostController', 'valid:OriginalHost', 'count:OriginalHost.CardCounters'); // only as a sharesNameWith pool (Dragonlord Kolaghan)

/** Forge splits a Valid expression once after its type, then by '+': "Player.Opponent+controlsCreature.powerGE4", "Creature.ControlledBy EnchantedController.!isMonarch". */
const SPLIT = new Map(); // the scripts' few thousand expressions, parsed once
const splitValid = alt => { let r = SPLIT.get(alt); if (!r) { if (SPLIT.size > 1e5) SPLIT.clear(); const head = alt.split(/[.+]/)[0]; SPLIT.set(alt, r = [head, alt.length > head.length ? alt.slice(head.length + 1).split('+') : []]); } return r; };
const playerProps = alt => splitValid(alt)[1];
function playerMatch(s, seat, sa, head, props) {
  const p = s.players[seat];
  if (p.lost && !sa.lookBack) return false; // lookBack: the player who just lost the game (LosesGame trigger)
  if (head === 'Opponent' && seat === sa.ctrl) return false;
  if (head === 'You' && seat !== sa.ctrl) return false;
  for (const pr of props) {
    if (pr.startsWith('!')) { if (playerMatch(s, seat, sa, 'Player', [pr.slice(1)])) return false; continue; } // "Player.!EnchantedBy"
    if (pr === 'Opponent' || pr === 'OppNotYou' || pr === 'NonYou' || pr === 'Other') { if (seat === sa.ctrl) return false; }
    else if (pr === 'You') { if (seat !== sa.ctrl) return false; }
    else if (pr === 'Activator') { if (seat !== sa.ctrl) return false; } // the player who activated it: the controller of the ability or its effect
    else if (pr === 'targetedBy') { if (!Object.values(sa.targets || {}).flat().includes(playerRef(seat))) return false; }
    else if (pr === 'Active') { if (seat !== s.turn.active) return false; }
    else if (pr === 'IsRemembered') { if (!(sa.remembered || []).includes(playerRef(seat))) return false; }
    else if (pr === 'TriggeredTarget') { if (!(triggered(s, sa, 'TriggeredTarget') || []).map(String).includes(playerRef(seat))) return false; } // "creatures that player controls" (Fuzz 132: the goad of a damage trigger)
    else if (pr === 'Chosen') { if (chosenOf(s, sa).player !== playerRef(seat)) return false; }
    else if (pr === 'TriggeredCardController') { if (!(defined(s, sa, pr) || []).includes(playerRef(seat))) return false; } // "target player other than the token's controller" (Lucy MacLean)
    else if (pr === 'committedCrimeThisTurn') { if (!thisTurn(s).crimes?.[seat]) return false; } // 700.13
    else if (pr === 'descended') { if (!descended(s, seat)) return false; } // 700.11: "if you descended this turn"
    else if (pr === 'isMonarch') { if (!p.monarch) return false; } // 724
    else if (pr === 'hasInitiative') { if (!p.initiative) return false; } // 727
    else if (/^OpponentOf /.test(pr)) { if (!defined(s, sa, pr.slice(11)).filter(isPlayerRef).map(seatOf).some(x => x !== seat)) return false; } // "Player.OpponentOf Remembered" (no teams: every other player)
    else if (pr === 'IsPoisoned') { if (!(p.poison > 0)) return false; } // 122.1f
    else if (/^HasCardsIn(Hand|Graveyard|Library|Command|Exile)_[^_]+_(EQ|NE|LT|LE|GT|GE)\w+$/.test(pr)) { // "HasCardsInHand_Card_GTY": more cards in hand than Y; in the command zone: what they own there (Gollum's effects)
      const [, z, v, cmp] = pr.match(/^HasCardsIn(\w+?)_([^_]+)_(.+)$/), n = (z === 'Command' || z === 'Exile' ? s[z.toLowerCase()].filter(id => s.objs[id].owner === seat) : p[z.toLowerCase()]).filter(id => v.split(',').some(x => valid(s, id, x, sa))).length;
      if (!CMP[cmp.slice(0, 2)](n, amount(s, sa, cmp.slice(2)))) return false;
    }
    else if (/^life(EQ|NE|LT|LE|GT|GE)(\w+|Count \$\w+)$/.test(pr)) { if (!CMP[pr.slice(4, 6)](p.life, amount(s, sa, pr.slice(6).replace(' ', '')))) return false; } // "Player.lifeEQ13", "Opponent.lifeEQX", "lifeLTCount$YourLifeTotal" (Great Unclean One)
    else if (pr === 'IsRememberedOrController') { if (!(sa.remembered || []).some(r => r === playerRef(seat) || (!isPlayerRef(r) && (obj(s, r)?.ctrl ?? obj(s, r)?.owner) === seat))) return false; } // Cut a Deal: drew a remembered card
    else if (pr === 'BeenAttackedThisCombat') { if (!Object.values(s.combat?.attackers || {}).some(a => a.target === playerRef(seat))) return false; } // "if you were attacked this combat"
    else if (/^withMostType\w+$/.test(pr)) { const t = pr.slice(12), n = q => s.battlefield.filter(id => s.objs[id].ctrl === q && is(ch(s, s.objs[id]), t)).length; if (n(seat) < Math.max(...living(s).map(n))) return false; } // "each player who controls the most creatures" (No Witnesses): or tied
    else if (pr === 'hasMoreLife') { if (!(p.life > s.players[sa.ctrl ?? seat].life)) return false; } // more life than you (Keeper of the Flame)
    else if (pr === 'withMostCardsInHand') { if (p.hand.length < Math.max(...living(s).map(q => s.players[q].hand.length))) return false; } // Sokenzan Renegade
    else if (pr === 'withLowestLife') { if (p.life > Math.min(...s.players.filter(q => !q.lost).map(q => q.life))) return false; } // or tied (Loxodon Peacekeeper)
    else if (pr === 'CardsInHandAtBeginningOfTurn') { if (!((p.handAtTurn ?? p.hand.length) > 0)) return false; } // game.js beginTurn (Mindstorm Crown)
    else if (pr === 'withMostLife') { if (p.life < Math.max(...s.players.filter(q => !q.lost).map(q => q.life))) return false; } // dethrone 702.105a: or tied
    else if (pr === 'wasDealtDamageThisTurn') { if (!damageTo(s, playerRef(seat)).length) return false; }
    else if (pr.startsWith('wasAttackedThisTurnBy ')) { const v = pr.slice(22); if (!(thisTurn(s).attacked || []).some(([id, , d]) => d === seat && valid(s, id, v, sa))) return false; } // "if they were attacked this turn by an Assassin you control" (Ramses)
    else if (pr.startsWith('wasDealtCombatDamageThisTurnBy ')) { // "a player who was dealt combat damage by three or more Pirates this turn" (Admiral Beckett Brass)
      const [v, cmp = 'GE1'] = pr.slice(31).split(' '), n = new Set(damageTo(s, playerRef(seat)).filter(d => d[2] && valid(s, d[0], v, sa)).map(d => String(d[0]))).size;
      if (!CMP[cmp.slice(0, 2)](n, amount(s, sa, cmp.slice(2)))) return false;
    }
    else if (pr === 'wasDealtCombatDamageThisTurn') { if (!damageTo(s, playerRef(seat)).some(d => d[2])) return false; }
    else if (pr.startsWith('wasDealtCombatDamageThisTurnBy ')) { const [, v, c] = pr.split(' '), n = new Set(damageTo(s, playerRef(seat)).filter(d => d[2] && valid(s, d[0], v, sa)).map(d => String(d[0]))).size; if (!CMP[c.slice(0, 2)](n, amount(s, sa, c.slice(2)))) return false; } // sources of that quality that dealt it combat damage
    else if (pr === 'wasDealtCombatDamageThisTurnBySource') { if (!damageTo(s, playerRef(seat)).some(d => d[2] && String(d[0]) === String(sa.src))) return false; } // Steel Hellkite
    else if (pr === 'withMoreLandsThanYou') { const lands = q => s.battlefield.filter(id => s.objs[id].ctrl === q && is(ch(s, s.objs[id]), 'Land')).length; if (lands(seat) <= lands(sa.ctrl)) return false; } // Cartographer's Hawk
    else if (/^wasDealtCombatDamageThisTurnBySourceTimes (EQ|NE|LT|LE|GT|GE)\d+$/.test(pr)) { if (!compare(s, sa, damageTo(s, playerRef(seat)).filter(d => d[0] === sa.src && d[2]).length, pr.split(' ')[1])) return false; } // "for the first time each turn" (Raphael): combat damage events, this one included
    else if (pr === 'wasDealtDamageThisGameBy Self') { if (!(obj(s, sa.src)?.dealtTo || []).includes(playerRef(seat))) return false; } // The Fallen
    else if (/^wasDealtDamageThisTurnBySource( (EQ|NE|LT|LE|GT|GE)\d+)?$/.test(pr)) { const n = damageTo(s, playerRef(seat)).filter(d => d[0] === sa.src).reduce((a, d) => a + d[3], 0); if (!compare(s, sa, n, pr.split(' ')[1] || 'GE1')) return false; } // Wicked Akuba; "10 or more damage to that player this turn" (Vessel of the All-Consuming)
    else if (pr === 'Defending') { if (!defenders(s, null).includes(seat)) return false; } // "for each player being attacked" (Iron Mastiff)
    else if (pr === 'attackedBySourceThisCombat') { if (!s.combat?.attackers[sa.src] || !defenders(s, sa.src).includes(seat)) return false; } // the player its source attacks
    else if (pr === 'TriggeredDefendingPlayer') { if (!defenders(s, sa.src).includes(seat)) return false; } // "deals combat damage to defending player" (Electryte): the player its source attacks
    else if (pr === 'MaxSpeed') { if (s.players[seat].speed !== 4) return false; }
    else if (pr === 'TappedLandForManaThisTurn') { if (!(thisTurn(s).landForMana || []).includes(seat)) return false; } // triggers.js tappedForMana // 702.179e (Hazoret, Godseeker)
    else if (pr === 'wasDealtNonCombatDamageThisTurn') { if (!damageTo(s, playerRef(seat)).some(d => !d[2])) return false; }
    else if (pr === 'wasDealtNonCombatDamageLastTurn') { if (!(s.turn.lastDamage || []).some(d => String(d[1]) === playerRef(seat) && !d[2])) return false; }
    else if (pr === 'Owner' || pr === 'CardOwner') { if (obj(s, sa.src)?.owner !== seat) return false; } // "Activator$ Player.Owner", "target player other than its owner" (Crown of Doom)
    else if (pr === 'EnchantedController') { const at = s.objs[sa.src]?.attachedTo; if (at == null || isPlayerRef(at) || s.objs[at]?.ctrl !== seat) return false; }
    else if (pr === 'EnchantedBy') { if (s.objs[sa.src]?.attachedTo !== `p${seat}`) return false; } // an Aura with enchant player
    else if (MORE_FEWER.test(pr)) { // "withMoreLandsThanYou" (Cartographer's Hawk), "withMoreCreaturesThanTriggeredPlayer" (Oath of Druids), "hasFewerCreaturesInYardThan…" (Oath of Ghouls)
      const [, , least = 1, cmp, what, where, ref] = pr.match(MORE_FEWER), other = ref === 'You' ? sa.ctrl : defined(s, sa, ref).filter(isPlayerRef).map(seatOf)[0];
      const stat = q => (what === 'Life' ? s.players[q].life : what === 'CardsInHand' ? s.players[q].hand.length
        : (where === 'InYard' ? s.players[q].graveyard : s.battlefield.filter(id => s.objs[id].ctrl === q)).filter(id => is(ch(s, s.objs[id]), what.slice(0, -1))).length);
      if (other == null || !(cmp === 'More' ? stat(seat) >= stat(other) + +least : stat(seat) < stat(other))) return false; // "at least two more lands than you" (Surveyor's Scope)
    }
    else if (pr === 'TriggeredActivator') { if (!(sa.trig?.Activator || []).includes(playerRef(seat))) return false; } // The Lord of Pain
    else if (/^damageDoneSingleSource (EQ|NE|LT|LE|GT|GE)\d+$/.test(pr)) { // "if a source you controlled dealt 5 or more damage this turn" (Dragon Cultist)
      const by = {};
      for (const [src, , , n] of thisTurn(s).damage || []) if (obj(s, src)?.ctrl === seat) by[src] = (by[src] || 0) + n;
      if (!compare(s, sa, Math.max(0, ...Object.values(by)), pr.split(' ')[1])) return false;
    }
    else if (/^LostLifeThisTurn( (EQ|NE|LT|LE|GT|GE)\d+)?$/.test(pr)) { if (!compare(s, sa, p.lostLife || 0, pr.split(' ')[1] || 'GE1')) return false; } // "each opponent who lost 3 or more life this turn" (Davros) // Papalymo Totolymo
    else if (pr === 'IsCorrupted') { if (!(p.poison >= 3)) return false; } // corrupted (207.2c): three or more poison counters
    else if (pr === 'attackedYouTheirLastTurn') { if (!(p.attackedLast || []).includes(sa.ctrl)) return false; } // Weathered Sentinels (game.js beginTurn)
    else if (/^attackedYouCtrlTheirCurrentTurn_/.test(pr)) { if (s.turn.active !== seat || !(thisTurn(s).attacked || []).some(([, a, d, tg]) => a === seat && d === sa.ctrl && !isPlayerRef(tg) && (!obj(s, tg) || valid(s, tg, pr.slice(32), sa)))) return false; } // "attacked a planeswalker you control" (Unstable Glyphbridge); one that left counts too
    else if (pr === 'attackedYouTheirCurrentTurn') { if (s.turn.active !== seat || !(thisTurn(s).attacked || []).some(([, a, d]) => a === seat && d === sa.ctrl)) return false; } // Faramir
    else if (pr === 'castSpellThisTurn') { if (!(thisTurn(s).cast || []).some(id => obj(s, id)?.ctrl === seat)) return false; } // Angelic Arbiter (as game.js counts nth)
    else if (pr === 'attackedWithCreaturesThisTurn') { if (!(thisTurn(s).attacked || []).some(([, a]) => a === seat)) return false; } // Angelic Arbiter
    else if (pr === 'attackedBySourceThisTurn') { if (!(thisTurn(s).attacked || []).some(([id, , d]) => id === sa.src && d === seat)) return false; } // Angel of Destiny
    else if (pr === 'OriginalHostRemembered') { if (!(obj(s, sa.host)?.remembered || []).map(String).includes(`p${seat}`)) return false; } // "the player who cast Hellish Rebuke": remembered by the effect that granted the trigger
    else if (/^Condition(?:[A-Z]{2}\w+)? Counters\.\w+$/.test(pr)) { // "Player.Condition Counters.RAD": has a rad counter (Forge playerXProperty); shortcut: player counters only
      const [, cmp = 'GE', n = '1', k] = pr.match(/^Condition(?:([A-Z]{2})(\w+))? Counters\.(\w+)$/);
      if (!CMP[cmp]((k === 'Poison' ? s.players[seat].poison : s.players[seat].counters?.[k.toUpperCase()]) || 0, amount(s, sa, n))) return false; }
    else if (pr === 'IsTriggerRemembered') { if (!(sa.remembered || []).includes(`p${seat}`)) return false; } // "at the beginning of that player's next end step" (a delayed trigger's remembered player)
    else if (pr === 'Allies') return false; // 810: no teams in free-for-all Commander
    else if (/^NotedFor[A-Z]/.test(pr)) { if (!p.noted?.[pr.slice(8)]?.length) return false; } // Bookkeeping: "each player who chose money" (Master of Ceremonies)
    else if (/^controls[A-Z]/.test(pr)) { // "controlsElf_EQ0", "controlsCreature.powerGE4_GE1": how many such permanents this player controls
      const [what, cmp = 'GE1'] = pr.slice(8).split('_'), m = cmp.match(/^(EQ|NE|LT|LE|GT|GE)(\w+)$/);
      if (!m) throw new Error(`Spieler-Eigenschaft nicht unterstützt: ${pr}`);
      if (!CMP[m[1]](s.battlefield.filter(id => valid(s, id, `${what}+YouCtrl`, { ...sa, ctrl: seat })).length, amount(s, sa, m[2]))) return false;
    }
    else throw new Error(`Spieler-Eigenschaft nicht unterstützt: ${pr}`);
  }
  return true;
}

/** Does a target reference (object id or "p<seat>") match a Valid expression ("Creature.OppCtrl,Player")? */
/** The source is attached to it, or was as it left the battlefield (603.10a: "whenever equipped creature dies", Skullclamp). */
const attachedBySrc = (s, o, sa) => (o.lki ? (o.attachedBy || []).includes(sa.src) : s.objs[sa.src]?.attachedTo === o.id);

export function valid(s, ref, expr, sa) {
  let o, c; // characteristics are computed once, on demand
  for (const alt of String(expr).split(/,(?! )/)) { // ", " belongs to a name ("Card.namedPage, Loose Leaf")
    const [head, props] = splitValid(alt.trim().replace(/^card\b/, 'Card')); // "ExileFromGrave<2/card>" (Psychatog)
    if (isPlayerRef(ref)) {
      if (['Player', 'Opponent', 'You', 'Any'].includes(head) && playerMatch(s, seatOf(ref), sa, head, head === 'Any' ? [] : props)) return true;
      if (head === 'OppNonTriggeredTarget' && playerMatch(s, seatOf(ref), sa, 'Opponent', []) && !defined(s, sa, 'TriggeredTarget').includes(ref)) return true; // "each other opponent" (Kediss)
      if (head === 'NonChosenPlayer' && playerMatch(s, seatOf(ref), sa, 'Player', []) && chosenOf(s, sa).player !== ref) return true; // "choose two players": the second differs from the first (Sower of Discord)
      if (head === 'Remembered' && !props.length && (sa.remembered || []).includes(ref)) return true; // ValidPlayers$ Remembered (Mob Verdict)
      if (head === 'TargetedController' && !props.length && defined(s, sa, head).includes(ref)) return true; // ValidPlayers$ TargetedController (Friendly Fire)
      if (head === 'FlippedTails' && sa.coinFlips?.[ref] === 'Tails') return true; // "each player whose coin comes up tails" (Mana Clash; FlipCoin RememberResult$)
      continue;
    }
    if (['Player', 'Opponent', 'You', 'OppNonTriggeredTarget'].includes(head)) continue;
    const host = head.match(/^OriginalHost(?::(\d+))?$/); // the card that granted the ability ("Sacrifice Blazing Torch"); the cost carries its id (statics.js modOf)
    if (host) { const id = host[1] != null ? +host[1] : sa?.host; if (id != null && String(ref) === String(id) && (!props.length || valid(s, ref, `Card.${props.join('+')}`, sa))) return true; continue; }
    if (head === 'TriggeredCard' && props.includes('canProduceSameManaTypeWith')) { // "lands that player controls that could produce any type of mana that land could produce" (Mana Web): the head is what to compare with
      const types = r => new Set(manaAbilities(s, obj(s, r) || {}).flatMap(a => a.opts.flat())), mine = obj(s, ref) && types(ref), rest = props.filter(p => p !== 'canProduceSameManaTypeWith');
      if (mine && defined(s, sa, 'TriggeredCard').some(r => [...types(r)].some(m => mine.has(m))) && valid(s, ref, rest.length ? `Card.${rest.join('+')}` : 'Card', sa)) return true;
      continue;
    }
    if (head === 'TriggeredCard' && sa?.trig && props.length) { // Forge filterListByType: "TriggeredCard.sharesCreatureTypeWith" is Card.… compared with the triggered card (Faces of the Past, Tectonic Instability)
      if (defined(s, sa, 'TriggeredCard').some(t => valid(s, ref, `Card.${props.join('+')}`, { ...sa, src: t }))) return true;
      continue;
    }
    if (DEFINED_HEADS[head] && !(head === 'Triggered' && (s.objs[ref]?.ability || !sa.trig))) { // outside a trigger "Triggered" means a triggered ability (Summary Dismissal) // "Remembered.sameName": a card with the same name as that one; "Targeted.Equipment": that object, if it is one
      const [lki, now] = DEFINED_HEADS[head], rest = props.filter(p => p !== 'sameName' && p !== '' && !(p === 'Self' && head.startsWith('Targeted'))); // "Targeted.Self": Forge reads Card.Self with the target as source, i.e. the target itself (Friendly Fire)
      const ok = props.includes('sameName') ? valid(s, ref, `Card.${[`sameName ${lki}`, ...rest].join('+')}`, sa)
        : defined(s, sa, now).map(String).includes(String(ref)) && valid(s, ref, rest.length ? `Card.${rest.join('+')}` : 'Card', sa);
      if (ok) return true;
      continue;
    }
    o ??= obj(s, ref);
    if (!o) continue;
    c ??= view(s, o);
    if (head === 'Any') { if ((o.zone === 'battlefield' || o.lki) && ['Creature', 'Planeswalker', 'Battle'].some(t => c.types.includes(t))) return true; continue; } // 115.4
    if (OBJECT_WORDS[head] ? !OBJECT_WORDS[head](o, c) : !typeMatch(c, head)) continue;
    if (props.every(p => p === '' || cardProp(s, o, c, sa, p))) return true;
  }
  return false;
}

const DEFINED_HEADS = { Remembered: ['RememberedLKI', 'Remembered'], Targeted: ['Targeted', 'Targeted'], TargetedCard: ['TargetedCard', 'TargetedCard'], Triggered: ['TriggeredCard', 'TriggeredCard'] }; // Valid heads naming objects: [for names, for membership]
/** Defined$ -> list of references (player refs "p<seat>" and object ids). */
export function defined(s, sa, d) {
  if (!d) return [];
  const [head, ...rest] = d.split(/\s*&\s*/);
  const out = definedOne(s, sa, head.trim());
  for (const r of rest) out.push(...definedOne(s, sa, r.trim()));
  return out;
}

const toPlayer = (s, r, k) => (isPlayerRef(r) ? r : obj(s, r) ? playerRef(k === 'Owner' ? obj(s, r).owner : obj(s, r).sacrificedBy ?? obj(s, r).ctrl) : null);

/** Triggered<Name>[Controller|Owner] -> the trigger's objects or players (603.2, Forge TriggerHandler). */
function triggered(s, sa, d) {
  const m = d.match(/^Triggered(\w+?)(Controller|Owner)?$/);
  if (!m || !sa.trig) return null;
  let refs = sa.trig[m[1]] ?? sa.trig[m[1].replace(/LKI(Copy)?$/, '')] ?? sa.trig[`${m[1]}LKICopy`]; // "TriggeredNewCard": the card where it went
  if (refs == null) return [];
  refs = Array.isArray(refs) ? refs : [refs];
  if (m[1] === 'SpellAbility' || m[1] === 'SourceSA') refs = refs.filter(r => r != null);
  return m[2] ? [...new Set(refs.map(r => toPlayer(s, r, m[2])).filter(Boolean))] : [...refs];
}

function definedOne(s, sa, d) {
  if (d.startsWith('Spawner>') && sa.trig?.spawner) return definedOne(s, { ...sa, trig: sa.trig.spawner }, d.slice(8)); // a delayed trigger: the trigger that made it
  if (d.startsWith('Spawner>')) d = d.slice(8); // an immediate trigger keeps its spawner's trigger data (ImmediateTrigger)
  if (/^\.\w+,/.test(d)) return [...new Set(d.split(',').flatMap(x => definedOne(s, sa, x.startsWith('.') ? `Player${x}` : x)))]; // ".Chosen,You": the chosen player and you (Sylvan Offering)
  const tg = sa.targetsFor?.() || [];
  if (d === 'TriggeredAttackedTargetAndYou') return [...new Set([...definedOne(s, sa, 'TriggeredAttackedTarget').filter(isPlayerRef), playerRef(sa.ctrl)])]; // "you or a player you're attacking" (Undercellar Sweep)
  if (d.startsWith('Triggered') && d !== 'TriggeredSpellAbilityTargets') { const r = triggered(s, sa, d); if (r) return r; }
  const own = d.match(/^(Remembered|Targeted|Self|Card|Enchanted|Equipped|ParentTarget|ParentTargeted|Imprinted|OriginalHost)(Controller|Owner)$/);
  if (own) return [...new Set(definedOne(s, sa, own[1] === 'Remembered' ? 'RememberedLKI' : own[1] === 'Card' ? 'Self' : own[1]).map(r => toPlayer(s, r, own[2])).filter(Boolean))]; // its controller as it last was
  const enc = d.match(/^Encoded_(\d+)$/); // a cipher card while it is encoded on this creature (702.99c)
  if (enc) return s.objs[+enc[1]]?.zone === 'exile' && s.objs[+enc[1]].encodedOn === sa.src ? [+enc[1]] : [];
  const top = d.match(/^Top_(\d+)_OfLibrary$/); // "the top four cards of your library" (Sauron's Ransom)
  if (top) return s.players[sa.ctrl].library.slice(0, +top[1]);
  switch (d) {
    case 'You': return [playerRef(sa.ctrl)];
    case 'OriginalHost': return sa.host != null ? [sa.host] : [];
    case 'Caster': return [playerRef(sa.ctrl)]; // the player who cast this spell; shortcut: its controller
    case 'LastCastThisTurn': return (thisTurn(s).cast || []).slice(-1); // "the spell most recently cast this turn" (Mana Maze), read via LKI
    case 'Tapped': return sa.tapped || []; // "each creature tapped this way" (Cryptic Gateway)
    case 'Self': case 'Card.Self': return [sa.src];
    case 'Targeted': return tg.map(r => (isPlayerRef(r) ? r : current(s, r))); // the card where it is now ("exile target creature, then return it")
    case 'TargetedPlayer': return tg.filter(isPlayerRef);
    case 'NonTargetedController': { const c = new Set(tg.filter(r => !isPlayerRef(r)).map(r => obj(s, r)?.ctrl)); return s.players.filter(p => !p.lost && !c.has(p.seat)).map(p => playerRef(p.seat)); } // as it last was (Fractured Identity)
    case 'TargetedCard': return tg.filter(r => !isPlayerRef(r));
    case 'ThisTargetedController': return [...new Set((sa.targets?.[sa.cur] || []).filter(r => !isPlayerRef(r)).map(r => obj(s, r)).filter(Boolean).map(o => playerRef(o.ctrl)))];
    case 'TargetedController': return [...new Set(tg.filter(r => !isPlayerRef(r)).map(r => obj(s, r)).filter(Boolean).map(o => playerRef(o.ctrl)))];
    case 'TargetedOwner': return [...new Set(tg.filter(r => !isPlayerRef(r)).map(r => obj(s, r)).filter(Boolean).map(o => playerRef(o.owner)))];
    case 'ParentTarget': case 'ParentTargeted': return (sa.parentTargets?.() || []).map(r => (isPlayerRef(r) || s.objs[r] ? r : current(s, r))); // "return target card … it gains": the card where the parent moved it (illegal targets are gone already, 608.2b)
    case 'ThisTargetedPlayer': return (sa.targets?.[sa.cur] || []).filter(isPlayerRef);
    case 'ThisTargetedOwner': return [...new Set((sa.targets?.[sa.cur] || []).filter(r => !isPlayerRef(r)).map(r => obj(s, r)).filter(Boolean).map(o => playerRef(o.owner)))]; // Jailbreak Scheme: its owner chooses top or bottom
    case 'EffectSource': { const h = s.objs[sa.src]?.host; return h != null ? [h] : []; } // the card that made this effect
    case 'Remembered': return (sa.remembered || []).map(r => (isPlayerRef(r) ? r : current(s, r)));
    case 'RememberedLKI': return [...(sa.remembered || [])]; // ids stay readable via LKI
    case 'TriggeredSpellAbilityTargets': { const [sp] = triggered(s, sa, 'TriggeredSpellAbility') || []; return Object.values(s.objs[sp]?.targets || {}).flat().map(r => (isPlayerRef(r) ? r : current(s, r))); } // "whenever you cast a spell that targets …, copy that permanent" (Vesuvan Duplimancy)
    case 'TargetedSource': return tg.map(r => (s.objs[r]?.ability ? s.objs[r].src : r)); // a targeted spell is its own source; an ability's source is its card (Hallow)
    case 'NonTriggeredCardOwner': { const own = new Set((triggered(s, sa, 'TriggeredCardOwner') || []).map(String)); return living(s).map(playerRef).filter(r => !own.has(String(r))); } // Oft-Nabbed Goat: each other player
    case 'OppNonTriggeredDefender': { const dp = new Set([...(triggered(s, sa, 'TriggeredDefender') || []), ...(triggered(s, sa, 'TriggeredDefendingPlayer') || [])].map(String)); return opponents(s, sa.ctrl).map(playerRef).filter(r => !dp.has(r)); } // "for each other opponent" (Shredder)
    case 'NonTriggeredTarget': case 'NonTriggeredPlayer': { const tg = new Set(triggered(s, sa, d.slice(3)) || []); return living(s).map(playerRef).filter(r => !tg.has(r)); } // "each other player"
    case 'NonTriggeredCardController': { const c = new Set((triggered(s, sa, 'TriggeredCardController') || []).map(seatOf)); return living(s).filter(x => !c.has(x)).map(playerRef); } // Zenith Chronicler
    case 'OppNonRememberedOwner': case 'NonRememberedOwner': { const own = new Set((sa.remembered || []).map(r => obj(s, r)?.owner)); return living(s).filter(x => (d === 'NonRememberedOwner' || x !== sa.ctrl) && !own.has(x)).map(playerRef); } // Kynaios and Tiro: opponents who didn't put a land onto the battlefield this way
    case 'OppNonRememberedController': { const ctrls = new Set((sa.remembered || []).map(r => obj(s, r)?.ctrl)); return living(s).filter(x => x !== sa.ctrl && !ctrls.has(x)).map(playerRef); } // Fandaniel
    case 'NextPlayerToYourLeft': case 'NextOpponentToYourLeft': { const l = living(s), i = l.indexOf(sa.ctrl); return l.length > 1 ? [playerRef(l[(i + 1) % l.length])] : []; } // 101.4: turns pass to the left; shortcut: no teams, so the next player is an opponent
    case 'NextPlayerToYourRight': { const l = living(s), i = l.indexOf(sa.ctrl); return l.length > 1 ? [playerRef(l[(i - 1 + l.length) % l.length])] : []; } // turns pass to the left (101.4): the player to your right goes before you
    case 'CorrectedSelf': return [current(s, sa.src)]; // the card where it is now (Estrid's Invocation)
    case 'NonRememberedController': { const ctrls = new Set((sa.remembered || []).map(r => obj(s, r)?.ctrl)); return living(s).filter(x => !ctrls.has(x)).map(playerRef); } // players who controlled none of them
    case 'RememberedCard': return (sa.remembered || []).filter(r => !isPlayerRef(r));
    case 'ThisTargetedCard': return (sa.targets?.[sa.cur] || []).filter(r => !isPlayerRef(r)); // this node's own targets
    case 'TargetedOrController': return [...new Set(tg.map(r => toPlayer(s, r, 'Controller')).filter(Boolean))]; // a targeted player, or the controller of the targeted object
    case 'TargetedAndYou': return [...new Set([...tg, playerRef(sa.ctrl)])];
    case 'TopOfLibrary': return s.players[sa.ctrl].library.slice(0, 1);
    case 'BottomOfLibrary': return s.players[sa.ctrl].library.slice(-1); // Grenzo, Dungeon Warden
    case 'AttackingPlayer': return s.combat ? [playerRef(s.turn.active)] : []; // "attacking player loses that much life" (Souls of the Faultless)
    case 'DefendingPlayer': return [...new Set(defenders(s, sa.src))].map(playerRef); // "defending player chooses" (Bane of Bala Ged)
    case 'Commander': return Object.values(s.objs).filter(o => !o.ability && !o.copy && !o.token && s.players[sa.ctrl].commanders.includes(o.card)).map(o => o.id); // 903.3: your commanders, wherever they are
    case 'Sacrificed': case 'SacrificedCards': return [...(sa.sacrificed || [])]; // sacrificed as a cost (LKI)
    case 'ShieldEffectTarget': return [...(sa.shieldEffectTarget || [])]; // PreventDamage PreventionSubAbility$
    case 'FlippedTails': return Object.entries(sa.coinFlips || {}).filter(([, v]) => v === 'Tails').map(([r]) => r); // "each player whose coin comes up tails" (Goblin Assassin)
    case 'ChoosingPlayer': { const o = s.objs[sa.id] ?? obj(s, sa.src); return o?.choosingPlayer != null ? [playerRef(o.choosingPlayer)] : []; } // the opponent who chose the mode (Fatal Lore)
    case 'Returned': return (sa.returned?.length ? sa.returned : obj(s, sa.src)?.returned || []).map(r => r.id); // the spell's own cost, also while it enters (Scarlet Spider) // returned to hand as a cost (LKI; Wonderscape Sage)
    case 'CounterPutCards': return [...(sa.counterPut || [])]; // the ones a cost put counters on (blight)
    case 'DiscardedCards': return (sa.discarded || []).map(id => current(s, id)); // discarded as a cost, where they are now (Kogla and Yidaro)
    case 'Exiled': case 'ExiledCards': return (sa.exiled || []).map(id => current(s, id)); // exiled as a cost, where they are now (Lamplight Phoenix, Jhoira)
    case 'Collected': return [...(sa.collected || [])]; // 701.59a: exiled to collect evidence
    case 'Discarded': return [...(sa.discarded || [])]; // discarded as a cost (also an unless cost), read via LKI
    case 'Convoked': return (obj(s, sa.src)?.convoked || []).map(r => current(s, r)); // 702.51: tapped to pay for the spell
    case 'RememberedPlayer': return (sa.remembered || []).filter(isPlayerRef);
    case 'Imprinted': case 'ImprintedLKI': return [...(obj(s, sa.src)?.imprinted || [])]; // LKI: the ids stay readable after the cards moved on
    case 'SourceController': { const o = obj(s, sa.src); return [playerRef(o?.ctrl ?? sa.ctrl)]; } // "you lose the game" from a delayed trigger (Glorious End)
    case 'EnchantedPlayer': { const at = obj(s, sa.src)?.attachedTo; return isPlayerRef(at) ? [at] : []; } // a Curse: the player it enchants
    case 'DirectRemembered': return [...(sa.remembered || [])];
    case 'Promised': { const o = obj(s, sa.src); return o?.promised != null ? [playerRef(o.promised)] : []; } // the opponent chosen for the gift
    case 'ExiledWith': case 'ExiledWithSource': { const cost = (sa.exiled || []).map(id => current(s, id)).filter(id => s.objs[id]?.zone === 'exile'); return [...new Set([...s.exile.filter(id => s.objs[id].exiledWith === sa.src), ...cost])]; } // also those exiled to pay its cost (Baron Helmut Zemo)
    case 'ChosenCard': return [...(chosenOf(s, sa).cards || [])].filter(id => obj(s, id));
    case 'ChosenCardController': return [...new Set((chosenOf(s, sa).cards || []).map(id => obj(s, id) || s.lki[id]).filter(Boolean).map(o => playerRef(o.ctrl ?? o.owner)))];
    case 'ChosenPlayer': return chosenOf(s, sa).player ? [chosenOf(s, sa).player] : [];
    case 'ReplacedCards': return (sa.replacedCards || []).filter(id => s.objs[id]); // the cards exiled by the cascade (Averna)
    case 'ReplacedCard': case 'ReplacedNewCard': case 'ReplacedCardLKI': if (sa.replaced == null && sa.trig?.Regenerated) return [...sa.trig.Card]; return sa.replaced ? [current(s, sa.replaced)] : []; // a RegenerationAbility: the regenerated creature // as it enters, the old and the new card are the same here; where the replacement put it
    case 'ReplacedSource': return sa.replacing ? [sa.replacing.src] : [];
    case 'ReplacedTarget': return sa.replacing ? [sa.replacing.target] : [];
    case 'ReplacedPlayer': return sa.replacingLife ? [playerRef(sa.replacingLife.seat)] : sa.replacingDraw ? [playerRef(sa.replacingDraw.seat)] : [];
    case 'NonReplacedPlayer': { const r = defined(s, sa, 'ReplacedPlayer'); return r.length ? living(s).map(playerRef).filter(q => !r.includes(q)) : []; } // "any other player may pay" (Zur's Weirding), in turn order
    case 'ReplacedCardLKIController': return sa.replaced == null ? [] : [toPlayer(s, sa.replaced, 'Controller')].filter(Boolean); // as it last existed (Ugin's Nexus)
    case 'ReplacedSourceController': case 'ReplacedTargetController': {
      const r = sa.replacing?.[d === 'ReplacedSourceController' ? 'src' : 'target'];
      return r == null ? [] : [toPlayer(s, r, 'Controller')].filter(Boolean);
    }
    case 'DelayTriggerRemembered': case 'DelayTriggerRememberedLKI': return (sa.remembered || []).map(r => (isPlayerRef(r) ? r : current(s, r)));
    case 'TargetedPlayer.Controller': return tg.filter(isPlayerRef);
    case 'Parent': return [sa.src]; // Forge: the root ability, i.e. this spell ("shuffle it into its owner's library", "copy this spell")
    case 'Enchanted': case 'Equipped': { const a = obj(s, sa.src)?.attachedTo; return a != null ? [a] : []; } // LKI once it's gone: "sacrifice it and that land gains indestructible" (Crackling Emergence)
    case 'Player': return living(s).map(playerRef);
    case 'TriggeredCardOpponent': return [...new Set(defined(s, sa, 'TriggeredCardController').flatMap(r => opponents(s, seatOf(r)).map(playerRef)))]; // "each of that player's opponents"
    case 'Opponent': case 'Player.Opponent': return opponents(s, sa.ctrl).map(playerRef);
    case 'ActivePlayer': return [playerRef(s.turn.active)]; // 102.1: whose turn it is
    case 'Player.Other': case 'Player.NonYou': return opponents(s, sa.ctrl).map(playerRef);
    default: {
      const zoned = d.match(/^Valid(\w*) (.+)$/); // "Valid Creature.YouCtrl", "ValidGraveyard Creature.YouOwn"
      if (zoned) {
        const z = zoned[1] === 'All' ? null : ZONES[zoned[1] || 'Battlefield'];
        const ids = z == null ? Object.keys(s.objs).map(Number) : ['graveyard', 'hand', 'library'].includes(z) ? s.players.flatMap(pl => pl[z]) : [...s[z]];
        return readOnly(s, () => ids.filter(id => valid(s, id, zoned[2], sa)));
      }
      if (/^Player\.\w+$/.test(d)) return living(s).map(playerRef).filter(r => valid(s, r, d, sa)); // "Player.IsRemembered"
      if (d.startsWith('AttachedBy ')) return definedOne(s, sa, d.slice(11)).map(id => obj(s, id)?.attachedTo).filter(x => x != null); // what those are attached to
      if (d.startsWith('AttachedTo ')) { // what is attached to those: "AttachedTo Targeted.Aura,Equipment"; a host that left: its attachments as it left (LKI)
        const [ref, ...f] = d.slice(11).split('.'), filt = f.join('.');
        return definedOne(s, sa, ref).flatMap(h => (s.objs[h]?.zone === 'battlefield' ? s.battlefield.filter(id => s.objs[id].attachedTo === h) : ((s.lki[h] || Object.values(s.lki).find(l => l.attachments && current(s, l.id) === h))?.attachments || []).map(a => current(s, a)))) // "Targeted" may already name it in its new zone
          .filter(id => !filt || valid(s, id, filt, sa));
      }
    }
      if (/^Player[.+]/.test(d)) return living(s).filter(seat => playerMatch(s, seat, sa, 'Player', playerProps(d))).map(playerRef); // "Player.IsRemembered"
      const narrowed = d.match(/^([A-Z]\w+)\.(.+)$/); // "Imprinted.ExiledWithSource", "Targeted.powerLEN": those that also are …
      if (narrowed) { const typed = isTypeWord(narrowed[2].split(/[.+]/)[0]); return definedOne(s, sa, narrowed[1]).filter(r => (isPlayerRef(r) ? !typed && valid(s, r, `Player.${narrowed[2]}`, sa) : valid(s, r, `Card.${narrowed[2]}`, sa))); } // "Remembered.Creature": players are no creatures (Flamebreak)
      throw new Error(`Defined nicht unterstützt: ${d}`);
  }
}
support('valid:blockingValid');
support(...['ReplacedSource', 'ReplacedTarget', 'ReplacedPlayer', 'NonReplacedPlayer', 'ReplacedSourceController', 'ReplacedTargetController'].map(d => `defined:${d}`), 'count:ReplaceCount.DamageAmount', 'count:ReplaceCount.CounterNum', 'count:ReplaceCount.LifeGained', 'count:ReplaceCount.Amount');
support('valid:cmcM');
support('valid:ManaFromTreasure', 'valid:ManaFromCard', 'valid:ManaFromCreature', 'valid:ManaFromArtifact'); // ManaFrom<Valid>[_N] in cardProp
support('count:EnchantedControllerCreatures', ...['ActivePlayer', 'SourceController', 'EnchantedPlayer', 'ImprintedLKI', 'RememberedController', 'RememberedOwner', 'SelfController', 'SelfOwner', 'EnchantedController', 'EquippedController', 'ParentTargetController', 'ReplacedCard', 'ReplacedNewCard', 'Parent', 'DelayTriggerRemembered', 'DelayTriggerRememberedLKI', 'TriggeredCard', 'TriggeredCardLKICopy', 'TriggeredNewCardLKICopy', 'TriggeredPlayer', 'TriggeredTarget', 'TriggeredTargetLKICopy',
  'TriggeredCardController', 'TriggeredCardOwner', 'TriggeredSpellAbility', 'TriggeredSpellAbilityTargets', 'TriggeredActivator', 'TriggeredAttacker', 'TriggeredAttackerOwner', 'TriggeredAttackerLKICopy', 'TriggeredDefender',
  'TriggeredDefendingPlayer', 'TriggeredCauser', 'TriggeredBlockers', 'TriggeredBlocker', 'TriggeredBlockerLKICopy', 'TriggeredSource', 'TriggeredSourceLKICopy', 'TriggeredSourceController', 'TriggeredAttackingPlayer',
  'TriggeredAttackerController', 'TriggeredBlockerController', 'TriggeredAttackers', 'TriggeredTargetController', 'TriggeredObjectLKICopy', 'TriggeredSourceSA', 'TriggeredSourceSAController', 'TriggeredSpellAbilityController',
  'ChosenCard', 'ChosenCardController', 'ChosenPlayer', 'NonRememberedController', 'You', 'Self', 'Card', 'Targeted', 'TargetedPlayer', 'TargetedCard', 'TargetedController', 'TargetedOwner', 'ParentTarget', 'Remembered', 'RememberedLKI', 'RememberedCard', 'RememberedPlayer', 'ThisTargetedCard', 'ThisTargetedController', 'TargetedAndYou', 'TargetedOrController', 'ParentTargeted', 'ThisTargetedPlayer', 'EffectSource', 'ImprintedController', 'ImprintedOwner', 'DirectRemembered', 'ParentTargetedController', 'TopOfLibrary', 'BottomOfLibrary', 'Commander', 'Sacrificed', 'Collected', 'Discarded', 'Convoked', 'Enchanted', 'Equipped', 'Player', 'Opponent', 'TriggeredCardOpponent'].map(d => `defined:${d}`));
support(...['CardPower', 'CardToughness', 'CardManaCost'].flatMap(w => [`count:Equipped.${w}`, `count:Enchanted.${w}`]), 'defined:ExiledCards', 'defined:Exiled', 'defined:Returned', 'defined:ExiledWithSource', 'defined:SacrificedCards', 'defined:TriggeredSources', 'defined:AttachedTo', 'count:ExiledCards.Amount', 'count:ExiledCards.CardManaCost', 'defined:DiscardedCards', 'count:Enchanted.CardPower', 'count:Enchanted.CardToughness', 'count:Remembered.CardTypes', 'count:TargetedPlayer.Valid');
// Effect Amount$ (Martyrdom): the shield is read by ReplaceSplitDamage (VarName$, default 1); Animate TransferActivator$: shortcut: the controller activates, as Martyrdom's target is yours; upgrade for a card granting to others
support('count:ExactManaCostGraveyard', 'valid:TargetedController', 'valid:sharesLandTypeWith', 'defined:NonToken', 'count:Sacrificed.CardCounters', 'valid:withMostCardsInHand', 'valid:hasMoreLife', 'defined:ThisTurnCast', 'count:ManaColorsPaid', 'count:RememberedLKI.CardNumColors', 'count:TriggeredCardLKI.CardManaCost', 'valid:withLowestLife', 'valid:withMostTypeLand', 'valid:CardsInHandAtBeginningOfTurn', 'count:Remembered.SharesCardTypes', 'count:YouRollThisTurn', 'count:Adamant_7', 'trig:ChangesZone.Adamant', 'count:TriggeredPlayersDefenders.Amount', 'count:AbilityYouCtrl', 'static:ReduceCost.Phases', 'trig:RolledDie.Number', 'count:PlayerCountPlayers.HasPropertyDefending', 'count:PlayerCountOpponents.HasPropertycontrolsPermanent', 'count:AllTargeted.CardManaCost', 'count:ParentTargeted.CardCounters', 'count:Sacrificed.CardNumColors', 'count:TriggeredExploited.CardPower', 'cond:Night', 'cond:Day', 'defined:ThisTargetedOwner', 'count:TriggerRemembered.Valid', 'count:Freerunning', 'count:TotalValue', 'count:ChosenCard.TotalValue', 'count:PlayerCountOpponents.HasPropertywasDealtNonCombatDamageLastTurn', 'valid:TappedLandForManaThisTurn', 'count:ThisTurnCast.CardTypes', 'valid:MaxSpeed', 'count:LifeYourTeamGainedThisTurn', 'count:RegeneratedThisTurn', 'count:InOwnMainPhase', 'defined:AttackingPlayer', 'defined:EnchantedOwner', 'count:TriggerCountMax.Result', 'count:TriggerObjectsSpellAbilityTargets.Valid', 'count:PlayerCountOpponents.HasPropertycontrolsArtifact', 'valid:withSharedCardType', 'defined:TriggeredAttackedTargetAndYou', 'count:PlayerCountDefinedTriggeredAttackedTargetAndYou.HasPropertyhasInitiative', 'api:ChangeZone.ReturnAbility', 'api:ChangeZone.ReturnValid', 'count:TriggeredExploited.CardToughness', 'api:ChangeZoneAll.AbilityCount', 'count:TargetedObjectsDistinct.Valid', 'valid:sharesCardTypeWithOther', 'valid:withMostTypeCreature', 'count:PlayerCountPlayers.HasPropertyattackedYouTheirLastTurn', 'count:Targeted.AllTypes', 'count:SingleMaxDamageThisTurn', 'count:PlayerCountOther.Amount', 'count:ImprintedSize', 'count:YouScryThisTurn', 'count:YouSurveilThisTurn', 'count:FinishedUpkeepsThisTurn', 'count:Targeted.CastTotalManaSpent', 'count:TriggeredPayingMana', 'valid:canProduceSameManaTypeWith', 'chooseeach:Party', 'count:DraftNotesHighest', 'valid:CountersRemovedToPay#cmp', 'defined:TriggeredOpponentVotedSame', 'defined:TriggeredOpponentVotedDiff', 'count:TriggeredPlayersOpponentVotedDiff.Amount', 'api:Effect.Amount', 'api:Animate.TransferActivator', 'valid:NotedFor', 'count:YouFlipThisTurn', 'static:FlipCoinMod', 'static:FlipCoinMod.ValidPlayer', 'static:FlipCoinMod.Result', 'count:NumCombatDamageThisTurn', 'api:Effect.CounterType', 'api:Effect.CounterNum', /* Effect CounterType/CounterNum: in Indulge's script without effect */ 'count:CardTriggeredTarget.ExcessDamageReceivedThisTurn', 'count:TriggeredSpellAbility.NumTimesChoseMode', 'count:YourStartingLibrarySize', 'count:RevealedCards.CardPower', 'defined:ShieldEffectTarget', 'api:*.ConditionActivationLimit', 'defined:FlippedTails', 'valid:wasDealtDamageThisGameBy', 'api:Charm.Chooser', 'defined:ChoosingPlayer', 'count:CastTotalManaSpent.Desert', 'count:CastTotalManaSpent.Cave', 'count:MaxCombatDamageThisTurn', 'count:Returned.CardManaCost', 'count:Valid$DifferentColorPair', 'count:PlayerCountRememberedPlayer.HasPropertyisMonarch', 'count:Escaped', 'count:TriggerObjectsAttackers.CardPower', 'count:IsPrime', 'count:TargetedPlayer.Amount', 'count:PlayerCountRemembered.SVarAmount', 'count:TriggeredCard.ChromaSource', 'count:Targeted.CardNumNotedTypes', 'count:TriggerRemembered.GreatestCardManaCost', 'count:ThisTurnCast.CardManaCost', 'count:ThisTurnCast.CardPower', 'count:PlayerCountOpponents.HasPropertylifeLTCount', 'count:SearchedLibrary', 'count:Initiative', 'valid:wasAttackedThisTurnBy', 'count:TotalManaSpent', 'defined:OppNonTriggeredDefender', 'defined:Top_4_OfLibrary', 'defined:Top_10_OfLibrary', 'defined:NonTriggeredCardOwner', 'count:TriggerRemembered.CardCounters', 'count:PlayerCountDefinedTriggeredSourceController.LifeTotal', 'defined:OppNonRememberedOwner', ...['Card', 'Creature', 'Permanent'].map(v => `count:DifferentCounterKinds_${v}`), ...[1, 2].map(n => `count:PlayerCountPropertywithAtLeast${n}MoreLandsThanYou.Amount`), 'valid:wasDealtCombatDamageThisTurnBy', 'count:TriggeredDefendingPlayer.ValidExile', 'valid:CastSaSource', 'count:PlayerCountOpponents.HasPropertycontrolsCreature', 'count:PlayerCountPlayers.HasPropertycontrolsCreature', 'count:ExiledWith.Colors', 'count:TriggerObjectsCards.CardPower', 'count:TriggerRemembered.CastTotalManaSpent', 'count:FinishedEndOfTurnsThisTurn', 'count:PlayerCountRegisteredOpponents.HasPropertywasDealtCombatDamageThisTurnBy', 'count:PlayerCountDefinedRegistered.HasPropertywasDealtCombatDamageThisTurnBy', 'count:PlayerCountDefinedTriggeredAttackedTarget.HasPropertylifeGTX', 'count:PlayerCount.HasPropertyHasCardsInHand_Card_LE1', 'count:PlayerCountRemembered.Counters', 'count:PlayerCountRememberedOwner.Amount', 'defined:NonTriggeredCardController', 'defined:OppNonRememberedController', 'defined:NextPlayerToYourRight', 'defined:CorrectedSelf', 'valid:TriggeredActivator', 'count:Equipped.CardCounters', 'count:TriggeredCard.CommanderCastFromCommandZone', 'count:CostCountersRemoved', 'valid:TriggeredSources', 'valid:milledThisTurn', 'defined:CardController', 'defined:CardOwner', 'defined:NonTargetedController', 'defined:TriggeredTargets', 'defined:TriggeredSourcesController', 'count:TriggerRemembered.Amount', 'count:RememberedLKI.GreatestCardPower', 'count:Remembered.GreatestCardPower', ...['withMoreLandsThanYou', 'hasFewerCreaturesInPlayThanYou', 'withMoreCreaturesThanYou', 'withMoreLandsThanTriggeredPlayer', 'withMoreEnchantmentsThanYou', 'withMoreCreaturesThanTriggeredPlayer', 'withMoreArtifactsThanYou', 'hasMoreLifeThanTriggeredPlayer', 'hasMoreCardsInHandThanTriggeredPlayer', 'hasFewerLandsInPlayThanYou', 'hasFewerCreaturesInYardThanTriggeredPlayer'].map(k => `valid:${k}`), 'count:PlayerCountOpponents.HasPropertyhasFewerCreaturesInPlayThanYou', 'count:PlayerCountOpponents.HasPropertywithMoreCreaturesThanYou', 'count:Revealed.CardManaCost');
support('valid:Activator', 'count:BloodthirstAmount', 'defined:TargetedSource', 'count:TriggeredTarget.Counters', 'count:PlayerCountDefinedTriggeredPlayer.HasPropertyattackedYouTheirCurrentTurn', 'valid:attackedYouTheirCurrentTurn', 'valid:castSpellThisTurn', 'valid:attackedWithCreaturesThisTurn', 'count:SpellTargeted.CardManaCostLKI', 'count:Targeted.CardManaCostLKI', 'count:ReplacedCard.CastTotalManaSpent', 'count:ReplacedCardLKI.CastTotalManaSpent', 'count:CastTotalManaSpent.Snow', 'count:CastTotalManaSpent.Treasure', 'count:CastTotalManaSpent.Artifact');
support(...['HighestCardsInHand', 'HighestValid', 'HighestLifeTotal'].map(w => `count:PlayerCountDefinedNonTriggeredTarget.${w}`), 'count:PlayerCountDefinedNonTriggeredPlayer.HighestValid', 'count:TriggeredTarget.Valid'); // eval.js: PlayerCount groups of defined players
support('valid:SharesColorWithOther', 'count:Foretold', 'count:TriggeredSource.Valid', 'count:SVar', 'count:TriggeredAttacker.Valid', 'count:TriggeredObject.Valid', 'count:TriggeredCardLKI.Valid'); // eval.js: any Triggered…$Valid of objects
support('valid:damageDoneSingleSource', 'defined:True', 'defined:DefendingPlayer', 'defined:TriggeredAttackedTarget', 'count:TopOfLibraryCMC', 'count:ChosenCard.CardManaCost', 'count:ChosenCard.Amount', 'count:TargetedObjectsDistinct.Amount', 'count:ThisTurnCast.GreatestCardManaCost', 'count:Remembered.CardManaCostLKI', 'count:ReplacedCardLKI.CardPower', 'count:HasNumChosenColors', 'count:Revealed.CardPower', 'valid:LostLifeThisTurn', 'valid:attackedYouTheirLastTurn'); // OptionalDecider$ True: each player decides for themselves (only Draw has it, basic.js)

/** "Count$Valid Creature.YouCtrl[$Fn]": how many match, or Fn over them (sum of power, greatest power, different names). */
/** Attacking you or a planeswalker you control (506.2). */
function attackingYourSide(s, o, sa) {
  const t = s.combat?.attackers[o.id]?.target;
  if (t == null) return false;
  return isPlayerRef(t) ? seatOf(t) === sa.ctrl : s.objs[t]?.ctrl === sa.ctrl && is(ch(s, s.objs[t]), 'Planeswalker');
}
const zoneCount = (s, sa, zone, expr) => readOnly(s, () => { // reading only: characteristics once, not all statics per object
  const [v, fn] = expr.split('$');
  const ids = [].concat(zone).flatMap(zone => (zone === 'battlefield' ? s.battlefield : zone === 'exile' ? s.exile : zone === 'stack' ? s.stack.filter(id => !s.objs[id].ability) : zone === 'command' ? s.command : s.players.flatMap(p => p[zone]))).filter(id => valid(s, id, v, sa));
  return fn ? listFn(s, ids, fn) : ids.length;
});
/** "…$GreatestCardManaCost": a function over these cards (Count$Valid, TriggerObjectsCards$, ExiledWith$ …). */
const listFn = (s, ids, fn) => {
  ids = ids.filter(id => obj(s, id));
  const cs = ids.map(id => view(s, obj(s, id)));
  if (fn === 'CardPower') return cs.reduce((n, c) => n + (c.p ?? 0), 0);
  if (fn === 'CardToughness') return cs.reduce((n, c) => n + (c.t ?? 0), 0);
  if (fn === 'CardManaCost') return cs.reduce((n, c) => n + c.cmc, 0);
  if (fn === 'GreatestCardPower') return Math.max(0, ...cs.map(c => c.p ?? 0));
  if (fn === 'LeastCardPower') return cs.length ? Math.min(...cs.map(c => c.p ?? 0)) : 0; // Spry and Mighty
  if (fn === 'GreatestCardToughness') return Math.max(0, ...cs.map(c => c.t ?? 0));
  if (fn === 'GreatestCardManaCost') return Math.max(0, ...cs.map(c => c.cmc));
  if (fn === 'DifferentCardNames') return new Set(cs.map(c => c.name)).size;
  if (fn === 'DifferentCardPower') return new Set(cs.map(c => c.p ?? 0)).size;
  if (fn === 'DifferentCardManaCost') return new Set(cs.map(c => c.cmc)).size;
  if (fn === 'CardTypes') return new Set(cs.flatMap(c => c.types)).size; // "card types among …"
  if (fn === 'DifferentColorPair') return new Set(cs.filter(c => c.colors.length === 2).map(c => [...c.colors].sort().join(''))).size; // "two-color combinations among permanents … exactly two colors" (Niv-Mizzet, Guildpact)
  if (fn === 'PlaneswalkerType') return new Set(cs.filter(c => c.types.includes('Planeswalker')).flatMap(c => c.subtypes)).size; // 205.3j: a planeswalker's subtypes are planeswalker types (Tam)
  if (fn === 'CardTypesPermanent') return new Set(cs.flatMap(c => c.types).filter(t => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t))).size; // 110.4: "permanent types among cards in your graveyard" (Korvold, Gleeful Glutton)
  if (fn === 'Colors') return new Set(cs.flatMap(c => c.colors)).size; // "the number of colors among permanents you control"
  if (fn === 'CreatureType') return cs.some(c => c.keywords.includes('Changeling')) ? creatureTypes().length : new Set(cs.flatMap(c => c.subtypes).filter(isCreatureType)).size; // "creature types among creatures you control" (702.73a changeling: all)
  if (fn.startsWith('CardCounters.')) { const k = fn.slice(13); return ids.reduce((n, id) => n + Object.entries(obj(s, id).counters || {}).filter(([t]) => k === 'ALL' || t === k).reduce((a, [, v]) => a + v, 0), 0); } // "counters on permanents you control"
  throw new Error(`Count$Valid …$${fn} nicht unterstützt`);
};
const VALID_FNS = ['DifferentColorPair', 'PlaneswalkerType', 'CardPower', 'CardToughness', 'CardManaCost', 'GreatestCardPower', 'LeastCardPower', 'GreatestCardToughness', 'GreatestCardManaCost', 'DifferentCardNames', 'DifferentCardPower', 'DifferentCardManaCost', 'CardTypes', 'Colors', 'CardTypesPermanent', 'CreatureType'];

/** Amount: integer literal, SVar name (Count$…, Targeted$CardPower …) with /Plus.N style operations. */
export function amount(s, sa, v) {
  if (v == null || v === '') return 0;
  v = String(v).trim().replace(/^[+-]?(CastSA|Spawner)>/, m => m.slice(0, m.search(/[A-Z]/))); // shortcut: the cast spell's values are read from the trigger's source; an immediate trigger keeps its spawner's data (ImmediateTrigger)
  if (/^[+-]?\d+$/.test(v)) return +v;
  const neg = v.startsWith('-');
  if (neg || v.startsWith('+')) v = v.slice(1);
  const sv = sa.svars?.[v] ?? (v.includes('$') ? v : v === 'FatefulHour' ? 'Count$YourLifeTotal' : null); // Fateful hour without its SVar: your life total
  const n = sv != null ? countExpr(s, sa, sv) : v === 'X' ? sa.x || 0 : v === 'CostCountersRemoved' ? sa.costCounters || 0 : v === 'OneEach' ? living(s).length : v === 'Chosen' ? chosenOf(s, sa).number ?? 0 : (() => { throw new Error(`Zahl nicht unterstützt: ${v}`); })();
  return neg ? -n : n;
}

const OPS = {
  Plus: (n, a) => n + a, Minus: (n, a) => n - a, NMinus: (n, a) => a - n, Times: (n, a) => n * a, Twice: n => 2 * n, Thrice: n => 3 * n,
  HalfUp: n => Math.ceil(n / 2), HalfDown: n => Math.floor(n / 2), ThirdUp: n => Math.ceil(n / 3), Abs: n => Math.abs(n), Mod: (n, a) => n % a, Pow: (n, a) => n ** a, DivideEvenlyDown: (n, a) => Math.floor(n / a), DivideEvenlyUp: (n, a) => Math.ceil(n / a), Negative: n => -n, LimitMax: (n, a) => Math.min(n, a), LimitMin: (n, a) => Math.max(n, a),
};
support(...Object.keys(OPS).map(o => `countop:${o}`));

function countExpr(s, sa, expr) {
  const [main, ...ops] = expr.split('/');
  let n = countBase(s, sa, main.trim());
  for (const op of ops) {
    const [name, ...rest] = op.split('.'), arg = rest.length ? rest.join('.') : null; // "Minus.Remembered$Valid Card.cmcGE4": the argument may hold dots (Hollow Marauder)
    if (!OPS[name]) throw new Error(`Rechenart nicht unterstützt: ${name}`);
    n = OPS[name](n, arg == null ? 0 : amount(s, sa, arg));
  }
  return n;
}

/** For a dies trigger, "its power" is the power it last had on the battlefield (603.10a). */
const lkiFirst = (s, sa, kind, r) => (kind === 'TriggeredCard' && sa.trig?.CardLKICopy?.[0] != null && s.lki[sa.trig.CardLKICopy[0]] ? sa.trig.CardLKICopy[0] : r);

/** Mana spent to cast it; with a Valid$ only the mana from such sources ("for each mana from a Treasure spent to cast it": manaFrom, game.js). */
const manaSpent = (s, sa, o, arg) => (arg.trim() ? (o.manaFrom || []).filter(id => valid(s, id, arg.trim(), sa)).length : Object.values(o.spent || {}).reduce((a, b) => a + b, 0));
const cardStat = (s, sa, refs, stat, arg = '') => {
  const o = refs.map(r => obj(s, r)).find(Boolean);
  if (!o) return 0;
  if (stat === 'ChromaSource') { const L = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' }[arg.replace(/^\./, '').trim()]; return refs.map(r => obj(s, r)).filter(Boolean).reduce((n, x) => n + (ch(s, x).cost || []).filter(y => !L || y.split('/').includes(L)).length, 0); } // "red mana symbols in the sacrificed creature's mana cost" (Fiery Bombardment)
  if (stat === 'ExcessDamageReceivedThisTurn') return thisTurn(s).excess?.[o.id] || 0;
  if (stat === 'AllTypes') { const c = view(s, o); return (c.supertypes || []).length + c.types.length + c.subtypes.length; } // "for each supertype, card type, and subtype it has" (Embiggen)
  if (stat === 'TotalValue') { const k = `${arg.trim()}:`; return view(s, o).keywords.filter(x => x.startsWith(k)).reduce((n, x) => n + (+x.slice(k.length) || 0), 0); } // "each point of bushido it has": all instances (Takeno, Goliath Hatchery)
  if (stat === 'NumTimesChoseMode') return (o.modes || []).length; // 700.2d: a mode chosen twice counts twice
  if (stat === 'CardNumNotedTypes') return (o.notedTypes || []).length; // Volo's Journal
  if (stat === 'Converge') return Object.keys(o.spent || {}).filter(c => c !== 'C').length; // "the number of colors of mana spent to cast that spell" (Magmablood Archaic)
  if (stat === 'CardCounters') { const k = arg.replace(/^\./, '').trim(); return k === 'ALL' ? Object.values(o.counters || {}).reduce((a, b) => a + b, 0) : o.counters?.[k] || 0; }
  if (stat === 'CastTotalManaSpent') return manaSpent(s, sa, o, arg); // "TriggeredCard$CastTotalManaSpent", "ReplacedCard$CastTotalManaSpent Artifact"
  if (stat === 'AttachedTo') return (o.attachments ?? Object.values(s.objs).filter(a => a.attachedTo === o.id).map(a => a.id)).filter(id => valid(s, id, arg.trim(), sa)).length; // "TriggeredCard$AttachedTo Aura.YouCtrl": the LKI keeps what was attached (Hateful Eidolon)
  if (stat === 'CommanderCastFromCommandZone') return s.cards[o.card]?.tax || 0; // 903.8: casts of that commander from the command zone (Study Hall)
  const c = view(s, o);
  // CardManaCostLKI: obj() already falls back to last known information
  return stat === 'CardPower' ? c.p ?? 0 : stat === 'CardToughness' ? c.t ?? 0 : stat === 'CardSumPT' ? (c.p ?? 0) + (c.t ?? 0) : stat === 'CardManaCost' || stat === 'CardManaCostLKI' ? c.cmc : stat === 'CardNumColors' ? c.colors.length : 0;
};

function countBase(s, sa, e) {
  if (/^(CastSA|Spawner)>/.test(e)) return countBase(s, e.startsWith('Spawner>') && sa.trig?.spawner ? { ...sa, trig: sa.trig.spawner } : sa, e.slice(e.indexOf('>') + 1)); // a delayed trigger reads the trigger that made it (Nine-Lives Familiar)
  if (e === 'TriggeredSpellAbility>TargetedObjects$Amount') { const o = obj(s, (sa.trig?.SpellAbility ?? sa.trig?.Card)?.[0] ?? sa.trig?.SpellAbility); return new Set(Object.values(o?.targets || {}).flat().map(String)).size; } // "a spell with one or more targets, draw that many cards" (Voracious Bibliophile)
  if (e.startsWith('PlayerCountDefinedRegistered.Other$')) e = `PlayerCountOpponents$${e.slice(35)}`; // the other players (Ludevic); shortcut: no teams, so they are the opponents
  if (e.startsWith('PlayerCountOther$')) e = `PlayerCountOpponents$${e.slice(17)}`; // "each other player" (Kaya, Spirits' Justice), as above
  const m = e.match(/^(\w+)\$(\w*)\s*(.*)$/);
  if (!m) { if (e.includes('$')) throw new Error(`Zahl nicht unterstützt: ${e}`); return amount(s, sa, e); }
  const [, kind, what, arg] = m;
  if (kind === 'ThisTargetedPlayer') return countBase(s, { ...sa, targetsFor: () => sa.targets?.[sa.cur] || [] }, `TargetedPlayer${e.slice(18)}`); // this node's own target (Rush of Dread)
  if (kind === 'Count' && /^Adamant(_\d+)?$/.test(what)) { // "Count$Adamant.White.1.0": at least N (3) mana of that color spent to cast it
    const [col, a, b] = arg.replace(/^\./, '').split('.'), need = +(what.split('_')[1] || 3), c = col === 'Colorless' ? 'C' : COLORS[col];
    return (obj(s, sa.src)?.spent?.[c] || 0) >= need ? +a : +b;
  }
  if (kind === 'Count' && what === 'ExactManaCostGraveyard') return new Set(s.players.flatMap(q => q.graveyard).filter(id => valid(s, id, arg.trim(), sa)).map(id => ch(s, s.objs[id]).cost).filter(Boolean).map(c => [...c].sort().join(''))).size; // "different mana costs among nonland cards in your graveyard" (Embodiment of Agonies): {1}{B} = {B}{1}, no mana cost doesn't count
  if (kind === 'Count' && what.startsWith('DifferentCounterKinds_')) return new Set(s.battlefield.filter(id => valid(s, id, what.slice(22) + arg, sa)).flatMap(id => Object.keys(s.objs[id].counters || {}).filter(k => s.objs[id].counters[k] > 0))).size; // "kinds of counters among …" (Blitzball Stadium)
  if (kind === 'Count' && what.startsWith('Presence_')) { // "if you revealed a Dragon card or controlled a Dragon as you cast this spell"
    const [a, b] = arg.replace(/^\./, '').split('.');
    // shortcut: "controlled a Dragon" is checked now, not as the spell was cast; differs only if that Dragon left in between
    const yes = obj(s, sa.src)?.optionalPaid || s.battlefield.some(id => s.objs[id].ctrl === sa.ctrl && ch(s, s.objs[id]).subtypes.includes(what.slice(9)));
    return amount(s, sa, yes ? a : b);
  }
  if (kind === 'Count') {
    const zs = /^Valid\w*$/.test(what) && arg.match(/^((?:,\w+)+)\s+(.*)$/); // "ValidGraveyard,Exile Instant.YouOwn": several zones together
    if (zs) return zoneCount(s, sa, [what.slice(5) || 'Battlefield', ...zs[1].split(',').filter(Boolean)].map(z => ZONES[z]), zs[2]);
    switch (what) {
      case 'Devotion': case 'DevotionDual': { // 700.5: mana symbols of the color(s) among the mana costs of permanents you control
        const cols = arg.replace(/^\./, '').split('.').map(w => (w === 'Chosen' ? chosenOf(s, sa).color : COLORS[w])).filter(Boolean);
        const faces = s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl).map(id => ch(s, s.objs[id]).face).filter(Boolean);
        return faces.flatMap(f => f.cost || []).filter(sym => sym.split('/').some(x => cols.includes(x))).length
          + (faces.some(f => f.statics?.some(st => st.Mode === 'Devotion')) // only then: a god's condition counts devotion on every static pass (Fuzz 130)
            ? activeStatics(s, 'Devotion').filter(({ st, sa: x }) => valid(s, playerRef(sa.ctrl), st.ValidPlayer || 'You', x)).length : 0); // 700.5a: "your devotion … is increased by one" (Altar of the Pantheon); shortcut: only your own permanents' statics, the one card that has it says "You"
      }
      case 'ManaPool': { const pool = s.players[sa.ctrl].pool, c = arg.replace(/^:/, ''); return c === 'All' ? Object.values(pool).reduce((a, b) => a + b, 0) : pool[COLORS[c[0].toUpperCase() + c.slice(1)]] || 0; } // shortcut: mana with spending restrictions isn't counted (Omnath: green mana)
      case 'HasNumChosenColors': { const [r] = defined(s, sa, arg.replace(/^\./, '')), o = r != null && obj(s, r), cs = chosenOf(s, sa).colors || [chosenOf(s, sa).color]; return o ? view(s, o).colors.filter(c => cs.includes(c)).length : 0; } // Tablet of the Guilds
      case 'xPaid': return sa.x || obj(s, sa.src)?.x || 0; // a trigger reads its source's X (Forge: the host card)
      case 'TriggerRememberAmount': case 'RememberedNumber': return sa.rememberedNumber ?? 0;
      case 'InOwnMainPhase': { const [a, b] = arg.split('.').filter(Boolean); return s.turn.active === sa.ctrl && /^main/.test(s.turn.step) ? +a : +b; } // "if it's your main phase" (Dose of Dawnglow)
      case 'IfCastInOwnMainPhase': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.mainPhase ? +a : +b; } // "Count$IfCastInOwnMainPhase.2.1"
      case 'ResolvedThisTurn': return thisTurn(s).resolved[`${sa.src}:${sa.ab}`] || 0;
      case 'YourCountersEnergy': return s.players[sa.ctrl].counters?.ENERGY || 0;
      case 'YourCountersExperience': case 'YourCountersRAD': return Object.entries(s.players[sa.ctrl].counters || {}).filter(([k]) => k.toUpperCase() === what.slice(12).toUpperCase()).reduce((n, [, v]) => n + v, 0); // "Experience" or "EXPERIENCE"
      case 'ThisTurnActivated_Activated': // shortcut: "Activated[.Equip|.Cycling|.Loyalty+Planeswalker][+YouCtrl][+inZoneGraveyard]" only, extend with more cards
        if (!/^\.?(Equip|Cycling|Loyalty\+Planeswalker)?(\+?YouCtrl)?(\+inZoneGraveyard)?$/.test(arg.trim())) throw new Error(`ThisTurnActivated ${arg} nicht unterstützt`);
        return thisTurn(s).activated.filter(a => (!/Equip/.test(arg) || a.equip) && (!/Cycling/.test(arg) || a.cycling) && (!/Loyalty/.test(arg) || a.loyalty) && (!/YouCtrl/.test(arg) || a.seat === sa.ctrl) && (!/inZoneGraveyard/.test(arg) || a.zone === 'graveyard')).length;
      case 'Valid': case 'ValidBattlefield': return zoneCount(s, sa, 'battlefield', arg); // ValidBattlefield,Graveyard: several zones (above)
      case 'LeftBattlefieldThisTurn': return (thisTurn(s).moved || []).filter(([id, from]) => from === 'battlefield' && valid(s, id, arg.trim() || 'Card', sa)).length; // "for each creature you controlled that left the battlefield this turn" (via LKI)
      case 'CountersRemovedThisTurn': { const [kind, v = 'Card'] = arg.trim().split(/\s+/); return (thisTurn(s).countersRemoved || []).filter(([r, k]) => k === kind.toUpperCase() && valid(s, r, v, sa)).reduce((n, x) => n + x[2], 0); } // "for each {E} you paid or lost this turn"; shortcut: energy lost without paying is not counted, upgrade with a card that needs it
      case 'ValidGraveyard': return zoneCount(s, sa, 'graveyard', arg);
      case 'NumInAllHands': return s.players.reduce((n, p) => n + p.hand.length, 0); // Multani, Maro-Sorcerer
      case 'UnlockedDoors': return s.battlefield.map(id => s.objs[id]).filter(o => o.ctrl === sa.ctrl && def(o.def)?.room).reduce((n, o) => n + (({ 0: 1, 1: 1, 2: 2 })[o.face] || 0), 0); // 709.5: unlocked doors of Rooms you control
      case 'DistinctUnlockedDoors': return new Set(s.battlefield.map(id => s.objs[id]).filter(o => o.ctrl === sa.ctrl && def(o.def)?.room).flatMap(o => (({ 0: [0], 1: [1], 2: [0, 1] })[o.face] || []).map(i => def(o.def).faces[i].name))).size; // 709.5: "different names among unlocked doors of Rooms you control" (Central Elevator)
      case 'CrewSize': return new Set(thisTurn(s).crewers?.[sa.src] || []).size; // "each creature that crewed it this turn" (Luxurious Locomotive)
      case 'LastStateBattlefield': case 'LastStateBattlefieldWithFallback': return zoneCount(s, sa, 'battlefield', arg);
      case 'LastStateGraveyard': case 'LastStateGraveyardWithFallback': return zoneCount(s, sa, 'graveyard', arg); // shortcut: like LastStateBattlefield, the graveyards now (Aether Burst) // shortcut: the battlefield now, not as the spell was cast; save a snapshot at casting when a card needs it
      case 'ValidHand': return zoneCount(s, sa, 'hand', arg);
      case 'ValidLibrary': return zoneCount(s, sa, 'library', arg);
      case 'ValidExile': return zoneCount(s, sa, 'exile', arg);
      case 'ValidStack': return zoneCount(s, sa, 'stack', arg);
      case 'ValidCommand': return zoneCount(s, sa, 'command', arg);
      case 'MostCardName': { // the size of the largest group of valid permanents with one name
        const n = {};
        for (const id of s.battlefield) if (valid(s, id, arg.trim(), sa)) { const k = view(s, s.objs[id]).name; n[k] = (n[k] || 0) + 1; }
        return Math.max(0, ...Object.values(n));
      }
      case 'MostProminentCreatureType': { // the most valid permanents sharing one creature type; changelings count for every type (702.73a)
        const n = {}; let any = 0;
        for (const id of s.battlefield) if (valid(s, id, arg.trim(), sa)) { const ts = creatureTypesOf(view(s, s.objs[id])); if (ts.includes('*')) any++; else for (const t of new Set(ts.filter(isCreatureType))) n[t] = (n[t] || 0) + 1; }
        return any + Math.max(0, ...Object.values(n));
      }
      case 'ValidAll': return ['battlefield', 'graveyard', 'hand', 'library', 'exile', 'stack', 'command'].reduce((n, z) => n + zoneCount(s, sa, z, arg), 0);
      case 'NumDamageThisTurn': { // how many sources dealt damage this turn: <source> <recipient> (Inferno Trap, Case of the Burning Masks)
        const [src, tgt = 'Any'] = arg.trim().split(/\s+/);
        return new Set((thisTurn(s).damage || []).filter(d => valid(s, d[0], src, sa) && (tgt === 'Any' || valid(s, d[1], tgt, sa))).map(d => String(d[0]))).size;
      }
      case 'NonCombatDamageThisTurn': { // "red sources you controlled dealt N noncombat damage this turn": <source> <target>
        const [src, tgt = 'Any'] = arg.trim().split(/\s+/);
        return (thisTurn(s).damage || []).filter(d => !d[2] && valid(s, d[0], src, sa) && (tgt === 'Any' || valid(s, d[1], tgt, sa))).reduce((n, d) => n + (d[3] || 0), 0);
      }
      case 'MaxOppDamageThisTurn': return Math.max(0, ...opponents(s, sa.ctrl).map(o => (thisTurn(s).damage || []).filter(d => d[1] === playerRef(o)).reduce((n, d) => n + (d[3] || 0), 0))); // the most damage one opponent was dealt
      case 'CardsInYourHand': case 'InYourHand': return s.players[sa.ctrl].hand.length;
      case 'YourLifeTotal': return s.players[sa.ctrl].life;
      case 'YouFlipThisTurn': return thisTurn(s).flips?.[sa.ctrl] || 0; // times you flipped coins this turn (Edgar, King of Figaro)
      case 'YourStartingLibrarySize': return s.players[sa.ctrl].startingDeck ?? s.players[sa.ctrl].library.length;
      case 'EnchantedControllerCreatures': { const at = obj(s, obj(s, sa.src)?.attachedTo), c = at && !isPlayerRef(at.id) ? at.ctrl : null; return c == null ? 0 : s.battlefield.filter(id => s.objs[id].ctrl === c && is(ch(s, s.objs[id]), 'Creature')).length; } // "creatures its controller controls"
      case 'CountersAddedThisTurn': { // "Count$CountersAddedThisTurn P1P1 You Card.Self": counters of a kind put by those players on those objects this turn
        const [kind, who, ...v] = arg.trim().split(' ');
        return (thisTurn(s).counters || []).filter(([id, k, , by]) => (kind === 'Any' || k === kind) && (who === 'Player' || (who === 'You' ? by === sa.ctrl : who === 'Opponent' && by !== sa.ctrl))
          && (!v.length || (obj(s, id) && valid(s, id, v.join(' '), sa)))).reduce((a, [, , n]) => a + n, 0);
      }
      case 'YouDescendedThisTurn': return descended(s, sa.ctrl);
      case 'OppGreatestLifeTotal': return Math.max(0, ...opponents(s, sa.ctrl).map(o => s.players[o].life)); // "an opponent with the most life"
      case 'TopOfLibraryCMC': { const top = s.players[sa.ctrl].library[0]; return top == null ? 0 : view(s, s.objs[top]).cmc; } // Counterbalance
      case 'SingleMaxDamageThisTurn': return Math.max(0, ...(thisTurn(s).damage || []).map(d => d[3])); // the largest single damage instance this turn (Forge; Impact Resonance)
      case 'ImprintedSize': return (obj(s, sa.src)?.imprinted || []).length; // Oblivious Bookworm
      case 'YouScryThisTurn': return thisTurn(s).scried?.[sa.ctrl] || 0;
      case 'YouSurveilThisTurn': return thisTurn(s).surveilled?.[sa.ctrl] || 0;
      case 'FinishedUpkeepsThisTurn': return STEPS.indexOf(s.turn.step) > STEPS.indexOf('upkeep') ? 1 : 0; // shortcut: extra upkeep steps count once, upgrade with a card that adds them
      case 'RememberedSize': return (sa.remembered || []).length + (sa.removedCounters || 0) + (sa.rememberedAmount ? 1 : 0); // Forge remembers each removed counter too (RememberRemoved$), and RememberAmount$'s number
      case 'DraftNotesHighest': return 0; // notes taken while drafting (Lurking Automaton, Garbage Fire): a game without a draft has none
      case 'ChosenNumber': return sa.chosenNumber ?? chosenOf(s, sa).number ?? 0;
      case 'ChosenSize': return (chosenOf(s, sa).cards || []).length; // "if they do" after an optional choice
      case 'YourStartingLife': return 40; // 903.7
      case 'YourSpeed': return s.players[sa.ctrl].speed || 0; // 702.179f
      case 'ColorsColorIdentity': return identity(s, sa.ctrl).length; // 903.4: your commanders' color identity
      case 'TotalCommanderCastFromCommandZone': return Object.values(s.cards).filter(c => c.commander && c.owner === sa.ctrl).reduce((n, c) => n + (c.tax || 0), 0); // 903.8: what the tax counts
      case 'CommittedCrimeThisTurn': { const [yes, no] = arg.replace(/^\./, '').split('.'); return amount(s, sa, thisTurn(s).crimes?.[sa.ctrl] ? yes : no); } // 700.13
      case 'Threshold': case 'Metalcraft': case 'Delirium': case 'Hellbent': case 'Revolt': case 'Void': case 'Bargain': case 'Bargained': case 'Blessing': case 'Emerged': case 'Landfall': case 'FatefulHour': { // "Count$Threshold.5.3": 5 with threshold, else 3
        const [yes, no] = arg.replace(/^\./, '').split('.');
        return amount(s, sa, NAMED[what === 'Bargained' ? 'Bargain' : what](s, sa) ? yes : no);
      }
      case 'UrzaLands': { // "Count$UrzaLands.3.1": 3 if you control an Urza's Mine, Power-Plant and Tower, else 1
        const [yes, no] = arg.replace(/^\./, '').split('.');
        const mine = s.battlefield.map(id => s.objs[id]).filter(o => o.ctrl === sa.ctrl).map(o => ch(s, o).subtypes).filter(t => t.includes("Urza's"));
        return amount(s, sa, ['Mine', 'Power-Plant', 'Tower'].every(w => mine.some(t => t.includes(w))) ? yes : no);
      }
      case 'Amount': return sa.lastAmount || 0;
      case 'Compare': { // "Count$Compare Y GE1.2.1": if Y >= 1 then 2 else 1
        const [x, rest] = arg.split(/\s+/), m = rest.match(/^(EQ|NE|LT|LE|GT|GE)([^.]+)\.([^.]+)\.(.+)$/);
        return CMP[m[1]](amount(s, sa, x), amount(s, sa, m[2])) ? amount(s, sa, m[3]) : amount(s, sa, m[4]);
      }
      case 'IsPrime': { // "Count$IsPrime Y.Z.0": if Y is a prime number then Z else 0 (Zimone, All-Questioning)
        const [x, a, b] = arg.trim().split('.'), n = amount(s, sa, x), prime = n > 1 && [...Array(Math.max(0, Math.floor(Math.sqrt(n)) - 1))].every((_, i) => n % (i + 2) !== 0);
        return amount(s, sa, prime ? a : b);
      }
      case 'YouCastThisGame': return s.players[sa.ctrl].spellsGame || 0;
      case 'YouFaceDilemmaThisTurn': return (thisTurn(s).dilemma || []).filter(x => x === sa.ctrl).length;
      case 'CardBasePower': { const o = obj(s, sa.src), c = o && (o.lki ? o : ch(s, o)); return c ? c.baseP ?? c.p ?? 0 : 0; } // "draw cards equal to its base power" (Curie)
      case 'CardPower': case 'CardToughness': case 'CardManaCost': case 'CardNumColors': return cardStat(s, sa, [sa.src], what);
      case 'TotalValue': return cardStat(s, sa, [sa.src], what, arg);
      case 'ManaColorsPaid': return Object.keys(obj(s, sa.src)?.spent || {}).filter(c => c !== 'C' && obj(s, sa.src).spent[c] > 0).length; // "for each color of mana spent to cast it" (Paragon of Modernity)
      case 'YouRollThisTurn': return thisTurn(s).dice?.[sa.ctrl] || 0; // dice rolled this turn (Space Family Goblinson; misc.js RollDice)
      case 'AbilityYouCtrl': { const mine = s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl && is(ch(s, s.objs[id]), 'Creature')).map(id => ch(s, s.objs[id])); return arg.trim().split(',').filter(k => mine.some(c => hasKw(c, k))).length; } // "abilities from among flying, … found among creatures you control" (Odric, Blood-Cursed) // CardNumColors: "for each of its colors"
      case 'CardNumAttacksThisTurn': return (thisTurn(s).attacked || []).filter(([id]) => id === sa.src).length; // times it attacked this turn (additional combats)
      case 'CardCounters': { const c = obj(s, sa.src)?.counters || {}, k = arg.replace(/^\./, '').trim(); return k === 'ALL' ? Object.values(c).reduce((a, b) => a + b, 0) : c[k] || 0; }
      case 'LifeYouGainedThisTurn': case 'LifeYourTeamGainedThisTurn': return s.players[sa.ctrl].gained || 0; // no teams in free-for-all (Regna)
      case 'RegeneratedThisTurn': return thisTurn(s).regenerated?.[sa.src] || 0; // "for each time it regenerated this turn" (Spiny Starfish)
      case 'LifeOppsLostThisTurn': return s.players.filter(p => p.seat !== sa.ctrl).reduce((n, p) => n + (p.lostLife || 0), 0);
      case 'LifeYouLostThisTurn': return s.players[sa.ctrl].lostLife || 0;
      case 'RingTemptedYou': return s.players[sa.ctrl].ring || 0;
      case 'YouDrewThisTurn': return s.players[sa.ctrl].drawn || 0;
      case 'BloodthirstAmount': return (thisTurn(s).damage || []).filter(d => isPlayerRef(d[1]) && seatOf(d[1]) !== sa.ctrl).reduce((n, d) => n + d[3], 0); // "the damage dealt to your opponents this turn" (Notorious Throng)
      case 'Converge': return Object.keys(obj(s, sa.src)?.spent || {}).filter(c => c !== 'C').length; // converge: colors of mana spent to cast it
      case 'CastTotalManaSpent': return obj(s, sa.src) ? manaSpent(s, sa, obj(s, sa.src), arg) : 0;
      case 'TriggeredPayingMana': { const m = sa.trig?.PayingMana || {}; return arg.split('.').filter(Boolean).reduce((n, c) => n + (m[c] || 0), 0); } // "for each {B} or {R} spent this way" (Balduvian Fallen)
      case 'TotalManaSpent': return manaSpent(s, sa, { manaFrom: sa.manaFrom, spent: sa.costMana }, arg); // to activate this ability (Mr. House, Forsworn Paladin)
      case 'EachSpentToCast': return obj(s, sa.src)?.spent?.[arg.replace(/^\./, '').trim()] || 0; // "for each {U} spent to cast it" (Bladecoil Serpent, Clay Champion)
      case 'Morbid': { const [a, b] = arg.split('.').filter(Boolean); return amount(s, sa, (thisTurn(s).moved || []).some(([id, from, to]) => from === 'battlefield' && to === 'graveyard' && valid(s, id, 'Creature', sa)) ? a : b); } // "Count$Morbid.1.0": a creature died this turn
      case 'Party': return party(s, sa.ctrl);
      case 'Night': { const [a, b] = arg.split('.').filter(Boolean); return s.dayNight === 'night' ? +a : +b; } // "Count$Night.2.0" (Wolf Strike)
      case 'Monarch': case 'Initiative': { const [a, b] = arg.split('.').filter(Boolean); return s.players[sa.ctrl][what.toLowerCase()] ? +a : +b; } // "Count$Monarch.1.0", "Count$Initiative.2.1" (Sarevok's Tome)
      case 'OptionalGenericCostPaid': { const [a, b] = arg.replace(/^\./, '').split('.'); return amount(s, sa, obj(s, sa.src)?.optionalPaid ? a : b); } // "Count$OptionalGenericCostPaid.4.2"
      case 'Foretold': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.alt === 'Foretell' ? +a : +b; } // "if this spell was foretold" (Haunting Voyage)
      case 'MaxCombatDamageThisTurn': { const per = {}; for (const [, t, c, n] of thisTurn(s).damage || []) if (c && isPlayerRef(t)) per[t] = (per[t] || 0) + n; return Math.max(0, ...Object.values(per)); } // "a player was dealt 6 or more combat damage this turn" (Blitzball)
      case 'NumCombatDamageThisTurn': { const [src = 'Card', tgt = 'Any'] = arg.trim().split(/\s+/); return new Set((thisTurn(s).damage || []).filter(([a, t, c, n]) => c && n > 0 && valid(s, a, src, sa) && (tgt === 'Any' || valid(s, t, tgt, sa))).map(([a]) => String(a))).size; } // "each creature you controlled that dealt combat damage to a player this turn" (Excess)
      case 'Escaped': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.escaped ? +a : +b; } // "Count$Escaped.12.6" (Polukranos, Unchained; 702.138c)
      case 'Freerunning': { const [yes, no] = arg.replace(/^\./, '').split('.'); return amount(s, sa, obj(s, sa.src)?.alt === 'Freerunning' ? yes : no); } // "Count$Freerunning.X.2" (Monastery Raid)
      case 'Kicked': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.kicked ? +a : +b; } // "Count$Kicked.2.1"
      case 'Teamwork': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.teamwork ? +a : +b; } // 702.194b: "if this spell was cast using teamwork"
      case 'AltCost': { const [a, b] = arg.split('.').filter(Boolean); return obj(s, sa.src)?.alt ? +a : +b; } // 118.9: an alternative cost was paid
      case 'FinishedEndOfTurnsThisTurn': return thisTurn(s).endsDone || 0;
      case 'SearchedLibrary': { const who = defined(s, sa, arg.replace(/^\./, '').trim() || 'You').filter(isPlayerRef).map(seatOf); return new Set((thisTurn(s).searched || []).filter(([p, o]) => p === o && who.includes(p)).map(([p]) => p)).size; } // "if an opponent searched their library this turn" (Archive Trap)
      case 'CommanderCastFromCommandZone': return sa.affected != null ? s.cards[obj(s, sa.affected)?.card]?.tax || 0 : s.players[sa.ctrl].commanders.reduce((n, c) => n + (s.cards[c]?.tax || 0), 0); // 903.8: casts from the command zone (of the spell a cost static affects: Myth Unbound)
      case 'TypesSharedWith': { // "for each card type they share with cards exiled with it" (Cemetery Prowler): the affected spell's card types found in the pool
        const [zone, v] = arg.trim().split(/\s+/), mine = ch(s, obj(s, sa.affected ?? sa.src)).types;
        const where = zone.replace(/^Valid/, '').toLowerCase(), ids = where === 'exile' ? s.exile : where === 'battlefield' || !where ? s.battlefield : s.players.flatMap(p => p[where] || []);
        const pool = ids.filter(id => valid(s, id, v, sa)).flatMap(id => ch(s, s.objs[id]).types);
        return ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'].filter(t => mine.includes(t) && pool.includes(t)).length;
      }
      case 'YourTurns': return s.players[sa.ctrl].turns || 0; // turns you have begun, this one included
      case 'PromisedGift': { const [a, b] = arg.split('.').filter(Boolean); return amount(s, sa, obj(s, sa.src)?.promised != null ? a : b); } // "Count$PromisedGift.1.0"
      case 'Madness': { const [a, b] = arg.split('.').filter(Boolean); return amount(s, sa, obj(s, sa.src)?.alt === 'Madness' ? a : b); } // "Count$Madness.X.2": 702.35c
      case 'Replicated': return obj(s, sa.src)?.replicated || 0; // 702.56a
      case 'Devoured': return obj(s, sa.src)?.devoured || 0; // 702.82b "for each creature it devoured"
      case 'Squad': return obj(s, sa.src)?.squad || 0; // 702.157a
      case 'Chroma': case 'ChromaInGrave': case 'ChromaSource': { // "the number of red mana symbols in the mana costs of permanents you control" (Chroma); hybrid symbols count
        const L = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' }[arg.replace(/^\./, '').trim()];
        const ids = what === 'ChromaSource' ? [sa.src] : what === 'ChromaInGrave' ? s.players[sa.ctrl].graveyard : s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl);
        return ids.map(id => obj(s, id)).filter(Boolean).reduce((n, o) => n + (ch(s, o).cost || []).filter(y => y.split('/').includes(L)).length, 0);
      }
      case 'TotalDamageReceivedThisTurn': return (thisTurn(s).damage || []).filter(d => String(d[1]) === String(sa.src)).reduce((n, d) => n + (d[3] || 0), 0); // "if 4 or more damage was dealt to it this turn" (Zubera)
      case 'ValidSelf': return obj(s, sa.src) && valid(s, sa.src, arg.trim(), sa) ? 1 : 0; // "if it had the greatest power" (Kraven)
      case 'TotalDamageDoneByThisTurn': return (thisTurn(s).damage || []).filter(d => String(d[0]) === String(sa.src)).reduce((n, d) => n + (d[3] || 0), 0); // "the damage dealt this way" (Brightflame)
      case 'TotalOppPoisonCounters': return opponents(s, sa.ctrl).reduce((n, o) => n + (s.players[o].poison || 0), 0);
      case 'TimesMutated': return (obj(s, sa.src)?.merged?.length || 1) - 1; // 702.140: one more component each time it mutates
      case 'TimesKicked': return [].concat(obj(s, sa.src)?.kicked || []).length; // 702.33c multikicker: once per payment
      case 'Domain': return new Set(s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl).flatMap(id => ch(s, s.objs[id]).subtypes) // 305.6
        .filter(t => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t))).size;
      case 'CreaturesAttackedThisTurn': return [...new Set((thisTurn(s).attacked || []).map(([id]) => id))].filter(id => obj(s, id) && valid(s, id, arg.trim(), sa)).length; // "Count$CreaturesAttackedThisTurn Hero.YouCtrl"
      case 'AttackersDeclared': return new Set((thisTurn(s).attacked || []).filter(([, seat]) => seat === sa.ctrl).map(([id]) => id)).size; // creatures you attacked with this turn
      case 'StormCount': return Math.max(0, (thisTurn(s).cast || []).length - 1); // 702.40a: spells cast before it this turn
      case 'LeftGraveyardThisTurn': return (thisTurn(s).moved || []).filter(([id, from]) => from === 'graveyard' && valid(s, id, arg.trim(), sa)).length; // "cards left your graveyard this turn"
      default: {
        const te = `${what}${arg}`.match(/^(This|Last)TurnEntered_([A-Za-z]+)(?:_from_([A-Za-z]+))?_(.+)$/); // "ThisTurnEntered_Graveyard_from_Battlefield_Creature.YouCtrl"
        const tc = `${what}${arg}`.match(/^ThisTurnCast_(.+)$/); // "ThisTurnCast_Instant.YouCtrl,Sorcery.YouCtrl": spells cast this turn (ids as cast, LKI)
        if (tc) { const [vx, fn] = tc[1].trim().split('$'), hit = (thisTurn(s).cast || []).filter(id => valid(s, id, vx, sa)); if (fn === 'CardTypes') return new Set(hit.map(id => obj(s, id)).filter(Boolean).flatMap(o => view(s, o).types)).size; /* "card types among spells you've cast this turn" (April O'Neil) */ return fn === 'GreatestCardManaCost' ? Math.max(0, ...hit.map(id => cardStat(s, sa, [id], 'CardManaCost'))) : fn ? hit.reduce((n, id) => n + cardStat(s, sa, [id], fn), 0) : hit.length; } // GreatestCardManaCost: Rootha // "…$CardManaCost": summed
        if (te) { // "…_Dalek$CardPower": the total power of those cards (Genesis of the Daleks); shortcut: read in the zone they went to, not as they last were on the battlefield, upgrade if a pumped creature's power matters
          const [vx, fn] = te[4].trim().split('$'), hit = ((te[1] === 'This' ? thisTurn(s).moved : s.turn.lastMoved) || []).filter(([id, from, to]) => to === ZONES[te[2]] && (!te[3] || from === ZONES[te[3]]) && valid(s, id, vx, sa)).map(([id]) => id);
          return fn ? hit.reduce((n, id) => n + cardStat(s, sa, [id], fn), 0) : hit.length;
        }
        if (/^wasCast/.test(what) && PROPS[what]) { const [a, b] = arg.split('.').filter(Boolean), o = obj(s, sa.src); return o && PROPS[what](s, o, null, sa) ? +a : +b; } // "if it was cast from your hand" (Myojin), "from a graveyard"
        throw new Error(`Count$${what} nicht unterstützt`);
      }
    }
  }
  if (kind === 'TargetedPlayer' && /^Valid(Graveyard|Hand|Library|Exile)$/.test(what)) return (sa.targetsFor?.() || []).filter(isPlayerRef).reduce((n, r) => n + zoneCount(s, { ...sa, ctrl: seatOf(r) }, ZONES[what.slice(5)], arg), 0); // "creature cards in target player's graveyard" (YouOwn: that player)
  if ((kind === 'TriggeredDefendingPlayer' || kind === 'TriggeredCardController') && /^Valid(Graveyard|Hand|Library|Exile)$/.test(what)) return defined(s, sa, kind).filter(isPlayerRef).reduce((n, r) => n + zoneCount(s, { ...sa, ctrl: seatOf(r) }, ZONES[what.slice(5)], arg), 0); // "each card they own in exile with a hit counter" (Ravenloft Adventurer): seen from that player
  if (kind === 'TargetedObjectsDistinct' && what === 'Amount') return new Set((sa.targetsFor?.() || Object.values(sa.targets || {}).flat()).map(String)).size; // "{1} less for each target" (Hinata, Dawn-Crowned)
  if (kind === 'TargetedObjectsDistinct' && what === 'Valid') return [...new Set((sa.targetsFor?.() || Object.values(sa.targets || {}).flat()).map(String))].filter(r => !isPlayerRef(r) && valid(s, +r, arg.trim(), sa)).length; // "for each creature it targets" (Battlefield Thaumaturge)
  if (kind === 'TargetedPlayer' && what === 'Valid') return (sa.targetsFor?.() || []).filter(isPlayerRef).reduce((n, r) => n + zoneCount(s, { ...sa, ctrl: seatOf(r) }, 'battlefield', arg), 0); // counted as that player ("creatures they control", Pact of the Serpent)
  if (kind === 'TargetedPlayer' && what === 'TotalCommanderCastFromCommandZone') return (sa.targetsFor?.() || []).filter(isPlayerRef).reduce((n, r) => n + amount(s, { ...sa, ctrl: seatOf(r) }, 'Count$TotalCommanderCastFromCommandZone'), 0); // Commander's Insight
  if (kind === 'PlayerCountOther' && what === 'HighestValid') return Math.max(0, ...living(s).filter(q => q !== sa.ctrl).map(q => zoneCount(s, { ...sa, ctrl: q }, 'battlefield', arg))); // "more creatures than each other player" (Advice from the Fae)
  if (kind === 'TargetedObjects' && what === 'Amount') return (sa.targetsFor?.() || []).length; // "for each target beyond the first" (Fireball)
  if (kind === 'ReplacedSource' && what === 'Valid') return defined(s, sa, kind).filter(r => obj(s, r) && valid(s, r, arg.trim(), sa)).length; // "whenever damage from a creature is prevented this way"
  if (kind === 'Crewed' && what === 'Valid') return [...new Set(thisTurn(s).crewers?.[sa.src] || [])].filter(id => obj(s, id) && valid(s, id, arg.trim(), sa)).length; // "if an Assassin crewed it this turn" (Adrestia)
  if (kind === 'AllTargeted' && what === 'Valid') return Object.values(sa.targets || {}).flat().filter(r => valid(s, r, arg.trim(), sa)).length; // all targets of the spell or ability (Wayta, Trainer Prodigy)
  if (kind === 'Targeted' && what === 'Valid') return (sa.targetsFor?.() || []).filter(r => valid(s, r, arg.trim(), sa)).length; // "Targeted$Valid Creature.powerLEY"
  if (kind === 'TargetedByTarget' && what === 'Valid') return [...new Set((sa.targetsFor?.() || []).flatMap(r => Object.values(s.objs[r]?.targets || {}).flat()))].filter(r => !isPlayerRef(r) && valid(s, r, arg.trim(), sa)).length; // what the targeted spell or ability targets (Not of This World)
  if (kind === 'AllTargeted' && what === 'CardManaCost') return Object.values(sa.targets || {}).flat().filter(r => !isPlayerRef(r)).reduce((n, r) => n + cardStat(s, sa, [r], what), 0); // "the total mana value of the targets" (Urgent Necropsy)
  if (kind === 'Targeted' || kind === 'SpellTargeted') return cardStat(s, sa, sa.targetsFor?.() || [], what, arg); // "SpellTargeted$CardManaCostLKI": the countered spell (Reject Imperfection)
  if (kind === 'ReplacedCard' || kind === 'ReplacedCardLKI') return cardStat(s, sa, defined(s, sa, kind), what, arg); // "if its mana value is 4 or less" (Thunderous Velocipede)
  if ((kind === 'TargetedPlayer' || kind === 'TargetedController') && what === 'Counters') { // "TargetedPlayer$Counters.Poison", "TargetedController$…": the targeted card's controller
    const k = arg.replace(/^\./, '').trim();
    return (kind === 'TargetedController' ? defined(s, sa, 'TargetedController') : sa.targetsFor?.() || []).filter(isPlayerRef).reduce((n, r) => n + ((k === 'Poison' ? s.players[seatOf(r)].poison : s.players[seatOf(r)].counters?.[k.toUpperCase()]) || 0), 0);
  }
  if (kind === 'TargetedPlayer' && (what === 'CardsInHand' || what === 'LifeTotal')) // "Add {R} for each card in target opponent's hand"
    return (sa.targetsFor?.() || []).filter(isPlayerRef).reduce((n, r) => n + (what === 'LifeTotal' ? s.players[seatOf(r)].life : s.players[seatOf(r)].hand.length), 0);
  const zoneOf = what.match(/^CardsIn(Hand|Library|Graveyard)$/); // "TargetedPlayer$CardsInLibrary", "TargetedController$CardsInGraveyard"
  if (zoneOf && (kind === 'TargetedPlayer' || kind === 'TargetedController'))
    return defined(s, sa, kind).filter(isPlayerRef).reduce((n, r) => n + s.players[seatOf(r)][zoneOf[1].toLowerCase()].length, 0);
  if (kind === 'TargetedPlayer' && what === 'CreaturesInPlay') return defined(s, sa, kind).filter(isPlayerRef).reduce((n, r) => n + s.battlefield.filter(id => s.objs[id].ctrl === seatOf(r) && is(ch(s, s.objs[id]), 'Creature')).length, 0);
  if (['Tapped', 'Imprinted', 'ExiledWith', 'Sacrificed', 'Exiled', 'ExiledCards', 'Convoked', 'Discarded', 'DiscardedCards', 'Emerged', 'Collected', 'Enchanted', 'Equipped', 'ChosenCard', 'Revealed', 'RevealedCards'].includes(kind) && (['Amount', 'Valid', 'CardCounters', 'TotalValue'].includes(what) || VALID_FNS.includes(what))) { // "Imprinted$CardManaCost": of all of them
    const refs = kind === 'Tapped' ? sa.tapped || obj(s, sa.src)?.tapped || [] : kind === 'Sacrificed' ? sa.sacrificed || [] : kind === 'Exiled' || kind === 'ExiledCards' ? sa.exiled || [] : kind === 'Discarded' || kind === 'DiscardedCards' ? sa.discarded || [] : kind === 'Emerged' ? obj(s, sa.src)?.emerged || [] : kind === 'Collected' ? sa.collected || [] : kind === 'Revealed' || kind === 'RevealedCards' ? sa.revealed || [] : defined(s, sa, kind);
    if (what === 'Amount') return refs.length;
    if (what === 'Valid') return refs.filter(r => obj(s, r) && valid(s, r, arg.trim(), sa)).length;
    if (what === 'Colors') return new Set(refs.map(r => obj(s, r)).filter(Boolean).flatMap(o => view(s, o).colors)).size; // "the number of colors among the exiled cards" (Sunbird Effigy)
    if (VALID_FNS.includes(what) && !/^Card(ManaCost|Power|Toughness)$/.test(what)) return listFn(s, refs, what); // "different mana values among the exiled cards" (Azor's Gateway)
    return refs.reduce((n, r) => n + cardStat(s, sa, [r], what, arg), 0);
  }
  if (kind === 'TriggerObjectsCards' && VALID_FNS.includes(what) && what !== 'CardPower') return listFn(s, sa.trig?.Cards || [], what); // "card types among those cards" (Polluted Cistern), "the greatest mana value among them" (Amzu)
  if (kind === 'TriggerObjectsCards' && what === 'CardPower') return (sa.trig?.Old || sa.trig?.Cards || []).reduce((n, r) => n + cardStat(s, sa, [r], what), 0); // total power, as they last existed (The Skullspore Nexus)
  if (kind === 'TriggerObjectsAttackers') { // "whenever you attack with one or more …": the attackers that matched
    const refs = sa.trig?.Attackers || [];
    if (what === 'Amount') return refs.length;
    if (what === 'Valid') return refs.filter(r => obj(s, r) && valid(s, r, arg.trim(), sa)).length;
    if (what === 'GreatestCardPower') return Math.max(0, ...refs.map(r => cardStat(s, sa, [r], 'CardPower')));
    if (what === 'CardPower') return refs.reduce((n, r) => n + cardStat(s, sa, [r], 'CardPower'), 0); // "their total power" (Witch-king, Sky Scourge)
  }
  if (kind === 'TriggerRemembered' && what === 'GreatestCardManaCost') return Math.max(0, ...(sa.remembered || []).map(r => obj(s, r)).filter(Boolean).map(o => view(s, o).cmc)); // "the highest mana value among the discarded cards" (Ill-Timed Explosion)
  if (kind === 'TriggerRemembered' && what === 'Valid') return (sa.remembered || []).filter(r => obj(s, r) && valid(s, r, arg.trim(), sa)).length; // "discard one or more nonland cards this way" (Seasoned Cryomancer)
  if (kind === 'TriggerRemembered' && what === 'Amount') return (sa.remembered || []).length; // "up to that many" (Swashbuckler Extraordinaire)
  if (kind === 'TriggerRemembered' && /^(Card(ManaCost|Power|Toughness|Counters)|CastTotalManaSpent)$/.test(what)) return cardStat(s, sa, sa.remembered || [], what, arg); // CardCounters.P1P1: "half that many +1/+1 counters" (Ochre Jelly) // a reflexive trigger's RememberObjects ("the discarded card's mana value")
  if (kind === 'TriggerCount') return sa.trig?.[what] ?? 0;
  if (kind === 'TriggerCountMax' && what === 'Result') return Math.max(0, ...(sa.trig?.Results || [])); // "if any of those results was 10 or higher" (Farideh)
  if (kind === 'TriggeredSpellAbility' && what === 'AmountManaProduced') return sa.trig?.AmountManaProduced ?? 0; // Tyvar the Bellicose
  if (kind === 'ReplaceCount' && what === 'DamageAmount') return sa.prevented ?? sa.replacing?.n ?? 0; // prevented: "deals that much damage" after a shield (Divine Deflection)
  if (kind === 'ReplaceCount' && what === 'CounterNum') return sa.replacingCounters?.n ?? 0;
  if (kind === 'ReplaceCount' && what === 'Ignore') return sa.replacingNumber?.ignore ?? 0; // dice to ignore (Barbarian Class)
  if (kind === 'ReplaceCount' && (what === 'Number' || what === 'Num')) return sa.replacingNumber?.n ?? sa.replacingDraw?.n ?? 0; // DrawCards: how many would be drawn (Quantum Riddler)
  if (kind === 'ReplaceCount' && (what === 'LifeGained' || (what === 'Amount' && sa.replacingLife))) return sa.replacingLife?.n ?? 0;
  if (kind === 'ReplaceCount' && what === 'Amount' && sa.replacingNumber) return sa.replacingNumber.n; // CopySpell: how many copies (Twinning Staff)
  if (kind === 'TargetedPlayer' && what === 'Amount') return (sa.targetsFor?.() || []).filter(isPlayerRef).length; // "TargetedPlayer$Amount/Minus…" (Hollow Marauder)
  if (PLAYER_NUMS[what] && PLAYER_REFS.includes(kind)) { // "TriggeredTarget$LifeLostThisTurn", "TargetedPlayer$DamageThisTurn": summed over those players
    const refs = (kind === 'TargetedPlayer' ? sa.targetsFor?.() || [] : defined(s, sa, kind)).filter(isPlayerRef);
    if (refs.length || kind !== 'TriggeredTarget') return refs.reduce((n, r) => n + PLAYER_NUMS[what](s.players[seatOf(r)], s), 0);
  }
  if (kind === 'CardTriggeredTarget') return cardStat(s, sa, triggered(s, sa, 'TriggeredTarget') || [], what, arg); // Overclocked Electromancer
  if (kind.startsWith('Triggered')) {
    const refs = triggered(s, sa, kind) || [];
    if (what === 'Counters' && refs.length && refs.every(isPlayerRef)) { const k = arg.replace(/^\./, '').trim(); return refs.reduce((n, r) => n + ((k === 'Poison' ? s.players[seatOf(r)].poison : s.players[seatOf(r)].counters?.[k.toUpperCase()]) || 0), 0); } // "TriggeredTarget$Counters.RAD" (Vexing Radgull)
    if (what === 'Valid' && refs.length && refs.every(isPlayerRef)) return refs.reduce((n, r) => n + zoneCount(s, { ...sa, ctrl: seatOf(r) }, 'battlefield', arg.trim()), 0); // "TriggeredTarget$Valid Land.YouCtrl": counted as that player
    if (what === 'Valid') return refs.filter(r => obj(s, r) && valid(s, r, arg.trim(), sa)).length; // "TriggeredCard$Valid Card.greatestPower"
    if (what === 'TotalDamageThisTurn') return [...new Set([...refs, ...(sa.trig?.[`${kind.slice(9)}LKICopy`] || [])].map(String))].reduce((n, r) => n + damageTo(s, r).filter(([src]) => !arg.trim() || valid(s, src, arg.trim(), sa)).reduce((m, d) => m + d[3], 0), 0); // "damage dealt to it this turn by sources they controlled" (Grothama: it has left, the damage was dealt to its last id); shortcut: who controls the source now
    if (what === 'CardsInHand') return refs.filter(isPlayerRef).reduce((n, r) => n + s.players[seatOf(r)].hand.length, 0);
    if (what === 'LifeTotal') return refs.filter(isPlayerRef).reduce((n, r) => n + s.players[seatOf(r)].life, 0);
    if (what === 'Amount' && refs.every(isPlayerRef)) return refs.length; // "TriggeredPlayersDefenders$Amount"
    return cardStat(s, sa, refs.map(r => lkiFirst(s, sa, kind, r)), what.replace(/LKI$/, ''), arg);
  }
  if (kind === 'ParentTargeted') return cardStat(s, sa, sa.parentTargets?.() || [], what, arg);
  if (kind === 'Sacrificed') return cardStat(s, sa, sa.sacrificed || [], what, arg); // arg: "CardCounters.CHARGE" (Shrine of Limitless Power) // sacrificed as a cost, read via LKI
  if (kind === 'Returned') return cardStat(s, sa, defined(s, sa, 'Returned'), what); // returned to hand as a cost (Scarlet Spider)
  if (kind === 'SVar') return amount(s, sa, what); // "SVar$X/Twice"
  const group = kind === 'PlayerCountHasLost' ? s.players.filter(p => p.lost).map(p => p.seat) : kind === 'PlayerCountPropertyYou' ? [sa.ctrl] : kind === 'PlayerCountOpponents' ? opponents(s, sa.ctrl) : kind === 'PlayerCountPlayers' ? living(s) : kind === 'PlayerCountRegisteredOpponents' ? s.players.filter(p => p.seat !== sa.ctrl).map(p => p.seat) // registered: also those who left
    : kind === 'PlayerCount' ? living(s) : kind === 'PlayerCountDefinedRegistered' ? s.players.map(p => p.seat)
    : kind.startsWith('PlayerCountDefined') && PLAYER_NUMS[what] ? defined(s, sa, kind.slice(18)).filter(isPlayerRef).map(seatOf) // "double its controller's life total" (Celestial Mantle)
    : /^PlayerCountProperty(with|has)/.test(kind) ? living(s).filter(q => playerMatch(s, q, sa, 'Player', [kind.slice(19)])) // "the number of players with at least one more land than you" (Oreskos Explorer)
    : PLAYER_GROUPS.includes(kind.slice(11)) && defined(s, sa, kind.slice(11)).filter(isPlayerRef).map(seatOf);
  if (group && what === 'Valid') return zoneCount(s, sa, 'battlefield', arg); // Pox: "Valid Creature.RememberedPlayerCtrl" (the filter names the players); shortcut: counted once, not per player, upgrade if a group of several needs it
  if (group && what === 'Amount') return group.length; // "PlayerCountRemembered$LifeLostThisTurn": summed over those players
  if (group && what === 'SVarAmount') return group.reduce((n, seat) => n + (sa.perPlayer?.[seat] || 0), 0); // StoreSVar AdditiveForEach (Plague of Vermin)
  if (group && PLAYER_NUMS[what]) return group.reduce((n, seat) => n + PLAYER_NUMS[what](s.players[seat], s), 0);
  if (group && what.startsWith('HasProperty')) return group.filter(seat => playerMatch(s, seat, sa, 'Player', [`${what.slice(11)}${/^[.+]/.test(arg) ? '' : ' '}${arg}`.trim()])).length; // Tymna; "…ThisTurnBy Zombie GE1" (Lost Monarch of Ifnir)
  if (group && what === 'Counters') { const k = arg.replace(/^\./, '').trim(), all = P => (P.poison || 0) + Object.values(P.counters || {}).reduce((a, b) => a + b, 0); return group.reduce((n, seat) => n + (k === 'ALL' ? all(s.players[seat]) : k === 'Poison' ? s.players[seat].poison || 0 : s.players[seat].counters?.[k.toUpperCase()] || 0), 0); } // Phyresis Outbreak; "Counters.ALL": every kind (Vault 12)
  if (kind === 'PlayerCountPropertyYou' && what === 'BeenDealtCombatDamageSinceLastTurn') return s.players[sa.ctrl].combatHit ? 1 : 0; // Invasion of Fiora
  if (kind === 'PlayerCountPropertyYou' && what === 'OpponentsAttackedThisCombat') return new Set(Object.values(s.combat?.attackers || {}).map(a => a.target).filter(t => isPlayerRef(t) && seatOf(t) !== sa.ctrl)).size; // shortcut: players only, not their planeswalkers or battles
  if (kind === 'PlayerCountPlayers' && what === 'AttackersDeclared') return new Set((thisTurn(s).attacked || []).map(([, seat]) => seat)).size; // players who attacked this turn
  if (kind === 'PlayerCountPlayers' && what === 'SacrificedThisTurn') return new Set((thisTurn(s).sacrificed || []).filter(([, id]) => valid(s, id, arg.trim() || 'Card', sa)).map(([seat]) => seat)).size; // Urza's Miter: "if you didn't sacrifice it"
  if (kind === 'PlayerCount' && what === 'SacrificedThisTurn') return (thisTurn(s).sacrificed || []).filter(([, id]) => valid(s, id, arg.trim() || 'Card', sa)).length; // by all players (The Balrog, Durin's Bane)
  if (kind === 'PlayerCountPropertyYou' && what === 'SacrificedThisTurn') return (thisTurn(s).sacrificed || []).filter(([seat, id]) => seat === sa.ctrl && valid(s, id, arg.trim() || 'Card', sa)).length; // "for each permanent you sacrificed this turn" (last known information)
  if (kind === 'PlayerCountPropertyYou' && what === 'RingTemptedYou') return s.players[sa.ctrl].ring || 0;
  if (kind === 'PlayerCountPropertyYou' && what.startsWith('HasProperty')) return valid(s, playerRef(sa.ctrl), `Player.${what.slice(11)}`, sa) ? 1 : 0; // "HasPropertyActive": 1 if you are
  if (kind === 'Number' && /^-?\d+(\.\d+)?(e\+\d+)?$/.test((what + arg).trim())) return +(what + arg).trim(); // "Number$0", "Number$-1" (StoreSVar: Transmute Artifact); a big stored one is written 1.2e+21 (Game of Chaos)
  if (kind === 'PlayerCountRegisteredOpponents' && what === 'HighestLifeLostThisTurn') return Math.max(0, ...s.players.filter(p => p.seat !== sa.ctrl).map(p => p.lostLife || 0)); // also those who left the game
  if (kind === 'DungeonsCompleted') { // 309.7: "the number of dungeons you've completed"
    const done = s.players[sa.ctrl].completed || [], named = arg.match(/named(.+)$/)?.[1].trim();
    if (what === 'Amount') return done.length;
    if (what === 'DifferentCardNames') return new Set(done).size;
    if (what === 'Valid' && named) return done.filter(k => def(k).faces[0].name === named).length;
  }
  if (kind === 'PlayerCountDefinedRegistered' && what === 'HighestLifeLostThisTurn') return Math.max(0, ...s.players.map(p => p.lostLife || 0)); // "if a player lost 4 or more life this turn" (Knight of the Ebon Legion)
  if (/^PlayerCount(Opponents|Players|Defined(?!Registered)\w+)$/.test(kind)) {
    const grp = kind === 'PlayerCountOpponents' ? opponents(s, sa.ctrl) : kind === 'PlayerCountPlayers' ? living(s) : defined(s, sa, kind.slice(18)).filter(isPlayerRef).map(seatOf); // "PlayerCountDefinedNonTriggeredTarget$HighestCardsInHand" (Battle Angels of Tyr)
    const lives = grp.map(seat => s.players[seat].life);
    const cond = what.match(/^Condition(EQ|NE|LT|LE|GT|GE)(\w+)$/); // "ConditionGE3 SpellsCastThisTurn": players whose number compares
    // "ConditionGE2 ThisTurnEntered_Battlefield_Land.YouCtrl" (Smuggler's Share): any Count$ seen from that player ("You" is that player)
    const per = seat => (PLAYER_NUMS[arg.trim()] ? playerNum(s, seat, arg.trim()) : amount(s, { ...sa, ctrl: seat }, `Count$${arg.trim()}`));
    if (cond) return grp.filter(seat => CMP[cond[1]](per(seat), amount(s, sa, cond[2]))).length;
    if (what === 'Amount') return lives.length;
    if (what === 'HasPropertyisMonarch') return s.players.filter(p => !p.lost && p.monarch).length;
    if (what.startsWith('HasProperty')) return grp.filter(seat => playerMatch(s, seat, sa, 'Player', [what.slice(11)])).length;
    if (what === 'LowestLifeTotal') return lives.length ? Math.min(...lives) : 0;
    if (what === 'TiedForHighestLife') return lives.filter(l => l === Math.max(...lives)).length; // "two or more players are tied for the highest life" (Celestial Convergence)
    const hands = grp.map(seat => s.players[seat].hand.length);
    if (what === 'HighestCardsInHand') return hands.length ? Math.max(...hands) : 0;
    const group = grp;
    if (what === 'HighestCardsInGraveyard') return Math.max(0, ...group.map(seat => s.players[seat].graveyard.length));
    if (what === 'HighestCounters') { const k = arg.replace(/^\./, ''); return Math.max(0, ...group.map(seat => (k === 'Poison' ? s.players[seat].poison : s.players[seat].counters?.[k.toUpperCase()]) || 0)); } // "HighestCounters.Poison"
    if (what === 'LowestCardsInHand') return hands.length ? Math.min(...hands) : 0;
    if (what === 'HighestLifeTotal') return lives.length ? Math.max(...lives) : 0;
    const pn = what.match(/^(Highest|Lowest)(\w+)$/); // "HighestCardsDrawn": any player number (PLAYER_NUMS)
    if (pn && PLAYER_NUMS[pn[2]]) { const ns = grp.map(seat => PLAYER_NUMS[pn[2]](s.players[seat], s)); return ns.length ? Math[pn[1] === 'Highest' ? 'max' : 'min'](...ns) : 0; }
    const hv = what.match(/^(Highest|Lowest)Valid(Graveyard|Hand|Library|)$/); // "HighestValid Land.YouCtrl": "You" is each player in turn
    if (hv) {
      const [, more = '', expr] = arg.trim().match(/^((?:,\w+)*)\s*(.*)$/), zs = [hv[2] || 'Battlefield', ...more.split(',').filter(Boolean)].map(z => z.toLowerCase()); // "HighestValidGraveyard,Library,Exile Card…"
      const ns = grp.map(seat => zs.reduce((n, z) => n + zoneCount(s, { ...sa, ctrl: seat }, z, expr), 0));
      return ns.length ? Math[hv[1] === 'Highest' ? 'max' : 'min'](...ns) : 0;
    }
  }
  if (kind === 'Remembered' && ['GreatestCardManaCost', 'GreatestCardPower', 'GreatestCardToughness'].includes(what)) { const cs = (sa.remembered || []).filter(r => !isPlayerRef(r)).map(r => obj(s, r)).filter(Boolean).map(o => (o.lki ? o : ch(s, o))); return Math.max(0, ...cs.map(c => (what === 'GreatestCardManaCost' ? c.cmc : what === 'GreatestCardPower' ? c.p ?? 0 : c.t ?? 0))); } // "the greatest mana value among the exiled cards"
  if (kind === 'Remembered' && VALID_FNS.includes(what) && !/^Card(ManaCost|Power|Toughness)$/.test(what)) return listFn(s, (sa.remembered || []).filter(r => !isPlayerRef(r)), what); // "different mana values among the revealed cards" (Atemsis)
  if ((kind === 'Remembered' || kind === 'RememberedLKI') && what === 'Valid') { // "Remembered$Valid Creature", "RememberedLKI$Valid Card.YouCtrl$CardToughness" (Danse Macabre)
    const [v, fn] = arg.trim().split('$'), hit = (sa.remembered || []).filter(r => !isPlayerRef(r) && obj(s, r) && valid(s, r, v, sa));
    return fn ? cardStat(s, sa, hit, fn) : hit.length;
  }
  if (kind === 'TriggerObjectsSpellAbilityTargets' && what === 'Valid') { // "that many": the targets of the spell that triggered it that match (Arcee)
    const sp = obj(s, sa.trig?.SpellAbility?.[0] ?? sa.trig?.Card?.[0]);
    return [...new Set(Object.values(sp?.targets || {}).flat())].filter(r => valid(s, r, arg.trim(), sa)).length;
  }
  if (kind === 'TriggerObjectsCurrentCastSpells' && what === 'Valid') { // the spells cast this turn up to the one that triggered (Thousand-Year Storm)
    const list = thisTurn(s).cast || [], k = list.indexOf(sa.trig?.Card?.[0]);
    return list.slice(0, k < 0 ? list.length : k + 1).filter(r => valid(s, r, arg.trim(), sa)).length;
  }
  if ((kind === 'Remembered' || kind === 'RememberedLKI') && /^Greatest(CardPower|CardToughness|CardManaCost)$/.test(what)) return Math.max(0, ...(sa.remembered || []).filter(r => !isPlayerRef(r)).map(r => cardStat(s, sa, [r], what.slice(8)))); // Shadowgrange Archfiend
  if (kind === 'Remembered' && what === 'SharesCardTypes') { const cs = (sa.remembered || []).map(r => obj(s, r)).filter(Boolean).map(o => view(s, o).types); return cs.filter((t, i) => cs.some((u, j) => j !== i && t.some(x => u.includes(x)))).length; } // "if two cards that share a card type are discarded this way" (Rowdy Crew)
  if ((kind === 'Remembered' || kind === 'RememberedLKI') && what === 'CardTypes') return new Set((sa.remembered || []).map(r => obj(s, r)).filter(Boolean).flatMap(o => view(s, o).types)).size; // "for each card type among them" (Kefka)
  // "their total power" (Angrath): summed, as Forge's handlePaid does; shortcut: other stats read the first remembered card, upgrade when a card sums mana values of several
  if ((kind === 'Remembered' || kind === 'RememberedLKI') && /^Card(Power|Toughness)$/.test(what)) return (sa.remembered || []).filter(r => !isPlayerRef(r)).reduce((n, r) => n + cardStat(s, sa, [r], what, arg), 0);
  if (kind === 'Remembered' || kind === 'RememberedLKI') return what === 'Amount' ? (sa.remembered || []).filter(r => !isPlayerRef(r)).length : cardStat(s, sa, sa.remembered || [], what, arg); // Forge: Amount counts cards
  throw new Error(`${kind}$ nicht unterstützt`);
}
/** 700.11: how many times a permanent card was put into that player's graveyard from anywhere this turn. */
const descended = (s, seat) => (thisTurn(s).moved || []).filter(([id, , to]) => {
  const o = to === 'graveyard' && obj(s, id);
  return o && o.owner === seat && o.card != null && (o.lki ? o : ch(s, o)).types.some(x => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(x));
}).length;
const PLAYER_NUMS = { StartingLife: p => p.startingLife ?? 40, NumPowerSurgeLands: (p, s) => (p.seat === s.turn.active ? s.turn.untappedLands ?? 0 : 0), LifeStartedThisTurnWith: p => p.lifeAtTurn ?? p.life, SpellsCastThisTurn: p => p.spells || 0, CardsDrawn: p => p.drawn || 0, LifeTotal: p => p.life, LifeLostThisTurn: p => p.lostLife || 0, LifeLostLastTurn: p => p.lostLastTurn || 0, DomainPlayer: (p, s) => new Set(s.battlefield.filter(id => s.objs[id].ctrl === p.seat).flatMap(id => ch(s, s.objs[id]).subtypes).filter(t => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t))).size, // 305.6, that player's lands (Allied Strategies)
  LifeGainedThisTurn: p => p.gained || 0,
  OpponentsAttackedThisTurn: (p, s) => new Set((thisTurn(s).attacked || []).filter(([, seat, d]) => seat === p.seat && d != null && d !== p.seat).map(([, , d]) => d)).size, // Militant Angel
  DamageToOppsThisTurn: (p, s) => (thisTurn(s).damage || []).filter(d => isPlayerRef(d[1]) && opponents(s, p.seat).includes(seatOf(d[1]))).reduce((n, d) => n + d[3], 0), // "unless one of their opponents was dealt damage this turn" (Antagonism, Bloodcrazed Goblin)
  LandsInGraveyard: (p, s) => p.graveyard.filter(id => is(ch(s, s.objs[id]), 'Land')).length, // Roiling Terrain
  SacrificedPermanentTypesThisTurn: (p, s) => new Set((thisTurn(s).sacrificed || []).filter(([seat]) => seat === p.seat).map(([, id]) => obj(s, id)).filter(Boolean).flatMap(o => view(s, o).types)).size, // as they last existed (Korvold, Gleeful Glutton)
  CardsDiscardedThisTurn: p => p.discards || 0, CardsInHand: p => p.hand.length, CardsInGraveyard: p => p.graveyard.length, CardsInLibrary: p => p.library.length, // "CardsDrawn": this turn (Forge's getNumDrawnThisTurn)
  LandsPlayed: (p, s) => (s.turn.active === p.seat ? p.landsPlayed || 0 : 0), // 305.2: this turn (land plays happen in your own turn)
  DamageThisTurn: (p, s) => damageTo(s, playerRef(p.seat)).reduce((n, d) => n + d[3], 0), NonCombatDamageDealtThisTurn: (p, s) => damageTo(s, playerRef(p.seat)).filter(d => !d[2]).reduce((n, d) => n + d[3], 0) };
const PLAYER_REFS = ['TriggeredCardController', 'TargetedController', 'TargetedPlayer', 'TriggeredTarget', 'TriggeredPlayer', 'TriggeredDefendingPlayer', 'TriggeredActivator', 'TriggeredAttackedTarget', 'ChosenPlayer', 'RememberedController', 'Opponent', 'Player'];
const PLAYER_GROUPS = ['RememberedPlayer', 'Remembered', 'Targeted', 'RememberedController', 'TargetedController', 'TriggeredPlayer', 'TriggeredAttackedTarget', 'RememberedOwner'];
support(...[...PLAYER_GROUPS, 'PropertyYou', 'Opponents', 'Players', 'RegisteredOpponents', 'DefinedRememberedOwner'].flatMap(g => ['Amount', ...Object.keys(PLAYER_NUMS)].map(w => `count:PlayerCount${g}.${w}`)), ...PLAYER_REFS.flatMap(k => Object.keys(PLAYER_NUMS).map(w => `count:${k}.${w}`)), ...PLAYER_DAMAGE.slice(0, 3).map(p => `count:PlayerCountRegisteredOpponents.HasProperty${p}`));
function playerNum(s, seat, what) {
  if (!PLAYER_NUMS[what]) throw new Error(`Spielerzahl ${what} nicht unterstützt`);
  return PLAYER_NUMS[what](s.players[seat], s);
}
support(...VALID_FNS.map(f => `count:Valid$${f}`), 'count:Sacrificed.CardPower', 'count:Sacrificed.CardToughness', 'count:Sacrificed.CardManaCost', 'count:Exiled.CardPower', 'count:Exiled.CardToughness', 'count:Exiled.CardManaCost', 'count:Exiled.Amount', 'count:Compare', ...['DamageAmount', 'LifeAmount', 'Amount', 'Result', 'ScryBottom', 'ScryNum'].map(w => `count:TriggerCount.${w}`),
  ...['CardPower', 'CardToughness', 'CardManaCost', 'CardManaCostLKI', 'CardNumColors'].flatMap(w => ['TriggeredCard', 'TriggeredAttacker', 'TriggeredSpellAbility', 'TriggeredSource', 'TriggeredBlocker'].map(k => `count:${k}.${w}`)),
  'count:TriggeredPlayer.CardsInHand', 'count:TriggeredTarget.LifeTotal', 'count:xPaid', 'count:TriggerRememberAmount', 'count:IfCastInOwnMainPhase', 'count:ResolvedThisTurn', 'count:YourCountersEnergy', 'count:YourCountersExperience', 'count:YourCountersRAD', 'count:ThisTurnActivated_Activated', 'count:SVar.X', 'count:SVar.Y',
  ...['Amount', 'LowestLifeTotal', 'HighestLifeTotal', 'TiedForHighestLife', 'HighestCardsInHand', 'LowestCardsInHand', 'HasPropertyisMonarch', ...PLAYER_DAMAGE.map(p => `HasProperty${p}`)].flatMap(w => [`count:PlayerCountOpponents.${w}`, `count:PlayerCountPlayers.${w}`]), 'valid:Equip', 'count:Valid', 'count:ValidGraveyard', 'count:ValidHand', 'count:ValidLibrary', 'count:ValidExile',
  'valid:dealtCombatDamageThisTurn', 'valid:EnchantedPlayerOwn', 'valid:EnchantedPlayerCtrl', 'valid:attackedBySourceThisTurn', 'valid:hasKeywordLandwalk:Island', 'kw:DeckLimit',
  ...Object.keys(PROPS).filter(k => k.startsWith('wasCast')).map(k => `count:${k}`), 'count:CardCounters', 'count:CrewSize', "valid:withDoctor's", 'count:Sacrificed.ChromaSource', 'defined:NonRememberedOwner', 'defined:TriggeredFighterLKICopy', 'valid:TriggeredCardController', 'valid:Defending', 'valid:attackedBySourceThisCombat', 'count:PlayerCountOpponents.HasPropertyDefending', 'valid:FlippedTails', 'count:Number.', 'valid:CanTransform', 'valid:Condition', 'static:CantBlockBy.ValidDefender', 'valid:OriginalHostRemembered', 'defined:Caster', 'kw:Storied', 'repl:Untap.EnduringStory', 'defined:CounterPutCards', 'valid:attackedYouCtrlTheirCurrentTurn', 'count:YouFaceDilemmaThisTurn', 'valid:CumulativeUpkeep', 'trig:Phase.APlayerHasMoreLifeThanEachOther', 'valid:hasKeywordCARDNAME', 'count:Remembered.ChromaSource', 'count:TriggeredSpellAbility.TargetedObjects', 'defined:NextOpponentToYourLeft', 'defined:NextPlayerToYourLeft', 'valid:wasDealtCombatDamageThisTurnBySourceTimes', 'defined:Battlefield', 'api:Nothing.Defined', 'static:MustAttack.AffectedZone', 'count:LastStateGraveyard', 'count:LastStateGraveyardWithFallback', 'valid:TriggeredDefendingPlayer', 'count:Night', 'count:PlayerCountOpponents.HasPropertywithMoreLandsThanYou', 'count:Exiled.Valid', 'count:TriggeredCardController.ValidGraveyard', 'count:PlayerCountOther.HighestValid', 'valid:withMoreLandsThanYou', 'valid:wasDealtDamageThisTurnBySource', 'valid:canProduceManaColor', 'count:ChosenCard.CardPower', 'count:TriggeredCard.Converge', 'count:NumInAllHands', 'count:UnlockedDoors', 'valid:NotDefinedOriginalHost', 'count:ReplacedSource.Valid', 'defined:ReplacedCardLKIController', 'count:PlayerCountRememberedController.HasPropertyOpponent', 'defined:Tapped', 'count:TargetedPlayer.TotalCommanderCastFromCommandZone', 'valid:sharesCreatureTypeWithAll', 'count:DistinctUnlockedDoors', 'count:Crewed.Valid', 'count:AllTargeted.Valid', 'count:TriggeredPlayersAttackedTarget.Amount', ...VALID_FNS.flatMap(fn => ['TriggerObjectsCards', 'ExiledWith', 'Imprinted', 'Exiled', 'Revealed', 'Sacrificed', 'Discarded', 'Tapped', 'Remembered'].map(k => `count:${k}.${fn}`)), 'count:TriggeredAttacker.CardCounters', 'count:TriggeredCard.TotalDamageThisTurn', 'count:TriggeredSpellAbility.AmountManaProduced', 'count:LastStateBattlefield', 'count:PlayerCount.SacrificedThisTurn', 'count:PlayerCountHasLost.Amount', 'valid:blockedValidThisTurn', 'count:EachSpentToCast', 'count:TypesSharedWith', 'valid:blockedByValidThisTurn', 'count:ThisTargetedPlayer.Valid', 'count:ThisTargetedPlayer.CardsInHand', 'count:ThisTargetedPlayer.LifeTotal', 'count:Targeted.CardNumColors', 'count:PlayerCountPlayers.HasPropertyLostLifeThisTurn', 'count:PlayerCountOpponents.HasPropertyLostLifeThisTurn', 'count:TargetedController.Counters', 'count:Targeted.CardSumPT', 'count:TriggeredCard.CardSumPT', 'count:TargetedPlayer.CreaturesInPlay', 'count:Tapped.CardPower', 'api:*.ConditionLifeTotal', 'api:*.ConditionLifeAmount', 'count:PlayerCountPlayers.Counters', 'count:FatefulHour', 'count:CardNumColors', 'count:Remembered.GreatestCardManaCost', 'count:Remembered.GreatestCardPower', 'count:Remembered.GreatestCardToughness', ...['Graveyard', 'Hand', 'Library', 'Exile'].map(z => `count:TargetedPlayer.Valid${z}`), 'count:LeftBattlefieldThisTurn', 'count:CountersRemovedThisTurn', 'count:PlayerCountOpponents.HighestCardsDrawn', 'count:PlayerCountRegisteredOpponents.HasPropertyLostLifeThisTurn', 'count:ValidBattlefield', 'count:PlayerCountRemembered.Valid', 'count:TimesMutated', 'count:TotalDamageDoneByThisTurn', 'count:Chroma', 'count:ChromaInGrave', 'count:ChromaSource', 'count:TotalDamageReceivedThisTurn', 'count:ValidSelf', 'count:PlayerCountPlayers.SacrificedThisTurn', 'trig:*.CheckOnTriggeredCard', 'count:TotalOppPoisonCounters', 'count:NumDamageThisTurn', 'valid:Mutate', 'count:TriggeredCard.AttachedTo', 'count:PlayerCountPropertyYou.SacrificedThisTurn', 'count:PlayerCountPropertyYou.OpponentsAttackedThisTurn', 'count:PlayerCountPropertyYou.OpponentsAttackedThisCombat', 'count:PlayerCountPlayers.AttackersDeclared', 'count:CommittedCrimeThisTurn', 'valid:committedCrimeThisTurn', 'count:CardNumAttacksThisTurn', 'count:UrzaLands', 'count:TriggeredCard.Valid', ...['Threshold', 'Metalcraft', 'Delirium', 'Hellbent', 'Revolt', 'Landfall', 'Void', 'Blessing'].map(w => `count:${w}`), 'count:YourStartingLife', 'count:YourSpeed', 'count:ColorsColorIdentity', 'count:TotalCommanderCastFromCommandZone', 'count:PlayerCountOpponents.HighestCardsInGraveyard', 'count:PlayerCountPlayers.HighestCardsInGraveyard', 'count:PlayerCountOpponents.HighestCounters', 'count:PlayerCountPlayers.HighestCounters', 'count:PlayerCountPropertyYou.HasPropertyBeenAttackedThisCombat', 'valid:BeenAttackedThisCombat', 'valid:IsRememberedOrController', 'count:PlayerCountOpponents.HasPropertyIsRememberedOrController', 'valid:YouDontOwn', 'valid:ManaAbility', 'valid:targetedBy', 'valid:Loyalty', 'valid:Exhaust', 'valid:Ninjutsu', 'valid:Outlast', 'valid:hasTapCost', 'valid:harnessed', 'valid:ManaSpent', 'valid:hasXCost', ...['CardManaCost', 'CardPower', 'CardToughness'].map(w => `count:RememberedLKI.${w}`), 'count:Devotion', 'count:DevotionDual', ...['TriggeredCard', 'Targeted', 'Remembered'].map(k => `count:${k}.CardCounters`), 'count:LifeYouGainedThisTurn', 'count:LifeOppsLostThisTurn', 'count:LifeYouLostThisTurn', 'valid:attackedThisTurn', 'trig:*.PlayerTurn', 'trig:*.OrderDuplicates', 'api:*.UnlessAI', 'valid:blockedBySourceLKI', 'trig:*.OpponentTurn', 'trig:*.NotPlayerTurn', 'static:*.PlayerTurn', 'static:*.OpponentTurn', 'static:*.TopCardOfLibraryIs', 'api:PermanentCreature', 'api:PermanentNoncreature', 'count:RingTemptedYou', 'count:YouDrewThisTurn', 'count:Converge', 'count:CastTotalManaSpent', 'count:TriggeredCard.CastTotalManaSpent', 'count:Squad', 'count:Targeted.Valid', 'count:TargetedByTarget.Valid', 'valid:EnchantedController', 'valid:named', 'valid:notnamed', 'count:PlayerCountPropertyYou.RingTemptedYou', 'count:Kicked', 'valid:descended', 'count:YouDescendedThisTurn', 'count:CountersAddedThisTurn', 'api:*.OrString', ...['Amount', 'Valid', 'GreatestCardPower'].map(w => `count:TriggerObjectsAttackers.${w}`), ...['CardManaCost', 'CardPower', 'CardToughness'].map(w => `count:TriggerRemembered.${w}`), 'count:OppGreatestLifeTotal', 'count:ManaPool', 'count:TriggeredDefendingPlayer.LifeTotal', 'count:OptionalGenericCostPaid', 'count:Presence_Dragon', 'count:Collected.Amount', 'count:wasCastFromExile', 'count:wasCastFromGraveyard', 'count:Valid$DifferentCardManaCost', ...['ALL', 'P1P1', 'P1P0', 'LORE', 'LOYALTY', 'SHIELD', 'TIME', 'CHARGE', 'DEVOTION', 'FELLOWSHIP', 'QUEST'].map(k => `count:Valid$CardCounters.${k}`), 'count:AltCost', 'count:TimesKicked', 'count:Madness', 'valid:OwnedBy', 'valid:greatestCMC', 'count:YourTurns', 'count:ValidStack', 'valid:Effect', 'count:ValidCommand', 'count:ValidAll', 'count:MostCardName', 'count:MostProminentCreatureType', ...['Imprinted', 'Self', 'ExiledWith', 'ValidGraveyard', 'Sacrificed'].map(d => `reflect:${d}`), 'count:MaxOppDamageThisTurn', 'count:Adamant', 'count:Adamant_1', 'valid:hasMoreLifeThanYou', 'valid:withMostLife', 'valid:life#cmp', 'count:CommanderCastFromCommandZone', 'count:PlayerCountPropertyYou.HasPropertyActive', 'valid:controls', 'valid:Allies', 'valid:ManaCost', 'count:TargetedPlayer.CardsInHand', 'count:TargetedObjects.Amount', 'count:TargetedPlayer.LifeTotal', 'count:TargetedPlayer.Counters', 'count:CreaturesAttackedThisTurn', ...['TriggeredAttacker', 'Targeted', 'Remembered', 'Source', 'Self', 'Equipped', 'Enchanted'].map(d => `valid:blocking${d}`), ...['Source', 'Self', 'Targeted', 'Remembered', 'TriggeredBlocker'].map(d => `valid:blockedBy${d}`), 'count:LastStateBattlefieldWithFallback', ...['Highest', 'Lowest'].flatMap(h => ['', 'Graveyard', 'Hand', 'Library'].flatMap(z => [`count:PlayerCountOpponents.${h}Valid${z}`, `count:PlayerCountPlayers.${h}Valid${z}`])), 'count:ThisTurnCast', 'count:StormCount', ...['Hand', 'Library', 'Graveyard'].flatMap(z => [`count:TargetedPlayer.CardsIn${z}`, `count:TargetedController.CardsIn${z}`]), ...['Imprinted', 'ExiledWith', 'Sacrificed', 'Convoked', 'Discarded'].flatMap(k => ['Amount', 'Valid', 'CardManaCost', 'CardPower', 'CardToughness'].map(w => `count:${k}.${w}`)), 'count:PlayerCountRegisteredOpponents.HighestLifeLostThisTurn', 'count:PlayerCountDefinedRegistered.HighestLifeLostThisTurn', 'count:DungeonsCompleted.Amount', 'count:DungeonsCompleted.DifferentCardNames', 'count:DungeonsCompleted.Valid', 'valid:hasInitiative', 'kw:Dungeon', 'valid:HasCardsInHand', 'valid:HasCardsInGraveyard', 'valid:HasCardsInCommand', 'valid:HasCardsInExile', ...['Hand_Card_GE2', 'Hand_Card_GE4', 'Hand_Card_GTY', 'Hand_Card_LE1', 'Hand_Card_LE5', 'Graveyard_Card_GE7', 'Graveyard_Instant'].flatMap(w => ['Opponents', 'Players'].map(k => `count:PlayerCount${k}.HasPropertyHasCardsIn${w}`)), ...['SpellsCastThisTurn', 'CardsDrawn', 'LifeTotal', 'CardsDiscardedThisTurn'].flatMap(n => [`count:PlayerCountOpponents.Condition.${n}`, `count:PlayerCountPlayers.Condition.${n}`]),
  'count:CardsInYourHand', 'count:LeftGraveyardThisTurn', 'trig:LifeGained.FirstTime', 'count:ChosenNumber', 'count:ChosenSize', 'count:InYourHand', 'count:YourLifeTotal', 'count:RememberedSize', 'count:CardPower', 'count:CardToughness', 'count:CardManaCost',
  ...['CardPower', 'CardToughness', 'CardManaCost'].flatMap(w => [`count:Targeted.${w}`, `count:ParentTargeted.${w}`, `count:Remembered.${w}`]), 'count:Remembered.Amount', 'count:Remembered.Valid', 'count:RememberedLKI.Valid', 'count:NonCombatDamageThisTurn', 'count:Domain', 'count:AttackersDeclared', 'count:ThisTurnEntered', 'count:LastTurnEntered', 'count:Morbid', 'count:Party', 'valid:DamagedBy', 'valid:DamagedBySpider', ...PLAYER_DAMAGE.map(p => `valid:${p}`), 'valid:OppNonTriggeredTarget');
support(...['greatestPower', 'leastPower', 'leastToughness'].flatMap(x => ['', 'You', 'Remembered', 'Targeted', 'Opponent', 'TriggeredPlayer', 'TriggeredDefendingPlayer', 'CardController'].map(d => `valid:${x}${d && `ControlledBy${d}`}`)));
support(...['Targeted', 'TriggeredAttacker', 'TriggeredAttackers', 'TriggeredCard', 'TriggeredTarget', 'Remembered', 'Imprinted', 'ParentTarget'].map(d => `valid:NotDefined${d}`), 'valid:XCost#cmp', 'valid:TriggeredNewCard', 'valid:sharesCreatureTypeWith', 'valid:sharesAllCardTypesWithOther', 'valid:sharesControllerWith', 'valid:sharesCardTypeWith', 'valid:sharesPermanentTypeWith', 'valid:hasAbility', 'valid:Blood', 'valid:sharesColorWith', 'valid:SharesColorWith', 'valid:sameName', 'valid:TargetedCard', 'valid:Targeted', 'valid:Remembered', 'valid:Triggered', ...['TriggeredAttacker', 'TriggeredCard', 'TriggeredBlocker', 'TriggeredTarget', 'TriggeredDefender'].map(d => `valid:${d}`), 'valid:counters', 'valid:Type', 'valid:Color', 'valid:nonType', 'cmc#cmp', 'power#cmp', 'toughness#cmp', 'valid:cmc#cmp', 'valid:MostProminentColor', 'valid:totalPT', 'valid:SharesCMCWith', 'valid:numColors#cmp', 'valid:numTypes#cmp', 'count:PlayerCountPropertyYou.HasPropertyMaxSpeed', 'count:PlayerCountPropertyYou.BeenDealtCombatDamageSinceLastTurn', ...['TriggeredTarget', 'TriggeredCard', 'TriggeredSpellAbility'].map(d => `defined:Spawner>${d}`), 'valid:EquippedByValid', 'valid:powerNOTbasePower', 'valid:CardOwner', 'valid:Nonland', 'count:CardBasePower', 'count:YouCastThisGame', 'valid:withMadness', 'valid:countersReceivedThisTurn', 'valid:IsCorrupted', 'count:PlayerCountOpponents.HasPropertyIsCorrupted', 'valid:power#cmp', 'valid:toughness#cmp', 'valid:basePower#cmp', 'valid:baseToughness#cmp',
  ...Object.keys(PROPS).filter(p => PROPS[p]).map(p => `valid:${p}`), 'valid:ThisTurnEntered', 'valid:ThisTurnEnteredFrom', 'defined:Imprinted', 'defined:ExiledWith', 'defined:AttachedBy',
  ...['', 'All', 'Graveyard', 'Hand', 'Library', 'Exile', 'Stack'].map(z => `defined:Valid${z}`), ...Array.from({ length: 21 }, (_, n) => `count:Number.${n}`), ...['Active', 'IsRemembered', 'TriggeredTarget', 'Chosen', 'EnchantedBy', 'isMonarch', 'IsPoisoned', 'TargetedPlayerOwn'].map(p => `valid:${p}`), 'count:Monarch');

// --- conditions ----------------------------------------------------------------------------------------------------
export const ZONES = { Battlefield: 'battlefield', Graveyard: 'graveyard', Hand: 'hand', Library: 'library', Exile: 'exile', Stack: 'stack', Command: 'command' };
const zoneIds = (s, zone) => (zone === 'battlefield' ? s.battlefield : zone === 'stack' ? s.stack : zone === 'exile' ? s.exile : zone === 'command' ? s.command : s.players.flatMap(p => p[zone]));
/** Number of objects in a Forge zone matching a Valid expression. */
export const present = (s, sa, expr, zone = 'Battlefield', who = null) => readOnly(s, () => zoneIds(s, ZONES[zone] || 'battlefield').filter(id => (who == null || (s.objs[id].ctrl ?? s.objs[id].owner) === who) && valid(s, id, expr, sa)).length); // who: PresentPlayer$ You
const NAMED = { // Forge Condition$ words (ability words)
  Evolve: (s, sa) => (sa.trig?.Card || []).some(id => valid(s, id, 'Card.evolves', sa)), // "if that creature's power is greater than this creature's power …" (702.100a wording, Evolving Adaptive)
  PlayerTurn: (s, sa) => s.turn.active === sa.ctrl,
  Surge: (s, sa) => obj(s, sa.src)?.alt === 'Surge' || !!obj(s, sa.src)?.surged, // 702.117b "if its surge cost was paid"
  NotPlayerTurn: (s, sa) => s.turn.active !== sa.ctrl,
  Night: s => s.dayNight === 'night', Day: s => s.dayNight === 'day', // 732.1 (Moonrager's Slash)
  Metalcraft: (s, sa) => present(s, sa, 'Artifact.YouCtrl') >= 3, // 702.? ability word: three or more artifacts
  Threshold: (s, sa) => s.players[sa.ctrl].graveyard.length >= 7,
  EnduringStory: (s, sa) => !!s.players[sa.ctrl].enduringStory, // 702.195b
  Hellbent: (s, sa) => s.players[sa.ctrl].hand.length === 0,
  FatefulHour: (s, sa) => s.players[sa.ctrl].life <= 5, // "if you have 5 or less life"
  Kicked: (s, sa) => !!obj(s, sa.src)?.kicked, // 702.33d
  OptionalCost: (s, sa) => !!obj(s, sa.src)?.optionalPaid, // "if this spell's additional cost was paid" (Mode$ OptionalCost)
  Emerged: (s, sa) => !!obj(s, sa.src)?.emerged, // 702.119a: "if its emerge cost was paid"
  Bargain: (s, sa) => !!obj(s, sa.src)?.bargained, // 702.166b
  Foretold: (s, sa) => obj(s, sa.src)?.alt === 'Foretell', // "if this spell was foretold" (Poison the Cup; 702.143)
  FatefulHour: (s, sa) => s.players[sa.ctrl].life <= 5, // the ability word: "as long as you have 5 or less life"
  ExtraTurn: s => s.turn.base != null, // game.js: base is the turn's regular player while extra turns run (500.7)
  Monarch: (s, sa) => !!s.players[sa.ctrl].monarch, // "as long as you're the monarch" (724)
  Delirium: (s, sa) => new Set(s.players[sa.ctrl].graveyard.flatMap(id => ch(s, s.objs[id]).types)).size >= 4,
  Revolt: (s, sa) => (thisTurn(s).leftCtrl || []).includes(sa.ctrl), // a permanent you controlled left the battlefield this turn
  Landfall: (s, sa) => (thisTurn(s).landfall || []).includes(sa.ctrl), // zones.js
  Blessing: (s, sa) => !!s.players[sa.ctrl].blessing, // 702.131: "if you have the city's blessing"
  MaxSpeed: (s, sa) => s.players[sa.ctrl].speed === 4, // 702.178a, 702.179e
  Void: s => !!(thisTurn(s).leftNonland || thisTurn(s).warped), // a nonland permanent left the battlefield or a spell was warped this turn
};
const FLAGS = ['Metalcraft', 'Threshold', 'Hellbent', 'Delirium', 'Revolt', 'Blessing']; // "Metalcraft$ True" on a trigger or static
/**
 * Forge conditions of an ability (Condition…$), a trigger or a static (CheckSVar$, IsPresent$, Condition$): all must hold.
 * Unknown named conditions throw (the part is then reported as not automated).
 */
/** The "only if …" parts of an ability or spell (Forge restrictions): checked when casting or activating, not on resolution. */
export function restriction(p) {
  return { IsPresent: p.IsPresent, PresentCompare: p.PresentCompare, PresentZone: p.PresentZone, CheckSVar: p.CheckSVar, SVarCompare: p.SVarCompare, Condition: p.Activation, OpponentTurn: p.OpponentTurn }; // "Activation$ Threshold", "cast only during an opponent's turn"
}
export function conditionsHold(s, sa, p) {
  if (p.Adamant && p.Mode) { const sp = obj(s, sa.src)?.spent || {}; if (!(p.Adamant === 'Any' ? 'WUBRG'.split('') : [COLORS[p.Adamant]]).some(c => (sp[c] || 0) >= 3)) return false; } // 207.2c Adamant: "if at least three mana of the same color was spent to cast it" (Clockwork Servant)
  if (p.ClassLevel != null && (obj(s, sa.src)?.classLevel || 1) < +p.ClassLevel) return false; // 717.2a, 717.2d: level 1 without one
  if (p.ConditionActivationLimit && !compare(s, sa, obj(s, sa.src)?.turnAb?.[sa.ab] || 0, p.ConditionActivationLimit)) return false; // "if this ability has been activated four or more times this turn" (Dragon Whelp)
  if (p.Station != null && (obj(s, sa.src)?.counters?.CHARGE || 0) < +p.Station) return false; // 722.2a: "N+": N or more charge counters
  if (p.DayTime && (s.dayNight ?? 'neither') !== p.DayTime.toLowerCase()) return false; // 732.1: "if it's neither day nor night"
  if (p.EnduringStory != null && !!s.players[sa.ctrl]?.enduringStory !== (p.EnduringStory === 'True')) return false; // "unless you have an enduring story" (Bombur, 702.195b)
  if (p.APlayerHasMoreLifeThanEachOther === 'True') { const l = living(s).map(x => s.players[x].life), top = Math.max(...l); if (l.filter(x => x === top).length !== 1) return false; } // Ghazbán Ogre
  if (p.ConditionPlayerTurn === 'True' && s.turn.active !== sa.ctrl) return false; // "if it's your turn"
  if (p.ConditionOpponentTurn === 'True' && s.turn.active === sa.ctrl) return false; // "if it's an opponent's turn" (Fevered Visions)
  if ((p.PlayerTurn === 'True' || p.PlayerTurn === 'You') && p.Mode && s.turn.active !== sa.ctrl) return false; // a trigger or static: "during your turn"
  if ((p.OpponentTurn === 'True' || (p.NotPlayerTurn === 'True' && p.Mode)) && s.turn.active === sa.ctrl) return false; // "during an opponent's turn"; a trigger's "if it's not your turn" (Lighthouse Chronologist)
  if (p.TopCardOfLibraryIs && !(s.players[sa.ctrl]?.library.length && valid(s, s.players[sa.ctrl].library[0], p.TopCardOfLibraryIs, sa))) return false; // "as long as the top card of your library is a creature card"
  if (p.ConditionPhases && !inPhases(s.turn.step, p.ConditionPhases)) return false; // "if it's your main phase"
  if (p.Phases && p.Mode === 'Continuous' && !inPhases(s.turn.step, p.Phases)) return false; // "during your end step" (Zurgo)
  if (p.Phase && p.Mode && p.Mode !== 'Phase' && p.Mode !== 'UntapAll' && !inPhases(s.turn.step, p.Phase)) return false; // a trigger only during these steps (Phase, UntapAll: the event's step)
  if (p.ConditionPlayerDefined && !defined(s, sa, p.ConditionPlayerContains ?? 'You').every(r => defined(s, sa, p.ConditionPlayerDefined).includes(r))) return false; // "if you win the bidding" (Mages' Contest)
  if (p.CheckDefinedPlayer && !compare(s, sa, defined(s, sa, p.CheckDefinedPlayer).length, p.DefinedPlayerCompare ?? 'GE1')) return false; // "if you're the monarch"
  if (p.CheckOnTriggeredCard && sa.trig) { // "if 4 or more damage was dealt to it this turn": the SVar counted with the triggered card as its source
    const [x, cmp] = p.CheckOnTriggeredCard.split(' '), card = (sa.trig.CardLKICopy || sa.trig.Card || [])[0], at = { ...sa, src: card, ctrl: obj(s, card)?.ctrl ?? sa.ctrl };
    if (card == null || !compare(s, at, amount(s, at, x), cmp)) return false;
  }
  for (const [k, want] of [['ConditionManaSpent', true], ['ManaSpent', true], ['ConditionManaNotSpent', false], ['ManaNotSpent', false]]) { // "if {R}{G} was spent to cast this spell" (Mythos), "unless {W} was spent to cast it" (Court Hussar)
    if (!p[k] || /\$/.test(p[k])) continue;
    const spent = obj(s, sa.src)?.spent || {};
    if (p[k].trim().split(/\s+/).every(c => (spent[c] || 0) > 0) !== want) return false;
  }
  const chk = p.ConditionCheckSVar ?? p.CheckSVar;
  if (chk != null && !compare(s, sa, amount(s, sa, chk), p.ConditionSVarCompare ?? p.SVarCompare ?? 'GE1') && !(p.OrOtherConditionSVarCompare && compare(s, sa, amount(s, sa, chk), p.OrOtherConditionSVarCompare))) return false; // "if X is 1 … if X is 4 or more, do all" (Multiple Choice)
  for (const k of ['Second', 'Third', 'Fourth']) if (p[`Check${k}SVar`] != null && !compare(s, sa, amount(s, sa, p[`Check${k}SVar`]), p[`${k}SVarCompare`] ?? 'GE1')) return false; // "… and you control a Plains"
  const lt = p.LifeTotal ?? p.ConditionLifeTotal; // "if an opponent has more life than you" (Timely Reinforcements)
  if (lt && !compare(s, sa, s.players[defined(s, sa, lt).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl].life, (p.LifeTotal ? p.LifeAmount : p.ConditionLifeAmount) ?? 'GE1')) return false; // GainLife's own LifeAmount$ is its amount // "if you have 40 or more life"
  const pres = p.ConditionPresent ?? p.IsPresent ?? p.ConditionNotPresent;
  if (pres != null) {
    const n = (p.ConditionDefined ?? p.PresentDefined) ? defined(s, sa, p.ConditionDefined ?? p.PresentDefined).filter(r => valid(s, r, pres, sa)).length : present(s, sa, pres, p.ConditionZone ?? p.PresentZone, p.PresentPlayer === 'You' ? sa.ctrl : null);
    if (!compare(s, sa, n, p.ConditionCompare ?? p.PresentCompare ?? (p.ConditionNotPresent != null ? 'EQ0' : 'GE1'))) return false;
  }
  if (p.IsPresent2 != null && !compare(s, sa, present(s, sa, p.IsPresent2, p.PresentZone2, p.PresentPlayer2 === 'You' ? sa.ctrl : null), p.PresentCompare2 ?? 'GE1')) return false; // a second "if you control …"
  if (p.ConditionPresent2 != null && !compare(s, sa, present(s, sa, p.ConditionPresent2, p.ConditionZone2, null), p.ConditionCompare2 ?? 'GE1')) return false; // "… and if it's saddled" (Switchgrass Grazer)
  if (p.ConditionOptionalPaid != null && !!obj(s, sa.src)?.optionalPaid !== (p.ConditionOptionalPaid === 'True')) return false;
  for (const k of FLAGS) if (p[k] === 'True' && !NAMED[k](s, sa)) return false;
  if (p.Condition && !(p.Condition === 'OptionalCost' && p.ConditionOptionalPaid != null)) { // ConditionOptionalPaid$ False: "if it wasn't paid" (checked above)
    if (!NAMED[p.Condition]) throw new Error(`Bedingung ${p.Condition} nicht unterstützt`);
    if (!NAMED[p.Condition](s, sa)) return false;
  }
  return true;
}
const CONDS = ['ConditionPlayerDefined', 'ConditionPlayerContains', 'ConditionManaSpent', 'ConditionManaNotSpent', 'ConditionOpponentTurn', 'ConditionOptionalPaid', 'ConditionNotPresent', 'ConditionCheckSVar', 'ConditionSVarCompare', 'ConditionPresent', 'ConditionPresent2', 'ConditionCompare', 'ConditionZone', 'ConditionDefined', 'ConditionPlayerTurn', 'ConditionPhases', 'OrOtherConditionSVarCompare'];
support(...['trig', 'static', 'api'].flatMap(k => ['CheckSecondSVar', 'SecondSVarCompare', 'CheckThirdSVar', 'ThirdSVarCompare', 'CheckFourthSVar', 'FourthSVarCompare'].map(p => `${k}:*.${p}`)));
support(...['trig', 'static', 'api'].flatMap(k => [`${k}:*.PresentPlayer`, `${k}:*.PresentPlayer2`]), 'api:*.PresentDefined'); // PresentDefined$: whose presence IsPresent$ checks (conditionsHold)
support('valid:ChosenMode#', 'count:TriggerObjectsCurrentCastSpells.Valid', 'valid:OpponentOf', 'valid:NonChosenPlayer', 'trig:*.ActiveZones', 'trig:*.LifeTotal', 'trig:*.LifeAmount', 'static:*.LifeTotal', 'static:*.LifeAmount', 'count:RememberedNumber', 'trig:*.CheckDefinedPlayer', 'trig:*.DefinedPlayerCompare', 'defined:TriggeredCardLKIController', 'defined:TriggeredCards', 'valid:TriggeredCards', 'trig:*.Phase', ...CONDS.map(c => `api:*.${c}`), 'api:*.Condition', 'trig:*.Condition', 'static:*.Condition', ...['CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentDefined', 'IsPresent2', 'PresentCompare2', 'PresentZone2'].flatMap(c => [`trig:*.${c}`, `static:*.${c}`]),
  ...Object.keys(NAMED).map(n => `cond:${n}`), ...FLAGS.flatMap(f => [`trig:*.${f}`, `static:*.${f}`, `repl:*.${f}`]));
