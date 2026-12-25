// ChangeZone / ChangeZoneAll: search, tutor, bounce, exile, reanimate (400, 701.23 search).
import { effect, affectedObjects, affectedPlayers, atEOT, lasting, hooks } from '../ability.js';
import { amount, valid, defined, compare } from '../eval.js';
import { move, ZONE, current, obj } from '../../zones.js';
import { enterAttacking } from '../../combat.js';
import { int } from '../../rng.js';
import { shuffleLibrary, isPlayerRef, seatOf, attach, addCounters, playerRef } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch, log, thisTurn } from '../../state.js';
import { modOf, activeStatics, playerKeywords, readOnly } from '../../statics.js';
import { svarParams } from '../parse.js';
import { shuffle } from '../../rng.js';
import { def, faceDownKey } from '../../db.js';
import { support } from '../registry.js';
/** Forge LibraryPosition$: -1 the bottom, N > 0 that many cards from the top, else the top. */
const libPos = v => (v === '-1' ? 'bottom' : +v > 0 ? +v : 'top');

const Z = { Library: 'library', Hand: 'hand', Graveyard: 'graveyard', Battlefield: 'battlefield', Exile: 'exile', Stack: 'stack', Command: 'command' };
const zones = v => (v || '').split(',').map(z => Z[z.trim()]).filter(Boolean);

function moveOpts(s, sa, p) {
  return { tapped: p.Tapped === 'True', pos: libPos(p.LibraryPosition), ctrl: p.GainControl ? sa.ctrl : undefined, by: p.ExiledWithEffectSource === 'True' ? s.objs[sa.src]?.host ?? sa.src : sa.src, // "exile it with the effect's source" (Forger's Foundry)
    faceDown: p.FaceDown === 'True' ? faceDownKey(p) : p.ExileFaceDown === 'True' && p.Destination === 'Exile' ? '@facedown' : undefined, lookers: p.WithMayLook === 'True' ? [sa.ctrl] : undefined }; // 406.3: exiled face down
}

/** "… into your hand or on the bottom of your library" (DestinationAlternative): the owner, or AlternativeDecider, chooses. */
function destination(s, sa, p, ids) {
  const main = { dest: Z[p.Destination], pos: libPos(p.LibraryPosition) };
  if (!p.DestinationAlternative || !ids.length) return main;
  const alt = { dest: Z[p.DestinationAlternative], pos: libPos(p.LibraryPositionAlternative) };
  if (p.DestAltSVar) { // "if that land is a Plains, you may … instead": the alternative only when the count holds (MANDATORY: no choice)
    const sv = p.DestAltSVar.replace(/^MANDATORY /, '');
    if (!compare(s, sa, amount(s, sa, sv), p.DestAltSVarCompare || 'GE1')) return main;
    if (sv !== p.DestAltSVar) return alt;
  }
  const seat = p.AlternativeDecider ? defined(s, sa, p.AlternativeDecider).filter(isPlayerRef).map(seatOf)[0] : s.objs[ids[0]]?.owner ?? sa.ctrl;
  if (seat == null) return main;
  const label = d => (d.dest === 'library' ? `Bibliothek ${d.pos === 'bottom' ? 'unten' : 'oben'}` : ZONE[d.dest]);
  const [i] = ask(s, { seat, kind: 'mode', prompt: `${ids.map(id => ch(s, s.objs[id]).name).join(', ')}: wohin?`, options: [main, alt].map((d, i) => ({ i, label: label(d) })), min: 1, max: 1, default: [0] });
  return i ? alt : main;
}

