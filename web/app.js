// App shell: routing between deck list, deck editor and the game; undo and persistence.
import { html, render, useState, useReducer, useEffect } from './vendor/preact-htm.js';
import { Game } from './engine/game.js';
import { Table } from './engine/table.js';
import { parseDeck } from './engine/deck.js';
import { DeckList, DeckEditor, ensureCards, loadDecks } from './decks.js';
import { Board } from './board.js';
import { db, load, save, toast, Toasts } from './ui.js';

// Solo: `game` against goldfish opponents. Table: `table` with bots; `me` is your seat (-1: you only watch bots).
const saved = load('mdt.game', null);
let table = saved?.table ? new Table(saved.table, db) : null;
let game = table ? null : saved?.s ? new Game(saved.s, db) : null;
let deckId = saved?.deckId, setup = saved?.setup, me = saved?.me ?? 0;
let undoStack = [];
const mine = () => (table ? table.games[Math.max(0, me)] : game);
const snapshot = () => JSON.stringify(table ? table.toJSON() : game.s);
const restore = snap => { if (table) table = new Table(JSON.parse(snap), db); else game.s = JSON.parse(snap); };
const persist = () => save('mdt.game', table ? { table: table.toJSON(), setup, me } : game ? { deckId, s: game.s } : null);

function App() {
  const [view, setView] = useState({ name: 'decks' });
  const [, tick] = useReducer(n => n + 1, 0);
  const [settings, setSettingsState] = useState(load('mdt.settings', { opponents: 3 }));
  const [busy, setBusy] = useState('');
  const [seat, setSeat] = useState(me);
  const [paused, setPaused] = useState(false);
  const setSettings = v => { setSettingsState(v); save('mdt.settings', v); };
  const speed = settings.botSpeed ?? 700;

  // bots play on their own, one action per tick
  useEffect(() => {
    if (view.name !== 'game' || !table || paused) return;
    const i = table.actor();
    if (i < 0 || !table.isBot(i)) return;
    const t = setTimeout(() => {
      try { table.botStep(); } catch (e) { console.error(e); toast(`Bot-Fehler: ${e.message}`); setPaused(true); }
      persist();
      tick();
    }, speed);
    return () => clearTimeout(t);
  });

  /** Run a game action; returns false (and rolls back) if it was illegal. */
  const act = fn => {
    const snap = snapshot(), g = mine(), n0 = g.s.logN || 0;
    let ok = true;
    try {
      fn(g);
      table?.settle();
      undoStack.push(snap);
      if (undoStack.length > 100) undoStack.shift();
      // triggers resolve on their own, so show what they did
      const fired = mine().s.log.slice(0, (mine().s.logN || 0) - n0).reverse().filter(l => /^Z\d+: (Auslöser: |ⓘ )/.test(l)).map(l => l.replace(/^Z\d+: (Auslöser: )?/, (_, a) => a ? '⚡ ' : ''));
      const counts = new Map();
      for (const l of fired) counts.set(l, (counts.get(l) || 0) + 1);
      [...counts].slice(0, 3).forEach(([l, n]) => toast(`${n > 1 ? `${n}× ` : ''}${l.length > 110 ? l.slice(0, 107) + '…' : l}`));
      if (counts.size > 3) toast(`… und ${counts.size - 3} weitere Auslöser (☰ → Protokoll)`);
    } catch (e) {
      ok = false;
      restore(snap); // illegal action: roll back everything it touched
      if (!(e instanceof Error) || e.constructor !== Error) console.error(e);
      toast(e.message);
    }
    persist();
    tick();
    return ok;
  };
  const undo = () => {
    if (!undoStack.length) return;
    restore(undoStack.pop());
    persist();
    tick();
  };

  async function play(deck) {
    if (!deck.commanders.length) { toast('Wähle zuerst einen Commander (Deck prüfen → Commander antippen).'); setView({ name: 'edit', deck }); return; }
    const entries = parseDeck(deck.text);
    setBusy('Lade Karten …');
    try {
      const missing = await ensureCards(entries);
      if (missing.length) toast(`Unbekannte Karten: ${missing.join(', ')}`);
    } catch {
      toast('Scryfall nicht erreichbar – es werden die gespeicherten Kartendaten genutzt.');
    } finally { setBusy(''); }
    const library = entries.flatMap(e => Array(e.qty).fill(e.name)); // Game.create keeps commanders out of it
    game = Game.create({ library, commanders: deck.commanders, opponents: settings.opponents }, db);
    table = null;
    deckId = deck.id;
    undoStack = [];
    persist();
    setView({ name: 'game' });
    tick();
  }

  /** seats: [{kind: 'human' | 'bot', deckId}] */
  async function playTable(seats) {
    const decks = loadDecks(), list = seats.map(st => decks.find(d => d.id === st.deckId));
    if (list.some(d => !d?.commanders.length)) { toast('Jeder Platz braucht ein Deck mit Commander.'); return; }
    setBusy('Lade Karten …');
    try {
      const missing = await ensureCards(list.flatMap(d => parseDeck(d.text)));
      if (missing.length) toast(`Unbekannte Karten: ${missing.join(', ')}`);
    } catch {
      toast('Scryfall nicht erreichbar – es werden die gespeicherten Kartendaten genutzt.');
    } finally { setBusy(''); }
    const short = n => n.split(/,| \/\//)[0];
    table = Table.create(seats.map((st, i) => ({
      name: st.kind === 'human' ? 'Du' : `Bot ${i + 1} (${list[i].commanders.map(short).join(' & ')})`, kind: st.kind,
      library: parseDeck(list[i].text).flatMap(e => Array(e.qty).fill(e.name)), commanders: list[i].commanders,
    })), db);
    game = null;
    setup = seats;
    me = seats.findIndex(st => st.kind === 'human');
    setSeat(Math.max(0, me));
    setPaused(false);
    undoStack = [];
    persist();
    setView({ name: 'game' });
    tick();
  }

  const restart = () => {
    if (table && setup) { playTable(setup); return; }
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
  if (view.name === 'game' && table) {
    const shown = me >= 0 && mine().s.prompt ? me : Math.min(Math.max(0, seat), table.games.length - 1); // questions for you come first
    page = html`<${Board} key=${shown} game=${table.games[shown]} act=${act} undo=${undo} canUndo=${undoStack.length > 0}
      onExit=${() => setView({ name: 'decks' })} onRestart=${restart} table=${table} me=${me} onSeat=${setSeat}
      bots=${{ speed, setSpeed: v => setSettings({ ...settings, botSpeed: v }), paused, setPaused }} />`;
  } else if (view.name === 'game' && game) {
    page = html`<${Board} game=${game} act=${act} undo=${undo} canUndo=${undoStack.length > 0}
      onExit=${() => setView({ name: 'decks' })} onRestart=${restart} />`;
  } else if (view.name === 'edit') {
    page = html`<${DeckEditor} deck=${view.deck} onDone=${() => setView({ name: 'decks' })} onPlay=${play} />`;
  } else {
    page = html`<${DeckList} hasGame=${!!(game || table)} onResume=${() => setView({ name: 'game' })} onPlay=${play} onTable=${playTable}
      onEdit=${deck => setView({ name: 'edit', deck })} settings=${settings} setSettings=${setSettings} />`;
  }
  return html`${page}${busy && html`<div class="overlay"><div class="modal"><div class="modal-body">${busy}</div></div></div>`}<${Toasts} />`;
}

render(html`<${App} />`, document.getElementById('app'));
