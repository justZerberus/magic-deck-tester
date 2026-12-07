// Bundled decks (web/decks/): index complete, every deck has a commander, card data for tests present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseDeck, commandersOf, key } from '../web/engine/deck.js';

const dir = new URL('../web/decks/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));
const files = readdirSync(dir).filter(f => f.endsWith('.txt'));
const cards = JSON.parse(readFileSync(new URL('../test/data/cards.json', import.meta.url), 'utf8'));
const HINT = 'Kartendaten fehlen: node tools/test-cards.mjs ausführen (mit Netz) und test/data/cards.json einchecken.';

test('decks: every .txt in web/decks is listed in index.json', () => {
  const listed = index.map(e => e.file);
  assert.deepEqual(files.filter(f => !listed.includes(f)), [], 'nicht in index.json eingetragen');
});

test('decks: every index.json entry has a file', () => {
  assert.ok(index.every(e => typeof e.file === 'string'), 'jeder Eintrag braucht "file"');
  assert.deepEqual(index.map(e => e.file).filter(f => !files.includes(f)), [], 'Datei fehlt in web/decks/');
  assert.equal(new Set(index.map(e => e.file)).size, index.length, 'doppelter Eintrag');
});

for (const { file } of index.filter(e => files.includes(e.file))) {
  test(`decks: ${file} has a commander`, () => {
    const entries = parseDeck(readFileSync(new URL(file, dir), 'utf8'));
    assert.ok(entries.length, 'Deckliste ist leer');
    const missing = entries.filter(e => !cards[key(e.name)]).map(e => e.name);
    assert.deepEqual(missing, [], HINT);
    assert.ok(commandersOf(entries, cards).length, 'kein Commander erkannt (Abschnitt „Commander“, *CMDR*, [Commander] oder allein im letzten Absatz)');
  });
}