function moveAll(s, sa, p, ids) {
  if (p.Unimprint && s.objs[sa.src]) s.objs[sa.src].imprinted = []; // Duplicant: only the newest card stays imprinted
  const { dest, pos } = destination(s, sa, p, ids), out = [], from = [];
  if (p.ForgetOtherRemembered) sa.remembered = [];
  if (p.Duration === 'UntilHostLeavesPlay' && s.objs[sa.src]?.zone !== 'battlefield') return out; // 610.3a/b: it already left
  if (dest === 'library' && p.Reorder === 'True' && ids.length > 1) { // "in any order": the first chosen ends highest (each card put on top goes above the last, on the bottom below it)
    ids = ask(s, { seat: sa.ctrl, kind: 'order', prompt: 'Reihenfolge (erste = oberste)', options: ids, default: ids }); // shortcut: the controller orders every owner's cards (Terminus), until someone needs 401.4 per owner
    if (pos !== 'bottom') ids = [...ids].reverse();
  }
  const tf = p.Transformed === 'True' && dest === 'battlefield';
  for (const id of ids) {
    if (tf && def(s.objs[id]?.def)?.mode !== 'DoubleFaced') continue; // 712.11a: a card that isn't double-faced stays where it is
    const old = s.objs[id]?.zone, n = move(s, id, dest, { ...moveOpts(s, sa, p), pos, face: tf ? 1 : undefined, ...(p.Craft && { materials: sa.exiled || [] }) });
    if (n) { out.push(n.id); from.push(old); if (p.RememberLKI) sa.remembered.push(id); } // the card as it last was (LKI)
    if (n && p.Craft) for (const e of sa.exiled || []) { const m = s.objs[current(s, e)]; if (m && m.zone === 'exile' && m.id !== n.id) m.exiledWith = n.id; } // 702.167c: the materials it was crafted with
    const imp = s.objs[sa.src]?.imprinted; if (n && imp?.includes(id)) imp[imp.indexOf(id)] = n.id; // Forge keeps a card's identity across zones: the imprint follows it
    // shortcut: the counters are put on right after the move, not as it enters (122.6); same events, but an "enters" replacement can't see them yet
    if (n && p.WithCountersType) for (const type of p.WithCountersType.split(',')) addCounters(s, n.id, type.trim(), amount(s, p.RememberChanged ? { ...sa, remembered: [...sa.remembered, n.id] } : sa, p.WithCountersAmount ?? 1)); // "time counters equal to its mana value" (Alaundo: Remembered$CardManaCost reads the card being moved)
    if (n && n.zone === 'battlefield' && p.LeaveBattlefield === 'Exile') n.exileOnLeave = true; // "if it would leave the battlefield, exile it instead" (From the Catacombs)
  }
  if (p.RememberChanged) sa.remembered.push(...out);
  if (p.Warped) for (const id of out) s.objs[id].warped = s.turn.n; // 702.185a: castable after this turn
  if (p.Unearth) for (const id of out.filter(x => s.objs[x]?.zone === 'battlefield')) { // 702.84a
    s.objs[id].unearthed = true;
    s.effects.push({ ts: s.ts++, ids: [id], mod: { AddKeyword: ['Haste'] }, until: null });
    s.delayed.push({ t: { Mode: 'Phase', Phase: 'End of Turn', Execute: 'UnearthExile' }, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex,
      svars: { UnearthExile: 'DB$ ChangeZone | Defined$ DelayTriggerRemembered | Origin$ Battlefield | Destination$ Exile' }, remembered: [id] });
  }
  if (p.Imprint && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...out); // the source remembers them across its abilities
  if (p.Duration && out.length) s.effects.push({ ts: s.ts++, ids: [], mod: {}, back: { cards: out.map((id, i) => ({ id, from: from[i] })), ...(p.ReturnAbility && { ret: { exec: p.ReturnAbility, valid: p.ReturnValid, src: sa.src, ctrl: sa.ctrl, def: sa.def, face: sa.faceIndex } }) }, ...lasting(s, sa, p.Duration) }); // 610.3
  const live = out.filter(id => s.objs[id]?.zone === 'battlefield');
  atEOT(s, sa, p.AtEOT, live);
  if (p.StaticEffect && live.length && (!p.StaticEffectCheckSVar || compare(s, sa, amount(s, sa, p.StaticEffectCheckSVar), p.StaticEffectSVarCompare || 'GE1'))) s.effects.push({ ts: s.ts++, ids: live, mod: modOf(s, sa, svarParams(sa.svars[p.StaticEffect])), until: null }); // "that creature is a Vampire in addition …"
  if (p.ForgetChanged) sa.remembered = sa.remembered.filter(r => !ids.includes(r));
  if (p.Ninjutsu && dest === 'battlefield') for (const id of live) enterAttacking(s, id, s.objs[id].ctrl, sa.returned?.[0]?.target, true); // 702.49c
  if (p.Attacking && p.Attacking !== 'False' && dest === 'battlefield') for (const id of live) // 508.4: attacking what the source attacks, or the player named
    enterAttacking(s, id, s.objs[id].ctrl, p.Attacking === 'True' ? s.combat?.attackers[sa.src]?.target : defined(s, sa, p.Attacking)[0]);
  const atRef = p.AttachedTo ?? p.AttachedToPlayer; // AttachedToPlayer$: a Curse "attached to target player" (303.4f)
  if (atRef && dest === 'battlefield') for (const id of live) { // "put onto the battlefield attached to …" (303.4f)
    let opts;
    try { opts = defined(s, sa, atRef); } catch { opts = s.battlefield.filter(c => valid(s, c, atRef, sa)); }
    opts = opts.filter(r => r !== id && (isPlayerRef(r) || s.objs[r]?.zone === 'battlefield'));
    const [to] = opts.length > 1 ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Anlegen an', options: opts, min: 1, max: 1, default: opts.slice(0, 1) }) : opts;
    if (to != null) attach(s, id, to);
  }
  if (p.Foretold === 'True' && dest === 'exile') for (const id of out) Object.assign(s.objs[id], { foretold: s.turn.n }, p.ForetoldCost === 'True' && { foretoldCost: true }); // "exile it face down. It becomes foretold" (702.143: cast later for its foretell cost)
  if (p.AttachAfter && dest === 'battlefield') for (const id of out) { // "… and attach it to a creature you control"
    const opts = s.battlefield.filter(c => c !== id && valid(s, c, p.AttachAfter, sa));
    const [to] = opts.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Anlegen an', options: opts, min: 0, max: 1, default: opts.slice(0, 1) }) : [];
    if (to != null) attach(s, id, to);
  }
  return out;
}

