// Attach: Auras, Equipment, Fortifications (701.3).
import { effect, affected } from '../ability.js';
import { defined, valid } from '../eval.js';
import { enchantable } from '../../sba.js';
import { attach, playerRef, seatOf, isPlayerRef } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch, is, living } from '../../state.js';

/** 701.3b: an Aura only onto what it can enchant, an Equipment only onto a creature, a Fortification only onto a land (301.6). */
const fits = (s, a, to) => { const o = s.objs[a], c = ch(s, o), sub = t => c.subtypes.includes(t); return a !== to && (sub('Aura') ? enchantable(s, { ...o, attachedTo: to }, c) : sub('Fortification') ? is(ch(s, s.objs[to]), 'Land') : !sub('Equipment') || is(ch(s, s.objs[to]), 'Creature')); }; // subtypes: is() only knows card types, so before this every attach fit
effect('Attach', ['Chooser', 'Object', 'Defined', 'Optional', 'Choices', 'PlayerChoices', 'ChoiceTitle', 'RememberAttached', 'Move'], (s, sa, p) => {
  const did = (a, to) => { attach(s, a, to); if (p.RememberAttached && s.objs[a]?.attachedTo === to) sa.remembered.push(a); }; // "if you do": what got attached
  if (p.PlayerChoices) { // "attach it to a player" (Curse of Leeches)
    const what = defined(s, sa, p.Object || 'Self').filter(id => s.objs[id]?.zone === 'battlefield');
    const opts = living(s).map(playerRef).filter(r => valid(s, r, p.PlayerChoices, sa) && what.every(a => fits(s, a, r)));
    const [c] = opts.length ? ask(s, { seat: sa.ctrl, kind: 'choose', prompt: p.ChoiceTitle || 'An welchen Spieler anlegen?', options: opts, min: 1, max: 1, default: [opts.find(r => seatOf(r) !== sa.ctrl) ?? opts[0]] }) : [];
    if (c != null) for (const a of what) did(a, c);
    return;
  }
  if (p.Choices) { // with Object$: choose where it goes (Inventory Management); else choose what goes onto Defined$ (Zack Fair, Gilgamesh)
    const what = p.Object ? defined(s, sa, p.Object).filter(id => s.objs[id]?.zone === 'battlefield') : null;
    const to = what ? null : affected(s, sa, p, 'Self').find(r => typeof r === 'number' && s.objs[r]?.zone === 'battlefield');
    if (!what && to == null) return;
    const opts = s.battlefield.filter(id => valid(s, id, p.Choices, sa) && (what ? what.every(a => fits(s, a, id) && !(p.Move && s.objs[a].attachedTo === id)) : fits(s, id, to))); // Move$: onto another one
    const by = p.Chooser ? defined(s, sa, p.Chooser).filter(isPlayerRef).map(seatOf)[0] ?? sa.ctrl : sa.ctrl; // "that land's controller attaches it to a land of their choice" (Kudzu)
    const [c] = opts.length ? ask(s, { seat: by, kind: 'choose', prompt: p.ChoiceTitle || (what ? 'Woran anlegen?' : 'Was anlegen?'), options: opts, min: p.Optional === 'True' ? 0 : 1, max: 1,
      default: what && p.Optional === 'True' ? [] : what ? opts.slice(0, 1) : [opts.find(id => s.objs[id].attachedTo == null) ?? opts[0]] }) : []; // an unattached one first (Reckless Crew)
    if (c != null) for (const a of what || [c]) did(a, what ? c : to);
    return;
  }
  let what = (p.Object ? defined(s, sa, p.Object) : [sa.src]).filter(id => s.objs[id]?.zone === 'battlefield');
  const to = affected(s, sa, p, 'Self').find(r => typeof r === 'number' && s.objs[r]?.zone === 'battlefield');
  if (to == null) return;
  if (p.Optional === 'True' && what.length) what = ask(s, { seat: sa.ctrl, kind: 'choose', prompt: 'Beliebig viele anlegen', options: what, min: 0, max: what.length, // "attach any number of …"
    default: s.objs[to].ctrl === sa.ctrl ? what.filter(id => ch(s, s.objs[id]).subtypes.includes('Equipment') && s.objs[id].attachedTo !== to) : [] });
  for (const id of what) if (id !== to) did(id, to); // 301.5c: an Equipment can't equip itself
});

// 701.3d: unattach (reconfigure 702.151a, "unattach Equipment")
effect('Unattach', ['Defined'], (s, sa, p) => {
  for (const id of affected(s, sa, p, 'Self')) {
    const o = s.objs[id];
    if (o?.attachedTo == null) continue;
    s.events.push({ type: 'Unattached', attachment: id, object: o.attachedTo });
    o.attachedTo = null;
  }
});
