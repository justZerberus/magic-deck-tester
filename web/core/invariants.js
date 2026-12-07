// Rule invariants checked after every action in simulations and tests. Returns a list of violations (German).
// shortcut: zones, life and the stack only; M5 adds more (priority holder alive, no hidden info in views …).

export function invariants(s) {
  const out = [], seen = new Map();
  const zones = [['battlefield', s.battlefield], ['stack', s.stack], ['exile', s.exile], ['command', s.command],
    ...s.players.flatMap(p => ['library', 'hand', 'graveyard'].map(z => [z, p[z]]))];
  for (const [z, ids] of zones) for (const id of ids) {
    if (seen.has(id)) out.push(`Objekt ${id} liegt zweimal (${seen.get(id)}, ${z})`); // 400.1: one zone at a time
    seen.set(id, z);
    if (!s.objs[id]) out.push(`Objekt ${id} in ${z} fehlt`);
    else if (s.objs[id].zone !== z) out.push(`Objekt ${id}: zone ${s.objs[id].zone}, liegt aber in ${z}`);
  }
  // while a decision is pending, the unit is half done: an object can be between zones (e.g. "pay 2 life or it enters tapped")
  if (!s.decision) for (const id of Object.keys(s.objs)) if (!seen.has(+id)) out.push(`Objekt ${id} liegt in keiner Zone`);
  for (const p of s.players) {
    if (!p.lost && p.life <= 0 && !s.decision) out.push(`${p.name} lebt mit ${p.life} Leben`); // 704.5a
    if (p.lost && [...p.library, ...p.hand, ...p.graveyard].length) out.push(`${p.name} ist ausgeschieden, hat aber noch Karten`); // 800.4a
  }
  if (!s.over && !s.decision && s.turn.priority != null && s.players[s.turn.priority].lost) out.push('Priorität bei ausgeschiedenem Spieler');
  return out;
}
