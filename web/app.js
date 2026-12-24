// App shell: routing between deck list, deck editor and the game. The game runs on the rules core (web/core/):
// this device holds the state, bots play their seats, players on other devices get their view and send actions.
import { html, render, useState, useReducer, useEffect } from './vendor/preact-htm.js';
import { newGame, act, Illegal } from './core/game.js';
import { view } from './core/view.js';
import { playerController } from './core/state.js';
import { botStep } from './core/bot.js';
import { loadForge, loadCards } from './core/db.js';
import { parseDeck } from './engine/deck.js';
import { DeckList, DeckEditor, ensureCards, allDecks, loadBundled } from './decks.js';
import { Board } from './board.js';
import { db, load, save, saveDb, toast, Toasts } from './ui.js';
import * as net from './lan.js';

// g: the game on this device {s, seats: [{kind: 'human'|'bot'|'remote'|'dummy', level}], setup, me (-1: only bots)}.
// LAN: as host, `lan` holds the room and its players; as a guest, `guest` holds the link and the host's latest view.
localStorage.removeItem('mdt.game'); // the old engine's save game
let g = load('mdt.core', null), lan = null, guest = null;
const memos = {};
let forge = null;
/** Forge scripts (rules of every card) are loaded once, on the first game. */
const ready = () => (forge ||= Promise.all(['forge/cards.txt', 'forge/tokens.txt'].map(f => fetch(f).then(r => {
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  return r.text();
}))).then(([cards, tokens]) => loadForge(cards, tokens), e => { forge = null; throw e; }));

/** Who has to act now: the seat with a decision, else the one with priority. */
const actor = s => (s.over ? null : s.decision ? s.decision.seat : s.turn.priority);
/** 724.5: the seat device player i acts as now: the player they control, when that one is to act; else themselves. */
const actingSeat = (s, i) => { const a = actor(s); return a != null && a !== i && playerController(s, a) === i ? a : i; };
/** What player i sees: as the controller of the acting player their view (724.4), as a controlled player no choices of their own. */
function seatView(s, i) {
  if (i == null) return view(s, null);
  const as = actingSeat(s, i), v = view(s, as);
  if (as !== i) return { ...v, steering: as };
  if (playerController(s, i) === i) return v;
  return { ...v, actions: [], mana: [], playFrom: {}, steeredBy: s.turn.controller, decision: v.decision && { seat: s.turn.controller, kind: v.decision.ask?.kind ?? v.decision.kind } };
}
/** Bot level of a seat; players on other devices who lost the connection are played by a bot until they return. */
const botLevel = i => {
  const st = g?.seats[i];
  return st?.kind === 'bot' ? st.level || 'medium' : st?.kind === 'remote' && !lan?.seats[i]?.conn ? 'medium' : null;
};