// LockInText$: "its color words can't be changed" (All Suns' Dawn): nothing changes text here, so it needs nothing; ETB$: part of an "as it enters" replacement, nothing to do (Mimeoplasm, Revered One)
effect('ChangeZone', ['ETB', 'LockInText', 'RandomOrder', 'Foretold', 'ForetoldCost', 'SameNameAsEach', 'Origin', 'Destination', 'Defined', 'ChangeType', 'ChangeNum', 'Tapped', 'Shuffle', 'Mandatory', 'ExiledWithEffectSource', 'NoReveal', 'Reveal', 'Imprint',
  'RememberChanged', 'RememberLKI', 'LibraryPosition', 'DefinedPlayer', 'RememberSearcher', 'GainControl', 'Hidden', 'NoLooking', 'Optional', 'AnyNumber', 'ShuffleNonMandatory',
  'ShareLandType', 'Craft', 'Reorder', 'ForgetChanged', 'AtEOT', 'Warped', 'Ninjutsu', 'AttachAfter', 'Chooser', 'AlreadyRevealed', 'SelectPrompt', 'StaticEffect', 'StaticEffectCheckSVar', 'StaticEffectSVarCompare', 'WithCountersType', 'WithCountersAmount', 'LeaveBattlefield', 'Duration', 'Transformed',
  'OriginAlternative', 'DestinationAlternative', 'LibraryPositionAlternative', 'AlternativeDecider', 'AlternativeDestinationMessage', 'AtRandom', 'DifferentNames', 'DifferentCMC', 'DifferentPower', 'Exactly', 'WithTotalCardTypes',
  'ForgetOtherRemembered', 'AttachedTo', 'AttachedToPlayer', 'Attacking', 'ExileFaceDown', 'FaceDown', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'TargetsWithDefinedController', 'NoShuffle', 'WithMayLook', 'ThisDefinedAndTgts', 'WithTotalPower', 'WithTotalCMC', 'DestAltSVar', 'DestAltSVarCompare', 'Unimprint', 'ImprintLast', 'ChooseFromDefined',
  'NumCards', 'ChoiceZone', 'Amount'], (s, sa, p) => { // ImprintLast (merged cards), NumCards, ChoiceZone, Amount: Forge ignores them here
  // shortcut: OriginAlternative zones are always searched together with Origin (Forge asks first), fine for "library and/or graveyard"
  const origins = [...zones(p.Origin), ...zones(p.OriginAlternative)];
  const targetsPlayers = p.ValidTgts && (sa.targets[sa.cur] || []).some(isPlayerRef);
  if ((p.ValidTgts && !targetsPlayers) || (p.Defined && !p.DefinedPlayer)) { // Hidden$ with Defined$: those cards (Forge)
    const ids = [...new Set([...(p.ThisDefinedAndTgts ? defined(s, sa, p.ThisDefinedAndTgts) : []), ...affectedObjects(s, sa, p)])] // "return this and another target creature"
      .map(id => (id === sa.src && !s.objs[id] && s.objs[current(s, id)]?.zone === 'graveyard' ? current(s, id) : id)) // 400.7e/f: the card itself in the graveyard it just went to (Infectious Rage: "when enchanted creature dies, return this Aura")
      .filter(id => s.objs[id] && (!origins.length || origins.includes(s.objs[id].zone)));
    if (p.Optional && ids.length && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: 'Ausführen?', default: true })) return;
    if (p.RandomOrder === 'True') shuffle(s, ids); // "the rest on the bottom of your library in a random order" (401.4)
    shuffleInto(s, sa, p, moveAll(s, sa, p, ids));
    return;
  }
  // hidden zones: the player chooses among the matching cards (701.23b: may fail to find in a hidden zone)
  // ShuffleNonMandatory$: Forge marks searches whose "may" is the trigger's OptionalDecider; nothing to do here
  const seats = targetsPlayers ? sa.targets[sa.cur].filter(isPlayerRef).map(seatOf) : p.DefinedPlayer ? defined(s, sa, p.DefinedPlayer).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  for (const seat of seats) {
    if (p.Optional && p.DefinedPlayer && !ask(s, { seat, kind: 'yesno', prompt: 'Bibliothek durchsuchen?', default: true })) continue; // "each opponent may search"
    // Ashiok, Dream Render; shortcut: with a second origin (library or graveyard) the library is still searched, add a per-player origin list if a card needs it
    if (origins.length === 1 && origins[0] === 'library' && seat === sa.ctrl && playerKeywords(s, seat).includes(NO_SEARCH)) { log(s, `${s.players[seat].name} darf die Bibliothek nicht durchsuchen`); continue; }
    if (p.RememberSearcher) sa.remembered.push(playerRef(seat));
    // shortcut: "an opponent chooses" (Chooser$ Opponent): the first opponent in turn order, not one the caster picks
    let chooser = p.Chooser ? defined(s, sa, p.Chooser).filter(isPlayerRef).map(seatOf)[0] ?? seat : seat;
    if (origins.length === 1 && origins[0] === 'library' && playerKeywords(s, chooser).includes('CantSearchLibrary')) { log(s, `${s.players[chooser].name} kann keine Bibliothek durchsuchen`); continue; } // Stranglehold, Mindlock Orb; shortcut: a search with a second origin still searches the library
    if (origins.includes('library')) { s.events.push({ type: 'SearchedLibrary', player: chooser, owner: seat }); (thisTurn(s).searched ||= []).push([chooser, seat]); } // 701.23; searched: Archive Trap
    const searching = origins.includes('library') ? chooser : null; // "while an opponent is searching their library" (Opposition Agent)
    if (searching != null) chooser = searchController(s, chooser) ?? chooser;
    const each = p.ChangeType?.startsWith('EACH ') ? p.ChangeType.slice(5).split(' & ') : null; // "a Forest card and a Plains card": one of each, in order (Forge)
    const fits = (id, type) => readOnly(s, () => valid(s, id, type, { ...sa, ctrl: seat })); // Fuzz 199: "cmc ≤ X" with a Count$ per card recomputed all statics each time
    const top4 = searching != null && playerKeywords(s, searching).includes('LimitSearchLibrary'); // Aven Mindcensor: "searches the top four cards of that library instead"
    // a graveyard without DefinedPlayer$: all of them, as in Forge (Deadly Cover-Up: "a card from an opponent's graveyard"); shortcut: battlefield and exile stay the seat's own, widen if a card needs it
    const cands = p.ChooseFromDefined ? defined(s, sa, p.ChooseFromDefined).filter(id => origins.includes(s.objs[id]?.zone)) // "put one of them onto the battlefield"
      : origins.flatMap(z => (z === 'library' && top4 ? s.players[seat].library.slice(0, 4) : z === 'graveyard' && !targetsPlayers && !p.DefinedPlayer && !origins.includes('library') && !origins.includes('hand') ? s.players.flatMap(q => q.graveyard) : ['library', 'hand', 'graveyard'].includes(z) ? s.players[seat][z] : s[z].filter(id => s.objs[id].ctrl === seat)))
      .filter(id => !p.ChangeType || (each ? each.some(type => fits(id, type)) : fits(id, p.ChangeType)));
    const n = Math.max(0, Math.min(p.ChangeNum === 'All' || p.ChangeNum === 'Any' ? cands.length : amount(s, sa, p.ChangeNum ?? 1), cands.length)); // "cards in hand minus 4" can be negative (Isildur's Fateful Strike; Fuzz 165)
    const hidden = origins.includes('library') || origins.includes('hand') || p.Hidden === 'True'; // Forge Hidden$ without Mandatory$: "any number" / "you may" (Yorion, Sweep)
    const optionalHere = hidden && !p.Mandatory && origins.includes('battlefield') && n > 1; // "any number of" your own permanents: bots choose none (a single "you may", as for champion, they take)
    const min = p.AnyNumber || p.ChangeNum === 'Any' ? 0 : p.Mandatory || !hidden ? n : 0;
    const share = p.ShareLandType === 'True' ? ids => ids.length < 2 || ch(s, s.objs[ids[0]]).subtypes.some(t => ids.every(id => ch(s, s.objs[id]).subtypes.includes(t))) : null;
    const key = p.DifferentNames ? c => c.name : p.DifferentCMC ? c => c.cmc : p.DifferentPower ? c => c.p : null; // "with different names / mana values / powers" (Seasons Past, Threats Undetected)
    const names = v => new Set(v.map(id => key(ch(s, s.objs[id])))).size === v.length;
    const total = p.WithTotalCMC ?? p.WithTotalPower, stat = p.WithTotalCMC ? 'cmc' : 'p'; // "with total power up to this creature's power" (Moorland Rescuer)
    const cap = total ? amount(s, sa, total) : false, mv = v => v.reduce((a, id) => a + (ch(s, s.objs[id])[stat] || 0), 0); // "with total mana value 4 or less": up to n
    const capped = v => v.reduce((a, id) => (mv([...a, id]) <= cap ? [...a, id] : a), []);
    // "any number of cards … with four or more card types among them" (Winter, delirium): none, or enough types; the default adds cards with new types until it is
    const needTypes = p.WithTotalCardTypes ? amount(s, sa, p.WithTotalCardTypes) : 0, typesOf = v => new Set(v.flatMap(id => ch(s, s.objs[id]).types)).size;
    const typed = () => { const v = []; for (const id of cands) if (typesOf(v) < needTypes && typesOf([...v, id]) > typesOf(v)) v.push(id); return typesOf(v) >= needTypes ? v : []; };
    let pick;
    if (p.SameNameAsEach) { // "for each creature you control, … a creature card with the same name as that creature" (Doubling Chant, Dichotomancy): up to one card per object
      pick = [];
      for (const r of defined(s, sa, p.SameNameAsEach).filter(r => typeof r === 'number')) {
        const name = ch(s, obj(s, r) || {}).name, opts = cands.filter(id => !pick.includes(id) && ch(s, s.objs[id]).name === name);
        if (opts.length) pick.push(...ask(s, { seat: chooser, kind: 'choose', prompt: `Karte namens ${name}: bis zu 1 wählen`, options: opts, min: 0, max: 1, default: opts.slice(0, 1) }));
      }
    } else if (each) {
      pick = [];
      for (const type of each) for (let i = 0; i < amount(s, sa, p.ChangeNum ?? 1); i++) {
        const opts = cands.filter(id => !pick.includes(id) && fits(id, type));
        if (opts.length) pick.push(...ask(s, { seat: chooser, kind: 'choose', prompt: `${type}: 1 wählen`, options: opts, min: p.Mandatory || !hidden ? 1 : 0, max: 1, default: pickDefault(s, opts, 1) }));
      }
    } else if (p.AtRandom) { const left = [...cands]; pick = Array.from({ length: n }, () => left.splice(int(s, left.length), 1)[0]); }
    else pick = ask(s, { seat: chooser, kind: 'choose', prompt: p.SelectPrompt || `${p.ChangeTypeDesc || p.ChangeType || 'Karte'}: ${min < n ? 'bis zu ' : ''}${n} wählen`, options: cands, min: cap === false ? min : 0, max: n,
      default: optionalHere ? [] : needTypes ? typed() : share ? sameName(s, cands, n) : cap !== false ? capped(pickDefault(s, cands, cands.length)).slice(0, n) : pickDefault(s, cands, key ? Math.min(n, new Set(cands.map(id => key(ch(s, s.objs[id])))).size) : n, key || undefined).filter((_, i, a) => !p.Exactly || a.length === n), // distinct names come first; Exactly: all n or none
      validate: v => (p.Exactly && v.length && v.length !== n ? `Genau ${n} Karten oder keine` : share && !share(v) ? 'Die Karten müssen einen Landtyp gemeinsam haben' : key && !names(v) ? `Die Karten müssen verschiedene ${p.DifferentNames ? 'Namen' : p.DifferentCMC ? 'Manawerte' : 'Stärken'} haben`
        : cap !== false && mv(v) > cap ? `Zusammen höchstens ${stat === 'cmc' ? 'Manawert' : 'Stärke'} ${cap}` : needTypes && v.length && typesOf(v) < needTypes ? `Zusammen mindestens ${needTypes} Kartentypen` : null) });
    const searched = origins.includes('library') && p.Shuffle !== 'False' && !p.NoShuffle; // 701.23a
    if (searched && Z[p.Destination] === 'library') shuffleLibrary(s, seat, sa.ctrl); // "then shuffle and put that card on top": shuffle first
    s.searching = searching; // the cards found: FoundSearchingLibrary$ replacements
    try { if (Z[p.Destination]) moveAll(s, sa, p, pick); else if (p.RememberChanged) sa.remembered.push(...pick); } finally { delete s.searching; } // no Destination$: found and revealed only, they stay (Turtles Forever; Fuzz 80)
    if (searched && Z[p.Destination] !== 'library') shuffleLibrary(s, seat, sa.ctrl);
  }
});

