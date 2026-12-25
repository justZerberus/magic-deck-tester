// Primitive game actions used by rules and card effects (701 keyword actions, 120 damage, 119 life).
import { ch, hasKw, is, newObj, log, thisTurn } from './state.js';
import { move, obj, entryCounters, hooks as zoneHooks, removeFromCombat, vanish } from './zones.js';
import { ask } from './ask.js';
import { def } from './db.js';
import { shuffle as rngShuffle } from './rng.js';
import { readOnly, cantPrevent, activeStatics } from './statics.js';
import { valid } from './forge/eval.js';

const P = seat => `p${seat}`;
export const isPlayerRef = r => typeof r === 'string' && r[0] === 'p';
export const seatOf = r => +r.slice(1);
export { P as playerRef };

/** stepDraw: the draw of the draw step (504.1); its first card is "the first one they draw in their draw step". */
/** 121.2: seat draws n cards; returns the ids of the cards drawn. */
export function draw(s, seat, n = 1, stepDraw = false) {
  const p = s.players[seat], out = [];
  if (n > 0 && zoneHooks.drawingCards?.(s, seat, n)) return out; // 614.1: "would draw two or more cards" (Alms Collector), "one or more" (Quantum Riddler)
  for (let i = 0; i < n; i++) {
    if (zoneHooks.cantDraw?.(s, seat)) continue; // 121.3
    const firstExtra = !(stepDraw && i === 0) && p.extraDrawTurn !== s.turn.n; // "the first time you would draw a card each turn except the first card … during your draw step" (Reed Richards)
    if (!(stepDraw && i === 0)) p.extraDrawTurn = s.turn.n;
    if (zoneHooks.drawing?.(s, seat, stepDraw && i === 0, firstExtra)) continue; // 614.1: "if you would draw a card, … instead"; dredge (702.52a)
    if (!p.library.length) { p.drewEmpty = true; continue; } // 704.5b
    const bottom = activeStatics(s, 'DrawFromBottom').some(({ st, sa }) => !st.ValidPlayer || valid(s, P(seat), st.ValidPlayer, sa)); // "you draw cards from the bottom of your library" (River Song)
    const c = move(s, bottom ? p.library.at(-1) : p.library[0], 'hand');
    if (c) { c.drawnTurn = s.turn.n; out.push(c.id); s.events.push({ type: 'Drawn', card: c.id, player: seat, number: (p.drawn = (p.drawn || 0) + 1), firstInStep: stepDraw && i === 0 }); }
  }
  return out;
}

export function shuffleLibrary(s, seat, by = null) { rngShuffle(s, s.players[seat].library); s.events?.push({ type: 'Shuffled', player: seat, by }); } // by: the controller of the spell or ability that made them shuffle

/** 119.7–119.8: "your life total can't change", "… can't gain/lose life" (statics.js). */
const lifeLocked = (s, seat, dir) => !!zoneHooks.lifeLocked?.(s, seat, dir);

/** source: what causes the gain (an effect's source, a lifelink source), when known. */
export function gainLife(s, seat, n, source = null) {
  if (n <= 0 || s.players[seat].lost || lifeLocked(s, seat, 'gain')) return 0;
  n = zoneHooks.lifeChanging?.(s, seat, n, 'GainLife', { src: source }) ?? n; // 614.1: "you gain twice that much life instead"
  if (n <= 0) return 0;
  s.players[seat].life += n;
  const first = !s.players[seat].gained; // "for the first time each turn"
  s.players[seat].gained = (s.players[seat].gained || 0) + n;
  s.events.push({ type: 'LifeGained', player: seat, amount: n, first, source, spell: source != null && s.objs[source]?.zone === 'stack' }); // spell: "a … spell causes you to gain life" (Firesong and Sunspeaker)
  log(s, `${s.players[seat].name} erhält ${n} Leben`);
  return n;
}

export function loseLife(s, seat, n) {
  if (n <= 0 || s.players[seat].lost || lifeLocked(s, seat, 'lose')) return 0;
  n = zoneHooks.lifeChanging?.(s, seat, n, 'LifeReduced') ?? n; // 614.1: "they lose twice that much life instead"
  if (n <= 0) return 0;
  s.players[seat].life -= n;
  s.players[seat].lostLife = (s.players[seat].lostLife || 0) + n;
  s.events.push({ type: 'LifeLost', player: seat, amount: n, first: s.players[seat].lostLife === n });
  log(s, `${s.players[seat].name} verliert ${n} Leben`);
  speedUp(s, seat);
  return n;
}

/** 120.3: damage from source (object id or LKI) to a player or permanent. combat: combat damage (510). Returns the damage dealt. */
export const dealDamage = (s, src, target, n, combat = false) => dealDamages(s, [{ src, target, n, combat }])[0];

/**
 * 120.3, 510.2: several damage events dealt at the same time ([{src, target, n, combat}]). Each first passes protection
 * (702.16e) and the replacement and prevention effects (614, 615; replace.js), then all are dealt; lifelink gains
 * come after (702.15b). Returns the damage dealt per event.
 */
