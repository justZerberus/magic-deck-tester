// ChangeZone / ChangeZoneAll: search, tutor, bounce, exile, reanimate (400, 701.23 search).
import { effect, affectedObjects, affectedPlayers } from '../ability.js';
import { amount, valid, defined } from '../eval.js';
import { move } from '../../zones.js';
import { shuffleLibrary, isPlayerRef, seatOf } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch } from '../../state.js';

const Z = { Library: 'library', Hand: 'hand', Graveyard: 'graveyard', Battlefield: 'battlefield', Exile: 'exile', Stack: 'stack', Command: 'command' };
const zones = v => (v || '').split(',').map(z => Z[z.trim()]).filter(Boolean);

function moveOpts(s, sa, p) {
  return { tapped: p.Tapped === 'True', pos: p.LibraryPosition === '-1' ? 'bottom' : 'top', ctrl: p.GainControl ? sa.ctrl : undefined };
}

function moveAll(s, sa, p, ids) {
  const dest = Z[p.Destination], out = [];
  for (const id of ids) {
    const n = move(s, id, dest, moveOpts(s, sa, p));
    if (n) out.push(n.id);
  }
  if (p.RememberChanged) sa.remembered.push(...out);
  return out;
}

effect('ChangeZone', ['Origin', 'Destination', 'Defined', 'ChangeType', 'ChangeNum', 'Tapped', 'Shuffle', 'Mandatory', 'Reveal',
  'RememberChanged', 'LibraryPosition', 'DefinedPlayer', 'GainControl', 'Hidden', 'NoLooking', 'Optional', 'AnyNumber'], (s, sa, p) => {
  const origins = zones(p.Origin);
  if (p.ValidTgts || p.Defined) { // Hidden$ with Defined$: those cards (Forge)
    const ids = affectedObjects(s, sa, p).filter(id => s.objs[id] && (!origins.length || origins.includes(s.objs[id].zone)));
    if (p.Optional && ids.length && !ask(s, { seat: sa.ctrl, kind: 'yesno', prompt: 'Ausführen?', default: true })) return;
    moveAll(s, sa, p, ids);
    return;
  }
  // hidden zones: the player chooses among the matching cards (701.23b: may fail to find in a hidden zone)
  const seats = p.DefinedPlayer ? defined(s, sa, p.DefinedPlayer).filter(isPlayerRef).map(seatOf) : [sa.ctrl];
  for (const seat of seats) {
    const cands = origins.flatMap(z => (['library', 'hand', 'graveyard'].includes(z) ? s.players[seat][z] : s[z].filter(id => s.objs[id].ctrl === seat)))
      .filter(id => !p.ChangeType || valid(s, id, p.ChangeType, { ...sa, ctrl: seat }));
    const n = Math.min(p.ChangeNum === 'All' ? cands.length : amount(s, sa, p.ChangeNum ?? 1), cands.length);
    const hidden = origins.includes('library') || origins.includes('hand');
    const min = p.Mandatory || !hidden ? n : 0;
    const pick = ask(s, { seat, kind: 'choose', prompt: `${p.ChangeTypeDesc || p.ChangeType || 'Karte'}: ${n} wählen`, options: cands, min, max: n,
      default: pickDefault(s, cands, n) });
    moveAll(s, sa, p, pick);
    if (origins.includes('library') && p.Shuffle !== 'False') shuffleLibrary(s, seat); // 701.23a
  }
});

/** Default pick: different names first (two different basic lands), then highest mana value. */
function pickDefault(s, ids, n) {
  const seen = new Set(), first = [], rest = [];
  for (const id of ids) { const name = ch(s, s.objs[id]).name; (seen.has(name) ? rest : first).push(id); seen.add(name); }
  return [...first, ...rest].slice(0, n);
}

effect('ChangeZoneAll', ['Origin', 'Destination', 'ChangeType', 'Defined', 'Shuffle', 'Tapped', 'RememberChanged', 'LibraryPosition'], (s, sa, p) => {
  const origins = zones(p.Origin);
  const ids = origins.flatMap(z => (['library', 'hand', 'graveyard'].includes(z) ? s.players.flatMap(pl => pl[z]) : [...s[z]]))
    .filter(id => !p.ChangeType || valid(s, id, p.ChangeType, sa));
  moveAll(s, sa, p, ids);
  if (origins.includes('library') && p.Shuffle === 'True') for (const pl of s.players) if (!pl.lost) shuffleLibrary(s, pl.seat);
});
