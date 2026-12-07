// Decklist parsing (Moxfield, Archidekt, ManaBox, MTGA, plain "1 Sol Ring") and Commander deck checks.
import { analyze } from './cards.js';

export const key = name => name.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

const SECTION = /^(?:\/\/\s*)?(commanders?|deck|main(?:board)?|sideboard|maybe(?:board)?|companion|considering|tokens?)\s*(?:\(\d+\))?\s*:?$/i;
const CATEGORY = /^(?:\/\/\s*)?[A-Za-z][A-Za-z &/-]*\s\(\d+\)\s*:?$/; // "Creatures (25)" headers in grouped exports

/** Text -> [{qty, name, commander, block}] (duplicates merged, sideboard/maybeboard ignored). block = paragraph number. */
export function parseDeck(text) {
  const out = new Map();
  let section = 'deck', block = 0, gap = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { gap = out.size > 0; continue; }
    if (gap) { block++; gap = false; }
    const sec = line.match(SECTION);
    if (sec) {
      const s = sec[1].toLowerCase();
      section = s.startsWith('commander') ? 'commander' : /^(deck|main)/.test(s) ? 'deck' : 'skip';
      continue;
    }
    if (CATEGORY.test(line)) { section = 'deck'; continue; }
    if (/^(#|\/\/|sb:)/i.test(line) || section === 'skip') continue;
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    let name = m ? m[2] : line;
    const commander = section === 'commander' || /\*CMDR\*|\[commander/i.test(name);
    name = name
      .replace(/\s*\[[^\]]*\]/g, '')          // Archidekt categories
      .replace(/\s*\^[^^]*\^/g, '')           // Archidekt colour tags
      .replace(/\s*\*[A-Z]+\*/gi, '')         // *F*, *CMDR*, *E*
      .replace(/\s+\([A-Za-z0-9]{2,6}\)(\s+\S+)?\s*$/, '') // (SET) 123
      .replace(/[’‘]/g, "'").trim();
    if (!name) continue;
    const k = key(name);
    const e = out.get(k) || { qty: 0, name, commander: false, block };
    e.qty += m ? +m[1] : 1;
    e.commander ||= commander;
    out.set(k, e);
  }
  return [...out.values()];
}

/** No commander marked: MTGO-style lists put it alone in the last (or first) paragraph. */
export function guessCommanders(entries, db) {
  const last = Math.max(...entries.map(e => e.block));
  for (const b of last > 0 ? [last, 0] : []) {
    const es = entries.filter(e => e.block === b);
    if (es.length <= 2 && es.every(e => e.qty === 1 && db[key(e.name)] && COMMANDER_OK(db[key(e.name)]))) return es.map(e => e.name);
  }
  return [];
}

/** Commanders as the import finds them: marked in the list, else guessed from the paragraphs (needs card data). */
export const commandersOf = (entries, db) => {
  const marked = entries.filter(e => e.commander).map(e => e.name);
  return marked.length ? marked : guessCommanders(entries, db);
};

/** Entries guessCommanders looks at (lone cards in the last or first paragraph), to fetch their card data first. */
export const commanderCandidates = entries => {
  const last = Math.max(...entries.map(e => e.block));
  return [last, 0].flatMap(b => { const es = entries.filter(e => e.block === b); return es.length <= 2 ? es : []; });
};

const COMMANDER_OK = card => {
  const f = card.faces[0], a = analyze(f, card);
  return (a.types.includes('legendary') && a.types.includes('creature')) || /can be your commander/i.test(f.text);
};
export const canBeCommander = COMMANDER_OK;

const PARTNERS = /partner|friends forever|choose a background|doctor's companion/i;

/** Commander deck checks -> list of German warnings (empty = legal as far as we can tell). */
export function validate(entries, db, commanders) {
  const w = [];
  const total = entries.reduce((n, e) => n + e.qty, 0);
  if (total !== 100) w.push(`Das Deck hat ${total} Karten statt 100 (inkl. Commander).`);
  const cmd = commanders.map(n => db[key(n)]).filter(Boolean);
  if (!cmd.length) w.push('Kein Commander gewählt.');
  for (const c of cmd) if (!COMMANDER_OK(c)) w.push(`${c.name} ist keine legendäre Kreatur und kann nicht Commander sein.`);
  if (cmd.length === 2 && !cmd.every(c => PARTNERS.test(c.faces[0].text) || /background/i.test(c.faces[0].typeLine))) w.push('Zwei Commander sind nur mit Partner/Hintergrund erlaubt.');
  if (cmd.length > 2) w.push('Höchstens zwei Commander erlaubt.');
  const identity = new Set(cmd.flatMap(c => c.colorIdentity));
  for (const e of entries) {
    const c = db[key(e.name)];
    if (!c) continue;
    const anyNumber = /a deck can have any number of cards named/i.test(c.faces[0].text);
    const upTo = c.faces[0].text.match(/a deck can have up to (\w+) cards named/i);
    if (e.qty > 1 && !/basic/i.test(c.faces[0].typeLine) && !anyNumber && !upTo) w.push(`${c.name}: ${e.qty} Kopien (Singleton – nur 1 erlaubt).`);
    if (cmd.length && c.colorIdentity.some(x => !identity.has(x))) w.push(`${c.name} liegt außerhalb der Farbidentität des Commanders.`);
    if (c.legal === 'banned') w.push(`${c.name} ist im Commander-Format gebannt.`);
    else if (c.legal === 'not_legal') w.push(`${c.name} ist im Commander-Format nicht legal.`);
  }
  return w;
}
