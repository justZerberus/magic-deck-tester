// Oracle text analysis: turns Scryfall card text into rule hooks
// (mana abilities, activated/loyalty abilities, triggers, untap and enter rules).
import { parseCost, parseAdd, COLORS as COLORS_ALL } from './mana.js';
import { effectSteps, amount, filterOk, ABILITY_WORD } from './effects.js';

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export const num = w => NUM[String(w).toLowerCase()] ?? (/^\d+$/.test(w) ? +w : null);

const BASIC = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'land', 'planeswalker', 'sorcery', 'kindred', 'tribal'];
export const PERMANENT_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker'];
const SUPER = ['basic', 'legendary', 'snow'];
const STOP = new Set(['a', 'an', 'another', 'one', 'or', 'more', 'other', 'you', 'control', 'under', 'your', 'and', 'card', 'cards',
  'spell', 'spells', 'with', 'the', 'of', 'that', 'each', 'first', 'second', 'third', 'this', 'turn', 'all', 'from', 'in', 'among']);

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace self references (full name, short legendary name, "this creature") with "~". */
export function selfRefs(text, name) {
  const names = [name, name.split(',')[0], name.split(' of the ')[0]].filter((n, i, a) => n && a.indexOf(n) === i).sort((a, b) => b.length - a.length);
  let t = text;
  for (const n of names) t = t.replace(new RegExp(`\\b${esc(n)}\\b`, 'g'), '~');
  return t.replace(/\bthis (creature|artifact|enchantment|land|planeswalker|permanent|card|spell|battle|equipment|vehicle|aura|saga|token)\b/gi, '~');
}

const COLOR_WORD = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const COLOR_RE = /\b(white|blue|black|red|green|multicolored|monocolored|colorless)\b/gi;

/** typeMatch plus colour words ("red spell", "white creatures"); `colors` are the object's colours. */
export function cardMatch(typeLine, colors, filter, isToken = false) {
  const words = filter.toLowerCase().split(/[\s,]+/);
  const want = words.map(w => COLOR_WORD[w]).filter(Boolean);
  if (want.length && !want.some(c => colors.includes(c))) return false;
  if (words.includes('multicolored') && colors.length < 2) return false;
  if (words.includes('monocolored') && colors.length !== 1) return false;
  if (words.includes('colorless') && colors.length) return false;
  return typeMatch(typeLine, filter.replace(COLOR_RE, ' '), isToken);
}

export const KEYWORDS = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink',
  'menace', 'reach', 'shroud', 'trample', 'vigilance', 'infect', 'defender'];
/** "flying and first strike" -> ['flying','first strike'], or null if anything else is in the list. */
export function kwList(text) {
  const l = text.toLowerCase().split(/,? and |, /).map(x => x.trim()).filter(Boolean);
  return l.every(k => KEYWORDS.includes(k) || /^(protection from .+|hexproof from .+|ward \S+|\w+walk|riot|fear|intimidate|skulk|changeling)$/.test(k)) ? l : null;
}

