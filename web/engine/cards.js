// Oracle text analysis: turns Scryfall card text into rule hooks
// (mana abilities, activated/loyalty abilities, triggers, untap and enter rules).
import { parseCost, parseAdd } from './mana.js';

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export const num = w => NUM[String(w).toLowerCase()] ?? (/^\d+$/.test(w) ? +w : null);

const BASIC = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'land', 'planeswalker', 'sorcery', 'kindred', 'tribal'];
export const PERMANENT_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker'];
const SUPER = ['basic', 'legendary', 'snow'];
const STOP = new Set(['a', 'an', 'another', 'one', 'or', 'more', 'other', 'you', 'control', 'under', 'your', 'and', 'card', 'cards',
  'spell', 'spells', 'with', 'the', 'of', 'that', 'each', 'permanent', 'permanents', 'first', 'second', 'third', 'this', 'turn']);

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace self references (full name, short legendary name, "this creature") with "~". */
export function selfRefs(text, name) {
  const names = [name, name.split(',')[0]].filter((n, i, a) => n && a.indexOf(n) === i).sort((a, b) => b.length - a.length);
  let t = text;
  for (const n of names) t = t.replace(new RegExp(`\\b${esc(n)}\\b`, 'g'), '~');
  return t.replace(/\bthis (creature|artifact|enchantment|land|planeswalker|permanent|card|spell|battle|equipment|vehicle|aura|saga|token)\b/gi, '~');
}

const singular = w => w.replace(/ves$/, 'f').replace(/ies$/, 'y').replace(/s$/, '');

/** Does a type line satisfy a filter phrase like "basic Forest or Island", "nontoken creature", "another Goblin"? */
export function typeMatch(typeLine, filter, isToken = false) {
  const tl = typeLine.toLowerCase().replace(/[—-]/g, ' ').split(/\s+/);
  const has = w => tl.includes(w) || tl.includes(singular(w));
  let wanted = false, found = false;
  for (const w of filter.replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean)) {
    const lw = w.toLowerCase();
    if (lw === 'nontoken') { if (isToken) return false; continue; }
    if (lw === 'token' || lw === 'tokens') { if (!isToken) return false; continue; }
    if (/^non-?[a-z]{3,}/.test(lw)) { if (has(lw.replace(/^non-?/, ''))) return false; continue; }
    if (SUPER.includes(lw)) { if (!has(lw)) return false; continue; }
    if (CARD_TYPES.includes(singular(lw)) || CARD_TYPES.includes(lw) || (/^[A-Z]/.test(w) && !STOP.has(lw))) {
      wanted = true;
      if (has(lw)) found = true;
    }
  }
  return !wanted || found;
}

