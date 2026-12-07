// The rules engine: zones, turn structure, priority/stack, mana, costs, triggers, combat
// and state-based actions for a solo (goldfish) Commander game. State is plain JSON.
import { analyze, typeMatch, cardMatch, manaOptions, num } from './cards.js';
import { COLORS, emptyPool, parseCost, pay, autoTapPlan, colorsIn, addGeneric } from './mana.js';
import { effectSteps } from './effects.js';
import { key } from './deck.js';

export const STEPS = ['untap', 'upkeep', 'draw', 'main1', 'combat_begin', 'combat_attack', 'combat_block',
  'combat_damage', 'combat_end', 'main2', 'end', 'cleanup'];
export const STEP_NAMES = {
  mulligan: 'Mulligan', untap: 'Enttappsegment', upkeep: 'Versorgungssegment', draw: 'Ziehsegment', main1: 'Hauptphase 1',
  combat_begin: 'Beginn des Kampfes', combat_attack: 'Angreifer deklarieren', combat_block: 'Blocker deklarieren',
  combat_damage: 'Kampfschaden', combat_end: 'Ende des Kampfes', main2: 'Hauptphase 2', end: 'Endsegment', cleanup: 'Aufräumsegment',
};
export const ZONE_NAMES = { library: 'Bibliothek', hand: 'Hand', battlefield: 'Schlachtfeld', graveyard: 'Friedhof', exile: 'Exil', command: 'Kommandozone', stack: 'Stapel' };
const MAIN = ['main1', 'main2'];

const tok = (name, text, type = 'Artifact') => ({ name, layout: 'token', keywords: [], colorIdentity: [], faces: [{ name, typeLine: `Token ${type} — ${name}`, text, image: null }] });
export const TOKENS = {
  treasure: tok('Treasure', '{T}, Sacrifice this artifact: Add one mana of any color.'),
  clue: tok('Clue', '{2}, Sacrifice this artifact: Draw a card.'),
  food: tok('Food', '{2}, {T}, Sacrifice this artifact: You gain 3 life.'),
  blood: tok('Blood', '{1}, {T}, Discard a card, Sacrifice this artifact: Draw a card.'),
  gold: tok('Gold', 'Sacrifice this artifact: Add one mana of any color.'),
  powerstone: tok('Powerstone', "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell."),
  map: tok('Map', '{1}, {T}, Sacrifice this artifact: Target creature you control explores. Activate only as a sorcery.'),
};

export const fmtCost = cost => cost.map(c => `{${c}}`).join('');

export class Game {
  constructor(state, db) { this.s = state; this.db = db; }

  /** library: card names (commanders excluded), commanders: names. */
  static create({ library, commanders, opponents = 3 }, db) {
    const s = {
      turn: 0, step: 'mulligan', mulls: 0, life: 40, poison: 0,
      opps: Array.from({ length: opponents }, (_, i) => ({ name: `Gegner ${i + 1}`, life: 40, poison: 0, cmd: {}, out: 0 })),
      pool: emptyPool(), zones: { library: [], hand: [], battlefield: [], graveyard: [], exile: [], command: [] },
      objs: {}, stack: [], queue: [], prompt: null, lands: 0, draws: 0, tax: {}, log: [], next: 1, over: null, won: 0,
      identity: COLORS.filter(c => commanders.some(n => db[key(n)]?.colorIdentity.includes(c))),
    };
    const g = new Game(s, db);
    for (const n of commanders) { const id = g.newObj(n); s.objs[id].cmdr = true; s.zones.command.push(id); }
    // 903.6: commanders start in the command zone, never in the library (even if the list names them twice)
    for (const n of library) if (!commanders.some(c => key(c) === key(n))) s.zones.library.push(g.newObj(n));
    g.shuffle();
    g.drawOpening();
    return g;
  }

  // ---------- helpers ----------
  newObj(name, token = null) {
    const id = 'o' + this.s.next++;
    this.s.objs[id] = { id, name, token, face: 0, tapped: false, sick: false, counters: {}, mod: { p: 0, t: 0 }, attacking: null, cmdr: false, attached: null, pwUsed: 0 };
    return id;
  }
  uid() { return 's' + this.s.next++; }
  card(id) { const o = this.s.objs[id]; return o.token || this.db[key(o.name)] || tok(o.name, '', 'Unknown'); }
  face(id) { const c = this.card(id); return c.faces[this.s.objs[id].face] || c.faces[0]; }
  info(id) { return analyze(this.face(id), this.card(id)); }
  is(id, type) { return this.info(id).types.includes(type); }
  kw(id, k) { return this.info(id).kw.has(k) || this.statics(id).kw.has(k) || (this.s.objs[id].mod.kw || []).includes(k); }
  /** How many: "Goblins you control", "opponent", "card in your hand", "creature card in your graveyard". */
  count(filter, src) {
    const f = filter.replace(/\.$/, '');
    let m;
    if (/^opponents?(?: you have)?$/i.test(f)) return this.s.opps.filter(o => !o.out).length;
    if ((m = f.match(/^(.*?)cards? in your (hand|graveyard)$/i))) return this.s.zones[m[2].toLowerCase()].filter(id => this.matches(id, m[1])).length;
    return this.bf.filter(id => !(/\bother\b/i.test(f) && id === src) && this.matches(id, f)).length;
  }
  colorsOf(id) { const f = this.face(id); return f.manaCost ? colorsIn(f.manaCost) : this.card(id).colorIdentity || []; }
  matches(id, filter) { return cardMatch(this.face(id).typeLine, this.colorsOf(id), filter, !!this.s.objs[id].token); }
  /** Static bonuses from permanents on the battlefield (anthems, equipment, auras): {p, t, kw}. */
  statics(id) {
    const r = { p: 0, t: 0, kw: new Set() }, o = this.s.objs[id];
    if (!this.bf.includes(id)) return r;
    const creature = this.is(id, 'creature');
    for (const src of this.bf) {
      for (const st of this.info(src).statics) {
        const hit = st.who === 'attached' ? this.s.objs[src].attached === id
          : st.who === 'self' ? src === id
          : creature && !(st.other && src === id) && (!st.attacking || o.attacking != null) && this.matches(id, st.filter);
        if (!hit) continue;
        r.p += st.p; r.t += st.t;
        st.kw.forEach(k => r.kw.add(k));
      }
    }
    return r;
  }
  zoneOf(id) {
    for (const z in this.s.zones) if (this.s.zones[z].includes(id)) return z;
    return this.s.stack.some(x => x.obj === id) ? 'stack' : null;
  }
  get bf() { return this.s.zones.battlefield; }
  stat(id, k) {
    const base = parseInt(this.face(id)[k === 'p' ? 'power' : 'toughness'], 10) || 0;
    const c = this.s.objs[id].counters;
    return base + (c['+1/+1'] || 0) - (c['-1/-1'] || 0) + this.s.objs[id].mod[k] + this.statics(id)[k];
  }
  power(id) { return this.stat(id, 'p'); }
  toughness(id) { return this.stat(id, 't'); }
  log(msg) { this.s.log.unshift(`Z${this.s.turn}: ${msg}`); this.s.log.length = Math.min(this.s.log.length, 300); this.s.logN = (this.s.logN || 0) + 1; }
  nameOf(id) { return this.s.objs[id]?.name || '?'; }
  shuffle() {
    const l = this.s.zones.library;
    for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
  }
  remove(id) {
    for (const z of Object.values(this.s.zones)) { const i = z.indexOf(id); if (i >= 0) z.splice(i, 1); }
  }
  now(...steps) { this.s.queue.unshift(...steps); }
  later(...steps) { this.s.queue.push(...steps); }
  ask(p) { this.now({ op: 'ask', p }); }
  guard(modalOnly = false) {
    const p = this.s.prompt;
    if (p && (!modalOnly || p.modal)) throw new Error('Bitte zuerst die offene Frage beantworten.');
  }
  sorceryTiming() {
    if (!MAIN.includes(this.s.step) || this.s.stack.length) throw new Error('Nur in deiner Hauptphase bei leerem Stapel möglich.');
  }