/** Static p/t and keyword bonus ("Other Goblins you control get +1/+1", "Equipped creature has trample", "… for each artifact you control"). */
function staticOf(other, subject, p, t, kwText, perText) {
  const kw = kwText ? kwList(kwText) : [];
  let s = subject.trim();
  const per = perText ? amount(perText) : null;
  if (!kw || (perText && !per)) return null;
  const o = per ? { per } : {};
  if (/^(equipped|enchanted) creature$/i.test(s)) return { who: 'attached', p, t, kw, ...o };
  if (s === '~') return { who: 'self', p, t, kw, ...o };
  const chosen = /\bof the chosen (?:creature )?type\b/i.test(s) ? ' of the chosen type' : /\bof the chosen color\b|\bthe chosen color\b/i.test(s) ? ' the chosen color' : '';
  s = s.replace(/\b(?:of )?the chosen (?:creature )?(?:type|color)\b/i, '').replace(/\s+/g, ' ').trim();
  if (/[~,:"•—]|\b(with|without|that|opponents?|blocking|tapped|untapped|power|toughness|target|chosen|named|equipped|enchanted|of|as|if)\b/i.test(s)) return null;
  if (!/creature|^(all |other |attacking )*[A-Z]\w+s\b/i.test(s)) return null;
  return { who: 'filter', other: !!other, attacking: /\battacking\b/i.test(s), filter: s.replace(/\b(all|each|attacking|creatures?)\b/gi, ' ') + chosen, p, t, kw, ...o };
}

/** Filter words a cost reduction may use: colours, card types (also non-), subtypes. */
const plainFilter = f => f.split(/[\s,]+/).filter(Boolean).every(w =>
  COLOR_WORD[w.toLowerCase()] || /^(and|or|multicolored|monocolored|colorless)$/i.test(w) ||
  CARD_TYPES.includes(w.toLowerCase().replace(/^non-?/, '')) || /^[A-Z]/.test(w));

const singular = w => w.replace(/ves$/, 'f').replace(/ies$/, 'y').replace(/s$/, '');

/** Does a type line satisfy a filter phrase like "basic Forest or Island", "nontoken creature", "another Goblin"?
 * Card types and subtypes must all match ("Goblin creature", "artifact creature") unless the phrase says "or". */
export function typeMatch(typeLine, filter, isToken = false) {
  const tl = typeLine.toLowerCase().replace(/[—-]/g, ' ').split(/\s+/);
  const has = w => tl.includes(w) || tl.includes(singular(w));
  const types = [], subs = [], any = /\bor\b/i.test(filter);
  for (const w of filter.replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean)) {
    const lw = w.toLowerCase();
    if (lw === 'nontoken') { if (isToken) return false; continue; }
    if (lw === 'token' || lw === 'tokens') { if (!isToken) return false; continue; }
    if (/^non-?[a-z]{3,}/.test(lw)) { if (has(lw.replace(/^non-?/, ''))) return false; continue; }
    if (SUPER.includes(lw)) { if (!has(lw)) return false; continue; }
    if (lw === 'permanent' || lw === 'permanents') types.push(PERMANENT_TYPES.some(has));
    else if (CARD_TYPES.includes(singular(lw)) || CARD_TYPES.includes(lw)) types.push(has(lw));
    else if (/^[A-Z]/.test(w) && !STOP.has(lw)) subs.push(has(lw));
  }
  const ok = l => !l.length || (any ? l.some(Boolean) : l.every(Boolean));
  return ok(types) && ok(subs);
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
  [/^when you cast ~/i, 'castSelf', true],
  [/^whenever ~ becomes tapped/i, 'tapped', true],
  [/^whenever (equipped|enchanted) creature (?:attacks|attacks or blocks)\b/i, 'attack', 'attached'],
  [/^when(?:ever)? (equipped|enchanted) creature dies\b/i, 'dies', 'attached'],
  [/^whenever (equipped|enchanted) creature deals (?:combat )?damage to (?:a player|an opponent)/i, 'combatDamage', 'attached'],
  [/^whenever ~ attacks or blocks/i, 'attack', true],
  [/^whenever ~ deals (?:combat )?damage to (?:a player|an opponent)/i, 'combatDamage', true],
  [/^whenever you cycle or discard (?:a|another) (.*?)cards?/i, 'discard'],
  [/^whenever you play a land/i, 'playLand'],
  [/^whenever you lose life/i, 'loseLife'],
  [/^whenever (?:a|another) player casts (.+?)spell/i, 'cast'],
  [/^whenever you cast your (first|second|third) spell each turn/i, 'castNth'],
  [/^when(?:ever)? ~ is put into (?:a|your) graveyard from the battlefield/i, 'toGrave', true],
  [new RegExp(`^whenever ${Q} (.+?) is put into (?:a|your) graveyard from the battlefield`, 'i'), 'toGrave'],
  [new RegExp(`^whenever (?:you|a player) sacrifices? ${Q} (.+?)(?:,| or )`, 'i'), 'sacrifice'],
  [new RegExp(`^whenever ${Q} (.+?) is sacrificed(?=,)`, 'i'), 'sacrifice'],
  // shortcut: "sacrificed or destroyed" counts every move to the graveyard from the battlefield
  [new RegExp(`^whenever ${Q} (.+?) is (?:sacrificed or destroyed|destroyed)`, 'i'), 'toGrave'],
  [/^whenever you discard (?:a|one or more) (.*?)cards?/i, 'discard'],
  [/^whenever you create (?:a|one or more) (.*?)tokens?/i, 'createToken'],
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
  [/^whenever you cast (.+?spells?(?: of the chosen type)?)/i, 'cast'],
  [/^whenever you draw (?:a card|your (second) card each turn)/i, 'draw'],
  [/^whenever you gain life/i, 'gainLife'],
  [/^whenever an opponent loses life/i, 'oppLoseLife'],
];

/** "At the beginning of your upkeep, if ~ is tapped, it deals 1 damage to you." -> trigger hook */
export function parseTrigger(line) {
  for (const [re, step] of STEP_TRIGGERS) {
    const m = line.match(re);
    if (m) return withEffect({ step, raw: line }, line, m[0].length);
  }
  for (const [re, ev, self] of EVENT_TRIGGERS) {
    const m = line.match(re);
    if (m) return withEffect({ ev, self: self === true, attached: self === 'attached', filter: self ? '' : (m[1] || ''), batch: /^when(ever)? one or more/i.test(line), raw: line }, line, m[0].length);
  }
  return null;
}

function withEffect(t, line, from) {
  const i = line.indexOf(', ', from);
  let effect = i < 0 ? '' : line.slice(i + 2);
  const cond = effect.match(/^if ([^,]+), (.+)$/i);
  if (cond) { t.cond = cond[1]; effect = cond[2]; }
  t.effect = effect.charAt(0).toUpperCase() + effect.slice(1);
  if (/\b~ from your graveyard\b/i.test(effect) || /\bif ~ is in your graveyard\b/i.test(line)) t.zone = 'graveyard'; // Bloodghast: triggers from the graveyard
  if (t.filter) t.filter = t.filter.replace(/\bspells?\b/gi, '').trim();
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
const KEYWORD_LINE = /^(gift|spree|rebound|riot|exalted|prowess|annihilator|partner|companion|devoid|changeling|flashback|cycling|\w+cycling|kicker|multikicker|buyback|overload|cascade|storm|split second|convoke|delve|affinity|replicate|retrace|jump-start|escape|foretell|entwine|spectacle|surge|madness|miracle|suspend|ward|equip|enchant|~ costs|~ can't be countered|this spell costs)\b/i;

/** Spell lines that change how it's cast, not what it does. */
const SPELL_ONLY = /^if you control a commander, you may cast ~ without paying its mana cost\.?$|^(?:gift|spree)\b/i;
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };

/** Replacement effects the engine applies: token/counter doublers, extra counters, doubled life gain. */
const REPLACEMENTS = [
  [/^if (?:an effect would create one or more tokens under your control, it creates|one or more tokens would be created under your control,) twice that many of those tokens(?: are created)? instead\.?$/i, 'tokens2'],
  [/^if (?:an effect would put one or more counters on a permanent you control, it puts|one or more counters would be put on a permanent you control,) twice that many of those counters on that permanent instead\.?$/i, 'counters2'],
  [/^if one or more \+1\/\+1 counters would be put on a creature you control, twice that many \+1\/\+1 counters are put on (?:it|that creature) instead\.?$/i, 'plus2'],
  [/^if one or more \+1\/\+1 counters would be put on (?:a creature|a permanent|an artifact or creature) you control, that many plus one \+1\/\+1 counters are put on (?:it|that creature|that permanent) instead\.?$/i, 'plus1'],
  [/^if you would gain life, you gain twice that much life instead\.?$/i, 'life2'],
  [/^if you would draw a card while your library has no cards in it, you win the game instead\.?$/i, 'labman'],
  // damage to opponents (Ojer Axonil, Torbran, Angrath's Marauders, Dictate of the Twin Gods, Fiery Emancipation, City on Fire)
  [/^if a red source you control would deal an amount of noncombat damage less than ~'s power to an opponent, that source deals damage equal to ~'s power instead\.?$/i, 'dmgRedPower'],
  [/^if a red source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus 2 instead\.?$/i, 'dmgRedPlus2'],
  [/^if a source (?:you control )?would deal damage to a permanent or player, it deals double that damage(?: to that permanent or player)? instead\.?$/i, 'dmg2'],
  [/^if a source you control would deal damage to a permanent or player, it deals triple that damage(?: to that permanent or player)? instead\.?$/i, 'dmg3'],
  [/^if (?:an artifact or creature|a permanent|a creature) entering(?: the battlefield)? causes a triggered ability of (?:a|another) permanent you control to trigger, that ability triggers an additional time\.?$/i, 'etb2'],
];

/** Lines with no effect in a goldfish game: they only restrict or punish opponents, or are about blocking/targeting. */
export const GOLDFISH_NOOP = new RegExp([
  "\\b(?:your )?opponents?(?:'s?)? (?:can't|cast|control|draws?|casts|activates?|plays?|searches|attacks?|discards?|sacrifices?|creates?|cycles?|gains?|may)\\b",
  '^whenever (?:a|an|another|one or more) (?:creature|permanent|player|spell|nontoken creature)s? (?:an opponent controls|your opponents control|you don\'t control)',
  "^at the beginning of each opponent's", '^whenever (?:a|another) player\\b(?! casts)', '^whenever (?:a creature|one or more creatures) attacks? you',
  "can't be blocked|can't block|attacks each (?:combat|turn) if able|blocks each (?:combat|turn) if able|can block|must be blocked|unblockable",
  "can't be countered|can't be the targets?|hexproof|shroud|protection from|phases? out|^ward\\b|^flash$|as though (?:it|they) had flash",
  "^prevent all|damage can't be prevented|^you can't lose the game|^creatures can't attack|^each creature can't|^spells you control can't",
  '^~ can be your commander', "^untap all (?:permanents|creatures|lands) you control during each other player's untap step",
  "^if a (?:card|creature|source) (?:an opponent|you don't)", "^players can't", '^each player can\'t', "^during your turn, (?:your )?opponents",
  "^if an opponent would", "^creatures your opponents control", "^(?:cards|permanents|spells) your opponents (?:own|control|cast)",
  "during each other player's untap step", '^play with the top card of your library revealed', '\\ban opponent owns\\b', '\\bspell or ability\\b',
].join('|'), 'i');

/** "Lands you control have "{T}: Add one mana of any color."" -> abilities granted to matching permanents. */
function grantOf(other, subject, texts) {
  const s = subject.trim();
  if (/^(equipped|enchanted) creature$/i.test(s)) return { who: 'attached', texts };
  if (s === '~') return { who: 'self', texts };
  const f = s.replace(/^each /i, '').replace(/ you control$/i, '');
  if (!filterOk(f) || /\b(opponents?|target)\b/i.test(f)) return null;
  return { who: 'filter', other: !!other, filter: f, texts };
}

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
    .map(l => l.replace(/\s*\([^)]*\)/g, '').trim()).filter(Boolean)
    .reduce((ls, l) => (l.startsWith('•') && ls.length ? ls[ls.length - 1] += ' ' + l : ls.push(l), ls), []); // modes belong to their "Choose one —" line
  const a = {
    types, subtypes, kw, lines, mana: [], abilities: [], loyalty: [], triggers: [],
    noUntap: false, mayNotUntap: false, entersTapped: null, entersCounters: null, noMaxHand: false, extraLands: 0,
    cycling: null, equip: null, flashback: null, enchant: null, statics: [], reductions: [], unknown: [], noop: [],
    grants: [], repl: [], chapters: [], choose: null, cda: null, manaTrig: [], playTop: null, skipDraw: false,
    enterDiscard: null, leyline: false, freeIfCommander: false, kicker: null, cascade: kw.has('cascade'), selfReduce: null,
    spellText: lines.filter(l => !KEYWORD_LINE.test(l) && !SPELL_ONLY.test(l)).join(' '),
  };
  a.permanent = types.some(t => PERMANENT_TYPES.includes(t));
  if (kw.has('affinity')) { const af = (face.text || '').match(/Affinity for (\w+)/i); if (af) a.selfReduce = { n: 1, per: { k: 'bf', filter: af[1] } }; }
  const basics = subtypes.filter(s => BASIC[s]);
  if (types.includes('land') && basics.length) a.mana.push({ cost: parseCostText('{T}'), costText: '{T}', options: basics.map(b => [BASIC[b]]), side: '' });

  for (const line of lines) {
    let m, st, gr;
    if ((m = line.match(/^((?:I|II|III|IV|V|VI)(?:, (?:I|II|III|IV|V|VI))*) — (.+)$/))) { // saga chapters
      a.chapters.push({ n: m[1].split(', ').map(r => ROMAN[r]), effect: m[2] });
      continue;
    }
    let body = line.replace(ABILITY_WORD, ''); // ability word ("Landfall — ")
    if ((m = body.match(/\bas (?:~|it) enters(?: the battlefield)?, (?:you )?choose (?:a|an) (.+?)\.?$/i))) {
      a.choose = m[1].replace(/\.$/, '');
      body = body.slice(0, m.index).trim();
      if (!body) continue;
    }
    if ((m = body.match(/^kicker ((?:\{[^}]+\})+)$/i))) a.kicker = parseCost(m[1]);
    else if ((m = body.match(/^enchant (.+)$/i))) a.enchant = m[1];
    else if ((m = body.match(/^each spell you cast that's (.+?) costs \{(\d+)\} less to cast\.?$/i)) && plainFilter(m[1])) a.reductions.push({ filter: m[1], n: +m[2] });
    else if ((m = body.match(/^(.*?)spells(?: you cast)?( of the chosen type)? cost \{(\d+)\} (less|more) to cast\.?$/i)) && plainFilter(m[1])) {
      a.reductions.push({ filter: m[1].trim() + (m[2] ? ' of the chosen type' : ''), n: m[4].toLowerCase() === 'less' ? +m[3] : -m[3] });
    }
    else if (/^this ability triggers only once each turn\.?$/i.test(body) && a.triggers.length) a.triggers.at(-1).once = true;
    else if ((m = body.match(/^~ costs \{(\d+|X)\} less to cast(?:,? for each (.+?)|, where X is (.+?))\.?$/i)) && amount(m[2] || m[3])) a.selfReduce = { n: m[1] === 'X' ? 1 : +m[1], per: amount(m[2] || m[3]) };
    else if ((m = body.match(/^(other )?(.+?) gets? ([+-]\d+)\/([+-]\d+)(?: and (?:has|have) ([^"]+?))?(?: for each (.+?))?\.?$/i)) && (st = staticOf(m[1], m[2], +m[3], +m[4], m[5], m[6]))) a.statics.push(st);
    // Anger, Wonder, Brawn: "As long as ~ is in your graveyard and you control a Mountain, creatures you control have haste."
    else if ((m = body.match(/^as long as ~ is in your graveyard(?: and (you control .+?))?, (other )?(.+?) (?:has|have) ([^"]+?)\.?$/i)) && (st = staticOf(m[2], m[3], 0, 0, m[4]))) a.statics.push({ ...st, zone: 'graveyard', cond: m[1] || null });
    // The Reaver Cleaver: "Equipped creature gets +1/+1 and has trample and "Whenever this creature deals combat damage …""
    else if ((m = body.match(/^(other )?(.+?) (?:gets? ([+-]\d+)\/([+-]\d+) and )?(?:has|have) (?:([^"]+?),? and )?("[^"]+"(?:,? and "[^"]+")*)\.?$/i)) && (m[3] || m[5])
      && (st = staticOf(m[1], m[2], +(m[3] || 0), +(m[4] || 0), m[5] || '')) && (gr = grantOf(m[1], m[2], [...m[6].matchAll(/"([^"]+)"/g)].map(x => x[1])))) { a.statics.push(st); a.grants.push(gr); }
    else if ((m = body.match(/^(other )?(.+?) (?:has|have) ([^"]+?)\.?$/i)) && (st = staticOf(m[1], m[2], 0, 0, m[3]))) a.statics.push(st);
    else if ((m = body.match(/^(other )?(.+?) (?:has|have) ("[^"]+"(?:,? and "[^"]+")*)\.?$/i)) && (st = grantOf(m[1], m[2], [...m[3].matchAll(/"([^"]+)"/g)].map(x => x[1])))) a.grants.push(st);
    else if ((m = body.match(/^each (land|creature|nonland permanent) is (?:a|an) (\w+) in addition to its other (?:land |creature )?types\.?$/i))) a.grants.push({ who: 'filter', filter: m[1], types: [m[2]] });
    else if (/^lands you control are every basic land type in addition to their other types\.?$/i.test(body)) a.grants.push({ who: 'filter', filter: 'land', types: Object.keys(BASIC) });
    else if (/^~ is (?:the chosen type|every creature type) in addition to its other types\.?$/i.test(body)) a.grants.push({ who: 'self', types: ['chosen'] });
    else if ((m = body.match(/^~'s power and toughness are each equal to (.+?)\.?$/i)) && amount(m[1])) a.cda = { p: amount(m[1]), t: amount(m[1]) };
    else if ((m = body.match(/^~'s power is equal to (.+?)\.?$/i)) && amount(m[1])) a.cda = { p: amount(m[1]) };
    else if ((st = REPLACEMENTS.find(([re]) => re.test(body)))) a.repl.push(st[1]);
    else if ((m = body.match(/^whenever (enchanted (?:land|forest|plains|island|swamp|mountain)|a land you control|you tap (?:a|an) (.+?) for mana|(?:a|an) (.+?) you control is tapped for mana)(?: is tapped for mana)?, (?:(?:its controller|you) )?adds? (?:an )?additional (.+?)(?: to (?:your|their) mana pool)?\.?$/i))) {
      a.manaTrig.push({ attached: /enchanted/i.test(m[1]), filter: m[2] || m[3] || (/land/i.test(m[1]) ? 'land' : ''), add: m[4] });
    }
    else if ((m = body.match(/^you may (play lands|cast spells|play lands and cast spells|cast (.+?) spells|play cards)(?: and (?:play lands|cast spells))? from the top of your library\.?( if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.?)?$/i))) {
      a.playTop = { lands: /lands|cards/i.test(m[1]) || /lands/i.test(body.split('.')[0]), spells: /spells|cards/i.test(body.split('.')[0]) ? (m[2] || '') : null, life: !!m[3] };
    }
    else if (/^you may play lands from your graveyard\.?$/i.test(body)) a.playGrave = true;
    else if ((m = body.match(/^(?:you may have ~ enter(?: the battlefield)? as|as ~ enters(?: the battlefield)?, you may have it become) a copy of (?:any|a|an) (.+?)(?: on the battlefield)?(?: until end of turn)?(?:,? except (.+?))?\.?$/i)) && filterOk(m[1].replace(/ you control$/i, ''))) {
      a.entersCopy = { filter: m[1], except: m[2] || '' };
    }
    else if (/^when ~ enters, if it's on the battlefield, it loses "enchant creature card in a graveyard"/i.test(body) && /graveyard/i.test(a.enchant || '')) a.reanimate = true; // Animate Dead family
    else if (a.reanimate && /^when ~ leaves the battlefield, (?:that creature's controller sacrifices it|sacrifice that creature)\.?$/i.test(body)) continue;
    else if (/^you may look at the top card of your library(?: any time)?\.?$/i.test(body)) a.noop.push(line);
    else if (/^if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.?$/i.test(body) && a.playTop) a.playTop.life = true;
    else if (/^skip your draw step\.?$/i.test(body)) a.skipDraw = true;
    else if ((m = body.match(/^if ~ would enter(?: the battlefield)?, you may discard (?:a|an) (.+?) card instead\. if you do, put ~ onto the battlefield\. if you don't, put it into its owner's graveyard\.?$/i))) a.enterDiscard = m[1];
    else if (/^if ~ is in your opening hand, you may begin the game with it on the battlefield\.?$/i.test(body)) a.leyline = true;
    else if (/^if you control a commander, you may cast ~ without paying its mana cost\.?$/i.test(body)) a.freeIfCommander = true;
    else if (/^~ doesn't untap during your untap step\.?$/i.test(body)) a.noUntap = true;
    else if (/^you may choose not to untap ~ during your untap step/i.test(body)) a.mayNotUntap = true;
    else if (/^you have no maximum hand size/i.test(body)) a.noMaxHand = true;
    else if ((m = body.match(/^you may play (an|one|two|three) additional lands? on each of your turns/i))) a.extraLands += num(m[1]);
    else if ((m = body.match(/^when(?:ever)? ~ enters or (attacks|dies), (.+)$/i))) a.triggers.push(parseTrigger(`When ~ enters, ${m[2]}`), parseTrigger(`Whenever ~ ${m[1]}, ${m[2]}`));
    else if (!a.permanent && /^at the beginning of (?:the|your) next\b/i.test(body)) continue; // delayed trigger: part of the spell's effect (Pacts)
    else if (/^(when|whenever|at)\b/i.test(body)) { const t = parseTrigger(body); if (t) a.triggers.push(t); else (GOLDFISH_NOOP.test(body) ? a.noop : a.unknown).push(line); }
    else if (/^~ enters(?: the battlefield)? tapped(?:\.|$)/i.test(body)) a.entersTapped = { always: true }; // also "… tapped. As it enters, choose a color …"
    else if ((m = body.match(/^~ enters(?: the battlefield)? with (\w+) (\+1\/\+1|\w+) counters? on it/i))) { if (m[2] === '+1/+1') a.entersCounters = m[1]; else a.entersOther = { n: m[1], kind: m[2].toLowerCase() }; }
    else if ((m = body.match(/^~ enters(?: the battlefield)? tapped unless (.+?)\.?$/i))) a.entersTapped = { unless: m[1] };
    else if ((m = body.match(/^as ~ enters(?: the battlefield)?, you may pay (\d+) life\. if you don't, it enters(?: the battlefield)? tapped\.?$/i))) a.entersTapped = { payLife: +m[1] };
    else if ((m = body.match(/^as ~ enters(?: the battlefield)?, you may reveal (?:a|an) (.+?) card from your hand\. if you don't, ~ enters(?: the battlefield)? tapped\.?$/i))) a.entersTapped = { reveal: m[1] };
    else if ((m = body.match(/^([\w ]*?)cycling ((?:\{[^}]+\})+)$/i))) a.cycling = { cost: parseCost(m[2]), type: m[1] || null };
    else if ((m = body.match(/^equip ((?:\{[^}]+\})+)$/i))) a.equip = parseCost(m[1]);
    else if ((m = body.match(/^flashback ((?:\{[^}]+\})+)$/i))) a.flashback = parseCost(m[1]);
    else if ((m = body.match(/^([+−-]?(?:\d+|X)):\s*(.+)$/))) a.loyalty.push({ delta: m[1].replace('−', '-'), effect: m[2] });
    else if ((m = body.match(/^([^:"]+?):\s*(.+)$/)) && looksLikeCost(m[1])) {
      const cost = parseCostText(m[1]);
      let effect = m[2], reduce = null, r;
      if ((r = effect.match(/\s*This ability costs \{(\d+)\} less to activate for each (.+?)\.$/i)) && amount(r[2])) { reduce = { n: +r[1], per: amount(r[2]) }; effect = effect.slice(0, r.index); }
      const add = effect.match(/^add ([^.]+)\.?\s*(.*)$/i);
      if (add && !/target/i.test(effect)) a.mana.push({ cost, costText: m[1], add: add[1], options: null, side: add[2] });
      else a.abilities.push({ cost, costText: m[1], effect, reduce, sorcery: /activate only as a sorcery/i.test(effect), hand: /^channel\b/i.test(line) || cost.discardSelf });
    }
    else if (GOLDFISH_NOOP.test(body)) a.noop.push(line);
    else if (a.permanent && !KEYWORD_LINE.test(body) && !isKeywordLine(body, kw)) a.unknown.push(line);
  }
  cache.set(face, a);
  return a;
}

/** "Flying, haste" / "Protection from red" / "Equip {2}": a line made only of the card's keywords. */
const isKeywordLine = (line, kw) => line.split(/[,;] /).every(p => [...kw].some(k => p.toLowerCase().startsWith(k)));

/** Text the engine would not carry out by itself (coverage tool and tests): unknown lines and manual steps. */
export function unhandled(a) {
  const out = [...a.unknown];
  const manual = steps => steps.flatMap(st => (st.op === 'manual' ? [st.text]
    : ['then', 'else', 'yes', 'no', 'win', 'lose', 'steps'].flatMap(k => (st[k] || []).flatMap(x => manual(Array.isArray(x) ? x : [x])))));
  const fx = (t, x) => manual(effectSteps(x ? t.replace(/\bX\b/g, '1') : t)); // X paid as a cost is known when it resolves
  if (!a.permanent) out.push(...fx(a.spellText, true));
  for (const t of a.triggers) out.push(...fx(t.effect));
  for (const ch of a.chapters) out.push(...fx(ch.effect));
  for (const ab of a.abilities) out.push(...fx(ab.effect, ab.cost.mana.includes('X')));
  for (const ab of a.loyalty) out.push(...fx(ab.effect, ab.delta.includes('X')));
  for (const ab of [...a.abilities, ...a.mana]) for (const part of ab.cost.other) out.push(...fx(part));
  for (const ab of a.mana) if (!manaOptions(ab, COLORS_ALL)) out.push(...fx(`Add ${ab.add}`));
  for (const g of a.grants) for (const t of g.texts || []) out.push(...unhandled(analyze({ name: '', typeLine: 'Artifact', text: t }))); // granted to a permanent
  return out;
}

/** Mana ability options, resolving "commander's color identity". */
export const manaOptions = (ab, identity) => ab.options || (ab.add ? parseAdd(ab.add, identity) : null);
