// Manual fallback (docs/PLAN.md §3.4, M8): what the engine can't run, the player does by hand with a few tools.
// A tool use is an "edit". With priority it is the action {type: 'manual', edits}; while the engine waits in a
// 'manual' question, each answer is a list of edits (the question repeats) until the answer `true` (done)
// or 'auto' (let the engine try what it can). Edits are answers, so the replay (ask.js) repeats them exactly.
import { ask } from './ask.js';
import { move } from './zones.js';
import { addCounters, gainLife, loseLife, draw, shuffleLibrary, createToken, attach } from './ops.js';
import { ch, log, isCommander } from './state.js';
import { def } from './db.js';

const TO = ['hand', 'battlefield', 'graveyard', 'exile', 'library', 'bottom', 'command'];
const PUBLIC = ['battlefield', 'stack', 'graveyard', 'exile', 'command'];
export const TOKENS = {
  c_a_treasure_sac: 'Schatz', c_a_clue_draw: 'Hinweis', c_a_food_sac: 'Nahrung', c_a_blood_draw: 'Blut',
  w_1_1_soldier: '1/1 Soldat', w_1_1_human: '1/1 Mensch', w_1_1_spirit_flying: '1/1 Geist (fliegend)', r_1_1_goblin: '1/1 Goblin',
  r_1_1_elemental: '1/1 Elementar', b_1_1_rat: '1/1 Ratte', b_2_2_zombie: '2/2 Zombie', g_1_1_saproling: '1/1 Saproling',
  g_1_1_elf_warrior: '1/1 Elfenkrieger', g_2_2_wolf: '2/2 Wolf', g_3_3_beast: '3/3 Bestie', u_1_1_bird_flying: '1/1 Vogel (fliegend)',
  u_2_2_drake_flying: '2/2 Drache (fliegend)', c_1_1_a_thopter_flying: '1/1 Thopter (fliegend)', w_4_4_angel_flying: '4/4 Engel (fliegend)',
};
const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

/** Why these edits are not allowed for seat (null: fine). Edits come from other devices too: check everything. */
export function editError(s, seat, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 20) return 'Liste von Änderungen erwartet';
  for (const e of edits) {
    const o = e && typeof e === 'object' && e.id != null ? s.objs[e.id] : null;
    const reach = o && (PUBLIC.includes(o.zone) || (o.owner === seat && (o.zone === 'hand' || o.zone === 'library')));
    const onBf = reach && o.zone === 'battlefield';
    const bad = {
      move: () => !reach || o.ability || !TO.includes(e.to) || (e.to === 'command' && !isCommander(s, o)),
      counter: () => !onBf || typeof e.counter !== 'string' || !/^[A-Z0-9_]{1,20}$/.test(e.counter) || !int(e.n, -99, 99) || !e.n,
      tap: () => !onBf || typeof e.tapped !== 'boolean',
      pump: () => !onBf || !int(e.p, -99, 99) || !int(e.t, -99, 99),
      attach: () => !onBf || !(s.objs[e.to]?.zone === 'battlefield' || (typeof e.to === 'string' && /^p\d$/.test(e.to) && s.players[+e.to[1]] && !s.players[+e.to[1]].lost)),
      life: () => !int(e.n, -999, 999) || !e.n || !int(e.seat, 0, s.players.length - 1) || s.players[e.seat].lost,
      draw: () => !int(e.n, 1, 20),
      shuffle: () => false,
      token: () => !Object.hasOwn(TOKENS, e.script),
    }[e?.op];
    if (!bad) return `Unbekanntes Werkzeug: ${e?.op}`;
    if (bad()) return 'Diese Änderung ist nicht möglich.';
  }
  return null;
}

const ZONE_WORD = { hand: 'auf die Hand', battlefield: 'aufs Schlachtfeld', graveyard: 'in den Friedhof', exile: 'ins Exil', library: 'oben auf die Bibliothek', bottom: 'unter die Bibliothek', command: 'in die Kommandozone' };

