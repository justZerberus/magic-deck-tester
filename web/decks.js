// Deck list and deck editor (import, Scryfall lookup, Commander checks).
import { html, useState } from './vendor/preact-htm.js';
import { db, saveDb, load, save, toast } from './ui.js';
import { parseDeck, validate, canBeCommander, commandersOf, commanderCandidates, key } from './engine/deck.js';
import { fetchCards } from './engine/scryfall.js';

export const loadDecks = () => load('mdt.decks', []);
export const saveDecks = d => save('mdt.decks', d);

/** Decks shipped in web/decks/ (listed in index.json); read-only, ids start with "b:". */
let bundled = [];
export const allDecks = () => [...bundled, ...loadDecks()];

export async function loadBundled() {
  const index = await (await fetch('decks/index.json')).json();
  bundled = await Promise.all(index.map(async ({ file, name }) => {
    const text = await (await fetch(`decks/${file}`)).text(), entries = parseDeck(text);
    let commanders = commandersOf(entries, db);
    if (!commanders.length) { // a list without marked commander: the guess needs the card data
      await ensureCards(commanderCandidates(entries)).catch(() => {});
      commanders = commandersOf(entries, db);
    }
    return { id: `b:${file}`, name: name || commanders[0] || file.replace(/\.txt$/, ''), text, commanders, count: entries.reduce((n, e) => n + e.qty, 0), bundled: true };
  }));
}

/** Fetch every card of the list that is not cached yet. Returns names Scryfall doesn't know. */
export async function ensureCards(entries, onProgress) {
  const need = entries.map(e => e.name).filter(n => !db[key(n)]);
  if (!need.length) return [];
  const { found, missing } = await fetchCards(need, fetch, onProgress);
  Object.assign(db, found);
  saveDb();
  return missing;
}

/** Table with bots and players on other devices: 2–6 seats, each with a deck; seat 1 is you (or a bot, then you only watch). */
function TableSetup({ decks, settings, setSettings, onTable, onJoin }) {
  const [code, setCode] = useState('');
  const first = decks.find(d => d.commanders.length)?.id;
  const seats = (settings.table || [{ kind: 'human' }, { kind: 'bot' }, { kind: 'bot' }, { kind: 'bot' }]).map(st => ({ ...st, deckId: decks.some(d => d.id === st.deckId) ? st.deckId : first }));
  const set = next => setSettings({ ...settings, table: next });
  const resize = d => set(d > 0 ? [...seats, { kind: 'bot', deckId: seats.at(-1).deckId }].slice(0, 6) : seats.slice(0, Math.max(2, seats.length - 1)));
  const kind = (i, v) => set(seats.map((x, k) => (k === i ? { ...x, kind: v } : x)));
  const remote = seats.some(st => st.kind === 'remote'), deckOf = settings.joinDeck && decks.some(d => d.id === settings.joinDeck) ? settings.joinDeck : first;
  const name = html`<label class="row setting">Dein Name <input value=${settings.playerName || ''} placeholder="Spieler" maxlength="24"
    onChange=${e => setSettings({ ...settings, playerName: e.target.value.trim() })} /></label>`;
  return html`<details class="tablesetup"><summary><b>Mehrspieler-Tisch</b> <span class="muted">– Bots und Mitspieler im selben WLAN</span></summary>
    ${seats.map((st, i) => html`<div class="row setting">
      ${i === 0 ? html`<select value=${st.kind} onChange=${e => kind(i, e.target.value)}>
          <option value="human">Du</option><option value="bot">Bot 1 (du schaust zu)</option></select>`
        : html`<select value=${st.kind} onChange=${e => kind(i, e.target.value)}><option value="bot">Bot ${i + 1}</option><option value="remote">Mitspieler (WLAN)</option></select>`}
      <select value=${st.deckId} title=${st.kind === 'remote' ? 'Deck für den Bot, falls niemand beitritt' : ''} onChange=${e => set(seats.map((x, k) => (k === i ? { ...x, deckId: e.target.value } : x)))}>
        ${decks.map(d => html`<option value=${d.id} disabled=${!d.commanders.length}>${d.name}</option>`)}</select>
      ${st.kind !== 'human' && html`<select value=${st.level || 'medium'} title="Spielstärke des Bots" onChange=${e => set(seats.map((x, k) => (k === i ? { ...x, level: e.target.value } : x)))}>
        <option value="easy">leicht</option><option value="medium">mittel</option><option value="hard">schwer</option></select>`}
    </div>`)}
    <div class="row setting">Plätze: <button onClick=${() => resize(-1)}>−</button><b>${seats.length}</b><button onClick=${() => resize(1)}>+</button></div>
    ${remote && name}
    <button class="primary wide" disabled=${!first} onClick=${() => onTable(seats)}>${remote ? 'Raum öffnen' : 'Tisch starten'}</button>
    <h3>Einem Tisch im WLAN beitreten</h3>
    ${name}
    <div class="row setting">Dein Deck <select value=${deckOf} onChange=${e => setSettings({ ...settings, joinDeck: e.target.value })}>
      ${decks.map(d => html`<option value=${d.id} disabled=${!d.commanders.length}>${d.name}</option>`)}</select></div>
    <div class="row setting"><input value=${code} placeholder="Raumcode" maxlength="5" class="code" onInput=${e => setCode(e.target.value.toUpperCase())} />
      <button class="primary" disabled=${code.trim().length !== 5 || !deckOf} onClick=${() => onJoin(code, decks.find(d => d.id === deckOf))}>Beitreten</button></div>
  </details>`;
}