/** 722.1 "you control your opponents while they're searching their libraries": that player makes the choices of the search. */
const searchController = (s, seat) => activeStatics(s, 'Continuous').find(({ st, sa }) => st.ControlOpponentsSearchingLibrary && valid(s, playerRef(seat), st.Affected, sa))?.sa.ctrl;
// shortcut: only the choices of the search itself are controlled, not other decisions during it, upgrade with a card that needs more
support('kw:LimitSearchLibrary', 'static:Continuous.ControlOpponentsSearchingLibrary', 'repl:Moved.FoundSearchingLibrary');

/** "Shuffle them into their owners' libraries" (Defined cards, Shuffle$ True). */
function shuffleInto(s, sa, p, out) {
  if (Z[p.Destination] !== 'library' || p.Shuffle !== 'True' || p.NoShuffle) return;
  const seats = p.TargetsWithDefinedController ? defined(s, sa, p.TargetsWithDefinedController).filter(isPlayerRef).map(seatOf) : out.map(id => s.objs[id]?.owner).filter(x => x != null);
  for (const seat of new Set(seats)) shuffleLibrary(s, seat, sa.ctrl);
}

/** Default pick for "cards that share a land type": the name with the most copies. */
function sameName(s, ids, n) {
  const by = Map.groupBy(ids, id => ch(s, s.objs[id]).name);
  return [...by.values()].sort((a, b) => b.length - a.length)[0]?.slice(0, n) || [];
}

