// Effect text -> engine steps. Sentences we understand run automatically,
// everything else becomes a "manual" step the player carries out by hand.
import { num, kwList } from './cards.js';
import { parseAdd } from './mana.js';

const N = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const TOKEN_KINDS = 'treasure|clue|food|blood|gold|powerstone|map';
const COLOR_WORDS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

/** "until end of turn" bonus; null if a granted ability isn't a plain keyword. */
const pump = (kwText, o) => { const kw = kwText ? kwList(kwText) : []; return kw && { op: 'pump', ...o, kw }; };

const RULES = [
  [new RegExp(`^(?:you )?draws? ${N} cards?$`, 'i'), m => ({ op: 'draw', n: num(m[1]) })],
  [new RegExp(`^you gain ${N} life$`, 'i'), m => ({ op: 'life', n: num(m[1]) })],
  [new RegExp(`^you lose ${N} life$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^(?:~|it) deals ${N} damage to you$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^each opponent loses ${N} life$`, 'i'), m => ({ op: 'opp', n: num(m[1]) })],
  [new RegExp(`^(?:~|it) deals ${N} damage to each opponent$`, 'i'), m => ({ op: 'opp', n: num(m[1]) })],
  [new RegExp(`^target opponent loses ${N} life$`, 'i'), m => ({ op: 'opp', n: num(m[1]), one: true })],
  [new RegExp(`^(?:~|it) deals ${N} damage to target (?:opponent|player)(?: or planeswalker)?$`, 'i'), m => ({ op: 'opp', n: num(m[1]), one: true })],
  [new RegExp(`^create ${N} (tapped )?(${TOKEN_KINDS}) tokens?$`, 'i'), m => ({ op: 'token', kind: m[3].toLowerCase(), n: num(m[1]), tapped: !!m[2] })],
  [new RegExp(`^create ${N} (tapped )?(\\d+)/(\\d+) (.+?) creature tokens?(?: with (.+))?$`, 'i'), m => ({
    op: 'token', n: num(m[1]), tapped: !!m[2], creature: creatureToken(m[3], m[4], m[5], m[6]),
  })],
  [/^untap ~$/i, () => ({ op: 'untapSelf' })],
  [/^(other )?creatures you control get ([+-]\d+)\/([+-]\d+)(?: and gain (.+?))? until end of turn$/i, m => pump(m[4], { other: !!m[1], p: +m[2], t: +m[3] })],
  [/^(other )?creatures you control gain (.+?) until end of turn$/i, m => pump(m[2], { other: !!m[1], p: 0, t: 0 })],
  [/^~ gets ([+-]\d+)\/([+-]\d+)(?: and gains (.+?))? until end of turn$/i, m => pump(m[3], { self: true, p: +m[1], t: +m[2] })],
  [/^~ gains (.+?) until end of turn$/i, m => pump(m[1], { self: true, p: 0, t: 0 })],
  [new RegExp(`^scry ${N}$`, 'i'), m => ({ op: 'scry', n: num(m[1]) })],
  [new RegExp(`^surveil ${N}$`, 'i'), m => ({ op: 'scry', n: num(m[1]), surveil: true })],
  [new RegExp(`^(?:you )?mill ${N} cards?$`, 'i'), m => ({ op: 'mill', n: num(m[1]) })],
  [new RegExp(`^put ${N} \\+1/\\+1 counters? on ~$`, 'i'), m => ({ op: 'counter', kind: '+1/+1', n: num(m[1]) })],
  [/^(?:then )?shuffle(?: your library)?$/i, () => ({ op: 'shuffle' })],
  [/^search your library for up to two (.+?) cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand, then shuffle$/i,
    m => ({ op: 'search', filter: m[1], max: 2, dest: 'split' })],
  [/^search your library for (?:a|an|(up to (?:one|two|three))) (.+?) cards?,(?: reveal (?:it|them|that card|those cards),)? put (?:it|them|that card|those cards) (onto the battlefield( tapped)?|into your hand|on top of your library)(?:,? then shuffle)?$/i,
    m => ({ op: 'search', filter: m[2], max: m[1] ? num(m[1].split(' ').pop()) : 1, dest: m[3].includes('battlefield') ? 'battlefield' : m[3].includes('hand') ? 'hand' : 'top', tapped: !!m[4] })],
  [/^add (.+)$/i, m => { const o = parseAdd(m[1]); return o && o.length === 1 ? { op: 'mana', mana: o[0] } : null; }],
];

function creatureToken(p, t, desc, abilities = '') {
  const words = desc.split(/\s+/);
  const colors = words.map(w => COLOR_WORDS[w.toLowerCase()]).filter(Boolean);
  const subtypes = words.filter(w => /^[A-Z]/.test(w));
  const artifact = words.some(w => w.toLowerCase() === 'artifact');
  const kws = abilities.split(/,? and |, /).map(s => s.trim()).filter(s => s && !/[.:"]/.test(s)).map(s => s[0].toUpperCase() + s.slice(1));
  return {
    name: subtypes.join(' ') || 'Token', colors, keywords: kws,
    typeLine: `Token ${artifact ? 'Artifact ' : ''}Creature — ${subtypes.join(' ')}`, power: p, toughness: t, text: kws.join(', '),
  };
}

function sentence(s) {
  const t = s.replace(/\.$/, '').trim();
  for (const [re, fn] of RULES) {
    const m = t.match(re);
    if (m) { const step = fn(m); if (step) return [step]; }
  }
  // "you draw a card and (you) lose 1 life" -> both halves
  const parts = t.split(/,? and (?=you |each opponent |lose |gain )|, then /i).map(p => p.replace(/^(lose|gain) /i, 'you $1 '));
  if (parts.length > 1) {
    const steps = parts.map(sentence);
    if (steps.every(Boolean)) return steps.flat();
  }
  return null;
}

/** Effect text -> steps. `src` is the source object id (used for "~"). */
export function effectSteps(text, src) {
  const t = (text || '').trim();
  if (!t) return [];
  if (/\bchoose (one|two|three|any number)\b|•/i.test(t)) return [{ op: 'manual', text: t, src }];
  const sents = t.match(/[^.]+(?:\.(?=\s|$)|$)/g).map(s => s.trim()).filter(Boolean);
  const steps = [];
  const manual = s => {
    const last = steps.at(-1);
    if (last?.op === 'manual') last.text += ' ' + s; else steps.push({ op: 'manual', text: s, src });
  };
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i];
    let m;
    if ((m = s.match(/^you may pay ((?:\{[^}]+\})+)\.?$/i)) && /^if you do, /i.test(sents[i + 1] || '')) {
      const rest = sents[++i].replace(/^if you do, /i, '');
      steps.push({ op: 'mayPay', cost: m[1], then: effectSteps(rest, src), text: `${s} ${sents[i]}`, src });
      continue;
    }
    if ((m = s.match(/^you may (.+)$/i))) {
      const inner = sentence(m[1]);
      if (inner) { steps.push({ op: 'may', text: s, then: inner, src }); continue; }
    }
    const r = sentence(s);
    if (r) steps.push(...r.map(st => ({ ...st, src }))); else manual(s);
  }
  return steps;
}