  // ---------- queue ----------
  run() {
    const s = this.s;
    for (let n = 0; n < 2000 && !s.prompt; n++) {
      const st = s.queue.shift();
      if (st) this.exec(st);
      else if (this.sba()) continue;
      else if (s.stack.length) this.resolveTop(); // solo game: nobody responds, so the stack resolves right away
      else break;
    }
  }

  exec(st) {
    const s = this.s, src = st.src;
    if (st.per) { // "for each …" / "where X is the number of …": counted when the step happens
      const k = this.count(st.per, src);
      st = st.op === 'mana' ? { ...st, mana: Array(k).fill(st.mana).flat(), per: null } : { ...st, n: (st.n ?? 1) * k, per: null };
    }
    switch (st.op) {
      case 'ask': s.prompt = st.p; break;
      case 'begin': this.beginStep(st.step); break;
      case 'turn': this.newTurn(); break;
      case 'draw': this.draw(st.n); break;
      case 'life': this.changeLife(st.n); break;
      case 'opp': {
        const alive = s.opps.map((o, i) => i).filter(i => !s.opps[i].out);
        if (st.one && alive.length > 1) this.ask({ type: 'chooseOpp', modal: true, n: st.n, text: `Welcher Gegner verliert ${st.n} Leben?` });
        else for (const i of st.one ? alive.slice(0, 1) : alive) s.opps[i].life -= st.n;
        break;
      }
      case 'token': this.createTokens(st); break;
      case 'untapSelf': if (this.zoneOf(src) === 'battlefield') { s.objs[src].tapped = false; this.log(`${this.nameOf(src)} enttappt`); } break;
      case 'tap': if (s.objs[st.id]) s.objs[st.id].tapped = true; break;
      case 'untap': if (s.objs[st.id]) s.objs[st.id].tapped = false; break;
      case 'scry': {
        const ids = s.zones.library.slice(0, st.n);
        if (ids.length) this.ask({ type: 'scry', modal: true, ids, surveil: !!st.surveil, text: `${st.surveil ? 'Überwachen' : 'Hellsicht'} ${st.n}` });
        break;
      }
      case 'mill': for (const id of s.zones.library.slice(0, st.n)) this.move(id, 'graveyard'); break;
      case 'counter': {
        const ids = st.all ? this.bf.filter(id => this.is(id, 'creature') && !(st.other && id === src)) : [st.id ?? src];
        for (const id of ids) if (this.bf.includes(id)) s.objs[id].counters[st.kind] = (s.objs[id].counters[st.kind] || 0) + st.n;
        break;
      }
      case 'proliferate':
        for (const id of this.bf) { const c = s.objs[id].counters; for (const k in c) if (c[k] > 0 && k !== '-1/-1') c[k]++; }
        for (const o of s.opps) if (o.poison && !o.out) o.poison++;
        this.log('Wucherung');
        break;
      case 'untapAll': for (const id of this.bf) if (this.matches(id, st.filter)) s.objs[id].tapped = false; break;
      case 'wipe': {
        const other = /\bother\b/i.test(st.filter);
        for (const id of this.bf.filter(id => !(other && id === src) && this.matches(id, st.filter) && (st.exile || !this.kw(id, 'indestructible')))) this.move(id, st.exile ? 'exile' : 'graveyard');
        break;
      }
      case 'discardHand': for (const id of [...s.zones.hand]) this.move(id, 'graveyard', { discard: true }); break;
      case 'copy': {
        if (!this.bf.includes(st.id)) break;
        const c = structuredClone(this.card(st.id)), nid = this.newObj(c.name, c);
        this.bf.push(nid);
        this.log(`Kopie von ${c.name} (Spielstein)`);
        this.enter([nid]);
        break;
      }
      case 'pick': {
        const other = /\b(another|other)\b/i.test(st.filter);
        const ids = s.zones[st.zone].filter(id => !(other && id === src) && (!st.filter || this.matches(id, st.filter)));
        const n = Math.min(st.n, ids.length);
        if (!n) { this.log(`${st.verb}: nichts zur Auswahl`); break; }
        let chosen = null;
        if (st.random) chosen = [...ids].sort(() => Math.random() - 0.5).slice(0, n);
        else if (!st.upTo && ids.length === n) chosen = ids; // no real choice
        if (chosen) this.now(...chosen.flatMap(id => st.then.map(x => ({ ...x, id, src }))));
        else this.ask({ type: 'pick', modal: true, ids, n, upTo: !!st.upTo, then: st.then, src, text: `${this.nameOf(src)}: ${st.verb} (${st.upTo ? 'bis zu ' : ''}${n})` });
        break;
      }
      case 'mode': this.ask({ type: 'mode', modal: true, n: st.n, upTo: st.upTo, options: st.options, steps: st.steps, src, text: `${this.nameOf(src)}: ${st.text}` }); break;
      case 'info': this.log(`ⓘ ${this.nameOf(src)}: ${st.text}`); break;
      case 'shuffle': this.shuffle(); this.log('Bibliothek gemischt'); break;
      case 'search': this.ask({ type: 'search', modal: true, filter: st.filter, max: st.max, dest: st.dest, tapped: !!st.tapped, text: `Bibliothek durchsuchen: ${st.filter}` }); break;
      case 'mana': for (const c of st.mana) s.pool[c]++; break;
      case 'mayPay': this.ask({ type: 'mayPay', modal: false, cost: st.cost, then: st.then, src, text: st.text }); break;
      case 'may': this.ask({ type: 'yesno', modal: true, src, text: st.text, yes: st.then }); break;
      case 'manual': this.ask({ type: 'manual', modal: false, src, text: st.text }); break;
      case 'move': this.move(st.id ?? src, st.to, st); if (st.adventure && s.objs[st.id]) s.objs[st.id].adventure = true; break;
      case 'pump': {
        const ids = st.self ? [st.id ?? src].filter(id => this.bf.includes(id)) : this.bf.filter(id => this.is(id, 'creature') && !(st.other && id === src));
        for (const id of ids) { const m = s.objs[id].mod; m.p += st.p; m.t += st.t; m.kw = [...(m.kw || []), ...st.kw]; }
        break;
      }
      case 'attach': if (this.zoneOf(st.id) === 'battlefield' && this.zoneOf(st.to) === 'battlefield') s.objs[st.id].attached = st.to; break;
      default: throw new Error('Unbekannter Schritt ' + st.op);
    }
  }