/** Default pick: different names first (two different basic lands), then highest mana value. */
function pickDefault(s, ids, n, key = c => c.name) {
  const seen = new Set(), first = [], rest = [];
  for (const id of ids) { const name = key(ch(s, s.objs[id])); (seen.has(name) ? rest : first).push(id); seen.add(name); }
  return [...first, ...rest].slice(0, n);
}

// DefinedPlayer$: who orders the cards put into a library. shortcut: they keep their order, no question
effect('ChangeZoneAll', ['ChangeNum', 'Hidden', 'Origin', 'Destination', 'ChangeType', 'Duration', 'Defined', 'Shuffle', 'Tapped', 'RememberChanged', 'RememberLKI', 'LibraryPosition', 'Imprint', 'Transformed', 'RandomOrder', 'UseAllOriginZones', 'AtEOT', 'GainControl', 'ForgetChanged', 'DefinedPlayer', 'ForgetOtherRemembered', 'FaceDown', 'ExileFaceDown', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'WithCountersType', 'WithCountersAmount', 'StaticEffect'], (s, sa, p) => {
  const origins = zones(p.Origin), whose = (p.Defined || p.ValidTgts) && !p.UseAllOriginZones ? affectedPlayers(s, sa, p) : null; // "target player's graveyard"
  let ids = origins.flatMap(z => (['library', 'hand', 'graveyard'].includes(z) ? s.players.filter(pl => !whose || whose.includes(pl.seat)).flatMap(pl => pl[z])
    : s[z].filter(id => !whose || whose.includes(s.objs[id].ctrl))))
    .filter(id => !s.objs[id].ability && (!p.ChangeType || valid(s, id, p.ChangeType, sa))); // abilities on the stack are no cards (113.7): they don't move
  if (p.ForgetOtherRemembered) sa.remembered = []; // after finding them: "ChangeType$ Card.IsRemembered | ForgetOtherRemembered$ True" (Olórin's Searing Light)
  if (p.RandomOrder) ids = shuffle(s, [...ids]); // "in a random order" (401.4)
  if (p.ChangeNum && p.ChangeNum !== 'All') ids = ids.slice(0, amount(s, sa, p.ChangeNum)); // "the top creature card of defending player's graveyard" (Bone Dancer): already one
  else if (Z[p.Destination] === 'library' && p.Shuffle !== 'True') p = { ...p, Reorder: 'True' }; // 401.4: you choose the order (Scroll Rack; Forge orders these too)
  shuffleInto(s, sa, p, moveAll(s, sa, p, ids));
  if (origins.includes('library') && p.Shuffle === 'True') for (const pl of s.players) if (!pl.lost) shuffleLibrary(s, pl.seat, sa.ctrl);
});

