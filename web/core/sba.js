// State-based actions (704) and leaving the game (800.4a, 104.3).
import { ch, is, hasKw, living, log, nextSeat, opponents } from './state.js';
import { move, vanish, hooks, snapshot } from './zones.js';
import { destroy, sacrifice, becomeMonarch, takeInitiative, dungeonDone, completeDungeon, cantAttach } from './ops.js';
import { ask } from './ask.js';
import { def } from './db.js';
import { valid } from './forge/eval.js';
import { readOnly, activeStatics } from './statics.js';

/** 303.4d: an Aura's "enchant" keyword says what it can be attached to. */
// "enchant creature put onto the battlefield with this" (Enchant:Creature.IsRemembered): the one it was attached to by that ability
// shortcut: that is whatever it is attached to, upgrade if an effect can move such an Aura to another creature
export const enchantable = (s, o, c) => { const k = c.keywords.find(x => x.startsWith('Enchant:')); return !k || valid(s, o.attachedTo, k.split(':')[1], { src: o.id, ctrl: o.ctrl, svars: {}, remembered: [o.attachedTo] }); };

/** Perform all applicable state-based actions once, simultaneously (704.3). Returns true if any was performed. */
export function sba(s) {
  const lose = [], toGrave = [], toDestroy = [], vanishIds = [], toSac = [], unbestow = [], protect = [];
  for (const p of s.players) {
    if (p.lost) continue;
    if (p.life <= 0) lose.push([p.seat, 'hat 0 oder weniger Leben', 'LifeReachedZero']); // 704.5a; shortcut: one reason per check, a player with 0 life who also drew from an empty library is judged by the life only
    else if (p.drewEmpty && !p.dummy) lose.push([p.seat, 'musste aus leerer Bibliothek ziehen', 'Milled']); // 704.5b
    else if (p.poison >= 10) lose.push([p.seat, 'hat 10 Giftmarken']); // 704.5c
    else if (Object.values(p.cmdDamage).some(n => n >= 21)) lose.push([p.seat, 'hat 21 Kampfschaden von einem Commander']); // 704.6c, 903.10a
  }
  for (const o of Object.values(s.objs)) {
    if (o.token && o.zone !== 'battlefield' && o.zone !== 'phased') vanishIds.push(o.id); // 704.5d; 702.26d: phased-out tokens still exist
    if (o.copy && o.zone !== 'stack' && !(o.prepareOf != null && s.objs[o.prepareOf]?.prepared === o.id)) vanishIds.push(o.id); // 704.5e; 723.3c: a prepare copy stays while prepared
  }
  const unpair = [];
  const legends = new Map(), ascend = new Set();
  let annihilated = false, engines = [], storied = [];
  readOnly(s, () => { const noLegend = activeStatics(s, 'IgnoreLegendRule'), keepPw = activeStatics(s, 'IgnorePlaneswalkerZeroLoyaltyRule'); for (const id of s.battlefield) {
    const o = s.objs[id], c = ch(s, o);
    if (c.keywords.includes('Ascend')) ascend.add(o.ctrl); // 702.131c
    if (is(c, 'Creature')) {
      if (c.t <= 0) { toGrave.push(id); continue; } // 704.5f
      if (!hasKw(c, 'Indestructible') && o.damage > 0 && (o.damage >= (c.lethalByPower ? c.p : c.t) || o.deathtouched)) { toDestroy.push(id); continue; } // 704.5g, 704.5h (702.12b); Zilortha: by power
    }
    if (is(c, 'Planeswalker') && (o.counters?.LOYALTY || 0) <= 0 && !keepPw.some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa))) { toGrave.push(id); continue; } // 704.5i; "aren't put into their owners' graveyards for having 0 loyalty" (Sanctum Lurker)
    if (is(c, 'Battle') && (o.counters?.DEFENSE || 0) <= 0 && o.counters?.DEFENSE != null) { toGrave.push(id); continue; } // 704.5w
    if (is(c, 'Battle') && !Object.values(s.combat?.attackers || {}).some(a => a.target === id)) { // 310.11: a protector it may have (310.12a: a Siege's is an opponent)
      const ok = c.subtypes.includes('Siege') ? opponents(s, o.ctrl) : [o.ctrl];
      if (!ok.includes(o.protector)) { if (ok.length) protect.push([id, ok]); else { toGrave.push(id); continue; } }
    }
    const gone = t => t == null || (typeof t === 'string' ? s.players[+t.slice(1)]?.lost !== false : !s.objs[t]);
    if (c.subtypes.includes('Aura') && (gone(o.attachedTo) || !enchantable(s, o, c) || cantAttach(s, id, o.attachedTo))) { (o.bestowed ? unbestow : toGrave).push(id); continue; } // 704.5m; 702.103f: a bestowed Aura stays as a creature
    if (o.attachedTo != null && (is(c, 'Creature') || is(c, 'Battle') || !['Aura', 'Equipment', 'Fortification'].some(t => c.subtypes.includes(t)))) o.attachedTo = null; // 704.5p: a Licid that's a creature again
    else if ((c.subtypes.includes('Equipment')) && o.attachedTo != null && (!s.objs[o.attachedTo] || !is(ch(s, s.objs[o.attachedTo]), 'Creature') || cantAttach(s, id, o.attachedTo))) o.attachedTo = null; // 704.5n
    else if (c.subtypes.includes('Fortification') && o.attachedTo != null && (!s.objs[o.attachedTo] || !is(ch(s, s.objs[o.attachedTo]), 'Land'))) o.attachedTo = null; // 704.5n
    if (c.supertypes.includes('Legendary') && !noLegend.some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa))) { const k = `${o.ctrl}|${c.name}`; legends.set(k, [...(legends.get(k) || []), id]); }
    const pw = o.pairedWith != null && s.objs[o.pairedWith]; // 702.95e: unpaired once either leaves, stops being a creature or changes controller
    if (o.pairedWith != null && (pw?.zone !== 'battlefield' || pw.ctrl !== o.ctrl || !is(c, 'Creature') || !is(ch(s, pw), 'Creature'))) unpair.push(id);
    const chapters = c.subtypes.includes('Saga') && +(c.keywords.find(k => k.startsWith('Chapter:'))?.split(':')[1] || 0);
    if (chapters && (o.counters?.LORE || 0) >= chapters && !chapterPending(s, id)) toSac.push(id); // 715.4
    const pc = o.counters?.P1P1 || 0, mc = o.counters?.M1M1 || 0; // 704.5q
    if (pc && mc) { const n = Math.min(pc, mc); o.counters.P1P1 -= n; o.counters.M1M1 -= n; annihilated = true; }
  }
  // in the same read as the rest (Fuzz 202: each extra readOnly recomputed every static, on every check)
  engines = living(s).filter(seat => s.players[seat].speed == null && s.battlefield.some(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).keywords.includes('Start your engines'))); // 704.5aa
  // 702.195a storied: three artifacts, Sagas and/or legendary permanents give an enduring story for the rest of the game; shortcut: checked with the SBAs, not "any time"
  const story = seat => s.battlefield.filter(id => { const c = ch(s, s.objs[id]); return s.objs[id].ctrl === seat && (c.types.includes('Artifact') || c.subtypes.includes('Saga') || c.supertypes.includes('Legendary')); }).length >= 3;
  storied = living(s).filter(seat => !s.players[seat].enduringStory && s.battlefield.some(id => s.objs[id].ctrl === seat && ch(s, s.objs[id]).keywords.includes('Storied')) && story(seat));
  });
  for (const id of unpair) { const o = s.objs[id], pw = s.objs[o.pairedWith]; if (pw?.pairedWith === id) delete pw.pairedWith; delete o.pairedWith; }
  for (const seat of ascend) getBlessing(s, seat);
  for (const ids of legends.values()) {
    if (ids.length < 2) continue;
    const seat = s.objs[ids[0]].ctrl; // 704.5j legend rule: the controller keeps one (unless "the legend rule doesn't apply", IgnoreLegendRule)
    const [keep] = ask(s, { seat, kind: 'choose', prompt: `Legendenregel: welche ${ch(s, s.objs[ids[0]]).name} behalten?`, options: ids, min: 1, max: 1, default: [ids.at(-1)] });
    toGrave.push(...ids.filter(id => id !== keep));
  }
  const cmdBack = Object.values(s.objs).filter(o => o.cmdReturn);
  for (const id of s.battlefield) delete s.objs[id].deathtouched; // 704.5h looks only since the last check
  const losing = lose.filter(([seat, , why]) => !hooks.cantLose?.(s, seat, why)); // "you can't lose the game" (Platinum Angel)
  for (const seat of engines) { s.players[seat].speed = 1; log(s, `${s.players[seat].name}: Geschwindigkeit 1`); }
  for (const seat of storied) { s.players[seat].enduringStory = true; log(s, `${s.players[seat].name} hat jetzt eine bleibende Geschichte`); }
  const dungeons = living(s).filter(seat => dungeonDone(s, seat)); // 309.6
  for (const seat of dungeons) completeDungeon(s, seat);
  const any = dungeons.length || engines.length || storied.length || losing.length || toGrave.length || toDestroy.length || vanishIds.length || annihilated || cmdBack.length || toSac.length || unbestow.length || protect.length;
  if (!any) return false;
  for (const [id, ok] of protect) { // shortcut: chosen right after it enters, not as it enters (310.9a); the same for an ETB trigger that looks at it
    const o = s.objs[id], [p] = ok.length === 1 ? ok : ask(s, { seat: o.ctrl, kind: 'choose', prompt: `${ch(s, o).name}: Beschützer wählen`, options: ok.map(x => `p${x}`), min: 1, max: 1, default: [`p${ok[0]}`] }).map(r => +String(r).slice(1));
    o.protector = p;
    log(s, `${ch(s, o).name}: Beschützer ist ${s.players[p].name}`);
  }
  for (const id of unbestow) { const o = s.objs[id]; delete o.bestowed; if (o.attachedTo != null) s.events.push({ type: 'Unattached', attachment: id, object: o.attachedTo }); o.attachedTo = null; }
  for (const id of vanishIds) vanish(s, id);
  for (const id of toGrave) if (s.objs[id]) move(s, id, 'graveyard');
  for (const id of toDestroy) destroy(s, id);
  for (const id of toSac) sacrifice(s, id);
  for (const o of cmdBack) { // 704.6d, 903.9a
    if (!s.objs[o.id]) continue;
    delete o.cmdReturn;
    const back = s.delayed.some(d => d.remembered?.includes(o.id)); // flickered: a delayed trigger returns it (Flickerwisp, Conjurer's Closet)
    if (ask(s, { seat: o.owner, kind: 'yesno', prompt: `${def(o.def).name} in die Kommandozone zurücklegen?${back ? ' (kommt sonst später zurück)' : ''}`, default: !back })) move(s, o.id, 'command');
  }
  for (const [seat, why] of losing) if (!hooks.replacingLoss?.(s, seat)) leave(s, seat, why);
  return true;
}

