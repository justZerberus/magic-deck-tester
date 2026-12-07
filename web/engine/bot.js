// Simple bot players: they answer every question with a rule of thumb, play a land, cast what they can afford
// (most expensive first), equip, use planeswalkers, attack the weakest opponent and block sensibly.
const MAIN = ['main1', 'main2'];

const landsOut = g => g.bf.filter(x => g.is(x, 'land')).length;
/** Rough worth of a card or permanent for the bot. */
const value = (g, id) => (g.is(id, 'land') ? (landsOut(g) < 6 ? 8 : 1) : g.mv(id) + (g.bf.includes(id) && g.is(id, 'creature') ? g.power(id) : 0) + (g.s.objs[id]?.cmdr ? 10 : 0));
const best = (g, ids, n) => [...ids].sort((a, b) => value(g, b) - value(g, a)).slice(0, n);
const worst = (g, ids, n) => [...ids].sort((a, b) => value(g, a) - value(g, b)).slice(0, n);
const weakestOpp = g => g.s.opps.map((o, i) => [o, i]).filter(([o]) => !o.out).sort((a, b) => a[0].life - b[0].life)[0]?.[1] ?? 0;
const LOSE = new Set(['graveyard', 'exile', 'library']);

/** Answer the bot's open question. Falls back to simpler answers if the first one is refused. */
export function botAnswer(T, g) {
  const p = g.s.prompt, s = g.s;
  const tryAll = (...vs) => vs.some(v => T.attempt(() => g.answer(v)));
  let ok;
  switch (p.type) {
    case 'mulligan': {
      const l = s.zones.hand.filter(x => g.is(x, 'land')).length;
      ok = tryAll(s.mulls >= 2 || (l >= 2 && l <= 5) ? 'keep' : 'mull');
      break;
    }
    case 'bottom': case 'discard': {
      const hand = s.zones.hand, lands = hand.filter(x => g.is(x, 'land'));
      const extra = landsOut(g) + lands.length > 6 ? lands : [];
      ok = tryAll([...extra, ...worst(g, hand.filter(x => !extra.includes(x)), p.n)].slice(0, p.n));
      break;
    }
    case 'legend': ok = tryAll(best(g, p.ids, 1)[0]); break;
    case 'attach': ok = tryAll(best(g, p.ids, 1)); break;
    case 'pick': { // losing cards (sacrifice, discard, exile as a cost) -> the least valuable; getting cards -> the best
      const lose = p.then.some(t => (t.op === 'move' && LOSE.has(t.to) && t.to !== 'library') || t.op === 'tap');
      const k = p.upTo && lose && !p.else ? 0 : p.n; // "if you do" choices: pay the cheapest part
      ok = tryAll(lose ? worst(g, p.ids, k) : best(g, p.ids, k), worst(g, p.ids, p.n));
      break;
    }
    case 'mode': {
      const useful = p.options.map((_, i) => i).sort((a, b) => score(p.steps[b]) - score(p.steps[a]));
      ok = tryAll(useful.slice(0, p.n), useful.slice(0, 1), [0]);
      break;
    }
    case 'search': {
      const ids = s.zones.library.filter(x => g.matches(x, p.filter, p.src));
      ok = tryAll(best(g, ids, p.max), []);
      break;
    }
    case 'scry': {
      const keepLands = landsOut(g) < 5;
      const top = p.ids.filter(x => keepLands || !g.is(x, 'land'));
      ok = tryAll({ top, bottom: p.ids.filter(x => !top.includes(x)) });
      break;
    }
    case 'chooseOpp': ok = tryAll(weakestOpp(g), ...s.opps.map((_, i) => i)); break;
    case 'tablePick': {
      const val = c => { const h = T.games[c.seat]; return value(h, c.id) + (p.st.act === 'damage' && h.toughness(c.id) <= p.st.amt ? 20 : 0) - h.s.life / 10; };
      const order = p.cands.map((c, i) => i).sort((a, b) => val(p.cands[b]) - val(p.cands[a]));
      ok = tryAll(order.slice(0, p.n));
      break;
    }
    case 'block': ok = tryAll(blockPlan(T, g, p), {}); break;
    case 'mayPay': case 'yesno': case 'commanderZone': ok = tryAll(true, false); break;
    case 'manual': ok = tryAll(true); break; // a bot can't carry out "do it by hand": skip it
    case 'wait': return;
    default: ok = tryAll(true, false, []);
  }
  if (!ok) { g.log(`Bot überspringt: ${p.text}`); s.prompt = null; g.run(); }
}

