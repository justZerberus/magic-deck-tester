// Bots (docs/PLAN.md §2.5). A bot is a player who decides from its own view (view.js): it sees no more than a human.
// It may read card definitions (what a card does is public), never the state behind the view.
//   easy:   plays a land and casts what it can, most expensive first, in its main phases; attacks where no blocker can
//           kill the attacker (or for lethal, or with far more attackers than blockers); blocks to survive; never responds.
//   medium: holds instants: removal on attackers and at the end of an opponent's turn, counterspells against expensive
//           spells, combat tricks after blocks; attacks where no blocker kills and survives; trades in combat.
//   hard:   rates each opponent's threat (board, commander) and aims removal, counters and attacks at it, attacks for
//           lethal, spreads attackers, keeps blockers back and mana open for a counterspell.
import { def } from './db.js';
import { view } from './view.js';
import { playerController } from './state.js';
import { act, Illegal } from './game.js';
import { apiOf, paramsOf, harmful } from './forge/ability.js';
import { parseCost } from './costs.js';

const MAIN = ['main1', 'main2'];
const WIPE = /^(DestroyAll|ChangeZoneAll|DamageAll|SacrificeAll|PumpAll)$/;
const TRICK = /^(Pump|PutCounter|Protection|ProtectionAll|Untap)$/;

/**
 * One move of a bot on `seat`: its answer to its open decision, or its action while it has priority.
 * memo: one object per bot for the whole game (remembers actions that turned out illegal this turn).
 */
export function botStep(s, seat, level = 'medium', memo = {}, v = view(s, seat)) {
  const a = botAction(v, level, memo);
  try { return act(s, seat, a); } catch (e) { if (!(e instanceof Illegal)) throw e; }
  if (!s.decision) { memo.failed.add(keyOf(a)); return botStep(s, seat, level, memo); }
  try { return act(s, seat, { type: 'answer', value: s.decision.ask.default }); } catch (e) { if (!(e instanceof Illegal) || !s.decision.cancelable) throw e; }
  memo.failed.add(keyOf(s.decision.journal.action)); // a spell or ability the bot can't finish: take it back, don't try it again this turn
  return act(s, seat, { type: 'cancel' });
}

/** Let bots play every seat until the game ends or `limit` moves. onMove(s, v, prev): after each move, with the view and state it was made from. */
export function botGame(s, levels, { limit = 50000, onMove } = {}) {
  const memos = levels.map(() => ({}));
  for (let i = 0; i < limit && !s.over; i++) {
    const seat = s.decision ? s.decision.seat : s.turn.priority, v = view(s, seat), prev = s;
    s = botStep(s, seat, levels[playerController(s, seat)], memos[seat], v); // 724.5: the controller's level; shortcut: it plays the controlled player's game as its own, upgrade to play against them
    onMove?.(s, v, prev);
  }
  return s;
}

const keyOf = a => `${a.type}:${a.id}:${a.face ?? ''}:${a.ab ?? ''}:${a.alt ?? ''}`;

/** The bot's move from its view: {type: 'answer', value} or a priority action from v.actions. */
export function botAction(v, level = 'medium', memo = {}) {
  if (memo.turn !== v.turn.n) Object.assign(memo, { turn: v.turn.n, failed: new Set() });
  const b = bot(v, level);
  if (v.decision) return { type: 'answer', value: b.answer(v.decision.ask) };
  return b.choose(v.actions.filter(a => a.type !== 'pass' && !a.manual && !['Morph', 'Megamorph', 'Disguise'].includes(a.alt) && !memo.failed.has(keyOf(a)))) || { type: 'pass' }; // shortcut: bots don't cast face down
}