/** 615: this much of the damage event is prevented (counted for "whenever damage … is prevented"). */
export const prevent = (d, k = d.n) => { d.prevented = (d.prevented || 0) + k; d.n -= k; };
/** Why this damage event is prevented before replacement effects: 'shield', another reason (true), or null. Reads only. */
function preventedHow(s, d, t) {
  if (cantPrevent(s, d)) return null; // 615.12: "damage can't be prevented"
  const on = t?.zone === 'battlefield', tc = on && ch(s, t), sc = sourceChars(s, d.src);
  if (on && protectedFrom(s, tc, sc)) return true; // 702.16e: damage is prevented
  if (on && (hasKw(tc, 'Prevent all damage that would be dealt to CARDNAME.') || (d.combat && hasKw(tc, 'Prevent all combat damage that would be dealt to CARDNAME.')))) return true; // 615
  if (!t && zoneHooks.playerProtected?.(s, seatOf(d.target), d.src)) return true; // a player with protection
  if (on && t.counters?.SHIELD > 0) return 'shield'; // 122.1c
  const FOG = 'Prevent all combat damage that would be dealt to and dealt by CARDNAME.', ALL = 'Prevent all damage that would be dealt to and dealt by CARDNAME.'; // Fog Bank
  if (d.combat && (hasKw(sc, FOG) || (on && hasKw(tc, FOG)))) return true;
  if (hasKw(sc, ALL) || (on && hasKw(tc, ALL))) return true;
  return hasKw(sc, 'Prevent all damage that would be dealt by CARDNAME.') || (d.combat && hasKw(sc, 'Prevent all combat damage that would be dealt by CARDNAME.')) || null; // 615: granted to a source (Chain of Silence, Temporal Isolation)
}
export function dealDamages(s, list) {
  const ds = list.map(x => ({ ...x, dealt: 0 })), lifelink = new Map(), shielded = new Set();
  for (const d of ds) {
    if (!(d.n > 0) || !obj(s, d.src)) { d.n = 0; continue; }
    const t = isPlayerRef(d.target) ? null : s.objs[d.target];
    if (!t && !isPlayerRef(d.target)) { d.n = 0; continue; } // the object is gone: no damage (and not a player)
    const how = shielded.has(t?.id) ? (cantPrevent(s, d) ? null : 'shield') : readOnly(s, () => preventedHow(s, d, t)); // only reads: statics and characteristics once per event (big boards)
    if (how === 'shield') { // 122.1c: prevent that damage, remove a shield counter (once for damage dealt at the same time)
      if (!shielded.has(t.id)) { shielded.add(t.id); removeCounters(s, t.id, 'SHIELD', 1); log(s, `${ch(s, t).name}: Schildmarke verhindert den Schaden`); }
      prevent(d); continue;
    }
    if (how) { prevent(d); continue; }
    const absorb = t?.zone === 'battlefield' && !cantPrevent(s, d) ? readOnly(s, () => ch(s, t).keywords.filter(k => /^Absorb:\d+$/.test(k)).reduce((a, k) => a + +k.slice(7), 0)) : 0; // 702.64: prevent N of the damage from each source; shortcut: before the other prevention effects, not in the order the player chooses (616.1)
    if (absorb) { prevent(d, Math.min(absorb, d.n)); if (!d.n) continue; }
    zoneHooks.damage?.(s, d); // may change amount and target (redirection), or replace the event (d.n = 0)
    if (d.split) { ds.push(...d.split.map(x => ({ ...x, dealt: 0 }))); delete d.split; } // part of it redirected (ReplaceSplitDamage): dealt at the same time, checked like the rest
  }
  for (const t of new Set(ds.filter(d => d.prevented > 0).map(d => d.target))) // "whenever damage that would be dealt to you is prevented" (Selfless Squire)
    s.events.push({ type: 'DamagePrevented', target: t, amount: ds.filter(d => d.target === t).reduce((a, d) => a + (d.prevented || 0), 0), sources: ds.filter(d => d.target === t && d.prevented > 0).map(d => d.src) });
  const before = new Map(); // 120.10: lethal damage, loyalty and defense before the damage, for "is dealt excess damage"
  const lifelinked = readOnly(s, () => {
    for (const d of ds) if (d.n > 0 && !isPlayerRef(d.target) && s.objs[d.target] && !before.has(d.target)) {
      const o = s.objs[d.target], c = ch(s, o);
      before.set(d.target, [is(c, 'Creature') ? Math.max(0, c.t - (o.damage || 0)) : null, is(c, 'Planeswalker') ? o.counters?.LOYALTY || 0 : null, is(c, 'Battle') ? o.counters?.DEFENSE || 0 : null]);
    }
    return new Set(ds.filter(d => d.n > 0 && hasKw(sourceChars(s, d.src), 'Lifelink')).map(d => d.src)); // as the damage is dealt (simultaneous)
  });
  for (const d of ds) {
    if (!(d.n > 0)) continue;
    d.dealt = dealOne(s, d);
    if (d.dealt && lifelinked.has(d.src)) { const k = `${obj(s, d.src).ctrl}:${d.src}`; lifelink.set(k, (lifelink.get(k) || 0) + d.dealt); } // 119.9: one life gain event per source
  }
  for (const [k, n] of lifelink) { const [seat, src] = k.split(':').map(Number); gainLife(s, seat, n, src); } // 702.15b
  const done = ds.filter(d => d.dealt > 0).map(d => ({ source: d.src, target: d.target, amount: d.dealt, combat: !!d.combat }));
  if (s.turn) (thisTurn(s).damage ||= []).push(...done.map(d => [d.source, d.target, d.combat, d.amount])); // "was dealt damage this turn", "damaged by"
  for (const d of done) if (d.amount > 0 && s.objs[d.source]) { const so = s.objs[d.source]; so.dealtDamage = true; if (d.combat) so.dealtCombat = true; if (!(so.dealtTo ||= []).includes(String(d.target))) so.dealtTo.push(String(d.target)); } // "hasn't dealt damage yet" (Karakyk Guardian); "it has dealt damage to this game" (The Fallen; a new object forgets, 400.7)
  for (const d of done) if (d.combat && d.amount > 0 && isPlayerRef(d.target)) s.players[seatOf(d.target)].combatHit = true; // "since your last turn" (Invasion of Fiora); cleared as their turn ends
  for (const t of new Set(done.map(d => d.target))) s.events.push({ type: 'DamageBatch', deals: done.filter(d => d.target === t) }); // "is dealt damage by one or more sources"
  for (const src of new Set(done.map(d => d.source))) s.events.push({ type: 'DamageDealtBatch', deals: done.filter(d => d.source === src) }); // "deals damage to one or more …"
  if (done.length) s.events.push({ type: 'DamageAll', deals: done }); // "whenever one or more … deal damage to one or more …"
  const excess = [];
  readOnly(s, () => { for (const [t, [left, loyalty, defense]] of before) { // 120.10: the greatest excess over the permanent's types; deathtouch makes 1 lethal (702.2b)
    const deals = done.filter(d => d.target === t), n = deals.reduce((a, d) => a + d.amount, 0);
    const lethal = left != null && deals.some(d => hasKw(sourceChars(s, d.source), 'Deathtouch')) ? Math.min(1, left) : left;
    const ex = Math.max(...[lethal, loyalty, defense].filter(x => x != null).map(x => n - x));
    if (n > 0 && ex > 0) excess.push({ type: 'ExcessDamage', target: t, amount: ex, combat: deals.some(d => d.combat), sources: deals.map(d => d.source) });
  } });
  s.events.push(...excess);
  for (const e of excess) { const x = (thisTurn(s).excess ||= {}); x[e.target] = (x[e.target] || 0) + e.amount; } // "was dealt excess damage this turn" (Overclocked Electromancer)
  if (excess.length) s.events.push({ type: 'ExcessDamageAll', excess }); // "whenever one or more creatures … are dealt excess damage" (Magmatic Galleon)
  return ds.map(d => d.dealt);
}

