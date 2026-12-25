// Effects of many kinds: Animate (layers 4–7), Effect (a continuous effect object with static abilities, 611.2),
// GainControl (layer 2), choices (GenericChoice, ChooseNumber, TwoPiles), counters (PutCounterAll, Proliferate 701.34),
// Investigate (701.36), LosesGame, RevealHand, TapOrUntap.
import { effect, affectedObjects, affectedPlayers, allValid, atEOT, lasting, execute, nodes, paramsOf, hooks, runtime, chooseTargets, treeOf, targetOptions } from '../ability.js';
import { amount, valid, defined, CMP, hasSubtype, chosenOf, ZONES, conditionsHold } from '../eval.js';
import { svarParams } from '../parse.js';
import { key } from '../../../engine/deck.js';
import { createTokens, addCounters, removeCounters, addPoison, playerRef, isPlayerRef, seatOf, dealDamages, becomeMonarch, setDayTime, untap, tap, venture, takeInitiative, cantTransform } from '../../ops.js';
import { ask, Illegal, BadAnswer } from '../../ask.js';
import { ch, is, hasKw, log, newObj, opponents, living, apnap, nextSeat, seatInDirection, STEPS, thisTurn } from '../../state.js';
import { leave } from '../../sba.js';
import { phaseOut, phaseInObj, removeFromCombat, move, vanish, current, obj, hooks as zoneHooks } from '../../zones.js';
import { enterAttacking, enterBlocking, attackTargets, defenderOf } from '../../combat.js';
import { modOf, tapSick, playerStatics, endEffects, activeStatics, readOnly } from '../../statics.js';
import { def, creatureTypes, landTypes, planeswalkerTypes, faceDownKey, replaceWord, scriptOf } from '../../db.js';
import { int } from '../../rng.js';
import { support } from '../registry.js';

// --- Animate ------------------------------------------------------------------------------------------------------
const ANIMATE = ['Power', 'Toughness', 'Types', 'Colors', 'OverwriteColors', 'Keywords', 'RemoveKeywords', 'RemoveAllAbilities', 'OverwriteTypes',
  'RemoveCardTypes', 'RemoveCreatureTypes', 'RemoveLandTypes', 'RemoveTypes', 'RemoveEnchantmentTypes', 'RemoveThisAbility', 'RevertCost', 'CantHaveKeyword', 'LeaveBattlefield', 'Duration', 'Triggers', 'Abilities', 'AtEOT', 'AddAllCreatureTypes', 'Replacements', 'staticAbilities', 'Name', 'HiddenKeywords'];
/** Animate params -> layer modification (Power/Toughness set the base, 7b). */
function animateMod(s, sa, p) {
  return modOf(s, sa, {
    SetPower: p.Power, SetToughness: p.Toughness, AddType: p.Types, AddKeyword: p.Keywords, AddHiddenKeyword: p.HiddenKeywords, RemoveKeyword: p.RemoveKeywords, CantHaveKeyword: p.CantHaveKeyword,
    RemoveAllAbilities: p.RemoveAllAbilities, RemoveCardTypes: p.OverwriteTypes === 'True' ? 'True' : p.RemoveCardTypes, RemoveCreatureTypes: p.RemoveCreatureTypes, RemoveLandTypes: p.RemoveLandTypes, RemoveType: p.RemoveTypes,
    [p.OverwriteColors === 'True' ? 'SetColor' : 'AddColor']: p.Colors, AddTrigger: p.Triggers?.replace(/\s*,\s*/g, ' & '), AddReplacementEffect: p.Replacements?.replace(/\s*,\s*/g, ' & '),
    AddAbility: p.Abilities?.replace(/\s*,\s*/g, ' & '), AddAllCreatureTypes: p.AddAllCreatureTypes, SetName: p.Name, RemoveEnchantmentTypes: p.RemoveEnchantmentTypes,
    RemoveAbility: p.RemoveThisAbility === 'True' ? sa.ab : undefined,
  });
}
function animate(s, sa, p, ids) {
  ids = ids.filter(id => s.objs[id]?.zone === 'battlefield' || (p.Duration === 'Permanent' && (s.objs[id]?.zone === 'stack' || (p.Triggers && s.objs[id]?.zone === 'exile')))); // a permanent spell: lasts on the permanent (game.js resolveTop); an exiled card gains a trigger until it leaves (Alaundo the Seer)
  if (ids.length) s.effects.push({ ts: s.ts++, ids, mod: animateMod(s, sa, p), ...lasting(s, sa, p.Duration), ...(p.RevertCost && { revert: { cost: p.RevertCost, seat: sa.ctrl, src: sa.src } }), ...(p.staticAbilities && { addStatic: p.staticAbilities.split(/\s*[&,]\s*/).map(n => sa.svars[n]).filter(Boolean) }) }); // 611.2c: the set is locked in; addStatic: read in computeStatics
  if (p.LeaveBattlefield === 'Exile') for (const id of ids) s.objs[id].exileOnLeave = true; // "exile it if it would leave the battlefield" (Whip of Erebos)
  atEOT(s, sa, p.AtEOT, ids);
}
effect('EndOfTurn', ['Defined', 'AtEOT'], (s, sa, p) => atEOT(s, sa, p.AtEOT, defined(s, sa, p.Defined ?? 'Self').filter(r => !isPlayerRef(r)))); // "sacrifice it at the beginning of the next end step" (Slave of Bolas, Dragon Whelp)
effect('Animate', ['Defined', 'RememberAnimated', 'Optional', 'OptionQuestion', ...ANIMATE], (s, sa, p) => {
  const ids = affectedObjects(s, sa, p, 'Self');
  if (p.Optional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: (p.OptionQuestion || 'Ausführen?').replace('TARGETS', ids.map(id => ch(s, s.objs[id]).name).join(', ')), default: true })) return; // The Irencrag
  animate(s, sa, p, ids);
  if (p.RememberObjects) for (const id of ids) if (s.objs[id]) (s.objs[id].remembered ||= []).push(...defined(s, sa, p.RememberObjects)); // Forge AnimateEffect: the animated card remembers them (Magar: the card it was)
  if (p.RememberAnimated) sa.remembered.push(...ids.filter(id => s.objs[id]?.zone === 'battlefield')); }); // Rise and Shine
effect('AnimateAll', ['ValidCards', 'Defined', ...ANIMATE], (s, sa, p) => animate(s, sa, p, allValid(s, sa, p)));

// --- Effect: an object in the command zone that carries static abilities (Forge "Effect") ----------------------------
// ForgetOnMoved$: an object that moves is a new object (400.7), so remembered ids are forgotten by themselves; Name$/Stackable$: display only; Affected$/AffectedZone$: stray, Forge's Effect ignores them (Wiccan)
effect('Effect', ['Affected', 'AffectedZone', 'Execute', 'AtEOT', 'Unique', 'RememberLKI', 'StaticAbilities', 'ReplacementEffects', 'Triggers', 'Abilities', 'OneOff', 'Duration', 'ExileOnMoved', 'RememberObjects', 'ForgetOnMoved', 'Name', 'Stackable', 'ForgetOnCast', 'SetChosenNumber', 'ForgetCounter', 'EffectOwner', 'ImprintOnHost', 'ImprintCards', 'Defined', 'ForgetOnPhasedIn'], (s, sa, p) => { // ForgetOnPhasedIn$: shortcut: kept, enough when the object only phases in through this effect (Oubliette) // Defined$: names what the effect is about (Vines: Targeted); RememberObjects$ carries it, nothing else to do
  const list = k => (p[k] || '').split(',').map(x => svarParams(sa.svars[x.trim()])).filter(Boolean);
  const statics = list('StaticAbilities'), replacements = list('ReplacementEffects'), triggers = list('Triggers'); // statics.js, replace.js, triggers.js find these on the effect
  const now = r => (isPlayerRef(r) ? r : current(s, r)); // "Self" after a cost exiled it (Emrakul, the Exigent Doom): the card where it is now
  const remembered = [...(p.RememberObjects ? defined(s, sa, p.RememberObjects).map(now) : []), ...(p.RememberLKI ? defined(s, sa, p.RememberLKI) : [])], imprinted = p.ImprintCards ? defined(s, sa, p.ImprintCards).filter(r => !isPlayerRef(r)).map(now) : undefined; // the effect's own "Imprinted"
  const owners = p.EffectOwner ? defined(s, sa, p.EffectOwner).filter(isPlayerRef).map(seatOf) : [sa.ctrl]; // "each opponent gets an emblem": one effect per player, who controls it
  const next = sa.nextTurnOf != null && !p.Duration; // only during that player's next turn: active on their turns, ends with the next one
  for (const seat of owners) {
    if (p.Unique === 'True' && s.command.some(id => s.objs[id].effect && s.objs[id].owner === seat && s.objs[id].effectName === p.Name)) continue; // one note per player (Gollum, Obsessed Stalker)
    const o = newObj(s, { card: null, def: sa.def, face: sa.faceIndex, owner: seat, ctrl: seat, zone: 'command', effect: true, statics: next ? statics.map(st => ({ ...st, PlayerTurn: 'True' })) : statics, replacements, triggers, remembered, ...(imprinted && { imprinted: [...imprinted] }), // shortcut: next: also during the current turn if it is theirs
      ...(sa.extraSvars && { svars: { ...sa.extraSvars } }), // a granted ability's svars (Martyrdom's "{0}: …"): its replacements and triggers need them
      ...(p.OneOff === 'True' && { oneOff: true }), ...(p.Abilities && { abilities: p.Abilities.split(',').map(x => x.trim()).filter(k => sa.svars[k]) }), // activated in the command zone (game.js activatedAbilities); shortcut: read from the card's svars, so not from a granted ability's
      ...(next ? { until: `eot:${seat}`, ...(s.turn.active === seat && { skip: s.turn.n }) } : lasting(s, sa, p.Duration)), host: sa.src, ...(p.Name && { effectName: p.Name }), ...(s.objs[sa.src]?.stored && { stored: { ...s.objs[sa.src].stored } }), // values the spell noted (StoreSVar: Divine Deflection's X)
      exileOnMoved: p.ExileOnMoved ? remembered : null, ...(p.ExileOnMoved && { exileOnMovedFrom: p.ExileOnMoved.split(',').map(z => z.trim().toLowerCase()) }), ...(p.ForgetOnCast && { forgetOnCast: p.ForgetOnCast }), ...(p.ForgetCounter && { forgetCounter: p.ForgetCounter }),
      chosen: { ...chosenOf(s, sa), ...(p.SetChosenNumber && { number: amount(s, sa, p.SetChosenNumber) }) } }); // the host's choices ("creatures of that color"); "X is its power as this ability resolves"
    s.command.push(o.id);
    if (p.ImprintOnHost && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(o.id); // the host can end it later ("until you exile another card with it")
  }
  if (p.AtEOT && s.objs[sa.src]?.zone === 'battlefield') atEOT(s, sa, p.AtEOT, [sa.src]); // "exile it at the beginning of the next end step" (Dark Maze)
});

effect('Detain', ['Defined'], (s, sa, p) => { // 701.35a: until your next turn, they can't attack or block and their activated abilities can't be activated
  const ids = (p.Defined ? defined(s, sa, p.Defined) : sa.targets[sa.cur] || []).filter(id => s.objs[id]?.zone === 'battlefield');
  if (!ids.length) return;
  const st = svarParams('Mode$ CantAttack,CantBlock,CantBeActivated | ValidCard$ Card.IsRemembered | Description$ Festgehalten');
  const o = newObj(s, { card: null, def: sa.def, face: sa.faceIndex, owner: sa.ctrl, ctrl: sa.ctrl, zone: 'command', effect: true, statics: [st], replacements: [], triggers: [], remembered: ids,
    ...lasting(s, sa, 'UntilYourNextTurn'), host: sa.src });
  s.command.push(o.id);
});

// --- The Ring tempts you (701.54) -------------------------------------------------------------------------------
effect('Venture', ['Defined', 'Dungeon'], (s, sa, p) => { for (const seat of affectedPlayers(s, sa, p, 'You')) venture(s, seat, p.Dungeon === 'Undercity'); }); // 701.49; Undercity: 701.49d
effect('TakeInitiative', ['Defined'], (s, sa, p) => { for (const seat of affectedPlayers(s, sa, p, 'You')) takeInitiative(s, seat); }); // 727

effect('RingTemptsYou', [], (s, sa) => {
  const seat = sa.ctrl, pl = s.players[seat];
  if (!pl.ring) { // 701.54c: the emblem first
    const f = def('@the-ring').faces[0], o = newObj(s, { card: null, def: '@the-ring', face: 0, owner: seat, ctrl: seat, zone: 'command', effect: true, until: null, statics: f.statics, triggers: f.triggers });
    s.command.push(o.id);
  }
  pl.ring = (pl.ring || 0) + 1;
  const mine = s.battlefield.filter(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).types.includes('Creature'));
  const [bearer = null] = mine.length ? ask(s, { seat, kind: 'choose', prompt: 'Der Ring führt dich in Versuchung: Ringträger wählen', options: mine, min: 1, max: 1,
    default: [mine.includes(pl.ringBearer) ? pl.ringBearer : mine[0]] }) : [];
  pl.ringBearer = bearer; // 701.54a. shortcut: kept if another player gains control and gives it back; IsRingbearer checks the controller
  log(s, `Der Ring führt ${pl.name} in Versuchung (${pl.ring}×)${bearer != null ? `: Ringträger ${ch(s, s.objs[bearer]).name}` : ''}`);
  s.events.push({ type: 'RingTemptsYou', player: seat, card: bearer });
});

// --- GainControl (layer 2; shortcut: applied by changing ctrl directly, undone by the recorded effect) -----------------
effect('GainControl', ['Defined', 'NewController', 'LoseControl', 'Untap', 'AddKWs', 'AllValid', 'RememberControlled', 'Choices', 'Chooser'], (s, sa, p) => {
  const to = p.NewController ? defined(s, sa, p.NewController).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl;
  const opts = p.Choices ? s.battlefield.filter(x => valid(s, x, p.Choices, sa)) : null; // "gain control of a creature that player controls" (Seize the Spotlight)
  const chooser = p.Chooser ? defined(s, sa, p.Chooser).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl; // "an opponent … of their choice" (Infernal Denizen)
  const chosen = opts ? (opts.length > 1 ? ask(s, { seat: chooser, kind: 'choose', prompt: 'Kontrolle übernehmen über', options: opts, min: 1, max: 1, default: [opts[0]] }) : opts) : null;
  for (const id of chosen ?? (p.AllValid ? s.battlefield.filter(x => valid(s, x, p.AllValid, sa)) : affectedObjects(s, sa, p))) {
    gainControl(s, sa, p, id, to);
    if (p.RememberControlled && s.objs[id]?.ctrl === to) sa.remembered.push(id); // "those creatures" (control changes keep the object, 400.7 doesn't apply)
  }
});

// 701.12a/b: exchange control of two permanents: all or nothing (one left: nothing), nothing if one player controls both
effect('ExchangeControl', ['Defined', 'CantFizzle', 'RememberExchanged'], (s, sa, p) => {
  const os = [...(p.Defined ? defined(s, sa, p.Defined).filter(r => !isPlayerRef(r)) : []), ...(p.ValidTgts ? sa.targets[sa.cur] || [] : [])].map(id => s.objs[id]).filter(o => o?.zone === 'battlefield');
  if (os.length !== 2 || os[0].ctrl === os[1].ctrl) return;
  const [a, b] = os, ca = a.ctrl;
  gainControl(s, sa, {}, a.id, b.ctrl); gainControl(s, sa, {}, b.id, ca);
  if (p.RememberExchanged) sa.remembered.push(a.id, b.id); // "if you do"
});

// "choose any number of creatures target player controls, then the same number another target player controls; they exchange control of those creatures" (Cultural Exchange)
effect('ExchangeControlVariant', ['Zone', 'Type'], (s, sa, p) => {
  const [a, b] = (sa.targets[sa.cur] || []).filter(isPlayerRef).map(seatOf);
  if (a == null || b == null || a === b) return;
  const of = q => s.battlefield.filter(id => s.objs[id].ctrl === q && valid(s, id, p.Type || 'Creature', sa));
  const pa = of(a), pb = of(b), max = Math.min(pa.length, pb.length);
  const xa = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Kreaturen von ${s.players[a].name} für den Tausch`, options: pa, min: 0, max, default: pa.slice(0, max) });
  const xb = xa.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Ebenso viele Kreaturen von ${s.players[b].name} (${xa.length})`, options: pb, min: xa.length, max: xa.length, default: pb.slice(0, xa.length) }) : [];
  for (const id of xa) gainControl(s, sa, {}, id, b);
  for (const id of xb) gainControl(s, sa, {}, id, a);
});

// "Each player gains control of all creatures they own" (Homeward Path)
effect('GainControlVariant', ['AllValid', 'ChangeController'], (s, sa, p) => {
  const all = s.battlefield.filter(x => valid(s, x, p.AllValid || 'Card', sa)), dir = chosenOf(s, sa).direction || 'Left';
  const back = seat => seatInDirection(s, seat, dir === 'Left' ? 'Right' : 'Left'); // the player whose next player in that direction is seat
  if (p.ChangeController === 'CardOwner') for (const id of all) gainControl(s, sa, {}, id, s.objs[id].owner);
  else if (p.ChangeController === 'NextPlayerInChosenDirection') { // Aminatou: each player gains control of what the next player controls
    for (const [id, to] of all.map(id => [id, back(s.objs[id].ctrl)])) gainControl(s, sa, {}, id, to);
  } else if (p.ChangeController === 'ChooseNextPlayerInChosenDirection') { // Order of Succession: starting with you, each chooses one of the next player's creatures
    const picks = [];
    for (let seat = sa.ctrl, k = 0; k < living(s).length; k++, seat = seatInDirection(s, seat, dir)) {
      const next = seatInDirection(s, seat, dir), opts = all.filter(id => s.objs[id].ctrl === next);
      if (next !== seat && opts.length) picks.push([ask(s, { seat, kind: 'choose', prompt: `Kreatur von ${s.players[next].name} wählen`, options: opts, min: 1, max: 1, default: [opts[0]] })[0], seat]);
    }
    for (const [id, to] of picks) gainControl(s, sa, {}, id, to);
  } else if (p.ChangeController === 'Random') { // Scrambleverse: a player at random for each permanent, then all at once
    const alive = living(s), to = all.map(id => [id, alive[int(s, alive.length)]]);
    for (const [id, seat] of to) gainControl(s, sa, {}, id, seat);
  } else throw new Error(`ChangeController ${p.ChangeController} nicht unterstützt`);
});
support('changecontroller:Random', 'changecontroller:CardOwner', 'changecontroller:NextPlayerInChosenDirection', 'changecontroller:ChooseNextPlayerInChosenDirection');