  // ---------- prompts ----------
  answer(v) {
    const p = this.s.prompt;
    if (!p) return;
    this.s.prompt = null;
    ANSWERS[p.type].call(this, p, v);
    this.run();
    this.continueGoal();
  }

  // ---------- turn structure ----------
  drawOpening() {
    this.s.zones.hand.push(...this.s.zones.library.splice(0, 7));
    this.ask({ type: 'mulligan', modal: true, text: `Starthand behalten? (${this.s.mulls} Mulligan${this.s.mulls === 1 ? '' : 's'})` });
    this.run();
  }

  pass() {
    this.guard();
    this.nextStep();
    this.run();
  }

  /** Pass priority until `target` step ('next' = main phase of the next turn); stops on triggers, resumes after questions. */
  advance(target) {
    this.guard();
    this.s.goal = { target, start: this.s.turn };
    this.continueGoal();
  }

  continueGoal() {
    const s = this.s;
    for (let i = 0; s.goal && i < 60; i++) {
      const { target, start } = s.goal;
      if (s.prompt) return;
      if (s.over || (target === 'next' ? s.turn > start && s.step === 'main1' : s.step === target && s.goal.moved)) { s.goal = null; return; }
      s.goal.moved = true;
      this.pass();
    }
  }

  nextStep() {
    const s = this.s;
    let i = STEPS.indexOf(s.step);
    if (s.step === 'combat_attack' && !this.attackers().length) i = STEPS.indexOf('combat_damage'); // 508.8
    this.later({ op: 'begin', step: STEPS[i + 1] });
  }

  beginStep(step) {
    const s = this.s;
    s.step = step;
    s.pool = emptyPool(); // 500.4: mana empties between steps
    switch (step) {
      case 'untap':
        s.lands = 0; s.draws = 0;
        for (const id of this.bf) {
          const o = s.objs[id], a = this.info(id);
          o.sick = false;
          if (!o.tapped || a.noUntap) continue;
          if (a.mayNotUntap) this.later({ op: 'ask', p: { type: 'yesno', modal: true, src: id, text: `${o.name} enttappen?`, yes: [{ op: 'untap', id }] } });
          else o.tapped = false;
        }
        this.later({ op: 'begin', step: 'upkeep' });
        return;
      case 'draw':
        if (!(s.turn === 1 && s.opps.length === 1)) this.draw(1); // 103.8: only 1v1 skips the first draw
        break;
      case 'combat_block':
        this.later({ op: 'begin', step: 'combat_damage' }); // goldfish: nobody blocks
        return;
      case 'combat_damage': this.combatDamage(); break;
      case 'main2': for (const id of this.bf) s.objs[id].attacking = null; break;
      case 'cleanup': {
        const n = s.zones.hand.length - (this.bf.some(id => this.info(id).noMaxHand) ? Infinity : 7);
        if (n > 0) this.later({ op: 'ask', p: { type: 'discard', modal: true, n, text: `Handkartenlimit: wirf ${n} Karte${n > 1 ? 'n' : ''} ab.` } });
        for (const id of this.bf) s.objs[id].mod = { p: 0, t: 0 }; // "until end of turn" ends (514.2)
        this.later({ op: 'turn' });
        return;
      }
    }
    for (const id of [...this.bf]) for (const t of this.info(id).triggers) if (t.step === step) this.trigger(id, t);
  }