let saving = null, sending = null;
const persist = () => {
  saving ||= setTimeout(() => { saving = null; save('mdt.core', g); }, 400); // at most every 400 ms
  if (lan?.started && !sending) { // the other devices get their view, at most every 120 ms
    sending = setTimeout(() => {
      sending = null;
      lan.seats.forEach((st, i) => st.conn && lan.net.send(st.conn, { t: 'view', view: seatView(g.s, i) }));
    }, 120);
  }
};
const endLan = () => { lan?.net.close(); lan = null; };
const short = n => n.split(/,| \/\//)[0];
const LEVELS = { easy: 'leicht', medium: 'mittel', hard: 'schwer' };
/** Solo against goldfish opponents: by default only main 1 (on to combat) and main 2 (on to the end step) wait for a click. */
const modeOf = setup => (setup?.solo != null ? 'solo' : 'table');

function App() {
  const [page, setPage] = useState('decks');
  const [editing, setEditing] = useState(null);
  const [, tick] = useReducer(n => n + 1, 0);
  const [settings, setSettingsState] = useState(load('mdt.settings', { opponents: 3 }));
  const [busy, setBusy] = useState('');
  const [paused, setPaused] = useState(false);
  const setSettings = v => { setSettingsState(v); save('mdt.settings', v); };
  const speed = settings.botSpeed ?? 700;
  useEffect(() => { loadBundled().then(tick, e => console.error('Mitgelieferte Decks:', e)); }, []);

  const update = s => { g.s = s; persist(); tick(); };
  /** Apply an action of `seat`; illegal actions only show why. */
  const apply = (seat, action) => {
    if (action.type !== 'settings' && action.type !== 'concede') { if (playerController(g.s, seat) !== seat && actingSeat(g.s, seat) === seat) return 'Du wirst gerade gesteuert.'; seat = actingSeat(g.s, seat); } // 724.5; 724.6: conceding stays your own
    try { update(act(g.s, seat, action)); return null; } catch (e) {
      if (!(e instanceof Illegal)) console.error(e);
      return e.message;
    }
  };
  const send = action => {
    if (guest) { guest.net.send({ t: 'act', action }); return; } // the host checks it and sends the new view
    const err = apply(g.me, action);
    if (err) toast(err);
    else if (action.type === 'settings') setSettings({ ...settings, gameSettings: { ...settings.gameSettings, [modeOf(g.setup)]: { ...g.s.players[g.me].settings } } }); // kept for the next game (new key: saves under `game` may hold the old all-steps stops)
  };

  // bots play on their own, one move per tick; moves nobody sees (passing priority) don't wait
  useEffect(() => {
    if (page !== 'game' || !g || guest || paused) return;
    const seat = actor(g.s), level = seat != null && botLevel(playerController(g.s, seat)); // 724.5: a bot also plays a player it controls
    if (!level) return;
    const t = setTimeout(() => {
      const before = g.s.log.at(-1);
      try {
        update(botStep(g.s, seat, level, memos[seat] ||= {}));
        g.quiet = g.s.log.at(-1) === before;
      } catch (e) { console.error(e); toast(`Bot-Fehler: ${e.message}`); setPaused(true); }
    }, g.quiet ? 0 : speed);
    return () => clearTimeout(t);
  });

  /** players: as createState wants them; seats: who plays each seat on this device. */
  async function start(players, seats, setup, entries) {
    setBusy('Lade Karten …');
    try {
      const missing = await ensureCards(entries).catch(() => { toast('Scryfall nicht erreichbar – es werden die gespeicherten Kartendaten genutzt.'); return []; });
      if (missing.length) toast(`Unbekannte Karten: ${missing.join(', ')}`);
      setBusy('Lade Regeln …');
      await ready();
      loadCards(db);
      for (const k in memos) delete memos[k];
      g = { s: newGame({ players, seed: Math.floor(Math.random() * 2 ** 31) }), seats, setup, me: seats.findIndex(st => st.kind === 'human') };
      const mine = settings.gameSettings?.[modeOf(setup)]; // the settings of the last game of this kind
      if (mine && g.me >= 0) try { g.s = act(g.s, g.me, { type: 'settings', settings: mine }); } catch (e) { console.warn('Gespeicherte Einstellungen ungültig:', e.message); }
      if (lan) {
        lan.started = true;
        lan.seats.forEach((st, i) => st.conn && lan.net.send(st.conn, { t: 'start', seat: i }));
      }
      setPaused(false);
      persist();
      setPage('game');
    } catch (e) { console.error(e); toast(e.message); } finally { setBusy(''); }
  }

  /** Solo: your deck against goldfish opponents that take no turns. */
  function play(deck) {
    if (!deck.commanders.length) { toast('Wähle zuerst einen Commander (Deck prüfen → Commander antippen).'); setEditing(deck); setPage('edit'); return; }
    endLan();
    const entries = parseDeck(deck.text), n = settings.opponents;
    const players = [{ name: settings.playerName || 'Du', cards: entries, commanders: deck.commanders },
      ...Array.from({ length: n }, (_, i) => ({ name: `Gegner ${i + 1}`, cards: [], commanders: [], dummy: true }))];
    start(players, [{ kind: 'human' }, ...Array(n).fill({ kind: 'dummy' })], { solo: deck.id }, entries);
  }

  /** seats: [{kind: 'human' | 'bot' | 'remote', deckId, level}]; remote seats open a room for the other devices first. */
  function playTable(seats) {
    const decks = allDecks(), list = seats.map(st => decks.find(d => d.id === st.deckId));
    if (list.some(d => !d?.commanders.length)) { toast('Jeder Platz braucht ein Deck mit Commander.'); return; }
    if (!seats.some(st => st.kind === 'remote')) endLan();
    else if (!lan) { openRoom(seats); return; }
    const you = settings.playerName || (lan ? 'Gastgeber' : 'Du');
    const players = [], kinds = [], entries = [];
    seats.forEach((st, i) => {
      const p = lan?.seats[i].player; // a player on another device brings their own deck
      const deck = p ? p.deck : list[i], cards = parseDeck(deck.text);
      entries.push(...cards);
      const kind = p ? 'remote' : st.kind === 'human' ? 'human' : 'bot', level = st.level || 'medium';
      kinds.push({ kind, level });
      players.push({ name: p ? p.name : kind === 'human' ? you : `Bot ${i + 1} (${deck.commanders.map(short).join(' & ')}, ${LEVELS[level]})`,
        cards, commanders: deck.commanders, ...(kind === 'bot' && { bot: level }) });
    });
    start(players, kinds, { table: seats }, entries);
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
          if (lan.started) { lan.net.send(conn, { t: 'start', seat: free }); persist(); } // back after losing the connection: the bot hands the seat back
          lobbyNews();
          tick();
        },
        onMessage(conn, m) {
          const i = lan?.seats.findIndex(st => st.conn === conn);
          if (m.t !== 'act' || !lan?.started || i < 0 || !m.action || typeof m.action !== 'object') return;
          const err = apply(i, m.action);
          if (err) lan.net.send(conn, { t: 'error', msg: err });
        },
        onClose(conn) {
          const i = lan?.seats.findIndex(st => st.conn === conn);
          if (i == null || i < 0) return;
          lan.seats[i].conn = null;
          if (lan.started) toast(`${g.s.players[i].name} ist getrennt – ein Bot spielt weiter, bis er zurück ist.`);
          else { lan.seats[i].player = null; lobbyNews(); }
          tick();
        },
        onError: e => toast(e.message),
      });
      setPage('lobby');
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
      guest = { lobby: null, seat: -1, v: null };
      guest.net = await net.join(code, hello, {
        onMessage(m) {
          if (m.t === 'lobby') guest.lobby = m.seats;
          else if (m.t === 'start') guest.seat = m.seat;
          else if (m.t === 'view' && guest.seat >= 0) { guest.v = m.view; setPage('game'); }
          else if (m.t === 'error' || m.t === 'bye') toast(m.msg);
          tick();
        },
        onClose() { if (guest) { toast('Die Verbindung zum Gastgeber ist getrennt.'); leave(); } },
      });
      setPage('lobby');
    } catch (e) { guest = null; toast(e.message); } finally { setBusy(''); }
  }
  const leave = () => {
    if (guest) { const x = guest; guest = null; x.net?.close(); } else endLan();
    setPage('decks');
  };

  const restart = () => {
    if (guest || !g) return;
    if (g.setup.table) { playTable(g.setup.table); return; }
    const deck = allDecks().find(d => d.id === g.setup.solo);
    if (deck) play(deck); else toast('Deck nicht mehr vorhanden.');
  };
  const resume = async () => {
    if (lan && !lan.started) { setPage('lobby'); return; }
    setBusy('Lade Regeln …');
    try { await ready(); loadCards(db); setPage('game'); } catch (e) { toast(e.message); } finally { setBusy(''); }
  };

  // Android back button (see MainActivity): close the topmost dialog, else go back to the deck list.
  window.onBack = () => {
    if (page === 'game' && window.boardBack?.()) return true;
    if (page !== 'decks') { setPage('decks'); return true; }
    return false;
  };
  if (page !== 'game') window.boardBack = null;

  let body;
  if (page === 'lobby' && (lan || guest)) {
    body = html`<${Lobby} lan=${lan} guest=${guest} you=${settings.playerName} onStart=${() => playTable(lan.seats.map(({ kind, deckId, level }) => ({ kind, deckId, level })))} onLeave=${leave} />`;
  } else if (page === 'game' && (guest?.v || g)) {
    const exit = () => (guest || lan ? confirm('Tisch verlassen? Die Verbindung wird getrennt.') && leave() : setPage('decks'));
    body = guest ? html`<${Board} v=${guest.v} send=${send} onExit=${exit} />`
      : html`<${Board} v=${seatView(g.s, g.me >= 0 ? g.me : null)} send=${send} onExit=${exit} onRestart=${restart}
        bots=${g.seats.some(st => st.kind !== 'human' && st.kind !== 'dummy') && { speed, setSpeed: v => setSettings({ ...settings, botSpeed: v }), paused, setPaused }} />`;
  } else if (page === 'edit') {
    body = html`<${DeckEditor} deck=${editing} onDone=${() => setPage('decks')} onPlay=${play} />`;
  } else {
    body = html`<${DeckList} hasGame=${!!g && !g.s.over} onResume=${resume} onPlay=${play} onTable=${playTable} onJoin=${joinRoom}
      onEdit=${deck => { setEditing(deck); setPage('edit'); }} settings=${settings} setSettings=${setSettings} />`;
  }
  return html`${body}${busy && html`<div class="overlay"><div class="modal"><div class="modal-body">${busy}</div></div></div>`}<${Toasts} />`;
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

window.addEventListener('pagehide', () => { if (g) save('mdt.core', g); guest?.net.close(); lan?.net.close(); }); // tell the others right away

render(html`<${App} />`, document.getElementById('app'));