export function gainControl(s, sa, p, id, to) {
  {
    const o = s.objs[id];
    if (!o || o.zone !== 'battlefield' || (o.ctrl === to && (o.baseCtrl ?? to) === to)) return;
    const prev = o.baseCtrl ?? o.ctrl;
    if (o.baseCtrl != null) o.baseCtrl = to;
    o.ctrlTs = s.ts++; // later than the statics in play (613.7, controlLayer)
    if (o.ctrl !== to) { o.since = s.turn.n; s.events.push({ type: 'ChangesController', card: id, from: o.ctrl, to }); } // 302.6: a new controller
    o.ctrl = to;
    if (p.Untap === 'True') untap(s, id);
    const lose = (p.LoseControl || '').split(',');
    if (lose.length && lose[0]) s.effects.push({ ts: s.ts++, ids: [], mod: {}, control: { id, prev, to, src: sa.src }, until: lose.includes('EOT') ? 'eot' : null, endIf: lose });
    // shortcut: granted keywords end with the turn (EOT) or never, not with other ways of losing control
    if (p.AddKWs) s.effects.push({ ts: s.ts++, ids: [id], mod: { AddKeyword: p.AddKWs.split(/\s*&\s*/) }, until: lose.includes('EOT') ? 'eot' : null });
    log(s, `${s.players[to].name} übernimmt die Kontrolle über ${ch(s, o).name}`);
  }
}

// --- choices ------------------------------------------------------------------------------------------------------

/** "Choose a creature type / color / player / card": kept on the source (chosenOf in eval.js) and on the running ability. */
function setChosen(s, sa, key, v) {
  if (s.objs[sa.src]) (s.objs[sa.src].chosen ||= {})[key] = v;
  (sa.chosen ||= {})[key] = v;
}
const COLOR = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }, COLOR_NAME = { W: 'Weiß', U: 'Blau', B: 'Schwarz', R: 'Rot', G: 'Grün' };
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const TYPE_LISTS = { Creature: creatureTypes, Land: landTypes, Planeswalker: planeswalkerTypes, 'Basic Land': () => BASIC_TYPES, 'Nonbasic Land': () => landTypes().filter(t => !BASIC_TYPES.includes(t)),
  Card: () => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'] };
TYPE_LISTS.Shared = TYPE_LISTS.Card; // "a card type shared among two exiled cards" (Apex Observatory): TypesFromDefined keeps those at least two have

/** The option most common among the chooser's own cards (Forge AI "MostProminent…"): a sensible default. */
function prominent(s, seat, opts, of) {
  const n = new Map();
  readOnly(s, () => { for (const o of Object.values(s.objs)) if (o.owner === seat && !o.token && !o.ability) for (const w of of(ch(s, o))) n.set(w, (n.get(w) || 0) + 1); }); // Fuzz 202: statics once, not per card
  return opts.reduce((best, w, i) => ((n.get(w) || 0) > (n.get(opts[best]) || 0) ? i : best), 0);
}

support(...Object.keys(TYPE_LISTS).map(t => `typelist:${t}`));
effect('ChooseType', ['Type', 'Defined', 'ValidTypes', 'InvalidTypes', 'ETB', 'Secretly', 'ChooseType2', 'TypesFromDefined', 'Note', 'ChooseNoted'], (s, sa, p) => {
  let opts = p.ValidTypes ? p.ValidTypes.split(',').map(x => x.trim()) : TYPE_LISTS[p.Type.trim()]?.();
  if (!opts) throw new Error(`Typ-Auswahl nicht unterstützt: ${p.Type}`);
  if (p.InvalidTypes) opts = opts.filter(t => !p.InvalidTypes.split(',').includes(t));
  const host = s.objs[sa.src];
  if (p.TypesFromDefined && p.Type?.trim() === 'Shared') { const cs = defined(s, sa, p.TypesFromDefined).map(x => obj(s, x)).filter(Boolean).map(o => (o.lki ? o : ch(s, o))); opts = opts.filter(t => cs.filter(c => c.types?.includes(t)).length >= 2); }
  else if (p.TypesFromDefined) { const all = opts, have = defined(s, sa, p.TypesFromDefined).map(x => obj(s, x)).filter(Boolean).flatMap(o => (o.lki ? o : ch(s, o))).flatMap(c => (c.keywords?.includes('Changeling') ? all : c.subtypes || [])); opts = opts.filter(t => have.includes(t)); } // "one of its creature types"
  if (p.Note === 'True') opts = opts.filter(t => !(host?.notedTypes || []).includes(t)); // "that hasn't been noted for CARDNAME" (Volo's Journal)
  if (!opts.length) return;
  const [seat = sa.ctrl] = affectedPlayers(s, sa, p);
  const [i] = ask(s, { seat, kind: 'mode', prompt: p.Type?.trim() === 'Creature' ? 'Kreaturtyp wählen' : 'Typ wählen', options: opts.map((label, i) => ({ i, label })), min: 1, max: 1,
    default: [prominent(s, seat, opts, c => [...c.subtypes, ...c.types])] });
  if (p.Note !== 'True' || p.ChooseNoted === 'True') setChosen(s, sa, p.ChooseType2 === 'True' ? 'type2' : 'type', opts[i]); // Forge: a noted type is only noted unless ChooseNoted$
  if (p.Note === 'True' && host) (host.notedTypes ||= []).push(opts[i]); // ChooseType2$: "choose two basic land types", the second one
  log(s, `${s.players[seat].name} wählt ${p.Secretly === 'True' ? 'geheim einen Typ' : opts[i]}`); // shortcut: Secretly only hides the log line, the state still holds the choice (LAN players could read it)
});

// 612: "change the text of target spell or permanent by replacing all instances of one color word / basic land type / creature type with another" (Sleight of Mind, Magical Hack, New Blood)
effect('ChangeText', ['Defined', 'ChangeColorWord', 'ChangeTypeWord', 'ForbiddenNewTypes', 'Duration'], (s, sa, p) => {
  const [from0, to0] = (p.ChangeColorWord || p.ChangeTypeWord || '').split(' '), forbidden = (p.ForbiddenNewTypes || '').split(',').map(x => x.trim());
  const list = w => (p.ChangeColorWord ? ['White', 'Blue', 'Black', 'Red', 'Green'] : w === 'ChooseBasicLandType' ? BASIC_TYPES : creatureTypes());
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id], base = o?.def.split('#text:')[0], text = !o?.hidden && scriptOf(base);
    if (!text) continue; // shortcut: only cards with a script change their text, not tokens or face-down permanents; upgrade when a card needs it
    const choose = (w, opts, prompt) => (w.startsWith('Choose') ? opts[ask(s, { seat: sa.ctrl, kind: 'mode', prompt, options: opts.map((label, i) => ({ i, label })), min: 1, max: 1, default: [0] })[0]] : w);
    const shown = list(from0).filter(w => replaceWord(text, w, '\u0000') !== text);
    const from = choose(from0, shown.length ? shown : list(from0), `${ch(s, o).name}: welches Wort ersetzen?`);
    const to = choose(to0, list(to0).filter(w => w !== from && !forbidden.includes(w)), `${ch(s, o).name}: ${from} ersetzen durch`);
    const seg = `#text:${from}>${to}`;
    o.def += seg; // shortcut: a text change of a permanent spell ends as it resolves (400.7a would keep it), upgrade if a card needs that
    log(s, `${ch(s, o).name}: ${from} wird zu ${to}`);
    const last = lasting(s, sa, p.Duration ?? 'EOT');
    if (last.until != null || last.dependsOn != null) s.effects.push({ ts: s.ts++, ids: [], mod: {}, ...last, text: { id, seg } });
  }
});

// 612.5: "exchange the text boxes of those creatures" (Exchange of Words, Deadpool, Trading Card)
effect('ExchangeTextBox', ['Defined', 'Duration'], (s, sa, p) => {
  const [x, y] = affectedObjects(s, sa, p).map(id => s.objs[id]).filter(o => o?.zone === 'battlefield' && !o.hidden && !o.token);
  if (!y || x.id === y.id) return; // shortcut: tokens and face-down permanents keep their text
  const prev = [x.def, y.def], base = o => o.def.split('#')[0];
  [x.def, y.def] = [`${base(x)}#box:${base(y)}`, `${base(y)}#box:${base(x)}`];
  log(s, `${ch(s, x).name} und ${ch(s, y).name} tauschen ihre Textfelder`);
  const last = p.Duration ? lasting(s, sa, p.Duration) : {};
  if (last.until != null || last.dependsOn != null) s.effects.push({ ts: s.ts++, ids: [], mod: {}, ...last, box: { ids: [x.id, y.id], prev } });
});

effect('ChooseColor', ['Defined', 'Exclude', 'OrColors', 'TwoColors', 'InstantSpeed'], (s, sa, p) => { // InstantSpeed$: an activated ability's timing anyway (Rhystic Cave) // TwoColors$: "choose two colors" (Tablet of the Guilds)
  const excl = (p.Exclude || '').split(',').map(x => COLOR[x.trim().toLowerCase()]);
  const opts = ['W', 'U', 'B', 'R', 'G'].filter(c => !excl.includes(c));
  const [seat = sa.ctrl] = affectedPlayers(s, sa, p);
  const is = ask(s, { seat, kind: 'mode', prompt: p.OrColors ? 'Farbe oder Farben wählen' : 'Farbe wählen', options: opts.map((c, i) => ({ i, label: COLOR_NAME[c] })), min: p.TwoColors ? 2 : 1, max: p.OrColors ? opts.length : p.TwoColors ? 2 : 1,
    default: p.TwoColors ? [...new Set([prominent(s, seat, opts, c => c.colors), 0, 1])].slice(0, 2) : [prominent(s, seat, opts, c => c.colors)] });
  setChosen(s, sa, 'color', opts[is[0]]);
  setChosen(s, sa, 'colors', p.OrColors || p.TwoColors ? is.map(i => opts[i]) : undefined); // "the color or colors of your choice": ChosenColor sets them all (statics.js modOf)
  log(s, `${s.players[seat].name} wählt ${is.map(i => COLOR_NAME[opts[i]]).join(', ')}`);
});

/** "Choose a card name" (201.3). shortcut: with no visible name to suggest (and default to) nothing is named, until bots know a card list. */
effect('NameCard', ['Defined', 'ValidCards', 'ValidDescription', 'AtRandom', 'ChooseFromList', 'ExcludeChosen'], (s, sa, p) => {
  const seats = affectedPlayers(s, sa, p, 'You');
  for (const seat of seats.length ? seats : [sa.ctrl]) nameCard(s, sa, p, seat); // "each player chooses a card name" (Conundrum Sphinx): namedBy per player
});
function nameCard(s, sa, p, seat) {
  const pl = s.players[seat];
  const seen = [...s.battlefield, ...s.exile, ...s.stack, ...s.command, ...s.players.flatMap(x => x.graveyard), ...pl.hand, ...pl.library].filter(id => s.objs[id] && !s.objs[id].hidden && !s.objs[id].ability && !s.objs[id].effect);
  let names = p.ChooseFromList ? p.ChooseFromList.split(',').map(x => x.trim())
    : [...new Set(seen.filter(id => valid(s, id, p.ValidCards || 'Card', sa)).map(id => ch(s, s.objs[id]).name).filter(Boolean))].sort();
  if (p.ExcludeChosen === 'True') names = names.filter(n => !(s.objs[sa.src]?.namedBefore || []).includes(n)); // "a card name that hasn't been chosen" (Garth One-Eye): for this object
  const foe = s.battlefield.filter(id => s.objs[id].ctrl !== seat).map(id => ch(s, s.objs[id]).name); // default: a name the opponents use
  const def = names.find(n => foe.includes(n)) ?? names[0];
  if (def == null) return;
  let name;
  if (p.AtRandom) name = names[int(s, names.length)];
  else if (p.ChooseFromList) name = names[ask(s, { seat, kind: 'mode', prompt: 'Kartennamen nennen', options: names.map((n, i) => ({ i, label: n })), min: 1, max: 1, default: [names.indexOf(def)] })[0]];
  // 201.3: any name, also of cards nobody can see (an opponent's hand); visible names are only suggestions.
  // shortcut: ValidCards is not checked against typed names (needs the full card list), add once the app ships one
  else name = ask(s, { seat, kind: 'name', prompt: p.ValidDescription ? `Kartennamen nennen (${p.ValidDescription})` : 'Kartennamen nennen', options: names, default: def }).trim();
  setChosen(s, sa, 'name', name);
  setChosen(s, sa, 'namedBy', { ...chosenOf(s, sa).namedBy, [seat]: name });
  if (p.ExcludeChosen === 'True' && s.objs[sa.src]) (s.objs[sa.src].namedBefore ||= []).push(name);
  log(s, `${pl.name} nennt ${name}`);
}

const CHOICES_DEFINED = ['ThisTargetedPlayer', 'ChosenCardController'];
support(...CHOICES_DEFINED.map(d => `valid:${d}`)); // only as ChoosePlayer Choices$ (Forge reads them as defined players)
effect('ChoosePlayer', ['Secretly', 'ChooseSubAbility', 'CantChooseSubAbility', 'Defined', 'Choices', 'RememberChosen', 'ChoiceTitle', 'Random', 'DontNotify'], (s, sa, p) => { // DontNotify: Forge's message to the others
  const [seat = sa.ctrl] = affectedPlayers(s, sa, p);
  const opts = CHOICES_DEFINED.includes(p.Choices) ? defined(s, sa, p.Choices).filter(isPlayerRef) : living(s).map(playerRef).filter(r => !p.Choices || valid(s, r, p.Choices, sa)); // a Defined$ name: those players (Dawnbreak Reclaimer, Captain's Maneuver)
  if (!opts.length) { if (p.CantChooseSubAbility) execute(s, sa, nodes(sa.face, p.CantChooseSubAbility)); return; } // Territorial Hellkite: no opponent left to choose, it taps
  const [r] = p.Random ? [opts[int(s, opts.length)]] : ask(s, { seat, kind: 'choose', prompt: 'Spieler wählen', options: opts, min: 1, max: 1, default: opts.slice(0, 1) }); // "an opponent chosen at random"
  setChosen(s, sa, 'player', r);
  if (p.RememberChosen) sa.remembered.push(r);
  log(s, `${s.players[seat].name} wählt ${p.Secretly === 'True' ? 'geheim einen Spieler' : s.players[seatOf(r)].name}`); // shortcut: Secretly hides only the log line
  if (p.ChooseSubAbility) execute(s, sa, nodes(sa.face, p.ChooseSubAbility));
});

const ZONE = { Battlefield: 'battlefield', Graveyard: 'graveyard', Hand: 'hand', Library: 'library', Exile: 'exile', Stack: 'stack', Command: 'command' };
effect('ChooseCard', ['EachDifferentPower', 'ChoiceTitleAppend', 'EachBasicType', 'Secretly', 'ControlAndNot', 'Defined', 'Choices', 'ChoiceZone', 'Amount', 'MinAmount', 'Mandatory', 'RememberChosen', 'ControlledByPlayer', 'Reveal', 'AtRandom', 'ChoiceTitle', 'ChooseEach', 'ImprintChosen', 'DefinedCards', 'ForgetChosen', 'WithTotalPower', 'WithDifferentPowers', 'StartingWith', 'Optional'], (s, sa, p) => {
  const zones = (p.ChoiceZone || 'Battlefield').split(',').map(z => ZONE[z.trim()]);
  const all = readOnly(s, () => (p.DefinedCards ? defined(s, sa, p.DefinedCards).filter(r => !isPlayerRef(r) && s.objs[r]) // "choose one of them"; a read: statics once (greatestPower, Fuzz 159)
    : zones.flatMap(z => (['graveyard', 'hand', 'library'].includes(z) ? s.players.flatMap(pl => pl[z]) : s[z]))).filter(id => !p.Choices || valid(s, id, p.Choices, sa)));
  const n = amount(s, sa, p.Amount ?? 1), chosen = [];
  const first = p.StartingWith ? defined(s, sa, p.StartingWith).filter(isPlayerRef).map(seatOf)[0] : null, seats = affectedPlayers(s, sa, p);
  for (const seat of first == null ? seats : apnap(s, first).filter(x => seats.includes(x))) { // StartingWith$ You: in turn order from that player
    if (p.WithTotalPower) { // "any number of creatures they control with total power 4 or less" (Slaughter the Strong)
      const mine = s.battlefield.filter(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).types.includes('Creature')), cap = amount(s, sa, p.WithTotalPower), pw = v => v.reduce((n, id) => n + ch(s, s.objs[id]).p, 0);
      const pick = mine.length ? ask(s, { seat, kind: 'choose', prompt: `Kreaturen mit zusammen höchstens Stärke ${cap} behalten`, options: mine, min: 0, max: mine.length, default: [], validate: v => (pw(v) > cap ? `zusammen höchstens Stärke ${cap}` : null) }) : [];
      if (p.Reveal && pick.length) log(s, `${s.players[seat].name} wählt ${pick.map(id => ch(s, s.objs[id]).name).join(', ')}`);
      chosen.push(...pick);
      continue;
    }
    const ctl = p.ControlledByPlayer === 'Chooser' ? [seat] : p.ControlledByPlayer === 'Left' ? [nextSeat(s, seat)] : p.ControlledByPlayer ? defined(s, sa, p.ControlledByPlayer).filter(isPlayerRef).map(seatOf) : null;
    const opts = all.filter(id => !ctl || ctl.includes(s.objs[id].ctrl ?? s.objs[id].owner)), max = Math.min(n, opts.length);
    if (!max) continue;
    let pick;
    const each = p.EachBasicType === 'True' ? 'Card.Plains & Card.Island & Card.Swamp & Card.Mountain & Card.Forest' : p.ChooseEach; // "a land of each basic land type" (Global Ruin)
    if (each) { // "a permanent of each permanent type": one choice per type, one permanent may count for several (Liliana, Dreadhorde General)
      const kinds = each.split('&').map(k => k.trim());
      pick = [];
      if (kinds.includes('Party')) for (const role of ['Cleric', 'Rogue', 'Warrior', 'Wizard']) { // 700.8: up to one each, a creature fills one role only (Stick Together)
        const of = opts.filter(id => !pick.includes(id) && hasSubtype(ch(s, s.objs[id]), role));
        if (of.length) pick.push(...ask(s, { seat, kind: 'choose', prompt: `Party wählen: ${role}`, options: of, min: 0, max: 1, default: of.slice(0, 1) }));
      }
      else for (const k of kinds) {
        const of = opts.filter(id => valid(s, id, k, sa));
        if (of.length) pick.push(...ask(s, { seat, kind: 'choose', prompt: `${p.ChoiceTitle || 'Wähle'}: ${k.replace(/^Card\./, '')}`, options: of, min: 1, max: 1, default: of.slice(0, 1) }));
      }
      pick = [...new Set(pick)];
    }
    else if (p.ControlAndNot === 'True') { // "a creature they control and a creature they don't control" (Call to the Void); shortcut: Secretly: chosen in turn order, the later choosers could read the state
      pick = [];
      for (const own of [true, false]) { const of = opts.filter(id => (s.objs[id].ctrl === seat) === own); if (of.length) pick.push(...ask(s, { seat, kind: 'choose', prompt: `${p.ChoiceTitle || 'Wähle'}: ${own ? 'eine eigene' : 'eine fremde'}`, options: of, min: 1, max: 1, default: of.slice(0, 1) })); }
    }
    else if (p.EachDifferentPower === 'True') { // "for each different power among creatures, choose a creature with that power" (Celestial Judgment); one candidate: no question
      const pw = id => ch(s, s.objs[id]).p;
      pick = [...new Set(opts.map(pw))].sort((a, b) => a - b).flatMap(v => { const of = opts.filter(id => pw(id) === v); return of.length === 1 ? of : ask(s, { seat, kind: 'choose', prompt: `Kreatur mit Stärke ${v} wählen`, options: of, min: 1, max: 1, default: of.slice(0, 1) }); });
    }
    else if (p.AtRandom) { const left = [...opts]; pick = Array.from({ length: max }, () => left.splice(int(s, left.length), 1)[0]); }
    else {
      const min = p.Mandatory ? Math.min(p.MinAmount != null ? +p.MinAmount : n, max) : 0;
      const pw = id => ch(s, s.objs[id]).p, distinct = p.WithDifferentPowers ? opts.filter((id, i) => opts.findIndex(x => pw(x) === pw(id)) === i) : opts; // "creatures with different powers" (Sigarda's Vanguard)
      pick = ask(s, { seat, kind: 'choose', prompt: p.ChoiceTitle || `${max} Karte(n) wählen`, options: opts, min, max, default: distinct.slice(0, max),
        ...(p.WithDifferentPowers && { validate: v => (new Set(v.map(pw)).size < v.length ? 'verschiedene Stärken' : null) }) });
    }
    if (p.Reveal) log(s, `${s.players[seat].name} wählt ${pick.map(id => ch(s, s.objs[id]).name).join(', ')}`);
    chosen.push(...pick);
  }
  setChosen(s, sa, 'cards', chosen);
  if (p.RememberChosen) sa.remembered.push(...chosen);
  if (p.ForgetChosen) sa.remembered = sa.remembered.filter(r => !chosen.includes(r));
  if (p.ImprintChosen && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...chosen);
});
/**
 * 609.7a: "choose a source": a permanent, a spell, or the source of an ability on the stack, matching Choices$. The source is kept
 * as the chosen card (Card.ChosenCardStrict in the prevention effect that follows).
 * shortcut: emblems and cards referred to by objects on the stack (609.7a) are not offered; add them when a card needs them.
 */
