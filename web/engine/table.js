// A table of 2–6 players. Every seat runs its own Game; each Game sees the other seats as its opponents (s.opps).
// The table keeps those views in step (life, poison, defeat), passes the turn, collects blockers and carries
// effects from one seat to another (removal, "each opponent sacrifices", board wipes).
import { Game } from './game.js';
import { botAnswer, botTurn } from './bot.js';

const others = (i, n) => Array.from({ length: n - 1 }, (_, k) => (i + 1 + k) % n);

export class Table {
  /** t: {seats: [{name, kind: 'human' | 'bot' | 'remote'}], states: [Game state …], active, started, over} */
  constructor(t, db) {
    this.t = t;
    this.db = db;
    this.games = t.states.map((s, i) => Object.assign(new Game(s, db), { table: this, seat: i }));
  }

  /** seats: [{name, kind, library, commanders}] */
  static create(seats, db) {
    const n = seats.length;
    const states = seats.map((p, i) => {
      const g = Game.create({ library: p.library, commanders: p.commanders, opponents: n - 1 }, db);
      g.s.opps = others(i, n).map(j => ({ name: seats[j].name, seat: j, life: 40, was: 40, poison: 0, wasP: 0, cmd: {}, out: 0, hand: 7 }));
      return g.s;
    });
    const tb = new Table({ seats: seats.map(({ name, kind }) => ({ name, kind })), states, active: 0, started: false, over: null }, db);
    tb.settle();
    return tb;
  }

  toJSON() { return { ...this.t, states: this.games.map(g => g.s) }; }
  name(i) { return this.t.seats[i].name; }
  isBot(i) { return this.t.seats[i].kind === 'bot'; }
  alive(i) { return !this.games[i].s.over; }

  /** Who has to act now: a seat answering a question (blockers, discards …) before the player whose turn it is. */
  actor() {
    const { active, started } = this.t;
    if (this.t.over) return -1;
    const n = this.games.length;
    for (let k = 0; k < n; k++) {
      const i = (active + k) % n, p = this.games[i].s.prompt;
      if (p && p.type !== 'wait' && this.alive(i)) return i;
    }
    return started ? active : -1;
  }

  /** Run fn; if it throws, every seat goes back to where it was. */
  attempt(fn) {
    const snap = JSON.stringify(this.games.map(g => g.s));
    try { fn(); return true; } catch (e) {
      if (!(e instanceof Error) || e.constructor !== Error) console.error(e);
      const back = JSON.parse(snap);
      this.games.forEach((g, i) => { g.s = back[i]; });
      return false;
    }
  }

  // ---------- keeping the seats in step ----------
  /** Life and poison the seats changed on their views of each other go to the real player; defeats spread. */
  sync() {
    const gs = this.games, touched = new Set();
    for (const g of gs) {
      for (const v of g.s.opps) {
        const b = gs[v.seat];
        if (v.life !== v.was) { b.changeLife(v.life - v.was); touched.add(b); }
        if (v.poison !== v.wasP) { b.s.poison += v.poison - v.wasP; touched.add(b); }
        v.was = v.life; v.wasP = v.poison;
      }
    }
    for (const b of touched) b.run();
    for (const g of gs) {
      for (const v of g.s.opps) { // 21 commander damage or "you win the game" seen by another seat
        const b = gs[v.seat];
        if (v.out && !b.s.over) b.s.over = Object.values(v.cmd).some(d => d >= 21) ? `Verloren: 21 Commanderschaden von ${this.name(g.seat)}.` : `Verloren gegen ${this.name(g.seat)}.`;
      }
    }
    for (const g of gs) {
      for (const v of g.s.opps) {
        const b = gs[v.seat].s;
        Object.assign(v, { life: b.life, was: b.life, poison: b.poison, wasP: b.poison, hand: b.zones.hand.length });
        if (b.over && !v.out) { v.out = g.s.turn || 1; g.log(`${v.name} ist besiegt`); }
      }
      if (!g.s.won && !g.s.over && g.s.opps.every(o => o.out)) g.s.won = g.s.turn || 1;
    }
  }

  /** After every action: sync, let waiting attackers go on, pass the turn, let bots answer questions. */
  settle() {
    const t = this.t, gs = this.games;
    for (let n = 0; n < 200; n++) {
      this.sync();
      const left = gs.filter(g => !g.s.over);
      if (t.started && left.length <= 1 && !t.over) { t.over = !left.length ? 'Unentschieden' : this.t.seats[left[0].seat].kind === 'human' && this.name(left[0].seat) === 'Du' ? 'Du gewinnst!' : `${this.name(left[0].seat)} gewinnt!`; }
      const waiting = gs.find(g => g.s.prompt?.type === 'wait');
      if (waiting && !gs.some(g => g.s.prompt?.type === 'block' && !g.s.over)) { this.collectBlocks(waiting); continue; }
      if (!t.started && gs.every(g => g.s.step === 'waiting' || g.s.over)) { t.started = true; this.startTurn(0); continue; }
      if (t.started && !t.over && (gs[t.active].s.step === 'waiting' || gs[t.active].s.over) && !gs.some(g => g.s.prompt && !g.s.over)) {
        let j = t.active;
        do j = (j + 1) % gs.length; while (gs[j].s.over);
        this.startTurn(j);
        continue;
      }
      // bots answer at once, except on their own turn (botTurn paces those)
      const b = gs.find((g, i) => g.s.prompt && g.s.prompt.type !== 'wait' && this.isBot(i) && !g.s.over && (!t.started || i !== t.active));
      if (b) { botAnswer(this, b); continue; }
      break;
    }
  }