export function DeckList({ onPlay, onEdit, onResume, onTable, onJoin, hasGame, settings, setSettings }) {
  const decks = allDecks(), own = decks.filter(d => !d.bundled), shipped = decks.filter(d => d.bundled);
  const item = d => html`<li key=${d.id}>
      <div><b>${d.name}</b><div class="muted">${d.commanders.join(' & ') || 'kein Commander'} · ${d.count} Karten</div></div>
      <div class="row"><button onClick=${() => onEdit(d.bundled ? { name: `${d.name} (Kopie)`, text: d.text, commanders: d.commanders } : d)}
        title=${d.bundled ? 'Legt eine eigene Kopie an, das Original bleibt unverändert' : ''}>Bearbeiten</button>
        <button class="primary" onClick=${() => onPlay(d)}>Spielen</button></div>
    </li>`;
  const opp = n => setSettings({ ...settings, opponents: Math.min(5, Math.max(1, settings.opponents + n)) });
  return html`<div class="page">
    <h1>Magic Deck Tester</h1>
    <p class="muted">Commander-Decks testen: allein gegen Platzhalter-Gegner oder am Tisch mit Bots und Mitspielern. Die Regeln laufen automatisch, du triffst nur die Entscheidungen.</p>
    ${hasGame && html`<button class="primary wide" onClick=${onResume}>▶ Spiel fortsetzen</button>`}
    <div class="row setting">Gegner am Tisch:
      <button onClick=${() => opp(-1)}>−</button><b>${settings.opponents}</b><button onClick=${() => opp(1)}>+</button>
      <span class="muted">Platzhalter ohne eigene Züge – zum Ausprobieren des Decks</span>
    </div>
    <h2>Deine Decks</h2>
    ${!own.length && html`<p class="muted">Noch keine eigenen Decks. Lege eins an oder bearbeite ein mitgeliefertes.</p>`}
    <ul class="decks">${own.map(item)}</ul>
    <button class="wide" onClick=${() => onEdit(null)}>+ Neues Deck</button>
    ${shipped.length > 0 && html`<h2>Mitgeliefert</h2><ul class="decks">${shipped.map(item)}</ul>`}
    ${decks.length > 0 && html`<${TableSetup} decks=${decks} settings=${settings} setSettings=${setSettings} onTable=${onTable} onJoin=${onJoin} />`}
    <footer class="muted small">Kartendaten und Bilder: <a href="https://scryfall.com" target="_blank">Scryfall</a>.
      Magic Deck Tester ist inoffizieller Fan-Content gemäß der Fan Content Policy und nicht von Wizards of the Coast genehmigt oder unterstützt.
      Teile der verwendeten Materialien sind Eigentum von Wizards of the Coast. © Wizards of the Coast LLC.</footer>
  </div>`;
}