/** 702.131: "if you control ten or more permanents, you get the city's blessing" (for the rest of the game, 702.131a). */
export function getBlessing(s, seat) {
  const p = s.players[seat];
  if (p.blessing || s.battlefield.filter(id => s.objs[id].ctrl === seat).length < 10) return;
  p.blessing = true;
  log(s, `${p.name} erhält den Segen der Stadt`);
}

/** 715.4: a chapter ability of this Saga has triggered (event not yet matched, waiting, or on the stack). */
const chapterPending = (s, id) => s.events.some(e => e.type === 'CounterAdded' && e.card === id && e.kind === 'LORE')
  || s.pending.some(p => p.src === id) || s.stack.some(x => s.objs[x].trigger && s.objs[x].src === id);

/** 800.4a: a player leaves the game. Not a state-based action itself, but used by 704.5a–c, 704.6c and conceding. */
export function leave(s, seat, why = 'gibt auf') {
  const p = s.players[seat];
  if (p.lost) return;
  hooks.collect?.(s); // 603.2: what already happened ("deals combat damage to a player") triggers while the player is still in the game
  p.lost = true;
  s.events.push({ type: 'LosesGame', player: seat }); // "when the chosen player loses the game" (Zenos yae Galvus)
  log(s, `${p.name} scheidet aus (${why}).`);
  const owned = Object.values(s.objs).filter(o => o.owner === seat), lkis = readOnly(s, () => owned.map(o => snapshot(s, o))); // as they were, all at once
  owned.forEach((o, i) => vanish(s, o.id, lkis[i])); // owned objects leave the game
  for (const id of [...s.stack]) { const o = s.objs[id]; if (o?.ability && o.ctrl === seat) vanish(s, id); }
  for (const id of [...s.battlefield]) if (s.objs[id].ctrl === seat) move(s, id, 'exile'); // still controlled -> exiled
  if (s.combat) for (const [id, a] of Object.entries(s.combat.attackers)) if (a.target === `p${seat}`) a.target = null; // 800.4e
  if (p.monarch) { p.monarch = false; const next = s.turn.active === seat ? nextSeat(s, seat) : s.turn.active; if (!s.players[next].lost) becomeMonarch(s, next); } // 726.4
  if (p.initiative) { p.initiative = false; const next = s.turn.active === seat ? nextSeat(s, seat) : s.turn.active; if (!s.players[next].lost) takeInitiative(s, next); } // 727.4; last: venturing may ask, and the state shown meanwhile has the player gone (Fuzz 178)
  const alive = living(s), real = alive.filter(x => !s.players[x].dummy);
  if (alive.length <= 1 || !real.length) { // only dummies left: the goldfish game is lost
    s.over = true; s.winner = real.length === 1 ? real[0] : null;
    log(s, s.winner != null ? `${s.players[s.winner].name} gewinnt.` : alive.length ? 'Verloren.' : 'Unentschieden.');
    return;
  }
  s.turn.passes = 0;
  if (s.turn.priority === seat) s.turn.priority = nextSeat(s, seat);
}
