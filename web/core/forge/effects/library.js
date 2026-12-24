// Looking at and rearranging the top of a library: Scry (701.22), Surveil (701.25), Dig ("look at the top N cards"),
// RearrangeTopOfLibrary, PeekAndReveal. Reordering inside the library is not a zone change (ids stay).
import { effect, affectedPlayers, affectedObjects } from '../ability.js';
import { amount, valid, defined, ZONES } from '../eval.js';
import { move, obj, hooks as zoneHooks } from '../../zones.js';
import { shuffleLibrary, addCounters, isPlayerRef, seatOf } from '../../ops.js';
import { shuffle } from '../../rng.js';
import { ask } from '../../ask.js';
import { enterAttacking } from '../../combat.js';
import { faceDownKey } from '../../db.js';
import { ch, is, log, thisTurn } from '../../state.js';
import { surveilExtra, modOf } from '../../statics.js';
import { svarParams } from '../parse.js';

const top = (s, seat, n) => s.players[seat].library.slice(0, Math.max(0, n));
const names = (s, ids) => ids.map(id => ch(s, s.objs[id]).name).join(', ');
/** Put cards that are in the library on top (first = topmost) or at the bottom, in the given order. */
function place(s, seat, ids, where) {
  const lib = s.players[seat].library, rest = lib.filter(id => !ids.includes(id));
  lib.splice(0, lib.length, ...(where === 'top' ? [...ids, ...rest] : [...rest, ...ids]));
}
const order = (s, seat, ids, prompt) => (ids.length < 2 ? ids : ask(s, { seat, kind: 'order', prompt, options: ids, default: ids }));

effect('Scry', ['ScryNum', 'Defined', 'Optional'], (s, sa, p) => { // 701.22a
  for (const seat of affectedPlayers(s, sa, p)) {
    if (p.Optional === 'True' && !ask(s, { seat, kind: 'yesno', prompt: `Hellsicht ${amount(s, sa, p.ScryNum ?? 1)}?`, default: true })) continue; // "each player may scry 1": each decides
    const n = zoneHooks.replacingNumber?.(s, 'Scry', seat, amount(s, sa, p.ScryNum ?? 1)) ?? amount(s, sa, p.ScryNum ?? 1); // 614.1: "scry that many plus one" (Kenessos)
    const cards = top(s, seat, n);
    if (!cards.length) continue;
    const down = ask(s, { seat, kind: 'choose', prompt: `Hellsicht ${n}: welche unter die Bibliothek?`, options: cards, min: 0, max: cards.length, default: [] });
    const up = cards.filter(id => !down.includes(id));
    place(s, seat, order(s, seat, down, 'Reihenfolge unten (erste zuerst darunter)'), 'bottom');
    place(s, seat, order(s, seat, up, 'Reihenfolge oben (erste = oberste)'), 'top');
    log(s, `${s.players[seat].name}: Hellsicht ${n} (${up.length} oben, ${down.length} unten)`);
    s.events.push({ type: 'Scry', player: seat, amount: cards.length, bottom: down.length }); // "whenever you scry" (Matoya, The Temporal Anchor)
    const tt = thisTurn(s).scried ||= {}; tt[seat] = (tt[seat] || 0) + 1; // "for each time you've scried this turn" (Proctor of Potential)
  }
});

effect('Surveil', ['RememberKept', 'Amount', 'Defined', 'RememberMoved'], (s, sa, p) => { // 701.25a
  const n = amount(s, sa, p.Amount ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) {
    const cards = top(s, seat, n + surveilExtra(s, seat));
    if (!cards.length) continue;
    const gy = ask(s, { seat, kind: 'choose', prompt: `Überwachen ${n}: welche in den Friedhof?`, options: cards, min: 0, max: cards.length, default: [] });
    const kept = cards.filter(id => !gy.includes(id));
    place(s, seat, order(s, seat, kept, 'Reihenfolge oben (erste = oberste)'), 'top');
    if (p.RememberKept === 'True') sa.remembered.push(...kept); // "for each card you put on top of your library" (Starving Revenant)
    for (const id of gy) { const n = move(s, id, 'graveyard'); if (n) n.surveilled = s.turn.n; if (n && p.RememberMoved === 'True') sa.remembered.push(n.id); } // "if you put a noncreature card into your graveyard this way"
    s.events.push({ type: 'Surveil', player: seat, amount: cards.length, graveyard: gy.length });
    const tt = thisTurn(s).surveilled ||= {}; tt[seat] = (tt[seat] || 0) + 1;
  }
});