export function DeckEditor({ deck, onDone, onPlay }) {
  const [name, setName] = useState(deck?.name || '');
  const [text, setText] = useState(deck?.text || '');
  const [cmd, setCmd] = useState(deck?.commanders || []);
  const [check, setCheck] = useState(null); // {missing, warnings, candidates}
  const [busy, setBusy] = useState('');

  const readFile = e => {
    const f = e.target.files[0];
    if (!f) return;
    f.text().then(t => { setText(t); if (!name) setName(f.name.replace(/\.\w+$/, '')); });
  };

  async function verify(t = text, chosen = cmd) {
    const entries = parseDeck(t);
    if (!entries.length) { toast('Die Deckliste ist leer.'); return null; }
    setBusy('Lade Karten von Scryfall …');
    try {
      const missing = await ensureCards(entries, (i, n) => setBusy(`Lade Karten von Scryfall … ${i}/${n}`));
      const candidates = entries.filter(e => db[key(e.name)] && canBeCommander(db[key(e.name)])).map(e => e.name);
      let commanders = chosen.filter(c => entries.some(e => key(e.name) === key(c)));
      if (!commanders.length) commanders = commandersOf(entries, db);
      setCmd(commanders);
      const result = { entries, missing, candidates, warnings: validate(entries, db, commanders) };
      setCheck(result);
      return { ...result, commanders };
    } catch (e) {
      toast(`Scryfall nicht erreichbar (${e.message}). Internetverbindung prüfen.`);
      return null;
    } finally { setBusy(''); }
  }

  const toggleCmd = n => {
    const next = cmd.includes(n) ? cmd.filter(c => c !== n) : [...cmd, n].slice(-2);
    setCmd(next);
    if (check) setCheck({ ...check, warnings: validate(check.entries, db, next) });
  };

  async function store(play) {
    const r = await verify();
    if (!r) return;
    if (play && !r.commanders.length) { toast('Bitte zuerst einen Commander wählen.'); return; }
    const d = {
      id: deck?.id || String(Date.now()), name: name.trim() || r.commanders[0] || 'Neues Deck', text,
      commanders: r.commanders, count: r.entries.reduce((n, e) => n + e.qty, 0),
    };
    saveDecks([...loadDecks().filter(x => x.id !== d.id), d]);
    play ? onPlay(d) : onDone();
  }

  const remove = () => {
    if (!confirm(`Deck „${deck.name}“ löschen?`)) return;
    saveDecks(loadDecks().filter(x => x.id !== deck.id));
    onDone();
  };

  return html`<div class="page">
    <h1>${deck?.id ? 'Deck bearbeiten' : deck ? 'Kopie bearbeiten' : 'Neues Deck'}</h1>
    <label>Name<input value=${name} onInput=${e => setName(e.target.value)} placeholder="z. B. Krenko Goblins" /></label>
    <label class="file">Deckliste aus Datei (.txt) laden<input type="file" accept=".txt,.dek,.csv,text/plain" onChange=${readFile} /></label>
    <label>Deckliste (Moxfield, Archidekt, ManaBox, MTGA oder „1 Sol Ring“ je Zeile)
      <textarea rows="12" value=${text} onInput=${e => { setText(e.target.value); setCheck(null); }}
        placeholder=${'Commander\n1 Krenko, Mob Boss\n\nDeck\n1 Sol Ring\n30 Mountain\n…'}></textarea></label>
    <button class="wide" disabled=${!!busy} onClick=${() => verify()}>${busy || 'Karten laden & Deck prüfen'}</button>
    ${check && html`<div class="check">
      <p><b>${check.entries.reduce((n, e) => n + e.qty, 0)}</b> Karten, ${check.entries.length} verschiedene.</p>
      ${check.missing.length > 0 && html`<p class="bad">Nicht gefunden: ${check.missing.join(', ')}</p>`}
      <p><b>Commander</b> (max. 2):</p>
      ${check.candidates.length ? html`<div class="chips">${check.candidates.map(n => html`
        <button class=${cmd.includes(n) ? 'chip on' : 'chip'} onClick=${() => toggleCmd(n)}>${n}</button>`)}</div>`
        : html`<p class="bad">Keine legendäre Kreatur in der Liste.</p>`}
      ${check.warnings.length ? html`<ul class="warn">${check.warnings.map(w => html`<li>${w}</li>`)}</ul>`
        : html`<p class="good">✓ Deck ist Commander-legal.</p>`}
    </div>`}
    <div class="row end">
      ${deck?.id && html`<button class="danger" onClick=${remove}>Löschen</button>`}
      <button onClick=${onDone}>Abbrechen</button>
      <button disabled=${!!busy} onClick=${() => store(false)}>Speichern</button>
      <button class="primary" disabled=${!!busy} onClick=${() => store(true)}>Speichern & Spielen</button>
    </div>
  </div>`;
}
