// Multiplayer in the local network: WebRTC data channels through PeerJS. The host's device runs the whole table
// (rules engine, bots); the other devices send their actions and get the table state back.
// Finding each other goes through the PeerJS server (needs internet); the game data then flows between the devices.
import { load } from './ui.js';
import { key } from './engine/deck.js';

const PREFIX = 'mdt-lan-';
/** Game methods another device may call on its own seat. */
export const ALLOWED = new Set(['answer', 'pass', 'advance', 'playLand', 'cast', 'activate', 'loyalty', 'equip', 'cycle', 'attack',
  'tapForMana', 'toggleTap', 'reorder', 'addCounter', 'modify', 'transform', 'moveTo', 'drawCards', 'doStep', 'lifeDelta',
  'oppDelta', 'poisonDelta', 'poolAdd', 'token', 'creatureToken', 'copyToken', 'triggerText']);

export const newCode = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');

async function peerLib() {
  if (!window.Peer) {
    await new Promise((ok, fail) => {
      const sc = Object.assign(document.createElement('script'), { src: 'vendor/peerjs.min.js', onload: ok, onerror: () => fail(new Error('PeerJS konnte nicht geladen werden.')) });
      document.head.append(sc);
    });
  }
  return window.Peer;
}

const ERRORS = {
  'unavailable-id': 'Dieser Raumcode ist schon vergeben.',
  'peer-unavailable': 'Kein Tisch mit diesem Raumcode gefunden.',
  network: 'Keine Verbindung zum Vermittlungsserver (zum Verbinden ist Internet nötig).',
  'server-error': 'Der Vermittlungsserver antwortet nicht.',
  'browser-incompatible': 'Dieses Gerät unterstützt kein WebRTC.',
};
const german = e => new Error(ERRORS[e?.type] || e?.message || String(e));

function open(id) {
  return peerLib().then(Peer => new Promise((ok, fail) => {
    const peer = new Peer(id, load('mdt.peer', {})); // optional own PeerJS server: {host, port, path, secure}
    peer.on('open', () => ok(peer));
    peer.on('error', e => fail(german(e)));
  }));
}

/** Messages are JSON; both sides send a heartbeat, so a device that vanished (screen off, out of WLAN) is noticed within seconds. */
const wire = (c, onMessage, onClose) => {
  let seen = Date.now(), gone = false;
  const end = () => { if (gone) return; gone = true; clearInterval(beat); c.close(); onClose(); };
  const beat = setInterval(() => { if (Date.now() - seen > 9000) end(); else if (c.open) c.send('{"t":"ping"}'); }, 3000);
  c.on('data', d => {
    seen = Date.now();
    try { const m = JSON.parse(d); if (m.t !== 'ping') onMessage(m); } catch (e) { console.error(e); }
  });
  c.on('close', end);
  c.on('error', end);
};

/** Open a room. onHello(conn, msg) for every device that joins, onMessage(conn, msg), onClose(conn). */
export async function host(code, { onHello, onMessage, onClose, onError }) {
  const peer = await open(PREFIX + code);
  peer.on('connection', c => {
    let hello = false;
    wire(c, m => { if (!hello && m.t === 'hello') { hello = true; onHello(c, m); } else if (hello) onMessage(c, m); }, () => onClose(c));
  });
  peer.on('error', e => onError?.(german(e)));
  return { send: (c, m) => c.open && c.send(typeof m === 'string' ? m : JSON.stringify(m)), close: () => peer.destroy() };
}

/** Join a room; resolves once the host has the hello. */
export async function join(code, hello, { onMessage, onClose }) {
  const peer = await open();
  const c = peer.connect(PREFIX + code.trim().toUpperCase(), { reliable: true });
  await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error(ERRORS['peer-unavailable'])), 15000);
    c.on('open', () => { clearTimeout(t); ok(); });
    peer.on('error', e => { clearTimeout(t); fail(german(e)); });
  }).catch(e => { peer.destroy(); throw e; });
  wire(c, onMessage, onClose);
  c.send(JSON.stringify(hello));
  return { send: m => c.open && c.send(JSON.stringify(m)), close: () => peer.destroy() };
}

/** The game method calls an action makes (act(g => g.cast(id)) -> [['cast', [id]]]), to send them to the host. */
export function callsOf(fn) {
  const calls = [];
  fn(new Proxy({}, { get: (_, m) => (...args) => { calls.push([m, args]); } }));
  return calls;
}

export function runCalls(g, calls) {
  for (const [m, args] of calls) {
    if (!ALLOWED.has(m) || !Array.isArray(args)) throw new Error(`Unbekannte Aktion: ${m}`);
    g[m](...args);
  }
}

/** Card data for these names, so the other devices need no Scryfall lookups. */
export const cardsFor = (db, names) => Object.fromEntries([...new Set(names)].map(n => [key(n), db[key(n)]]).filter(([, c]) => c));