/** Apply checked edits (editError first). Moves and life changes are real events: triggers and replacements see them. */
export function applyEdits(s, seat, edits) {
  const who = `${s.players[seat].name} (von Hand)`;
  for (const e of edits) {
    const o = s.objs[e.id], name = o && (['hand', 'library'].includes(o.zone) ? 'eine Karte' : ch(s, o).name);
    switch (e.op) {
      case 'move':
        log(s, `${who}: ${name} ${ZONE_WORD[e.to]}`);
        // shortcut: a permanent put onto the battlefield by hand is controlled by the acting player (the usual "under your control")
        move(s, e.id, e.to === 'bottom' ? 'library' : e.to, { pos: e.to === 'bottom' ? 'bottom' : 'top', ctrl: seat });
        break;
      case 'counter':
        if (e.n > 0) addCounters(s, e.id, e.counter, e.n);
        else o.counters = { ...o.counters, [e.counter]: Math.max(0, (o.counters?.[e.counter] || 0) + e.n) };
        log(s, `${who}: ${name} ${e.n > 0 ? '+' : ''}${e.n} ${e.counter}-Marke(n)`);
        break;
      case 'tap': o.tapped = e.tapped; log(s, `${who}: ${name} ${e.tapped ? 'getappt' : 'enttappt'}`); break;
      case 'pump':
        s.effects.push({ ts: s.ts++, ids: [e.id], mod: { AddPower: e.p, AddToughness: e.t }, until: 'eot' });
        log(s, `${who}: ${name} ${e.p >= 0 ? '+' : ''}${e.p}/${e.t >= 0 ? '+' : ''}${e.t} bis Zugende`);
        break;
      case 'attach': attach(s, e.id, e.to); log(s, `${who}: ${name} angelegt`); break;
      case 'life': if (e.n > 0) gainLife(s, e.seat, e.n); else loseLife(s, e.seat, -e.n); log(s, `${who}: ${s.players[e.seat].name} ${e.n > 0 ? '+' : ''}${e.n} Leben`); break;
      case 'draw': draw(s, seat, e.n); log(s, `${who}: zieht ${e.n}`); break;
      case 'shuffle': shuffleLibrary(s, seat); log(s, `${who}: mischt`); break;
      case 'token': createToken(s, `@${e.script}`, seat); log(s, `${who}: Spielstein ${TOKENS[e.script]}`); break;
    }
  }
}

const NUM = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** Library cards the text lets the player see: all for "search your library", the top N for "top card"/"top N cards", else none (Commander Spock). */
export function libraryShown(s, seat, text) {
  const lib = s.players[seat].library;
  if (/search/i.test(text)) return [...lib];
  const m = text.match(/top (\w+ )?cards? of (?:your|their|his or her) library/i);
  return m ? lib.slice(0, m[1] ? NUM[m[1].trim().toLowerCase()] ?? (+m[1] || 0) : 1) : []; // shortcut: "top X cards" shows none, the player counts by hand
}

/**
 * Ask the controller to do part of an effect by hand. p: the ability node (its description is shown), why: what the
 * engine is missing, auto: the engine can try it itself (best effort; bots and dummies take that).
 * Returns true if the engine should run the node itself.
 */
export function manual(s, sa, p, why = [], auto = false) {
  const d = def(sa.def), face = d?.faces[sa.faceIndex ?? 0], seat = sa.ctrl;
  const text = String(p?.SpellDescription || p?.StackDescription || face?.text || '').replace(/CARDNAME|NICKNAME/g, d?.name ?? '');
  for (let i = 0; i < 100; i++) { // each answer is one batch of edits; 100 batches end it
    const v = ask(s, { seat, kind: 'manual', prompt: `${d?.name ?? '?'}: von Hand ausführen`, text, why, auto, src: sa.src ?? null,
      reveal: libraryShown(s, seat, text), default: auto ? 'auto' : true,
      validate: v => (v === true || (auto && v === 'auto') ? null : editError(s, seat, v)) });
    if (v === 'auto') return true;
    if (v === true) return false;
    applyEdits(s, seat, v);
  }
  return false;
}
