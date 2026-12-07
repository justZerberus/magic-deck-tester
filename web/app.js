// App shell: routing between deck list, deck editor and the game; undo and persistence.
import { html, render, useState, useReducer } from './vendor/preact-htm.js';
import { Game } from './engine/game.js';
import { parseDeck, key } from './engine/deck.js';
import { DeckList, DeckEditor, ensureCards, loadDecks } from './decks.js';
import { Board } from './board.js';
import { db, load, save, toast, Toasts } from './ui.js';

const saved = load('mdt.game', null);
let game = saved ? new Game(saved.s, db) : null;
let deckId = saved?.deckId;
let undoStack = [];
const persist = () => game && save('mdt.game', { deckId, s: game.s });

function App() {
  const [view, setView] = useState({ name: 'decks' });
  const [, tick] = useReducer(n => n + 1, 0);
  const [settings, setSettingsState] = useState(load('mdt.settings', { opponents: 3 }));
  const [busy, setBusy] = useState('');
  const setSettings = v => { setSettingsState(v); save('mdt.settings', v); };

  const act = fn => {
    const snap = JSON.stringify(game.s);
    try {
      fn(game);
      undoStack.push(snap);
      if (undoStack.length > 100) undoStack.shift();
    } catch (e) {
      game.s = JSON.parse(snap); // illegal action: roll back everything it touched
      if (!(e instanceof Error) || e.constructor !== Error) console.error(e);
      toast(e.message);
    }
    persist();
    tick();
  };
  const undo = () => {
    if (!undoStack.length) return;
    game.s = JSON.parse(undoStack.pop());
    persist();
    tick();
  };

  async function play(deck) {
    const entries = parseDeck(deck.text);
    setBusy('Lade Karten …');
    try {
      const missing = await ensureCards(entries);
      if (missing.length) toast(`Unbekannte Karten: ${missing.join(', ')}`);
    } catch {
      toast('Scryfall nicht erreichbar – es werden die gespeicherten Kartendaten genutzt.');
    } finally { setBusy(''); }
    const isCmd = n => deck.commanders.some(c => key(c) === key(n));
    const library = entries.flatMap(e => Array(isCmd(e.name) ? e.qty - 1 : e.qty).fill(e.name));
    game = Game.create({ library, commanders: deck.commanders, opponents: settings.opponents }, db);
    deckId = deck.id;
    undoStack = [];
    persist();
    setView({ name: 'game' });
    tick();
  }

  const restart = () => {
    const deck = loadDecks().find(d => d.id === deckId);
    if (deck) play(deck); else toast('Deck nicht mehr vorhanden.');
  };

  // Android back button (see MainActivity): close the topmost dialog, else go back to the deck list.
  window.onBack = () => {
    if (view.name === 'game' && window.boardBack?.()) return true;
    if (view.name !== 'decks') { setView({ name: 'decks' }); return true; }
    return false;
  };
  if (view.name !== 'game') window.boardBack = null;

  let page;
  if (view.name === 'game' && game) {
    page = html`<${Board} game=${game} act=${act} undo=${undo} canUndo=${undoStack.length > 0}
      onExit=${() => setView({ name: 'decks' })} onRestart=${restart} />`;
  } else if (view.name === 'edit') {
    page = html`<${DeckEditor} deck=${view.deck} onDone=${() => setView({ name: 'decks' })} onPlay=${play} />`;
  } else {
    page = html`<${DeckList} hasGame=${!!game} onResume=${() => setView({ name: 'game' })} onPlay=${play}
      onEdit=${deck => setView({ name: 'edit', deck })} settings=${settings} setSettings=${setSettings} />`;
  }
  return html`${page}${busy && html`<div class="overlay"><div class="modal"><div class="modal-body">${busy}</div></div></div>`}<${Toasts} />`;
}

render(html`<${App} />`, document.getElementById('app'));