/** "Reveal cards from the top of your library until you reveal a … card": found cards and the rest go where the params say. */
/**
 * 701.57a: discover N. Exile from the top until a nonland card with mana value N or less; cast it free or put it into your hand;
 * the rest go to the bottom in a random order.
 * shortcut: any face of the found card may be cast (701.57a wants the resulting spell's mana value ≤ N too); split cards are rare here
 */
effect('Discover', ['Num', 'Defined', 'RememberDiscovered'], (s, sa, p) => {
  const seat = affectedPlayers(s, sa, p, 'You')[0] ?? sa.ctrl, n = amount(s, sa, p.Num), lib = s.players[seat].library;
  const at = lib.findIndex(id => { const c = ch(s, s.objs[id]); return !c.types.includes('Land') && c.cmc <= n; });
  const exiled = (at < 0 ? [...lib] : lib.slice(0, at + 1)).map(id => move(s, id, 'exile', { by: sa.src }).id);
  log(s, `${s.players[seat].name} entdeckt ${n}: ${exiled.map(id => ch(s, s.objs[id]).name).join(', ') || '(nichts)'}`);
  const hit = at < 0 ? null : exiled.at(-1), rest = hit == null ? exiled : exiled.slice(0, -1);
  if (hit != null) {
    if (p.RememberDiscovered) sa.remembered.push(hit);
    const castable = hooks.castNow(s, seat, hit, { free: true, check: true });
    if (castable && ask(s, { seat, kind: 'yesno', prompt: `${ch(s, s.objs[hit]).name} ohne Manakosten wirken? (Nein: auf die Hand)`, default: true })) hooks.castNow(s, seat, hit, { free: true });
    else move(s, hit, 'hand');
  }
  shuffle(s, rest);
  for (const id of rest) move(s, id, 'library', { pos: 'bottom' });
  s.events.push({ type: 'Discover', player: seat, amount: n }); // 701.57: "whenever you discover" (Curator of Sun's Creation)
});

