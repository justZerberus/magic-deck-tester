// Missing features of named cards. usage: node tools/missing.mjs "Name A" "Name B"
import { readFileSync } from 'node:fs';
import { indexScripts } from '../web/core/forge/parse.js';
import { scriptFeatures, typeWords, missing } from '../web/core/forge/features.js';
import { key } from '../web/engine/deck.js';
import '../web/core/game.js';
const text = readFileSync(new URL('../web/forge/cards.txt', import.meta.url), 'utf8');
const scripts = indexScripts(text), types = typeWords(`${text}\n${readFileSync(new URL('../web/forge/tokens.txt', import.meta.url), 'utf8')}`); // token types too, as coverage.mjs
for (const n of process.argv.slice(2)) { const b = scripts.get(key(n)); console.log(n, b ? missing(scriptFeatures(b, types)) : 'kein Skript'); }
