// Card definitions: Forge script (rules) + Scryfall card (text, image, colour identity). Shared by every game in
// this process; game states only store definition keys (card name key, or "@<token script>").
import { parseScript, indexScripts, indexTokens } from './forge/parse.js';
import { scriptParts, missing } from './forge/features.js';
import { key } from '../engine/deck.js';
import { parseCost } from '../engine/mana.js';

const CARD_TYPES = new Set(['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Tribal', 'Land', 'Planeswalker', 'Sorcery', 'Conspiracy', 'Dungeon', 'Phenomenon', 'Plane', 'Scheme', 'Vanguard']);
const SUPERTYPES = new Set(['Basic', 'Legendary', 'Snow', 'World', 'Ongoing']);
const COLOR_NAMES = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

const db = { scripts: new Map(), tokens: new Map(), scry: {}, defs: new Map(), typeWords: new Set(), creatureTypes: new Set(), landTypes: new Set(), walkerTypes: new Set() };

/** 205.3m: one creature type is two words long: Time Lord. */
const twoWord = ws => ws.reduce((a, w) => (w === 'Lord' && a.at(-1) === 'Time' ? [...a.slice(0, -1), 'Time Lord'] : [...a, w]), []);

export function loadForge(cardsText, tokensText = '') {
  db.scripts = indexScripts(cardsText);
  db.tokens = indexTokens(tokensText);
  db.defs.clear();
  sortedCreatureTypes = null;
  const other = new Set();
  for (const m of `${cardsText}\n${tokensText}`.matchAll(/^Types:(.*)$/gm)) {
    const ws = twoWord(m[1].trim().split(/\s+/)), kindred = ws.some(w => w === 'Creature' || w === 'Kindred' || w === 'Tribal');
    for (const w of ws) {
      db.typeWords.add(w);
      if (CARD_TYPES.has(w) || SUPERTYPES.has(w)) continue;
      (kindred ? db.creatureTypes : other).add(w);
      if (ws.includes('Land')) db.landTypes.add(w);
      if (ws.includes('Planeswalker')) db.walkerTypes.add(w); // 205.3j
    }
  }
  for (const m of cardsText.matchAll(/\bTypes\$ ([^|\n]+)/g)) { const ws = m[1].split(',').map(w => w.trim()); if (ws.includes('Creature')) for (const w of ws) if (!CARD_TYPES.has(w) && !SUPERTYPES.has(w)) { db.typeWords.add(w); db.creatureTypes.add(w); } } // types only an effect gives (Blinkmoth Nexus becomes a Blinkmoth)
  for (const w of other) db.creatureTypes.delete(w); // 205.3m: Forest (Dryad Arbor) or Equipment (kindred artifacts) are no creature types
}

/** Creature types (205.3m), as far as any card or token uses them. */
let sortedCreatureTypes = null; // built once per loadForge: changelings ask for it on every ch() (Fuzz 96, 3 s per pass); don't change the array
export const creatureTypes = () => (sortedCreatureTypes ||= [...db.creatureTypes].sort());
export const isCreatureType = w => db.creatureTypes.has(w);
/** Land types (205.3i), as far as any card uses them. */
export const isLandType = w => db.landTypes.has(w) && !db.creatureTypes.has(w);
export const landTypes = () => [...db.landTypes].filter(w => !db.creatureTypes.has(w)).sort();
/** Planeswalker types (205.3j), as far as any card uses them. */
export const planeswalkerTypes = () => [...db.walkerTypes].sort();

/** Is w a card type, supertype or subtype ("Goblin", "Basic", "Equipment")? */
export const isTypeWord = w => db.typeWords.has(w) || CARD_TYPES.has(w) || SUPERTYPES.has(w);
export const TYPE_WORDS = { has: isTypeWord }; // for features.js