effect('ChooseSource', ['Choices', 'RememberChosen', 'ChoiceTitle'], (s, sa, p) => {
  const ids = [...s.battlefield, ...s.stack.map(id => (s.objs[id].ability ? s.objs[id].src : id))].filter((id, i, all) => s.objs[id] && all.indexOf(id) === i);
  const opts = ids.filter(id => { try { return valid(s, id, p.Choices || 'Card', sa); } catch { return false; } });
  if (!opts.length) return;
  const theirs = opts.filter(id => s.objs[id].ctrl !== sa.ctrl), best = theirs.find(id => s.objs[id].zone === 'stack') ?? theirs.find(id => is(ch(s, s.objs[id]), 'Creature')) ?? opts[0]; // default: an opponent's spell, else creature
  const pick = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: p.ChoiceTitle || 'Eine Quelle wählen', options: opts, min: 1, max: 1, default: [best] });
  setChosen(s, sa, 'cards', pick);
  if (p.RememberChosen) sa.remembered.push(...pick);
});

/** "For each player/card, …": the sub-ability runs once per player or card, which is Remembered meanwhile (Forge RepeatEachEffect). */
/** "Note the number …" (Forge StoreSVar): the source keeps the value for its later abilities. */
effect('StoreSVar', ['SVar', 'Type', 'Expression'], (s, sa, p) => {
  const e = p.Expression, prefix = { Count: 'Count$', CountSVar: 'SVar$', Targeted: 'Targeted$', Triggered: 'TriggeredCard$', Calculate: '', AdditiveForEach: '' }[p.Type];
  if (p.Type !== 'Number' && prefix == null) throw new Error(`StoreSVar Type$ ${p.Type} nicht unterstützt`);
  if (p.Type === 'AdditiveForEach') { // per player of the RepeatEach, summed over the repeats: "the total life they paid this way" (Plague of Vermin; PlayerCountRemembered$SVarAmount)
    const [r] = (sa.remembered || []).filter(isPlayerRef);
    if (r != null) (sa.perPlayer ||= {})[seatOf(r)] = (sa.perPlayer[seatOf(r)] || 0) + amount(s, sa, e);
    return;
  }
  const n = p.Type === 'Number' ? +e : amount(s, sa, prefix + e);
  const v = `Number$${n}`;
  if (s.objs[sa.src]) (s.objs[sa.src].stored ||= {})[p.SVar] = v;
  sa.svars = { ...sa.svars, [p.SVar]: v }; // the rest of this ability sees it too (face svars are shared: copy)
});

/** "Repeat this process" (Forge Repeat): at least once, again while RepeatCheckSVar compares true (or the player wants, RepeatOptional). */
effect('Repeat', ['RepeatSubAbility', 'RepeatCheckSVar', 'RepeatSVarCompare', 'MaxRepeat', 'RepeatOptional', 'RepeatOptionalDecider', 'RepeatPresent', 'RepeatCompare', 'RepeatDefined'], (s, sa, p) => {
  const sub = nodes(sa.face, p.RepeatSubAbility), max = p.MaxRepeat != null ? amount(s, sa, p.MaxRepeat) : 100; // shortcut: 100 rounds at most, a loop without end is a draw (104.4b)
  const again = () => {
    if (s.over) return false;
    if (p.RepeatPresent) {
      const pool = p.RepeatDefined ? defined(s, sa, p.RepeatDefined) : s.battlefield;
      const [, op, rhs] = (p.RepeatCompare || 'GE1').match(/^(EQ|NE|LT|LE|GT|GE)(.+)$/);
      if (!CMP[op](pool.filter(id => valid(s, id, p.RepeatPresent, sa)).length, amount(s, sa, rhs))) return false;
    }
    if (p.RepeatCheckSVar) {
      const [, op, rhs] = (p.RepeatSVarCompare || 'GE1').match(/^(EQ|NE|LT|LE|GT|GE)(.+)$/);
      if (!CMP[op](amount(s, sa, p.RepeatCheckSVar), amount(s, sa, rhs))) return false;
    }
    if (p.RepeatOptional) {
      const seat = p.RepeatOptionalDecider ? defined(s, sa, p.RepeatOptionalDecider).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl;
      return ask(s, { seat, kind: 'yesno', prompt: 'Noch einmal?', default: false }); // Fuzz 205: by default it ends (bots doubled Game of Chaos' stake for 100 rounds)
    }
    return true;
  };
  for (let n = 0; n < max && (n === 0 || again()); n++) execute(s, sa, sub);
});

// LoseLifeMap$: the life each player pays or loses in the loop happens at once (Killing Wave). shortcut: paid one player after another, upgrade if a "whenever a player loses life" count must see one event
effect('RepeatEach', ['AmountFromVotes', 'RepeatSpellAbilities', 'LoseLifeMap', 'RepeatSubAbility', 'RepeatPlayers', 'RepeatCards', 'DefinedCards', 'Zone', 'ClearRememberedBeforeLoop', 'ClearRemembered', 'RepeatOptionalForEachPlayer', 'RepeatOptionalMessage',
  'DamageMap', 'ChangeZoneTable', 'StartingWith', 'ChooseOrder', 'UseImprinted', 'RepeatTargeted', 'RepeatTypesFrom', 'NextTurnForEachPlayer'], (s, sa, p) => {
  const sub = nodes(sa.face, p.RepeatSubAbility), run = ref => {
    if (p.AmountFromVotes === 'True' && !sa.voting) { const old = sa.svars; sa.svars = { ...old, Votes: `Number$${sa.voteCounts?.[ref] || 0}` }; sa.voting = true; try { return run(ref); } finally { sa.svars = old; delete sa.voting; } } // "that many": the votes ref got
    const host = s.objs[sa.src];
    if (p.UseImprinted === 'True' && host && !isPlayerRef(ref)) { // each card in turn is "Imprinted" (Curse of the Swine: ImprintedController)
      const had = host.imprinted || [];
      host.imprinted = [ref];
      execute(s, sa, sub);
      if (s.objs[sa.src]) s.objs[sa.src].imprinted = had;
      return;
    }
    if (p.ClearRemembered === 'True') { const had = sa.remembered; sa.remembered = [ref]; execute(s, sa, sub); sa.remembered = had; return; } // only this one is "Remembered" in its round
    const others = isPlayerRef(ref) ? sa.remembered.filter(isPlayerRef) : []; // swap out other remembered players (Forge)
    sa.remembered = [...sa.remembered.filter(r => !others.includes(r)), ref];
    execute(s, sa, sub);
    sa.remembered = [...others, ...sa.remembered.filter(r => r !== ref)];
  };
  if (p.DamageMap) sa.damageMap = []; // the damage of all rounds is dealt at once (120.3)
  const tg = [...(sa.targets[sa.cur] || [])]; // read before the rounds: running a sub ability moves sa.cur (Soulfire Eruption: creatures, then players)
  const zones = (p.Zone || 'Battlefield').split(',').map(z => ZONE[z.trim()]);
  const cards = p.RepeatCards ? zones.flatMap(z => (['graveyard', 'hand', 'library'].includes(z) ? s.players.flatMap(pl => pl[z]) : s[z])).filter(id => valid(s, id, p.RepeatCards, sa))
    : p.RepeatSpellAbilities ? s.stack.filter(id => id !== sa.id && p.RepeatSpellAbilities.split(',').some(v => valid(s, id, v.trim(), sa))) // "for each spell and ability your opponents control" (Whirlwind Denial)
    : p.DefinedCards ? defined(s, sa, p.DefinedCards).filter(r => !isPlayerRef(r)) : p.RepeatTargeted ? tg.filter(r => !isPlayerRef(r)) : [];
  const ordered = p.ChooseOrder === 'True' && cards.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'order', prompt: 'Reihenfolge wählen', options: cards, default: cards }) : cards;
  for (const id of ordered) run(id);
  if (p.RepeatTypesFrom) { // "for each card type, you may put a card of that type …" (Atraxa, Grand Unifier): each card type among those cards in turn is the chosen type (205.2a)
    const [, zone, v] = p.RepeatTypesFrom.match(/^Valid(\w+) (.+)$/) || [], z = ZONE[zone] || 'battlefield';
    const pool = (z === 'battlefield' || z === 'exile' ? s[z] : s.players.flatMap(pl => pl[z])).filter(id => v && valid(s, id, v, sa));
    const types = [...new Set(pool.flatMap(id => ch(s, s.objs[id]).types))].sort();
    const had = sa.chosen?.type;
    for (const t of types) { setChosen(s, sa, 'type', t); execute(s, sa, sub); } // shortcut: a card picked for one type is offered again for its other types (picking it twice wastes a pick), until someone trips over it
    setChosen(s, sa, 'type', had);
  }
  if (p.RepeatPlayers || p.RepeatTargeted) { // RepeatTargeted$: once for each of this node's targets
    const first = p.StartingWith ? defined(s, sa, p.StartingWith).filter(isPlayerRef).map(seatOf)[0] : s.turn.active;
    const order = apnap(s, first ?? s.turn.active), refs = p.RepeatPlayers ? defined(s, sa, p.RepeatPlayers).filter(isPlayerRef) : tg.filter(isPlayerRef);
    if (p.ClearRememberedBeforeLoop) sa.remembered = []; // after reading RepeatPlayers$ Remembered (Zndrsplt's Judgment)
    for (const seat of order.filter(x => refs.includes(playerRef(x)))) { // 101.4: APNAP
      if (p.RepeatOptionalForEachPlayer && !ask(s, { seat, kind: 'yesno', prompt: p.RepeatOptionalMessage || 'Ausführen?', default: true })) continue;
      if (p.NextTurnForEachPlayer === 'True') sa.nextTurnOf = seat; // "during that player's next turn" (Sphinx's Decree): read by Effect
      try { run(playerRef(seat)); } finally { delete sa.nextTurnOf; }
    }
  }
  if (sa.damageMap) { const map = sa.damageMap; delete sa.damageMap; dealDamages(s, map); }
});

// Forge ChooseGenericEffect: each defined player chooses; choices with an unless cost they can't pay drop out, then the fallback
effect('Nothing', [], () => {}); // a choice that only names something (GenericChoice SetChosenMode$)
// DamageMap$: shortcut: each player's damage is dealt as they choose, not all at once, upgrade if a card triggers on "dealt damage at the same time"
effect('GenericChoice', ['Guess', 'Defined', 'Choices', 'TempRemember', 'FallbackAbility', 'SetChosenMode', 'ShowChoice', 'ShowCurrentCard', 'DamageMap'], (s, sa, p) => {
  const choices = p.Choices.split(',').map(c => c.trim());
  for (const seat of affectedPlayers(s, sa, p.ValidTgts && p.Defined ? { Defined: p.Defined } : p)) { // with a target for its choices (ParentTarget), Defined$ still names who chooses (Whim of Volrath)
    const all = choices.map((c, i) => ({ i, q: paramsOf(sa.face, c) })), payable = all.filter(({ q }) => !q?.UnlessCost || hooks.canPayUnless(s, seat, q.UnlessCost, sa));
    const opts = (payable.length || p.FallbackAbility ? payable : all) // none payable: the "unless" part happens anyway (Zoyowa: 3 damage to a player with nothing to discard or sacrifice)
      .map(({ i, q }) => ({ i, label: q?.SpellDescription || choices[i], does: (() => { try { return !q || conditionsHold(s, sa, q); } catch { return true; } })() }));
    const first = (p.Guess === 'True' ? opts[0] : opts.find(o => o.does) || opts[0])?.i; // the default does something (Ghostly Dancers with no enchantment card in the graveyard); a guess must not hint at the hidden card (Master of Predicaments)
    const old = sa.remembered;
    if (p.TempRemember === 'Chooser') sa.remembered = [...old.filter(r => !isPlayerRef(r)), playerRef(seat)];
    try {
      if (opts.length) {
        const shown = p.ShowCurrentCard ? defined(s, sa, p.ShowCurrentCard).find(r => typeof r === 'number' && s.objs[r]) : undefined; // "its owner puts it on the top or bottom" (Aetherspouts)
        const c = choices[ask(s, { seat, kind: 'mode', prompt: shown != null ? `${ch(s, s.objs[shown]).name}: wähle eins` : 'Wähle eins', options: opts.map(({ i, label }) => ({ i, label })), min: 1, max: 1, default: [first], ...(shown != null && { card: shown }) })[0]];
        if (p.SetChosenMode === 'True') { setChosen(s, sa, 'mode', c); log(s, `${s.players[seat].name} wählt ${c}`); } // "As this enters, choose Mardu or Jeskai" (ChosenModeMardu)
        execute(s, sa, nodes(sa.face, c));
      }
      else if (p.FallbackAbility) execute(s, sa, nodes(sa.face, p.FallbackAbility));
    } finally { if (p.TempRemember === 'Chooser') sa.remembered = old; }
  }
});

/** 701.55a: each defined player faces a villainous choice (remembered while choosing); 701.55b: also an impossible option; 701.55c: additional times (The Valeyard). */
effect('VillainousChoice', ['Defined', 'Choices'], (s, sa, p) => {
  const choices = p.Choices.split(',').map(c => c.trim()), old = sa.remembered;
  for (const seat of affectedPlayers(s, sa, p)) for (let k = 1 + playerStatics(s, seat).reduce((n, x) => n + (+x.st.AdditionalVillainousChoice || 0), 0); k > 0; k--) {
    sa.remembered = [...old.filter(r => !isPlayerRef(r)), playerRef(seat)];
    try {
      const [i] = ask(s, { seat, kind: 'mode', prompt: 'Schurkische Wahl', options: choices.map((c, i) => ({ i, label: paramsOf(sa.face, c)?.SpellDescription || c })), min: 1, max: 1, default: [0] });
      log(s, `${s.players[seat].name} wählt: ${paramsOf(sa.face, choices[i])?.SpellDescription || choices[i]}`);
      execute(s, sa, nodes(sa.face, choices[i]));
    } finally { sa.remembered = old; }
  }
});

/** How many times a player votes: "you get an additional vote", "you may vote an additional time" (Brago's Representative, Tivit). */
function votesOf(s, seat) {
  const st = playerStatics(s, seat), sum = k => st.reduce((n, x) => n + (+x.st[k] || 0), 0), may = sum('AdditionalOptionalVote');
  return 1 + sum('AdditionalVote') + (may ? ask(s, { seat, kind: 'number', prompt: 'Wie viele zusätzliche Stimmen?', min: 0, max: may, default: may }) : 0);
}
support('static:CantBeCopied', 'static:CantBeCopied.ValidCard', 'static:CantBeCopied.EffectZone'); // CopySpellAbility: a spell that says so of itself
support('static:Continuous.ControlVote', 'static:Continuous.AdditionalVote', 'static:Continuous.AdditionalOptionalVote', 'static:Continuous.AdditionalVillainousChoice');
support('static:FlipCoinDoubler', 'static:FlipCoinDoubler.ValidPlayer'); // Krark's Thumb: FlipCoin

