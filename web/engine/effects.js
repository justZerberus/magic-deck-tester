// Effect text -> engine steps, in the order the text gives them. Sentences we understand run automatically,
// sentences that only touch opponents become "no effect" notes (goldfish opponents have nothing),
// everything else becomes a "manual" step the player carries out by hand.
import { num, kwList, GOLDFISH_NOOP } from './cards.js';
import { parseAdd } from './mana.js';

const N = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const TOKEN_KINDS = 'treasure|clue|food|blood|gold|powerstone|map|junk|lander|shard|incubator';
const COLOR_WORDS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const KIND = '(\\+1/\\+1|-1/-1|[a-z]+)';
const IT = '(?:it|that creature|that card|that permanent|that token|the token|that land|that artifact|the creature)';
// Goldfish opponents have no permanents, hands, libraries or spells: effects aimed only at them do nothing.
const AT_OPP = /\bopponents?\b|you don't control|another player|an opponent controls|defending player/i;
const OTHERS = /^(?:its controller|its owner|that player|their controller|that creature's controller|that land's controller|that permanent's controller|that spell's controller|the owner of|that card's owner|each other player|that opponent|they|their)\b/i;

const n = w => num(w);
/** "Landfall — ", "Sell Contraband — ": a short label before the real text (never "When …, choose one —"). */
export const ABILITY_WORD = /^(?!(?:When|Whenever|At|Choose|If|As|Until)\b)[A-Z][\w'-]*(?: [\w'-]+){0,3} — /;
/** "until end of turn" bonus; null if a granted ability isn't a plain keyword. */
const pump = (kwText, o) => { const kw = kwText ? kwList(kwText) : []; return kw && { op: 'pump', ...o, kw }; };
/** Choose cards in a zone, then run `then` on each of them (discard, sacrifice, return, target your creature …). */
const pick = (zone, filter, k, then, verb, o = {}) => ({ op: 'pick', zone, filter: filter.trim(), n: k, then, verb, ...o });
const none = what => ({ op: 'info', text: `${what}: zielt im Solo-Spiel auf Gegner – keine Wirkung` });
const OPP_SUFFIX = /,? (?:that )?(?:an opponent controls|you don't control|your opponents control|defending player controls|that player controls|target opponent controls)$/i;
/** Removal aimed at other players' permanents: at a table the caster picks targets among the other seats; solo it does nothing (game.js). */
const hit = (act, what, k, label, o = {}) => {
  const f = what.replace(OPP_SUFFIX, '').replace(/^(?:another|other) /i, '').replace(/\b(creature|artifact|enchantment|land|permanent|planeswalker)s\b/gi, '$1').trim();
  return /\b(spell|card|player|graveyard|library|hand|ability)\b/i.test(f) || !filterOk(f) ? none(label) : { op: 'hit', act, filter: f, n: k, label, ...o };
};
/** "Each opponent discards a card", "Target opponent sacrifices a creature": the other seats choose at a table. */
const oppDo = (one, verb, rest, label) => {
  let m;
  if (/^discards?$/i.test(verb) && (m = rest.match(new RegExp(`^${N} cards?( at random)?$`, 'i')))) return { op: 'oppDo', what: 'discard', n: n(m[1]), random: !!m[2], one, label };
  if (/^mills?$/i.test(verb) && (m = rest.match(new RegExp(`^${N} cards?$`, 'i')))) return { op: 'oppDo', what: 'mill', n: n(m[1]), one, label };
  if (/^sacrifices?$/i.test(verb) && (m = rest.match(new RegExp(`^${N} (.+?)(?: of (?:their|his or her) choice)?$`, 'i'))) && filterOk(m[2]) && /\b(creature|artifact|enchantment|land|permanent|planeswalker)s?$/i.test(m[2])) return { op: 'oppDo', what: 'sacrifice', n: n(m[1]), filter: m[2].replace(/s$/, ''), one, label };
  return none(label);
};
const note = text => ({ op: 'info', text });
const upTo = w => (w ? num(w.trim().split(' ').pop()) : null);
const self = to => ({ op: 'move', to, self: true });

/** Filters the engine can test on a permanent or card (types, colours, tapped, counters, power/mana value …). */
export const filterOk = f => !/\b(who|whose|than|among|this way|damage|named|attacking you|blocking|chosen player|don't|cast|its|their|from)\b|[",:]/i.test(f)
  && !/\bthat\b(?! share)/i.test(f) && !AT_OPP.test(f);

/** How to count "Goblins you control", "cards in your hand", "its power", "your devotion to black" …; null if unknown. */
export function amount(expr) {
  const e = String(expr).trim().replace(/\.$/, '').replace(/^(?:the )?(?:number|amount|total number) of /i, '');
  let m;
  if (/^opponents?(?: you have)?$/i.test(e)) return { k: 'opps' };
  if (/^cards? in (?:target opponent's|that player's|an opponent's) hand$/i.test(e)) return { k: 'oppHand' };
  if ((m = e.match(/^(?:its|that (?:creature|card|permanent|land|artifact|token)'s|the (?:sacrificed|exiled|discarded|returned|revealed|destroyed) (?:creature|card|permanent|artifact)'s|(?:the )?(?:creature|card)'s) (power|toughness|mana value)$/i))) return { k: 'it', prop: m[1].toLowerCase() };
  if ((m = e.match(/^the exiled card's (power|toughness|mana value)$/i))) return { k: 'linked', prop: m[1].toLowerCase() };
  if ((m = e.match(/^~'s (power|toughness)$/i))) return { k: 'self', prop: m[1].toLowerCase() };
  if ((m = e.match(/^(?:the )?greatest (power|toughness|mana value) among (.+?)$/i)) && filterOk(m[2].replace(/ you control$/i, ''))) return { k: 'max', prop: m[1].toLowerCase(), filter: m[2].replace(/ you control$/i, '') };
  if ((m = e.match(/^your devotion to (white|blue|black|red|green)(?: and (white|blue|black|red|green))?$/i))) return { k: 'devotion', colors: [m[1], m[2]].filter(Boolean).map(c => COLOR_WORDS[c.toLowerCase()]) };
  if ((m = e.match(/^(\+1\/\+1|-1\/-1|\w+) counters? on ~$/i))) return { k: 'counters', kind: m[1].toLowerCase() };
  if ((m = e.match(/^(.*?)cards? in your (hand|graveyard|library)$/i)) && filterOk(m[1])) return { k: 'zone', zone: m[2].toLowerCase(), filter: m[1] };
  if (/^basic land types? among lands you control$/i.test(e)) return { k: 'domain' };
  if (/^colors? among permanents you control$/i.test(e)) return { k: 'colors' };
  if (/^cards? you've drawn this turn$/i.test(e)) return { k: 'drawn' };
  if (/^spells? you've cast this turn$/i.test(e)) return { k: 'spells' };
  if (/^colors? in your commanders?'s? color identity$/i.test(e)) return { k: 'identity' };
  if ((m = e.match(/^(.+?) you control (with .+)$/i)) && filterOk(m[1]) && filterOk(m[2])) return { k: 'bf', filter: `${m[1]} ${m[2]}` };
  if ((m = e.match(/^(.+?) you control of the chosen type$/i)) && filterOk(m[1])) return { k: 'bf', filter: `${m[1]} of the chosen type` };
  if (/^(?:the greatest number of )?cards? (?:a player )?discarded this way$/i.test(e)) return { k: 'discarded' };
  if (/^(?:the )?life (?:lost|gained) this way$/i.test(e)) return { k: 'lost' };
  if ((m = e.match(/^(.+?) (?:you control|on the battlefield)$/i)) && filterOk(m[1])) return { k: 'bf', filter: m[1] };
  return null;
}

/** "Return it to the battlefield transformed under …" -> move step (it/self/attached). */
const who = w => (/^~$/.test(w) ? { self: true } : /^(?:equipped|enchanted) creature$/i.test(w) ? { attached: true } : { it: true });
const WHO = `(~|${IT.slice(3, -1)}|equipped creature|enchanted creature)`;

const RULES = [
  [/^(?:that creature's controller|its controller) sacrifices it$/i, () => ({ op: 'move', to: 'graveyard', sac: true, it: true })],
  [/^put your commander into your hand from the command zone$/i, () => pick('command', 'commander', 1, [{ op: 'move', to: 'hand', force: true }], 'Commander auf die Hand')],
  [/^(?:you )?lose the game$/i, () => ({ op: 'lose' })],
  [/^pay (\d+|X|one|two|three|four|five) life$/i, m => ({ op: 'life', n: -(num(m[1]) ?? 1) })],
  [new RegExp(`^draw ${N} additional cards?$`, 'i'), m => ({ op: 'draw', n: n(m[1]) })],
  [new RegExp(`^you and (?:target|each) opponent each draw ${N} cards?$`, 'i'), m => ({ op: 'draw', n: n(m[1]) })],
  [/^for each color among permanents you control, add one mana of that color$/i, () => ({ op: 'manaColors' })],
  [/^add (X|\w+) mana of any one color$/i, m => ({ op: 'manaAny', n: num(m[1]) ?? 1, one: true })],
  [/^add (X|\w+) mana in any combination of colors$/i, m => ({ op: 'manaAny', n: num(m[1]) ?? 1 })],
  [/^(?:you may )?cast (?:a|an|up to one) (.+?)(?: spell| card)?(?: with mana value (\d+) or less)? from (your hand|your graveyard|among (?:them|those cards|the exiled cards)) without paying its mana cost$/i,
    m => pick(/graveyard/i.test(m[3]) ? 'graveyard' : /among/i.test(m[3]) ? 'exile' : 'hand', `nonland ${m[1] === 'spell' ? '' : m[1]}${m[2] ? ` with mana value ${m[2]} or less` : ''}`, 1, [{ op: 'castFree' }], 'Kostenlos wirken', { upTo: true })],
  [/^exile the top (?:\w+ )?cards? of (?:that player's|target (?:opponent's|player's)|each opponent's) library$/i, () => none('Bibliothek des Gegners')],
  [/^return all attacking creatures to their owner's hand$/i, () => none('Angreifer der Gegner')],
  [/^look at (?:target (?:player|opponent)'s|each opponent's) hand$/i, () => none('Hand des Gegners')],
  [/^put all (.+?) cards? from all graveyards onto the battlefield under your control$/i, m => ({ op: 'moveAll', from: 'graveyard', filter: m[1], to: 'battlefield' })],
  [/^for each opponent, create (a|an|one|two) (\d+)\/(\d+) (.+?) creature tokens?(?: with (.+?))? that's tapped and attacking that player(?: or a planeswalker they control)?$/i, m => ({
    op: 'token', n: num(m[1]), attacking: true, perOpp: true, creature: creatureToken(m[2], m[3], m[4], m[5]),
  })],
  [/^(?:put|return) (?:up to one )?target (.+?) from a graveyard on top of its owner's library$/i, m => pick('graveyard', m[1].replace(/ cards?\b/i, ''), 1, [{ op: 'move', to: 'library', top: true }], 'Oben auf die Bibliothek')],
  [/^shuffle ~ into its owner's library$/i, () => [{ ...self('library'), top: false }, { op: 'shuffle' }]],
  [/^each (other )?((?:[\w-]+ )*?creature) you control((?: with [^,]+?)?) gets? ([+-]\d+)\/([+-]\d+)(?: and gains (.+?))? until end of turn$/i, m => pump(m[6], { other: !!m[1], filter: `${m[2]}${m[3]}`, p: +m[4], t: +m[5] })],
  [/^each creature gets ([+-](?:\d+|X))\/([+-](?:\d+|X)) until end of turn$/i, m => ({ op: 'pump', filter: 'creature', p: +m[1].replace('X', '1'), t: +m[2].replace('X', '1'), kw: [] })],
  [new RegExp(`^draw ${N} cards?$`, 'i'), m => ({ op: 'draw', n: n(m[1]) })],
  [new RegExp(`^gain ${N} life$`, 'i'), m => ({ op: 'life', n: n(m[1]) })],
  [new RegExp(`^lose ${N} life$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^(?:~|it|${IT.slice(3, -1)}) deals ${N} damage to you$`, 'i'), m => ({ op: 'life', n: -num(m[1]) })],
  [new RegExp(`^each opponent loses ${N} life$`, 'i'), m => ({ op: 'opp', n: n(m[1]) })],
  [new RegExp(`^(?:~|it|${IT.slice(3, -1)}) deals ${N} damage to each opponent$`, 'i'), m => ({ op: 'opp', n: n(m[1]), dmg: true })],
  [new RegExp(`^(?:~|it) deals ${N} damage to each (?:player|opponent and you)$`, 'i'), m => [{ op: 'opp', n: n(m[1]), dmg: true }, { op: 'life', n: -num(m[1]) }]],
  [new RegExp(`^(?:target|each) opponent loses ${N} life and you gain ${N} life$`, 'i'), m => [{ op: 'opp', n: n(m[1]), one: /^target/i.test(m[0]) }, { op: 'life', n: n(m[2]) }]],
  [new RegExp(`^target (?:opponent|player) loses ${N} life$`, 'i'), m => ({ op: 'opp', n: n(m[1]), one: true })],
  [new RegExp(`^(?:~|it|${IT.slice(3, -1)}) deals ${N} damage to (?:target (?:opponent|player)(?: or planeswalker)?|any (?:other )?target|target player or planeswalker|each of up to \\w+ targets|up to one target)$`, 'i'), m => ({ op: 'opp', n: n(m[1]), one: true, dmg: true })],
  [new RegExp(`^(?:~|it) deals ${N} damage to each creature(?: and each (player|planeswalker))?$`, 'i'), m => [{ op: 'damage', n: n(m[1]), filter: 'creature' }, ...(/player/i.test(m[2] || '') ? [{ op: 'opp', n: n(m[1]), dmg: true }, { op: 'life', n: -num(m[1]) }] : [])]],
  [new RegExp(`^(?:~|it) deals ${N} damage to each (other )?((?:non-?\\w+ )?creature(?: with(?:out)? flying)?|creature and planeswalker)$`, 'i'), m => ({ op: 'damage', n: n(m[1]), filter: `${m[2] || ''}${m[3]}` })],
  [new RegExp(`^(?:~|it) deals ${N} damage to (?:target creature you control|~|itself)$`, 'i'), m => (/target/.test(m[0])
    ? pick('battlefield', 'creature', 1, [{ op: 'damage', n: n(m[1]) }], 'Schaden') : { op: 'damage', n: n(m[1]), self: true })],
  [new RegExp(`^create ${N} (tapped )?(${TOKEN_KINDS}) tokens?$`, 'i'), m => ({ op: 'token', kind: m[3].toLowerCase(), n: n(m[1]), tapped: !!m[2] })],
  [new RegExp(`^create (?:a|an) (${TOKEN_KINDS}) token or (?:a|an) (${TOKEN_KINDS}) token$`, 'i'), m => ({ op: 'mode', n: 1, options: [m[1], m[2]].map(k => `${k[0].toUpperCase()}${k.slice(1)}`), steps: [[{ op: 'token', kind: m[1].toLowerCase(), n: 1 }], [{ op: 'token', kind: m[2].toLowerCase(), n: 1 }]], text: 'Spielstein wählen' })],
  [new RegExp(`^create ${N} (\\d+)/(\\d+) (.+?) creature tokens?(?: with (.+?))? (?:that are|that's|that is) tapped and attacking$`, 'i'), m => ({
    op: 'token', n: n(m[1]), attacking: true, creature: creatureToken(m[2], m[3], m[4], m[5]),
  })],
  [/^investigate(?: (twice))?$/i, m => ({ op: 'token', kind: 'clue', n: m[1] ? 2 : 1 })],
  [new RegExp(`^create ${N} (tapped )?(?:legendary )?(\\d+|X)/(\\d+|X) (.+?) (?:artifact |enchantment )?creature tokens?(?: named [^.]+?)?(?: with (.+))?$`, 'i'), m => ({
    op: 'token', n: n(m[1]), tapped: !!m[2], creature: creatureToken(m[3], m[4], m[5], m[6]), x: m[3] === 'X' || m[4] === 'X',
  })],
  [new RegExp(`^create a token that's a copy of (?:target |another target |up to one target )?(.+?)(?:, except (?:it|the token) (?:isn't legendary|has haste|is a \\d+/\\d+[^.]*|isn't legendary and has haste))?$`, 'i'), m => {
    const what = m[1], o = /isn't legendary/i.test(m[0]) ? { nonLegendary: true } : {}, haste = /has haste/i.test(m[0]);
    const extra = haste ? [{ op: 'gain', kw: ['haste'], it: true }] : [];
    if (/^(~|it|that creature|that card|that permanent|equipped creature|enchanted creature)$/i.test(what)) return [{ op: 'copy', ...who(what), ...o }, ...extra];
    return AT_OPP.test(what) ? none('Kopieren') : pick('battlefield', what.replace(/^target /i, ''), 1, [{ op: 'copy', ...o }, ...extra], 'Kopieren');
  }],
  [/^populate$/i, () => pick('battlefield', 'creature token', 1, [{ op: 'copy' }], 'Bevölkern')],
  [new RegExp(`^amass (\\w+) ${N}$`, 'i'), m => ({ op: 'amass', type: m[1], n: n(m[2]) })],
  [/^untap ~$/i, () => ({ op: 'untapSelf' })],
  [new RegExp(`^(untap|tap) ${WHO}$`, 'i'), m => ({ op: m[1].toLowerCase(), ...who(m[2]) })],
  [/^untap (?:all|each) (.+?)(?: you control)?$/i, m => ({ op: 'untapAll', filter: m[1] })],
  [/^untap (up to (?:one|two|three|four|five|X) )?(?:target )?(lands?|creatures?|artifacts?|permanents?|nonland permanents?)(?: you control)?$/i,
    m => pick('battlefield', `tapped ${m[2].replace(/s$/, '')}`, upTo(m[1]) || 1, [{ op: 'untap' }], 'Enttappen', { upTo: !!m[1] })],
  [/^(untap|tap) (up to (?:one|two|three) )?(?:another )?target (.+)$/i, m => (m[1].toLowerCase() === 'tap' ? hit('tap', m[3], upTo(m[2]) || 1, 'Tappen', { upTo: !!m[2] })
    : AT_OPP.test(m[3]) ? none('Enttappen') : pick('battlefield', m[3], upTo(m[2]) || 1, [{ op: 'untap' }], 'Enttappen', { upTo: !!m[2] }))],
  [/^(other |all )?((?:[\w-]+ )*?)creatures you control get ([+-](?:\d+|X))\/([+-](?:\d+|X))(?: and gain (.+?))? until end of turn$/i, m => pump(m[5], { other: /other/i.test(m[1] || ''), filter: `${m[2]}creature`, p: +m[3].replace('X', '1'), t: +m[4].replace('X', '1') })],
  [/^(other |all )?((?:[\w-]+ )*?)creatures you control gain (.+?) and get ([+-](?:\d+|X))\/([+-](?:\d+|X)) until end of turn$/i, m => pump(m[3], { other: /other/i.test(m[1] || ''), filter: `${m[2]}creature`, p: +m[4].replace('X', '1'), t: +m[5].replace('X', '1') })],
  [/^(other )?((?:[\w-]+ )*?)(creatures|permanents|artifacts|lands) you control gain (.+?) until end of turn$/i, m => pump(m[4], { other: !!m[1], filter: `${m[2]}${m[3].replace(/s$/, '')}`, p: 0, t: 0 })],
  [/^all creatures get ([+-](?:\d+|X))\/([+-](?:\d+|X)) until end of turn$/i, m => ({ op: 'pump', filter: 'creature', p: +m[1].replace('X', '1'), t: +m[2].replace('X', '1'), kw: [] })],
  [/^(?:all )?creatures (?:your opponents control|you don't control) get .+$/i, () => none('Kreaturen der Gegner')],
  [new RegExp(`^${WHO} gets ([+-](?:\\d+|X))\\/([+-](?:\\d+|X))(?: and gains (.+?))? until end of turn$`, 'i'), m => pump(m[4], { ...who(m[1]), one: true, p: +m[2].replace('X', '1'), t: +m[3].replace('X', '1') })],
  [new RegExp(`^${WHO} gains (.+?) until end of turn$`, 'i'), m => pump(m[2], { ...who(m[1]), one: true, p: 0, t: 0 })],
  [new RegExp(`^${WHO} gains "(.+)"$`, 'i'), m => ({ op: 'grant', text: m[2], ...who(m[1]) })],
  [new RegExp(`^${WHO} gains (.+?)$`, 'i'), m => { const kw = kwList(m[2]); return kw && { op: 'gain', kw, ...who(m[1]) }; }],
  [/^(?:up to one )?(?:another )?target (.+?) gets ([+-]\d+)\/([+-]\d+)(?: and gains (.+?))? until end of turn$/i, m => {
    const st = pump(m[4], { one: true, p: +m[2], t: +m[3] });
    return st && (AT_OPP.test(m[1]) || +m[2] < 0 ? none('Ziel-Effekt') : pick('battlefield', m[1], 1, [st], 'Ziel wählen'));
  }],
  [/^(?:up to one )?(?:another )?target (.+?) gains (.+?) until end of turn$/i, m => { const st = pump(m[2], { one: true, p: 0, t: 0 }); return st && (AT_OPP.test(m[1]) ? none('Ziel-Effekt') : pick('battlefield', m[1], 1, [st], 'Ziel wählen')); }],
  [/^double the power(?: and toughness)? of (?:each creature you control|target creature you control|~)(?: until end of turn)?$/i, m => (/target/i.test(m[0])
    ? pick('battlefield', 'creature', 1, [{ op: 'pump', one: true, double: true, toughness: /toughness/i.test(m[0]), p: 0, t: 0, kw: [] }], 'Ziel wählen')
    : { op: 'pump', double: true, toughness: /toughness/i.test(m[0]), one: /~$/.test(m[0]), self: /~$/.test(m[0]), filter: 'creature', p: 0, t: 0, kw: [] })],
  [new RegExp(`^scry ${N}$`, 'i'), m => ({ op: 'scry', n: n(m[1]) })],
  [new RegExp(`^surveil ${N}$`, 'i'), m => ({ op: 'scry', n: n(m[1]), surveil: true })],
  [new RegExp(`^(?:look at|reveal) the top ${N} cards? of your library,? then put them back in any order$`, 'i'), m => ({ op: 'scry', n: n(m[1]), order: true })],
  [new RegExp(`^mill ${N} cards?$`, 'i'), m => ({ op: 'mill', n: n(m[1]) })],
  [new RegExp(`^put the top ${N} cards? of your library into your graveyard$`, 'i'), m => ({ op: 'mill', n: n(m[1]) })],
  [new RegExp(`^exile the top (?:${N} )?cards? of your library$`, 'i'), m => ({ op: 'exileTop', n: n(m[1] || 'one') })],
  [new RegExp(`^put ${N} ${KIND} counters? on ${WHO}$`, 'i'), m => ({ op: 'counter', kind: m[2].toLowerCase(), n: n(m[1]), ...who(m[3]) })],
  [new RegExp(`^put ${N} ${KIND} counters? on each (other )?(.+?)(?: you control)?$`, 'i'), m => (AT_OPP.test(m[4]) ? none('Marken')
    : filterOk(m[4]) ? { op: 'counter', kind: m[2].toLowerCase(), n: n(m[1]), all: true, other: !!m[3], filter: m[4] } : null)],
  [new RegExp(`^put ${N} ${KIND} counters? on (up to (?:one|two|three) )?(?:another )?target (.+)$`, 'i'), m => (AT_OPP.test(m[4])
    ? none('Marken') : pick('battlefield', m[4], upTo(m[3]) || 1, [{ op: 'counter', kind: m[2].toLowerCase(), n: n(m[1]) }], 'Ziel wählen', { upTo: !!m[3] }))],
  [new RegExp(`^double the number of ${KIND} counters on (~|each creature you control|target creature you control)$`, 'i'), m => (/target/i.test(m[2])
    ? pick('battlefield', 'creature', 1, [{ op: 'counter', kind: m[1].toLowerCase(), double: true, n: 0 }], 'Ziel wählen')
    : { op: 'counter', kind: m[1].toLowerCase(), double: true, n: 0, all: !/~/.test(m[2]), filter: 'creature' })],
  [/^proliferate(?: (twice))?$/i, m => Array(m[1] ? 2 : 1).fill({ op: 'proliferate' })],
  [new RegExp(`^discard ${N} cards?( at random)?$`, 'i'), m => pick('hand', '', n(m[1]), [{ op: 'move', to: 'graveyard', discard: true }], 'Abwerfen', { random: !!m[2] })],
  [new RegExp(`^discard ${N} (.+?) cards?$`, 'i'), m => pick('hand', m[2], n(m[1]), [{ op: 'move', to: 'graveyard', discard: true }], 'Abwerfen')],
  [/^discard (?:your|their) hand$/i, () => ({ op: 'discardHand' })],
  [/^sacrifice ~$/i, () => ({ op: 'move', to: 'graveyard', sac: true, self: true })],
  [new RegExp(`^sacrifice ${WHO}$`, 'i'), m => ({ op: 'move', to: 'graveyard', sac: true, ...who(m[1]) })],
  [/^exile ~$/i, () => self('exile')],
  [/^exile ~ from your graveyard$/i, () => self('exile')],
  [new RegExp(`^exile ${WHO}$`, 'i'), m => ({ op: 'move', to: 'exile', ...who(m[1]) })],
  [/^return ~ to (?:its owner's|your) hand$/i, () => self('hand')],
  [/^return ~ from your graveyard to (your hand|the battlefield( tapped)?)$/i, m => ({ ...self(/hand/i.test(m[1]) ? 'hand' : 'battlefield'), tapped: !!m[2] })],
  [/^put ~ on (?:top|the bottom) of (?:its owner's|your) library$/i, m => ({ ...self('library'), top: !/bottom/i.test(m[0]) })],
  [new RegExp(`^return ${WHO} to (?:the battlefield|play)((?: tapped| and| transformed| under (?:its owner's|your|their owners') control)*)$`, 'i'),
    m => ({ op: 'move', to: 'battlefield', tapped: /tapped/i.test(m[2]), transformed: /transformed/i.test(m[2]), ...who(m[1]) })],
  [new RegExp(`^return ${WHO} to (?:its owner's|your|their owner's) hand$`, 'i'), m => ({ op: 'move', to: 'hand', ...who(m[1]) })],
  [/^transform (~|it)$/i, m => ({ op: 'transform', ...who(m[1]) })],
  [new RegExp(`^sacrifice (?:${N}|(another)) (.+)$`, 'i'), m => (AT_OPP.test(m[3]) ? none('Opfern')
    : pick('battlefield', `${m[2] ? 'another ' : ''}${m[3]}`, m[2] ? 1 : n(m[1]), [{ op: 'move', to: 'graveyard', sac: true }], 'Opfern'))],
  [/^tap (an|one|two|three|X) untapped (.+?) you control$/i, m => pick('battlefield', `untapped ${m[2]}`, n(m[1]), [{ op: 'tap' }], 'Tappen')],
  [/^return (a|an|one|two) (.+?) you control to (?:its|their) owner's hand$/i, m => pick('battlefield', m[2], num(m[1]), [{ op: 'move', to: 'hand' }], 'Auf die Hand')],
  // bounce: in a goldfish game only your own permanents are there (re-use ETBs); choosing none is fine
  [/^return (?:up to one )?target (nonland permanent|creature|artifact|enchantment|permanent|nonland permanent you control|creature you control)(?: you control)? to (?:its|their) owner's hand$/i, m => pick('battlefield', m[1], 1, [{ op: 'move', to: 'hand' }], 'Auf die Hand (optional)', { upTo: true })],
  [/^(?:return target spell(?: or nonland permanent)?|change the target|you may choose new targets|exile any number of target spells)\b.*$/i, () => none('Zauber der Gegner')],
  [/^exile (a|an|one|up to one) (.+?) cards? from your hand$/i, m => pick('hand', m[2], 1, [{ op: 'move', to: 'exile', link: true }], 'Exilieren', { upTo: /up to/i.test(m[1]) })],
  [/^put (a|an|up to (?:one|two|three)) (.+?) cards? from your hand onto the battlefield( tapped)?$/i,
    m => pick('hand', m[2], upTo(m[1].startsWith('up') ? m[1] : null) || 1, [{ op: 'move', to: 'battlefield', tapped: !!m[3] }], 'Ins Spiel bringen', { upTo: true })],
  [/^put (?:target|a|an) (.+?) cards? (?:with .+? )?from (?:your|a) graveyard onto the battlefield(?: under your control)?( tapped)?$/i,
    m => pick('graveyard', m[0].match(/(?:target|a|an) (.+?) from/i)[1].replace(/ cards?\b/i, ''), 1, [{ op: 'move', to: 'battlefield', tapped: !!m[2] }], 'Zurückholen')],
  [/^return (up to (?:one|two|three) )?(?:another )?target (.+?) from your graveyard to (your hand|the battlefield( tapped)?)$/i,
    m => pick('graveyard', m[2].replace(/ cards?\b/i, ''), upTo(m[1]) || 1, [{ op: 'move', to: /hand/i.test(m[3]) ? 'hand' : 'battlefield', tapped: !!m[4] }], 'Zurückholen', { upTo: !!m[1] })],
  [/^(?:put|return) (?:up to one )?target (.+?) from your graveyard on top of your library$/i,
    m => pick('graveyard', m[1].replace(/ cards?\b/i, ''), 1, [{ op: 'move', to: 'library', top: true }], 'Oben auf die Bibliothek')],
  [/^return (a|an|one|two) (.+?) from your graveyard to your hand$/i, m => pick('graveyard', m[2].replace(/ cards?\b/i, ''), num(m[1]), [{ op: 'move', to: 'hand' }], 'Zurückholen')],
  [/^return all (.+?) cards? from your graveyard to (your hand|the battlefield( tapped)?)(?: under your control)?$/i, m => ({ op: 'moveAll', from: 'graveyard', filter: m[1], to: /hand/i.test(m[2]) ? 'hand' : 'battlefield', tapped: !!m[3] })],
  [/^exile (?:all graveyards|your graveyard|all cards from all graveyards)$/i, () => ({ op: 'moveAll', from: 'graveyard', filter: '', to: 'exile' })],
  [/^shuffle your graveyard into your library$/i, () => [{ op: 'moveAll', from: 'graveyard', filter: '', to: 'library' }, { op: 'shuffle' }]],
  [/^shuffles? (?:your|their) hand and graveyard into (?:your|their) library$/i, () => [{ op: 'moveAll', from: 'hand', filter: '', to: 'library' }, { op: 'moveAll', from: 'graveyard', filter: '', to: 'library' }, { op: 'shuffle' }]],
  [/^return (?:up to one )?(?:another )?target (.+?) to (?:its owner's|your) hand$/i, m => (/you control/i.test(m[1])
    ? pick('battlefield', m[1], 1, [{ op: 'move', to: 'hand' }], 'Zurück auf die Hand') : hit('bounce', m[1], 1, 'Zurückschicken', { upTo: /^up to/i.test(m[0].slice(7)) }))],
  [/^exile (up to one |two |up to two )?(?:another )?target (.+? you control)(?:, then return (?:it|that card|those cards|them) to the battlefield under (?:its owner's|your|their owner's|their owners') control)?$/i,
    m => pick('battlefield', m[2].replace(/,? and\/or /gi, ' or ').replace(/s\b/g, ''), upTo(m[1]?.trim()) || num(m[1]?.trim() || 'one') || 1, [{ op: 'move', to: 'exile' }, ...(/return/i.test(m[0]) ? [{ op: 'move', to: 'battlefield' }] : [])], 'Exil', { upTo: /up to/i.test(m[1] || '') })],
  [/^(destroy|exile) all (.+)$/i, m => (AT_OPP.test(m[2]) ? (OPP_SUFFIX.test(m[2]) && filterOk(m[2].replace(OPP_SUFFIX, '')) ? { op: 'wipe', filter: m[2].replace(OPP_SUFFIX, ''), exile: m[1].toLowerCase() === 'exile', opp: true } : none('Vernichten'))
    : /\b(creature|artifact|enchantment|planeswalker|land|permanent|battle)s?\b/i.test(m[2]) && filterOk(m[2].replace(/^other /i, ''))
      ? { op: 'wipe', filter: m[2], exile: m[1].toLowerCase() === 'exile' } : null)],
  [/^(destroy|exile) (up to (?:one|two|three) |(?:one|two|three) )?target (.+)$/i, m => (/you control|your graveyard/i.test(m[3]) ? null : hit(m[1].toLowerCase(), m[3], upTo(m[2] && m[2].trim()) || 1, 'Entfernen', { upTo: /^up to/i.test(m[2] || '') }))],
  [/^(?:destroy|exile|counter|tap|goad) (?:up to \w+ )?(?:another )?(?:target|each|all) .+$/i, m => (/you control|your graveyard/i.test(m[0]) ? null : none('Entfernen'))],
  [/^return (up to one )?target ((?:nonland permanent|creature|artifact|enchantment|permanent)(?: or (?:creature|artifact|enchantment|planeswalker))?(?: an opponent controls| you don't control)?) to its owner's hand$/i, m => hit('bounce', m[2], 1, 'Zurückschicken', { upTo: !!m[1] })],
  [/^(?:return|put) (?:up to \w+ )?target (?:spell|nonland permanent|creature|artifact|enchantment|permanent|card from an opponent's graveyard).+$/i, () => none('Zurückschicken')],
  [new RegExp(`^(?:~|it) deals ${N} damage to (up to one )?(?:another )?target (creature|planeswalker|creature or planeswalker|creature or player|battle)( an opponent controls)?$`, 'i'), m => hit('damage', m[3].replace(/ or (?:player|planeswalker)$/, ''), 1, 'Schaden', { amt: n(m[1]), upTo: !!m[2] })],
  [new RegExp(`^(?:~|it) deals ${N} damage to (?:up to one )?(?:another )?target (?:attacking creature|attacking or blocking creature)$`, 'i'), () => none('Schaden')],
  [/^(?:target creature you control )?fights? .+$/i, () => none('Kampf')],
  [/^(each|target) opponent (discards|sacrifices|mills) (.+)$/i, m => oppDo(m[1].toLowerCase() === 'target', m[2], m[3], 'Gegner')],
  [/^(?:each|target) opponent (?:discards|sacrifices|mills|exiles|reveals|puts|shuffles|creates|chooses|gains|draws|loses|can't|may)\b.*$/i, () => none('Gegner')],
  [/^(?:target creature|target creatures|creatures your opponents control|up to (?:one|two) target creatures?|each creature your opponents control) (?:can't|attacks?|blocks?).*$/i, () => none('Blocken/Angreifen')],
  [/^(?:target creature(?: with power \d+ or less)?|~|up to (?:one|two) target creatures?) can't be blocked this turn$/i, () => note('Kann nicht geblockt werden – im Solo-Spiel blockt ohnehin niemand')],
  [/^prevent all (?:combat )?damage .+$/i, () => note('Schaden verhindern – im Solo-Spiel ohne Wirkung')],
  [/^regenerate .+$/i, () => note('Regeneration – im Solo-Spiel ohne Wirkung')],
  [/^(?:then )?shuffle(?: your library)?$/i, () => ({ op: 'shuffle' })],
  [/^you may shuffle(?: your library)?$/i, () => ({ op: 'may', text: 'Bibliothek mischen?', then: [{ op: 'shuffle' }] })],
  [/^search your library for up to two (.+?) cards(?: that share a land type)?, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand, then shuffle$/i,
    m => ({ op: 'search', filter: m[1], max: 2, dest: 'split' })],
  [/^search your library for (?:a|an|(up to (?:one|two|three|four|five|X|\w+))) (?:(.+?) )?cards?(?: with (?:mana value|power) [^,]+?| that share a land type| with different names)?(?:,| and)(?: reveal (?:it|them|that card|those cards),)? put (?:it|them|that card|those cards|one of them) (onto the battlefield( tapped)?|into your hand|on top of your library|into your graveyard)(?:, discard a card at random)?(?:,? then shuffle)?$/i,
    m => [{ op: 'search', filter: (m[2] || '') + (m[0].match(/ with (mana value|power) ([^,]+?)(?=,| and put)/i) ? ` with ${m[0].match(/ with (mana value|power) ([^,]+?)(?=,| and put)/i).slice(1).join(' ')}` : ''), max: m[1] ? n(m[1].split(' ').pop()) : 1, dest: m[3].includes('battlefield') ? 'battlefield' : m[3].includes('hand') ? 'hand' : m[3].includes('graveyard') ? 'graveyard' : 'top', tapped: !!m[4] },
      ...(/at random/i.test(m[0]) ? [pick('hand', '', 1, [{ op: 'move', to: 'graveyard', discard: true }], 'Abwerfen', { random: true })] : [])]],
  [/^search your library for (?:a|an) (?:(.+?) )?cards?(?: with mana cost \{0\} or \{1\})?,(?: reveal (?:it|that card),)? then shuffle and put (?:that|the) card on top(?: of your library)?$/i,
    m => ({ op: 'search', filter: m[1] || '', max: 1, dest: 'top' })],
  [/^search your library for (?:a|an) (.+?) cards? with mana cost \{0\} or \{1\}, put it onto the battlefield, then shuffle$/i, m => ({ op: 'search', filter: `${m[1]} with mana value 1 or less`, max: 1, dest: 'battlefield' })],
  [/^add (.+)$/i, m => mana(m[1])],
  [/^you become the monarch$/i, () => ({ op: 'monarch' })],
  [/^you win the game$/i, () => ({ op: 'win' })],
  [/^(?:you )?take an extra turn after this one$/i, () => note('Extrazug – im Solo-Test folgt ohnehin dein nächster Zug')],
  [/^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i, () => ({ op: 'extraCombat' })],
  [/^untap all (?:creatures|attacking creatures) you control\. after this phase, there is an additional combat phase(?: followed by an additional main phase)?$/i, () => [{ op: 'untapAll', filter: 'creature' }, { op: 'extraCombat' }]],
  [/^you may play an additional land this turn$/i, () => ({ op: 'extraLand' })],
  [/^(?:target creature you control|~|it) explores$/i, m => (/target/.test(m[0]) ? pick('battlefield', 'creature', 1, [{ op: 'explore' }], 'Erkunden') : { op: 'explore', ...who(m[0].split(' ')[0]) })],
  [/^(?:~|it) connives$/i, () => ({ op: 'connive', self: true })],
  [new RegExp(`^discover ${N}$`, 'i'), m => ({ op: 'discover', n: n(m[1]) })],
  [/^flip a coin$/i, () => ({ op: 'coin' })],
  [/^attach (~|it) to (it|target (.+?))$/i, m => (m[3] ? pick('battlefield', m[3], 1, [{ op: 'attach', self: /~/.test(m[1]) }], 'Anlegen') : { op: 'attach', self: true, toIt: true })],
  [/^(?:you )?gain control of .+$/i, () => none('Kontrolle übernehmen')],
  [/^counter (?:target|that) .+$/i, () => none('Neutralisieren')],
  [/^(?:you get|you gain) an emblem\b.+$/i, () => null],
];

/** Mana the game works out (game.manaOf): chosen colour, imprinted card, colours among permanents … */
export const MANA_OF = /^(?:(?:\{[WUBRGC]\})+ or )?(?:one mana of the chosen color|one mana of any of the exiled card's colors|one mana of any color among .+|one mana of any (?:color|type) that a land an opponent controls could produce|two mana in any combination of colors)\.?$/i;
/** "Add {R}", "Add one mana of any color", "Add {G} for each Elf" (per is handled by sentence()). */
function mana(text) {
  const o = parseAdd(text);
  if (!o) return MANA_OF.test(text) ? { op: 'manaOf', text } : null;
  if (o.length === 1) return { op: 'mana', mana: o[0] };
  return { op: 'mode', n: 1, options: o.map(x => x.map(c => `{${c}}`).join('')), steps: o.map(x => [{ op: 'mana', mana: x }]), text: 'Mana wählen' };
}

function creatureToken(p, t, desc, abilities = '') {
  const words = desc.split(/\s+/);
  const colors = words.map(w => COLOR_WORDS[w.toLowerCase()]).filter(Boolean);
  const subtypes = words.filter(w => /^[A-Z]/.test(w));
  const artifact = words.some(w => w.toLowerCase() === 'artifact') || /artifact creature/i.test(desc);
  const quoted = [...abilities.matchAll(/"([^"]+)"|'([^']+)'/g)].map(m => (m[1] || m[2]).replace(/\bthis (creature|token)\b/gi, '~'));
  const kws = abilities.replace(/"[^"]*"|'[^']*'/g, '').split(/,? and |, /).map(s => s.trim()).filter(s => s && !/[.:"']/.test(s)).map(s => s[0].toUpperCase() + s.slice(1));
  return {
    name: subtypes.join(' ') || 'Token', colors, keywords: kws,
    typeLine: `Token ${artifact ? 'Artifact ' : ''}Creature — ${subtypes.join(' ')}`, power: p, toughness: t, text: [kws.join(', '), ...quoted].filter(Boolean).join('\n'),
  };
}

const VERBS = 'draw|lose|gain|discard|sacrifice|mill|create|put|scry|surveil|untap|return|search|exile|destroy|investigate|proliferate|add|shuffle|look|reveal|take|win|become|populate|amass|explore|discover|tap|transform|attach|double';
/** "Target player draws", "you lose", "Each player discards", "Then shuffle" -> imperative form the rules use. */
const norm = s => s.replace(/\.$/, '').trim()
  .replace(/^then /i, '')
  .replace(/\byour library and\/or graveyard\b/i, 'your library')
  .replace(/^as an additional cost to cast (?:this spell|~), /i, '')
  .replace(new RegExp(`^(?:you|target player|each player|you each) (?=(?:${VERBS})s?\\b)`, 'i'), '')
  .replace(new RegExp(`^(${VERBS})s\\b`, 'i'), '$1');

/** Equal-to forms: "Draw cards equal to …", "You gain life equal to …", "~ deals damage equal to … to each opponent". */
const EQUAL = [
  [/^draw (?:cards|a number of cards) equal to (.+)$/i, 'draw a card'],
  [/^gain (?:life|an amount of life) equal to (.+)$/i, 'gain 1 life'],
  [/^lose (?:life|an amount of life) equal to (.+)$/i, 'lose 1 life'],
  [/^pay (?:life|an amount of life) equal to (.+)$/i, 'lose 1 life'],
  [/^mill (?:cards|a number of cards) equal to (.+)$/i, 'mill a card'],
  [/^(?:~|it) deals damage equal to (.+?) to (each opponent|any target|target player|target opponent|you)$/i, (m) => `~ deals 1 damage to ${m[2]}`],
  [/^each opponent loses life equal to (.+)$/i, 'each opponent loses 1 life'],
  [/^create a number of (.+?) tokens equal to (.+)$/i, m => [`create a ${m[1]} token`, m[2]]],
  [/^put a number of (\S+) counters on (~|it|target creature you control|each creature you control) equal to (.+)$/i, m => [`put a ${m[1]} counter on ${m[2]}`, m[3]]],
  [/^(?:you )?scry (?:X|a number), where X is (.+)$/i, 'scry 1'],
];

const DELAY = /^(?:at the beginning of (the next end step|the next turn's upkeep|your next upkeep|your next end step), (.+)|(.+?) at the beginning of (the next end step|the next turn's upkeep|your next upkeep|your next end step))$/i;

const rules = t => {
  for (const [re, fn] of RULES) {
    const r = t.match(re);
    if (r) { const st = fn(r); if (st) return Array.isArray(st) ? st : [st]; }
  }
  return null;
};

/** "Target player draws two cards and loses 2 life", "Draw two cards, then discard a card" -> in text order */
function split(t) {
  const parts = t.split(new RegExp(`,? and (?=(?:you |each opponent |target opponent )?(?:${VERBS}|loses|gains|draws|discards|deals|puts|creates)\\b)|,? then |\\. `, 'i'));
  if (parts.length < 2) return null;
  const steps = parts.map(sentence);
  return steps.every(Boolean) ? steps.flat() : null;
}

function sentence(s) {
  let m0;
  const raw = s.trim().replace(/\.$/, '');
  if (OTHERS.test(raw) && !/sacrifices it$/i.test(raw)) return [none('Andere Spieler')];
  if ((m0 = raw.match(/^target player (discards|sacrifices|mills) (.+)$/i))) return [oppDo(true, m0[1], m0[2], 'Gegner')];
  if (/^target player (?:mills|discards|sacrifices|reveals|exiles|shuffles)\b/i.test(raw)) return [none('Gegner')];
  const t = norm(s).replace(/^until end of turn, (.+)$/i, '$1 until end of turn').replace(/^(\w+ )?also /i, '$1');
  let m;
  if ((m = t.match(DELAY))) { // "Sacrifice it at the beginning of the next end step", Pacts
    const inner = effectSteps(m[2] || m[3]), when = (m[1] || m[4]).toLowerCase();
    return inner.some(x => x.op === 'manual') ? null : [{ op: 'delay', step: /upkeep/.test(when) ? 'upkeep' : 'end', steps: inner }];
  }
  const direct = rules(t);
  if (direct) return direct;
  // amounts: "Draw cards equal to …", "… for each Goblin you control", "…, where X is …"
  let per = null, ptPer = null, base = null;
  for (const [re, to] of EQUAL) {
    if ((m = t.match(re))) { const r = typeof to === 'function' ? to(m) : to; [base, per] = Array.isArray(r) ? [r[0], amount(r[1])] : [r, amount(m[1])]; break; }
  }
  if (!base && !/"[^"]*"|'[^']*'/.test(t)) { // "for each" inside a granted ability belongs to that ability
    if ((m = t.match(/^(.+?),? where X is (.+)$/i))) {
      per = amount(m[2]);
      base = m[1];
      if (/\bX\/X\b/.test(base)) { [ptPer, per] = [per, null]; base = base.replace(/\bX\/X\b/, '0/0'); } // "create an X/X token": X is its size
      base = base.replace(/\bX\b/g, '1');
    } else if ((m = t.match(/^(.+?) for each (.+)$/i)) && !/ for each of /i.test(t)) { per = amount(m[2]); base = m[1]; }
  }
  if (base && (per || ptPer)) {
    const r = rules(base) || split(base);
    if (r) return r.map(st => (per ? { ...st, per } : { ...st, ptPer }));
  }
  return split(t);
}

const NOISE = /^(?:they|it) can't be regenerated\.?$|^activate (?:only|this ability only)\b|^this ability costs \{\d+\} less to activate\b|^(?:a creature destroyed this way|creatures destroyed this way) can't be regenerated|^you may choose new targets for (?:the|that) cop(?:y|ies)\.?$|^this ability triggers only once each turn\.?$|^spend only .+ mana on x\.?$|^it can't be countered\.?$|^~ can't be countered\.?$|^\(.*\)$/i;

/** "If you control three or more artifacts, …" / "If it's a creature card, …": condition + effect. */
const COND = /^if (.+?), (.+)$/i;

/** Several sentences that only work together: "Look at the top N … Put one into your hand and the rest …", "Exile the top card … You may play it this turn." */
function combined(sents, i, src) {
  const [a, b, c] = [0, 1, 2].map(k => (sents[i + k] || '').replace(ABILITY_WORD, ''));
  let m;
  // impulse draw
  if ((m = a.match(new RegExp(`^exile the top (?:${N} )?cards? of your library\\.?$`, 'i'))) &&
      /^(?:until end of turn|until the end of your next turn|until your next end step|this turn|during your next turn)?,? ?you may (?:play|cast) (?:it|them|that card|those cards|cards exiled this way|the exiled cards?|(?:a |that )?spells? from among (?:them|those cards))(?: this turn| until end of turn| until the end of your next turn)?\.?$/i.test(b)) {
    return { used: 2, steps: [{ op: 'exileTop', n: n(m[1] || 'one'), play: /next turn|next end step/i.test(b) ? 1 : 0, castOnly: /\bcast\b/i.test(b) && !/\bplay\b/i.test(b), src }] };
  }
  // look/reveal the top N, take some, rest away
  if ((m = a.match(new RegExp(`^(look at|reveal) the top (?:${N} )?cards? of your library\\.?$`, 'i')))) {
    const k = n(m[2] || 'one');
    let take;
    if ((take = b.match(/^(?:you may )?(?:reveal|choose|put) (a|an|one|two|three|up to (?:one|two|three)|any number of) (?:(.+?) cards? )?(?:of them |from among them |from among those cards )?(?:and put (?:it|them|that card|those cards) )?(into your hand|onto the battlefield( tapped)?)(?: and the rest (?:on the bottom of your library(?: in (?:any|a random) order)?|into your graveyard))?\.?$/i))) {
      const sel = take[1].toLowerCase(), max = sel === 'any number of' ? k : upTo(sel) || num(sel);
      const used = /the rest/i.test(b) ? 2 : /^put the rest/i.test(c) ? 3 : 2;
      return { used, steps: [{ op: 'dig', n: k, take: max, upTo: /may|up to|any number/i.test(b), filter: (take[2] || '').replace(/ from among them/i, ''), to: /battlefield/i.test(take[3]) ? 'battlefield' : 'hand', tapped: !!take[4], rest: /graveyard/i.test(used === 3 ? c : b) ? 'graveyard' : 'bottom', src }] };
    }
    if ((take = b.match(/^put (?:all|each) (.+?) cards? revealed this way into your hand and the rest (on the bottom of your library|into your graveyard)(?: in (?:any|a random) order)?\.?$/i))) {
      return { used: 2, steps: [{ op: 'dig', n: k, take: k, all: true, filter: take[1], to: 'hand', rest: /graveyard/i.test(take[2]) ? 'graveyard' : 'bottom', src }] };
    }
    if (/^put (?:one|a card) of them into your hand and the other into your graveyard\.?$/i.test(b)) {
      return { used: 2, steps: [{ op: 'dig', n: k, take: 1, filter: '', to: 'hand', rest: 'graveyard', src }] };
    }
  }
  // Nykthos, Three Tree City: "Choose a color. Add an amount of mana of that color equal to …"
  if (/^choose a color\.?$/i.test(a) && (m = b.match(/^add an amount of mana of that color equal to (.+?)\.?$/i))) {
    const per = /^your devotion to that color$/i.test(m[1]) ? { k: 'devotion' } : amount(m[1]);
    if (per) return { used: 2, steps: [{ op: 'colorMana', amt: per, src }] }; // not `per`: exec would multiply generically
  }
  // "Add {B}{B}{B}. Add {B}{B}{B}{B}{B} instead if …" (Cabal Ritual) / "If COND, instead X" (Entish Restoration)
  const inst = b.match(/^(.+?) instead if (.+?)\.?$/i), ifInst = b.match(/^if (.+?), instead (.+?)\.?$/i);
  if (inst || ifInst) {
    const [body, cond] = inst ? [inst[1], inst[2]] : [ifInst[2], ifInst[1]];
    const yes = effectSteps(body, src), no = effectSteps(a, src);
    if (!yes.some(x => x.op === 'manual') && !no.some(x => x.op === 'manual')) return { used: 2, steps: [{ op: 'if', cond, then: yes, else: no, src }] };
  }
  // Sylvan Library
  if ((m = a.match(/^choose (\w+) cards in your hand drawn this turn\.?$/i)) && (m = b.match(/^for each of those cards, pay (\d+) life or put the card on top of your library\.?$/i))) {
    return { used: 2, steps: [pick('hand', 'drawn this turn', num(a.match(/^choose (\w+)/i)[1]), [{ op: 'payOrTop', life: +m[1] }], 'Je 4 Leben zahlen oder zurücklegen', { src })] };
  }
  // "Draw three cards, then put two cards from your hand on top of your library in any order."
  if ((m = a.match(/^draw (\w+) cards?, then put (\w+) cards? from your hand on top of your library(?: in any order)?\.?$/i))) {
    return { used: 1, steps: [{ op: 'draw', n: num(m[1]), src }, pick('hand', '', num(m[2]), [{ op: 'move', to: 'library', top: true }], 'Oben auf die Bibliothek', { src })] };
  }
  // Herald's Horn / Dark Prophecy-like: "Look at the top card of your library. If it's a X card, you may reveal it and put it into your hand."
  if ((m = a.match(/^(?:look at|reveal) the top card of your library\.?$/i)) && (m = b.match(/^if it's (?:a|an) (.+?) card(?: of the chosen type)?, (?:you may )?(?:reveal it and )?put it (into your hand|onto the battlefield)\.?$/i))) {
    return { used: 2, steps: [{ op: 'topIf', filter: m[1] + (/chosen type/i.test(b) ? ' of the chosen type' : ''), to: /hand/i.test(m[2]) ? 'hand' : 'battlefield', src }] };
  }
  return null;
}

/** Effect text -> steps. `src` is the source object id (used for "~"). */
export function effectSteps(text, src) {
  const t = (text || '').trim();
  if (!t) return [];
  if (t.includes('•')) { // modal: "Choose one — • A. • B."
    const [head, ...options] = t.split('•').map(x => x.trim());
    const m = head.match(/choose (one or both|one or more|any number|up to (?:one|two|three)|one|two|three)\b/i);
    if (m && options.length) {
      const w = m[1].toLowerCase(), many = /or|any|up to/.test(w), opts = options.map(o => o.replace(ABILITY_WORD, ''));
      const pre = head.replace(/,?\s*choose .+$/i, '').trim();
      const both = /if you control a commander as you cast (?:this spell|~), you may choose both instead/i.test(head) ? { both: true } : {};
      return [...(pre && !/^(?:when|whenever|at)\b/i.test(pre) ? effectSteps(pre, src) : []),
        { op: 'mode', ...both, n: w === 'one or both' ? 2 : many ? (upTo(w.startsWith('up to') ? w : null) || options.length) : num(w), upTo: many, options: opts, steps: opts.map(o => effectSteps(o, src)), text: head.replace(/\s*—\s*$/, ''), src }];
    }
  }
  if (/\bchoose (?:one|two|three|any number)(?: or (?:both|more))? —|•/i.test(t)) return [{ op: 'manual', text: t, src }]; // unparsed modal
  // sentences; a quoted ability ("Sacrifice ~: Add {C}.") stays inside its sentence
  const sents = (t.match(/(?:[^."]|"[^"]*"|\.(?=\S))+(?:\.(?=\s|$)|$)/g) || []).map(s => s.trim()).filter(s => s && !NOISE.test(s));
  const steps = [];
  const manual = s => {
    const last = steps.at(-1);
    if (last?.op === 'manual') last.text += ' ' + s; else steps.push({ op: 'manual', text: s, src });
  };
  for (let i = 0; i < sents.length; i++) {
    sents[i] = sents[i].replace(ABILITY_WORD, ''); // ability word ("Metalcraft — If …")
    const s = sents[i], ifYouDo = /^if you do, /i.test(sents[i + 1] || '');
    let m;
    if ((m = s.match(/^at the beginning of (the next end step|the next turn's upkeep|your next upkeep|your next end step), (.+)$/i)) && /^if you (?:do|don't), /i.test(sents[i + 1] || '')) {
      const inner = effectSteps(`${m[2]} ${sents[++i]}`, src);
      if (!inner.some(x => x.op === 'manual')) { steps.push({ op: 'delay', step: /upkeep/i.test(m[1]) ? 'upkeep' : 'end', steps: inner, src }); continue; }
      i--;
    }
    const comb = combined(sents, i, src);
    if (comb) { steps.push(...comb.steps); i += comb.used - 1; continue; }
    const ifDo = () => { // "If you do, choose two cards … For each of those cards, …": a two-sentence pattern stays together
      const list = [sents[i + 1].replace(/^if you do, /i, ''), ...sents.slice(i + 2)], c = combined(list, 0, src);
      if (c) { i += c.used; return c.steps; }
      i++;
      return effectSteps(list[0], src);
    };
    if ((m = s.match(/^you may pay ((?:\{[^}]+\})+)\.?$/i)) && ifYouDo) {
      const text = `${s} ${sents[i + 1]}`;
      steps.push({ op: 'mayPay', cost: m[1], then: ifDo(), text, src });
      continue;
    }
    if ((m = s.match(/^(?:you may )?pay ((?:\{[^}]+\})+)\.?$/i)) && /^if you don't, /i.test(sents[i + 1] || '')) {
      const rest = sents[++i].replace(/^if you don't, /i, '');
      steps.push({ op: 'mayPay', cost: m[1], then: [], else: effectSteps(rest, src), text: `${s} ${sents[i]}`, src });
      continue;
    }
    if ((m = s.match(/^flip a coin\.?$/i)) && /^if you (?:lose|win) the flip, /i.test(sents[i + 1] || '')) {
      const nx = sents[++i], win = /^if you win/i.test(nx);
      steps.push({ op: 'coin', [win ? 'win' : 'lose']: effectSteps(nx.replace(/^if you (?:lose|win) the flip, /i, ''), src), src });
      continue;
    }
    if ((m = s.match(/^you may (.+)$/i)) && !/^you may (?:play|cast) /i.test(s)) {
      const inner = sentence(m[1]);
      if (inner?.every(x => x.op === 'info')) { steps.push(...inner.map(st => ({ ...st, src }))); if (ifYouDo) i++; continue; }
      if (inner) {
        const text = ifYouDo ? `${s} ${sents[i + 1]}` : s;
        const rest = ifYouDo ? ifDo() : [];
        const els = ifYouDo && /^if you don't, /i.test(sents[i + 1] || '') ? effectSteps(sents[++i].replace(/^if you don't, /i, ''), src) : null;
        if (inner.length === 1 && inner[0].op === 'pick' && inner[0].n === 1) { // "You may exile a card from your hand": choosing none is the "no"
          steps.push({ ...inner[0], src, upTo: true, then: [...inner[0].then, ...rest], ...(els ? { else: els } : {}) });
          continue;
        }
        steps.push({ op: 'may', text, then: [...inner.map(st => ({ ...st, src })), ...rest], ...(els ? { else: els } : {}), src });
        continue;
      }
    }
    if ((m = s.replace(/\.$/, '').replace(/^then /i, '').match(COND)) && !/^if you do\b/i.test(s)) {
      const inner = effectSteps(m[2], src);
      if (inner.length && !inner.some(x => x.op === 'manual')) { steps.push({ op: 'if', cond: m[1], then: inner, src }); continue; }
    }
    const r = sentence(s);
    if (r) steps.push(...r.map(st => ({ ...st, src })));
    else if (/^(?:spree|gift|kicker|buyback|entwine|replicate|overload|flash|convoke|delve)\b/i.test(s)) continue;
    else if (GOLDFISH_NOOP.test(s)) steps.push({ ...note('Betrifft nur Gegner/Schutz – im Solo-Spiel ohne Wirkung'), src });
    else manual(s);
  }
  return steps;
}
