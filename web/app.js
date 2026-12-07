// App shell: routing between deck list, deck editor and the game; undo and persistence.
import { html, render, useState, useReducer, useEffect } from './vendor/preact-htm.js';
import { Game } from './engine/game.js';
import { Table } from './engine/table.js';
import { parseDeck } from './engine/deck.js';
import { DeckList, DeckEditor, ensureCards, allDecks, loadBundled } from './decks.js';
import { Board } from './board.js';
import { db, saveDb, load, save, toast, Toasts } from './ui.js';
import * as net from './lan.js';

// Solo: `game` against goldfish opponents. Table: `table` with bots; `me` is your seat (-1: you only watch bots).
// LAN: as host, `lan` holds the room and its players; as a guest, `guest` holds the link and `table` is the host's state.
let table, game, deckId, setup, me, lan = null, guest = null;
function loadSaved() {
  const saved = load('mdt.game', null);
  table = saved?.table ? new Table(saved.table, db) : null;
  for (const st of table?.t.seats || []) if (st.kind === 'remote') st.kind = 'bot'; // the other devices are gone after a reload
  game = table ? null : saved?.s ? new Game(saved.s, db) : null;
  ({ deckId, setup, me = 0 } = saved || {});
}
loadSaved();
let undoStack = [];
const mine = () => (table ? table.games[Math.max(0, me)] : game);
const snapshot = () => JSON.stringify(table ? table.toJSON() : game.s);
const restore = snap => { if (table) table = new Table(JSON.parse(snap), db); else game.s = JSON.parse(snap); };
let sending = null;
const persist = () => {
  if (guest) return; // a guest only shows the host's game
  save('mdt.game', table ? { table: table.toJSON(), setup, me } : game ? { deckId, s: game.s } : null);
  if (lan?.started && !sending) { // send the table to the other devices, at most every 120 ms
    sending = setTimeout(() => {
      sending = null;
      const msg = JSON.stringify({ t: 'state', table: table.toJSON() });
      for (const st of lan.seats) if (st.conn) lan.net.send(st.conn, msg);
    }, 120);
  }
};
const endLan = () => {
  if (lan?.started && table) for (const st of table.t.seats) if (st.kind === 'remote') st.kind = 'bot'; // bots take over the other devices' seats
  lan?.net.close();
  lan = null;
};
const short = n => n.split(/,| \/\//)[0];

function App() {
  const [view, setView] = useState({ name: 'decks' });
  const [, tick] = useReducer(n => n + 1, 0);
  const [settings, setSettingsState] = useState(load('mdt.settings', { opponents: 3 }));
  const [busy, setBusy] = useState('');
  const [seat, setSeat] = useState(me);
  const [paused, setPaused] = useState(false);
  const setSettings = v => { setSettingsState(v); save('mdt.settings', v); };
  const speed = settings.botSpeed ?? 700;
  useEffect(() => { loadBundled().then(tick, e => console.error('Mitgelieferte Decks:', e)); }, []);

  // bots play on their own, one action per tick (on the host's device)
  useEffect(() => {
    if (view.name !== 'game' || !table || paused || guest) return;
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
    if (guest) { guest.net.send({ t: 'act', calls: net.callsOf(fn) }); return true; } // the host checks it and sends the new state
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
    if (!undoStack.length || lan || guest) return; // with other devices at the table there is no going back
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
    endLan();
    game = Game.create({ library, commanders: deck.commanders, opponents: settings.opponents }, db);
    table = null;
    deckId = deck.id;
    undoStack = [];
    persist();
    setView({ name: 'game' });
    tick();
  }

  /** seats: [{kind: 'human' | 'bot' | 'remote', deckId}]; remote seats open a room for the other devices first. */
  async function playTable(seats) {
    const decks = allDecks(), list = seats.map(st => decks.find(d => d.id === st.deckId));
    if (list.some(d => !d?.commanders.length)) { toast('Jeder Platz braucht ein Deck mit Commander.'); return; }
    if (seats.some(st => st.kind === 'remote') && !lan) { openRoom(seats); return; }
    setBusy('Lade Karten …');
    try {
      const missing = await ensureCards(list.flatMap(d => parseDeck(d.text)));
      if (missing.length) toast(`Unbekannte Karten: ${missing.join(', ')}`);
    } catch {
      toast('Scryfall nicht erreichbar – es werden die gespeicherten Kartendaten genutzt.');
    } finally { setBusy(''); }
    const you = lan ? settings.playerName || 'Gastgeber' : 'Du';
    table = Table.create(seats.map((st, i) => {
      const p = lan?.seats[i].player; // a player on another device brings their own deck
      if (p) return { name: p.name, kind: 'remote', library: parseDeck(p.deck.text).flatMap(e => Array(e.qty).fill(e.name)), commanders: p.deck.commanders };
      return { name: st.kind === 'human' ? you : `Bot ${i + 1} (${list[i].commanders.map(short).join(' & ')})`, kind: st.kind === 'human' ? 'human' : 'bot',
        library: parseDeck(list[i].text).flatMap(e => Array(e.qty).fill(e.name)), commanders: list[i].commanders };
    }), db);
    if (!lan) endLan();
    else {
      lan.started = true;
      const cards = net.cardsFor(db, table.games.flatMap(g => Object.values(g.s.objs).map(o => o.name)));
      lan.seats.forEach((st, i) => st.conn && lan.net.send(st.conn, { t: 'start', seat: i, cards }));
    }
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

  // ---------- LAN: host ----------
  async function openRoom(seats) {
    const code = net.newCode();
    setBusy('Öffne Raum …');
    try {
      lan = { code, seats: seats.map(st => ({ ...st })), started: false };
      lan.net = await net.host(code, {
        onHello(conn, m) {
          const free = lan.seats.findIndex(st => st.kind === 'remote' && !st.conn && (!lan.started || st.player?.name === m.name));
          if (free < 0) { lan.net.send(conn, { t: 'bye', msg: lan.started ? 'Das Spiel läuft schon.' : 'Der Tisch ist voll.' }); setTimeout(() => conn.close(), 500); return; }
          Object.assign(lan.seats[free], { conn, player: { name: String(m.name || 'Mitspieler').slice(0, 24), deck: m.deck } });
          Object.assign(db, m.cards || {});
          saveDb();
          toast(`${lan.seats[free].player.name} ist da.`);
          if (lan.started) { // back after losing the connection: the bot hands the seat back
            table.t.seats[free].kind = 'remote';
            lan.net.send(conn, { t: 'start', seat: free, cards: net.cardsFor(db, table.games.flatMap(g => Object.values(g.s.objs).map(o => o.name))) });
            persist();
          }
          lobbyNews();
          tick();
        },
        onMessage(conn, m) {
          const i = lan?.seats.findIndex(st => st.conn === conn);
          if (m.t !== 'act' || !lan?.started || i < 0) return;
          const snap = snapshot();
          try { net.runCalls(table.games[i], m.calls); table.settle(); } catch (e) {
            restore(snap);
            lan.net.send(conn, { t: 'error', msg: e.message });
          }
          persist();
          tick();
        },
        onClose(conn) {
          const i = lan?.seats.findIndex(st => st.conn === conn);
          if (i == null || i < 0) return;
          lan.seats[i].conn = null;
          if (lan.started) {
            table.t.seats[i].kind = 'bot';
            toast(`${table.name(i)} ist getrennt – ein Bot spielt weiter, bis er zurück ist.`);
            persist();
          } else { lan.seats[i].player = null; lobbyNews(); }
          tick();
        },
        onError: e => toast(e.message),
      });
      setView({ name: 'lobby' });
    } catch (e) { lan = null; toast(e.message); } finally { setBusy(''); }
  }
  const lobbyNews = () => {
    const seats = lan.seats.map(st => (st.kind === 'human' ? settings.playerName || 'Gastgeber' : st.kind === 'bot' ? 'Bot' : st.player?.name || 'frei'));
    for (const st of lan.seats) if (st.conn) lan.net.send(st.conn, { t: 'lobby', seats });
  };

  // ---------- LAN: guest ----------
  async function joinRoom(code, deck) {
    setBusy('Verbinde …');
    try {
      const entries = parseDeck(deck.text);
      await ensureCards(entries).catch(() => {});
      const hello = { t: 'hello', name: settings.playerName || 'Mitspieler', deck: { name: deck.name, text: deck.text, commanders: deck.commanders },
        cards: net.cardsFor(db, [...entries.map(e => e.name), ...deck.commanders]) };
      guest = { lobby: null, seat: -1 };
      guest.net = await net.join(code, hello, {
        onMessage(m) {
          if (m.t === 'lobby') guest.lobby = m.seats;
          else if (m.t === 'start') { Object.assign(db, m.cards); saveDb(); guest.seat = m.seat; setSeat(m.seat); }
          else if (m.t === 'state' && guest.seat >= 0) {
            table = new Table(m.table, db);
            game = null;
            me = guest.seat;
            setView(v => (v.name === 'game' ? v : { name: 'game' }));
          } else if (m.t === 'error' || m.t === 'bye') toast(m.msg);
          tick();
        },
        onClose() { if (guest) { toast('Die Verbindung zum Gastgeber ist getrennt.'); leave(); } },
      });
      setView({ name: 'lobby' });
    } catch (e) { guest = null; toast(e.message); } finally { setBusy(''); }
  }
  const leave = () => {
    if (guest) { const g = guest; guest = null; g.net?.close(); loadSaved(); }
    else endLan();
    setView({ name: 'decks' });
  };

  const restart = () => {
    if (guest) return;
    if (table && setup) { playTable(setup); return; }
    const deck = allDecks().find(d => d.id === deckId);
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
  if (view.name === 'lobby' && (lan || guest)) {
    page = html`<${Lobby} lan=${lan} guest=${guest} you=${settings.playerName} onStart=${() => playTable(lan.seats.map(({ kind, deckId }) => ({ kind, deckId })))} onLeave=${leave} />`;
  } else if (view.name === 'game' && table) {
    const shown = me >= 0 && mine().s.prompt ? me : Math.min(Math.max(0, seat), table.games.length - 1); // questions for you come first
    page = html`<${Board} key=${shown} game=${table.games[shown]} act=${act} undo=${undo} canUndo=${undoStack.length > 0 && !lan && !guest}
      onExit=${() => (guest || lan ? confirm('Tisch verlassen? Die Verbindung wird getrennt.') && leave() : setView({ name: 'decks' }))}
      onRestart=${guest ? null : restart} table=${table} me=${me} onSeat=${setSeat}
      bots=${guest ? null : { speed, setSpeed: v => setSettings({ ...settings, botSpeed: v }), paused, setPaused }} />`;
  } else if (view.name === 'game' && game) {
    page = html`<${Board} game=${game} act=${act} undo=${undo} canUndo=${undoStack.length > 0}
      onExit=${() => setView({ name: 'decks' })} onRestart=${restart} />`;
  } else if (view.name === 'edit') {
    page = html`<${DeckEditor} deck=${view.deck} onDone=${() => setView({ name: 'decks' })} onPlay=${play} />`;
  } else {
    page = html`<${DeckList} hasGame=${!!(game || table)} onResume=${() => setView({ name: lan && !lan.started ? 'lobby' : 'game' })} onPlay=${play} onTable=${playTable} onJoin=${joinRoom}
      onEdit=${deck => setView({ name: 'edit', deck })} settings=${settings} setSettings=${setSettings} />`;
  }
  return html`${page}${busy && html`<div class="overlay"><div class="modal"><div class="modal-body">${busy}</div></div></div>`}<${Toasts} />`;
}

/** Waiting room: the host sees the room code and who has joined; guests wait for the start. */
function Lobby({ lan, guest, you, onStart, onLeave }) {
  if (guest) {
    return html`<div class="page"><h1>Tisch beitreten</h1>
      <p>Verbunden. Warte, bis der Gastgeber das Spiel startet …</p>
      ${guest.lobby && html`<ul class="decks">${guest.lobby.map((n, i) => html`<li><span>Platz ${i + 1}: <b>${n}</b></span></li>`)}</ul>`}
      <button class="wide" onClick=${onLeave}>Verlassen</button></div>`;
  }
  const decks = allDecks();
  return html`<div class="page"><h1>Raum ${lan.code}</h1>
    <p>Die anderen tippen auf ihrem Gerät „Einem Tisch beitreten“ und geben diesen Raumcode ein:</p>
    <p class="roomcode">${lan.code}</p>
    <ul class="decks">${lan.seats.map((st, i) => html`<li><span>Platz ${i + 1}: <b>${st.kind === 'human' ? you || 'Gastgeber' : st.kind === 'bot' ? 'Bot' : st.player?.name || 'wartet auf Mitspieler …'}</b>
      <span class="muted"> · ${st.player ? st.player.deck.name : decks.find(d => d.id === st.deckId)?.name || ''}</span></span></li>`)}</ul>
    <p class="muted small">Freie Plätze übernimmt beim Start ein Bot mit dem eingestellten Deck.</p>
    <button class="primary wide" onClick=${onStart}>Spiel starten</button>
    <button class="wide" onClick=${onLeave}>Raum schließen</button></div>`;
}

window.addEventListener('pagehide', () => { guest?.net.close(); lan?.net.close(); }); // tell the others right away

render(html`<${App} />`, document.getElementById('app'));