// 701.38a: each player votes, starting with you and proceeding in turn order (Will of the Council, Council's dilemma)
effect('Vote', ['Zone', 'UpTo', 'Secretly', 'Defined', 'Choices', 'EachVote', 'StoreVoteNum', 'VoteCard', 'VoteMessage', 'VoteSubAbility', 'VoteTiedAbility', 'VotePlayer', 'RememberVotedObjects'], (s, sa, p) => {
  const choices = p.Choices?.split(',').map(c => c.trim()), name = v => (choices ? paramsOf(sa.face, v)?.SpellDescription || v : isPlayerRef(v) ? s.players[seatOf(v)].name : ch(s, s.objs[v]).name);
  const opts = choices ? choices.map((c, i) => ({ i, label: name(c) })) : p.VotePlayer ? living(s).map(playerRef) : (p.Zone === 'Graveyard' ? s.players.flatMap(q => q.graveyard) : s.battlefield).filter(id => valid(s, id, p.VoteCard, sa)); // Zone$: "for a … card in your graveyard" (Custodi Squire); VotePlayer$: "votes for a player" (Círdan), Other: "for another player" (Mob Verdict)
  if (!opts.length) return;
  const seats = affectedPlayers(s, sa, p), at = Math.max(0, seats.indexOf(sa.ctrl)), votes = [];
  const boss = living(s).find(q => playerStatics(s, q).some(x => x.st.ControlVote === 'True')); // "you choose how each player votes this turn" (Illusion of Choice)
  for (const seat of [...seats.slice(at), ...seats.slice(0, at)]) for (let k = votesOf(s, seat); k > 0; k--) {
    const mine = p.VotePlayer === 'Other' ? opts.filter(r => r !== playerRef(seat)) : opts, who = boss ?? seat, of = who === seat ? '' : ` (für ${s.players[seat].name})`;
    if (!mine.length) continue;
    const v = choices ? choices[ask(s, { seat: who, kind: 'mode', prompt: `Abstimmung${of}: wofür stimmst du?`, options: opts, min: 1, max: 1, default: [0] })[0]]
      : ask(s, { seat: who, kind: 'choose', prompt: p.VotePlayer ? 'Abstimmung: für welchen Spieler stimmst du?' : 'Abstimmung: für welche bleibende Karte stimmst du?', options: mine, min: p.UpTo === 'True' ? 0 : 1, max: 1, // UpTo$: "votes for up to one creature" (Vault 11)
        default: [p.VotePlayer ? mine.find(r => r !== playerRef(seat) && r !== playerRef(sa.ctrl)) ?? mine[0] : mine[0]] })[0];
    if (v == null) continue; // abstained (UpTo$)
    votes.push([seat, v]);
    if (p.Secretly !== 'True') log(s, `${s.players[seat].name} stimmt für ${name(v)}`); // shortcut: Secretly hides only the log line until all have voted
  }
  s.events.push({ type: 'Vote', votes }); // triggers.js Vote: "whenever players finish voting"
  if (p.Secretly === 'True') log(s, `Stimmen aufgedeckt: ${votes.map(([q, v]) => `${s.players[q].name} für ${name(v)}`).join(', ')}`);
  const count = v => votes.filter(x => x[1] === v).length, voted = [...new Set(votes.map(x => x[1]))];
  const withRemembered = (refs, ab) => { sa.remembered.push(...refs); try { execute(s, sa, nodes(sa.face, ab)); } finally { for (const r of refs) sa.remembered.splice(sa.remembered.lastIndexOf(r), 1); } };
  if (p.EachVote === 'True') { for (const v of voted) for (const [seat] of votes.filter(x => x[1] === v)) withRemembered([playerRef(seat)], v); return; } // "for each money vote, … owned by the voter"
  if (p.StoreVoteNum === 'True' && !choices) { // "for each vote a player received" (Mob Verdict): RepeatEach AmountFromVotes$ reads them
    sa.voteCounts = Object.fromEntries(voted.map(v => [v, count(v)]));
    if (p.RememberVotedObjects === 'True') sa.remembered.push(...voted.filter(v => !isPlayerRef(v))); // "each creature with one or more votes" (Trap the Trespassers)
    return;
  }
  if (p.StoreVoteNum === 'True') { // "for each wild vote": every choice resolves with its number of votes
    for (const c of choices) { const old = sa.svars; sa.svars = { ...old, VoteNum: `Number$${count(c)}` }; try { execute(s, sa, nodes(sa.face, c)); } finally { sa.svars = old; } }
    return;
  }
  const most = voted.filter(v => count(v) === Math.max(...voted.map(count))); // the most votes or tied for most
  if (p.VoteTiedAbility && most.length > 1) execute(s, sa, nodes(sa.face, p.VoteTiedAbility));
  else if (p.VoteSubAbility) withRemembered(most, p.VoteSubAbility);
  else if (choices) for (const c of most) execute(s, sa, nodes(sa.face, c));
});

// "bid life": you start, then in turn order each player may top the high bid; it ends when the high bid stands (Illicit Auction, Mages' Contest, Pain's Reward)
effect('BidLife', ['OtherBidder', 'StartBidding', 'BidSubAbility', 'AIBidMax'], (s, sa, p) => {
  const all = living(s), at = Math.max(0, all.indexOf(sa.ctrl)), order = [...all.slice(at), ...all.slice(0, at)];
  const others = p.OtherBidder && defined(s, sa, p.OtherBidder).filter(isPlayerRef).map(seatOf), bidders = others ? order.filter(q => q === sa.ctrl || others.includes(q)) : order;
  let top = sa.ctrl, high = p.StartBidding === 'Any' ? ask(s, { seat: sa.ctrl, kind: 'number', prompt: 'Leben bieten: dein Startgebot', min: 0, max: Math.max(0, s.players[sa.ctrl].life), default: 0 }) : +(p.StartBidding ?? 0);
  log(s, `${s.players[top].name} bietet ${high} Leben`);
  for (let i = 1, quiet = 0; quiet < bidders.length - 1; i++) { // bids only rise, so this ends
    const q = bidders[i % bidders.length], max = Math.max(high, s.players[q].life); // shortcut: a bid is capped at your life total, upgrade if a card makes bidding past it matter
    const bid = max > high ? ask(s, { seat: q, kind: 'number', prompt: `Höchstgebot ${high} Leben (${s.players[top].name}): wie viel bietest du? ${high} = passen`, min: high, max, default: high }) : high;
    if (bid > high) { top = q; high = bid; quiet = 0; log(s, `${s.players[q].name} bietet ${high} Leben`); } else quiet++;
  }
  if (p.BidSubAbility) execute(s, { ...sa, remembered: [playerRef(top)], chosenNumber: high }, nodes(sa.face, p.BidSubAbility)); // "the high bidder loses life equal to the high bid"
});

effect('ChooseNumber', ['RememberHighest', 'Min', 'Max', 'Defined', 'Random', 'ChooseAnyNumber', 'Secretly', 'Highest', 'NotLowest', 'Notify', 'ChooseNumberSubAbility', 'Lowest', 'MatchedAbility', 'UnmatchedAbility'], (s, sa, p) => { // ChooseAnyNumber$: 0 or more, like no Max$
  const [seat = sa.ctrl] = affectedPlayers(s, sa, p);
  const min = amount(s, sa, p.Min ?? 0), max = p.Max != null ? Math.max(min, amount(s, sa, p.Max)) : min + Math.max(20, s.battlefield.length, s.players[seat].life); // no Max$: "a number"; shortcut: capped at what can matter (permanents, life)
  if (p.Secretly === 'True') { // "each player secretly chooses a number, then all reveal them" (Wheel of Misfortune): nothing is logged before all have chosen
    const seats = affectedPlayers(s, sa, p), nums = seats.map(x => ask(s, { seat: x, kind: 'number', prompt: 'Zahl geheim wählen', min, max, default: min }));
    log(s, `Aufgedeckt: ${seats.map((x, i) => `${s.players[x].name} ${nums[i]}`).join(', ')}`);
    const hi = Math.max(...nums), lo = Math.min(...nums);
    const run = (svar, who, n) => { if (svar) for (const x of who) execute(s, { ...sa, remembered: [playerRef(x)], chosenNumber: n }, nodes(sa.face, svar)); }; // once per player, as Forge
    seats.forEach((x, i) => run(p.ChooseNumberSubAbility, [x], nums[i])); // each player with their own number (Goblin Game)
    if (p.RememberHighest === 'True') sa.remembered.push(...seats.filter((x, i) => nums[i] === hi).map(playerRef)); // Menacing Ogre
    run(p.Highest, seats.filter((x, i) => nums[i] === hi), hi);
    run(p.NotLowest, seats.filter((x, i) => nums[i] !== lo), lo);
    run(p.Lowest, seats.filter((x, i) => nums[i] === lo), lo);
    const branch = hi === lo ? p.MatchedAbility : p.UnmatchedAbility; // "if they match …, otherwise …" (Expert-Level Safe)
    if (branch) execute(s, sa, nodes(sa.face, branch));
    return;
  }
  const n = p.Random === 'True' ? min + int(s, max - min + 1) : ask(s, { seat, kind: 'number', prompt: 'Zahl wählen', min, max,
    default: p.AILogic === 'Damnation' ? Math.max(min, Math.min(s.battlefield.filter(id => s.objs[id].ctrl === seat).length, s.players[seat].life - 1)) // keep all permanents, survive the life loss (Choice of Damnations)
      : p.Max != null && !/Life/.test(p.Max) ? max : min }); // Max$ LifeTotal: the life to pay, not all of it by default (Plague of Vermin)
  if (p.Random === 'True') log(s, `Zufällig gewählt: ${n}`);
  setChosen(s, sa, 'number', sa.chosenNumber = n); // "cmcEQChosen"
});

/** "Choose odd or even" (Mutinous Massacre): cmcChosenEvenOdd reads it; zero is even. */
effect('ChooseEvenOdd', ['Defined'], (s, sa, p) => {
  const [seat = sa.ctrl] = affectedPlayers(s, sa, p);
  const [i] = ask(s, { seat, kind: 'mode', prompt: 'Gerade oder ungerade?', options: [{ i: 0, label: 'gerade' }, { i: 1, label: 'ungerade' }], min: 1, max: 1, default: [0] });
  log(s, `${s.players[seat].name} wählt ${i ? 'ungerade' : 'gerade'}`);
  setChosen(s, sa, 'evenOdd', i);
});

/**
 * Fact or Fiction: a separator splits the cards, the chooser picks a pile (ChosenPile/UnchosenPile run on the piles). ValidCards$ + Zone$: all such
 * cards of the defined (or targeted) player, who chooses by default ("separate all permanents target player controls …", Liliana of the Veil).
 */
effect('TwoPiles', ['Defined', 'DefinedCards', 'Separator', 'Chooser', 'ChosenPile', 'UnchosenPile', 'ValidCards', 'Zone', 'FaceDown', 'RememberChosen', 'DefinedPiles', 'KeepRemembered'], (s, sa, p) => { // KeepRemembered$: Remembered is restored anyway
  const [owner = sa.ctrl] = affectedPlayers(s, sa, p);
  const zone = ZONES[p.Zone || 'Battlefield'];
  const piles = p.DefinedPiles?.split(',').map(d => defined(s, sa, d.trim()).filter(r => typeof r === 'number' && s.objs[r])); // "two face-down piles" made earlier (Hostile Negotiations)
  const cards = piles ? piles.flat() : p.ValidCards ? (zone === 'battlefield' ? s.battlefield.filter(id => s.objs[id].ctrl === owner) : s.players[owner][zone]).filter(id => valid(s, id, p.ValidCards, sa))
    : defined(s, sa, p.DefinedCards || 'Remembered').filter(r => typeof r === 'number' && s.objs[r]);
  const opps = opponents(s, sa.ctrl).map(playerRef);
  const seatFor = (d, fallback, what) => (d === 'Opponent' ? (opps.length ? seatOf(ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Welcher Gegner ${what}?`, options: opps, min: 1, max: 1, default: opps.slice(0, 1) })[0]) : sa.ctrl)
    : d === 'You' ? sa.ctrl : d ? defined(s, sa, d).filter(isPlayerRef).map(seatOf)[0] ?? fallback : fallback);
  const sep = seatFor(p.Separator, sa.ctrl, 'teilt die Karten'), chooser = seatFor(p.Chooser, owner, 'wählt den Stapel');
  const pile1 = piles ? piles[0] : ask(s, { seat: sep, kind: 'choose', prompt: 'Stapel 1 bilden (der Rest ist Stapel 2)', options: cards, min: 0, max: cards.length, default: cards.slice(0, 1) });
  const pile2 = piles ? piles[1] || [] : cards.filter(id => !pile1.includes(id));
  // FaceDown$ True: both piles face down, One: the first (Fortune's Favor); the chooser sees only how many cards a face-down pile has
  const name = ids => ((p.FaceDown === 'True' || (p.FaceDown === 'One' && ids === pile1)) ? `${ids.length} verdeckte Karte(n)` : ids.map(id => ch(s, s.objs[id]).name || 'verdeckte Karte').join(', ') || '(leer)');
  log(s, `Stapel 1: ${name(pile1)} · Stapel 2: ${name(pile2)}`);
  const [i] = ask(s, { seat: chooser, kind: 'mode', prompt: 'Stapel wählen', options: [{ i: 0, label: name(pile1) }, { i: 1, label: name(pile2) }], min: 1, max: 1, default: [pile1.length >= pile2.length ? 0 : 1] });
  const [chosen, other] = i === 0 ? [pile1, pile2] : [pile2, pile1];
  for (const [key, ids] of [[p.ChosenPile, chosen], [p.UnchosenPile, other]]) {
    if (!key) continue;
    const keep = sa.remembered;
    sa.remembered = ids;
    execute(s, sa, nodes(sa.face, key));
    sa.remembered = keep;
  }
  if (p.RememberChosen === 'True') sa.remembered.push(...chosen);
});

// --- counters, tokens, players ------------------------------------------------------------------------------------
effect('PutCounterAll', ['ValidCards', 'CounterType', 'CounterNum', 'CounterType2', 'CounterNum2', 'ValidCards2', 'Placer', 'RememberPut', 'ValidZone'], (s, sa, p) => {
  const n = amount(s, sa, p.CounterNum ?? 1), n2 = p.CounterType2 || p.ValidCards2 ? amount(s, sa, p.CounterNum2 ?? p.CounterNum ?? 1) : 0;
  const second = p.ValidCards2 && s.battlefield.filter(id => valid(s, id, p.ValidCards2, sa)); // the second counters go on these instead (Ajani: "a loyalty counter on each other planeswalker")
  const zone = ZONES[p.ValidZone] || 'battlefield'; // "put two time counters on each suspended card" (Dust of Moments: in exile)
  for (const id of zone === 'battlefield' ? allValid(s, sa, p) : (['exile', 'stack', 'command'].includes(zone) ? [...s[zone]] : s.players.flatMap(pl => pl[zone])).filter(id => valid(s, id, p.ValidCards, sa))) {
    const actor = s.actor; // Placer$ Controller/Owner: each permanent's controller (owner) puts them ("put on it by a player")
    if (p.Placer) s.actor = p.Placer === 'Owner' ? s.objs[id].owner : p.Placer === 'Controller' ? s.objs[id].ctrl : defined(s, sa, p.Placer).filter(isPlayerRef).map(seatOf)[0] ?? actor;
    let put;
    try { put = addCounters(s, id, p.CounterType, n); if (n2 && !second) addCounters(s, id, p.CounterType2, n2); } finally { s.actor = actor; if (s.actor === undefined) delete s.actor; } // "two +1/+1 counters and a flying counter" (Guide of Souls)
    if (p.RememberPut && put > 0) sa.remembered.push(id);
  }
  for (const id of second || []) addCounters(s, id, p.CounterType2 ?? p.CounterType, n2);
});

effect('Proliferate', ['RememberPut', 'Amount'], (s, sa, p) => { // 701.34a; Amount$: "proliferate twice"
  for (let k = p.Amount ? amount(s, sa, p.Amount) : 1; k > 0; k--) for (let i = zoneHooks.replacingNumber?.(s, 'Proliferate', sa.ctrl, 1) ?? 1; i > 0; i--) proliferate(s, sa, p); // 614.1: "proliferate twice instead" (Tekuthal)
});
const playerCounters = pl => Object.fromEntries([['POISON', pl.poison || 0], ...Object.entries(pl.counters || {})].filter(([, n]) => n > 0));
function proliferate(s, sa, p) {
  const opts = [...s.battlefield.filter(id => Object.values(s.objs[id].counters || {}).some(n => n > 0)),
    ...s.players.filter(pl => !pl.lost && Object.keys(playerCounters(pl)).length).map(pl => playerRef(pl.seat))];
  const mine = opts.filter(r => (isPlayerRef(r) ? seatOf(r) !== sa.ctrl || Object.keys(playerCounters(s.players[sa.ctrl])).some(k => k !== 'POISON' && k !== 'RAD') : s.objs[r].ctrl === sa.ctrl && !s.objs[r].counters.M1M1));
  const pick = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Vermehren: beliebig viele wählen', options: opts, min: 0, max: opts.length, default: mine });
  s.events.push({ type: 'Proliferate', player: sa.ctrl }); // "whenever you proliferate" (also with nothing chosen)
  for (const r of pick) {
    if (isPlayerRef(r)) { // 701.34a: one more of each kind, also rad, experience, energy (122.1)
      const pl = s.players[seatOf(r)];
      for (const kind of Object.keys(playerCounters(pl))) {
        const k = zoneHooks.addingCounters?.(s, r, kind, 1, {}) ?? 1;
        if (k > 0) { if (kind === 'POISON') pl.poison += k; else pl.counters[kind] += k; s.events.push({ type: 'CounterAdded', card: r, kind, amount: k, by: sa.ctrl }); }
      }
      continue;
    }
    for (const [kind, n] of Object.entries(s.objs[r].counters)) if (n > 0) addCounters(s, r, kind, 1);
    if (p.RememberPut) sa.remembered.push(r);
  }
}

// 702.95a Soulbond: pair Defined with one creature of ValidCards you control ("you may"); 702.95c: nothing if either isn't valid any more
effect('Bond', ['Defined', 'ValidCards'], (s, sa, p) => {
  const ok = id => { const o = s.objs[id]; return o?.zone === 'battlefield' && o.pairedWith == null && o.ctrl === sa.ctrl && is(ch(s, o), 'Creature'); };
  for (const id of defined(s, sa, p.Defined).filter(ok)) {
    const with_ = s.battlefield.filter(x => x !== id && ok(x) && valid(s, x, p.ValidCards, sa));
    const [m] = with_.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Seelenbund: ${ch(s, s.objs[id]).name} koppeln mit?`, options: with_, min: 0, max: 1, default: [with_[0]] }) : [];
    if (m == null) continue;
    s.objs[id].pairedWith = m; s.objs[m].pairedWith = id;
    log(s, `${ch(s, s.objs[id]).name} und ${ch(s, s.objs[m]).name} sind gekoppelt`);
  }
});
effect('Investigate', ['Num', 'Defined'], (s, sa, p) => { // 701.36a; each investigation is an event ("whenever you investigate")
  for (const seat of affectedPlayers(s, sa, p, 'You')) for (let i = amount(s, sa, p.Num ?? 1); i > 0; i--) { createTokens(s, [{ def: '@c_a_clue_draw', n: 1 }], seat); s.events.push({ type: 'Investigated', player: seat }); }
});

effect('RemoveFromCombat', ['Defined', 'RememberRemovedFromCombat', 'UnblockCreaturesBlockedOnlyBy'], (s, sa, p) => { // 506.4
  const only = p.UnblockCreaturesBlockedOnlyBy ? defined(s, sa, p.UnblockCreaturesBlockedOnlyBy) : []; // "creatures it was blocking that had become blocked by only that creature become unblocked" (Balduvian Warlord)
  for (const a of only.length && s.combat ? Object.values(s.combat.attackers) : []) if (a.blockers.length === 1 && only.includes(a.blockers[0])) a.unblock = true; // shortcut: its current blockers, not all it had this combat
  for (const id of affectedObjects(s, sa, p, 'Targeted')) if (s.combat && (s.combat.attackers[id] || s.combat.blockers[id])) {
    removeFromCombat(s, id);
    if (p.RememberRemovedFromCombat) sa.remembered.push(id);
  }
  for (const a of Object.values(s.combat?.attackers || {})) if (a.unblock) { delete a.unblock; a.blocked = false; }
});
// "then it blocks an attacking creature of your choice" (Balduvian Warlord, False Orders): blocking by an effect, not declared (509.3b's way)
effect('Block', ['DefinedAttacker', 'DefinedBlocker'], (s, sa, p) => {
  const [att] = defined(s, sa, p.DefinedAttacker).filter(id => s.combat?.attackers[id]);
  for (const id of defined(s, sa, p.DefinedBlocker).filter(id => s.objs[id]?.zone === 'battlefield' && is(ch(s, s.objs[id]), 'Creature'))) if (att != null) enterBlocking(s, id, att);
});

effect('Poison', ['Defined', 'Num'], (s, sa, p) => { for (const seat of affectedPlayers(s, sa, p)) addPoison(s, seat, amount(s, sa, p.Num ?? 1)); }); // 122.1f