  newTurn() {
    this.s.turn++;
    this.log(`— Zug ${this.s.turn} —`);
    this.later({ op: 'begin', step: 'untap' });
  }

  // ---------- triggers ----------
  /** amount: the number "that many" / "that much" refers to (damage dealt, life gained). */
  trigger(id, t, amount) {
    if (t.cond && this.condFalse(t.cond, id)) return;
    const name = this.nameOf(id), text = amount == null ? t.effect : t.effect.replace(/\bthat (?:many|much)\b/gi, amount);
    this.s.stack.push({ sid: this.uid(), kind: 'trigger', src: id, name, text, cond: t.cond });
    this.log(`Auslöser: ${text.startsWith('~') ? '' : `${name}: `}${text.replace(/~/g, name)}`);
  }

  condFalse(cond, id) {
    const o = this.s.objs[id];
    if (/^~ is tapped$/i.test(cond)) return !o?.tapped;
    if (/^~ is untapped$/i.test(cond)) return !!o?.tapped;
    if (/^you have no cards in hand$/i.test(cond)) return this.s.zones.hand.length > 0;
    return false; // unknown conditions: the player decides while resolving
  }

  /** Something happened to `ids`; put matching triggered abilities on the stack. amounts: {id: n} or {_: n}. */
  emit(ev, ids = [], amounts = {}) {
    const s = this.s, LEAVING = ['dies', 'leave', 'toGrave', 'sacrifice', 'discard'];
    const watchers = [...this.bf, ...ids.filter(id => LEAVING.includes(ev) && !this.bf.includes(id))];
    for (const w of watchers) {
      if (!s.objs[w]) continue;
      for (const t of this.info(w).triggers) {
        if (t.ev !== ev) continue;
        if (t.self) { if (ids.includes(w)) this.trigger(w, t, amounts[w]); continue; }
        if (ev === 'draw') { if (t.filter !== 'second' || s.draws === 2) this.trigger(w, t); continue; }
        if (ev === 'gainLife' || ev === 'attackAll') { this.trigger(w, t, amounts._); continue; }
        const other = /\b(another|other)\b/i.test(t.filter);
        const hits = ids.filter(id => s.objs[id] && (!other || id !== w) && this.matches(id, t.filter));
        if (t.batch) { if (hits.length) this.trigger(w, t, hits.some(id => amounts[id] != null) ? hits.reduce((n, id) => n + (amounts[id] || 0), 0) : undefined); }
        else hits.forEach(id => this.trigger(w, t, amounts[id]));
      }
    }
  }

