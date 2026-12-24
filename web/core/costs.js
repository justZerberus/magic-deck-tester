// Costs (118, 601.2f–h, 602.2b): Forge cost strings ("2 R T Sac<1/Creature>") -> parts, checks, payment.
import { forgeCost } from './db.js';
import { support } from './forge/registry.js';

/** "1 R T Sac<1/CARDNAME> PayLife<2>" -> [{kind: 'mana', syms}, {kind: 'T'}, {kind: 'Sac', n, valid, self}, …] */
export function parseCost(str) {
  const parts = [], mana = [];
  for (const tok of (str || '').trim().split(/\s+(?![^<]*>)/)) {
    if (!tok || tok === 'Mandatory') continue; // "Mandatory": a triggered ability's cost paid if able, without asking (game.js)
    const m = tok.match(/^(\w+)<([^>]*)>$/);
    if (!m) {
      if (tok === 'T' || tok === 'Q' || tok === 'Forage') parts.push({ kind: tok });
      else if (/^XMin\d+$/.test(tok)) parts.push({ kind: 'XMin', n: +tok.slice(4) }); // XMin1: "X can't be 0"; XMin4: "craft with four or more"
      else if (tok === 'LifeTotalHalfUp') parts.push({ kind: 'PayLife', n: 'Count$YourLifeTotal/HalfUp', valid: '', desc: '', label: 'die Hälfte des Lebens (aufgerundet)' }); // "pay half their life, rounded up" (Temporal Extortion)
      else mana.push(...forgeCost(tok));
      continue;
    }
    const lib = /^PutCardToLibFrom(Grave|Hand|Battlefield)$/.test(m[1]) && m[2].split('/'); // <n/position/valid/desc>: position -1 the bottom, 0 the top
    const [n, valid = '', desc = ''] = lib ? [lib[0], lib[2], lib[3]] : m[2].split('/');
    const part = { kind: m[1] === 'RevealOrChoose' ? 'Behold' : m[1], n: /^\d+$/.test(n) ? +n : n, valid, desc, ...(lib && { pos: lib[1] === '0' ? 'top' : 'bottom', self: valid === 'CARDNAME' }) }; // RevealOrChoose: behold's older wording (701.4a)
    if (['Sac', 'Exile', 'Return', 'Discard', 'ExileFromGrave', 'ExileFromHand', 'Exert', 'ExileCtrlOrGrave', 'Reveal'].includes(m[1])) part.self = valid === 'CARDNAME' || valid === 'NICKNAME'; // Reveal<1/CARDNAME>: forecast (702.57b)
    if (m[1] === 'AddCounter' || m[1] === 'SubCounter') part.counter = valid;
    if (m[1] === 'RemoveAnyCounter') { const [, type, v = 'CARDNAME', d = ''] = m[2].split('/'); Object.assign(part, { counter: type, valid: v, desc: d, self: v === 'CARDNAME' || v === 'NICKNAME' }); } // <n/type|Any/Valid/desc>
    parts.push(part);
  }
  if (mana.length) parts.unshift({ kind: 'mana', syms: mana });
  return parts;
}

export const manaOf = parts => parts.filter(p => p.kind === 'mana').flatMap(p => p.syms);
export const tapsSelf = parts => parts.some(p => p.kind === 'T' || p.kind === 'Q' || (p.self && !['Return', 'Discard', 'ExileFromGrave', 'ExileFromHand', 'Exert', 'Reveal'].includes(p.kind)));

// Cost parts the engine pays (game.js payCost).
export const COST_KINDS = ['FlipCoin', 'RollDice', 'GainControl', 'ChooseCreatureType', 'RevealChosen', 'ExileFromStack', 'PutCardToLibFromBattlefield', 'PutCardToLibFromGrave', 'PutCardToLibFromHand', 'AddMana', 'BeholdExile', 'Saddle', 'ExileCtrlOrGrave', 'Forage', 'GainLife', 'Unattach', 'Waterbend', 'ExileAnyGrave', 'ExileSameGrave', 'ExiledMoveToGrave', 'T', 'Q', 'Sac', 'PayLife', 'Discard', 'AddCounter', 'SubCounter', 'Exile', 'Return', 'tapXType', 'untapYType', 'Blight', 'DamageYou', 'CollectEvidence', 'Behold', 'XMin', 'ExileFromHand', 'Reveal', 'Draw', 'PayEnergy', 'ExileFromGrave', 'Crew', 'RemoveAnyCounter', 'Exert', 'Mill', 'ExileFromTop'];
support('cost:XMin1', 'cost:XMin4', 'cost:Mana', 'cost:X', 'cost:Mandatory', 'cost:LifeTotalHalfUp', 'cost:RevealOrChoose', ...COST_KINDS.map(k => `cost:${k}`), 'api:*.Cost', 'api:*.TapCreaturesForMana'); // TapCreaturesForMana: paid in announce() (game.js)