function bot(v, level) {
  const me = v.seat, easy = level === 'easy', hard = level === 'hard', t = v.turn;
  const O = id => v.objs[id], C = id => v.objs[id].ch;
  const is = (id, type) => !!O(id) && C(id).types.includes(type);
  const kw = (id, k) => C(id).keywords.some(x => x === k || x.startsWith(k + ':') || x.startsWith(k + ' '));
  const P = id => C(id).p || 0, T = id => C(id).t || 0;
  const commander = id => !!(O(id).card && v.cards[O(id).card]?.commander);
  const mine = id => O(id).ctrl === me;
  const opps = v.players.filter(p => !p.lost && p.seat !== me).map(p => p.seat);
  const creatures = seat => v.battlefield.filter(id => O(id).ctrl === seat && is(id, 'Creature'));

  /** Rough worth of a permanent or card. */
  const worth = id => {
    const c = C(id);
    if (c.types.includes('Land')) return 1;
    let w = c.cmc || 0;
    if (c.types.includes('Creature')) w += P(id) + T(id) / 2 + c.keywords.length / 2;
    if (c.types.includes('Planeswalker')) w += O(id).counters?.LOYALTY || 0;
    if (commander(id)) w += 5;
    return w;
  };
  const board = seat => v.battlefield.filter(id => O(id).ctrl === seat).reduce((n, id) => n + worth(id), 0);
  /** hard: how dangerous an opponent is (board, commander damage dealt to the bot). */
  const threat = seat => board(seat) + Object.entries(v.players[me].cmdDamage || {}).filter(([card]) => v.cards[card]?.owner === seat).reduce((n, [, d]) => n + d, 0);
  const weakest = () => [...opps].sort((a, b) => v.players[a].life - v.players[b].life)[0];
  const target = () => (hard ? [...opps].sort((a, b) => threat(b) - threat(a))[0] : weakest());

  // ---------------------------------------------------------------------------------------------------------
  // Priority

  const faceOf = a => { const x = O(a.id), d = def(x.def); return d?.faces[a.type === 'cast' ? a.face ?? 0 : x.face || 0]; };
  const paramsFor = a => { const f = faceOf(a); return f && a.ab ? paramsOf(f, a.ab) || {} : null; }; // {}: a granted ability (its params are not in the view)
  const instant = a => { const f = faceOf(a); return !!f && (f.types.includes('Instant') || f.keywords.includes('Flash')); };
  /** What a spell or ability is for: land, permanent, removal, wipe, counter, trick, spell, equip, walker, ability. */
  const role = a => {
    if (a.type === 'play') return 'land';
    if (a.type === 'suspend' || a.type === 'unlock') return 'permanent';
    const p = paramsFor(a), f = faceOf(a);
    if (a.type === 'activate' && a.mana) return 'mana'; // shortcut: bots don't float mana by hand (altars, Spirit Guides); they pay with what auto-pay taps
    if (a.type === 'activate') return !p || apiOf(p) === 'EndTurn' ? 'other' : p.Equip ? 'equip' : p.Planeswalker ? 'walker' : 'ability'; // Sundial: only worth it in response, which bots don't do
    if (!p || p.SP === 'Attach') return f?.types.includes('Creature') ? 'creature' : 'permanent';
    const api = apiOf(p);
    if (api === 'Counter') return 'counter';
    if (WIPE.test(api) && (api !== 'PumpAll' || p.IsCurse === 'True')) return 'wipe';
    if (p.ValidTgts && harmful(p)) return 'removal';
    if (p.ValidTgts && TRICK.test(api)) return 'trick';
    return 'spell';
  };
  const cmc = a => (a.type === 'cast' ? faceOf(a)?.cmc ?? 0 : 0);
  /** Untapped lands and mana rocks (an estimate: the payment itself is the engine's). */
  const manaOpen = () => v.battlefield.filter(id => mine(id) && !O(id).tapped && (is(id, 'Land') || (def(O(id).def)?.faces[O(id).face || 0]?.abilities || []).some(p => p.AB === 'Mana'))).length;
  const wipeGood = () => creatures(me).reduce((n, id) => n + worth(id), 0) < Math.max(0, ...opps.map(p => creatures(p).reduce((n, id) => n + worth(id), 0))) - 3;
  /** Costs a bot pays without thinking: mana, tapping, counters on the source. Not: sacrifice, discard, life, exile. */
  const cheapCost = a => parseCost(paramsFor(a)?.Cost || '').every(x => ['mana', 'T', 'Q', 'AddCounter', 'SubCounter', 'PayEnergy'].includes(x.kind));

  function choose(acts) {
    if (!acts.length) return null;
    const by = r => acts.filter(a => role(a) === r);
    const stackTop = v.stack.length ? O(v.stack.at(-1)) : null;
    if (stackTop) { // something to respond to
      if (easy || stackTop.ctrl === me || stackTop.ability) return null;
      const sc = stackTop.ch, aimsAtMe = Object.values(stackTop.targets || {}).flat().some(r => r === `p${me}` || (O(r) && mine(r)));
      const worthIt = hard ? sc.cmc >= 3 || aimsAtMe || stackTop.ctrl === target() || (sc.types.includes('Creature') && commander(stackTop.id)) : sc.cmc >= 4;
      return worthIt ? by('counter')[0] || null : null;
    }
    const sorcery = t.active === me && MAIN.includes(t.step);
    if (sorcery) {
      const land = by('land')[0];
      if (land) return land;
      const counters = hard ? v.players[me].hand.filter(id => (def(O(id).def)?.faces[0]?.abilities || []).some(p => p.SP === 'Counter')) : [];
      const keep = Math.min(Infinity, ...counters.map(id => C(id).cmc)), open = manaOpen(); // hard: mana for the cheapest counterspell in hand
      const spells = acts.filter(a => a.type === 'cast' || a.type === 'suspend' || a.type === 'unlock').filter(a => {
        const r = role(a);
        if (r === 'wipe') return wipeGood();
        if (r === 'counter') return false;
        if (!easy && instant(a) && r !== 'creature' && r !== 'permanent') return false; // held for an opponent's turn or combat
        return keep === Infinity || commander(a.id) || open - cmc(a) >= keep;
      }).sort((x, y) => cmc(y) - cmc(x));
      if (spells[0]) return spells[0];
      const equip = by('equip').find(a => O(a.id).attachedTo == null && creatures(me).length && !C(a.id).types.includes('Creature')); // Fuzz 199: an Equipment that's a creature can't equip (301.5c), each try was wasted (Lashwrithe: 4 life each)
      if (equip) return equip;
      const walker = by('walker').sort((x, y) => loyalty(y) - loyalty(x))[0];
      if (walker) return walker;
      const ability = by('ability').find(a => cheapCost(a) && (O(a.id).activated || 0) < 2 && (t.step === 'main2' || parseCost(paramsFor(a).Cost || '').some(x => x.kind === 'T')));
      return ability || null;
    }
    if (easy) return null;
    const c = v.combat;
    if (t.step === 'attackers' && t.active !== me && c && Object.values(c.attackers).some(x => x.target === `p${me}`)) return by('removal').find(instant) || null;
    if (t.step === 'blockers' && c && Object.entries(c.attackers).some(([id, x]) => (mine(+id) && x.blocked) || x.blockers.some(b => O(b) && mine(b)))) return by('trick').find(instant) || null;
    if (t.step === 'end' && t.active !== me) {
      const removal = by('removal').find(a => instant(a) && (!hard || opps.some(p => creatures(p).some(id => worth(id) >= 4))));
      return removal || acts.find(a => a.type === 'cast' && instant(a) && ['spell', 'creature', 'permanent'].includes(role(a))) || null;
    }
    return null;
  }
  const loyalty = a => { const p = paramsFor(a), x = parseCost(p?.Cost || '').find(y => y.counter === 'LOYALTY'); return !x ? 0 : x.kind === 'AddCounter' ? +x.n || 0 : -(+x.n || 0); };

  // ---------------------------------------------------------------------------------------------------------
  // Decisions

  function answer(q) {
    if (q.kind === 'choose' && q.target && q.harmful != null) return targets(q);
    if (q.kind === 'attackers') return attackers(q);
    if (q.kind === 'blockers') return blockers(q);
    return q.default;
  }

  /** Harmful: the opponents' best (hard: weighted by threat), stack objects top first; helpful: the bot's own best. */
  function targets(q) {
    const attacking = id => v.combat?.attackers[id]?.target === `p${me}`;
    const score = r => {
      if (typeof r === 'string' && r[0] === 'p') {
        const p = +r.slice(1);
        if (q.harmful === (p === me)) return -100;
        return q.harmful ? 1 + (40 - v.players[p].life) / 10 + (hard ? threat(p) / 20 : 0) : 1;
      }
      if (!O(r)) return 0;
      const own = mine(r), si = v.stack.indexOf(r);
      if (q.harmful === own) return -100 - worth(r); // forced: the least valuable
      if (si >= 0) return 50 + si;
      return worth(r) + (q.harmful && attacking(r) ? 5 : 0) + (hard && q.harmful ? threat(O(r).ctrl) / 10 : 0);
    };
    const sorted = [...q.options].sort((a, b) => score(b) - score(a));
    const good = sorted.filter(r => score(r) > -50).length;
    return sorted.slice(0, Math.max(q.min, Math.min(q.max, good)));
  }

  const flies = id => kw(id, 'Flying');
  const canBlock = (b, a) => !flies(a) || flies(b) || kw(b, 'Reach');
  const untappedBlockers = seat => creatures(seat).filter(id => !O(id).tapped);
  /** A blocker of `seat` kills attacker a (and, with survive, lives). */
  const killedBy = (a, seat, survive) => untappedBlockers(seat).some(b => canBlock(b, a) && (P(b) >= T(a) || kw(b, 'Deathtouch')) && (!survive || (T(b) > P(a) && !kw(a, 'Deathtouch'))));

  function attackers(q) {
    const cands = q.options.map(o => o.id).filter(id => P(id) > 0 || q.options.find(o => o.id === id).must);
    const players = [...new Set(q.options.flatMap(o => o.targets))].filter(r => typeof r === 'string');
    const through = (seat, ids) => { // damage that gets past this opponent's untapped blockers (the biggest attackers get blocked)
      const pw = ids.map(P).sort((a, b) => b - a);
      return pw.slice(untappedBlockers(seat).length).reduce((n, p) => n + p, 0);
    };
    const lethal = opps.find(p => players.includes(`p${p}`) && through(p, cands) >= v.players[p].life);
    const main = lethal ?? target();
    const swarm = cands.length > 2 * untappedBlockers(main).length + 1; // most of them get through whatever is blocked
    const out = [];
    for (const o of q.options) {
      const id = o.id;
      let to = null;
      if (lethal != null || swarm) to = main;
      else if (easy) to = !killedBy(id, main, false) ? main : null;
      else if (!killedBy(id, main, true)) to = main;
      else if (hard) to = opps.find(p => players.includes(`p${p}`) && !killedBy(id, p, true)) ?? null; // spread: someone it can attack safely
      if (to == null && o.must) to = main;
      if (to != null && cands.includes(id)) out.push({ id, target: o.targets.includes(`p${to}`) ? `p${to}` : o.targets[0] });
      else if (o.must) out.push({ id, target: o.targets[0] });
    }
    if (hard && lethal == null) { // keep blockers back if the strongest opponent could otherwise kill the bot next turn
      const danger = Math.max(0, ...opps.map(p => creatures(p).reduce((n, id) => n + P(id), 0)));
      for (const id of [...out].map(x => x.id).sort((a, b) => T(b) - T(a))) {
        const home = creatures(me).filter(c => !out.some(x => x.id === c) || kw(c, 'Vigilance'));
        if (danger - home.reduce((n, c) => n + Math.max(P(c), 1), 0) < v.players[me].life) break;
        const i = out.findIndex(x => x.id === id);
        if (!q.options.find(o => o.id === id).must && !kw(id, 'Vigilance')) out.splice(i, 1);
      }
    }
    for (const [t, n] of Object.entries(q.caps || {})) for (const x of out.filter(x => String(x.target) === t).sort((a, b) => P(b.id) - P(a.id)).slice(n)) out.splice(out.indexOf(x), 1); // the strongest n
    return q.limit != null ? out.sort((a, b) => P(b.id) - P(a.id)).slice(0, q.limit) : out; // "no more than one creature can attack"
  }

  function blockers(q) {
    const atk = [...new Set(q.options.flatMap(o => o.attackers))].sort((a, b) => P(b) - P(a));
    let incoming = atk.reduce((n, a) => n + P(a), 0);
    const out = [], used = new Set();
    const cmdHit = a => commander(a) && (v.players[me].cmdDamage?.[O(a).card] || 0) + P(a) >= 21;
    for (const a of atk) {
      if (kw(a, 'Menace') || q.need?.[a] > 1) continue;
      const cand = q.options.filter(o => !used.has(o.id) && o.attackers.includes(a)).map(o => o.id);
      const kills = b => P(b) >= T(a) || kw(b, 'Deathtouch'), lives = b => T(b) > P(a) && !kw(a, 'Deathtouch');
      const danger = v.players[me].life - incoming <= (easy ? 0 : 5) || (hard && cmdHit(a));
      const b = cand.find(x => kills(x) && lives(x)) || cand.find(lives)
        || (!easy && cand.find(x => kills(x) && worth(x) <= worth(a)))
        || (danger && P(a) > 0 ? [...cand].sort((x, y) => worth(x) - worth(y))[0] : null);
      if (b == null) continue;
      out.push({ id: b, attacker: a });
      used.add(b);
      if (!kw(a, 'Trample')) incoming -= P(a);
    }
    return q.limit != null ? [...new Set(out.map(x => x.id))].slice(0, q.limit).flatMap(id => out.filter(x => x.id === id)) : out; // "no more than one creature can block"
  }

  return { choose, answer };
}