const STEP_TRIGGERS = [
  [/^at the beginning of (?:your|each|each player's|the) upkeep/i, 'upkeep'],
  [/^at the beginning of (?:your|each|each player's|the) draw step/i, 'draw'],
  [/^at the beginning of (?:your|each) (?:precombat |first )?main phase/i, 'main1'],
  [/^at the beginning of (?:your|each) (?:postcombat|second) main phase/i, 'main2'],
  [/^at the beginning of (?:combat on your turn|each combat)/i, 'combat_begin'],
  [/^at (?:the )?end of combat/i, 'combat_end'],
  [/^at the beginning of (?:your|each|the) end step/i, 'end'],
];
const Q = '(?:a|an|another|one or more)';
const EVENT_TRIGGERS = [
  [/^when(?:ever)? ~ enters/i, 'enter', true],
  [new RegExp(`^when(?:ever)? ~ or ${Q} (.+?) (?:enters?|is put onto the battlefield)`, 'i'), 'enter'],
  [new RegExp(`^when(?:ever)? ~ or ${Q} (.+?) dies?\\b`, 'i'), 'dies'],
  [new RegExp(`^whenever ~ or ${Q} (.+?) attacks?\\b`, 'i'), 'attack'],
  [new RegExp(`^when(?:ever)? ${Q} (.+?) (?:enters?|is put onto the battlefield)`, 'i'), 'enter'],
  [/^when(?:ever)? ~ attacks/i, 'attack', true],
  [/^whenever you attack/i, 'attackAll'],
  [new RegExp(`^whenever ${Q} (.+?) attacks?\\b`, 'i'), 'attack'],
  [/^when(?:ever)? ~ dies/i, 'dies', true],
  [new RegExp(`^when(?:ever)? ${Q} (.+?) dies?\\b`, 'i'), 'dies'],
  [/^when(?:ever)? ~ leaves the battlefield/i, 'leave', true],
  [/^whenever ~ deals combat damage to a player/i, 'combatDamage', true],
  [new RegExp(`^whenever ${Q} (.+?) deals? combat damage to a player`, 'i'), 'combatDamage'],
  [/^whenever you cast (.+?)spell/i, 'cast'],
  [/^whenever you draw (?:a card|your (second) card each turn)/i, 'draw'],
  [/^whenever you gain life/i, 'gainLife'],
];

/** "At the beginning of your upkeep, if ~ is tapped, it deals 1 damage to you." -> trigger hook */
export function parseTrigger(line) {
  for (const [re, step] of STEP_TRIGGERS) {
    const m = line.match(re);
    if (m) return withEffect({ step, raw: line }, line, m[0].length);
  }
  for (const [re, ev, self] of EVENT_TRIGGERS) {
    const m = line.match(re);
    if (m) return withEffect({ ev, self: !!self, filter: self ? '' : (m[1] || ''), batch: /^when(ever)? one or more/i.test(line), raw: line }, line, m[0].length);
  }
  return null;
}

function withEffect(t, line, from) {
  const i = line.indexOf(', ', from);
  let effect = i < 0 ? '' : line.slice(i + 2);
  const cond = effect.match(/^if ([^,]+), (.+)$/i);
  if (cond) { t.cond = cond[1]; effect = cond[2]; }
  t.effect = effect.charAt(0).toUpperCase() + effect.slice(1);
  return t;
}

/** "{1}, {T}, Sacrifice ~" -> structured cost */
export function parseCostText(text) {
  const c = { tap: false, mana: [], life: 0, sacSelf: false, exileSelf: false, discardSelf: false, removeCounters: null, other: [] };
  for (const part of text.split(/,\s*/)) {
    let m;
    if (/^\{T\}$/i.test(part)) c.tap = true;
    else if (/^(\{[^}]+\})+$/.test(part)) c.mana.push(...parseCost(part));
    else if ((m = part.match(/^pay (\d+) life$/i))) c.life += +m[1];
    else if (/^sacrifice ~$/i.test(part)) c.sacSelf = true;
    else if (/^exile ~$/i.test(part)) c.exileSelf = true;
    else if (/^discard ~$/i.test(part)) c.discardSelf = true;
    else if ((m = part.match(/^remove (\w+) (\S+) counters? from ~$/i)) && num(m[1])) c.removeCounters = { n: num(m[1]), kind: m[2].toLowerCase() };
    else c.other.push(part);
  }
  return c;
}

const looksLikeCost = s => /\{|^(sacrifice|pay|exile|discard|remove|tap|untap|return|put)\b/i.test(s) && !/^(when|whenever|at)\b/i.test(s);

/** Lines of the face text that are effects when cast (keyword lines removed). */
const KEYWORD_LINE = /^(flashback|cycling|\w+cycling|kicker|multikicker|buyback|overload|cascade|storm|split second|convoke|delve|affinity|replicate|retrace|jump-start|escape|foretell|entwine|spectacle|surge|madness|miracle|suspend|ward|equip|enchant|~ costs|~ can't be countered|this spell costs)\b/i;

const cache = new WeakMap();

/** Analyse one face of a card (face: {name, typeLine, text, ...}; card: {keywords, layout}). Cached. */
export function analyze(face, card = {}) {
  if (cache.has(face)) return cache.get(face);
  const typeLine = face.typeLine || '';
  const [left, right = ''] = typeLine.split(/\s+[—-]\s+/);
  const types = left.toLowerCase().split(/\s+/).filter(Boolean);
  const subtypes = right.split(/\s+/).filter(Boolean);
  const kw = new Set((card.keywords || []).map(k => k.toLowerCase()));
  const lines = selfRefs(face.text || '', face.name || '').split('\n')
    .map(l => l.replace(/\s*\([^)]*\)/g, '').trim()).filter(Boolean);
  const a = {
    types, subtypes, kw, lines, mana: [], abilities: [], loyalty: [], triggers: [],
    noUntap: false, mayNotUntap: false, entersTapped: null, entersCounters: null, noMaxHand: false, extraLands: 0,
    cycling: null, equip: null, flashback: null,
    spellText: lines.filter(l => !KEYWORD_LINE.test(l)).join(' '),
  };
  a.permanent = types.some(t => PERMANENT_TYPES.includes(t));
  const basics = subtypes.filter(s => BASIC[s]);
  if (types.includes('land') && basics.length) a.mana.push({ cost: parseCostText('{T}'), costText: '{T}', options: basics.map(b => [BASIC[b]]), side: '' });

  for (const line of lines) {
    const body = line.replace(/^[A-Z][\w' ,-]*? — /, ''); // ability word ("Landfall — ")
    let m;
    if (/^~ doesn't untap during your untap step\.?$/i.test(body)) a.noUntap = true;
    else if (/^you may choose not to untap ~ during your untap step/i.test(body)) a.mayNotUntap = true;
    else if (/^you have no maximum hand size/i.test(body)) a.noMaxHand = true;
    else if ((m = body.match(/^you may play (an|one|two|three) additional lands? on each of your turns/i))) a.extraLands += num(m[1]);
    else if (/^(when|whenever|at)\b/i.test(body)) { const t = parseTrigger(body); if (t) a.triggers.push(t); }
    else if (/^~ enters(?: the battlefield)? tapped\.?$/i.test(body)) a.entersTapped = { always: true };
    else if ((m = body.match(/^~ enters(?: the battlefield)? with (\w+) \+1\/\+1 counters? on it/i))) a.entersCounters = m[1];
    else if ((m = body.match(/^~ enters(?: the battlefield)? tapped unless (.+?)\.?$/i))) a.entersTapped = { unless: m[1] };
    else if ((m = body.match(/^as ~ enters(?: the battlefield)?, you may pay (\d+) life\. if you don't, it enters(?: the battlefield)? tapped\.?$/i))) a.entersTapped = { payLife: +m[1] };
    else if ((m = body.match(/^([\w ]*?)cycling ((?:\{[^}]+\})+)$/i))) a.cycling = { cost: parseCost(m[2]), type: m[1] || null };
    else if ((m = body.match(/^equip ((?:\{[^}]+\})+)$/i))) a.equip = parseCost(m[1]);
    else if ((m = body.match(/^flashback ((?:\{[^}]+\})+)$/i))) a.flashback = parseCost(m[1]);
    else if ((m = body.match(/^([+−-]?(?:\d+|X)):\s*(.+)$/))) a.loyalty.push({ delta: m[1].replace('−', '-'), effect: m[2] });
    else if ((m = body.match(/^([^:"]+?):\s*(.+)$/)) && looksLikeCost(m[1])) {
      const cost = parseCostText(m[1]);
      const add = m[2].match(/^add ([^.]+)\.?\s*(.*)$/i);
      if (add && !/target/i.test(m[2])) a.mana.push({ cost, costText: m[1], add: add[1], options: null, side: add[2] });
      else a.abilities.push({ cost, costText: m[1], effect: m[2], sorcery: /activate only as a sorcery/i.test(m[2]) });
    }
  }
  cache.set(face, a);
  return a;
}

/** Mana ability options, resolving "commander's color identity". */
export const manaOptions = (ab, identity) => ab.options || (ab.add ? parseAdd(ab.add, identity) : null);