const sourceChars = (s, id) => (s.objs[id] ? { ...ch(s, s.objs[id]), ctrl: s.objs[id].ctrl } : obj(s, id));

/** 702.179d: an opponent of the active player lost life; once each turn their speed goes up (to 4). shortcut: at once, not as a triggered ability */
function speedUp(s, seat) {
  const ap = s.turn && s.players[s.turn.active];
  if (ap && seat !== ap.seat && ap.speed >= 1 && ap.speed < 4 && !thisTurn(s).speedUp) { ap.speed++; thisTurn(s).speedUp = true; log(s, `${ap.name}: Geschwindigkeit ${ap.speed}`); }
}

function dealOne(s, d) {
  const { src: srcId, target, n, combat } = d, src = obj(s, srcId);
  const [sc, infect, wither, tc] = readOnly(s, () => [sourceChars(s, srcId), isPlayerRef(target) && activeStatics(s, 'InfectDamage').some(({ st, sa }) => valid(s, target, st.ValidTarget || 'You', sa)),
    activeStatics(s, 'WitherDamage').length > 0, s.objs[target]?.zone === 'battlefield' && ch(s, s.objs[target])]); // only reads: once (big boards)
  if (isPlayerRef(target)) {
    const p = s.players[seatOf(target)];
    if (p.lost) return 0; // 800.4e
    if (hasKw(sc, 'Infect') || infect) addPoison(s, p.seat, n); // 120.3b, 702.90b; "as though its source had infect" (Phyrexian Unlife)
    else if (!lifeLocked(s, p.seat, 'lose')) { // 120.3a; dealt, but no life lost (119.7)
      const lost = zoneHooks.lifeChanging?.(s, p.seat, n, 'LifeReduced', { damage: true, src: srcId }) ?? n;
      if (lost > 0) { p.life -= lost; p.lostLife = (p.lostLife || 0) + lost; s.events.push({ type: 'LifeLost', player: p.seat, amount: lost, first: p.lostLife === lost }); speedUp(s, p.seat); }
    }
    if (combat) addPoison(s, p.seat, sc.keywords.filter(k => k.startsWith('Toxic:')).reduce((a, k) => a + +k.slice(6), 0)); // 702.164c
    const cc = combat && commanderCard(s, src);
    if (cc) p.cmdDamage[cc] = (p.cmdDamage[cc] || 0) + n; // 903.10a
    log(s, `${sc.name} fügt ${p.name} ${n} Schaden zu`);
  } else {
    const t = s.objs[target];
    if (!t || t.zone !== 'battlefield') return 0;
    if (is(tc, 'Creature')) { // 120.3d–e, 702.90c infect / 702.80c wither: -1/-1 counters instead
      if (hasKw(sc, 'Infect') || hasKw(sc, 'Wither') || wither) addCounters(s, t.id, 'M1M1', n); else t.damage = (t.damage || 0) + n; // Everlasting Torment: "as though its source had wither"
      if (hasKw(sc, 'Deathtouch')) t.deathtouched = true; // 704.5h
    }
    if (is(tc, 'Planeswalker')) removeCounters(s, t.id, 'LOYALTY', zoneHooks.removingCounters ? zoneHooks.removingCounters(s, t.id, 'LOYALTY', n, { damage: true }) : n); // 120.3c: removed, so "whenever loyalty counters are removed" sees it (Chandra, Fire Artisan)
    if (is(tc, 'Battle')) removeCounters(s, t.id, 'DEFENSE', n); // 120.3h
    log(s, `${sc.name} fügt ${tc.name} ${n} Schaden zu`);
  }
  s.events.push({ type: 'DamageDone', source: srcId, target, amount: n, combat });
  return n;
}