/** Parts of a script the engine can't run (M8: they are done by hand): [{face, part, text, missing}]. */
function gapsOf(block, sc) {
  return scriptParts(block, TYPE_WORDS).map(x => ({ ...x, miss: missing(x.feats) })).filter(x => x.miss.length).map(x => {
    const m = x.id.match(/^(\d+):(.*)$/), fi = m ? +m[1] : 0, id = m ? m[2] : x.id, f = sc.faces[fi] || sc.faces[0];
    const q = { A: f.abilities, T: f.triggers, S: f.statics, R: f.replacements }[id[0]]?.[+id.slice(1)];
    const text = id === 'card' ? `Kartenart ${sc.mode}` : id.startsWith('K:') ? id.slice(2) : q?.SpellDescription || q?.TriggerDescription || q?.Description || id;
    return { face: fi, part: id, text: text.replace(/CARDNAME|NICKNAME/g, f.name), missing: x.miss };
  });
}

/** Scryfall cards ({key: normalized card}, as web/engine/scryfall.js returns them). */
export function loadCards(cards) {
  Object.assign(db.scry, cards);
  db.defs.clear();
}

export const hasScript = name => db.scripts.has(key(name));

/** Forge mana cost "2 R R", "WB", "2/B", "UP", "X R" -> symbol list. */
export function forgeCost(str) {
  if (!str || str === 'no cost') return [];
  return str.trim().split(/\s+/).map(p => {
    if (/^\d+$|^[WUBRGCSX]$/.test(p)) return p;
    if (p.includes('/')) return p;
    if (/^[WUBRG]P$/.test(p)) return `${p[0]}/P`;
    if (/^2[WUBRG]$/.test(p)) return `2/${p[1]}`; // monocolored hybrid {2/B}
    if (/^[WUBRGC]{2}$/.test(p)) return `${p[0]}/${p[1]}`;
    return p;
  }).flatMap(p => (p === 'XX' ? ['X', 'X'] : [p]));
}