effect('LosesGame', ['Defined'], (s, sa, p) => { for (const seat of affectedPlayers(s, sa, p)) if (!zoneHooks.cantLose?.(s, seat)) leave(s, seat, 'verliert das Spiel'); }); // 104.3
// 104.2a: a player who wins makes every other player lose; "can't win" / "can't lose" (Platinum Angel) stop it
effect('WinsGame', ['Defined'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p, 'You')) if (!s.players[seat].lost && !zoneHooks.cantWin?.(s, seat)) for (const o of living(s)) if (o !== seat && !s.over && !zoneHooks.cantLose?.(s, o)) leave(s, o, `${s.players[seat].name} gewinnt das Spiel`);
});

effect('GameDrawn', [], s => { if (s.over) return; s.over = true; s.winner = null; log(s, 'Unentschieden.'); }); // 104.4c: "the game is a draw" (Divine Intervention)

effect('RevealHand', ['Defined', 'Look', 'RememberRevealed', 'ImprintRevealed', 'RememberRevealedPlayer'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    const hand = s.players[seat].hand;
    if (p.Look !== 'True') log(s, `${s.players[seat].name} zeigt: ${hand.map(id => ch(s, s.objs[id]).name).join(', ') || '(leer)'}`);
    else if (seat !== sa.ctrl) { // only the looking player sees the cards; the log just says that they looked
      log(s, `${s.players[sa.ctrl].name} sieht sich die Hand von ${s.players[seat].name} an`);
      ask(s, { seat: sa.ctrl, kind: 'look', prompt: `Hand von ${s.players[seat].name}`, options: [...hand], default: true });
    }
    if (p.RememberRevealed) sa.remembered.push(...hand);
    if (p.RememberRevealedPlayer) sa.remembered.push(playerRef(seat)); // "if they do" / "if you do" read who revealed (Kuroki, Liar's Pendulum)
    if (p.ImprintRevealed === 'True' && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...hand);
  }
});

/** Reveal cards from a hand (701.20a): chosen, at random, defined or all matching cards. */
effect('Reveal', ['Defined', 'RevealValid', 'RevealDefined', 'RevealAllValid', 'Random', 'AnyNumber', 'NumCards', 'Optional', 'RememberRevealed', 'RevealToAll', 'RevealTitle'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    const hand = s.players[seat].hand, ok = hand.filter(id => !p.RevealValid || valid(s, id, p.RevealValid, sa));
    if (!hand.length) continue;
    let shown;
    if (p.Random) { const left = [...ok]; shown = Array.from({ length: Math.min(n, left.length) }, () => left.splice(int(s, left.length), 1)[0]); }
    else if (p.RevealDefined) shown = defined(s, sa, p.RevealDefined).filter(r => !isPlayerRef(r) && obj(s, r)); // fuzz 124: the drawn card may already be gone (Inquisitor Eisenhorn)
    else if (p.RevealAllValid) shown = hand.filter(id => valid(s, id, p.RevealAllValid, sa));
    else {
      const max = p.AnyNumber ? ok.length : Math.min(n, ok.length), min = p.AnyNumber || p.Optional ? 0 : max;
      shown = max ? ask(s, { seat, kind: 'choose', prompt: p.RevealTitle || 'Karte(n) aufdecken', options: ok, min, max, default: ok.slice(0, max) }) : [];
    }
    log(s, `${s.players[seat].name} zeigt: ${shown.map(id => ch(s, obj(s, id)).name).join(', ') || '(nichts)'}`);
    if (p.RememberRevealed) sa.remembered.push(...shown);
  }
});

/** "If …, do A. Otherwise, do B." (Forge BranchEffect). */
effect('Branch', ['BranchConditionSVar', 'BranchConditionSVarCompare', 'TrueSubAbility', 'FalseSubAbility', 'Defined'], (s, sa, p) => { // Defined$: only describes whom it is about
  const cmp = p.BranchConditionSVarCompare || 'GE1';
  const next = CMP[cmp.slice(0, 2)](amount(s, sa, p.BranchConditionSVar), amount(s, sa, cmp.slice(2))) ? p.TrueSubAbility : p.FalseSubAbility;
  if (next) execute(s, sa, nodes(sa.face, next));
});

/** Runs a sub-ability with a number stored in an SVar ("for each flip you won …"). */
function runWith(s, sa, key, svar, n) {
  if (svar) sa.svars = { ...sa.svars, [svar]: String(n) };
  if (key) execute(s, sa, nodes(sa.face, key));
}

/** 701.30: clash with an opponent: both reveal their top card, each may put it on the bottom (APNAP), the higher mana value wins. */
effect('Clash', ['Defined', 'WinSubAbility', 'OtherwiseSubAbility', 'RememberClasher'], (s, sa, p) => {
  const opps = p.Defined ? defined(s, sa, p.Defined).filter(isPlayerRef).map(seatOf).filter(x => x !== sa.ctrl && !s.players[x].lost) : opponents(s, sa.ctrl); // "clash with defending player" (Marvo)
  if (!opps.length) return;
  const [opp] = opps.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Abwägen: mit welchem Gegner?', options: opps.map(playerRef), min: 1, max: 1, default: [playerRef(opps[0])] }).map(seatOf) : opps;
  const seats = apnap(s).filter(x => x === sa.ctrl || x === opp), top = Object.fromEntries(seats.map(x => [x, s.players[x].library[0]]));
  const mv = x => (top[x] != null ? ch(s, s.objs[top[x]]).cmc : -1), name = x => (top[x] != null ? ch(s, s.objs[top[x]]).name : 'nichts');
  log(s, `Abwägen: ${seats.map(x => `${s.players[x].name} deckt ${name(x)} auf`).join(', ')}`);
  const bottom = seats.filter(x => top[x] != null && ask(s, { seat: x, kind: 'yesno', prompt: `Abwägen: ${name(x)} (Manawert ${mv(x)}) unter deine Bibliothek legen?`, default: false }));
  for (const x of bottom) move(s, top[x], 'library', { pos: 'bottom' }); // 701.30c: at the same time
  const won = mv(sa.ctrl) > mv(opp); // 701.30d: higher than all other revealed cards
  for (const x of seats) s.events.push({ type: 'Clashed', player: x, won: x === sa.ctrl ? won : mv(opp) > mv(sa.ctrl) });
  log(s, won ? `${s.players[sa.ctrl].name} gewinnt das Abwägen` : `${s.players[sa.ctrl].name} gewinnt das Abwägen nicht`);
  if (p.RememberClasher) sa.remembered.push(playerRef(opp)); // "that opponent"
  runWith(s, sa, won ? p.WinSubAbility : p.OtherwiseSubAbility);
});

/** 706: roll dice; the result (natural result plus modifiers, 706.2) picks a line of the results table (706.3a). */
export function rollDice(s, sa, p) { // 706; also the RollDice<n/sides/X> cost (Clay Golem)
  const sides = amount(s, sa, p.Sides ?? 6), n = amount(s, sa, p.Amount ?? 1), mod = amount(s, sa, p.Modifier ?? 0);
  const table = (p.ResultSubAbilities || '').split(',').filter(Boolean).map(x => x.trim().split(':'));
  const inRange = (k, r) => { const [a, b = a] = k.split('-'); return +a <= r && r <= +b; };
  const run = r => { const hit = table.find(([k]) => k !== 'Else' && inRange(k, r)) || table.find(([k]) => k === 'Else'); if (hit) runWith(s, sa, hit[1]); };
  const totals = [];
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    const more = { ignore: +(p.IgnoreLower || 0) }, k = zoneHooks.replacingNumber?.(s, 'RollDice', seat, n, more) ?? n; // 614.1: "roll that many dice plus one and ignore the lowest roll" (Barbarian Class)
    const all = Array.from({ length: k }, () => 1 + int(s, sides)), low = [...all].sort((a, b) => a - b).slice(0, more.ignore);
    const rolls = all.filter(r => { const i = low.indexOf(r); return i < 0 || (low.splice(i, 1), false); }), total = rolls.reduce((a, b) => a + b, mod); // 706.6: an ignored roll never happened
    log(s, `${s.players[seat].name} würfelt (W${sides}): ${all.join(' + ')}${rolls.length < n ? `, zählt: ${rolls.join(' + ')}` : ''}${mod ? ` ${mod > 0 ? '+' : '−'} ${Math.abs(mod)}` : ''}${rolls.length > 1 || mod ? ` = ${total}` : ''}`);
    // shortcut: a modifier counts toward a single die's result only; with several dice the triggers see natural results
    const dice = thisTurn(s).dice ||= {}; // "whenever you roll your third die each turn" (Resolute Veggiesaur)
    for (const r of rolls) s.events.push({ type: 'RolledDie', player: seat, sides, natural: r, result: rolls.length === 1 ? r + mod : r, number: dice[seat] = (dice[seat] || 0) + 1 });
    s.events.push({ type: 'RolledDieOnce', player: seat, result: total, results: rolls.length === 1 ? [total] : rolls });
    if (p.ResultSVar) sa.svars = { ...sa.svars, [p.ResultSVar]: String(total) };
    if (p.DifferentResults) sa.svars = { ...sa.svars, DifferentResults: String(new Set(rolls).size) }; // "for each different result" (Circuits Act)
    if (p.EvenOddResults) sa.svars = { ...sa.svars, EvenResults: String(rolls.filter(r => r % 2 === 0).length), OddResults: String(rolls.filter(r => r % 2).length) }; // "for each odd result …" (Clown Car)
    if (p.NoteDoubles) sa.svars = { ...sa.svars, Doubles: String(new Set(rolls).size < rolls.length ? 1 : 0) }; // "if you rolled doubles" (Celebr-8000)
    if (p.MaxRollsResults) sa.svars = { ...sa.svars, MaxRolls: String(rolls.filter(r => r === sides).length) }; // "if you rolled 6 on seven dice" (Luck Bobblehead)
    if (p.ChosenSVar) { // "roll two d12 and choose one result" (Reckless Endeavor): the other result(s) go to OtherSVar$
      const [i] = rolls.length > 1 ? ask(s, { seat, kind: 'mode', prompt: 'Welches Ergebnis wählen?', options: rolls.map((r, j) => ({ i: j, label: String(r) })), min: 1, max: 1, default: [rolls.indexOf(Math.max(...rolls))] }) : [0];
      sa.svars = { ...sa.svars, [p.ChosenSVar]: String(rolls[i] ?? 0), ...(p.OtherSVar && { [p.OtherSVar]: String(rolls.reduce((a, r, j) => a + (j === i ? 0 : r), 0)) }) };
    }
    totals.push([seat, total]);
    if (p.SubsForEach) rolls.forEach(run); else run(p.UseHighestRoll ? Math.max(...rolls) + mod : total); // "ignore all but the highest roll" (Iron Mastiff)
  }
  if (p.RememberHighestPlayer) { const top = Math.max(...totals.map(([, t]) => t)); sa.remembered.push(...totals.filter(([, t]) => t === top).map(([seat]) => playerRef(seat))); } // Chaos Dragon
}
effect('RollDice', ['ETB', 'Sides', 'Amount', 'Modifier', 'ResultSubAbilities', 'ResultSVar', 'Defined', 'SubsForEach', 'IgnoreLower', 'EvenOddResults', 'MaxRollsResults', 'DifferentResults', 'ChosenSVar', 'OtherSVar', 'RememberHighestPlayer', 'NoteDoubles', 'UseHighestRoll'], rollDice);

/** 705: flip coins. Calling heads or tails is no real choice (either call wins half the time), so the engine draws win or loss directly (705.2). */
effect('FlipCoin', ['Flipper', 'Defined', 'NoCall', 'Amount', 'WinSubAbility', 'LoseSubAbility', 'HeadsSubAbility', 'TailsSubAbility', 'FlipUntilYouLose', 'RememberWinner', 'RememberLoser', 'RememberNumber', 'RememberResult', 'ForEachPlayer'], flipCoin);
export function flipCoin(s, sa, p) {
  if (p.ForEachPlayer) { // "flip a coin for each opponent you have … 3 damage to that opponent" (Mutalith Vortex Beast): one flip each, that player remembered
    const had = sa.remembered;
    try { for (const r of defined(s, sa, p.ForEachPlayer).filter(isPlayerRef)) { sa.remembered = [r]; flipCoin(s, sa, { ...p, ForEachPlayer: undefined }); } } finally { sa.remembered = had; }
    return;
  }
  const flippers = p.Flipper || p.Defined ? defined(s, sa, p.Flipper || p.Defined).filter(isPlayerRef).map(seatOf) : [sa.ctrl], n = amount(s, sa, p.Amount ?? 1);
  for (const seat of flippers) {
    let wins = 0, losses = 0;
    // Krark's Thumb (614.1a): "instead flip two coins and ignore one"; each more Thumb doubles again
    const coins = 2 ** activeStatics(s, 'FlipCoinDoubler').filter(({ st, sa: x }) => !st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, x)).length;
    const heads = activeStatics(s, 'FlipCoinMod').some(({ st, sa: x }) => st.Result === 'True' && (!st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, x))); // Edgar's Two-Headed Coin: heads, and won
    if (s.turn) { const f = (thisTurn(s).flips ||= {}); f[seat] = (f[seat] || 0) + 1; } // Count$YouFlipThisTurn: after the check above (the first time each turn)
    for (let i = 0; i < n || (p.FlipUntilYouLose && !losses); i++) { // "flip until you lose a flip"
      const flips = heads ? [true] : Array.from({ length: coins }, () => int(s, 2) === 0);
      const won = flips.every(x => x === flips[0]) ? flips[0]
        : ask(s, { seat, kind: 'yesno', prompt: `${coins} Münzen: ${p.NoCall ? 'Kopf' : 'gewonnenen Wurf'} behalten? (sonst ${p.NoCall ? 'Zahl' : 'verlorenen'})`, default: true });
      if (won) wins++; else losses++;
      s.events.push({ type: 'FlippedCoin', player: seat, result: p.NoCall ? (won ? 'Heads' : 'Tails') : won ? 'Win' : 'Lose' }); // 705.2: no call, nobody wins
    }
    s.events.push({ type: 'FlippedCoinOnce', player: seat });
    const who = s.players[seat].name;
    log(s, p.NoCall ? `${who} wirft eine Münze: ${wins ? 'Kopf' : 'Zahl'}${n > 1 ? ` (${wins}× Kopf, ${losses}× Zahl)` : ''}`
      : `${who} ${wins + losses > 1 ? `gewinnt ${wins} von ${wins + losses} Münzwürfen` : wins ? 'gewinnt den Münzwurf' : 'verliert den Münzwurf'}`);
    if (p.RememberResult === 'True') sa.coinFlips = { ...sa.coinFlips, [playerRef(seat)]: wins ? 'Heads' : 'Tails' }; // read by FlippedTails; shortcut: the last of several flips
    if (p.NoCall) {
      if (wins) runWith(s, sa, p.HeadsSubAbility, p.Amount && 'X', wins);
      if (losses) runWith(s, sa, p.TailsSubAbility, p.Amount && 'X', losses);
      continue;
    }
    if (p.RememberNumber) sa.rememberedNumber = p.RememberNumber === 'Wins' ? wins : losses; // "for each flip you won": Count$RememberedNumber
    if (wins) { if (p.RememberWinner) sa.remembered.push(playerRef(seat)); runWith(s, sa, p.WinSubAbility, 'Wins', wins); }
    if (losses) { if (p.RememberLoser) sa.remembered.push(playerRef(seat)); runWith(s, sa, p.LoseSubAbility, 'Losses', losses); }
  }
}

/** 701.47a amass [type] N: with no Army, create a 0/0 black [type] Army token first; then N +1/+1 counters on an Army you control, which becomes a [type] too. */
// 701.53a: create an Incubator token with N +1/+1 counters (111.10i); shortcut: the counters are put on right after it enters
effect('Incubate', ['Amount', 'Times', 'Defined'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p, 'You')) for (let i = 0; i < amount(s, sa, p.Times ?? 1); i++)
    for (const id of createTokens(s, [{ def: '@incubator_c_0_0_a_phyrexian', n: 1 }], seat)) addCounters(s, id, 'P1P1', amount(s, sa, p.Amount ?? 0));
});

effect('Amass', ['Type', 'Num', 'RememberAmass', 'Defined'], (s, sa, p) => {
  const [seat] = affectedPlayers(s, sa, p, 'You'), type = p.Type;
  if (seat == null) return;
  const armies = () => s.battlefield.filter(id => s.objs[id].ctrl === seat && hasSubtype(ch(s, s.objs[id]), 'Army'));
  if (!armies().length) { const key = `@b_0_0_${type.toLowerCase()}_army`; createTokens(s, [{ def: def(key) ? key : '@b_0_0_army', n: 1 }], seat); }
  const opts = armies();
  if (!opts.length) return;
  const [id] = opts.length > 1 ? ask(s, { seat, kind: 'choose', prompt: 'Armee wählen', options: opts, min: 1, max: 1, default: opts.slice(0, 1) }) : opts;
  addCounters(s, id, 'P1P1', amount(s, sa, p.Num ?? 1));
  if (!hasSubtype(ch(s, s.objs[id]), type)) s.effects.push({ ts: s.ts++, ids: [id], mod: { AddType: [type] }, until: null });
  if (p.RememberAmass) sa.remembered.push(id);
});

/** 701.15a goad: until your next turn the creature attacks each combat if able and attacks a player other than you if able (see combat.js). */
effect('MustBlock', ['Defined', 'DefinedAttacker', 'Duration', 'BlockAllDefined'], (s, sa, p) => { // "target creature blocks this creature this turn if able" (509.1c)
  const att = defined(s, sa, p.DefinedAttacker || 'Self').filter(id => s.objs[id]?.zone === 'battlefield');
  const by = (p.Defined ? defined(s, sa, p.Defined) : sa.targets[sa.cur] || []).filter(id => s.objs[id]?.zone === 'battlefield');
  for (const id of by) s.objs[id].mustBlock = { attackers: att, turn: s.turn.n }; // shortcut: "until end of combat" is kept for the turn, and BlockAllDefined$ asks for one of them, not all
});
effect('Goad', ['Defined', 'Duration', 'RememberGoaded'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    if (s.objs[id]?.zone !== 'battlefield') continue;
    s.effects.push({ ts: s.ts++, ids: [id], mod: {}, goad: sa.ctrl, ...(p.Duration ? lasting(s, sa, p.Duration) : { until: `next:${sa.ctrl}` }) });
    if (p.RememberGoaded) sa.remembered.push(id);
    log(s, `${ch(s, s.objs[id]).name} wird aufgestachelt`);
  }
});

effect('BecomeMonarch', ['Defined'], (s, sa, p) => becomeMonarch(s, affectedPlayers(s, sa, p, 'You')[0])); // 726.1