/** 702.16: protection from a quality of the source ("Protection from red", Forge "Protection:Artifact", "Protection:Card.MultiColor"). */
export function protectedFrom(s, tc, sc) {
  const COLOR = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
  const has = w => [...(sc.types || []), ...(sc.subtypes || []), ...(sc.supertypes || [])].includes(w);
  for (const k of tc.keywords) {
    let m = k.match(/^Protection from (.+)$/i);
    if (m) {
      const q = m[1].toLowerCase();
      if (q === 'everything') return true;
      if (q === 'all colors' || q === 'each color') { if (sc.colors?.length) return true; continue; }
      if (q === 'colorless') { if (!sc.colors?.length) return true; continue; }
      if (COLOR[q] && sc.colors?.includes(COLOR[q])) return true;
      if (has(q[0].toUpperCase() + q.slice(1).replace(/s$/, ''))) return true;
      continue;
    }
    m = k.match(/^Protection:([^:]+)/);
    if (!m) continue;
    for (const alt of m[1].split(',')) {
      const pl = alt.match(/^Player\.p(\d+)$/); // 702.16k "protection from [a player]": what that player controls; shortcut: not what they own and nobody else controls
      if (pl) { if (sc.ctrl != null && sc.ctrl === +pl[1]) return true; continue; }
      const opp = alt.match(/^Player\.OpponentOf p(\d+)$/); // "protection from each of your opponents" (Courageous Resolve)
      if (opp) { if (sc.ctrl != null && sc.ctrl !== +opp[1]) return true; continue; }
      const [head, ...props] = alt.split(/[.+]/);
      if (!['Card', 'Spell', 'Permanent'].includes(head) && !has(head)) continue;
      const ok = props.every(p => (/^cmcEQ\d+$/.test(p) ? (sc.cmc ?? 0) === +p.slice(5) : p === 'MultiColor' ? sc.colors?.length > 1 : p === 'MonoColor' ? sc.colors?.length === 1
        : p === 'nonColorless' ? sc.colors?.length > 0 : COLOR[p.toLowerCase()] ? sc.colors?.includes(COLOR[p.toLowerCase()]) : false));
      if (ok) return true;
    }
  }
  return false;
}

/** 702.11: hexproof, or "hexproof from [quality]" (702.11d), against a source with characteristics sc. */
export function hexproofFrom(s, tc, sc) {
  for (let k of tc.keywords) {
    if (k.startsWith('HIDDEN ')) k = k.slice(7);
    if (k === 'Hexproof') return true;
    const q = k.match(/^Hexproof:([^:]+)/)?.[1];
    if (!q) continue;
    if (/^(?:White|Blue|Black|Red|Green)$/.test(q) ? protectedFrom(s, { keywords: [`Protection:Card.${q}`] }, sc)
      : /^(?:Artifact|Enchantment|Planeswalker|Instant|Sorcery|Creature|Card\..+)$/.test(q) ? protectedFrom(s, { keywords: [`Protection:${q}`] }, sc)
      : true) return true; // shortcut: other qualities (triggered/activated abilities, its own colors) count as full hexproof, until a card needs them
  }
  return false;
}

