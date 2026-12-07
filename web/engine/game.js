// The rules engine: zones, turn structure, priority/stack, mana, costs, triggers, combat
// and state-based actions for a solo (goldfish) Commander game. State is plain JSON.
import { analyze, typeMatch, cardMatch, manaOptions, num } from './cards.js';
import { COLORS, emptyPool, parseCost, pay, autoTapPlan, colorsIn, addGeneric, parseAdd } from './mana.js';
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
  junk: tok('Junk', '{T}, Sacrifice this artifact: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery.'),
  lander: tok('Lander', '{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  shard: tok('Shard', '{2}, Sacrifice this enchantment: Scry 1, then draw a card.', 'Enchantment'),
};
// shortcut: goldfish opponents have no real hand; "cards in target opponent's hand" assumes a typical mid-game hand
const OPP_HAND = 5;
const HIT_NAME = { destroy: 'Zerstören', exile: 'Exilieren', bounce: 'Auf die Hand', tap: 'Tappen', damage: 'Schaden' };
const BASIC_MANA = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const COLOR_NAME = { W: 'Weiß', U: 'Blau', B: 'Schwarz', R: 'Rot', G: 'Grün' };
const COLOR_EN = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const grantFaces = new Map();
const pickStep = (zone, filter, n, then, verb, src) => ({ op: 'pick', zone, filter, n, then, verb, src });
/** A granted ability ("{T}: Add {C}.") as a face the card analyser understands. */
const grantFace = text => grantFaces.get(text) || grantFaces.set(text, { name: '', typeLine: '', text }).get(text);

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
  card(id) { const o = this.s.objs[id]; return o.copy || o.token || this.db[key(o.name)] || tok(o.name, '', 'Unknown'); }
  face(id) { const c = this.card(id); return c.faces[this.s.objs[id].face] || c.faces[0]; }
  base(id) { return analyze(this.face(id), this.card(id)); }
  /** Card analysis plus abilities other permanents grant it ("Lands you control have …", Urza's Saga, Chromatic Lantern). */
  info(id) {
    const base = this.base(id), g = this.grantsFor(id);
    if (!g.length) return base;
    const k = g.join('\n'), cache = (this._info ||= new Map());
    let m = cache.get(base);
    if (!m) cache.set(base, m = new Map());
    if (!m.has(k)) {
      const ex = g.map(t => analyze(grantFace(t)));
      const cat = f => [...base[f], ...ex.flatMap(e => e[f])];
      m.set(k, { ...base, mana: cat('mana'), abilities: cat('abilities'), triggers: cat('triggers'), statics: cat('statics'), kw: new Set([...base.kw, ...ex.flatMap(e => [...e.kw])]) });
    }
    return m.get(k);
  }
  grantsFor(id) {
    const o = this.s.objs[id], out = [...(o?.grants || [])];
    if (!o || !this.bf.includes(id)) return out;
    for (const src of this.bf) {
      for (const gr of this.base(src).grants) if (gr.texts && this.grantHits(gr, src, id)) out.push(...gr.texts);
    }
    const tl = this.face(id).typeLine;
    for (const t of this.grantedTypes(id)) if (BASIC_MANA[t] && !tl.includes(t)) out.push(`{T}: Add {${BASIC_MANA[t]}}.`);
    return out;
  }
  grantHits(gr, src, id) {
    return gr.who === 'self' ? src === id : gr.who === 'attached' ? this.s.objs[src].attached === id
      : !(gr.other && src === id) && cardMatch(this.face(id).typeLine, this.colorsOf(id), gr.filter, !!this.s.objs[id].token);
  }
  /** Types added by "Each land is a Swamp …", "~ is the chosen type …". */
  grantedTypes(id) {
    const out = [];
    if (!this.bf.includes(id)) return out;
    for (const src of this.bf) {
      for (const gr of this.base(src).grants) if (gr.types && this.grantHits(gr, src, id)) out.push(...gr.types.map(t => (t === 'chosen' ? this.s.objs[src].chosen : t)).filter(Boolean));
    }
    return out;
  }
  typeLine(id) { const g = this.grantedTypes(id); return g.length ? `${this.face(id).typeLine} ${g.join(' ')}` : this.face(id).typeLine; }
  is(id, type) { return this.info(id).types.includes(type); }
  kw(id, k) { return this.info(id).kw.has(k) || this.statics(id).kw.has(k) || (this.s.objs[id].mod.kw || []).includes(k) || (this.s.objs[id].gained || []).includes(k); }
  mv(id) { return parseCost(this.face(id).manaCost).reduce((n, c) => n + (/^\d+$/.test(c) ? +c : c === 'X' ? 0 : 1), 0); }
  /** The object a step works on: the card itself, the chosen/triggering object ("it"), or what the source is attached to. */
  tgt(st) { return st.self ? st.src : st.id ?? (st.attached ? this.s.objs[st.src]?.attached : st.it ? this.s.it : st.src); }
  /** How many (descriptor from effects.amount): permanents, cards in a zone, its power, devotion, counters … */
  count(d, src) {
    const s = this.s, bf = this.bf, prop = (id, p) => (!id || !s.objs[id] ? 0 : p === 'power' ? this.power(id) : p === 'toughness' ? this.toughness(id) : this.mv(id));
    switch (d.k) {
      case 'opps': return s.opps.filter(o => !o.out).length;
      case 'it': return prop(s.it, d.prop);
      case 'linked': return prop(s.objs[src]?.linked?.[0], d.prop);
      case 'oppHand': return this.table ? Math.max(0, ...s.opps.filter(o => !o.out).map(o => o.hand ?? 0)) : OPP_HAND;
      case 'self': return prop(src, d.prop);
      case 'max': return Math.max(0, ...bf.filter(id => this.matches(id, d.filter, src)).map(id => prop(id, d.prop)));
      case 'devotion': return bf.reduce((n, id) => n + parseCost(this.face(id).manaCost).filter(c => d.colors.some(x => c.split('/').includes(x))).length, 0);
      case 'counters': return s.objs[src]?.counters[d.kind] || 0;
      case 'zone': return s.zones[d.zone].filter(id => this.matches(id, d.filter, src)).length;
      case 'domain': return Object.keys(BASIC_MANA).filter(t => bf.some(id => this.is(id, 'land') && this.typeLine(id).includes(t))).length;
      case 'colors': return COLORS.filter(c => bf.some(id => this.colorsOf(id).includes(c))).length;
      case 'drawn': return s.draws;
      case 'discarded': return s.discarded || 0;
      case 'lost': return s.lost || 0;
      case 'bf': return bf.filter(id => !(/\bother\b/i.test(d.filter) && id === src) && this.matches(id, d.filter, src)).length;
      default: return 0;
    }
  }
  colorsOf(id) { const f = this.face(id); return f.manaCost ? colorsIn(f.manaCost) : this.card(id).colorIdentity || []; }
  /** Filter phrase incl. state: "tapped land", "creature with a +1/+1 counter on it", "creature with power 4 or greater", "of the chosen type". */
  matches(id, filter = '', src) {
    const o = this.s.objs[id];
    if (!o) return false;
    let f = filter, m;
    if (/\bchosen (?:creature )?(?:type|color)\b/i.test(f)) {
      const ch = this.s.objs[src]?.chosen;
      f = f.replace(/\b(?:of )?the chosen (?:creature )?type\b/i, ch && !COLORS.includes(ch) ? ch : 'Nothingtype').replace(/\b(?:of )?the chosen color\b/i, COLOR_EN[ch] || 'colorless');
    }
    if ((m = f.match(/\bwith (?:a|an|one or more) (\S+) counters? on (?:it|them)\b/i))) { if (!o.counters[m[1].toLowerCase()]) return false; f = f.replace(m[0], ' '); }
    if ((m = f.match(/\bwith (power|toughness|mana value) (?:(\d+) or (greater|less)|(less than or equal to|greater than or equal to) (\d+))\b/i))) {
      const p = m[1].toLowerCase(), v = p === 'power' ? this.power(id) : p === 'toughness' ? this.toughness(id) : this.mv(id);
      const k = +(m[2] ?? m[5]), less = /less/i.test(m[3] || m[4]);
      if (less ? v > k : v < k) return false;
      f = f.replace(m[0], ' ');
    }
    if ((m = f.match(/\bwith(out)? (flying|haste|trample|deathtouch|lifelink|vigilance|reach|defender|first strike|double strike|menace|indestructible)\b/i))) {
      if (this.base(id).kw.has(m[2].toLowerCase()) === !!m[1]) return false;
      f = f.replace(m[0], ' ');
    }
    if (/\buntapped\b/i.test(f)) { if (o.tapped) return false; } else if (/\btapped\b/i.test(f) && !o.tapped) return false;
    if (/\battacking\b/i.test(f) && o.attacking == null) return false;
    if (/\bcommanders?\b/i.test(f) && !o.cmdr) return false;
    if (/\bdrawn this turn\b/i.test(f)) { if (o.drawnTurn !== this.s.turn) return false; f = f.replace(/\bdrawn this turn\b/i, ' '); }
    f = f.replace(/\b(?:un)?tapped\b|\battacking\b|\bcommanders?\b|\byou control\b/gi, ' ');
    return cardMatch(this.typeLine(id), this.colorsOf(id), f, !!o.token);
  }
  /** Static bonuses from permanents on the battlefield (anthems, equipment, auras): {p, t, kw}. */
  statics(id) {
    const r = { p: 0, t: 0, kw: new Set() }, o = this.s.objs[id];
    if (!this.bf.includes(id)) return r;
    const creature = this.base(id).types.includes('creature');
    for (const src of [...this.bf, ...this.s.zones.graveyard]) {
      const inGrave = !this.bf.includes(src);
      for (const st of this.base(src).statics) {
        if (inGrave !== (st.zone === 'graveyard') || (st.cond && this.cond(st.cond, src) === false)) continue;
        const hit = st.who === 'attached' ? this.s.objs[src].attached === id
          : st.who === 'self' ? src === id
          : creature && !(st.other && src === id) && (!st.attacking || o.attacking != null) && this.matches(id, st.filter, src);
        if (!hit) continue;
        const k = st.per ? this.count(st.per, src) : 1;
        r.p += st.p * k; r.t += st.t * k;
        st.kw.forEach(x => r.kw.add(x));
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
    const cda = this.base(id).cda?.[k];
    const base = cda ? this.count(cda, id) : parseInt(this.face(id)[k === 'p' ? 'power' : 'toughness'], 10) || 0;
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
      st = st.op === 'mana' ? { ...st, mana: Array(k).fill(st.mana).flat() } : st.op === 'pump' ? { ...st, p: st.p * k, t: st.t * k } : { ...st, n: (st.n ?? 1) * k };
      delete st.per;
    }
    if (st.ptPer) { const k = String(this.count(st.ptPer, src)); st = { ...st, creature: { ...st.creature, power: k, toughness: k } }; }
    if (st.id && s.objs[st.id]) s.it = st.id;
    const id = this.tgt(st);
    switch (st.op) {
      case 'ask': s.prompt = st.p; break;
      case 'begin': this.beginStep(st.step); break;
      case 'turn': if (this.table) this.table.turnOver(this); else this.newTurn(); break;
      case 'draw': this.draw(st.n); break;
      case 'life': this.changeLife(st.n); break;
      case 'opp': {
        const alive = s.opps.map((o, i) => i).filter(i => !s.opps[i].out);
        if (st.one && alive.length > 1) this.ask({ type: 'chooseOpp', modal: true, n: st.n, dmg: st.dmg, src, text: `Welcher Gegner ${st.dmg ? `bekommt ${this.dmgToOpp(st.n, src)} Schaden` : `verliert ${st.n} Leben`}?` });
        else for (const i of st.one ? alive.slice(0, 1) : alive) st.dmg ? this.damageOpp(i, st.n, src) : this.oppLoses(i, st.n);
        break;
      }
      case 'token': this.createTokens(st); break;
      case 'untapSelf': if (this.zoneOf(src) === 'battlefield') { s.objs[src].tapped = false; this.log(`${this.nameOf(src)} enttappt`); } break;
      case 'tap': if (s.objs[id] && this.bf.includes(id)) { s.objs[id].tapped = true; this.emit('tapped', [id]); } break;
      case 'untap': if (s.objs[id]) s.objs[id].tapped = false; break;
      case 'scry': {
        const ids = s.zones.library.slice(0, st.n);
        if (ids.length) this.ask({ type: 'scry', modal: true, ids, surveil: !!st.surveil, order: !!st.order, text: `${st.order ? 'Oberste Karten ordnen' : st.surveil ? 'Überwachen' : 'Hellsicht'} ${st.n}` });
        break;
      }
      case 'mill': for (const x of s.zones.library.slice(0, st.n)) this.move(x, 'graveyard'); break;
      case 'exileTop': {
        const ids = s.zones.library.slice(0, st.n);
        for (const x of ids) {
          this.move(x, 'exile');
          if (st.play != null) Object.assign(s.objs[x], { mayPlay: s.turn + st.play, castOnly: !!st.castOnly });
        }
        if (ids.length) s.it = ids.at(-1);
        if (st.play != null && ids.length) this.log(`Bis ${st.play ? 'Ende deines nächsten Zuges' : 'Zugende'} spielbar: ${ids.map(x => this.nameOf(x)).join(', ')} (im Exil antippen)`);
        break;
      }
      case 'counter': {
        const ids = st.all ? this.bf.filter(x => (st.filter ? this.matches(x, st.filter, src) : this.is(x, 'creature')) && !(st.other && x === src)) : [id];
        for (const x of ids) if (this.bf.includes(x)) this.addCounters(x, st.kind, st.double ? s.objs[x].counters[st.kind] || 0 : st.n);
        break;
      }
      case 'proliferate':
        for (const x of this.bf) { const c = s.objs[x].counters; for (const k in c) if (c[k] > 0 && k !== '-1/-1') this.addCounters(x, k, 1); }
        for (const o of s.opps) if (o.poison && !o.out) o.poison++;
        this.log('Wucherung');
        break;
      case 'untapAll': for (const x of this.bf) if (this.matches(x, st.filter, src)) s.objs[x].tapped = false; break;
      case 'wipe': {
        const other = /\bother\b/i.test(st.filter);
        if (!st.opp) for (const x of this.bf.filter(x => !(other && x === src) && this.matches(x, st.filter, src) && (st.exile || !this.kw(x, 'indestructible')))) this.move(x, st.exile ? 'exile' : 'graveyard');
        if (this.table && !st.mine && !/\byou control\b/i.test(st.filter)) this.table.broadcast(this, { op: 'wipe', filter: st.filter, exile: st.exile, mine: true });
        else if (st.opp && !this.table) this.log(`ⓘ ${this.nameOf(src)}: Vernichten: zielt im Solo-Spiel auf Gegner – keine Wirkung`);
        break;
      }
      case 'damage': {
        const ids = st.filter ? this.bf.filter(x => this.matches(x, st.filter, src) && !(/\bother\b/i.test(st.filter) && x === src)) : [id];
        const hit = ids.filter(x => this.bf.includes(x) && this.is(x, 'creature'));
        for (const x of hit) s.objs[x].damage = (s.objs[x].damage || 0) + st.n;
        if (hit.length) { this.log(`${st.n} Schaden an ${hit.length} Kreatur(en)`); this.lifelink(src, st.n * hit.length); }
        if (this.table && st.filter && !st.mine && !/\byou control\b/i.test(st.filter)) this.table.broadcast(this, { op: 'damage', n: st.n, filter: st.filter, mine: true });
        break;
      }
      case 'discardHand': s.discarded = s.zones.hand.length; for (const x of [...s.zones.hand]) this.move(x, 'graveyard', { discard: true }); break;
      case 'moveAll': {
        const ids = s.zones[st.from].filter(x => !st.filter || this.matches(x, st.filter, src));
        for (const x of ids) this.move(x, st.to, { tapped: st.tapped, top: false });
        break;
      }
      case 'copy': {
        if (!this.bf.includes(id)) break;
        const c = structuredClone(this.card(id)), nid = this.newObj(c.name, c);
        if (st.nonLegendary) c.faces.forEach(f => { f.typeLine = f.typeLine.replace(/\bLegendary /, ''); });
        this.bf.push(nid);
        this.log(`Kopie von ${c.name} (Spielstein)`);
        this.enter([nid]);
        s.it = nid;
        s.them = [nid];
        break;
      }
      case 'pick': {
        const other = /\b(another|other)\b/i.test(st.filter);
        const ids = s.zones[st.zone].filter(x => !(other && x === src) && (!st.filter || this.matches(x, st.filter, src)) && !(st.zone === 'library' && st.top && !st.top.includes(x)));
        const k = Math.min(st.n, ids.length);
        if (!k) { this.log(`${st.verb}: nichts zur Auswahl`); this.now(...(st.else || [])); break; }
        let chosen = null;
        if (st.random) chosen = [...ids].sort(() => Math.random() - 0.5).slice(0, k);
        else if (!st.upTo && ids.length === k) chosen = ids; // no real choice
        if (chosen) this.now(...chosen.flatMap(x => st.then.map(t => ({ ...t, id: x, src }))));
        else this.ask({ type: 'pick', modal: true, ids, n: k, upTo: !!st.upTo, then: st.then, else: st.else, src, text: `${st.by || this.nameOf(src)}: ${st.verb} (${st.upTo ? 'bis zu ' : ''}${k})` });
        break;
      }
      case 'dig': { // look at the top N, take some, the rest to the bottom/graveyard
        const top = s.zones.library.slice(0, st.n);
        if (!top.length) break;
        this.log(`Oberste ${top.length}: ${top.map(x => this.nameOf(x)).join(', ')}`);
        this.now({ op: 'pick', zone: 'library', top, filter: st.filter, n: st.take, upTo: !!st.upTo, then: [{ op: 'move', to: st.to, tapped: st.tapped }], verb: st.to === 'hand' ? 'Auf die Hand' : 'Ins Spiel', src },
          { op: 'digRest', ids: top, rest: st.rest, src });
        break;
      }
      case 'digRest':
        for (const x of st.ids) if (this.zoneOf(x) === 'library') (st.rest === 'graveyard' ? this.move(x, 'graveyard') : (this.remove(x), s.zones.library.push(x)));
        break;
      case 'topIf': {
        const x = s.zones.library[0];
        if (!x) break;
        this.log(`Oberste Karte: ${this.nameOf(x)}`);
        if (this.matches(x, st.filter, src)) this.move(x, st.to);
        break;
      }
      case 'mode': this.ask({ type: 'mode', modal: true, n: st.both && this.bf.some(x => s.objs[x].cmdr) ? st.options.length : st.n, upTo: st.upTo, options: st.options, steps: st.steps, src, text: `${this.nameOf(src)}: ${st.text}` }); break;
      case 'info': this.log(`ⓘ ${this.nameOf(src)}: ${st.text}`); break;
      case 'hit': { // removal aimed at other players' permanents (table only)
        if (!this.table) { this.log(`ⓘ ${this.nameOf(src)}: ${st.label}: zielt im Solo-Spiel auf Gegner – keine Wirkung`); break; }
        const cands = this.table.targets(this.seat, st.filter), k = Math.min(st.n, cands.length);
        if (!k) { this.log(`ⓘ ${this.nameOf(src)}: ${st.label}: kein Ziel`); break; }
        if (!st.upTo && cands.length === k) this.table.hit(this, st, cands);
        else this.ask({ type: 'tablePick', modal: true, cands, n: k, upTo: !!st.upTo, st, src, text: `${this.nameOf(src)}: ${HIT_NAME[st.act]} (${st.upTo ? 'bis zu ' : ''}${k})` });
        break;
      }
      case 'oppDo': { // "each opponent discards / sacrifices / mills"
        if (!this.table) { this.log(`ⓘ ${this.nameOf(src)}: ${st.label}: zielt im Solo-Spiel auf Gegner – keine Wirkung`); break; }
        const alive = s.opps.filter(o => !o.out);
        if (st.one && alive.length > 1) this.ask({ type: 'chooseOpp', modal: true, st, src, text: `${this.nameOf(src)}: Welcher Gegner?` });
        else for (const o of st.one ? alive.slice(0, 1) : alive) this.table.oppDo(o.seat, st, this);
        break;
      }
      case 'shuffle': this.shuffle(); this.log('Bibliothek gemischt'); break;
      case 'search': this.ask({ type: 'search', modal: true, filter: st.filter, max: st.max, dest: st.dest, tapped: !!st.tapped, src, text: `Bibliothek durchsuchen: ${st.filter || 'beliebige Karte'}` }); break;
      case 'mana': for (const c of st.mana) s.pool[c]++; break;
      case 'manaOf': {
        const opts = this.manaOf(st.text, src);
        if (!opts) { this.ask({ type: 'manual', modal: false, src, text: `Add ${st.text}` }); break; }
        if (opts.length === 1) for (const c of opts[0]) s.pool[c]++;
        else if (opts.length) this.ask({ type: 'mode', modal: true, n: 1, options: opts.map(o => o.map(c => `{${c}}`).join('')), steps: opts.map(o => [{ op: 'mana', mana: o }]), src, text: `${this.nameOf(src)}: Mana wählen` });
        break;
      }
      case 'mayPay': this.ask({ type: 'mayPay', modal: false, cost: st.cost, then: st.then, else: st.else, src, text: st.text }); break;
      case 'may': this.ask({ type: 'yesno', modal: true, src, text: st.text, yes: st.then, no: st.else }); break;
      case 'if': {
        const ok = this.cond(st.cond, src);
        if (ok === null) this.ask({ type: 'yesno', modal: true, src, text: `Ist das erfüllt: „${st.cond}“?`, yes: st.then, no: st.else });
        else this.now(...(ok ? st.then : st.else || []));
        break;
      }
      case 'manual': this.ask({ type: 'manual', modal: false, src, text: st.text }); break;
      case 'move':
        for (const x of st.them ? [...(s.them || [])] : [id]) {
          if (!s.objs[x]) continue;
          if (st.link && s.objs[src]) s.objs[src].linked = [...(s.objs[src].linked || []), x];
          if (st.transformed) s.objs[x].face = 1;
          this.move(x, st.to, st);
        }
        if (st.adventure && s.objs[id]) s.objs[id].adventure = true;
        break;
      case 'pump': {
        const ids = st.one || st.self ? [id].filter(x => this.bf.includes(x)) : this.bf.filter(x => (st.filter ? this.matches(x, st.filter, src) : this.is(x, 'creature')) && !(st.other && x === src));
        for (const x of ids) {
          const m = s.objs[x].mod;
          m.p += st.double ? this.power(x) : st.p; m.t += st.double && st.toughness ? this.toughness(x) : st.t;
          m.kw = [...(m.kw || []), ...st.kw];
        }
        break;
      }
      case 'gain': if (s.objs[id]) s.objs[id].gained = [...(s.objs[id].gained || []), ...st.kw]; break;
      case 'grant': if (s.objs[id]) { s.objs[id].grants = [...(s.objs[id].grants || []), st.text]; this.log(`${this.nameOf(id)} erhält „${st.text}“`); } break;
      case 'attach': {
        const [eq, to] = st.to ? [st.id, st.to] : st.toIt ? [src, s.it] : [src, st.id];
        if (this.zoneOf(eq) === 'battlefield' && this.zoneOf(to) === 'battlefield') { s.objs[eq].attached = to; this.log(`${this.nameOf(eq)} an ${this.nameOf(to)} angelegt`); }
        break;
      }
      case 'transform': if (s.objs[id]) { s.objs[id].face = s.objs[id].face ? 0 : 1; this.log(`${s.objs[id].name} transformiert`); } break;
      case 'choose': if (s.objs[st.id]) { s.objs[st.id].chosen = st.value; this.log(`${this.nameOf(st.id)}: gewählt ${COLOR_NAME[st.value] || st.value}`); } break;
      case 'monarch': s.monarch = true; this.log('Du bist der Monarch (ziehst am Zugende eine Karte)'); break;
      case 'win': for (const o of s.opps) o.out ||= s.turn || 1; this.log('Du gewinnst das Spiel!'); break;
      case 'becomeCopy': { // st.id: the copied permanent, src: the clone
        const ex = this.base(src).entersCopy?.except || '', c = structuredClone(this.card(st.id)), f = c.faces[s.objs[st.id].face] || c.faces[0];
        c.faces = [f];
        if (/isn't legendary|not legendary/i.test(ex)) f.typeLine = f.typeLine.replace(/\bLegendary /, '');
        if (/artifact in addition/i.test(ex) && !/\bArtifact\b/.test(f.typeLine)) f.typeLine = `Artifact ${f.typeLine}`;
        if (/has haste/i.test(ex)) c.keywords = [...c.keywords, 'Haste'];
        Object.assign(s.objs[src], { copy: c, face: 0 });
        this.log(`${s.objs[src].name} kopiert ${c.name}`);
        if (/additional \+1\/\+1 counter/i.test(ex) && this.is(src, 'creature')) this.addCounters(src, '+1/+1', 1);
        if (this.is(src, 'planeswalker')) s.objs[src].counters.loyalty = (+f.loyalty || 0) + (/additional loyalty counter/i.test(ex) ? 1 : 0);
        this.emit('enter', [src]);
        break;
      }
      case 'entered': this.emit('enter', [st.id]); break;
      case 'lose': s.over ||= `Verloren: ${this.nameOf(src)}`; break;
      case 'manaColors': for (const c of COLORS) if (this.bf.some(x => this.colorsOf(x).includes(c))) s.pool[c]++; break;
      case 'manaAny': {
        const n = st.n, cols = COLORS;
        // "any combination": one prompt per mana keeps the dialog simple
        if (st.one || n === 1) this.ask({ type: 'mode', modal: true, n: 1, options: cols.map(c => `${n}× {${c}}`), steps: cols.map(c => [{ op: 'mana', mana: Array(n).fill(c) }]), src, text: `${this.nameOf(src)}: Farbe wählen` });
        else this.now(...Array.from({ length: n }, () => ({ op: 'manaAny', n: 1, src })));
        break;
      }
      case 'colorMana': {
        const cols = COLORS, k = c => this.count(st.amt.k === 'devotion' ? { k: 'devotion', colors: [c] } : st.amt, src);
        this.ask({ type: 'mode', modal: true, n: 1, options: cols.map(c => `${k(c)}× {${c}}`), steps: cols.map(c => [{ op: 'mana', mana: Array(k(c)).fill(c) }]), src, text: `${this.nameOf(src)}: Farbe wählen` });
        break;
      }
      case 'payOrTop': this.ask({ type: 'yesno', modal: true, src: st.id, text: `${this.nameOf(st.id)}: ${st.life} Leben zahlen? (Nein: oben auf die Bibliothek)`, yes: [{ op: 'life', n: -st.life }], no: [{ op: 'move', id: st.id, to: 'library', top: true }] }); break;
      case 'extraCombat': s.extraCombat = (s.extraCombat || 0) + 1; this.log('Zusätzliche Kampfphase'); break;
      case 'extraLand': s.landBonus = (s.landBonus || 0) + 1; break;
      case 'coin': {
        const win = Math.random() < 0.5;
        this.log(`Münzwurf: ${win ? 'gewonnen' : 'verloren'}`);
        this.now(...((win ? st.win : st.lose) || []));
        break;
      }
      case 'amass': {
        let army = this.bf.find(x => this.matches(x, 'Army'));
        if (!army) { this.createTokens({ creature: { name: `${st.type} Army`, colors: ['B'], keywords: [], typeLine: `Token Creature — ${st.type} Army`, power: '0', toughness: '0', text: '' }, n: 1 }); army = s.it; }
        this.addCounters(army, '+1/+1', st.n);
        break;
      }
      case 'explore': {
        const top = s.zones.library[0];
        if (!top || !this.bf.includes(id)) break;
        this.log(`Erkunden: ${this.nameOf(top)}`);
        if (this.is(top, 'land')) this.move(top, 'hand');
        else {
          this.addCounters(id, '+1/+1', 1);
          this.ask({ type: 'yesno', modal: true, src: top, text: `${this.nameOf(top)} in den Friedhof legen? (sonst bleibt sie oben)`, yes: [{ op: 'move', id: top, to: 'graveyard' }] });
        }
        break;
      }
      case 'connive':
        this.draw(1);
        this.now(pickStep('hand', '', 1, [{ op: 'move', to: 'graveyard', discard: true }, { op: 'connived', who: id }], 'Abwerfen', src));
        break;
      case 'connived': if (!this.is(st.id, 'land')) this.addCounters(st.who, '+1/+1', 1); break;
      case 'discover': this.discover(st.n, src); break;
      case 'castFree': this.castFree(st.id); break;
      case 'cascade': this.discover(st.n, st.id, true); break;
      case 'delay': s.delayed = [...(s.delayed || []), { step: st.step, steps: st.steps, src, it: s.it, them: s.them }]; break;
      case 'commanderZone': if (s.objs[id]?.cmdr) this.move(id, 'command', { force: true }); break;
      default: throw new Error('Unbekannter Schritt ' + st.op);
    }
  }

  /** Put counters on a permanent you control, through doublers and Hardened Scales effects. */
  addCounters(id, kind, k) {
    const o = this.s.objs[id];
    if (!o || !k) return;
    if (this.bf.includes(id)) {
      for (const src of this.bf) {
        for (const r of this.base(src).repl) {
          if (r === 'counters2' || (r === 'plus2' && kind === '+1/+1' && this.is(id, 'creature'))) k *= 2;
        }
      }
      for (const src of this.bf) for (const r of this.base(src).repl) if (r === 'plus1' && kind === '+1/+1') k += 1;
    }
    o.counters[kind] = (o.counters[kind] || 0) + k;
  }

  /** Damage a source of yours deals to an opponent after replacement effects. The opponent orders them (616.1): the smallest result. */
  dmgToOpp(k, src, combat = false) {
    if (!(k > 0)) return k;
    const red = !!this.s.objs[src] && this.colorsOf(src).includes('R'), fx = [];
    for (const x of this.bf) {
      for (const r of this.base(x).repl) {
        if (r === 'dmg2') fx.push(n => n * 2);
        else if (r === 'dmg3') fx.push(n => n * 3);
        else if (r === 'dmgRedPlus2' && red) fx.push(n => n + 2);
        else if (r === 'dmgRedPower' && red && !combat) fx.push(n => (n < this.power(x) ? this.power(x) : n));
      }
    }
    // shortcut: more than 6 effects are applied in battlefield order instead of trying every order
    const least = (n, rest) => !rest.length ? n : rest.length > 6 ? rest.reduce((v, f) => f(v), n) : Math.min(...rest.map((f, j) => least(f(n), rest.filter((_, i) => i !== j))));
    return least(k, fx);
  }

  /** Source `src` deals k damage to opponent i: replacement effects, then lifelink (702.15b: any damage, not only combat). */
  damageOpp(i, k, src, combat = false) {
    const d = this.dmgToOpp(k, src, combat);
    if (d > 0 && !this.s.opps[i].out) { this.oppLoses(i, d); this.lifelink(src, d); }
    return d;
  }
  lifelink(src, d) { if (d > 0 && this.s.objs[src] && this.kw(src, 'lifelink')) this.changeLife(d); }

  oppLoses(i, k) {
    const s = this.s;
    if (!k || s.opps[i].out) return;
    s.opps[i].life -= k;
    s.lost = (s.lost || 0) + k;
    this.emit('oppLoseLife', [], { _: k });
  }

  /** Mana that depends on the game: chosen colour, imprinted card, colours among permanents, two-colour combinations. */
  manaOf(text, src) {
    const t = text.replace(/\.$/, '').trim(), o = this.s.objs[src];
    let m, colors = null, fixed = [];
    if ((m = t.match(/^((?:\{[WUBRGC]\})+) or (.+)$/i))) { fixed = [parseCost(m[1])]; return this.manaOf(m[2], src)?.concat(fixed) ?? null; }
    if (/^one mana of the chosen color$/i.test(t)) colors = COLORS.includes(o?.chosen) ? [o.chosen] : [];
    else if (/^one mana of any of the exiled card's colors$/i.test(t)) colors = (o?.linked || []).flatMap(x => this.colorsOf(x));
    else if ((m = t.match(/^one mana of any color among (.+?)(?: you control)?$/i))) colors = COLORS.filter(c => this.bf.some(x => this.matches(x, m[1], src) && this.colorsOf(x).includes(c)));
    else if (/^one mana of any (?:color|type) that a land an opponent controls could produce$/i.test(t)) colors = COLORS; // shortcut: assumes the opponents' lands cover every colour
    else if (/^two mana in any combination of colors$/i.test(t)) return COLORS.flatMap((a, i) => COLORS.slice(i).map(b => [a, b]));
    else if (/^one mana of any color$/i.test(t)) colors = COLORS;
    else return parseAdd(t, this.s.identity);
    return [...new Set(colors)].map(c => [c]);
  }

  /** Mana options of ability `ab` of `id` (fixed, or depending on the game state). */
  manaOpts(id, ab) { return manaOptions(ab, this.s.identity) || (ab.add ? this.manaOf(ab.add, id) : null); }

  /** Condition in a card text: true/false, or null if the app can't tell (the player is asked). */
  cond(text, src) {
    const s = this.s, t = text.replace(/^~/, 'it').trim();
    let m;
    if ((m = t.match(/^you control (?:(a|an|another|no|(\w+) or more|at least (\w+)) )?(.+?)$/i))) {
      const want = m[1] && /^no$/i.test(m[1]) ? 0 : num(m[2] || m[3] || 'one') ?? 1;
      const k = this.count({ k: 'bf', filter: `${/another/i.test(m[1] || '') ? 'other ' : ''}${m[4]}` }, src);
      return /^no$/i.test(m[1] || '') ? k === 0 : k >= want;
    }
    if ((m = t.match(/^it's (?:a|an) (.+?)(?: card)?$/i))) return s.it ? this.matches(s.it, m[1], src) : false;
    if ((m = t.match(/^(?:it|~) (?:is|was) (tapped|untapped|attacking|a creature|kicked)$/i))) {
      const o = s.objs[src];
      return m[1] === 'tapped' ? !!o?.tapped : m[1] === 'untapped' ? !o?.tapped : m[1] === 'attacking' ? o?.attacking != null : m[1] === 'kicked' ? !!o?.kicked : this.is(src, 'creature');
    }
    if (/^you have no cards in hand$/i.test(t)) return !s.zones.hand.length;
    if ((m = t.match(/^you have (\w+) or (more|fewer) cards in (?:your )?hand$/i))) return m[2] === 'more' ? s.zones.hand.length >= num(m[1]) : s.zones.hand.length <= num(m[1]);
    if ((m = t.match(/^(?:there are )?(\w+) or more (.*?)cards are in your graveyard$|^there are (\w+) or more (.*?)cards in your graveyard$/i))) return this.count({ k: 'zone', zone: 'graveyard', filter: m[2] || m[4] || '' }, src) >= num(m[1] || m[3]);
    if ((m = t.match(/^you have (\d+) or more life$/i))) return s.life >= +m[1];
    if (/^it's your turn$/i.test(t) || /^you search(?:ed)? your library this way$/i.test(t)) return true;
    if (/^it's not your turn$/i.test(t)) return false;
    if (/^you control (?:your|a) commander$/i.test(t)) return this.bf.some(x => s.objs[x].cmdr);
    if (/^you're the monarch$/i.test(t)) return !!s.monarch;
    if (/^the gift was promised$/i.test(t)) return false;
    if (/^you attacked this turn$/i.test(t)) return s.attacked === s.turn;
    if (/^you cast it from your hand$/i.test(t)) return s.objs[src]?.castFrom === 'hand';
    return null;
  }

  /** Discover N / cascade: exile from the top until a nonland card with mana value ≤ N; cast it free or (discover) take it. */
  discover(k, src, cascade = false) {
    const s = this.s, exiled = [];
    let hit = null;
    while (s.zones.library.length) {
      const x = s.zones.library[0];
      this.move(x, 'exile');
      if (!this.is(x, 'land') && this.mv(x) <= k) { hit = x; break; }
      exiled.push(x);
    }
    this.log(`${cascade ? 'Kaskade' : `Entdecken ${k}`}: ${hit ? this.nameOf(hit) : 'nichts gefunden'}`);
    for (const x of exiled.sort(() => Math.random() - 0.5)) { this.remove(x); s.zones.library.push(x); } // the rest go to the bottom in a random order
    if (!hit) return;
    this.ask({ type: 'yesno', modal: true, src: hit, text: `${this.nameOf(hit)} kostenlos wirken?${cascade ? '' : ' (Nein: auf die Hand)'}`,
      yes: [{ op: 'castFree', id: hit }], no: [cascade ? { op: 'move', id: hit, to: 'library', top: false } : { op: 'move', id: hit, to: 'hand' }] });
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
    if (this.s.step === 'waiting') throw new Error('Du bist nicht am Zug.');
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
      if (s.over || s.step === 'waiting' || (target === 'next' ? s.turn > start && s.step === 'main1' : s.step === target && s.goal.moved)) { s.goal = null; return; }
      s.goal.moved = true;
      this.pass();
    }
  }

  nextStep() {
    const s = this.s;
    let i = STEPS.indexOf(s.step);
    if (s.step === 'combat_attack' && !this.attackers().length) i = STEPS.indexOf('combat_damage'); // 508.8
    if (s.step === 'combat_end' && s.extraCombat > 0) { s.extraCombat--; i = STEPS.indexOf('main1'); } // extra combat comes right after this one
    this.later({ op: 'begin', step: STEPS[i + 1] });
  }

  beginStep(step) {
    const s = this.s;
    s.step = step;
    s.pool = emptyPool(); // 500.4: mana empties between steps
    switch (step) {
      case 'untap':
        s.lands = 0; s.draws = 0; s.landBonus = 0; s.spells = 0; s.extraCombat = 0;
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
        if (this.bf.some(id => this.base(id).skipDraw)) this.log('Ziehsegment übersprungen');
        else if (!(s.turn === 1 && s.opps.length === 1 && !(this.seat > 0))) this.draw(1); // 103.8: only the starting player of a 1v1 skips the first draw
        break;
      case 'main1': for (const id of this.bf) if (this.base(id).chapters.length) this.addLore(id); break; // 714.3b
      case 'combat_begin': for (const id of this.bf) s.objs[id].attacking = null; s.blocks = {}; break;
      case 'end': if (s.monarch) { this.log('Monarch: ziehe eine Karte'); this.draw(1); } break;
      case 'combat_block':
        this.later({ op: 'begin', step: 'combat_damage' }); // goldfish: nobody blocks
        if (this.table) this.table.askBlocks(this);
        return;
      case 'combat_damage': this.combatDamage(); break;
      case 'main2': for (const id of this.bf) s.objs[id].attacking = null; break;
      case 'cleanup': {
        const n = s.zones.hand.length - (this.bf.some(id => this.info(id).noMaxHand) ? Infinity : 7);
        if (n > 0) this.later({ op: 'ask', p: { type: 'discard', modal: true, n, text: `Handkartenlimit: wirf ${n} Karte${n > 1 ? 'n' : ''} ab.` } });
        for (const id of this.bf) Object.assign(s.objs[id], { mod: { p: 0, t: 0 }, damage: 0, dt: false }); // damage and "until end of turn" end (514.2)
        this.later({ op: 'turn' });
        return;
      }
    }
    for (const id of [...this.bf]) for (const t of this.info(id).triggers) if (t.step === step) this.trigger(id, t);
    const due = (s.delayed || []).filter(d => d.step === step);
    s.delayed = (s.delayed || []).filter(d => d.step !== step);
    for (const d of due) s.stack.push({ sid: this.uid(), kind: 'trigger', src: d.src, name: this.nameOf(d.src), text: 'Verzögerter Auslöser', steps: d.steps, ref: d.it, them: d.them });
  }

  /** Saga: add a lore counter and trigger the chapter(s) it reaches. */
  addLore(id) {
    const o = this.s.objs[id], n = (o.counters.lore || 0) + 1;
    o.counters.lore = n;
    for (const ch of this.base(id).chapters) if (ch.n.includes(n)) this.trigger(id, { effect: ch.effect, raw: `Kapitel ${n}` });
  }

  newTurn() {
    this.s.turn++;
    this.log(`— Zug ${this.s.turn} —`);
    this.later({ op: 'begin', step: 'untap' });
  }

  /** 103.6 / Leylines: "If ~ is in your opening hand, you may begin the game with it on the battlefield." */
  leylines() {
    for (const id of this.s.zones.hand.filter(x => this.base(x).leyline)) {
      this.later({ op: 'ask', p: { type: 'yesno', modal: true, src: id, text: `${this.nameOf(id)} aus der Starthand ins Spiel bringen?`, yes: [{ op: 'move', id, to: 'battlefield' }] } });
    }
    this.later({ op: 'turn' });
  }

  // ---------- triggers ----------
  /** amount: the number "that many" / "that much" refers to (damage dealt, life gained). */
  /** amount: the number "that many" / "that much" refers to; ref: the object that caused it ("it", "that creature"). */
  trigger(id, t, amount, ref) {
    const s = this.s;
    if (t.cond && this.cond(t.cond, id) === false) return;
    if (t.once) { const k = `${id}|${t.raw}`; if ((s.once ||= {})[k] === s.turn) return; s.once[k] = s.turn; }
    const name = this.nameOf(id), text = amount == null ? t.effect : t.effect.replace(/\bthat (?:many|much)\b/gi, amount);
    s.stack.push({ sid: this.uid(), kind: 'trigger', src: id, name, text, cond: t.cond, ref: ref ?? (t.self ? id : null) });
    this.log(`Auslöser: ${text.startsWith('~') ? '' : `${name}: `}${text.replace(/~/g, name)}`);
  }

  /** Something happened to `ids`; put matching triggered abilities on the stack. amounts: {id: n} or {_: n}. */
  emit(ev, ids = [], amounts = {}, attachedTo = {}) {
    const s = this.s, LEAVING = ['dies', 'leave', 'toGrave', 'sacrifice', 'discard'];
    const leaving = ids.filter(id => LEAVING.includes(ev) && !this.bf.includes(id));
    const etb2 = ev === 'enter' ? this.bf.filter(x => this.base(x).repl.includes('etb2')).length : 0; // Panharmonicon
    const times = id => 1 + (etb2 && (this.is(id, 'artifact') || this.is(id, 'creature')) ? etb2 : 0);
    const watchers = [...this.bf, ...leaving, ...s.zones.graveyard.filter(id => !leaving.includes(id) && this.base(id).triggers.some(t => t.zone === 'graveyard'))];
    for (const w of watchers) {
      if (!s.objs[w]) continue;
      const inGrave = s.zones.graveyard.includes(w) && !leaving.includes(w);
      for (const t of this.info(w).triggers) {
        if (t.ev !== ev || inGrave !== (t.zone === 'graveyard')) continue;
        if (t.self) { if (ids.includes(w)) for (let k = times(w); k--;) this.trigger(w, t, amounts[w], w); continue; }
        if (t.attached) { for (const id of ids) if ((attachedTo[w] ?? s.objs[w].attached) === id) this.trigger(w, t, amounts[id], id); continue; }
        if (ev === 'draw') { if (t.filter !== 'second' || s.draws === 2) this.trigger(w, t); continue; }
        if (ev === 'castNth') { if (num(t.filter) === s.spells) this.trigger(w, t, undefined, ids[0]); continue; }
        if (['gainLife', 'loseLife', 'attackAll', 'oppLoseLife', 'playLand'].includes(ev)) { this.trigger(w, t, amounts._, ids[0]); continue; }
        const other = /\b(another|other)\b/i.test(t.filter);
        const hits = ids.filter(id => s.objs[id] && (!other || id !== w) && this.matches(id, t.filter, w));
        if (t.batch) { if (hits.length) this.trigger(w, t, hits.some(id => amounts[id] != null) ? hits.reduce((n, id) => n + (amounts[id] || 0), 0) : undefined, hits[0]); }
        else hits.forEach(id => { for (let k = times(id); k--;) this.trigger(w, t, amounts[id], id); });
      }
    }
  }

  // ---------- zones ----------
  draw(n = 1) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const id = s.zones.library.shift();
      if (!id && this.bf.some(x => this.base(x).repl.includes('labman'))) { this.exec({ op: 'win' }); return; }
      if (!id) { s.over ||= 'Verloren: Von einer leeren Bibliothek gezogen.'; return; }
      s.zones.hand.push(id);
      s.objs[id].drawnTurn = s.turn;
      s.draws++;
      this.log(`Zieht ${this.nameOf(id)}`);
      this.emit('draw');
    }
  }

  changeLife(n) {
    if (n > 0) for (const id of this.bf) for (const r of this.base(id).repl) if (r === 'life2') n *= 2;
    this.s.life += n;
    if (n) this.log(`${n > 0 ? '+' : ''}${n} Leben (${this.s.life})`);
    if (n > 0) this.emit('gainLife', [], { _: n });
    if (n < 0) this.emit('loseLife', [], { _: -n });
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
    if (from === 'exile') delete obj.mayPlay;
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
    const s = this.s, o = s.objs[id], wasCreature = this.base(id).types.includes('creature');
    const att = {}; // "Whenever equipped creature dies": what was attached to it as it left
    for (const x of this.bf) if (s.objs[x].attached === id) { att[x] = id; s.objs[x].attached = null; }
    if (this.base(id).reanimate && this.bf.includes(o.attached)) s.queue.push({ op: 'move', id: o.attached, to: 'graveyard', sac: true }); // Animate Dead leaves
    Object.assign(o, { tapped: false, counters: {}, mod: { p: 0, t: 0 }, attacking: null, attached: null, sick: false, damage: 0, dt: false, gained: [], grants: [], chosen: null, kicked: false, copy: null });
    if (to === 'graveyard' && wasCreature) this.emit('dies', [id], {}, att);
    if (to === 'graveyard') this.emit('toGrave', [id]);
    if (how.sac) this.emit('sacrifice', [id]);
    this.emit('leave', [id]);
    if (['transform', 'modal_dfc', 'meld'].includes(this.card(id).layout) && to !== 'battlefield') o.face = 0;
  }

  enter(ids, o = {}) {
    const s = this.s, deferred = [];
    for (const id of ids) {
      const obj = s.objs[id], a = this.info(id), et = a.entersTapped;
      Object.assign(obj, { tapped: !!o.tapped, sick: true, counters: {}, mod: { p: 0, t: 0 }, attacking: null, damage: 0 });
      if (a.types.includes('planeswalker')) obj.counters.loyalty = +this.face(id).loyalty || 0;
      if (a.entersCounters) this.addCounters(id, '+1/+1', a.entersCounters === 'X' ? obj.x || 0 : num(a.entersCounters) || 0);
      if (a.entersOther) this.addCounters(id, a.entersOther.kind, a.entersOther.n === 'X' ? obj.x || 0 : num(a.entersOther.n) || 0);
      if (a.choose) this.askChoice(id, a.choose);
      if (a.chapters.length) this.addLore(id);
      const cands = a.entersCopy ? this.bf.filter(x => x !== id && this.matches(x, a.entersCopy.filter, id)) : [];
      if (cands.length) { // clone: its enter triggers wait until it knows what it copies
        deferred.push(id);
        this.ask({ type: 'pick', modal: true, ids: cands, n: 1, upTo: true, then: [{ op: 'becomeCopy', src: id }], else: [{ op: 'entered', id }], src: id, text: `${obj.name}: Als Kopie von … ins Spiel (optional)` });
      }
      if (a.reanimate) this.now({ op: 'pick', zone: 'graveyard', filter: 'creature', n: 1, then: [{ op: 'move', to: 'battlefield' }, { op: 'attach', toIt: true }], verb: 'Zurück aufs Schlachtfeld', src: id });
      if (a.enchant && !/player|opponent/i.test(a.enchant)) {
        const ids = this.bf.filter(x => x !== id && this.matches(x, a.enchant));
        if (ids.length) this.ask({ type: 'attach', modal: true, id, ids, text: `${obj.name}: Woran anlegen? (Enchant ${a.enchant})` });
      }
      if (et?.always) obj.tapped = true;
      else if (et?.payLife && !obj.tapped) this.ask({ type: 'yesno', modal: true, src: id, text: `${obj.name}: ${et.payLife} Leben zahlen? Sonst kommt es getappt ins Spiel.`, yes: [{ op: 'life', n: -et.payLife }], no: [{ op: 'tap', id }] });
      else if (et?.reveal && !obj.tapped) {
        if (!s.zones.hand.some(x => this.matches(x, et.reveal))) obj.tapped = true;
        else this.log(`${obj.name}: ${s.zones.hand.filter(x => this.matches(x, et.reveal)).map(x => this.nameOf(x))[0]} aus der Hand gezeigt – kommt ungetappt`);
      }
      else if (et?.unless && !obj.tapped) {
        const met = this.unlessMet(id, et.unless);
        if (met === false) obj.tapped = true;
        else if (met === null) this.ask({ type: 'yesno', modal: true, src: id, text: `${obj.name} kommt getappt ins Spiel, außer: „${et.unless}“. Ist das erfüllt?`, no: [{ op: 'tap', id }] });
      }
    }
    this.emit('enter', ids.filter(id => !deferred.includes(id)));
  }

  /** "As ~ enters, choose a creature type / a color (other than red) / a basic land type". */
  askChoice(id, what) {
    const s = this.s;
    let opts;
    if (/^creature type$/i.test(what)) {
      const n = {};
      for (const x of [...s.zones.library, ...s.zones.hand, ...this.bf, ...s.zones.command, ...s.zones.graveyard]) {
        if (!this.base(x).types.includes('creature') || s.objs[x].token) continue;
        for (const t of this.base(x).subtypes) n[t] = (n[t] || 0) + 1;
      }
      opts = Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 8);
      if (!opts.length) opts = ['Human'];
    } else if (/^color/i.test(what)) {
      const not = Object.entries(COLOR_EN).find(([, w]) => new RegExp(`other than ${w}`, 'i').test(what))?.[0];
      opts = [...s.identity, ...COLORS.filter(c => !s.identity.includes(c))].filter(c => c !== not);
    } else if (/^basic land type$/i.test(what)) opts = Object.keys(BASIC_MANA);
    else return this.log(`${this.nameOf(id)}: Wahl „${what}“ – im Solo-Spiel ohne Bedeutung`);
    this.ask({ type: 'mode', modal: true, n: 1, options: opts.map(o => COLOR_NAME[o] || o), steps: opts.map(o => [{ op: 'choose', id, value: o }]), src: id, text: `${this.nameOf(id)}: Wähle ${/type/i.test(what) ? 'einen Typ' : 'eine Farbe'}` });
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

  createTokens({ kind, creature, n = 1, tapped = false, attacking = false, perOpp, src }) {
    if (perOpp) { // Adeline: one set attacking each opponent
      for (const i of this.s.opps.map((o, i) => i).filter(i => !this.s.opps[i].out)) { this.createTokens({ kind, creature, n, tapped, attacking, src }); for (const x of this.s.them) this.s.objs[x].attacking = i; }
      return;
    }
    const def = creature
      ? { name: creature.name, layout: 'token', keywords: creature.keywords, colorIdentity: creature.colors, faces: [{ ...creature, image: null }] }
      : TOKENS[kind];
    if (!n || !def) return;
    for (const id of this.bf) for (const r of this.base(id).repl) if (r === 'tokens2') n *= 2;
    const ids = Array.from({ length: n }, () => this.newObj(def.name, structuredClone(def)));
    this.bf.push(...ids);
    this.log(`${n}× ${def.name}-Spielstein${attacking ? ' (getappt und angreifend)' : ''}`);
    this.enter(ids, { tapped: tapped || attacking });
    if (attacking) { // "tapped and attacking": the source's defender, else the first opponent still in the game
      const target = this.s.objs[src]?.attacking ?? this.s.opps.findIndex(o => !o.out);
      for (const id of ids) this.s.objs[id].attacking = target;
    }
    this.s.it = ids.at(-1);
    this.s.them = ids;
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
      if (a.types.includes('creature') && (/^-?\d+$/.test(this.face(id).toughness ?? '') || a.cda) && this.toughness(id) <= 0) { this.move(id, 'graveyard'); return true; }
      if (a.types.includes('creature') && this.lethal(id)) { this.log(`${this.nameOf(id)} erleidet tödlichen Schaden`); this.move(id, 'graveyard'); return true; }
      if (a.chapters.length && (c.lore || 0) >= Math.max(...a.chapters.flatMap(ch => ch.n)) && !s.stack.some(x => x.src === id) && !s.queue.length) { this.move(id, 'graveyard', { sac: true }); return true; } // 714.4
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

  /** Lethal damage marked on a creature (deathtouch: any damage). */
  lethal(id) {
    const o = this.s.objs[id];
    return o.damage > 0 && (o.dt || o.damage >= this.toughness(id)) && !this.kw(id, 'indestructible');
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
        (this.manaOpts(id, ab) || []).forEach((opt, oi) => { src.options.push(opt); src.pen.push(ab.side ? 1 : 0); src.refs.push([ai, oi]); });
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
    if (c.tap) { o.tapped = true; this.emit('tapped', [id]); }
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
    const ab = this.info(id).mana[ai], opts = this.manaOpts(id, ab);
    const name = this.nameOf(id);
    this.payAbilityCost(id, ab.cost);
    if (opts?.[oi]) { for (const c of opts[oi]) this.s.pool[c]++; this.log(`${name}: ${fmtCost(opts[oi])}`); }
    else this.now(...effectSteps(`Add ${ab.add}`, id)); // "Add {G} for each Elf you control"; unknown -> manual
    if (ab.side) this.now(...effectSteps(ab.side, id));
    if (opts?.[oi] && ab.cost.tap) this.manaTriggers(id, opts[oi]);
    this.run();
  }

  /** Wild Growth, Utopia Sprawl, Mirari's Wake …: extra mana when a permanent is tapped for mana. */
  manaTriggers(id, made) {
    for (const src of this.bf) {
      for (const t of this.base(src).manaTrig) {
        if (t.attached ? this.s.objs[src].attached !== id : !this.matches(id, t.filter, src)) continue;
        const opts = /^one mana of any type that (?:land|permanent) produced$/i.test(t.add) ? [[made[0]]] : this.manaOf(t.add, src);
        if (opts?.length === 1) { for (const c of opts[0]) this.s.pool[c]++; this.log(`${this.nameOf(src)}: +${fmtCost(opts[0])}`); }
        else if (opts?.length) this.now({ op: 'mode', n: 1, options: opts.map(o => fmtCost(o)), steps: opts.map(o => [{ op: 'mana', mana: o }]), text: 'Zusätzliches Mana', src });
      }
    }
  }

  /** Can this card be played/cast from where it is? (hand, command zone, impulse-exiled, top of library with Bolas's Citadel & co.) */
  playable(id) {
    const s = this.s, o = s.objs[id], z = this.zoneOf(id);
    if (z === 'hand' || z === 'command') return { ok: true };
    if (z === 'graveyard') return { ok: this.is(id, 'land') && this.bf.some(x => this.base(x).playGrave), landOnly: true }; // Crucible, Ramunap
    if (z === 'exile' && (o.adventure || o.mayPlay >= s.turn)) return { ok: true, castOnly: o.castOnly };
    if (z === 'library' && s.zones.library[0] === id) {
      for (const x of this.bf) {
        const pt = this.base(x).playTop;
        if (!pt) continue;
        const land = this.is(id, 'land');
        if (land ? pt.lands : pt.spells != null && this.matches(id, pt.spells)) return { ok: true, life: pt.life && !land };
      }
    }
    return { ok: false };
  }

  // ---------- playing cards ----------
  playLand(id, face = 0) {
    this.guard();
    const s = this.s;
    const pl = this.playable(id);
    if (!pl.ok || pl.castOnly || this.zoneOf(id) === 'command') throw new Error('Von hier aus kannst du dieses Land nicht spielen.');
    s.objs[id].face = face;
    if (!this.is(id, 'land')) { s.objs[id].face = 0; throw new Error('Das ist kein Land.'); }
    this.sorceryTiming();
    const limit = 1 + (s.landBonus || 0) + this.bf.reduce((n, x) => n + this.info(x).extraLands, 0);
    if (s.lands >= limit) throw new Error('Du hast in diesem Zug schon dein Land gespielt.');
    s.lands++;
    this.remove(id);
    this.bf.push(id);
    this.log(`Spielt ${this.face(id).name}`);
    this.enter([id]);
    this.emit('playLand', [id]);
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
    if (!flashback && analyze(f, this.card(id)).freeIfCommander && this.bf.some(x => this.s.objs[x].cmdr)) return [];
    if (this.zoneOf(id) === 'command') cost = [...cost, String(2 * (this.s.tax[id] || 0))];
    const sr = analyze(f, this.card(id)).selfReduce;
    let d = sr ? sr.n * this.count(sr.per, id) : 0;
    for (const src of this.bf) {
      for (const r of this.info(src).reductions) {
        const ch = this.s.objs[src].chosen, filter = r.filter.replace(/ of the chosen type$/i, ch ? ` ${ch}` : ' Nothingtype');
        if (cardMatch(f.typeLine, colorsIn(f.manaCost), filter)) d += r.n;
      }
    }
    return addGeneric(cost, -d);
  }

  /** adjust: extra generic mana (+) or reduction (−) the player sets for effects the engine doesn't know. */
  cast(id, { face = 0, x = 0, flashback = false, adjust = 0, kicked = false } = {}) {
    this.guard();
    const s = this.s, o = s.objs[id], from = this.zoneOf(id), pl = this.playable(id);
    const allowed = flashback ? from === 'graveyard' : pl.ok && !pl.landOnly;
    if (!allowed) throw new Error('Von hier aus kannst du diese Karte nicht wirken.');
    let cost = addGeneric(this.costOf(id, face, flashback), adjust);
    if (kicked) cost = [...cost, ...(this.base(id).kicker || [])];
    if (pl.life) { this.changeLife(-this.mv(id)); cost = []; } // Bolas's Citadel: life instead of mana
    const prevFace = o.face;
    o.face = face;
    const a = this.info(id);
    try {
      if (a.types.includes('land')) throw new Error('Länder werden gespielt, nicht gewirkt.');
      if (!a.types.includes('instant') && !a.kw.has('flash')) this.sorceryTiming();
    } catch (e) { o.face = prevFace; throw e; }
    this.payMana(cost, x);
    if (from === 'command') s.tax[id] = (s.tax[id] || 0) + 1;
    Object.assign(o, { kicked, castFrom: from });
    this.putOnStack(id, { x, flashback, face });
    this.run();
  }

  /** The spell goes on the stack: cast triggers ("When you cast ~", "Whenever you cast …"), cascade. */
  putOnStack(id, { x = 0, flashback = false, face = 0 } = {}) {
    const s = this.s, o = s.objs[id];
    this.remove(id);
    o.adventure = false;
    s.stack.push({ sid: this.uid(), kind: 'spell', obj: id, name: this.face(id).name, x, flashback, face });
    this.log(`Wirkt ${this.face(id).name}${x ? ` (X=${x})` : ''}`);
    s.spells = (s.spells || 0) + 1;
    for (const t of this.info(id).triggers) if (t.ev === 'castSelf') this.trigger(id, t, undefined, id);
    if (this.info(id).cascade) this.s.queue.push({ op: 'cascade', id, n: this.mv(id) - 1 });
    this.emit('cast', [id]);
    this.emit('castNth', [id]);
  }

  /** "Cast it without paying its mana cost" (discover, cascade, copies). */
  castFree(id) {
    if (!this.s.objs[id]) return;
    this.s.objs[id].castFrom = this.zoneOf(id);
    this.putOnStack(id, { face: 0 });
  }

  resolveTop() {
    const s = this.s, it = s.stack.pop();
    s.it = it.ref ?? null;
    s.them = it.them ?? s.them;
    if (it.kind === 'spell') {
      const id = it.obj, a = this.info(id);
      if (a.permanent && a.enterDiscard) { // Mox Diamond: discard a land or it goes to the graveyard
        this.now({ op: 'pick', zone: 'hand', filter: a.enterDiscard, n: 1, upTo: true, verb: `${a.enterDiscard} abwerfen (sonst Friedhof)`, src: id,
          then: [{ op: 'move', to: 'graveyard', discard: true }, { op: 'move', self: true, to: 'battlefield' }], else: [{ op: 'move', self: true, to: 'graveyard' }] });
        return;
      }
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
      const ok = it.cond ? this.cond(it.cond, it.src) : true;
      if (ok === false) { this.log(`${it.name}: Bedingung nicht mehr erfüllt`); return; }
      this.log(`${it.name}: Fähigkeit wird verrechnet`);
      const steps = it.steps || effectSteps(it.text, it.src);
      this.now(...(ok === null ? [{ op: 'if', cond: it.cond, then: steps, src: it.src }] : steps));
    }
  }

  pushAbility(id, text, steps) {
    this.s.stack.push({ sid: this.uid(), kind: 'ability', src: id, name: this.nameOf(id), text, steps });
    this.log(`${this.nameOf(id)}: Fähigkeit aktiviert`);
  }

  /** Cost of activated ability `ab` of `id` after "costs {1} less for each …". */
  abilityCost(id, ab) { return ab.reduce ? { ...ab.cost, mana: addGeneric(ab.cost.mana, -ab.reduce.n * this.count(ab.reduce.per, id)) } : ab.cost; }

  activate(id, idx, x = 0) {
    this.guard();
    const ab = this.info(id).abilities[idx];
    if (!ab || this.zoneOf(id) !== (ab.hand ? 'hand' : 'battlefield')) throw new Error(ab?.hand ? 'Diese Fähigkeit wird aus der Hand aktiviert.' : 'Nicht auf dem Schlachtfeld.');
    if (ab.sorcery) this.sorceryTiming();
    this.payAbilityCost(id, this.abilityCost(id, ab), x);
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
      if (!this.kw(id, 'vigilance')) { s.objs[id].tapped = true; this.emit('tapped', [id]); }
    }
    if (ids.length) s.attacked = s.turn;
    this.log(`Greift an mit ${ids.map(id => this.nameOf(id)).join(', ')}`);
    this.emit('attack', ids);
    if (ids.length) this.emit('attackAll', ids);
    this.run();
  }

  canBlock(id) { return this.bf.includes(id) && this.is(id, 'creature') && !this.s.objs[id].tapped; }
  unblockable(id) { const f = this.face(id); return (f.text || '').split('\n').some(l => [f.name, 'This creature'].some(n => l === `${n} can't be blocked.`)); }

  /** Combat damage; at a table s.blocks holds the blockers ({attacker: [{seat, id}]}): blocked attackers hit them (trample: the rest to the player). */
  combatDamage() {
    const s = this.s, blocks = s.blocks || {};
    const att = this.attackers().filter(id => this.is(id, 'creature'));
    const blk = id => (blocks[id] || []).map(b => ({ ...b, g: this.table.games[b.seat] }));
    const fs = (g, id) => g.kw(id, 'first strike') || g.kw(id, 'double strike');
    const strikes = (g, id, first) => (first ? fs(g, id) : !g.kw(id, 'first strike') || g.kw(id, 'double strike'));
    const alive = (g, id) => g.bf.includes(id) && !g.lethal(id);
    const two = att.some(id => fs(this, id) || blk(id).some(b => fs(b.g, b.id)));
    for (const first of two ? [true, false] : [false]) {
      const hit = [], dealt = {}, liveA = att.filter(id => alive(this, id)), liveB = Object.fromEntries(liveA.map(id => [id, blk(id).filter(b => alive(b.g, b.id))]));
      for (const id of liveA) {
        for (const b of liveB[id]) { // the blockers strike back
          const d = strikes(b.g, b.id, first) ? b.g.power(b.id) : 0;
          if (d <= 0) continue;
          s.objs[id].damage = (s.objs[id].damage || 0) + d;
          if (b.g.kw(b.id, 'deathtouch')) s.objs[id].dt = true;
          b.g.lifelink(b.id, d);
        }
      }
      for (const id of liveA.filter(x => strikes(this, x, first))) {
        let p = this.power(id);
        if (blocks[id]?.length) {
          const bs = liveB[id], tr = this.kw(id, 'trample');
          bs.forEach((b, k) => {
            const o = b.g.s.objs[b.id], need = this.kw(id, 'deathtouch') ? 1 : Math.max(0, b.g.toughness(b.id) - (o.damage || 0));
            const d = k === bs.length - 1 && !tr ? p : Math.min(p, need);
            if (d <= 0) return;
            o.damage = (o.damage || 0) + d;
            if (this.kw(id, 'deathtouch')) o.dt = true;
            this.lifelink(id, d);
            this.log(`${this.nameOf(id)} macht ${d} Schaden an ${b.g.nameOf(b.id)}`);
            p -= d;
          });
          if (!tr || p <= 0) continue;
        }
        const opp = s.opps[s.objs[id].attacking];
        p = this.dmgToOpp(p, id, true);
        if (p <= 0 || !opp || opp.out) continue;
        if (this.kw(id, 'infect')) opp.poison += p; else this.oppLoses(s.objs[id].attacking, p);
        if (s.objs[id].cmdr) opp.cmd[id] = (opp.cmd[id] || 0) + p;
        if (this.kw(id, 'lifelink')) this.changeLife(p);
        this.log(`${this.nameOf(id)} macht ${p} Schaden bei ${opp.name}`);
        hit.push(id);
        dealt[id] = p;
      }
      if (hit.length) this.emit('combatDamage', hit, dealt);
    }
    if (this.table) for (const g of this.table.games) if (g !== this) g.run(); // blockers with lethal damage die in their own game
  }

  // ---------- manual tools ----------
  toggleTap(id) { this.s.objs[id].tapped = !this.s.objs[id].tapped; this.run(); }
  /** Arrange cards by hand: put `ids` in front of `before` (null: at the end) in their zone. Also sets the order of simultaneous triggers. */
  reorder(ids, before = null) {
    const z = this.s.zones[this.zoneOf(ids[0])], rest = z.filter(x => !ids.includes(x)), i = before && rest.includes(before) ? rest.indexOf(before) : rest.length;
    z.splice(0, z.length, ...rest.slice(0, i), ...ids, ...rest.slice(i));
  }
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
  poisonDelta(n) { this.s.poison = Math.max(0, this.s.poison + n); this.run(); }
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
    else this.leylines();
    s.goal = { target: 'main1', start: 0 };
  },
  bottom(p, ids) {
    if (ids.length !== p.n) { this.s.prompt = p; throw new Error(`Wähle genau ${p.n} Karte(n).`); }
    for (const id of ids) this.move(id, 'library', { top: false });
    this.leylines();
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
    if (!yes) { this.log('Nicht bezahlt'); return this.now(...(p.else || [])); }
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
      if (!lib.includes(id) || !this.matches(id, p.filter, p.src)) { this.s.prompt = p; throw new Error(`${this.nameOf(id)} passt nicht zu „${p.filter}“.`); }
    }
    ids.forEach((id, i) => {
      if (p.dest === 'split') this.move(id, i === 0 ? 'battlefield' : 'hand', { tapped: true });
      else if (p.dest !== 'top') this.move(id, p.dest, { tapped: p.tapped });
    });
    if (ids.length) this.s.it = ids[0];
    this.shuffle();
    if (p.dest === 'top') for (const id of ids) { this.remove(id); lib.unshift(id); }
    this.log('Bibliothek durchsucht und gemischt');
  },
  legend(p, keep) { for (const id of p.ids) if (id !== keep) this.move(id, 'graveyard'); },
  chooseOpp(p, i) {
    if (!this.s.opps[i] || this.s.opps[i].out) { this.s.prompt = p; throw new Error('Bitte einen Gegner wählen.'); }
    if (p.st) this.table.oppDo(this.s.opps[i].seat, p.st, this);
    else if (p.dmg) this.damageOpp(i, p.n, p.src); else this.oppLoses(i, p.n);
  },
  wait() {},
  /** Targets on other seats: v = indexes into p.cands. */
  tablePick(p, v) {
    if ((p.upTo ? v.length > p.n : v.length !== p.n) || v.some(i => !p.cands[i])) { this.s.prompt = p; throw new Error(`Wähle ${p.upTo ? 'bis zu' : 'genau'} ${p.n} Ziel(e).`); }
    if (v.length) this.table.hit(this, p.st, v.map(i => p.cands[i]));
  },
  /** Declare blockers against p.from's attackers: v = {blocker: attacker}. */
  block(p, v) {
    const a = this.table.games[p.from], n = {};
    const no = msg => { this.s.prompt = p; throw new Error(msg); };
    for (const [b, at] of Object.entries(v)) {
      if (!this.canBlock(b) || !p.attackers.includes(at)) no('Ungültiger Blocker.');
      if (a.kw(at, 'flying') && !this.kw(b, 'flying') && !this.kw(b, 'reach')) no(`${this.nameOf(b)} kann ${a.nameOf(at)} nicht blocken (Flugfähigkeit).`);
      if (a.unblockable(at)) no(`${a.nameOf(at)} kann nicht geblockt werden.`);
      n[at] = (n[at] || 0) + 1;
    }
    for (const at in n) if (a.kw(at, 'menace') && n[at] < 2) no(`${a.nameOf(at)} braucht mindestens zwei Blocker (Bedrohlich).`);
    this.s.blocking = { from: p.from, v };
    if (Object.keys(v).length) this.log(`Blockt: ${Object.entries(v).map(([b, at]) => `${this.nameOf(b)} → ${a.nameOf(at)}`).join(', ')}`);
  },
  pick(p, ids) {
    if ((p.upTo ? ids.length > p.n : ids.length !== p.n) || ids.some(id => !p.ids.includes(id))) { this.s.prompt = p; throw new Error(`Wähle ${p.upTo ? 'bis zu' : 'genau'} ${p.n} Karte(n).`); }
    if (!ids.length) return this.now(...(p.else || []));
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