/** Remembering and imprinting without another effect (Forge BookkeepingEffect; RememberObjects$ is handled for every node). */
// NoteCards$ … NoteCardsFor$ Money: notes on the Defined$ players ("for each player who chose money": Player.NotedForMoney); shortcut: GenericChoice Secretly$ shows the choices to all
support(...['Fame', 'Fortune', 'Money', 'Friends', 'Secrets', 'Silence', 'Snitch', 'Discard', 'Stargate'].flatMap(k => [`valid:NotedFor${k}`, `count:PlayerCountOpponents.HasPropertyNotedFor${k}`]), 'api:GenericChoice.Secretly');
effect('Bookkeeping', ['Defined', 'ImprintCards', 'ForgetObjects', 'ForgetImprinted', 'RememberAll', 'RememberZone', 'NoteCards', 'NoteCardsFor', 'ClearNotedCardsFor'], (s, sa, p) => {
  const host = s.objs[sa.src], refs = v => defined(s, sa, v), z = ZONE[p.RememberZone || 'Battlefield'];
  if (p.Defined && (p.NoteCardsFor || p.ClearNotedCardsFor)) for (const seat of refs(p.Defined).filter(isPlayerRef).map(seatOf)) {
    const pl = s.players[seat];
    if (p.NoteCards && p.NoteCardsFor) (pl.noted ||= {})[p.NoteCardsFor] = [...(pl.noted[p.NoteCardsFor] || []), ...refs(p.NoteCards).filter(r => !isPlayerRef(r))];
    if (p.ClearNotedCardsFor && pl.noted) for (const k of p.ClearNotedCardsFor.split(',')) delete pl.noted[k.trim()];
  }
  if (p.RememberAll) sa.remembered.push(...(['graveyard', 'hand', 'library'].includes(z) ? s.players.flatMap(pl => pl[z]) : s[z]).filter(id => valid(s, id, p.RememberAll, sa)));
  if (p.ImprintCards && host) (host.imprinted ||= []).push(...refs(p.ImprintCards).filter(r => !isPlayerRef(r)));
  if (p.ForgetImprinted && host?.imprinted) { const gone = refs(p.ForgetImprinted); host.imprinted = host.imprinted.filter(r => !gone.includes(r)); }
  if (p.ForgetObjects) { const gone = refs(p.ForgetObjects); sa.remembered = sa.remembered.filter(r => !gone.includes(r)); }
});

/** 500.7: extra turns directly after this one; the most recently created is taken first (see beginTurn). */
effect('AddTurn', ['SkipUntap', 'NumTurns', 'Defined', 'ExtraTurnDelayedTrigger', 'ExtraTurnDelayedTriggerExecute'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    if (s.players[seat].dummy) continue; // dummies take no turns
    const n = amount(s, sa, p.NumTurns ?? 1);
    for (let i = 0; i < n; i++) {
      (s.extraTurns ||= []).push(seat);
      if (p.SkipUntap === 'True') (s.extraSkipUntap ||= []).push(s.extraTurns.length - 1); // "skip the untap step of that turn" (Savor the Moment)
      if (!p.ExtraTurnDelayedTrigger) continue;
      const t = { ...svarParams(sa.svars[p.ExtraTurnDelayedTrigger]) }; // "at the beginning of that turn's end step …": armed when that turn begins (beginTurn)
      if (p.ExtraTurnDelayedTriggerExecute) t.Execute = p.ExtraTurnDelayedTriggerExecute;
      s.delayed.push({ t, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex, svars: null, remembered: [...sa.remembered], number: null, extraSlot: s.extraTurns.length - 1 });
    }
    log(s, `${s.players[seat].name} erhält ${n > 1 ? `${n} zusätzliche Züge` : 'einen zusätzlichen Zug'}`);
  }
});

/** 701.66a earthbend N: the land becomes a 0/0 creature with haste, N +1/+1 counters; when it dies or is exiled, it returns tapped under your control. */
effect('Earthbend', ['Num'], (s, sa, p) => {
  const id = affectedObjects(s, sa, p).find(r => s.objs[r]?.zone === 'battlefield');
  if (id == null) return;
  s.effects.push({ ts: s.ts++, ids: [id], mod: modOf(s, sa, { SetPower: '0', SetToughness: '0', AddType: 'Creature', AddKeyword: 'Haste' }), until: null });
  addCounters(s, id, 'P1P1', amount(s, sa, p.Num ?? 1));
  s.delayed.push({ t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard,Exile', ValidCard: 'Card.IsRemembered', Execute: 'EarthbendReturn' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex,
    svars: { EarthbendReturn: 'DB$ ChangeZone | Defined$ TriggeredNewCardLKICopy | Origin$ Graveyard,Exile | Destination$ Battlefield | Tapped$ True | GainControl$ True' }, remembered: [id], number: null });
});

/** "… gains protection from the color of your choice until end of turn" (702.16); ProtectionAll: "creatures you control gain …" (those there now, 611.2c). */
const TYPE_NAME = { Artifact: 'Artefakte', Battle: 'Schlachten', Creature: 'Kreaturen', Enchantment: 'Verzauberungen', Instant: 'Spontanzauber', Kindred: 'Stammeskarten', Land: 'Länder', Planeswalker: 'Planeswalker', Sorcery: 'Hexereien' }; // 300.1
const protection = (s, sa, p) => {
  let qs = p.Gains.split(',').map(x => x.trim());
  if (p.Gains === 'ChosenColor') qs = [Object.keys(COLOR).find(k => COLOR[k] === chosenOf(s, sa).color)];
  if (p.Gains === 'TargetedCardColor') qs = Object.keys(COLOR).filter(k => (sa.targetsFor() || []).some(r => !isPlayerRef(r) && s.objs[r] && ch(s, s.objs[r]).colors.includes(COLOR[k]))); // "protection from the colors of that spell" 
  if (p.Gains === 'Choice') {
    const opts = p.Choices.split(',').flatMap(c => (c.trim() === 'AnyColor' ? Object.keys(COLOR) : c.trim() === 'CardType' ? Object.keys(TYPE_NAME) : [c.trim()])); // "the card type of your choice" (Pippin)
    const ids = affectedObjects(s, sa, p), foe = ids.length ? prominentFoe(s, sa.ctrl) : null;
    const seat = p.Choser === 'Controller' && s.objs[ids[0]] ? s.objs[ids[0]].ctrl : sa.ctrl; // "the color of its controller's choice" (Pale Wayfarer)
    const [i] = ask(s, { seat, kind: 'mode', prompt: 'Schutz vor …', options: opts.map((q, i) => ({ i, label: COLOR[q] ? COLOR_NAME[COLOR[q]] : q === 'colorless' ? 'farblos' : TYPE_NAME[q] || q })), min: 1, max: 1,
      default: [Math.max(0, opts.findIndex(q => COLOR[q] === foe))] });
    qs = [opts[i]];
  }
  const ids = p.ValidCards ? s.battlefield.filter(id => valid(s, id, p.ValidCards, sa)) : affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield');
  const players = p.ValidPlayers ? defined(s, sa, p.ValidPlayers).filter(isPlayerRef).map(seatOf) : []; // "you and permanents you control gain protection" (Faith's Shield): statics.js playerKeywords
  if (players.length && qs.length) s.effects.push({ ts: s.ts++, ids: [], players, mod: { AddKeyword: qs.map(q => `Protection from ${q}`) }, ...lasting(s, sa, p.Duration) });
  if (!ids.length || !qs.length) return;
  s.effects.push({ ts: s.ts++, ids, mod: { AddKeyword: qs.map(q => `Protection from ${q}`) }, ...lasting(s, sa, p.Duration) });
  log(s, `${ids.map(id => ch(s, s.objs[id]).name).join(', ')}: Schutz vor ${qs.map(q => (COLOR[q] ? COLOR_NAME[COLOR[q]] : TYPE_NAME[q] || q)).join(', ')}`);
};
effect('Protection', ['Gains', 'Choices', 'Defined', 'Duration', 'Choser'], protection);
effect('ProtectionAll', ['Gains', 'Choices', 'ValidCards', 'Duration', 'ValidPlayers'], protection);
/** The most common color among opponents' permanents: a sensible default for "protection from a color". */
function prominentFoe(s, seat) {
  const n = {};
  for (const id of s.battlefield) if (s.objs[id].ctrl !== seat) for (const c of ch(s, s.objs[id]).colors) n[c] = (n[c] || 0) + 1;
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] ?? 'W';
}

/** 614.10: "target player skips their next untap step", "… their next combat phase" (Phase$); Duration$: only this turn, EndOfTurn: every one this turn (game.js skip). */
const SKIP_STEPS = { Untap: ['untap'], Upkeep: ['upkeep'], Draw: ['draw'], Main: ['main1', 'main2'], BeginCombat: ['begincombat', 'attackers', 'blockers', 'firststrike', 'damage', 'endcombat'], End: ['end'] };
effect('SkipTurn', ['NumTurns', 'Defined'], (s, sa, p) => { for (const seat of affectedPlayers(s, sa, p)) s.players[seat].skipTurns = (s.players[seat].skipTurns || 0) + amount(s, sa, p.NumTurns ?? 1); }); // 614.10 (game.js beginTurn)
support('duration:NextThisTurn'); // only SkipPhase uses it (Moment of Silence)
effect('SkipPhase', ['Step', 'Phase', 'Defined', 'Duration'], (s, sa, p) => {
  const steps = SKIP_STEPS[p.Step || p.Phase];
  if (!steps || (p.Duration && !['EndOfTurn', 'NextThisTurn'].includes(p.Duration))) throw new Error(`SkipPhase ${p.Step || p.Phase} ${p.Duration || ''} nicht unterstützt`);
  for (const seat of affectedPlayers(s, sa, p)) (s.players[seat].skips ||= []).push({ steps, ...(p.Duration && { turn: s.turn.n }), ...(p.Duration === 'EndOfTurn' && { all: true }) });
});

/** Designations (Forge AlterAttribute): prepared (723.3), suspected (701.60), solved (702.169). Activate$ False removes one. */
effect('AlterAttribute', ['Attributes', 'Defined', 'Activate'], (s, sa, p) => {
  const on = p.Activate !== 'False';
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (p.Attributes === 'Plotted' && o?.zone === 'exile' && on) { o.plotted = s.turn.n; s.events.push({ type: 'BecomesPlotted', card: id, player: o.owner }); continue; } // 702.170: its owner may cast it on a later turn
    if (o?.zone !== 'battlefield') continue;
    for (const a of p.Attributes.split(',').map(x => x.trim())) {
      if (a === 'Prepared') prepare(s, o, on);
      else if (a === 'Suspected') {
        const had = s.effects.some(e => e.suspect && e.ids.includes(id));
        if (on && !had && activeStatics(s, 'CantBeSuspected').some(({ st, sa: x }) => valid(s, id, st.ValidCard || 'Card.Self', x))) continue; // "can't become suspected" (Airtight Alibi)
        if (on && !had) s.effects.push({ ts: s.ts++, ids: [id], mod: { AddKeyword: ['Menace', "CARDNAME can't block."] }, suspect: true, until: null }); // 701.60c, d
        if (!on) s.effects = s.effects.filter(e => !(e.suspect && e.ids.includes(id)));
        if (on !== had) log(s, `${ch(s, o).name} ist ${on ? 'verdächtig' : 'nicht mehr verdächtig'}`);
      } else if (a === 'Solved') { if (on && !o.solved) log(s, `${ch(s, o).name} ist gelöst`); o.solved = on; }
      else if (a === 'Harnessed') { if (on && !o.harnessed) log(s, `${ch(s, o).name} ist entfesselt`); o.harnessed = on; } // Infinity Stones: its ∞ ability is active
      else if (a === 'Saddled') { if (!on) delete o.saddled; else { const first = o.saddled !== s.turn.n; o.saddled = s.turn.n; s.events.push({ type: 'BecomesSaddled', card: o.id, first }); } } // 702.171b: "becomes saddled until end of turn" (Guidelight Matrix)
      else throw new Error(`AlterAttribute ${a} nicht unterstützt`);
    }
  }
});
/** 723.3a, c: a permanent with a prepare spell becomes prepared: a copy of the prepare spell waits in exile, its controller may cast it. */
function prepare(s, o, on) {
  if (!on) { delete o.prepared; return; } // the copy ceases to exist (sba.js)
  if (def(o.def)?.mode !== 'Prepare' || o.prepared != null) return;
  const c = newObj(s, { card: null, def: o.def, face: 1, owner: o.ctrl, ctrl: o.ctrl, zone: 'exile', copy: true, prepareOf: o.id });
  s.exile.push(c.id);
  o.prepared = c.id;
  log(s, `${ch(s, o).name} ist vorbereitet`);
}
support('static:CantBeSuspected', 'static:CantBeSuspected.ValidCard', 'attr:Prepared', 'attr:Suspected', 'attr:Solved', 'attr:Harnessed', 'attr:Saddled', 'attr:Plotted');
support('trig:Phase.ThisTurn', 'definedkw:ChosenColor', 'definedkw:ChosenType', 'definedkw:ChosenPlayer', 'definedkw:TargetedPlayer', 'definedkw:Opponent', 'definedkw:You', 'definedkw:RememberedController.Opponent'); // the delayed trigger of an extra turn (AddTurn) watches that turn only

effect('TapOrUntap', ['Defined', 'Tapper'], (s, sa, p) => {
  const seat = (p.Tapper && defined(s, sa, p.Tapper).filter(isPlayerRef).map(seatOf)[0]) ?? sa.ctrl; // "that player may tap or untap target permanent" (Curse of Inertia)
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (o) o.tapped = ask(s, { seat, kind: 'yesno', prompt: `${ch(s, o).name} tappen? (Nein: enttappen)`, default: !o.tapped });
  }
});

// --- the stack: casting during resolution, copies ------------------------------------------------------------------
const playerOf = (s, sa, v) => (v ? defined(s, sa, v).filter(isPlayerRef).map(seatOf)[0] : null) ?? sa.ctrl;

/** "You may cast a spell with mana value 5 or less from your hand without paying its mana cost" (608.2g, 118.9). */
/** 707.12: a copy of a card, made in the card's zone, owned by the player who will cast it; if it isn't cast it ceases to exist (704.5e). */
function cardCopy(s, id, seat) {
  const o = s.objs[id], c = newObj(s, { card: null, def: o.def, face: o.face || 0, owner: seat, ctrl: seat, zone: o.zone, copy: true });
  (['hand', 'graveyard', 'library'].includes(o.zone) ? s.players[o.owner][o.zone] : s[o.zone]).push(c.id);
  return c.id;
}
/** "… and mana of any type can be spent to cast that spell" (Tinybones): the card carries the conversion while it is checked and cast (statics.js convertMana; cast() moves it along). */
function convWhile(s, id, conv, fn) {
  if (!conv || !s.objs[id]) return fn();
  s.objs[id].manaConversion = conv;
  try { return fn(); } finally { if (s.objs[id]) delete s.objs[id].manaConversion; }
}
// Destination$: Forge's PlayEffect ignores it (Alaundo the Seer)
effect('Play', ['Destination', 'ZoneRegardless', 'CopyFromChosenName', 'Valid', 'ValidSA', 'ValidZone', 'WithoutManaCost', 'Amount', 'Controller', 'Optional', 'Defined', 'Suspended', 'RememberPlayed', 'ForgetPlayed', 'ImprintPlayed', 'ReplaceGraveyard', 'ReplaceGraveyardValid', 'CopyCard', 'ShowCardToActivator', 'ForgetRemembered', 'ShowCards', 'AllowRepeats', 'WithTotalCMC', 'ManaConversion', 'PlayCost', 'PlayReduceCost'], (s, sa, p) => { // ShowCards$: the choice shows the options already // ShowCardToActivator$: the exiled card is visible anyway
  const seat = playerOf(s, sa, p.Controller), free = p.WithoutManaCost === 'True', zones = (p.ValidZone || 'Hand').split(',').map(z => z.trim().toLowerCase()); // "from your graveyard and/or hand"
  if (p.CopyFromChosenName === 'True') { // "create a copy of the card with the chosen name. You may cast the copy" (Garth One-Eye): a new card copy in exile (707.12; 704.5e ends it if it isn't cast)
    const name = chosenOf(s, sa).name, d = name && def(key(name));
    if (!d) return;
    const c = newObj(s, { card: null, def: d.key, face: 0, owner: seat, ctrl: seat, zone: 'exile', copy: true });
    s.exile.push(c.id);
    if (!hooks.castNow(s, seat, c.id, { free, check: true }) || !ask(s, { seat, kind: 'yesno', prompt: `Kopie von ${name} wirken?`, default: true })) return;
    hooks.castNow(s, seat, c.id, { free });
    return;
  }
  const copies = p.ZoneRegardless === 'True' && p.CopyCard === 'True'; // "create a copy of the card with the noted name" (Magar): of the card as it last was, wherever it is now; made in exile (707.12)
  const pool = copies ? defined(s, sa, p.Defined).filter(r => typeof r === 'number' && obj(s, r)).map(r => { const c = newObj(s, { card: null, def: obj(s, r).def, face: 0, owner: seat, ctrl: seat, zone: 'exile', copy: true }); s.exile.push(c.id); return c.id; })
    : p.Defined ? defined(s, sa, p.Defined).filter(r => typeof r === 'number') : p.ValidTgts ? sa.targets[sa.cur] || [] : zones.flatMap(zone => (zone === 'exile' ? s.exile : s.players.flatMap(pl => pl[zone] || [])));
  const ok = pool.filter(id => s.objs[id] && (!p.Valid || valid(s, id, p.Valid, sa)) && (!p.ValidSA || valid(s, id, p.ValidSA.replace(/\bSpell\b/g, 'Card'), sa))
    && convWhile(s, id, p.ManaConversion, () => hooks.castNow(s, seat, id, { free, check: true, cost: p.PlayCost, reduce: p.PlayReduceCost ? amount(s, sa, p.PlayReduceCost) : 0 })));
  const cap = p.WithTotalCMC != null ? amount(s, sa, p.WithTotalCMC) : null, mv = ids => ids.reduce((a, id) => a + (ch(s, s.objs[id]).cmc || 0), 0);
  const repeats = p.AllowRepeats === 'True' && p.CopyCard === 'True'; // the same card may be copied again (Mnemonic Deluge: three copies)
  const n = p.Amount === 'All' ? ok.length : repeats ? (ok.length ? amount(s, sa, p.Amount ?? 1) : 0) : Math.min(amount(s, sa, p.Amount ?? 1), ok.length);
  if (!n) return;
  const pick = repeats ? Array.from({ length: n }, (_, i) => ask(s, { seat, kind: 'choose', prompt: `Kopie ${i + 1} von ${n} wirken${free ? ' (ohne Manakosten)' : ''}`, options: ok, min: p.Optional === 'True' ? 0 : 1, max: 1, default: ok.slice(0, 1), none: 'Nicht wirken' })).flat()
    : ask(s, { seat, kind: 'choose', prompt: `Karte wirken${free ? ' (ohne Manakosten)' : ''}${cap != null ? ` (zusammen Manawert ≤ ${cap})` : ''}`, options: ok, min: p.Optional === 'True' ? 0 : n, max: n, none: 'Nicht wirken',
      default: cap == null ? ok.slice(0, n) : ok.slice(0, n).reduce((out, id) => (mv([...out, id]) <= cap ? [...out, id] : out), []), validate: v => (cap != null && mv(v) > cap ? `Zusammen höchstens Manawert ${cap}` : null) }); // Invoke Calamity
  for (const orig of pick) if (s.objs[orig] && (c => convWhile(s, c, p.ManaConversion, () => hooks.castNow(s, seat, c, { free, cost: p.PlayCost, reduce: p.PlayReduceCost ? amount(s, sa, p.PlayReduceCost) : 0, extra: { ...(p.Suspended === 'True' && { suspended: true }), ...(p.ReplaceGraveyard === 'Exile' && (!p.ReplaceGraveyardValid || valid(s, c, p.ReplaceGraveyardValid, sa)) && { exileInstead: true }) } })))(p.CopyCard === 'True' && !copies ? cardCopy(s, orig, seat) : orig)) { // the spell just cast
    if (p.RememberPlayed) sa.remembered.push(s.stack.at(-1));
    if (p.ForgetRemembered) sa.remembered = []; // only once a card was played (Forge)
    if (p.ForgetPlayed) sa.remembered = sa.remembered.filter(r => r !== orig); // Commander Spock: a cast card isn't drawn or put onto the battlefield too
    if (p.ImprintPlayed && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(s.stack.at(-1));
  }
});

/** 707.10: put copies of a spell or ability on the stack; with MayChooseTarget the copy's controller may choose new targets (707.10c). */
effect('CopySpellAbility', ['DefinedTarget', 'Defined', 'Amount', 'MayChooseTarget', 'Controller', 'Optional', 'UnlessAI', 'RememberCopies', 'NonLegendary', 'SetColor', 'AddTypes', 'SetPower', 'SetToughness', 'SetLoyalty', 'CopyForEachCanTarget', 'ChooseOnlyOne', 'CantCopy', 'RememberNewCard'], (s, sa, p) => { // UnlessAI$: a hint for Forge's AI
  const to = playerOf(s, sa, p.Controller), n = amount(s, sa, p.Amount ?? 1);
  // a copy that may copy itself again (Chain of Smog) defaults to no, so default answers end the chain
  if (p.Optional === 'True' && !ask(s, { seat: to, kind: 'yesno', prompt: 'Kopieren?', default: !s.objs[sa.id]?.copy })) return;
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (o?.zone !== 'stack') continue;
    const cant = treeOf(o)[0]?.p.CantCopy === 'True' || (!o.ability && (def(o.def)?.faces[o.face || 0]?.statics || []).some(st => st.Mode === 'CantBeCopied')); // "This ability can't be copied" (Gogo), "This spell can't be copied" (See Double)
    if (cant) { log(s, `${o.name || ch(s, o).name} kann nicht kopiert werden`); continue; }
    if (p.CopyForEachCanTarget) { // Zada: a copy for each other such object the spell could target, each copy targeting a different one
      const node = treeOf(o).find(x => x.p.ValidTgts && o.targets?.[x.key]?.length), osa = runtime(s, o);
      if (!node) continue;
      osa.chain = [node.key];
      let each = targetOptions(s, osa, node.p, false).filter(r => !o.targets[node.key].includes(r) && typeof r === 'number' && valid(s, r, p.CopyForEachCanTarget, sa));
      if (p.ChooseOnlyOne === 'True' && each.length > 1) each = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Für welche Kreatur kopieren?', options: each, min: 1, max: 1, default: [each[0]] }); // "choose one of those creatures" (Beamsplitter Mage)
      for (const t of each) {
        const { id: _, ts: __, ...rest } = structuredClone(o);
        const c = newObj(s, { ...rest, card: null, ctrl: to, owner: to, copy: !o.ability, ts: s.ts++, targets: { ...rest.targets, [node.key]: [t] } });
        s.stack.push(c.id);
        s.events.push(o.ability ? { type: 'AbilityCopy', ability: c.id, source: o.src, player: to } : { type: 'SpellCopy', card: c.id, player: to }); // 707.10: copied, not cast (Magecraft)
        log(s, `${s.players[to].name} kopiert ${o.ability ? o.name : ch(s, o).name} → ${ch(s, s.objs[t]).name}`);
      }
      continue;
    }
    const k = zoneHooks.replacingNumber?.(s, 'CopySpell', to, n, { spell: id }) ?? n; // "copy it that many times plus an additional time" (Twinning Staff)
    for (let i = 0; i < k; i++) {
      const { id: _, ts: __, ...rest } = structuredClone(o);
      const ex = { ...(p.NonLegendary === 'True' && { NonLegendary: true }), ...(p.SetLoyalty === 'Casualty' && { SetLoyalty: obj(s, o.sacrificed?.[0])?.p ?? 0 }), ...((p.SetColor || p.AddTypes || p.SetPower) && modOf(s, sa, { SetColor: p.SetColor, AddType: p.AddTypes, SetPower: p.SetPower, SetToughness: p.SetToughness })) }; // SetPower: "except the copy is a 1/1 Spirit" (Donal) // 707.10: "except it isn't legendary", "except that the copy is red" (Fork), "is an artifact" (Tawnos)
      const c = newObj(s, { ...rest, card: null, ctrl: to, owner: to, copy: !o.ability, ts: s.ts++, ...(Object.keys(ex).length && { copyMod: { ...rest.copyMod, ...ex } }) });
      if (p.DefinedTarget) { const t = defined(s, sa, p.DefinedTarget)[0], k = Object.keys(c.targets || {}).find(x => c.targets[x].length); if (t != null && k) c.targets = { ...c.targets, [k]: [t] }; } // "copy that spell. The copy targets Ivy"
      s.stack.push(c.id);
      s.events.push(o.ability ? { type: 'AbilityCopy', ability: c.id, source: o.src, player: to } : { type: 'SpellCopy', card: c.id, player: to }); // 707.10: copied, not cast (Magecraft)
      if (p.RememberCopies === 'True' || p.RememberNewCard === 'True') sa.remembered.push(c.id);
      log(s, `${s.players[to].name} kopiert ${o.ability ? o.name : ch(s, o).name}`);
      if (p.MayChooseTarget !== 'True' || !Object.keys(c.targets || {}).length) continue;
      if (!ask(s, { seat: to, kind: 'yesno', prompt: 'Neue Ziele für die Kopie wählen?', default: false })) continue;
      const csa = runtime(s, c), keep = c.targets; // 707.10c: the old targets are preselected, any of them may stay
      csa.targets = {};
      try { chooseTargets(s, csa, treeOf(c), to, null, keep); c.targets = csa.targets; } catch (e) { if (!(e instanceof Illegal) || e instanceof BadAnswer) throw e; }
    }
  }
});