/** 701.26a: tap / untap a permanent; only a change counts ("becomes tapped" triggers). */
export function tap(s, id, attacker = false) { const o = s.objs[id]; if (!o || o.tapped) return; o.tapped = true; s.events.push({ type: 'Taps', card: id, player: o.ctrl, by: s.actor ?? o.ctrl, ...(attacker && { attacker }) }); } // shortcut: tapped as a cost counts as tapped by its controller, upgrade when a cost-tapper trigger needs it // attacker: tapped as it is declared (508.1f)
export function untap(s, id) { const o = s.objs[id]; if (!o || !o.tapped) return; if (o.counters?.STUN > 0) { removeCounters(s, id, 'STUN', 1); return; } /* 122.1d: instead remove a stun counter */ o.tapped = false; s.events.push({ type: 'Untaps', card: id, step: s.turn?.step }); } // step: "during your untap step" (The Millennium Calendar)

/** 701.19a: regenerate: remove all damage, tap it, remove it from combat. */
export function regenerate(s, id, shield) {
  const o = s.objs[id];
  o.damage = 0; tap(s, id); delete o.deathtouched;
  removeFromCombat(s, id);
  log(s, `${ch(s, o).name} wird regeneriert`);
  s.events.push({ type: 'Regenerated', card: id, ...(shield != null && { shield }) });
  const r = (thisTurn(s).regenerated ||= {}); r[id] = (r[id] || 0) + 1;
}

/** 701.8: destroy (indestructible 702.12b; regeneration with M4). Returns the new object (graveyard) or null. */
export function destroy(s, id, noRegen = false, causer = null) { // causer: seat whose spell or ability destroys it (none for state-based actions)
  const o = s.objs[id];
  if (!o || o.zone !== 'battlefield') return null;
  if (hasKw(ch(s, o), 'Indestructible')) return null;
  if (causer != null && o.counters?.SHIELD > 0) { removeCounters(s, id, 'SHIELD', 1); log(s, `${ch(s, o).name}: Schildmarke statt zerstört`); return null; } // 122.1c: destroyed by an effect (not 704.5g); shortcut: before regeneration and umbra armor, not by the controller's choice (616.1)
  const umbra = s.battlefield.find(a => s.objs[a].attachedTo === id && hasKw(ch(s, s.objs[a]), 'Umbra armor')); // shortcut: with several replacements the first applies (616.1 lets the controller choose)
  if (umbra != null) { o.damage = 0; delete o.deathtouched; destroy(s, umbra); return null; } // 702.89a
  const cantRegen = () => activeStatics(s, 'CantRegenerate').some(({ st, sa }) => { try { return valid(s, id, st.ValidCard, sa); } catch { return false; } }); // "it can't be regenerated this turn" (Carbonize)
  if (zoneHooks.destroying?.(s, id, noRegen || cantRegen())) return null; // 614.1: "if it would be destroyed, instead …" (Dr. McCoy; Regeneration$: "regenerate it", Mossbridge Troll); shortcut: before regeneration shields
  if (o.regen > 0 && !noRegen && !cantRegen()) { o.regen--; regenerate(s, id, o.regenTags?.length ? o.regenTags.shift() : undefined); return null; } // shield: the one with a RegenerationAbility (destroy.js)
  const n = move(s, id, 'graveyard');
  s.events.push({ type: 'Destroyed', id: n?.id, old: id, ...(causer != null && { causer }) });
  return n;
}

/** 701.21: sacrifice (only your own permanents; ignores indestructible). */
export const canSacrifice = (s, id) => !zoneHooks.cantSacrifice?.(s, id);
export function sacrifice(s, id) {
  const o = s.objs[id];
  if (!o || o.zone !== 'battlefield' || !canSacrifice(s, id)) return null;
  const n = move(s, id, 'graveyard');
  if (n && o.ctrl !== o.owner) n.sacrificedBy = o.ctrl; // 608.2h: "its controller" is who sacrificed it (Bronze Bombshell), not its owner
  s.events.push({ type: 'Sacrificed', id: n?.id, old: id, player: o.ctrl });
  (thisTurn(s).sacrificed ||= []).push([o.ctrl, id]);
  return n;
}

/** 726.2, 727.2: the holder's inherent triggered abilities, on an effect in the command zone that moves with the designation. */
function designation(s, seat, k) {
  for (const id of s.command.filter(id => s.objs[id].def === k)) { s.command.splice(s.command.indexOf(id), 1); delete s.objs[id]; }
  const o = newObj(s, { card: null, def: k, face: 0, owner: seat, ctrl: seat, zone: 'command', effect: true, until: null, statics: [], replacements: [], triggers: def(k).faces[0].triggers });
  s.command.push(o.id);
}
/** 726.1, 726.3: the monarch is a designation; only one player has it. */
export function becomeMonarch(s, seat) {
  if (seat == null || s.players[seat].monarch) return;
  if (activeStatics(s, 'CantBecomeMonarch').some(({ st, sa }) => valid(s, P(seat), st.ValidPlayer, sa))) return; // "you can't become the monarch this turn" (Jared Carthalion)
  for (const p of s.players) p.monarch = false;
  s.players[seat].monarch = true;
  designation(s, seat, '@monarch');
  log(s, `${s.players[seat].name} wird Monarch`);
  s.events.push({ type: 'BecomeMonarch', player: seat });
}