const NO_SEARCH = "Spells and abilities you control can't cause you to search your library.";
support(`kw:${NO_SEARCH}`, 'kw:CantSearchLibrary');
effect('DigUntil', ['AttachedTo', 'MaxRevealed', 'Valid', 'Amount', 'Defined', 'FoundDestination', 'RevealedDestination', 'RevealedLibraryPosition', 'RevealRandomOrder', 'RememberFound',
  'RememberRevealed', 'Shuffle', 'ForgetOtherRemembered', 'ImprintRevealed', 'Tapped', 'MinTotalCMC', 'ImprintFound', 'OptionalFoundMove', 'OptionalNoDestination', 'Attacking', 'GainControl', 'Optional', 'NoMoveRevealed', 'NoMoveFound', 'FoundLibraryPosition', 'NoneFoundDestination', 'NoneFoundLibraryPosition', 'ShuffleCondition'], (s, sa, p) => {
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    if (p.Optional === 'True' && !ask(s, { seat, kind: 'yesno', prompt: `${p.ValidDescription || p.Valid}: Karten aufdecken, bis eine gefunden ist?`, default: true })) continue; // "that player may reveal cards until …" (Oath of Druids)
    const want = amount(s, sa, p.Amount ?? 1), found = [], rest = [], min = p.MinTotalCMC != null ? amount(s, sa, p.MinTotalCMC) : null;
    const cap = p.MaxRevealed != null ? amount(s, sa, p.MaxRevealed) : Infinity; // "reveal cards until you reveal an artifact card or X cards" (Thought Dissector)
    let total = 0; // MinTotalCMC$: "until they've exiled cards with total mana value 20 or more" (the last one counts as found)
    for (const id of [...s.players[seat].library]) {
      if (found.length >= want || found.length + rest.length >= cap) break;
      if (min != null) { total += ch(s, s.objs[id]).cmc; (total >= min ? found : rest).push(id); } else (valid(s, id, p.Valid, sa) ? found : rest).push(id);
    }
    log(s, `${s.players[seat].name} deckt auf: ${[...rest, ...found].map(id => ch(s, s.objs[id]).name).join(', ') || '(nichts)'}`);
    if (p.ForgetOtherRemembered === 'True') sa.remembered = [];
    if (p.RememberRevealed) sa.remembered.push(...rest, ...found);
    const imprint = n => { if (n && p.ImprintRevealed === 'True' && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(n.id); }; // "then put the exiled cards …"
    for (const id of found) { // without FoundDestination the card stays on top for the next part (Forge)
      const to = p.NoMoveFound === 'True' ? null : p.OptionalFoundMove === 'True' && !ask(s, { seat, kind: 'yesno', prompt: `${ch(s, s.objs[id]).name}: ${p.FoundDestination === 'Battlefield' ? 'aufs Schlachtfeld legen' : 'bewegen'}?`, default: true }) ? p.OptionalNoDestination : p.FoundDestination; // "you may put it onto the battlefield; if you don't, put it into your hand" (Songbirds' Blessing)
      const n = to ? move(s, id, Z[to], { by: sa.src, tapped: p.Tapped === 'True', ctrl: p.GainControl ? sa.ctrl : undefined, pos: p.FoundLibraryPosition === '-1' ? 'bottom' : 'top' }) : s.objs[id]; // GainControl: "under your control"; FoundLibraryPosition$: "put it on the bottom of your library"
      if (n && to === 'Battlefield' && p.Attacking === 'True') enterAttacking(s, n.id, n.ctrl, s.combat?.attackers[sa.src]?.target); // "tapped and attacking" (Fireflux Squad, 508.4)
      if (n && to === 'Battlefield' && p.AttachedTo) { const t = defined(s, sa, p.AttachedTo).filter(r => !isPlayerRef(r)).map(r => current(s, r)).find(r => s.objs[r]?.zone === 'battlefield'); if (t != null) attach(s, n.id, t); } // "put it onto the battlefield attached to that creature" (Rohirrim Chargers)
      if (n && p.RememberFound) sa.remembered.push(n.id);
      if (n && p.ImprintFound === 'True' && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(n.id); // Jodah: "you may cast it" (Defined$ Imprinted)
      imprint(n);
    }
    if (p.RevealRandomOrder === 'True') shuffle(s, rest);
    const none = !found.length && p.NoneFoundDestination; // "otherwise …" (Tunnel Vision): revealed cards that stay in the library stay where they are
    if (p.NoMoveRevealed === 'True') for (const id of rest) imprint(s.objs[id]); // they stay, still imprinted (Part in Friendship: "the rest on the bottom in a random order")
    else if (!(none && p.NoneFoundDestination === 'Library')) for (const id of rest) imprint(move(s, id, Z[none ? p.NoneFoundDestination : p.RevealedDestination || 'Graveyard'], { pos: (none ? p.NoneFoundLibraryPosition : p.RevealedLibraryPosition) === '-1' ? 'bottom' : 'top', by: sa.src }));
    if (p.Shuffle === 'True' && (p.ShuffleCondition !== 'NoneFound' || !found.length)) shuffleLibrary(s, seat, sa.ctrl);
  }
});

/** 701.65a airbend: exile the objects; while each card stays exiled, its owner may cast it for {2} (game.js spellOptions). */
effect('Airbend', ['Defined'], (s, sa, p) => {
  const moved = affectedObjects(s, sa, p).map(id => move(s, id, 'exile', { by: sa.src })).filter(Boolean);
  for (const n of moved) n.airbent = s.turn.n;
  if (moved.length) s.events.push({ type: 'Airbend', player: sa.ctrl, cards: moved.map(n => n.id) }); // 701.65b
});