/** "Double the value of X" (Unbound Flourishing): Value$ "Defined>Expression" is read with that spell as the source. */
effect('ChangeX', ['Defined', 'Value'], (s, sa, p) => {
  const [, expr] = p.Value.split('>');
  for (const id of affectedObjects(s, sa, p)) { const o = s.objs[id]; if (o?.zone === 'stack') o.x = amount(s, { ...sa, src: id, x: o.x }, expr); }
});
/** "Gain control of target spell" (Commandeer, Spelljack-style, Invert Polarity): the spell's controller changes; a permanent spell enters under that player (608.3). */
/** Spells and abilities these effects act on: "Targeted" is the targeted spell anywhere in the chain, as Forge reads it (Sudden Substitution also targets a creature after it). */
const stackTargets = (s, sa, p) => {
  const near = affectedObjects(s, sa, p, 'Targeted').filter(id => s.objs[id]?.zone === 'stack');
  return near.length || (p.Defined && p.Defined !== 'Targeted') ? near : Object.values(sa.targets).flat().filter(r => !isPlayerRef(r) && s.objs[r]?.zone === 'stack');
};
effect('ControlSpell', ['Remember', 'Defined', 'Mode', 'NewController'], (s, sa, p) => {
  if (p.Mode === 'Exchange') { // "exchange control of CARDNAME and that spell" (Perplexing Chimera)
    const [sp] = stackTargets(s, sa, p), me = s.objs[sa.src];
    if (!sp || me?.zone !== 'battlefield' || s.objs[sp].ctrl === me.ctrl) return;
    const theirs = s.objs[sp].ctrl;
    s.objs[sp].ctrl = me.ctrl;
    gainControl(s, sa, {}, me.id, theirs);
    log(s, `${s.players[s.objs[sp].ctrl].name} übernimmt ${ch(s, s.objs[sp]).name}`);
    if (p.Remember) sa.remembered.push(me.id, sp); // "if you do"
    return;
  }
  if (p.Mode !== 'Gain') throw new Error(`ControlSpell ${p.Mode} nicht unterstützt`);
  const to = p.NewController ? defined(s, sa, p.NewController).filter(isPlayerRef).map(seatOf)[0] : sa.ctrl;
  for (const id of stackTargets(s, sa, p)) if (to != null) { s.objs[id].ctrl = to; log(s, `${s.players[to].name} übernimmt ${s.objs[id].name || ch(s, s.objs[id]).name}`); }
});
/**
 * 115.7: choose new targets for a spell or ability on the stack; the player of this effect chooses, the old targets are preselected.
 * shortcut: "change the target" (without Optional$) may also keep it (115.7a wants a different one if possible); upgrade with a validate
 */
effect('ChangeTargets', ['TargetRestriction', 'RandomTarget', 'RandomTargetRestriction', 'Chooser', 'Defined', 'Optional', 'TargetType', 'DefinedMagnet', 'ChangeSingleTarget', 'ConditionTargetValidTargeting', 'ConditionTargetsSingleTarget'], (s, sa, p) => {
  const who = (p.Chooser && defined(s, sa, p.Chooser).filter(isPlayerRef).map(seatOf)[0]) ?? sa.ctrl; // "the spell's controller may choose new targets" (Sudden Substitution)
  for (const id of stackTargets(s, sa, p)) {
    const o = s.objs[id];
    if (o?.zone !== 'stack' || !Object.keys(o.targets || {}).length) continue;
    const now = [...new Set(Object.values(o.targets).flat().map(String))];
    if (p.ConditionTargetsSingleTarget === 'True' && now.length !== 1) continue; // "if target spell has only one target and that target is a creature" (Meddle)
    if (p.ConditionTargetValidTargeting && !now.some(r => valid(s, r, p.ConditionTargetValidTargeting, sa))) continue; // "if it targets you or a permanent you control" (Emissary of Grudges)
    if (p.DefinedMagnet) { magnet(s, sa, o, defined(s, sa, p.DefinedMagnet)[0]); continue; }
    if (p.RandomTarget === 'True') { randomTargets(s, sa, o, p.RandomTargetRestriction); continue; }
    if (p.Optional === 'True' && !ask(s, { seat: who, kind: 'yesno', prompt: `Neue Ziele für ${o.ability ? o.name : ch(s, o).name} wählen?`, default: true })) continue;
    const osa = runtime(s, o), keep = o.targets;
    osa.targets = {};
    const only = p.TargetRestriction && (r => p.TargetRestriction.split(',').some(v => valid(s, r, v.trim(), sa)) && !(p.ConditionTargetsSingleTarget === 'True' && now.includes(String(r)))); // "the new target must be a player" (Rebound); 115.7a "change that spell's target": to another one
    const from = s.events.length;
    try { chooseTargets(s, osa, treeOf(o), who, null, keep, false, only); o.targets = osa.targets; } catch (e) { if (!(e instanceof Illegal) || e instanceof BadAnswer) throw e; }
    for (const ev of s.events.slice(from)) if (ev.type === 'BecomesTarget') ev.cause = sa.src; // chosen by this effect, not by the spell (Psychic Battle: its own changes don't trigger it)
  }
});

/** "Choose a new target for the copy at random from among other players and permanents you don't control" (Chef's Kiss): each target anew, from the legal ones. */
function randomTargets(s, sa, o, restriction) {
  const osa = runtime(s, o), targets = { ...o.targets };
  for (const { key, p } of treeOf(o)) {
    if (!o.targets[key]?.length) continue;
    osa.chain = [key];
    const opts = targetOptions(s, osa, p).filter(r => !restriction || restriction.split(',').some(v => valid(s, r, v.trim(), sa)));
    if (opts.length) targets[key] = o.targets[key].map(() => opts[int(s, opts.length)]); // shortcut: two targets of one slot may land on the same, upgrade for a card with TargetMax > 1
  }
  o.targets = targets;
  log(s, `${o.name || ch(s, o).name}: neue Ziele zufällig`);
}

/** 115.7d "change a target of target spell or ability to this": one target becomes it, if it could be that target; else nothing changes. */
function magnet(s, sa, o, to) {
  if (to == null || !s.objs[to]) return;
  const osa = runtime(s, o), slots = [];
  for (const { key, p } of treeOf(o)) {
    if (!o.targets[key]?.length || o.targets[key].some(r => String(r) === String(to))) continue;
    osa.chain = [key];
    if (targetOptions(s, osa, p).some(r => String(r) === String(to))) slots.push(...o.targets[key].map((r, i) => ({ key, i, r })));
  }
  if (!slots.length) return;
  const name = r => (isPlayerRef(r) ? s.players[seatOf(r)].name : ch(s, s.objs[r]).name);
  const [k] = slots.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Welches Ziel ändern?', options: slots.map((x, i) => ({ i, label: name(x.r) })), min: 1, max: 1, default: [0] }) : [0];
  const { key, i, r } = slots[k];
  o.targets = { ...o.targets, [key]: o.targets[key].map((x, j) => (j === i ? to : x)) };
  log(s, `Ziel geändert: ${name(r)} → ${name(to)}`);
  s.events.push({ type: 'BecomesTarget', target: to, source: o.src, sa: o.id, spell: !o.ability });
}

// --- turn structure, transforming ----------------------------------------------------------------------------------
const PHASE_STEPS = { Beginning: ['untap', 'upkeep', 'draw'], Upkeep: ['upkeep'], Combat: ['begincombat', 'attackers', 'blockers', 'firststrike', 'damage', 'endcombat'],
  Main: ['main2'], Main1: ['main2'], Main2: ['main2'], End: ['end', 'cleanup'], 'End of Turn': ['end'] }; // 505.1a: an additional main phase is a postcombat main phase; 513.1: an additional end step
const PHASE_OF = { untap: 'Beginning', upkeep: 'Beginning', draw: 'Beginning', main1: 'Main', main2: 'Main', begincombat: 'Combat', attackers: 'Combat', blockers: 'Combat',
  firststrike: 'Combat', damage: 'Combat', endcombat: 'Combat', end: 'End', cleanup: 'End' };
const LAST_STEP = { Beginning: 'draw', Combat: 'endcombat', EndCombat: 'endcombat', End: 'cleanup', Upkeep: 'upkeep', 'End of Turn': 'end', Main2: 'main2' };

/** 500.8: "after this phase, there is an additional combat phase (followed by an additional main phase)". */
effect('AddPhase', ['ExtraPhase', 'AfterPhase', 'FollowedBy', 'ConditionPhases', 'ExtraPhaseDelayedTrigger', 'ExtraPhaseDelayedTriggerExecute', 'NumPhases', 'ConditionFirstCombat', 'BeforeFirstPostCombatMainEnd'], (s, sa, p) => {
  if (p.BeforeFirstPostCombatMainEnd === 'True' && thisTurn(s).postMainsDone) return; // World at War: the first postcombat main phase is already over
  if (p.ConditionFirstCombat === 'True' && (thisTurn(s).combats || 0) > 1) return; // "if it's the first combat phase of the turn" (Tifa)
  if (p.ConditionPhases && !p.ConditionPhases.split(',').some(ph => ph === PHASE_OF[s.turn.step] || ph.toLowerCase() === s.turn.step)) return;
  const one = [...(PHASE_STEPS[p.ExtraPhase] || []), ...(p.FollowedBy ? PHASE_STEPS[p.FollowedBy] || [] : [])];
  const steps = Array(Math.max(1, amount(s, sa, p.NumPhases ?? 1))).fill(one).flat(); // "two additional combat phases"
  if (!steps.length) throw new Error(`Zusätzliche Phase ${p.ExtraPhase} nicht unterstützt`);
  // the added steps follow the end of the named phase, by default of the current one ("this step" for an upkeep step)
  const after = p.AfterPhase ? (p.AfterPhase === 'Main' ? s.turn.step : LAST_STEP[p.AfterPhase]) : p.ExtraPhase === 'Upkeep' ? s.turn.step
    : PHASE_OF[s.turn.step] === 'Main' ? s.turn.step : LAST_STEP[PHASE_OF[s.turn.step]];
  (s.turn.added ||= []).push({ after, steps });
  // "at the beginning of that combat": the next such step this turn is the added one, as it follows the current phase
  // shortcut: a second added phase queued before it would take the trigger, upgrade when a card needs both
  if (p.ExtraPhaseDelayedTrigger) s.delayed.push({ t: { ...paramsOf(sa.face, p.ExtraPhaseDelayedTrigger), Execute: p.ExtraPhaseDelayedTriggerExecute }, src: sa.src, ctrl: sa.ctrl,
    def: sa.def, face: sa.faceIndex, svars: null, remembered: [...sa.remembered], thisTurn: true, after: null, number: null, ...(p.AfterPhase === 'Main2' && !thisTurn(s).postMainsDone && { afterPostMain: true }) });
});

/** 701.27a transform: a double-faced permanent turns to its other face; it stays the same object (701.27c). */
// 701.42a, 713.1a: exile this and a permanent you own and control named Secondary$, then they enter as one object (the back face of this card)
effect('Meld', ['Name', 'Primary', 'Secondary', 'SecondaryType', 'Tapped', 'Attacking'], (s, sa, p) => {
  const seat = sa.ctrl, host = s.objs[sa.src], target = s.combat?.attackers[sa.src]?.target; // Attacking$: what this attacked (Mishra)
  const named = s.battlefield.filter(id => { const o = s.objs[id], c = ch(s, o); return o.ctrl === seat && o.owner === seat && c.name === p.Secondary && is(c, p.SecondaryType || 'Creature'); });
  if (host?.zone !== 'battlefield' || !named.length) return;
  const [sec] = named.length > 1 ? ask(s, { seat, kind: 'choose', prompt: `Verschmelzen: welche ${p.Secondary}?`, options: named, min: 1, max: 1, default: [named[0]] }) : named;
  const a = move(s, host.id, 'exile'), b = move(s, sec, 'exile');
  if (a?.zone !== 'exile' || b?.zone !== 'exile' || ch(s, a).name !== p.Primary || ch(s, b).name !== p.Secondary) return; // 701.42c: they stay where they are
  const n = move(s, a.id, 'battlefield', { ctrl: seat, face: 1, tapped: p.Tapped === 'True' });
  if (!n) return;
  vanish(s, b.id);
  n.melded = b.card; // two cards, one permanent; zones.js puts both where it goes (713.8)
  if (p.Attacking === 'True' && target != null) enterAttacking(s, n.id, seat, target);
  log(s, `${p.Primary} und ${p.Secondary} verschmelzen zu ${ch(s, n).name}`);
});
support('mode:Meld');