// --- Dungeons (309, 701.49) and the initiative (727) ----------------------------------------------------------------
const DUNGEONS = ['@lost_mine_of_phandelver', '@dungeon_of_the_mad_mage', '@tomb_of_annihilation']; // Undercity only by "venture into Undercity" (701.49d)
const roomParam = (key, room, k) => def(key).faces[0].svars[room]?.match(new RegExp(`\\b${k}\\$ ([^|]+)`))?.[1].trim();
const nextRooms = (key, room) => roomParam(key, room, 'NextRoom')?.split(',').map(x => x.trim()) || [];
/** 309.7: the dungeon leaves the game; the player completed it. */
export function completeDungeon(s, seat) {
  const p = s.players[seat], d = s.objs[p.dungeon];
  delete p.dungeon;
  if (!d) return;
  (p.completed ||= []).push(d.def);
  log(s, `${p.name} schließt ${def(d.def).faces[0].name} ab`);
  vanish(s, d.id);
  s.events.push({ type: 'DungeonCompleted', player: seat });
}
/** 309.6 (SBA): the venture marker is on the bottommost room and that room's ability has left the stack. */
export const dungeonDone = (s, seat) => { const d = s.objs[s.players[seat].dungeon]; return !!d && !nextRooms(d.def, d.room).length && !s.stack.some(id => s.objs[id].src === d.id) && !s.pending.some(x => x.src === d.id); };
/** 701.49: move the venture marker (a new dungeon if there is none; 701.49c: complete it from the bottommost room); the room ability triggers (309.4c). */
export function venture(s, seat, undercity = false) {
  const p = s.players[seat];
  if (p.lost) return;
  let d = s.objs[p.dungeon], room;
  if (d && !nextRooms(d.def, d.room).length) { completeDungeon(s, seat); d = null; }
  if (!d) {
    const opts = undercity ? ['@undercity'] : DUNGEONS;
    const [i] = opts.length > 1 ? ask(s, { seat, kind: 'mode', prompt: 'In welchen Dungeon?', options: opts.map((k, i) => ({ i, label: def(k).faces[0].name })), min: 1, max: 1, default: [0] }) : [0];
    d = newObj(s, { card: null, def: opts[i], owner: seat, ctrl: seat, zone: 'command', face: 0, dungeon: true });
    s.command.push(d.id);
    p.dungeon = d.id;
    room = def(d.def).faces[0].keywords.find(k => k.startsWith('Dungeon:')).slice(8).split(',')[0]; // 309.4a: the topmost room
  } else {
    const next = nextRooms(d.def, d.room);
    const [i] = next.length > 1 ? ask(s, { seat, kind: 'mode', prompt: 'In welchen Raum?', options: next.map((r, i) => ({ i, label: `${roomParam(d.def, r, 'RoomName')}: ${roomParam(d.def, r, 'SpellDescription')}` })), min: 1, max: 1, default: [0] }) : [0];
    room = next[i];
  }
  Object.assign(d, { room, roomName: roomParam(d.def, room, 'RoomName') });
  log(s, `${p.name} betritt ${d.roomName} (${def(d.def).faces[0].name})`);
  const extra = activeStatics(s, 'Panharmonicon').filter(({ st, sa }) => st.ValidMode === 'RoomEntered' && valid(s, d.id, st.ValidCard || 'Card', sa)).length; // "room abilities trigger an additional time" (Hama Pashar)
  for (let i = 0; i <= extra; i++) s.pending.push({ src: d.id, ctrl: seat, def: d.def, face: 0, key: 'room', exec: room, desc: `${d.roomName} – ${roomParam(d.def, room, 'SpellDescription')}` });
  (thisTurn(s).ventured ||= []).push(seat);
}
/** 727.1, 727.3: one player has the initiative. shortcut: the venture into Undercity (727.2) happens right away, not as a triggered ability. */
export function takeInitiative(s, seat) {
  if (seat == null || s.players[seat].lost) return;
  for (const p of s.players) p.initiative = false;
  s.players[seat].initiative = true;
  designation(s, seat, '@initiative'); // 727.5: taken again, it triggers again
  log(s, `${s.players[seat].name} übernimmt die Initiative`);
  s.events.push({ type: 'TakesInitiative', player: seat });
}

export function discard(s, id, byEffect = true) { // 701.9; byEffect: not the cleanup discard or a cost ("if an effect causes you to discard", Library of Leng)
  const o = s.objs[id];
  if (byEffect && zoneHooks.cantDiscard?.(s, o.owner)) return null; // shortcut: the cards are still chosen first, upgrade if a choice should be skipped
  s.discarding = { effect: byEffect, by: byEffect ? s.actor : null }; // by: who controls the spell or ability making them discard
  let n; const by = s.discarding.by;
  try { n = move(s, id, o.zone === 'hand' && hasKw(ch(s, o), 'Madness') ? 'exile' : 'graveyard'); } finally { delete s.discarding; } // 702.35a: discarded into exile; its trigger offers the cast
  if (n) { n.discarded = s.turn.n; s.players[o.owner].discards = (s.players[o.owner].discards || 0) + 1; s.events.push({ type: 'Discarded', id: n.id, player: o.owner, by }); } // mayhem: "if you discarded it this turn"
  return n;
}