/** Who exiles with Dig (DefinedExiler$ ReplacedPlayer, Shared Fate), you by default. ForceReveal$ (who looks) changes nothing here: Dig shows the cards to nobody in particular. */
const exiler = (s, sa, p) => { const r = p.DefinedExiler ? defined(s, sa, p.DefinedExiler).find(isPlayerRef) : null; return r != null ? seatOf(r) : sa.ctrl; };
const totalMv = (s, ids) => ids.reduce((n, id) => n + (ch(s, s.objs[id]).cmc || 0), 0);
/** The first cards (in order) that fit under a total mana value. */
const underCap = (s, ids, cap) => ids.reduce((out, id) => (totalMv(s, [...out, id]) <= cap ? [...out, id] : out), []);
/** Choser$: who picks the cards (an opponent: Fact or Fiction-like); with several, the controller names one.
 * shortcut: a bot that picks for an opponent takes the first card, not the worst for them; upgrade when bots evaluate cards */
function chooserOf(s, sa, p) {
  if (!p.Choser) return sa.ctrl;
  const seats = defined(s, sa, p.Choser).filter(isPlayerRef).map(seatOf).filter(x => !s.players[x].lost);
  if (seats.length < 2) return seats[0] ?? sa.ctrl;
  return seatOf(ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Welcher Spieler wählt?', options: seats.map(x => `p${x}`), min: 1, max: 1, default: [`p${seats[0]}`] })[0]);
}
effect('Dig', ['ChangeType', 'StaticEffect', 'ForEachColorPair', 'WithDifferentPowers', 'ImprintRevealed', 'WithCounters', 'Choser', 'SetChosenPlayer', 'ExileWithCounters', 'DigNum', 'ChangeNum', 'ChangeValid', 'DestinationZone', 'DestinationZone2', 'LibraryPosition', 'LibraryPosition2', 'Reveal', 'NoReveal',
  'Defined', 'Optional', 'AnyNumber', 'ForceRevealToController', 'ForceReveal', 'DefinedExiler', 'PromptToSkipOptionalAbility', 'OptionalAbilityPrompt', 'RestRandomOrder', 'RememberChanged', 'Tapped', 'Attacking', 'RevealOptional', 'DestZone2Optional', 'ExileFaceDown', 'SkipReorder', 'NoLooking', 'Imprint', 'WithMayLook', 'FromBottom', 'RememberMovedToZone', 'RememberRevealed', 'WithTotalCMC', 'GainControl', 'FaceDown', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness'], (s, sa, p) => dig(s, sa, p));
/** "You may put a creature card and/or a land card from among them into your hand": at most one card for each ChangeValid$ part; each player picks their own. */
effect('DigMultiple', ['DigNum', 'ChangeValid', 'DestinationZone', 'DestinationZone2', 'LibraryPosition', 'Reveal', 'Defined', 'Optional', 'RestRandomOrder', 'SourceZone', 'ChangeLater', 'RememberChanged', 'ImprintRest'], (s, sa, p) => dig(s, sa, p, true));
const assignable = (s, sa, ids, parts) => !ids.length || parts.some((v, i) => valid(s, ids[0], v, sa) && assignable(s, sa, ids.slice(1), parts.filter((_, j) => j !== i)));

function dig(s, sa, p, multi = false) {
  const n = amount(s, sa, p.DigNum ?? 1), chooser = chooserOf(s, sa, p);
  if (p.SetChosenPlayer === 'True') for (const o of [sa, s.objs[sa.src]].filter(Boolean)) (o.chosen ||= {}).player = `p${chooser}`; // "the opponent who chose" (Allure of the Unknown)
  for (const seat of affectedPlayers(s, sa, p)) {
    const cards = p.FromBottom === 'True' ? s.players[seat].library.slice(-Math.max(0, n) || Infinity) : top(s, seat, n);
    if (!cards.length) continue;
    const shown = p.RevealOptional !== 'True' || ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${names(s, cards)} aufdecken?`, default: true }); // "you may reveal it. If it's a creature card, …" (Doors of Durin)
    if (p.Reveal === 'True' || (p.RevealOptional === 'True' && shown)) log(s, `Aufgedeckt: ${names(s, cards)}`);
    if (p.RememberRevealed && shown) sa.remembered.push(...cards);
    const ok = p.ChangeValid ? cards.filter(id => valid(s, id, p.ChangeValid, sa)) : cards;
    const cap = p.WithTotalCMC != null ? amount(s, sa, p.WithTotalCMC) : null;
    const pw = p.WithDifferentPowers === 'True' ? id => ch(s, s.objs[id]).p ?? 0 : null, distinct = v => new Set(v.map(pw)).size === v.length; // "any number of creature cards with different powers" (Rip, Spawn Hunter)
    const any = p.ChangeNum === 'Any', k = p.ChangeNum === 'All' || any ? ok.length : Math.min(amount(s, sa, p.ChangeNum ?? 1), ok.length); // "Any": any number of them
    const parts = multi ? p.ChangeValid.split(',') : null, best = parts && ok.reduce((a, id) => (assignable(s, sa, [...a, id], parts) ? [...a, id] : a), []);
    // ChangeNum$ All + Optional: "you may put it onto the battlefield" (Explorer's Scope), all or none; the controller sees them
    const pairs = p.ForEachColorPair === 'True' && ['W', 'U', 'B', 'R', 'G'].flatMap((a, i, all) => all.slice(i + 1).map(b => [a, b])); // "for each color pair, choose a card that's exactly those colors" (Niv-Mizzet Reborn)
    const pick = pairs ? pairs.reduce((got, [a, b]) => {
      const opts = ok.filter(id => !got.includes(id) && String(ch(s, s.objs[id]).colors.slice().sort()) === String([a, b].sort()));
      return opts.length ? [...got, ...ask(s, { seat, kind: 'choose', prompt: `Karte, die genau ${a}${b} ist`, options: opts, min: 1, max: 1, default: opts.slice(0, 1) })] : got;
    }, []) : multi ? ask(s, { seat, kind: 'choose', prompt: `Je eine Karte: ${parts.join(', ')}`, options: ok, min: p.Optional === 'True' ? 0 : best.length, max: best.length, default: best,
      validate: v => (assignable(s, sa, v, parts) ? null : 'Höchstens eine Karte jeder Art') })
      : p.ChangeNum === 'All' ? (p.Optional === 'True' && ok.length && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${names(s, ok)}: ${p.OptionalAbilityPrompt || 'nehmen?'}`, default: true }) ? [] : ok) : ask(s, { seat: chooser, kind: 'choose', prompt: `${k} Karte(n) wählen`, options: ok,
        min: p.Optional === 'True' || p.AnyNumber === 'True' || any ? 0 : k, max: k, default: pw ? ok.filter((id, i) => ok.findIndex(x => pw(x) === pw(id)) === i).slice(0, k) : cap == null ? ok.slice(0, k) : underCap(s, ok.slice(0, k), cap),
        ...((cap != null || pw) && { validate: v => (cap != null && totalMv(s, v) > cap ? `Zusammen höchstens Manawert ${cap}` : pw && !distinct(v) ? 'Die Karten brauchen verschiedene Stärken' : null) }) }); // "with total mana value 4 or less" (Ao) // "with total mana value 4 or less" (Ao)
    if (p.ChangeLater === 'True') { // the chosen cards stay put for a later ChangeZone (Green Sun's Twilight: hand, or battlefield if X >= 5)
      sa.remembered.push(...pick);
      if (p.ImprintRest === 'True' && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...cards.filter(id => !pick.includes(id)));
      continue;
    }
    const dest = ZONES[p.DestinationZone || 'Hand'], moved = [];
    for (const id of pick) {
      if (dest === 'library') { place(s, seat, [id], (p.LibraryPosition ?? '-1') === '-1' ? 'bottom' : 'top'); continue; } // Forge: bottom unless given
      const o = move(s, id, dest, { tapped: p.Tapped === 'True', by: sa.src, exiler: exiler(s, sa, p), ctrl: p.GainControl === 'True' && dest === 'battlefield' ? sa.ctrl : undefined,
        ...(p.WithCounters && dest === 'battlefield' && { carry: { extraCounters: { [p.WithCounters.toUpperCase()]: 1 } } }), // "with a shield counter on it" (Elspeth Resplendent)
        faceDown: p.FaceDown === 'True' && dest === 'battlefield' ? faceDownKey(p) : p.ExileFaceDown === 'True' && dest === 'exile' ? '@facedown' : undefined, lookers: p.WithMayLook === 'True' ? [sa.ctrl] : undefined }); // 406.3
      if (o) moved.push(o.id);
      if (o && dest === 'exile' && p.ExileWithCounters) addCounters(s, o.id, p.ExileWithCounters, 1); // "exile it with a silver counter on it" (Karn, Scion of Urza)
      if (o && dest === 'battlefield' && p.Attacking === 'True') enterAttacking(s, o.id, o.ctrl, s.combat?.attackers[sa.src]?.target); // "tapped and attacking" (Winota, 508.4)
    }
    if (p.RememberChanged || p.RememberMovedToZone === '1') sa.remembered.push(...moved);
    const live = moved.filter(id => s.objs[id]?.zone === 'battlefield');
    if (p.StaticEffect && live.length) s.effects.push({ ts: s.ts++, ids: live, mod: modOf(s, sa, svarParams(sa.svars[p.StaticEffect])), until: null }); // "it's an enchantment in addition to its other types" (Arbiter of the Ideal), as in ChangeZone
    if ((p.Imprint || p.ImprintRevealed === 'True') && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...moved); // ImprintRevealed: shortcut: the revealed cards that moved, upgrade if one stays put (Soulfire Eruption)
    const rest = cards.filter(id => !pick.includes(id)), dest2 = ZONES[p.DestinationZone2 || 'Library'];
    if (dest2 !== 'library' && p.DestZone2Optional === 'True' && rest.length && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${names(s, rest)}: ${p.DestinationZone2 === 'Graveyard' ? 'auf den Friedhof legen' : 'bewegen'}?`, default: true })) continue; // "otherwise, you may put it into your graveyard" (Nylea)
    if (dest2 !== 'library') { for (const id of rest) { const o = move(s, id, dest2, { by: sa.src }); if (o && dest2 === 'exile' && p.ExileWithCounters) addCounters(s, o.id, p.ExileWithCounters, 1); if (o && p.RememberMovedToZone === '2') sa.remembered.push(o.id); } continue; }
    if (p.RememberMovedToZone === '2') sa.remembered.push(...rest); // Kenessos: the card left on top may go to the bottom
    const where = (p.LibraryPosition2 ?? '-1') === '-1' ? 'bottom' : 'top';
    if (p.RestRandomOrder === 'True') shuffle(s, rest);
    place(s, seat, p.RestRandomOrder === 'True' || p.SkipReorder ? rest : order(s, sa.ctrl, rest, where === 'top' ? 'Reihenfolge oben' : 'Reihenfolge unten'), where);
  }
}

effect('RearrangeTopOfLibrary', ['NumCards', 'Defined', 'MayShuffle'], (s, sa, p) => {
  const n = amount(s, sa, p.NumCards ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) {
    place(s, seat, order(s, sa.ctrl, top(s, seat, n), 'Reihenfolge oben (erste = oberste)'), 'top');
    if (p.MayShuffle === 'True' && ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: 'Bibliothek mischen?', default: false })) shuffleLibrary(s, seat, sa.ctrl);
  }
});

// RevealValid$: only matching cards may be revealed; RevealOptional$: the controller may decline (Herald's Horn)
effect('PeekAndReveal', ['PeekAmount', 'Defined', 'RememberRevealed', 'NoPeek', 'NoReveal', 'RevealValid', 'RevealOptional', 'RememberPeeked', 'ImprintRevealed'], (s, sa, p) => {
  const n = amount(s, sa, p.PeekAmount ?? 1);
  for (const seat of affectedPlayers(s, sa, p)) {
    const cards = top(s, seat, n), shown = p.RevealValid ? cards.filter(id => valid(s, id, p.RevealValid, sa)) : cards;
    if (p.RememberPeeked === 'True') sa.remembered.push(...cards);
    if (!shown.length) continue;
    if (p.NoReveal !== 'True') {
      if (p.RevealOptional === 'True' && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: `${names(s, shown)} aufdecken?`, default: true })) continue;
      log(s, `Aufgedeckt: ${names(s, shown)}`);
      // shown to the revealing player even when nothing asks about it afterwards (Commander Spock: a spell too expensive to cast); shortcut: the others see it in the log only
      ask(s, { seat: sa.ctrl, kind: 'look', prompt: `Aufgedeckt (${obj(s, sa.src)?.lki ? obj(s, sa.src).name : ch(s, obj(s, sa.src)).name})`, options: shown, default: true });
    }
    if (p.RememberRevealed) sa.remembered.push(...shown);
    if (p.ImprintRevealed === 'True' && s.objs[sa.src]) (s.objs[sa.src].imprinted ||= []).push(...shown); // Atraxa, Grand Unifier
  }
});

effect('Shuffle', ['Defined', 'Optional'], (s, sa, p) => { // 701.24a
  for (const seat of affectedPlayers(s, sa, p, 'You')) {
    if (p.Optional && !ask(s, { seat, kind: 'yesno', prompt: 'Bibliothek mischen?', default: true })) continue;
    shuffleLibrary(s, seat, sa.ctrl);
    log(s, `${s.players[seat].name} mischt die Bibliothek`);
  }
});

/** 701.44: reveal the top card; a land goes to hand, otherwise a +1/+1 counter and the card may go to the graveyard. */
effect('Explore', ['Defined', 'Num'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p, 'Self')) {
    const seat = (s.objs[id] ?? s.lki[id])?.ctrl;
    if (seat == null || zoneHooks.keywordAction?.(s, 'Explore', id)) continue; // 614.1 (Topography Tracker)
    for (let i = amount(s, sa, p.Num ?? 1); i > 0; i--) {
      const [r] = top(s, seat, 1), c = r != null ? ch(s, s.objs[r]) : null;
      if (c) log(s, `${s.players[seat].name} erkundet: ${c.name}`);
      if (c?.types.includes('Land')) move(s, r, 'hand');
      else {
        if (s.objs[id]?.zone === 'battlefield') addCounters(s, id, 'P1P1', 1); // a creature explores even if it left (Forge)
        if (c && ask(s, { seat, kind: 'yesno', prompt: `${c.name} in den Friedhof legen?`, default: false })) move(s, r, 'graveyard');
      }
      s.events.push({ type: 'Explores', card: id, explored: r ?? null, player: seat });
    }
  }
});

/** 701.40a manifest, 701.58a cloak (with ward {2}): put cards onto the battlefield face down as 2/2 creatures, one at a time (701.40c). */
function manifest(s, sa, p, down) {
  const n = amount(s, sa, p.Amount ?? 1);
  for (const seat of affectedPlayers(s, sa, { Defined: p.DefinedPlayer ?? 'You' })) {
    let ids;
    if (p.Choices || p.ChoiceZone) {
      const opts = s.players[seat][ZONES[p.ChoiceZone || 'Hand']].filter(id => !p.Choices || valid(s, id, p.Choices, sa)), k = Math.min(n, opts.length);
      ids = k ? ask(s, { seat, kind: 'choose', prompt: p.ChoiceTitle || `${k} Karte(n) verdeckt ins Spiel`, options: opts, min: k, max: k, default: opts.slice(0, k) }) : [];
    } else ids = (p.Defined ?? 'TopOfLibrary') === 'TopOfLibrary' ? top(s, seat, n) : affectedObjects(s, sa, p);
    if (p.Shuffle) shuffle(s, ids);
    for (const id of ids) {
      const o = move(s, id, 'battlefield', { faceDown: down, ctrl: seat, tapped: p.Tapped === 'True', by: sa.src });
      if (!o) continue;
      o.manifested = true; // 701.40b: may be turned face up for its mana cost if it's a creature card
      if (p.RememberManifested || p.RememberCloaked) sa.remembered.push(o.id);
    }
  }
}
const MANIFEST = ['Amount', 'Defined', 'DefinedPlayer', 'Choices', 'ChoiceZone', 'ChoiceTitle', 'Shuffle', 'Tapped'];
effect('Manifest', [...MANIFEST, 'RememberManifested'], (s, sa, p) => manifest(s, sa, p, '@facedown'));
effect('Cloak', [...MANIFEST, 'RememberCloaked'], (s, sa, p) => manifest(s, sa, p, '@facedown-ward'));
// 701.62a: look at the top two cards, manifest one, put the other into the graveyard
effect('ManifestDread', ['Amount', 'DefinedPlayer', 'RememberManifested'], (s, sa, p) => {
  for (let i = amount(s, sa, p.Amount ?? 1); i > 0; i--) for (const seat of affectedPlayers(s, sa, { Defined: p.DefinedPlayer ?? 'You' })) {
    const two = top(s, seat, 2);
    if (!two.length) continue;
    const [pick] = two.length > 1 ? ask(s, { seat, kind: 'choose', prompt: 'Grauen manifestieren: welche Karte verdeckt ins Spiel?', options: two, min: 1, max: 1, default: [two.find(id => is(ch(s, s.objs[id]), 'Creature')) ?? two[0]] }) : two;
    const o = move(s, pick, 'battlefield', { faceDown: '@facedown', ctrl: seat, by: sa.src });
    if (o) { o.manifested = true; if (p.RememberManifested) sa.remembered.push(o.id); }
    const gy = two.filter(id => id !== pick).map(id => move(s, id, 'graveyard')?.id).filter(id => id != null);
    s.events.push({ type: 'ManifestDread', player: seat, cards: gy, card: o?.id }); // cards: put into the graveyard this way (Paranormal Analyst)
  }
});