effect('SetState', ['Mandatory', 'Defined', 'Mode', 'Optional', 'Choices', 'ChoiceTitle', 'RememberChanged', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'MinAmount', 'Amount', 'RevealFirst', 'ValidNewFace'], (s, sa, p) => {
  if (!['Transform', 'TurnFaceDown', 'TurnFaceUp', 'Flip'].includes(p.Mode)) throw new Error(`SetState ${p.Mode} nicht unterstützt`);
  if (p.Optional === 'True' && p.RevealFirst !== 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: { Transform: 'Verwandeln?', TurnFaceDown: 'Verdecken?', TurnFaceUp: 'Aufdecken?' }[p.Mode], default: true })) return; // "you may transform it"
  const opts = p.Choices && s.battlefield.filter(id => valid(s, id, p.Choices, sa)); // "turn a face-down creature you control face up" (Ugin's Mastery)
  const most = p.Amount ? Math.min(opts?.length ?? 0, amount(s, sa, p.Amount)) : 1; // "choose any number of Human Werewolves you control" (Tovolar)
  for (const id of opts ? (opts.length && most ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: p.ChoiceTitle || 'Wählen', options: opts, min: Math.min(most, +(p.MinAmount ?? 1)), max: most, default: opts.slice(0, most) }) : []) : affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (o?.zone !== 'battlefield') continue;
    if (p.Mode === 'TurnFaceDown') { // 708.2a: a 2/2 without name or text; same object, counters and attachments stay
      if (o.hidden) continue;
      log(s, `${ch(s, o).name}: verdeckt`);
      Object.assign(o, { hidden: { def: o.def, face: o.face }, def: faceDownKey(p), face: 0 }); // "It's a 2/2 Cyberman artifact creature"
      s.events.push({ type: 'TurnFaceDown', card: id });
      continue;
    }
    if (p.Mode === 'TurnFaceUp') { // 708.8: without paying a morph cost (no megamorph counter, 702.37b)
      if (!o.hidden || zoneHooks.cantTurnFaceUp?.(s, o)) continue;
      if (p.RevealFirst === 'True') { // "reveal target face-down permanent. If it's a creature card, you may turn it face up" (Hauntwoods Shrieker); shortcut: ValidNewFace$ as a card type word
        const f = def(o.hidden.def)?.faces[o.hidden.face || 0];
        log(s, `Verdeckte Karte wird gezeigt: ${f?.name || '?'}`);
        if (!f || (p.ValidNewFace && !f.types.includes(p.ValidNewFace)) || (p.Optional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${f.name} aufdecken?`, default: true }))) continue;
      }
      Object.assign(o, o.hidden);
      delete o.hidden;
      log(s, `${ch(s, o).name}: aufgedeckt`);
      zoneHooks.turnedFaceUp?.(s, o);
      s.objs[id].faceUpTurn = s.turn.n; s.events.push({ type: 'TurnFaceUp', card: id, by: sa.ctrl }); // the effect's controller turns it up
      continue;
    }
    if (p.Mode === 'Flip') { // 710.4: one way; same object (counters, damage, attachments stay)
      if (def(o.def)?.mode !== 'Flip' || o.face) continue;
      o.face = 1;
      log(s, `${def(o.def).faces[0].name}: umgedreht zu ${ch(s, o).name}`);
      continue;
    }
    if (def(o.def)?.mode !== 'DoubleFaced' || cantTransform(s, id)) continue; // 701.27d; "can't transform" (Immerwolf)
    o.face = o.face ? 0 : 1;
    log(s, `${ch(s, o).name}: verwandelt`);
    zoneHooks.transformed?.(s, o);
    s.events.push({ type: 'Transformed', card: id });
    if (p.RememberChanged === 'True') sa.remembered.push(id); // "if it transforms this way"
  }
});
effect('ClassLevelUp', ['ClassLevelUp'], (s, sa, p) => { // 717.2a
  const o = s.objs[sa.src];
  if (o?.zone !== 'battlefield') return;
  o.classLevel = +p.ClassLevelUp;
  s.events.push({ type: 'ClassLevelGained', card: o.id, level: o.classLevel });
});
effect('DayTime', ['Value'], (s, sa, p) => setDayTime(s, p.Value === 'Switch' ? 'Switch' : p.Value.toLowerCase())); // 732.1
support('kw:Daybound', 'kw:Nightbound');
effect('TargetOnly', ['ImprintCards', 'Origin', 'Choices'], (s, sa, p) => { // Origin$: where the targets are (TgtZone$ chooses them); Choices$: a leftover next to ValidTgts$ (Curious Herd), the target is the choice // only chooses targets; its sub-abilities use them (ParentTarget)
  if (p.ImprintCards && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...defined(s, sa, p.ImprintCards).filter(r => !isPlayerRef(r))); // Goblin Welder
});

/** 702.26: phase out (phaseOut in zones.js); they phase in during their controller's next untap step (502.1). */
effect('Phases', ['Defined', 'AnyNumber', 'AllValid', 'WontPhaseInNormal', 'Tapped', 'PhaseInOrOut', 'RememberAffected'], (s, sa, p) => {
  if (p.PhaseInOrOut === 'True') { // Oubliette: what it phased out phases in (tapped), what is on the battlefield phases out
    for (const id of affectedObjects(s, sa, p)) if (s.objs[id]?.zone === 'phased') { phaseInObj(s, id); if (p.Tapped === 'True') s.objs[id].tapped = true; } else if (s.objs[id]?.zone === 'battlefield') phaseOut(s, id);
    return;
  }
  let ids = p.AllValid ? s.battlefield.filter(id => valid(s, id, p.AllValid, sa)) : affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield'); // AllValid$: "each creature target player controls"
  if (p.AnyNumber === 'True') ids = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Beliebig viele ausphasen', options: ids, min: 0, max: ids.length, default: ids });
  if (ids.length) log(s, `Phasen aus: ${ids.map(id => ch(s, s.objs[id]).name).join(', ')}`);
  for (const id of ids.filter(id => !ids.includes(s.objs[id].attachedTo))) { phaseOut(s, id); if (p.WontPhaseInNormal === 'True') s.objs[id].noPhaseIn = true; } // 702.26h: with what it's attached to, only indirectly
  if (p.RememberAffected === 'True') sa.remembered.push(...ids);
});

support('mode:DoubleFaced', 'mode:Flip', 'setstate:Flip', 'setstate:Transform', 'setstate:TurnFaceDown', 'setstate:TurnFaceUp');

// 702.112a renown N: "if it isn't renowned, put N +1/+1 counters on it and it becomes renowned" (checked again on resolution)
effect('Renown', ['Num'], (s, sa, p) => {
  const o = s.objs[sa.src];
  if (o?.zone !== 'battlefield' || o.renowned) return;
  addCounters(s, o.id, 'P1P1', amount(s, sa, p.Num));
  o.renowned = true;
  s.events.push({ type: 'BecomeRenowned', card: o.id });
});

// 702.165a backup: the target gains the abilities printed after backup until end of turn (the card's svar, applied to the target)
effect('Backup', ['Abilities'], (s, sa, p) => {
  const q = svarParams(sa.face.svars[p.Abilities] || '');
  if (q) execute(s, sa, [{ key: p.Abilities, p: { ...q, Defined: 'Targeted' } }]);
});

// 702.154a enlist: tap up to one untapped creature you control that isn't attacking and could attack (haste or since your turn began); remembered for "add its power"
// shortcut: done by the attack trigger, not while attackers are declared; opponents may respond before the creature is tapped
effect('Enlist', [], (s, sa) => {
  const opts = s.battlefield.filter(id => { const o = s.objs[id]; return id !== sa.src && o.ctrl === sa.ctrl && !o.tapped && is(ch(s, o), 'Creature') && !s.combat?.attackers?.[id] && !tapSick(s, o); });
  if (!opts.length) return;
  const best = opts.reduce((a, b) => ((ch(s, s.objs[b]).p || 0) > (ch(s, s.objs[a]).p || 0) ? b : a));
  const [id] = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Einberufen: eine nicht angreifende Kreatur tappen und ihre Stärke dazuzählen?', options: opts, min: 0, max: 1, default: (ch(s, s.objs[best]).p || 0) > 0 ? [best] : [] });
  if (id == null) return;
  tap(s, id);
  sa.remembered.push(id);
  s.events.push({ type: 'Enlisted', card: sa.src, enlisted: id }); // 702.154c: it enlists that creature; shortcut: paid as the trigger resolves, not as it attacks (Aradesh's intervening if)
});

// 723.1: end the turn: exile every spell on the stack (abilities cease to exist), no more combat, straight on to the cleanup step (Sundial of the Infinite, Time Stop)
effect('EndTurn', ['Defined', 'Optional'], (s, sa, p) => {
  const who = p.Defined ? defined(s, sa, p.Defined).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl; // "the player whose turn it is may end the turn" (Obeka)
  if (p.Optional === 'True' && !ask(s, { seat: who, kind: 'yesno', prompt: 'Den Zug beenden?', default: true })) return;
  for (const id of [...s.stack].reverse()) { if (!s.objs[id]) continue; if (s.objs[id].ability) { s.stack.splice(s.stack.indexOf(id), 1); delete s.objs[id]; } else move(s, id, 'exile'); } // 723.1a
  s.combat = null; // 723.1b
  Object.assign(s.turn, { queue: [], added: [], resume: STEPS.indexOf('cleanup'), ending: true }); // 723.1d: no one gets priority; also no added phases
  log(s, 'Der Zug endet.');
});

/** 725.2: end the combat phase (Mandate of Peace): pending triggers vanish, the stack is exiled, combat ends without its end step, then the next phase. */
effect('EndCombatPhase', [], s => {
  const combat = ['begincombat', 'attackers', 'blockers', 'firststrike', 'damage', 'endcombat'];
  if (!combat.includes(s.turn.step)) return; // 725.2g
  s.pending.length = 0; // 725.2a
  for (const id of [...s.stack].reverse()) { if (!s.objs[id]) continue; if (s.objs[id].ability) { s.stack.splice(s.stack.indexOf(id), 1); delete s.objs[id]; } else move(s, id, 'exile'); } // 725.2b
  s.combat = null; endEffects(s, 'combat'); // 725.2d
  Object.assign(s.turn, { queue: (s.turn.queue || []).filter(x => !combat.includes(x)), resume: STEPS.indexOf('main2'), ending: true }); // 725.2c, e; shortcut: an added combat phase queued later is dropped too
  log(s, 'Die Kampfphase endet.');
});

/** "You may reselect which player or planeswalker target attacking creature is attacking" (Misleading Signpost). */
effect('ChangeCombatants', ['Attacking', 'Defined'], (s, sa, p) => { // 506.4: the creature stays attacking, now another player or planeswalker
  const allowed = p.Attacking && p.Attacking !== 'True' ? defined(s, sa, p.Attacking).map(String) : null; // "Attacking$ Player.OpponentOf CardController", "RememberedPlayer"
  for (const id of affectedObjects(s, sa, p)) {
    const a = s.combat?.attackers[id], opts = a ? attackTargets(s, s.objs[id].ctrl).filter(t => !allowed || allowed.includes(String(t))) : [];
    if (opts.length > 1) a.target = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: `Was greift ${ch(s, s.objs[id]).name} jetzt an?`, options: opts, min: 1, max: 1, card: id, default: [opts.includes(a.target) ? a.target : opts[0]] })[0];
    else if (opts.length === 1) a.target = opts[0];
  }
});

/** "Unlock a locked door of a Room you control" (Ghostly Dancers; 709.5h). */
effect('UnlockDoor', ['Mode', 'Choices'], (s, sa, p) => {
  const rooms = s.battlefield.filter(id => def(s.objs[id].def)?.room && s.objs[id].face !== 2 && valid(s, id, p.Choices || 'Card.Self', sa));
  const [id] = rooms.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Welchen Raum aufschließen?', options: rooms, min: 1, max: 1, default: [rooms[0]] }) : rooms;
  if (id == null) return;
  const o = s.objs[id], doors = o.face === 3 ? [0, 1] : [1 - o.face];
  const door = doors.length > 1 ? doors[ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Welche Tür?', options: doors.map((d, i) => ({ i, label: def(o.def).faces[d].name })), min: 1, max: 1, default: [0] })[0]] : doors[0];
  hooks.unlockDoor(s, sa.ctrl, o, door);
});

/** "Choose left or right" (Aminatou, Pramikon, Mystic Barrier); left is the next player in turn order. */
effect('ChooseDirection', [], (s, sa, p) => {
  const dir = ['Left', 'Right'][ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Richtung wählen', options: [{ i: 0, label: 'Links (Zugreihenfolge)' }, { i: 1, label: 'Rechts' }], min: 1, max: 1, default: [0] })[0]];
  setChosen(s, sa, 'direction', dir);
  log(s, `${s.players[sa.ctrl].name} wählt ${dir === 'Left' ? 'links' : 'rechts'}`);
});

/** 702.171b: saddled until end of turn (or until it leaves the battlefield: a new object). */
effect('BecomeSaddled', [], (s, sa, p) => {
  const o = s.objs[sa.src];
  if (o?.zone !== 'battlefield') return;
  const first = o.saddled !== s.turn.n;
  o.saddled = s.turn.n;
  s.events.push({ type: 'BecomesSaddled', card: o.id, first });
});

/** 702.55a: exile this card from the graveyard haunting the target creature (702.55b: "the creature it haunts": Creature.HauntedBy). */
effect('Haunt', [], (s, sa) => {
  const id = current(s, sa.src), tgt = Object.values(sa.targets || {}).flat()[0];
  if (s.objs[id]?.zone !== 'graveyard' || tgt == null) return;
  const n = move(s, id, 'exile', { by: sa.src });
  if (n) n.haunting = +tgt;
});

/** 701.56a: time travel: for each permanent you control and each suspended card you own in exile with a time counter, add or remove one. */
effect('TimeTravel', ['Amount'], (s, sa, p) => { for (let k = amount(s, sa, p.Amount ?? 1); k > 0; k--) timeTravel(s, sa); }); // "time travel, then time travel"
function timeTravel(s, sa) {
  const ids = [...s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl), ...s.exile.filter(id => s.objs[id].owner === sa.ctrl && hasKw(ch(s, s.objs[id]), 'Suspend'))].filter(id => s.objs[id].counters?.TIME > 0);
  for (const id of ids) {
    const o = s.objs[id], closer = o.zone === 'exile' || o.impending; // suspended or impending: removing brings it closer
    const [i] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `Zeitreise: ${ch(s, o).name} (${o.counters.TIME} Zeitmarken)`, options: [{ i: 0, label: 'Zeitmarke entfernen' }, { i: 1, label: 'Zeitmarke hinzufügen' }, { i: 2, label: 'Nichts' }], min: 1, max: 1, default: [closer ? 0 : 2] });
    if (i === 0) removeCounters(s, id, 'TIME', 1); else if (i === 1) addCounters(s, id, 'TIME', 1);
  }
}

/** 509.1h: "an effect says that it becomes blocked" (Curtain of Light, Fog Patch): blocked by no creature, so it deals no combat damage (510.1c). */
effect('BecomesBlocked', ['Defined'], (s, sa, p) => {
  for (const id of defined(s, sa, p.Defined || 'Targeted')) {
    const a = s.combat?.attackers[id];
    if (!a || a.blocked) continue;
    a.blocked = true;
    s.events.push({ type: 'AttackerBlocked', attacker: +id, blockers: [], defender: defenderOf(s, a.target) }); // 509.3c
  }
});

/** "Look at target face-down creature" (Aven Soulgazer): its activator may see it from now on (view.js lookers, 708.5). */
effect('LookAt', ['Defined'], (s, sa, p) => {
  for (const id of defined(s, sa, p.Defined || 'Targeted')) { const o = s.objs[id]; if (o?.hidden && !(o.lookers || []).includes(sa.ctrl)) o.lookers = [...(o.lookers || []), sa.ctrl]; }
});

/**
 * Assimilate (Forge AssimilateEffect): you control it; on the battlefield it gets a +1/+1 counter, else it enters under your
 * control with one; from then on it is an Artifact Creature Borg without its other creature types.
 * shortcut: counter and types come right after it enters, so "whenever an artifact enters" misses it; upgrade with entry modifications
 */
effect('Assimilate', ['Defined'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    let o = s.objs[id];
    if (!o) continue;
    if (o.zone === 'battlefield') gainControl(s, sa, {}, id, sa.ctrl);
    else if (!(o = move(s, id, 'battlefield', { ctrl: sa.ctrl, by: sa.src }))) continue;
    addCounters(s, o.id, 'P1P1', 1);
    animate(s, sa, { Types: 'Artifact,Creature,Borg', RemoveCreatureTypes: 'True', Duration: 'Permanent' }, [o.id]);
  }
});

/** 724.1: "you control target player during that player's next turn"; 724.1a: a later effect on the same player replaces an earlier one. game.js beginTurn starts it. */
// 702.72: the exiled card is championed with this ("when a Faerie is championed with Mistbind Clique")
effect('Championed', [], (s, sa) => { for (const id of sa.remembered.filter(id => s.objs[id]?.zone === 'exile')) s.events.push({ type: 'Championed', card: id, source: sa.src }); });

// "For each player, choose friend or foe" (Pir's Whim): each Defined$ player or object goes to one of Choices$, then each group resolves with them Remembered
effect('AssignGroup', ['Defined', 'Choices'], (s, sa, p) => {
  const choices = p.Choices.split(',').map(c => c.trim()), groups = choices.map(() => []);
  const opts = choices.map((c, i) => ({ i, label: paramsOf(sa.face, c)?.SpellDescription || c }));
  for (const r of defined(s, sa, p.Defined)) {
    const who = isPlayerRef(r) ? s.players[seatOf(r)].name : ch(s, s.objs[r] || obj(s, r)).name;
    const [i] = ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `${who}: welche Gruppe?`, options: opts, min: 1, max: 1, default: [r === playerRef(sa.ctrl) ? 0 : opts.length - 1] }); // you: friend, the rest: foe
    groups[i].push(r);
  }
  choices.forEach((c, i) => { if (!groups[i].length) return; const had = sa.remembered; sa.remembered = [...groups[i]]; try { execute(s, sa, nodes(sa.face, c)); } finally { sa.remembered = had; } });
});

// "As you cascade, you may put a land card from among the exiled cards onto the battlefield tapped" (Averna, the Chaos Bloom): replace.js hooks.cascading
effect('CascadeReplacements', [], (s, sa) => { zoneHooks.cascading?.(s, sa.ctrl, s.exile.filter(id => s.objs[id]?.exiledWith === sa.src)); });

effect('ControlPlayer', ['Controller', 'Combat', 'Defined'], (s, sa, p) => {
  const by = p.Controller ? defined(s, sa, p.Controller).filter(isPlayerRef).map(seatOf)[0] : sa.ctrl;
  if (by == null) return;
  for (const seat of affectedPlayers(s, sa, p)) {
    s.controlNext = [...(s.controlNext || []).filter(c => c.seat !== seat), { seat, by, ...(p.Combat === 'True' && { combat: true }) }];
    log(s, `${s.players[by].name} steuert ${s.players[seat].name} ${p.Combat === 'True' ? 'im nächsten Kampf' : 'im nächsten Zug'} von ${s.players[seat].name}`);
  }
});
support('api:GenericChoice.LockInText', 'static:Continuous.LockInText'); // text-changing effects (612) can't change it; there are none in this engine

/** 728 restart the game: cards in RestrictFromZone$ that don't match RestrictFromValid$ stay out of the new game (728.5, Karn Liberated). */
effect('RestartGame', ['RestrictFromZone', 'RestrictFromValid'], (s, sa, p) => {
  const zone = p.RestrictFromZone && ZONES[p.RestrictFromZone];
  hooks.restart(s, sa.ctrl, zone === 'exile' ? s.exile.filter(id => !valid(s, id, p.RestrictFromValid || 'Card', sa)) : []); // shortcut: only exile can be exempt, the one card that restarts uses it
});