export function mill(s, seat, n) {
  const out = [];
  if (n > 0) n = zoneHooks.replacingNumber?.(s, 'Mill', seat, n) ?? n; // 614.1 (The Water Crystal)
  for (let i = 0; i < n && s.players[seat].library.length; i++) out.push(move(s, s.players[seat].library[0], 'graveyard'));
  if (out.some(Boolean)) { s.events.push({ type: 'Milled', player: seat, cards: out.filter(Boolean).map(o => o.id) }); (thisTurn(s).milled ||= []).push(...out.filter(Boolean).map(o => o.id)); } // 701.17
  return out;
}

/** 729.1: the rad counter trigger. shortcut: done as the precombat main phase begins, not on the stack (no responses), until source-less triggers exist */
export function radiation(s, seat) {
  const c = s.players[seat].counters;
  if (!(c?.RAD > 0) || s.players[seat].lost) return;
  const n = mill(s, seat, c.RAD).filter(o => o && !ch(s, o).types.includes('Land')).length;
  if (activeStatics(s, 'GainLifeRadiation').some(({ st, sa }) => valid(s, `p${seat}`, st.ValidPlayer || 'You', sa))) gainLife(s, seat, n); // "you gain life rather than lose life from radiation" (Strong; 729.1a)
  else loseLife(s, seat, n);
  c.RAD -= n;
}

/** 111: create a token from a definition key ("@w_1_1_soldier") under `ctrl`. */
export function createToken(s, defKey, ctrl, opts = {}) {
  const o = makeToken(s, defKey, ctrl, opts);
  if (o) placeToken(s, o);
  return o;
}
/** The token as it would enter, replacement effects applied (614.12), not yet on the battlefield. */
function makeToken(s, defKey, ctrl, opts) {
  if (s.players[ctrl].lost) return null; // 800.4b
  const o = newObj(s, { card: null, def: defKey, owner: ctrl, ctrl, zone: 'battlefield', token: true, face: opts.face || 0,
    tapped: !!opts.tapped, since: s.turn.n, damage: 0, counters: {}, ...(opts.copyMod && { copyMod: opts.copyMod }), ...(opts.by && { by: opts.by }) }); // by: the card whose effect made a token copy (shown)
  o.counters = entryCounters(s, o);
  for (const [k, v] of Object.entries(opts.counters || {})) if (v > 0) o.counters[k] = (o.counters[k] || 0) + v; // "a token copy with N counters on it" (614.1c)
  zoneHooks.entering?.(s, o, null); // 614.12
  return o;
}
function placeToken(s, o) {
  s.battlefield.push(o.id);
  o.entered = [s.turn?.n, null]; // entered this turn from no zone, as zones.js records a move (Fuzz 176: Mirrormind Crown's "the first time each turn" saw no token and copied Guarded Heir 182 times)
  if (s.turn) (thisTurn(s).moved ||= []).push([o.id, null, 'battlefield']);
  s.events.push({ type: 'ChangesZone', id: o.id, old: null, origin: null, destination: 'battlefield' }, { type: 'TokenCreated', card: o.id });
}

/** 111.1, 701.7: create tokens, items [{def, face, copyMod, n}] under ctrl; token replacement effects (614.1, replace.js) may change the batch first. */
export function createTokens(s, items, ctrl, opts = {}) {
  const batch = { ctrl, items: items.map(x => ({ ...x })) };
  zoneHooks.creatingTokens?.(s, batch);
  const made = [];
  for (const it of batch.items) for (let i = 0; i < it.n; i++) { const t = makeToken(s, it.def, batch.ctrl, { ...opts, face: it.face, copyMod: it.copyMod }); if (t) made.push(t); }
  made.forEach(t => placeToken(s, t)); // all at once: each enters as seen without the others (Fuzz 179: 1024 Robots, each one re-reading a growing battlefield)
  return made.map(t => t.id);
}

/** 701.3: attach an Aura/Equipment to an object (moving it from where it was attached). */
/** "can be attached only to a creature with power 3 or greater" (Forge CantAttach): true if a static forbids attaching id to to. */
// shortcut: targets aren't filtered, so Equip can be activated at a creature it can't be attached to (it then does nothing, 701.3b); filter Attach targets when it matters
export const cantTransform = (s, id) => readOnly(s, () => activeStatics(s, 'CantTransform').some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa))); // Immerwolf
export const cantAttach = (s, id, to) => readOnly(s, () => activeStatics(s, 'CantAttach').some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa) && (!st.Target || valid(s, to, st.Target, sa))));
export function attach(s, id, to) {
  const o = s.objs[id];
  if (!o || o.attachedTo === to || cantAttach(s, id, to)) return; // 701.3b: it can't, so nothing happens
  if (o.attachedTo != null) s.events.push({ type: 'Unattached', attachment: id, object: o.attachedTo });
  zoneHooks.attaching?.(s, o, to);
  o.attachedTo = to;
  s.events.push({ type: 'Attached', attachment: id, object: to });
}

