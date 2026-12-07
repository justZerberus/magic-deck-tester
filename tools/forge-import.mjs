// Imports the card scripts of Forge (https://github.com/Card-Forge/forge, GPL-3.0) into web/forge/.
// Usage: node tools/forge-import.mjs [--forge <checkout with forge-gui/res>]
// Without --forge it makes a sparse clone (needs git and network). Run again for new sets.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = new URL('../web/forge/', import.meta.url);
// Lines the engine never reads: Oracle text comes from Scryfall, deck-building hints and comments are dropped.
const DROP = /^(?:Oracle|DeckHints|DeckHas|DeckNeeds|Text|Draft\w*|Variant|HandLifeModifier):|^#/;

const arg = process.argv.indexOf('--forge');
let root = arg > 0 ? process.argv[arg + 1] : null, tmp = null;
if (!root) {
  tmp = mkdtempSync(join(tmpdir(), 'forge-'));
  const git = (...a) => execFileSync('git', a, { cwd: tmp, stdio: ['ignore', 'pipe', 'inherit'] });
  console.log('Hole Forge (Sparse-Checkout) …');
  git('clone', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/Card-Forge/forge', '.');
  git('sparse-checkout', 'set', 'forge-gui/res/cardsfolder', 'forge-gui/res/tokenscripts');
  root = tmp;
}
const res = join(root, 'forge-gui', 'res');
const gitOut = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim(); } catch { return 'unbekannt'; } };

const files = dir => readdirSync(dir).flatMap(f => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) return f === 'rebalanced' ? [] : files(p); // Alchemy rebalanced cards are not paper cards
  return f.endsWith('.txt') ? [p] : [];
});
const slim = text => text.replace(/\r/g, '').split('\n').map(l => l.trimEnd()).filter(l => l && !DROP.test(l)).join('\n');
const nameOf = block => block.match(/^Name:(.*)$/m)?.[1].trim();
// Full card name as Scryfall writes it: "Delver of Secrets // Insectile Aberration" for cards with two faces in one card.
const JOINED = /^AlternateMode:(?:Split|Adventure|Modal|DoubleFaced|Flip|Omen|Prepare)$/m;
const fullName = block => (JOINED.test(block) ? [...block.matchAll(/^Name:(.*)$/gm)].map(m => m[1].trim()).join(' // ') : nameOf(block));

// Cards: one block per script, sorted by name; a card in upcoming/ only counts if no released script has its name.
const blocks = files(join(res, 'cardsfolder')).sort((a, b) => a.includes('/upcoming/') - b.includes('/upcoming/') || a.localeCompare(b))
  .map(p => ({ p, block: slim(readFileSync(p, 'utf8')) }));
// "CopyFaceFrom:Brainstorm": the face is the one of that name in another script.
const faces = new Map();
for (const { block } of blocks) for (const f of block.split(/\n(?=ALTERNATE$|SPECIALIZE)/m)) { const n = nameOf(f); if (n && !/^CopyFaceFrom:/m.test(f)) faces.set(n, f.replace(/^(?:ALTERNATE|SPECIALIZE\S*)\n/, '')); }
const cards = new Map();
for (const { p, block: raw } of blocks) {
  const block = raw.replace(/^CopyFaceFrom:(.*)$/gm, (l, n) => faces.get(n.trim()) ?? l), name = fullName(block);
  if (!name || /^CopyFaceFrom:/m.test(block)) { console.warn(`Übersprungen (kein Name): ${p}`); continue; }
  if (!cards.has(name)) cards.set(name, block);
}
const sorted = [...cards].sort((a, b) => a[0].localeCompare(b[0], 'en')).map(([, b]) => b);

// Tokens are referenced by file name (TokenScript$ r_1_1_goblin): each block starts with "@<file name>".
const tokens = files(join(res, 'tokenscripts')).sort().map(p => `@${p.split('/').pop().slice(0, -4)}\n${slim(readFileSync(p, 'utf8'))}`);

mkdirSync(OUT, { recursive: true });
writeFileSync(new URL('cards.txt', OUT), sorted.join('\n\n') + '\n');
writeFileSync(new URL('tokens.txt', OUT), tokens.join('\n\n') + '\n');
writeFileSync(new URL('VERSION', OUT), `forge ${gitOut('rev-parse', 'HEAD')} ${gitOut('log', '-1', '--format=%cs')}\ncards ${sorted.length}\ntokens ${tokens.length}\n`);
if (tmp) rmSync(tmp, { recursive: true, force: true });
console.log(`${sorted.length} Kartenskripte, ${tokens.length} Spielsteine → web/forge/`);