/** How much a mode's steps do for the bot (modes that only log "no effect" come last). */
const score = steps => steps.reduce((n, st) => n + (st.op === 'info' ? 0 : st.op === 'manual' ? 0.5 : 2), 0);

/** One action on the bot's own turn. */
export function botTurn(T, g) {
  const s = g.s;
  if (s.step === 'waiting' || s.over) return;
  if (MAIN.includes(s.step) && !s.stack.length) {
    if (s.lands < 1 + (s.landBonus || 0)) {
      for (const id of s.zones.hand.filter(x => g.is(x, 'land'))) if (T.attempt(() => g.playLand(id))) return;
    }
    const wipe = id => /\b(?:destroy|exile) all creatures\b|damage to each creature/i.test(g.face(id).text || '');
    const mine = g.bf.filter(x => g.is(x, 'creature')).length;
    const theirs = Math.max(0, ...T.games.filter(h => h !== g && !h.s.over).map(h => h.bf.filter(x => h.is(x, 'creature')).length));
    const spells = [...s.zones.command, ...s.zones.hand, ...s.zones.exile.filter(x => g.playable(x).ok)]
      .filter(x => !g.is(x, 'land') && !(wipe(x) && mine >= theirs))
      .sort((a, b) => g.mv(b) - g.mv(a));
    const mana = g.manaSources().length + Object.values(s.pool).reduce((n, k) => n + k, 0);
    for (const id of spells) {
      const x = g.face(id).manaCost?.includes('{X}') ? Math.max(0, mana - g.mv(id)) : 0;
      if (g.mv(id) + x <= mana && T.attempt(() => g.cast(id, { x }))) return;
    }
    const creatures = g.bf.filter(x => g.is(x, 'creature'));
    for (const eq of g.bf.filter(x => g.info(x).equip && !s.objs[x].attached)) {
      const to = best(g, creatures, 1)[0];
      if (to && T.attempt(() => g.equip(eq, to))) return;
    }
    for (const pw of g.bf.filter(x => g.is(x, 'planeswalker') && s.objs[x].pwUsed !== s.turn)) {
      const abs = g.info(pw).loyalty;
      const i = abs.findIndex(a => a.delta.startsWith('+') || a.delta === '0');
      if (i >= 0 && T.attempt(() => g.loyalty(pw, i))) return;
    }
  }
  if (s.step === 'combat_attack' && !s.stack.length && !g.attackers().length && s.attacked !== s.turn) {
    const plan = attackPlan(T, g);
    if (Object.keys(plan).length && T.attempt(() => g.attack(plan))) return;
  }
  if (!T.attempt(() => g.pass())) { g.log('Bot kann nicht weiter'); s.step = 'cleanup'; g.later({ op: 'turn' }); g.run(); }
}

/** Attack the weakest opponent with every creature no blocker of theirs can kill without dying. */
function attackPlan(T, g) {
  const target = weakestOpp(g), opp = g.s.opps[target];
  if (!opp || opp.out) return {};
  const d = T.games[opp.seat], blockers = d.bf.filter(x => d.canBlock(x)), plan = {};
  for (const id of g.bf.filter(x => g.canAttack(x))) {
    const p = g.power(id), t = g.toughness(id), fly = g.kw(id, 'flying');
    if (p <= 0) continue;
    const bad = blockers.some(b => (!fly || d.kw(b, 'flying') || d.kw(b, 'reach')) && (d.power(b) >= t || d.kw(b, 'deathtouch')) && d.toughness(b) > p);
    if (!bad) plan[id] = target;
  }
  return plan;
}

/** Block to survive, trade when it pays, chump-block only when the damage would be deadly. */
function blockPlan(T, g, p) {
  const a = T.games[p.from], v = {}, used = new Set();
  const incoming = p.attackers.reduce((n, id) => n + Math.max(0, a.power(id)), 0);
  const danger = g.s.life - incoming <= 5;
  for (const at of [...p.attackers].sort((x, y) => a.power(y) - a.power(x))) {
    if (a.kw(at, 'menace') || a.unblockable(at)) continue;
    const ap = a.power(at), dt = a.kw(at, 'deathtouch');
    const can = g.bf.filter(b => !used.has(b) && g.canBlock(b) && (!a.kw(at, 'flying') || g.kw(b, 'flying') || g.kw(b, 'reach')));
    const safe = can.find(b => !dt && g.toughness(b) > ap);
    const trade = can.find(b => g.power(b) >= a.toughness(at) && value(g, b) <= value(a, at));
    const chump = danger && ap > 0 ? worst(g, can, 1)[0] : null;
    const b = safe || trade || chump;
    if (b) { v[b] = at; used.add(b); }
  }
  return v;
}