/** 122.6: put counters on an object; replacement effects (614.1, replace.js) may change how many. opts.cost: as a cost (not an "effect"). */
/** 122.1: take n counters of a kind off an object; one event per counter ("whenever a time counter is removed", 702.62b: "when the last is removed"). */
export function removeCounters(s, id, kind, n) {
  const o = s.objs[id];
  if (zoneHooks.cantRemoveCounter?.(s, id, kind)) return; // "stun counters can't be removed from …" (Fear of Sleep Paralysis)
  let k = 0;
  for (; k < n && o.counters?.[kind] > 0; k++) { o.counters[kind]--; s.events.push({ type: 'CounterRemoved', card: id, kind, amount: 1, left: o.counters[kind], by: s.actor ?? o.ctrl }); } // by: who removes it
  if (k) s.events.push({ type: 'CounterRemovedOnce', card: id, kind, amount: k, by: s.actor ?? o.ctrl }); // "whenever one or more … counters are removed"
  if (k && s.turn) (thisTurn(s).countersRemoved ||= []).push([id, kind, k]); // Count$CountersRemovedThisTurn
}

/** Poison counters (122.1f), through replacement and "can't get counters" effects (Solemnity). */
export function addPoison(s, seat, n) { if (n > 0) s.players[seat].poison += Math.max(0, zoneHooks.addingCounters?.(s, P(seat), 'POISON', n, {}) ?? n); }
export function addCounters(s, id, kind, n, opts = {}) {
  const o = s.objs[id];
  if (!o || n <= 0) return 0;
  n = zoneHooks.addingCounters?.(s, id, kind, n, opts) ?? n;
  if (n <= 0) return 0;
  o.counters ||= {};
  o.counters[kind] = (o.counters[kind] || 0) + n;
  s.events.push({ type: 'CounterAdded', card: id, kind, amount: n, total: o.counters[kind], by: s.actor ?? o.ctrl }); // by: the player putting them (the resolving object's controller)
  (thisTurn(s).counters ||= []).push([id, kind, n, s.actor ?? o.ctrl]); // Count$CountersAddedThisTurn
  return n;
}

/** 701.6: counter a spell or ability on the stack. */
export function counter(s, id, cause = null, to = 'graveyard', opts = {}) {
  const o = s.objs[id];
  if (!o || o.zone !== 'stack') return null;
  if (o.ability) { s.stack.splice(s.stack.indexOf(id), 1); delete s.objs[id]; return null; }
  if (o.noCounter || zoneHooks.uncounterable?.(s, o, cause)) { log(s, `${ch(s, o).name} kann nicht neutralisiert werden`); return null; } // 101.2
  if (zoneHooks.countering?.(s, o, cause)) return null; // 614.1: "if … would counter a spell, instead …" (Guile)
  const n = move(s, id, to, opts);
  s.events.push({ type: 'Countered', id: n?.id, old: id, cause });
  return n;
}

/** The commander card an object represents; 903.3c: a merged permanent with a commander component is that commander. */
export const commanderCard = (s, o) => [o, ...(o.merged || [])].find(x => x.card && s.cards[x.card]?.commander)?.card ?? null;

// --- day and night (732, 702.145) --------------------------------------------------------------------------------
/** 732.1: it becomes day or night ("Switch": the other one). */
export function setDayTime(s, v) {
  if (v === 'Switch') v = s.dayNight === 'day' ? 'night' : s.dayNight === 'night' ? 'day' : null;
  if (!v || v === s.dayNight) return;
  const changed = s.dayNight != null; // 732.1a: "day becomes night"
  s.dayNight = v;
  log(s, v === 'day' ? 'Es wird Tag.' : 'Es wird Nacht.');
  if (changed) s.events.push({ type: 'DayTimeChanges' });
}
/** 702.145c–g: daybound/nightbound permanents set day or night and transform with it, immediately (not a state-based action). */
export function dayNight(s) {
  const [day, night] = readOnly(s, () => ['Daybound', 'Nightbound'].map(k => s.battlefield.filter(id => ch(s, s.objs[id]).keywords.includes(k)))); // once per check: ch() outside readOnly recomputes every static
  if (s.dayNight == null) { if (day.length) setDayTime(s, 'day'); else if (night.length) setDayTime(s, 'night'); } // 702.145d, g
  const flip = (s.dayNight === 'night' ? day.filter(id => !s.objs[id].face) : s.dayNight === 'day' ? night.filter(id => s.objs[id].face === 1) : []).filter(id => !cantTransform(s, id));
  for (const id of flip) { s.objs[id].face = s.objs[id].face ? 0 : 1; zoneHooks.transformed?.(s, s.objs[id]); s.events.push({ type: 'Transformed', card: id }); }
  return flip.length > 0;
}
