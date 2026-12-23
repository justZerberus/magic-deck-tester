// Forge card scripts (https://github.com/Card-Forge/forge, res/cardsfolder): text -> plain objects.
// Format: "Key:Value" lines; ability lines are "Key$ Value | Key$ Value"; faces are separated by ALTERNATE / SPECIALIZE.
import { key } from '../../engine/deck.js';

/** "SP$ Draw | NumCards$ 2" -> {SP: 'Draw', NumCards: '2'}; key order is kept (the first key says what it is). */
export function params(str) {
  const out = {};
  for (const seg of str.split('|')) {
    const i = seg.indexOf('$');
    if (i < 0) continue;
    out[seg.slice(0, i).trim()] = seg.slice(i + 1).trim();
  }
  if (out.Support && !out.ValidTgts) Object.assign(out, { ValidTgts: out.SP ? 'Creature' : 'Creature.Other', TargetMin: '0', TargetMax: out.Support, CounterType: 'P1P1', CounterNum: '1', TgtPrompt: `Unterstützen ${out.Support}` }); // 701.41a: "each of up to N other target creatures" (a spell: any)
  if ((out.SP ?? out.AB ?? out.DB) === 'Earthbend' && !out.ValidTgts) Object.assign(out, { ValidTgts: 'Land.YouCtrl', TgtPrompt: 'Land zum Erdbiegen wählen' }); // 701.66a: "target land you control" is part of the action
  return out;
}

/** Parameter strings of an SVar that is an ability, trigger, static or replacement (else null: a number, Count$ …). */
export const svarParams = v => {
  if (/^\s*(?:DB|AB|SP|ST|Mode|Event)\$/.test(v)) return params(v);
  if (!/\|\s*Mode\$/.test(v)) return null;
  const p = params(v); // "ThisTurn$ True | Mode$ Phase …": a trigger whose head is not first
  return { Mode: p.Mode, ...p };
};

const LISTS = { A: 'abilities', T: 'triggers', S: 'statics', R: 'replacements' };

function face(lines) {
  const f = { name: '', manaCost: '', types: [], pt: null, loyalty: null, defense: null, colors: null,
    keywords: [], abilities: [], triggers: [], statics: [], replacements: [], svars: {}, ai: [], props: {} };
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i < 0) continue;
    const k = l.slice(0, i), v = l.slice(i + 1);
    if (LISTS[k]) f[LISTS[k]].push(params(v));
    else if (k === 'K') f.keywords.push(v.trim());
    else if (k === 'SVar') { const j = v.indexOf(':'); f.svars[v.slice(0, j)] = v.slice(j + 1); }
    else if (k === 'Name') f.name = v.trim();
    else if (k === 'ManaCost') f.manaCost = v.trim() === 'no cost' ? null : v.trim();
    else if (k === 'Types') f.types = v.trim().split(/\s+/);
    else if (k === 'PT') { const [p, t] = v.trim().split('/'); f.pt = { p, t }; }
    else if (k === 'Loyalty') f.loyalty = v.trim();
    else if (k === 'Defense') f.defense = v.trim();
    else if (k === 'Colors') f.colors = v.trim().split(',');
    else if (k === 'AI') f.ai.push(v.trim());
    else f.props[k] = v.trim();
  }
  const haunt = f.keywords.find(k => k.startsWith('Haunt:'))?.slice(6); // 702.55a: a haunt spell's effect is its haunt SVar (Cry of Contrition has no SP$ line)
  if (haunt && !f.abilities.some(a => a.SP) && f.svars[haunt] && f.types.some(t => t === 'Instant' || t === 'Sorcery')) f.abilities.push(params(f.svars[haunt].replace(/^\s*DB\$/, 'SP$')));
  return f;
}

/** One card's script -> {name, mode, faces}. mode: Forge's AlternateMode (DoubleFaced, Split, Adventure, Modal …) or null. */
export function parseScript(block) {
  const parts = [[]];
  for (const l of block.split('\n')) {
    if (l === 'ALTERNATE' || l.startsWith('SPECIALIZE')) parts.push([]);
    else if (l) parts.at(-1).push(l);
  }
  const faces = parts.map(face);
  const mode = faces[0].props.AlternateMode || null;
  const joined = ['Split', 'Adventure', 'Modal', 'DoubleFaced', 'Flip', 'Omen', 'Prepare'].includes(mode);
  return { name: joined ? faces.map(f => f.name).join(' // ') : faces[0].name, mode, faces };
}

/** cards.txt -> Map(key(name) -> script text), by full name ("A // B") and, if not taken, by front-face name. */
export function indexScripts(text) {
  const map = new Map(), front = [];
  for (const block of text.split('\n\n')) {
    const names = [...block.matchAll(/^Name:(.*)$/gm)].map(m => m[1].trim());
    if (!names.length) continue;
    const full = /^AlternateMode:(?:Split|Adventure|Modal|DoubleFaced|Flip|Omen|Prepare)$/m.test(block) ? names.join(' // ') : names[0];
    map.set(key(full), block);
    front.push([key(names[0]), block]);
  }
  for (const [k, b] of front) if (!map.has(k)) map.set(k, b);
  return map;
}

/** tokens.txt -> Map(script file name -> script text). */
export function indexTokens(text) {
  const map = new Map();
  for (const block of text.split('\n\n')) {
    const m = block.match(/^@(\S+)\n/);
    if (m) map.set(m[1], block.slice(m[0].length));
  }
  return map;
}