  // ---------- zones ----------
  draw(n = 1) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const id = s.zones.library.shift();
      if (!id) { s.over ||= 'Verloren: Von einer leeren Bibliothek gezogen.'; return; }
      s.zones.hand.push(id);
      s.draws++;
      this.log(`Zieht ${this.nameOf(id)}`);
      this.emit('draw');
    }
  }

  changeLife(n) {
    this.s.life += n;
    if (n) this.log(`${n > 0 ? '+' : ''}${n} Leben (${this.s.life})`);
    if (n > 0) this.emit('gainLife', [], { _: n });
  }

  /** Move an object between zones (commander replacement, tokens, ETB/LTB handling). */
  move(id, to, o = {}) {
    const s = this.s, obj = s.objs[id];
    if (!obj) return;
    const from = this.zoneOf(id);
    if (obj.cmdr && ['hand', 'library'].includes(to) && !o.force) {
      this.ask({ type: 'commanderZone', modal: true, id, to, top: o.top, text: `${obj.name} würde in: ${ZONE_NAMES[to]}. Stattdessen in die Kommandozone? (903.9b)` });
      return;
    }
    if (from === 'stack') s.stack = s.stack.filter(x => x.obj !== id);
    this.remove(id);
    if (from === 'hand' && o.discard) this.emit('discard', [id]);
    if (from === 'battlefield') this.leave(id, to, o);
    if (obj.token && to !== 'battlefield') { delete s.objs[id]; return; } // 704.5d
    if (to === 'library') (o.top === false ? s.zones.library.push(id) : s.zones.library.unshift(id));
    else s.zones[to].push(id);
    this.log(`${obj.name} → ${ZONE_NAMES[to]}`);
    if (to === 'battlefield') this.enter([id], o);
    if (obj.cmdr && ['graveyard', 'exile'].includes(to) && !o.force) {
      this.ask({ type: 'commanderZone', modal: true, id, to, after: true, text: `${obj.name} ist in: ${ZONE_NAMES[to]}. In die Kommandozone zurück? (903.9a)` });
    }
  }

  leave(id, to, how = {}) {
    const s = this.s, o = s.objs[id], wasCreature = this.is(id, 'creature');
    Object.assign(o, { tapped: false, counters: {}, mod: { p: 0, t: 0 }, attacking: null, attached: null, sick: false });
    for (const x of this.bf) if (s.objs[x].attached === id) s.objs[x].attached = null;
    if (to === 'graveyard' && wasCreature) this.emit('dies', [id]);
    if (to === 'graveyard') this.emit('toGrave', [id]);
    if (how.sac) this.emit('sacrifice', [id]);
    this.emit('leave', [id]);
    if (this.card(id).layout === 'transform') o.face = 0;
  }

  enter(ids, o = {}) {
    const s = this.s;
    for (const id of ids) {
      const obj = s.objs[id], a = this.info(id), et = a.entersTapped;
      Object.assign(obj, { tapped: !!o.tapped, sick: true, counters: {}, mod: { p: 0, t: 0 }, attacking: null });
      if (a.types.includes('planeswalker')) obj.counters.loyalty = +this.face(id).loyalty || 0;
      if (a.entersCounters) obj.counters['+1/+1'] = a.entersCounters === 'X' ? obj.x || 0 : num(a.entersCounters) || 0;
      if (a.enchant && !/player|opponent/i.test(a.enchant)) {
        const ids = this.bf.filter(x => x !== id && this.matches(x, a.enchant));
        if (ids.length) this.ask({ type: 'attach', modal: true, id, ids, text: `${obj.name}: Woran anlegen? (Enchant ${a.enchant})` });
      }
      if (et?.always) obj.tapped = true;
      else if (et?.payLife && !obj.tapped) this.ask({ type: 'yesno', modal: true, src: id, text: `${obj.name}: ${et.payLife} Leben zahlen? Sonst kommt es getappt ins Spiel.`, yes: [{ op: 'life', n: -et.payLife }], no: [{ op: 'tap', id }] });
      else if (et?.unless && !obj.tapped) {
        const met = this.unlessMet(id, et.unless);
        if (met === false) obj.tapped = true;
        else if (met === null) this.ask({ type: 'yesno', modal: true, src: id, text: `${obj.name} kommt getappt ins Spiel, außer: „${et.unless}“. Ist das erfüllt?`, no: [{ op: 'tap', id }] });
      }
    }
    this.emit('enter', ids);
  }

  unlessMet(id, cond) {
    const others = this.bf.filter(x => x !== id);
    let m;
    if ((m = cond.match(/^you control (\w+) or (fewer|more) other lands$/i))) {
      const n = others.filter(x => this.is(x, 'land')).length, k = num(m[1]);
      return m[2].toLowerCase() === 'fewer' ? n <= k : n >= k;
    }
    if ((m = cond.match(/^you control (?:an? )?(.+)$/i))) {
      const alts = m[1].split(/,? or (?:an? )?|, (?:an? )?/i);
      return others.some(x => alts.some(alt => typeMatch(this.face(x).typeLine, alt, !!this.s.objs[x].token)));
    }
    if (/^you have two or more opponents$/i.test(cond)) return this.s.opps.length >= 2;
    return null;
  }

  createTokens({ kind, creature, n = 1, tapped = false, attacking = false, src }) {
    const def = creature
      ? { name: creature.name, layout: 'token', keywords: creature.keywords, colorIdentity: creature.colors, faces: [{ ...creature, image: null }] }
      : TOKENS[kind];
    if (!n) return;
    const ids = Array.from({ length: n }, () => this.newObj(def.name, structuredClone(def)));
    this.bf.push(...ids);
    this.log(`${n}× ${def.name}-Spielstein${attacking ? ' (getappt und angreifend)' : ''}`);
    this.enter(ids, { tapped: tapped || attacking });
    if (attacking) { // "tapped and attacking": the source's defender, else the first opponent still in the game
      const target = this.s.objs[src]?.attacking ?? this.s.opps.findIndex(o => !o.out);
      for (const id of ids) this.s.objs[id].attacking = target;
    }
    this.emit('createToken', ids);
  }

  // ---------- state-based actions (704) ----------
  sba() {
    const s = this.s;
    if (!s.over && s.life <= 0) s.over = 'Verloren: 0 Lebenspunkte.';
    if (!s.over && s.poison >= 10) s.over = 'Verloren: 10 Giftmarken.';
    for (const o of s.opps) {
      if (!o.out && (o.life <= 0 || o.poison >= 10 || Object.values(o.cmd).some(d => d >= 21))) { o.out = s.turn || 1; this.log(`${o.name} ist besiegt!`); }
    }
    if (!s.won && s.opps.every(o => o.out)) s.won = s.turn;
    for (const id of [...this.bf]) {
      const c = s.objs[id].counters, a = this.info(id);
      if (c['+1/+1'] && c['-1/-1']) { const n = Math.min(c['+1/+1'], c['-1/-1']); c['+1/+1'] -= n; c['-1/-1'] -= n; }
      if (a.types.includes('creature') && /^-?\d+$/.test(this.face(id).toughness ?? '') && this.toughness(id) <= 0) { this.move(id, 'graveyard'); return true; }
      if (a.types.includes('planeswalker') && (c.loyalty || 0) <= 0) { this.move(id, 'graveyard'); return true; }
      if (a.enchant && !/player|opponent/i.test(a.enchant) && !s.objs[id].attached) { this.log(`${this.nameOf(id)} ist an nichts angelegt`); this.move(id, 'graveyard'); return true; } // 704.5m
    }
    const legends = {};
    for (const id of this.bf) if (this.is(id, 'legendary')) (legends[this.face(id).name] ||= []).push(id);
    for (const ids of Object.values(legends)) {
      if (ids.length > 1) { this.ask({ type: 'legend', modal: true, ids, text: 'Legendenregel: Welche bleibt im Spiel?' }); return true; }
    }
    return false;
  }

  // ---------- mana & costs ----------
  manaSources() {
    const out = [];
    for (const id of this.bf) {
      const o = this.s.objs[id];
      if (o.tapped || (this.is(id, 'creature') && o.sick && !this.kw(id, 'haste'))) continue;
      const src = { id, options: [], pen: [], refs: [] };
      this.info(id).mana.forEach((ab, ai) => {
        const c = ab.cost;
        if (!c.tap || c.mana.length || c.life || c.sacSelf || c.exileSelf || c.other.length || c.removeCounters) return;
        (manaOptions(ab, this.s.identity) || []).forEach((opt, oi) => { src.options.push(opt); src.pen.push(ab.side ? 1 : 0); src.refs.push([ai, oi]); });
      });
      if (src.options.length) out.push(src);
    }
    return out;
  }

  /** Pay mana from the pool, tapping mana sources automatically if the pool is short. */
  payMana(cost, x = 0) {
    const s = this.s;
    let r = pay(s.pool, cost, x);
    if (!r.ok) {
      const sources = this.manaSources();
      const plan = autoTapPlan(s.pool, cost, x, sources);
      if (!plan) throw new Error(`Nicht genug Mana für ${fmtCost(cost)}${x ? ` (X=${x})` : ''}.`);
      for (const { id, opt } of plan) { const [ai, oi] = sources.find(z => z.id === id).refs[opt]; this.tapForMana(id, ai, oi); }
      r = pay(s.pool, cost, x);
      if (!r.ok) throw new Error(`Nicht genug Mana für ${fmtCost(cost)}.`);
    }
    s.pool = r.pool;
    if (r.life) this.changeLife(-r.life);
  }

  payAbilityCost(id, c, x = 0) {
    const o = this.s.objs[id];
    if (c.tap) {
      if (o.tapped) throw new Error(`${o.name} ist bereits getappt.`);
      if (this.is(id, 'creature') && o.sick && !this.kw(id, 'haste')) throw new Error(`${o.name} ist erst diesen Zug ins Spiel gekommen (Einsatzverzögerung).`);
    }
    const rc = c.removeCounters;
    if (rc && (o.counters[rc.kind] || 0) < rc.n) throw new Error('Nicht genug Marken.');
    if (c.tap) o.tapped = true;
    if (c.mana.length) this.payMana(c.mana, x);
    if (c.life) this.changeLife(-c.life);
    if (rc) o.counters[rc.kind] -= rc.n;
    if (c.other.length) this.now(...c.other.flatMap(part => effectSteps(part, id)));
    if (c.sacSelf || c.discardSelf) this.move(id, 'graveyard', { sac: c.sacSelf, discard: c.discardSelf });
    if (c.exileSelf) this.move(id, 'exile');
  }

  /** Activate mana ability `ai` of `id`, producing option `oi`. Mana abilities don't use the stack. */
  tapForMana(id, ai, oi = 0) {
    this.guard(true);
    if (this.zoneOf(id) !== 'battlefield') throw new Error('Nicht auf dem Schlachtfeld.');
    const ab = this.info(id).mana[ai], opts = manaOptions(ab, this.s.identity);
    const name = this.nameOf(id);
    this.payAbilityCost(id, ab.cost);
    if (opts?.[oi]) { for (const c of opts[oi]) this.s.pool[c]++; this.log(`${name}: ${fmtCost(opts[oi])}`); }
    else this.now(...effectSteps(`Add ${ab.add}`, id)); // "Add {G} for each Elf you control"; unknown -> manual
    if (ab.side) this.now(...effectSteps(ab.side, id));
    this.run();
  }

  // ---------- playing cards ----------
  playLand(id, face = 0) {
    this.guard();
    const s = this.s;
    if (this.zoneOf(id) !== 'hand') throw new Error('Länder spielst du aus der Hand.');
    s.objs[id].face = face;
    if (!this.is(id, 'land')) { s.objs[id].face = 0; throw new Error('Das ist kein Land.'); }
    this.sorceryTiming();
    const limit = 1 + this.bf.reduce((n, x) => n + this.info(x).extraLands, 0);
    if (s.lands >= limit) throw new Error('Du hast in diesem Zug schon dein Land gespielt.');
    s.lands++;
    this.remove(id);
    this.bf.push(id);
    this.log(`Spielt ${this.face(id).name}`);
    this.enter([id]);
    this.run();
  }

  /** Faces that can be cast (split, adventure, modal DFC: both). */
  castFaces(id) {
    const c = this.card(id);
    return ['split', 'adventure', 'modal_dfc'].includes(c.layout) ? c.faces.map((_, i) => i) : [0];
  }

  /** Total cost to cast: mana cost (or flashback), commander tax (903.8), cost reductions/increases on the battlefield. */
  costOf(id, face = 0, flashback = false) {
    const f = this.card(id).faces[face] || this.card(id).faces[0];
    let cost = flashback ? analyze(f, this.card(id)).flashback : parseCost(f.manaCost);
    if (this.zoneOf(id) === 'command') cost = [...cost, String(2 * (this.s.tax[id] || 0))];
    let d = 0;
    for (const src of this.bf) for (const r of this.info(src).reductions) if (cardMatch(f.typeLine, colorsIn(f.manaCost), r.filter)) d += r.n;
    return addGeneric(cost, -d);
  }

  /** adjust: extra generic mana (+) or reduction (−) the player sets for effects the engine doesn't know. */
  cast(id, { face = 0, x = 0, flashback = false, adjust = 0 } = {}) {
    this.guard();
    const s = this.s, o = s.objs[id], from = this.zoneOf(id);
    const allowed = flashback ? from === 'graveyard' : from === 'hand' || from === 'command' || (from === 'exile' && o.adventure);
    if (!allowed) throw new Error('Von hier aus kannst du diese Karte nicht wirken.');
    const cost = addGeneric(this.costOf(id, face, flashback), adjust);
    const prevFace = o.face;
    o.face = face;
    const a = this.info(id);
    try {
      if (a.types.includes('land')) throw new Error('Länder werden gespielt, nicht gewirkt.');
      if (!a.types.includes('instant') && !a.kw.has('flash')) this.sorceryTiming();
    } catch (e) { o.face = prevFace; throw e; }
    this.payMana(cost, x);
    if (from === 'command') s.tax[id] = (s.tax[id] || 0) + 1;
    this.remove(id);
    o.adventure = false;
    s.stack.push({ sid: this.uid(), kind: 'spell', obj: id, name: this.face(id).name, x, flashback, face });
    this.log(`Wirkt ${this.face(id).name}${x ? ` (X=${x})` : ''}`);
    this.emit('cast', [id]);
    this.run();
  }

  resolveTop() {
    const s = this.s, it = s.stack.pop();
    if (it.kind === 'spell') {
      const id = it.obj, a = this.info(id);
      if (a.permanent) {
        s.objs[id].x = it.x;
        this.bf.push(id);
        this.log(`${it.name} kommt ins Spiel`);
        this.enter([id]);
      } else {
        const adventure = it.face === 1 && this.card(id).layout === 'adventure';
        const hasX = [...parseCost(this.face(id).manaCost), ...(it.flashback ? a.flashback : [])].includes('X'); // else X is "where X is …"
        const text = hasX ? a.spellText.replace(/\{X\}|\bX\b/g, it.x) : a.spellText;
        this.now(...effectSteps(text, id),
          { op: 'move', id, to: it.flashback || adventure ? 'exile' : 'graveyard', adventure });
        this.log(`${it.name} wird verrechnet`);
      }
    } else {
      if (it.cond && this.condFalse(it.cond, it.src)) { this.log(`${it.name}: Bedingung nicht mehr erfüllt`); return; }
      this.log(`${it.name}: Fähigkeit wird verrechnet`);
      this.now(...(it.steps || effectSteps(it.text, it.src)));
    }
  }

  pushAbility(id, text, steps) {
    this.s.stack.push({ sid: this.uid(), kind: 'ability', src: id, name: this.nameOf(id), text, steps });
    this.log(`${this.nameOf(id)}: Fähigkeit aktiviert`);
  }

  activate(id, idx, x = 0) {
    this.guard();
    if (this.zoneOf(id) !== 'battlefield') throw new Error('Nicht auf dem Schlachtfeld.');
    const ab = this.info(id).abilities[idx];
    if (ab.sorcery) this.sorceryTiming();
    this.payAbilityCost(id, ab.cost, x);
    let text = ab.effect.replace(/\s*Activate (only|this ability only)[^.]*\./gi, '').trim();
    if (ab.cost.mana.includes('X')) text = text.replace(/\bX\b/g, x);
    this.pushAbility(id, text);
    this.run();
  }

  loyalty(id, idx, x = 0) {
    this.guard();
    const s = this.s, o = s.objs[id], ab = this.info(id).loyalty[idx];
    if (this.zoneOf(id) !== 'battlefield') throw new Error('Nicht auf dem Schlachtfeld.');
    this.sorceryTiming();
    if (o.pwUsed === s.turn) throw new Error('Pro Zug nur eine Loyalitätsfähigkeit je Planeswalker.');
    const d = ab.delta.includes('X') ? (ab.delta.startsWith('-') ? -x : x) : +ab.delta;
    if ((o.counters.loyalty || 0) + d < 0) throw new Error('Nicht genug Loyalität.');
    o.counters.loyalty = (o.counters.loyalty || 0) + d;
    o.pwUsed = s.turn;
    this.pushAbility(id, ab.delta.includes('X') ? ab.effect.replace(/\bX\b/g, x) : ab.effect);
    this.run();
  }

  equip(id, target) {
    this.guard();
    this.sorceryTiming();
    if (!this.is(target, 'creature') || this.zoneOf(target) !== 'battlefield') throw new Error('Ziel muss eine Kreatur auf dem Schlachtfeld sein.');
    this.payMana(this.info(id).equip);
    this.pushAbility(id, `Ausrüsten: ${this.nameOf(target)}`, [{ op: 'attach', id, to: target }]);
    this.run();
  }

  cycle(id) {
    this.guard();
    if (this.zoneOf(id) !== 'hand') throw new Error('Umwandeln geht nur aus der Hand.');
    const cy = this.info(id).cycling;
    this.payMana(cy.cost);
    this.move(id, 'graveyard');
    this.pushAbility(id, cy.type ? `Suche eine ${cy.type}-Karte` : 'Ziehe eine Karte',
      cy.type ? [{ op: 'search', filter: cy.type, max: 1, dest: 'hand' }, { op: 'shuffle' }] : [{ op: 'draw', n: 1 }]);
    this.run();
  }

  // ---------- combat ----------
  attackers() { return this.bf.filter(id => this.s.objs[id].attacking != null); }

  canAttack(id) {
    const o = this.s.objs[id];
    return this.zoneOf(id) === 'battlefield' && this.is(id, 'creature') && !o.tapped && (!o.sick || this.kw(id, 'haste')) && !this.kw(id, 'defender');
  }

  /** assign: {objId: opponentIndex} */
  attack(assign) {
    this.guard();
    const s = this.s, ids = Object.keys(assign);
    if (s.step !== 'combat_attack' || s.stack.length) throw new Error('Angreifer deklarierst du im Segment „Angreifer deklarieren“.');
    if (this.attackers().length) throw new Error('Angreifer sind bereits deklariert.');
    for (const id of ids) if (!this.canAttack(id)) throw new Error(`${this.nameOf(id)} kann nicht angreifen.`);
    for (const id of ids) {
      if (s.opps[assign[id]]?.out) throw new Error(`${s.opps[assign[id]].name} ist schon besiegt.`);
      s.objs[id].attacking = assign[id];
      if (!this.kw(id, 'vigilance')) s.objs[id].tapped = true;
    }
    this.log(`Greift an mit ${ids.map(id => this.nameOf(id)).join(', ')}`);
    this.emit('attack', ids);
    if (ids.length) this.emit('attackAll', ids);
    this.run();
  }

  combatDamage() {
    const s = this.s, att = this.attackers().filter(id => this.is(id, 'creature'));
    const fs = id => this.kw(id, 'first strike') || this.kw(id, 'double strike');
    // shortcut: first-strike and regular damage happen in one step (no priority in between)
    const groups = att.some(fs) ? [att.filter(fs), att.filter(id => !this.kw(id, 'first strike'))] : [att];
    for (const group of groups) {
      const hit = [], dealt = {};
      for (const id of group) {
        const p = this.power(id), opp = s.opps[s.objs[id].attacking];
        if (p <= 0 || !opp || opp.out) continue;
        if (this.kw(id, 'infect')) opp.poison += p; else opp.life -= p;
        if (s.objs[id].cmdr) opp.cmd[id] = (opp.cmd[id] || 0) + p;
        if (this.kw(id, 'lifelink')) this.changeLife(p);
        this.log(`${this.nameOf(id)} macht ${p} Schaden bei ${opp.name}`);
        hit.push(id);
        dealt[id] = p;
      }
      if (hit.length) this.emit('combatDamage', hit, dealt);
    }
  }

  // ---------- manual tools ----------
  toggleTap(id) { this.s.objs[id].tapped = !this.s.objs[id].tapped; this.run(); }
  addCounter(id, kind, d) {
    const c = this.s.objs[id].counters;
    c[kind] = Math.max(0, (c[kind] || 0) + d);
    if (!c[kind]) delete c[kind];
    this.run();
  }
  modify(id, dp, dt) { const m = this.s.objs[id].mod; m.p += dp; m.t += dt; this.run(); }
  transform(id) { const o = this.s.objs[id]; o.face = o.face ? 0 : 1; this.log(`${o.name} transformiert`); this.run(); }
  moveTo(id, to, opts = {}) { this.guard(true); this.move(id, to, opts); this.run(); }
  drawCards(n) { this.guard(true); this.draw(n); this.run(); }
  doStep(step) { this.guard(true); this.now(step); this.run(); }
  lifeDelta(n) { this.changeLife(n); this.run(); }
  oppDelta(i, k, n) { this.s.opps[i][k] += n; this.run(); }
  poolAdd(c, n) { this.s.pool[c] = Math.max(0, this.s.pool[c] + n); }
  token(kind, n = 1) { this.guard(true); this.createTokens({ kind, n }); this.run(); }
  creatureToken(p, t, name, kws = []) {
    this.guard(true);
    this.createTokens({ creature: { name, colors: [], keywords: kws, typeLine: `Token Creature — ${name}`, power: String(p), toughness: String(t), text: kws.join(', ') } });
    this.run();
  }
  copyToken(id) { this.doStep({ op: 'copy', id }); }
  triggerText(id, text) { this.guard(true); this.pushAbility(id, text); this.run(); }
}