export const cmcOf = cost => cost.reduce((n, c) => n + (/^\d+$/.test(c) ? +c : c === 'X' ? 0 : /^\d\//.test(c) ? +c[0] : 1), 0);
export const colorsOf = cost => ['W', 'U', 'B', 'R', 'G'].filter(c => cost.some(s => s.split('/').includes(c)));
const num = v => (v == null || v === '' ? null : /^-?\d+$/.test(v) ? +v : v); // "*" and "1+*" stay strings

function faceDef(f, scryFace) {
  const words = twoWord(f.types);
  const cost = scryFace?.manaCost ? parseCost(scryFace.manaCost) : f.manaCost == null ? null : forgeCost(f.manaCost);
  const colors = f.colors ? f.colors.map(c => COLOR_NAMES[c]).filter(Boolean) : colorsOf(cost || []);
  return {
    name: f.name.replace(/ Token$/, ''),
    cost, // null: no mana cost (lands, tokens); [] for {0}
    cmc: cmcOf(cost || []),
    supertypes: words.filter(w => SUPERTYPES.has(w)),
    types: words.filter(w => CARD_TYPES.has(w)),
    subtypes: words.filter(w => !SUPERTYPES.has(w) && !CARD_TYPES.has(w)),
    colors,
    p: f.pt ? num(f.pt.p) : null, t: f.pt ? num(f.pt.t) : null,
    loyalty: num(f.loyalty), defense: num(f.defense),
    keywords: f.keywords, abilities: f.abilities, triggers: f.triggers, statics: f.statics, replacements: f.replacements,
    svars: f.svars, props: f.props,
    text: scryFace?.text ?? '', image: scryFace?.image ?? null,
  };
}

/** A card's Forge script, or undefined. */
export const scriptOf = k => db.scripts.get(k);

/** 612.2: replace a color word or a type word where it is used as one: not in the name, mana cost or color indicator, not inside other words ("nonBlack", "Swampwalk" are changed, a token script "b_2_2_zombie" isn't). */
export function replaceWord(text, from, to) {
  const re = (a, lower) => new RegExp(`(?<=${lower ? ' ' : '^|[^A-Za-z]|non'})${a}(?=$|[^a-z]|walk)`, 'gm');
  return text.split('\n').map(l => (/^(Name|ManaCost|Colors|Oracle):/.test(l) ? l : l.replace(re(from), to).replace(re(from.toLowerCase(), true), to.toLowerCase()))).join('\n');
}

/** 709.5: a Room on the battlefield has the name, mana cost and rules text of its unlocked doors only. Face 0/1: that door,
 * 2: both, 3: neither (709.5d). A trigger knows its door (Door), for "when you unlock this door" (709.5h). */
function roomFaces([a, b]) {
  for (const [i, f] of [a, b].entries()) for (const t of f.triggers) t.Door = i;
  const both = { ...a, name: `${a.name} // ${b.name}`, cost: [...a.cost || [], ...b.cost || []], cmc: a.cmc + b.cmc, colors: [...new Set([...a.colors, ...b.colors])],
    keywords: [...a.keywords, ...b.keywords], abilities: [...a.abilities, ...b.abilities], triggers: [...a.triggers, ...b.triggers], statics: [...a.statics, ...b.statics],
    replacements: [...a.replacements, ...b.replacements], svars: { ...a.svars, ...b.svars }, text: `${a.text}\n//\n${b.text}` };
  const none = { ...a, name: '', cost: null, cmc: 0, colors: [], keywords: [], abilities: [], triggers: [], statics: [], replacements: [], svars: {}, text: '(beide Türen verschlossen)' };
  return [both, none];
}

/** 701.54c: the emblem a player gets the first time the Ring tempts them; its abilities grow with the number of temptations (N). */
/** 726.2, 727.2: the inherent triggered abilities of the monarch and the initiative; they have no source, the holder controls them (kept on an effect in the command zone, as in Forge). */
const MONARCH = `Name:Monarch
Types:Effect
T:Mode$ Phase | Phase$ End of Turn | ValidPlayer$ You | TriggerZones$ Command | Execute$ MonarchDraw | TriggerDescription$ Zu Beginn deines Endsegments ziehst du eine Karte.
SVar:MonarchDraw:DB$ Draw | Defined$ You | NumCards$ 1
T:Mode$ DamageDone | ValidSource$ Creature | ValidTarget$ You | CombatDamage$ True | TriggerZones$ Command | Execute$ MonarchTake | TriggerDescription$ Wenn eine Kreatur dir Kampfschaden zufügt, wird ihr Beherrscher Monarch.
SVar:MonarchTake:DB$ BecomeMonarch | Defined$ TriggeredSourceController`;
const INITIATIVE = `Name:Initiative
Types:Effect
T:Mode$ TakesInitiative | ValidPlayer$ You | TriggerZones$ Command | Execute$ Undercity | TriggerDescription$ Wenn du die Initiative übernimmst, erkundest du die Unterstadt.
T:Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Command | Execute$ Undercity | TriggerDescription$ Zu Beginn deines Versorgungssegments erkundest du die Unterstadt.
SVar:Undercity:DB$ Venture | Defined$ You | Dungeon$ Undercity
T:Mode$ DamageDoneOnce | ValidSource$ Creature | ValidTarget$ You | CombatDamage$ True | TriggerZones$ Command | Execute$ InitiativeTake | TriggerDescription$ Wenn Kreaturen eines Spielers dir Kampfschaden zufügen, übernimmt dieser Spieler die Initiative.
SVar:InitiativeTake:DB$ TakeInitiative | Defined$ TriggeredSourcesController`;
const RULES = { '@monarch': MONARCH, '@initiative': INITIATIVE };
const THE_RING = `Name:Der Ring
Types:Emblem
S:Mode$ Continuous | EffectZone$ Command | Affected$ Card.YouCtrl+IsRingbearer | AddType$ Legendary | Description$ Dein Ringträger ist legendär und kann nicht von Kreaturen mit größerer Stärke geblockt werden.
S:Mode$ CantBlockBy | EffectZone$ Command | ValidAttacker$ Card.YouCtrl+IsRingbearer | ValidBlocker$ Creature.powerGTX
T:Mode$ Attacks | ValidCard$ Card.YouCtrl+IsRingbearer | TriggerZones$ Command | CheckSVar$ N | SVarCompare$ GE2 | Execute$ RingLoot | TriggerDescription$ Wenn dein Ringträger angreift, ziehe eine Karte und wirf dann eine Karte ab.
SVar:RingLoot:DB$ Draw | Defined$ You | NumCards$ 1 | SubAbility$ RingDiscard
SVar:RingDiscard:DB$ Discard | Defined$ You | NumCards$ 1 | Mode$ TgtChoose
T:Mode$ AttackerBlockedByCreature | ValidCard$ Card.YouCtrl+IsRingbearer | ValidBlocker$ Creature | TriggerZones$ Command | CheckSVar$ N | SVarCompare$ GE3 | Execute$ RingSac | TriggerDescription$ Wenn dein Ringträger von einer Kreatur geblockt wird, opfert deren Beherrscher sie am Ende des Kampfes.
SVar:RingSac:DB$ Pump | Defined$ TriggeredBlocker | AtEOT$ SacrificeCombat
T:Mode$ DamageDone | ValidSource$ Card.YouCtrl+IsRingbearer | ValidTarget$ Player | CombatDamage$ True | TriggerZones$ Command | CheckSVar$ N | SVarCompare$ GE4 | Execute$ RingDrain | TriggerDescription$ Wenn dein Ringträger einem Spieler Kampfschaden zufügt, verliert jeder Gegner 3 Leben.
SVar:RingDrain:DB$ LoseLife | Defined$ Opponent | LifeAmount$ 3
SVar:N:Count$RingTemptedYou
SVar:X:Count$Valid Card.YouCtrl+IsRingbearer$CardPower`;

/** Definition of a card name or token ("@r_1_1_goblin"); null if unknown. */
/** The def key for a FaceDown$ move's characteristics (708.2a; "it's a 2/2 Cyberman artifact creature", "a Forest land"). */
export const faceDownKey = p => (p.FaceDownSetType || p.FaceDownPower ? `@facedown:${p.FaceDownSetType || 'Creature'}${p.FaceDownPower ? `#${p.FaceDownPower}/${p.FaceDownToughness}` : ''}` : '@facedown');
export function def(k) {
  if (db.defs.has(k)) return db.defs.get(k);
  let d = null;
  if (k === '@facedown' || k === '@facedown-ward') { // 708.2a: a face-down 2/2 creature without name, text, subtypes or mana cost (Disguise/Cloak: ward {2}, 702.168b)
    d = { key: k, name: '', mode: null, colorIdentity: [], faces: [faceDef({ name: '', manaCost: null, types: ['Creature'], pt: { p: 2, t: 2 }, keywords: k === '@facedown' ? [] : ['Ward:2'],
      abilities: [], triggers: [], statics: [], replacements: [], svars: {}, props: {} }, null)] };
  } else if (k.startsWith('@facedown:')) { // "face down … it's a Forest land" (Yedora), "a 2/2 Cyberman artifact creature": 708.2a with the types set
    const [kind, pt] = k.slice(10).split('#'), words = kind.split('&').map(w => w.trim()), types = words.filter(w => CARD_TYPES.has(w)), [p = 2, t = 2] = pt?.split('/').map(Number) || [];
    d = { key: k, name: '', mode: null, colorIdentity: [], faces: [faceDef({ name: '', manaCost: null, types: words,
      pt: types.includes('Creature') ? { p, t } : null, keywords: [], abilities: [], triggers: [], statics: [], replacements: [], svars: {}, props: {} }, null)] };
  } else if (k === '@the-ring' || RULES[k]) {
    const sc = parseScript(RULES[k] || THE_RING);
    d = { key: k, name: sc.faces[0].name, mode: null, faces: sc.faces.map(f => faceDef(f, null)), colorIdentity: [] };
  } else if (k.startsWith('@')) {
    const block = db.tokens.get(k.slice(1));
    if (block) { const sc = parseScript(block); d = { key: k, name: sc.faces[0].name.replace(/ Token$/, ''), token: true, mode: sc.mode, faces: sc.faces.map(f => faceDef(f, null)), colorIdentity: [] }; }
  } else if (k.includes('#box:')) { // 612.5: exchanged text boxes ("deadpool, trading card#box:hill giant"): the first card's name, cost, types and P/T with the second card's rules text
    const [a, b] = k.split('#box:'), A = db.scripts.get(a), B = db.scripts.get(b), card = /^(Name|ManaCost|Types|PT|Colors|Loyalty|Defense):/, meta = /^(Oracle|AlternateMode|ALTERNATE|SPECIALIZE)/;
    if (A && B && !/^ALTERNATE/m.test(A + B)) { // shortcut: single-faced cards only, upgrade if a double-faced one needs it
      const sc = parseScript([...A.split('\n').filter(l => card.test(l)), ...B.split('\n').filter(l => !card.test(l) && !meta.test(l))].join('\n')), scry = db.scry[a];
      d = { ...def(a), key: k, faces: sc.faces.map((f, i) => faceDef(f, scry?.faces[i])) };
    } else d = def(a);
  } else if (k.includes('#text:')) { // 612.1: a text-changing effect; the card's script with the words replaced ("lightning bolt#text:Red>Blue")
    const [base, ...subs] = k.split('#text:'), b = def(base), block = db.scripts.get(base);
    if (b && block) {
      const sc = parseScript(subs.reduce((t, x) => replaceWord(t, ...x.split('>')), block)), scry = db.scry[base];
      d = { ...b, key: k, faces: sc.faces.map((f, i) => faceDef(f, scry?.faces[i] || scry?.faces.find(sf => key(sf.name) === key(f.name)))) };
    }
  } else {
    const block = db.scripts.get(k), scry = db.scry[k];
    if (block) {
      const sc = parseScript(block);
      const faces = sc.faces.map((f, i) => faceDef(f, scry?.faces[i] || scry?.faces.find(sf => key(sf.name) === key(f.name))));
      d = { key: k, name: scry?.name || sc.name, mode: sc.mode, faces, scripted: true, gaps: gapsOf(block, sc),
        colorIdentity: scry?.colorIdentity || [...new Set(faces.flatMap(f => f.colors))], layout: scry?.layout };
      if (sc.mode === 'Split' && faces[0].subtypes.includes('Room')) { d.room = true; faces.push(...roomFaces(faces)); }
    } else if (scry) {
      // no Forge script: characteristics from Scryfall, every ability is done by hand (M8)
      d = { key: k, name: scry.name, mode: null, scripted: false, colorIdentity: scry.colorIdentity, layout: scry.layout,
        gaps: scry.faces.map((sf, face) => ({ face, part: 'card', text: sf.text || '', missing: ['(kein Forge-Skript)'] })).filter(g => g.text),
        faces: scry.faces.map(sf => {
          const [left, right = ''] = sf.typeLine.split(/\s+—\s+/);
          return faceDef({ name: sf.name, manaCost: null, types: [...left.split(/\s+/), ...right.split(/\s+/)].filter(Boolean),
            pt: sf.power != null ? { p: sf.power, t: sf.toughness } : null, loyalty: sf.loyalty, keywords: [], abilities: [], triggers: [], statics: [], replacements: [], svars: {}, props: {} }, sf);
        }) };
    }
  }
  db.defs.set(k, d);
  return d;
}
