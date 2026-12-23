// Rule invariants checked after every action in simulations and tests. Return a list of violations (German).
import { sba } from './sba.js';
import { withAnswers } from './ask.js';
import { mayLookAt } from './statics.js';
import { hooks } from './zones.js';

/** Invariants of a game state. */
export function invariants(s) {
  const out = [], seen = new Map();
  const zones = [['battlefield', s.battlefield], ['phased', s.phased || []], ['stack', s.stack], ['exile', s.exile], ['command', s.command],
    ...s.players.flatMap(p => ['library', 'hand', 'graveyard'].map(z => [z, p[z]]))];
  for (const [z, ids] of zones) for (const id of ids) {
    if (seen.has(id)) out.push(`Objekt ${id} liegt zweimal (${seen.get(id)}, ${z})`); // 400.1: one zone at a time
    seen.set(id, z);
    if (!s.objs[id]) out.push(`Objekt ${id} in ${z} fehlt`);
    else if (s.objs[id].zone !== z) out.push(`Objekt ${id}: zone ${s.objs[id].zone}, liegt aber in ${z}`);
  }
  // while a decision is pending, the unit is half done: an object can be between zones (e.g. "pay 2 life or it enters tapped")
  if (!s.decision) for (const id of Object.keys(s.objs)) if (!seen.has(+id)) out.push(`Objekt ${id} liegt in keiner Zone`);
  const perCard = {};
  for (const o of Object.values(s.objs)) for (const card of new Set([o.card, o.melded, ...(o.merged || []).map(x => x.card)])) if (card) perCard[card] = (perCard[card] || 0) + 1; // 713.1a: a melded permanent is two cards; 731.2: a merged one each of its cards
  for (const [card, c] of Object.entries(s.cards)) { // cards are never created or lost; those of a player who left are gone (800.4a)
    const want = s.players[c.owner].lost ? 0 : 1;
    if ((perCard[card] || 0) !== want) out.push(`Karte ${card} gibt es ${perCard[card] || 0}-mal statt ${want}-mal`);
  }
  for (const p of s.players) {
    if (!p.lost && p.life <= 0 && !s.decision && !hooks.cantLose?.(s, p.seat, 'LifeReachedZero')) out.push(`${p.name} lebt mit ${p.life} Leben`); // 704.5a
    if (!p.lost) continue;
    if ([...p.library, ...p.hand, ...p.graveyard].length) out.push(`${p.name} ist ausgeschieden, hat aber noch Karten`); // 800.4a
    if (Object.values(s.objs).some(o => o.owner === p.seat || (o.ctrl === p.seat && o.zone === 'battlefield'))) out.push(`${p.name} ist ausgeschieden, hat aber noch Objekte`);
  }
  if (!s.over && !s.decision && s.turn.priority != null) { // 117.5: before a player gets priority, SBAs are done and triggers are on the stack
    if (s.players[s.turn.priority].lost) out.push('Priorität bei ausgeschiedenem Spieler');
    if (s.pending.length) out.push('Priorität, obwohl Auslöser noch nicht auf dem Stapel sind');
    if (withAnswers([], () => sba(structuredClone(s)), true)) out.push('Priorität, obwohl zustandsbasierte Aktionen anstehen');
  }
  return out;
}

const PUBLIC = ['battlefield', 'phased', 'stack', 'exile', 'command', 'graveyard'];

/** Hidden information in a player's view (view.js): other hands, libraries, the random seed, the replay base. */
export function leaks(s, v) {
  const peek = v.seat != null ? mayLookAt(s, v.seat) : new Set(); // MayLookAt statics
  const out = [], mine = v.decision?.ask ? new Set([...(v.decision.ask.options || []), ...(v.decision.ask.reveal || [])].map(x => String(x?.id ?? x))) : new Set();
  for (const id of Object.keys(v.objs)) {
    const o = s.objs[id];
    if (o && !PUBLIC.includes(o.zone) && !(o.zone === 'hand' && o.owner === v.seat) && !mine.has(id) && !peek.has(o.id)) out.push(`Sicht ${v.seat}: ${o.zone} ${id} sichtbar`);
  }
  for (const p of v.players) {
    if (typeof p.library !== 'number') out.push(`Sicht ${v.seat}: Bibliothek von ${p.name} sichtbar`);
    if (p.seat !== v.seat && typeof p.hand !== 'number') out.push(`Sicht ${v.seat}: Hand von ${p.name} sichtbar`);
  }
  for (const o of Object.values(v.objs)) if (s.objs[o.id]?.hidden && s.objs[o.id].ctrl !== v.seat && !peek.has(o.id) && (o.hidden || o.card || o.real)) out.push(`Sicht ${v.seat}: verdeckte Karte ${o.id} erkennbar`);
  const visible = new Set([...Object.values(v.objs).map(o => o.card), ...s.players.flatMap(p => p.commanders)]);
  for (const card of Object.keys(v.cards)) if (!visible.has(card)) out.push(`Sicht ${v.seat}: Karte ${card} sichtbar`);
  if ('rng' in v || (v.decision && ('base' in v.decision || 'journal' in v.decision))) out.push(`Sicht ${v.seat}: Zufallszustand oder Wiederholungsbasis sichtbar`);
  return out;
}