const ANSWERS = {
  mulligan(p, v) {
    const s = this.s;
    if (v === 'mull') {
      s.mulls++;
      s.zones.library.push(...s.zones.hand.splice(0));
      this.shuffle();
      return this.drawOpening();
    }
    const n = Math.max(0, s.mulls - (s.opps.length > 1 ? 1 : 0)); // 103.5c: first mulligan free in multiplayer
    if (n) this.ask({ type: 'bottom', modal: true, n, text: `Lege ${n} Karte${n > 1 ? 'n' : ''} unter deine Bibliothek.` });
    else this.later({ op: 'turn' });
    s.goal = { target: 'main1', start: 0 };
  },
  bottom(p, ids) {
    if (ids.length !== p.n) { this.s.prompt = p; throw new Error(`Wähle genau ${p.n} Karte(n).`); }
    for (const id of ids) this.move(id, 'library', { top: false });
    this.later({ op: 'turn' });
  },
  discard(p, ids) {
    if (ids.length !== p.n) { this.s.prompt = p; throw new Error(`Wähle genau ${p.n} Karte(n).`); }
    for (const id of ids) this.move(id, 'graveyard', { discard: true });
  },
  commanderZone(p, yes) {
    if (p.after) { if (yes) this.move(p.id, 'command', { force: true }); return; }
    this.move(p.id, yes ? 'command' : p.to, { force: true, top: p.top });
  },
  yesno(p, yes) { this.now(...((yes ? p.yes : p.no) || [])); },
  mayPay(p, yes) {
    if (!yes) return this.log('Nicht bezahlt');
    this.payMana(parseCost(p.cost));
    this.log(`${p.cost} bezahlt`);
    this.now(...p.then);
  },
  manual() {},
  scry(p, { top = [], bottom = [] }) {
    const lib = this.s.zones.library;
    lib.splice(0, p.ids.length);
    if (p.surveil) { lib.unshift(...top); for (const id of bottom) { lib.unshift(id); this.move(id, 'graveyard'); } }
    else { lib.unshift(...top); lib.push(...bottom); }
    this.log(`${p.text}: ${top.length} oben, ${bottom.length} ${p.surveil ? 'Friedhof' : 'unten'}`);
  },
  search(p, ids) {
    const lib = this.s.zones.library;
    if (ids.length > p.max) { this.s.prompt = p; throw new Error(`Höchstens ${p.max} Karte(n).`); }
    for (const id of ids) {
      if (!lib.includes(id) || !typeMatch(this.face(id).typeLine, p.filter)) { this.s.prompt = p; throw new Error(`${this.nameOf(id)} passt nicht zu „${p.filter}“.`); }
    }
    ids.forEach((id, i) => {
      if (p.dest === 'split') this.move(id, i === 0 ? 'battlefield' : 'hand', { tapped: true });
      else if (p.dest !== 'top') this.move(id, p.dest, { tapped: p.tapped });
    });
    this.shuffle();
    if (p.dest === 'top') for (const id of ids) { this.remove(id); lib.unshift(id); }
    this.log('Bibliothek durchsucht und gemischt');
  },
  legend(p, keep) { for (const id of p.ids) if (id !== keep) this.move(id, 'graveyard'); },
  chooseOpp(p, i) { this.s.opps[i].life -= p.n; },
  pick(p, ids) {
    if ((p.upTo ? ids.length > p.n : ids.length !== p.n) || ids.some(id => !p.ids.includes(id))) { this.s.prompt = p; throw new Error(`Wähle ${p.upTo ? 'bis zu' : 'genau'} ${p.n} Karte(n).`); }
    this.now(...ids.flatMap(id => p.then.map(x => ({ ...x, id, src: p.src }))));
  },
  mode(p, idx) {
    if (p.upTo ? !idx.length || idx.length > p.n : idx.length !== p.n) { this.s.prompt = p; throw new Error(`Wähle ${p.upTo ? 'bis zu' : 'genau'} ${p.n} Modus/Modi.`); }
    this.log(`Modus: ${idx.map(i => p.options[i]).join(' / ')}`);
    this.now(...[...idx].sort((a, b) => a - b).flatMap(i => p.steps[i])); // modes happen in printed order (700.2)
  },
  attach(p, [to]) {
    if (!p.ids.includes(to)) { this.s.prompt = p; throw new Error('Bitte ein Ziel wählen.'); }
    this.s.objs[p.id].attached = to;
    this.log(`${this.nameOf(p.id)} an ${this.nameOf(to)} angelegt`);
  },
};
