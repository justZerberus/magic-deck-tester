// Effect text -> engine steps, in the order the text gives them. Sentences we understand run automatically,
// everything else becomes a "manual" step the player carries out by hand.
import { num, kwList } from './cards.js';
import { parseAdd } from './mana.js';

const N = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const TOKEN_KINDS = 'treasure|clue|food|blood|gold|powerstone|map';
const COLOR_WORDS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
// Goldfish opponents have no permanents, hands or spells: effects aimed only at them do nothing.
const AT_OPP = /\bopponents?\b|you don't control|another player/i;

/** "until end of turn" bonus; null if a granted ability isn't a plain keyword. */
const pump = (kwText, o) => { const kw = kwText ? kwList(kwText) : []; return kw && { op: 'pump', ...o, kw }; };
/** Choose cards in a zone, then run `then` on each of them (discard, sacrifice, return, target your creature …). */
const pick = (zone, filter, n, then, verb, o = {}) => ({ op: 'pick', zone, filter: filter.trim(), n, then, verb, ...o });
const none = what => ({ op: 'info', text: `${what}: zielt im Solo-Spiel auf Gegner – keine Wirkung` });
const upTo = w => (w ? num(w.split(' ').pop()) : null);

const RULES = [
  [new RegExp(`^draw ${N} cards?$`, 'i'), m => ({ op: 'draw', n: num(m[1]) })],
  [new RegExp(`^gain ${N} life$`, 'i'), m => ({ op: 'life', n: num(m[1]) })],
  [new RegExp(`^lose ${N} life$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^(?:~|it) deals ${N} damage to you$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^each opponent loses ${N} life$`, 'i'), m => ({ op: 'opp', n: num(m[1]) })],
  [new RegExp(`^(?:~|it) deals ${N} damage to each opponent$`, 'i'), m => ({ op: 'opp', n: num(m[1]) })],
  [new RegExp(`^target opponent loses ${N} life$`, 'i'), m => ({ op: 'opp', n: num(m[1]), one: true })],
  [new RegExp(`^(?:~|it) deals ${N} damage to (?:target (?:opponent|player)(?: or planeswalker)?|any (?:other )?target)$`, 'i'), m => ({ op: 'opp', n: num(m[1]), one: true })],
  [new RegExp(`^create ${N} (tapped )?(${TOKEN_KINDS}) tokens?$`, 'i'), m => ({ op: 'token', kind: m[3].toLowerCase(), n: num(m[1]), tapped: !!m[2] })],
  [new RegExp(`^create ${N} (\\d+)/(\\d+) (.+?) creature tokens?(?: with (.+?))? (?:that are|that's|that is) tapped and attacking$`, 'i'), m => ({
    op: 'token', n: num(m[1]), attacking: true, creature: creatureToken(m[2], m[3], m[4], m[5]),
  })],
  [/^investigate$/i, () => ({ op: 'token', kind: 'clue', n: 1 })],
  [new RegExp(`^create ${N} (tapped )?(\\d+)/(\\d+) (.+?) creature tokens?(?: with (.+))?$`, 'i'), m => ({
    op: 'token', n: num(m[1]), tapped: !!m[2], creature: creatureToken(m[3], m[4], m[5], m[6]),
  })],
  [/^create a token that's a copy of (?:target|another target) (.+)$/i, m => pick('battlefield', m[1], 1, [{ op: 'copy' }], 'Kopieren')],
  [/^untap ~$/i, () => ({ op: 'untapSelf' })],
  [/^untap all (.+)$/i, m => ({ op: 'untapAll', filter: m[1] })],
  [/^(untap|tap) (up to (?:one|two|three) )?(?:another )?target (.+)$/i, m => (m[1].toLowerCase() === 'tap' || AT_OPP.test(m[3])
    ? none('Tappen') : pick('battlefield', m[3], upTo(m[2]) || 1, [{ op: 'untap' }], 'Enttappen', { upTo: !!m[2] }))],
  [/^(other )?creatures you control get ([+-]\d+)\/([+-]\d+)(?: and gain (.+?))? until end of turn$/i, m => pump(m[4], { other: !!m[1], p: +m[2], t: +m[3] })],
  [/^(other )?creatures you control gain (.+?) until end of turn$/i, m => pump(m[2], { other: !!m[1], p: 0, t: 0 })],
  [/^~ gets ([+-]\d+)\/([+-]\d+)(?: and gains (.+?))? until end of turn$/i, m => pump(m[3], { self: true, p: +m[1], t: +m[2] })],
  [/^~ gains (.+?) until end of turn$/i, m => pump(m[1], { self: true, p: 0, t: 0 })],
  [/^(?:another )?target (.+?) gets ([+-]\d+)\/([+-]\d+)(?: and gains (.+?))? until end of turn$/i, m => {
    const st = pump(m[4], { self: true, p: +m[2], t: +m[3] });
    return st && (AT_OPP.test(m[1]) || +m[2] < 0 ? none('Ziel-Effekt') : pick('battlefield', m[1], 1, [st], 'Ziel wählen'));
  }],
  [/^(?:another )?target (.+?) gains (.+?) until end of turn$/i, m => { const st = pump(m[2], { self: true, p: 0, t: 0 }); return st && pick('battlefield', m[1], 1, [st], 'Ziel wählen'); }],
  [new RegExp(`^scry ${N}$`, 'i'), m => ({ op: 'scry', n: num(m[1]) })],
  [new RegExp(`^surveil ${N}$`, 'i'), m => ({ op: 'scry', n: num(m[1]), surveil: true })],
  [new RegExp(`^mill ${N} cards?$`, 'i'), m => ({ op: 'mill', n: num(m[1]) })],
  [new RegExp(`^put the top ${N} cards? of your library into your graveyard$`, 'i'), m => ({ op: 'mill', n: num(m[1]) })],
  [new RegExp(`^put ${N} \\+1/\\+1 counters? on ~$`, 'i'), m => ({ op: 'counter', kind: '+1/+1', n: num(m[1]) })],
  [new RegExp(`^put ${N} \\+1/\\+1 counters? on each (other )?creature you control$`, 'i'), m => ({ op: 'counter', kind: '+1/+1', n: num(m[1]), all: true, other: !!m[2] })],
  [new RegExp(`^put ${N} \\+1/\\+1 counters? on (?:up to one )?(?:another )?target (.+)$`, 'i'), m => (AT_OPP.test(m[2])
    ? none('Marken') : pick('battlefield', m[2], 1, [{ op: 'counter', kind: '+1/+1', n: num(m[1]) }], 'Ziel wählen'))],
  [/^proliferate$/i, () => ({ op: 'proliferate' })],
  [new RegExp(`^discard ${N} cards?( at random)?$`, 'i'), m => pick('hand', '', num(m[1]), [{ op: 'move', to: 'graveyard', discard: true }], 'Abwerfen', { random: !!m[2] })],
  [/^discard (?:your|their) hand$/i, () => ({ op: 'discardHand' })],
  [/^sacrifice ~$/i, () => ({ op: 'move', to: 'graveyard', sac: true })],
  [/^exile ~$/i, () => ({ op: 'move', to: 'exile' })],
  [/^return ~ to (?:its owner's|your) hand$/i, () => ({ op: 'move', to: 'hand' })],
  [new RegExp(`^sacrifice ${N} (.+)$`, 'i'), m => pick('battlefield', m[2], num(m[1]), [{ op: 'move', to: 'graveyard', sac: true }], 'Opfern')],
  [/^put (a|an|up to (?:one|two|three)) (.+?) cards? from your hand onto the battlefield( tapped)?$/i,
    m => pick('hand', m[2], upTo(m[1].startsWith('up') ? m[1] : null) || 1, [{ op: 'move', to: 'battlefield', tapped: !!m[3] }], 'Ins Spiel bringen', { upTo: true })],
  [/^put (?:target|a|an) (.+?) cards? from (?:your|a) graveyard onto the battlefield(?: under your control)?( tapped)?$/i,
    m => pick('graveyard', m[1], 1, [{ op: 'move', to: 'battlefield', tapped: !!m[2] }], 'Zurückholen')],
  [/^return (up to (?:one|two|three) )?(?:another )?target (.+?) cards? from your graveyard to (your hand|the battlefield( tapped)?)$/i,
    m => pick('graveyard', m[2], upTo(m[1]) || 1, [{ op: 'move', to: /hand/i.test(m[3]) ? 'hand' : 'battlefield', tapped: !!m[4] }], 'Zurückholen', { upTo: !!m[1] })],
  [/^return (?:up to one )?(?:another )?target (.+?) to (?:its owner's|your) hand$/i, m => (/you control/i.test(m[1])
    ? pick('battlefield', m[1], 1, [{ op: 'move', to: 'hand' }], 'Zurück auf die Hand') : none('Zurückschicken'))],
  [/^(destroy|exile) all (.+)$/i, m => (AT_OPP.test(m[2]) ? none('Vernichten')
    : /\b(creature|artifact|enchantment|planeswalker|land|permanent|battle)s?\b/i.test(m[2]) && !/\b(with|without|that|except|named|the|power|toughness|cards?)\b/i.test(m[2])
      ? { op: 'wipe', filter: m[2], exile: m[1].toLowerCase() === 'exile' } : null)],
  [/^(?:destroy|exile|counter) (?:up to \w+ )?(?:another )?target .+$/i, m => (/you control|your graveyard/i.test(m[0]) ? null : none('Entfernen'))],
  [new RegExp(`^(?:~|it) deals ${N} damage to (?:up to one )?target (?:creature|planeswalker|creature or planeswalker)(?: an opponent controls)?$`, 'i'), () => none('Schaden')],
  [/^(?:each|target) opponent (?:discards|sacrifices|mills|exiles|reveals|puts).+$/i, () => none('Gegner')],
  [/^(?:then )?shuffle(?: your library)?$/i, () => ({ op: 'shuffle' })],
  [/^search your library for up to two (.+?) cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand, then shuffle$/i,
    m => ({ op: 'search', filter: m[1], max: 2, dest: 'split' })],
  [/^search your library for (?:a|an|(up to (?:one|two|three))) (?:(.+?) )?cards?,(?: reveal (?:it|them|that card|those cards),)? put (?:it|them|that card|those cards) (onto the battlefield( tapped)?|into your hand|on top of your library)(?:,? then shuffle)?$/i,
    m => ({ op: 'search', filter: m[2] || '', max: m[1] ? num(m[1].split(' ').pop()) : 1, dest: m[3].includes('battlefield') ? 'battlefield' : m[3].includes('hand') ? 'hand' : 'top', tapped: !!m[4] })],
  [/^search your library for a card, then shuffle and put that card on top$/i, () => ({ op: 'search', filter: '', max: 1, dest: 'top' })],
  [/^add (.+)$/i, m => { const o = parseAdd(m[1]); return o && o.length === 1 ? { op: 'mana', mana: o[0] } : null; }],
];

function creatureToken(p, t, desc, abilities = '') {
  const words = desc.split(/\s+/);
  const colors = words.map(w => COLOR_WORDS[w.toLowerCase()]).filter(Boolean);
  const subtypes = words.filter(w => /^[A-Z]/.test(w));
  const artifact = words.some(w => w.toLowerCase() === 'artifact');
  const kws = abilities.replace(/"[^"]*"/g, '').split(/,? and |, /).map(s => s.trim()).filter(s => s && !/[.:"]/.test(s)).map(s => s[0].toUpperCase() + s.slice(1));
  const quoted = [...abilities.matchAll(/"([^"]+)"/g)].map(m => m[1]); // e.g. Eldrazi Spawn: "Sacrifice this creature: Add {C}."
  return {
    name: subtypes.join(' ') || 'Token', colors, keywords: kws,
    typeLine: `Token ${artifact ? 'Artifact ' : ''}Creature — ${subtypes.join(' ')}`, power: p, toughness: t, text: [kws.join(', '), ...quoted].filter(Boolean).join('\n'),
  };
}

const VERBS = 'draw|lose|gain|discard|sacrifice|mill|create|put|scry|surveil|untap|return|search|exile|destroy|investigate|proliferate|add';
/** "Target player draws", "you lose", "Each player discards", "Then shuffle" -> imperative form the rules use. */
const norm = s => s.replace(/\.$/, '').trim()
  .replace(/^then /i, '')
  .replace(/^as an additional cost to cast (?:this spell|~), /i, '')
  .replace(new RegExp(`^(?:you|target player|each player) (?=(?:${VERBS})s?\\b)`, 'i'), '')
  .replace(new RegExp(`^(${VERBS})s\\b`, 'i'), '$1');

function sentence(s) {
  if (/^target player (?:mills|discards|sacrifices|reveals|exiles)\b/i.test(s.trim())) return [none('Gegner')];
  let t = norm(s), per = null, m;
  // "Create X tokens, where X is the number of Goblins you control" / "Draw a card for each opponent"
  if ((m = t.match(/^(.+?),? where X is the number of (.+)$/i))) { per = m[2]; t = m[1].replace(/\bX\b/, '1'); }
  else if ((m = t.match(/^(.+?) for each (.+)$/i))) { per = m[2]; t = m[1]; }
  if (per && /\b(who|that|with|without|among|than|beyond|attacking|tapped|this way|damage)\b/i.test(per)) return null;
  for (const [re, fn] of RULES) {
    const r = t.match(re);
    if (r) { const step = fn(r); if (step) return [per ? { ...step, per } : step]; }
  }
  if (per) return null;
  // "Target player draws two cards and loses 2 life", "Draw two cards, then discard a card" -> in text order
  const parts = t.split(new RegExp(`,? and (?=(?:you |each opponent )?(?:${VERBS}|loses|gains|draws|discards)\\b)|,? then `, 'i'));
  if (parts.length > 1) {
    const steps = parts.map(sentence);
    if (steps.every(Boolean)) return steps.flat();
  }
  return null;
}

const NOISE = /^(?:they|it) can't be regenerated\.?$|^activate (?:only|this ability only)\b/i;

/** Effect text -> steps. `src` is the source object id (used for "~"). */
export function effectSteps(text, src) {
  const t = (text || '').trim();
  if (!t) return [];
  if (t.includes('•')) { // modal: "Choose one — • A. • B."
    const [head, ...options] = t.split('•').map(x => x.trim());
    const m = head.match(/choose (one or both|one or more|any number|one|two|three)\b/i);
    if (m && options.length) {
      const w = m[1].toLowerCase(), many = /or|any/.test(w);
      return [{ op: 'mode', n: w === 'one or both' ? 2 : many ? options.length : num(w), upTo: many, options, steps: options.map(o => effectSteps(o, src)), text: head.replace(/\s*—\s*$/, ''), src }];
    }
  }
  if (/\bchoose (one|two|three|any number)\b|•/i.test(t)) return [{ op: 'manual', text: t, src }];
  // sentences; a quoted ability ("Sacrifice ~: Add {C}.") stays inside its sentence
  const sents = t.match(/(?:[^."]|"[^"]*")+(?:\.(?=\s|$)|$)/g).map(s => s.trim()).filter(s => s && !NOISE.test(s));
  const steps = [];
  const manual = s => {
    const last = steps.at(-1);
    if (last?.op === 'manual') last.text += ' ' + s; else steps.push({ op: 'manual', text: s, src });
  };
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i], ifYouDo = /^if you do, /i.test(sents[i + 1] || '');
    let m;
    if ((m = s.match(/^you may pay ((?:\{[^}]+\})+)\.?$/i)) && ifYouDo) {
      const rest = sents[++i].replace(/^if you do, /i, '');
      steps.push({ op: 'mayPay', cost: m[1], then: effectSteps(rest, src), text: `${s} ${sents[i]}`, src });
      continue;
    }
    if ((m = s.match(/^you may (.+)$/i))) {
      const inner = sentence(m[1]);
      if (inner) {
        const text = ifYouDo ? `${s} ${sents[i + 1]}` : s;
        const rest = ifYouDo ? effectSteps(sents[++i].replace(/^if you do, /i, ''), src) : [];
        steps.push({ op: 'may', text, then: [...inner.map(st => ({ ...st, src })), ...rest], src });
        continue;
      }
    }
    const r = sentence(s);
    if (r) steps.push(...r.map(st => ({ ...st, src }))); else manual(s);
  }
  return steps;
}