  startTurn(i) {
    const t = this.t;
    for (const g of this.games) for (const id of g.bf) Object.assign(g.s.objs[id], { damage: 0, dt: false, mod: { p: 0, t: 0 } }); // 514.2 for every seat
    t.active = i;
    const g = this.games[i];
    g.s.goal = { target: 'next', start: g.s.turn };
    g.newTurn();
    g.run();
    g.continueGoal();
  }

  /** Called by a game whose turn ends (or that finished its mulligan). */
  turnOver(g) {
    g.s.step = 'waiting';
    g.s.goal = null;
  }

  // ---------- combat ----------
  askBlocks(a) {
    const by = {};
    for (const id of a.attackers()) {
      const seat = a.s.opps[a.s.objs[id].attacking]?.seat;
      if (seat != null) (by[seat] ||= []).push(id);
    }
    let any = false;
    for (const [seat, ids] of Object.entries(by)) {
      const g = this.games[seat];
      if (g.s.over || !g.bf.some(x => g.canBlock(x))) continue;
      g.s.prompt = { type: 'block', modal: true, from: a.seat, attackers: ids, text: `${this.name(a.seat)} greift an: Blocker wählen` };
      any = true;
    }
    if (any) a.s.prompt = { type: 'wait', modal: true, text: 'Warte auf Blocker …' };
  }

  collectBlocks(a) {
    a.s.blocks = {};
    for (const g of this.games) {
      const b = g.s.blocking;
      if (!b || b.from !== a.seat) continue;
      for (const [blocker, at] of Object.entries(b.v)) (a.s.blocks[at] ||= []).push({ seat: g.seat, id: blocker });
      delete g.s.blocking;
    }
    const n = Object.keys(a.s.blocks).length;
    if (n) a.log(`Geblockt: ${Object.entries(a.s.blocks).map(([at, bs]) => `${a.nameOf(at)} von ${bs.map(b => this.games[b.seat].nameOf(b.id)).join(' + ')}`).join(', ')}`);
    a.answer();
  }

  // ---------- effects on other seats ----------
  /** Permanents of the other living seats that match `filter` and can be targeted. */
  targets(seat, filter) {
    return this.games.flatMap((g, i) => (i === seat || g.s.over ? [] : g.bf
      .filter(x => g.matches(x, filter) && !g.kw(x, 'hexproof') && !g.kw(x, 'shroud'))
      .map(id => ({ seat: i, id }))));
  }

  hit(a, st, picks) {
    for (const { seat, id } of picks) {
      const g = this.games[seat];
      if (!g.bf.includes(id)) continue;
      a.log(`${a.nameOf(st.src)}: ${{ destroy: 'zerstört', exile: 'exiliert', bounce: 'schickt zurück', tap: 'tappt', damage: `${st.amt} Schaden an` }[st.act]} ${g.nameOf(id)} (${this.name(seat)})`);
      if (st.act === 'destroy') { if (!g.kw(id, 'indestructible')) g.move(id, 'graveyard'); }
      else if (st.act === 'exile') g.move(id, 'exile');
      else if (st.act === 'bounce') g.move(id, 'hand');
      else if (st.act === 'tap') g.s.objs[id].tapped = true;
      else if (st.act === 'damage' && g.is(id, 'creature')) { g.s.objs[id].damage = (g.s.objs[id].damage || 0) + st.amt; a.lifelink(st.src, st.amt); }
      g.run();
    }
  }

  /** "Each opponent discards / sacrifices / mills": the seat chooses for itself. */
  oppDo(seat, st, a) {
    const g = this.games[seat], by = `${this.name(seat)} (${a.nameOf(st.src)})`;
    if (g.s.over) return;
    if (st.what === 'mill') g.now({ op: 'mill', n: st.n });
    else if (st.what === 'discard') g.now({ op: 'pick', zone: 'hand', filter: '', n: st.n, random: st.random, then: [{ op: 'move', to: 'graveyard', discard: true }], verb: 'Abwerfen', by });
    else g.now({ op: 'pick', zone: 'battlefield', filter: st.filter, n: st.n, then: [{ op: 'move', to: 'graveyard', sac: true }], verb: 'Opfern', by });
    a.log(`${this.name(seat)}: ${{ mill: 'mahlt', discard: 'wirft ab', sacrifice: 'opfert' }[st.what]} ${st.n}`);
    g.run();
  }

  /** Board wipes and "damage to each creature" reach every other seat. */
  broadcast(a, step) {
    for (const g of this.games) if (g !== a && !g.s.over) { g.now(step); g.run(); }
  }

  // ---------- bots ----------
  /** One step for the bot that has to act; returns false when no bot is up. */
  botStep() {
    const i = this.actor();
    if (i < 0 || !this.isBot(i)) return false;
    const g = this.games[i];
    if (g.s.prompt) botAnswer(this, g); else botTurn(this, g);
    this.settle();
    return true;
  }
}
