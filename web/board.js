// The game board: battlefield, hand, questions from the rules engine, card actions, mana payment.
import { html, useState, useEffect } from './vendor/preact-htm.js';
import { STEPS, STEP_NAMES, ZONE_NAMES } from './engine/game.js';
import { analyze } from './engine/cards.js';
import { COLORS, pay, addGeneric } from './engine/mana.js';
import { Sym, Text, Cost, useTokenImage } from './ui.js';

/** Desktop: hovering a card shows it large at the side (readable without opening it). */
let peek = () => {};
function Peek() {
  const [src, setSrc] = useState(null);
  useEffect(() => { peek = setSrc; return () => { peek = () => {}; }; }, []);
  return src && html`<img class="peek" src=${src} alt="" />`;
}

const cls = (...c) => c.filter(Boolean).join(' ');
/** Battlefield rows: creatures on top, lands at the bottom, everything else in between. */
const section = (game, id) => (game.is(id, 'creature') ? 0 : game.is(id, 'land') ? 2 : 1);
const rowOf = (game, id) => (game.zoneOf(id) === 'hand' ? game.s.zones.hand : game.s.zones.battlefield.filter(x => section(game, x) === section(game, id)));
const named = (t, n) => String(t || '').replace(/~/g, n); // engine texts use ~ for the card's own name

export function CardView({ game, id, onClick, sel, big, count = 1, tag, drag }) {
  const o = game.s.objs[id];
  const img = useTokenImage(o?.token ? game.face(id) : null, o?.token && game.card(id).colorIdentity);
  if (!o) return null;
  const f = game.face(id), creature = game.is(id, 'creature'), onBf = game.zoneOf(id) === 'battlefield';
  const counters = Object.entries(o.counters).filter(([, n]) => n);
  return html`<div class=${cls('card', big && 'big', onBf && o.tapped && 'tapped', sel && 'sel', o.attacking != null && 'attacking', count > 1 && 'stack')}
      draggable=${!!drag} onDragStart=${e => { peek(null); e.dataTransfer.setData('text/plain', drag.join(',')); }}
      onDragOver=${e => drag && e.preventDefault()} onDrop=${e => { e.preventDefault(); e.stopPropagation(); drag?.drop(e.dataTransfer.getData('text/plain').split(','), id); }}
      onClick=${() => { peek(null); onClick?.(id); }} onMouseEnter=${() => peek(img || f.image)} onMouseLeave=${() => peek(null)} title=${f.name}>
    ${img || f.image ? html`<img src=${img || f.image} alt=${f.name} loading="lazy" draggable="false" />`
      : html`<div class="textcard"><b>${f.name}</b><small>${f.typeLine}</small><small>${f.text}</small></div>`}
    ${o.cmdr && html`<span class="badge cmdr">♛</span>`}
    ${count > 1 && html`<span class="badge count">×${count}</span>`}
    ${counters.length > 0 && html`<span class="badge counters">${counters.map(([k, n]) => `${n}×${k === 'loyalty' ? '◆' : k}`).join(' ')}</span>`}
    ${creature && onBf && html`<span class="badge pt">${game.power(id)}/${game.toughness(id)}</span>`}
    ${creature && onBf && o.sick && !game.kw(id, 'haste') && html`<span class="badge sick">💤</span>`}
    ${o.attached && html`<span class="badge att">⚙ ${game.nameOf(o.attached)}</span>`}
    ${(tag || (onBf && o.attacking != null && game.s.opps[o.attacking])) && html`<span class="badge tag">${tag || `⚔ ${game.s.opps[o.attacking].name}`}</span>`}
  </div>`;
}

function Modal({ title, children, close, wide }) {
  return html`<div class="overlay" onClick=${e => e.target === e.currentTarget && close?.()}>
    <div class=${cls('modal', wide && 'wide')}>
      <div class="modal-head"><b>${title}</b>${close && html`<button class="x" onClick=${close}>✕</button>`}</div>
      <div class="modal-body">${children}</div>
    </div></div>`;
}

/** Choose cards: exactly n (or up to max when `upTo`). */
function Pick({ game, ids, n, upTo, onDone, label = 'Bestätigen' }) {
  const [sel, setSel] = useState([]);
  const toggle = id => setSel(sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id].slice(-n));
  const ok = upTo ? sel.length <= n : sel.length === n;
  return html`<div class="grid">${ids.map(id => html`<${CardView} key=${id} game=${game} id=${id} sel=${sel.includes(id)} onClick=${toggle} />`)}</div>
    ${!ids.length && html`<p class="muted">Keine passenden Karten.</p>`}
    <button class="primary wide" disabled=${!ok} onClick=${() => onDone(sel)}>${label} (${sel.length}/${n})</button>`;
}

function Scry({ game, p, answer }) {
  const [top, setTop] = useState(p.ids);
  const [bottom, setBottom] = useState([]);
  const flip = id => top.includes(id) ? (setTop(top.filter(x => x !== id)), setBottom([...bottom, id])) : (setBottom(bottom.filter(x => x !== id)), setTop([...top, id]));
  const up = i => { const t = [...top]; [t[i - 1], t[i]] = [t[i], t[i - 1]]; setTop(t); };
  return html`<p class="muted">${p.order ? 'Reihenfolge mit ◀ ändern.' : `Antippen: ${p.surveil ? 'auf den Friedhof' : 'unter die Bibliothek'} legen.`} Links = oberste Karte.</p>
    <b>Oben</b><div class="grid">${top.map((id, i) => html`<div class="pickwrap" key=${id}><${CardView} game=${game} id=${id} onClick=${p.order ? null : flip} />
      ${i > 0 && html`<button class="small" onClick=${() => up(i)}>◀</button>`}</div>`)}</div>
    ${!p.order && html`<b>${p.surveil ? 'Friedhof' : 'Unten'}</b>`}<div class="grid">${bottom.map(id => html`<${CardView} key=${id} game=${game} id=${id} onClick=${flip} />`)}</div>
    <button class="primary wide" onClick=${() => answer({ top, bottom })}>Fertig</button>`;
}

/** Modal spells: pick n modes (one tap when n = 1). */
function Modes({ p, name, answer }) {
  const [sel, setSel] = useState([]);
  const toggle = i => p.n === 1 && !p.upTo ? answer([i]) : setSel(sel.includes(i) ? sel.filter(x => x !== i) : [...sel, i].slice(-p.n));
  const ok = p.upTo ? sel.length > 0 && sel.length <= p.n : sel.length === p.n;
  return html`<div class="actions">${p.options.map((o, i) => html`<button class=${sel.includes(i) ? 'primary' : ''} onClick=${() => toggle(i)}><${Text} t=${named(o, name)} /></button>`)}</div>
    ${(p.n > 1 || p.upTo) && html`<button class="primary wide" disabled=${!ok} onClick=${() => answer(sel)}>Bestätigen (${sel.length}/${p.n})</button>`}`;
}

/** Blockers against an attack from another seat: choose an attacker, then your creatures that block it. */
function Blocks({ table, game, p, answer }) {
  const a = table.games[p.from], [v, setV] = useState({}), [cur, setCur] = useState(p.attackers[0]);
  const mine = game.bf.filter(x => game.canBlock(x)), n = Object.keys(v).length;
  const toggle = b => { const next = { ...v }; if (next[b] === cur) delete next[b]; else next[b] = cur; setV(next); };
  const on = at => Object.values(v).filter(x => x === at).length;
  return html`<p class="muted">Tippe einen Angreifer an und dann die Kreaturen, die ihn blocken.</p>
    <div class="grid">${p.attackers.map(id => html`<${CardView} key=${id} game=${a} id=${id} sel=${id === cur} onClick=${setCur} tag=${on(id) ? `🛡 ${on(id)}` : `⚔ ${a.power(id)}`} />`)}</div>
    <h3>Deine Kreaturen</h3>
    <div class="grid">${mine.map(id => html`<${CardView} key=${id} game=${game} id=${id} sel=${id in v} onClick=${toggle} tag=${v[id] ? `🛡 ${a.nameOf(v[id])}` : null} />`)}</div>
    <div class="row end"><button onClick=${() => answer({})}>Nicht blocken</button><button class="primary" onClick=${() => answer(v)}>Blocken (${n})</button></div>`;
}

/** Targets on other seats (removal). */
function TablePick({ table, p, answer }) {
  const [sel, setSel] = useState([]);
  const toggle = i => setSel(sel.includes(i) ? sel.filter(x => x !== i) : [...sel, i].slice(-p.n));
  const seats = [...new Set(p.cands.map(c => c.seat))];
  return html`${seats.map(seat => html`<h3>${table.name(seat)}</h3><div class="grid">${p.cands.map((c, i) => c.seat === seat && html`<${CardView} key=${c.id} game=${table.games[seat]} id=${c.id} sel=${sel.includes(i)} onClick=${() => toggle(i)} />`)}</div>`)}
    <button class="primary wide" disabled=${p.upTo ? sel.length > p.n : sel.length !== p.n} onClick=${() => answer(sel)}>Bestätigen (${sel.length}/${p.n})</button>`;
}

function PromptDialog({ game, act, table }) {
  const p = game.s.prompt, s = game.s;
  const answer = v => act(g => g.answer(v));
  const src = p.src && s.objs[p.src] && html`<div class="center"><${CardView} game=${game} id=${p.src} /></div>`;
  let body;
  switch (p.type) {
    case 'mulligan':
      body = html`<div class="grid">${s.zones.hand.map(id => html`<${CardView} key=${id} game=${game} id=${id} />`)}</div>
        <div class="row end"><button onClick=${() => answer('mull')}>Mulligan</button><button class="primary" onClick=${() => answer('keep')}>Behalten</button></div>`;
      break;
    case 'bottom': case 'discard':
      body = html`<${Pick} game=${game} ids=${s.zones.hand} n=${p.n} onDone=${answer} />`;
      break;
    case 'legend':
      body = html`<${Pick} game=${game} ids=${p.ids} n=${1} onDone=${ids => answer(ids[0])} label="Diese behalten" />`;
      break;
    case 'attach':
      body = html`${src}<${Pick} game=${game} ids=${p.ids} n=${1} onDone=${answer} label="Anlegen" />`;
      break;
    case 'pick':
      body = html`<${Pick} game=${game} ids=${p.ids} n=${p.n} upTo=${p.upTo} onDone=${answer} />`;
      break;
    case 'mode':
      body = html`${src}<${Modes} p=${p} name=${game.nameOf(p.src)} answer=${answer} />`;
      break;
    case 'search': {
      const ids = s.zones.library.filter(id => game.matches(id, p.filter, p.src)).sort((a, b) => game.nameOf(a).localeCompare(game.nameOf(b)));
      body = html`<p class="muted">Ziel: ${p.dest === 'split' ? '1. Karte getappt aufs Schlachtfeld, 2. auf die Hand' : ZONE_NAMES[p.dest] || 'oben auf die Bibliothek'}${p.tapped ? ' (getappt)' : ''}. Danach wird gemischt.</p>
        <${Pick} game=${game} ids=${ids} n=${p.max} upTo=${true} onDone=${answer} label="Nehmen" />`;
      break;
    }
    case 'scry': body = html`<${Scry} game=${game} p=${p} answer=${answer} />`; break;
    case 'block': body = html`<${Blocks} table=${table} game=${game} p=${p} answer=${answer} />`; break;
    case 'tablePick': body = html`${src}<${TablePick} table=${table} p=${p} answer=${answer} />`; break;
    case 'wait': body = html`<p class="muted">Die anderen Spieler sind dran.</p>`; break;
    case 'chooseOpp':
      body = html`<div class="row">${s.opps.map((o, i) => !o.out && html`<button onClick=${() => answer(i)}>${o.name} (${o.life})</button>`)}</div>`;
      break;
    default: // yesno, commanderZone
      body = html`${src}<div class="row end"><button onClick=${() => answer(false)}>Nein</button><button class="primary" onClick=${() => answer(true)}>Ja</button></div>`;
  }
  return html`<${Modal} title=${named(p.text, p.src ? game.nameOf(p.src) : '')} wide=${['mulligan', 'bottom', 'discard', 'search', 'scry', 'legend', 'attach', 'pick', 'block', 'tablePick'].includes(p.type)}>${body}</${Modal}>`;
}

function Banner({ game, act }) {
  const p = game.s.prompt, name = p.src ? game.nameOf(p.src) : '';
  return html`<div class="banner">
    <div><b>${name}</b> <${Text} t=${named(p.text, name)} /></div>
    ${p.type === 'manual'
      ? html`<div class="muted small">Führe das von Hand aus (Karten antippen, Menü ☰) und tippe dann auf „Erledigt“.</div>
        <div class="row end"><button class="primary" onClick=${() => act(g => g.answer(true))}>Erledigt</button></div>`
      : html`<div class="row end"><button onClick=${() => act(g => g.answer(false))}>Nicht bezahlen</button>
        <button class="primary" onClick=${() => act(g => g.answer(true))}>Bezahlen <${Text} t=${p.cost} /></button></div>`}
  </div>`;
}

/** Pay a mana cost: tap sources yourself, or let the app tap the rest. Cancel undoes the taps made here. */
function PayDialog({ game, act, undo, pay: p, close }) {
  const [adjust, setAdjust] = useState(0);
  const [taps, setTaps] = useState(0);
  const s = game.s, cost = addGeneric(p.cost, adjust), covered = pay(s.pool, cost, p.x).ok;
  const groups = new Map(); // same card + ability -> one row ("Mountain ×5")
  for (const id of s.zones.battlefield) {
    const o = s.objs[id];
    game.info(id).mana.forEach((ab, ai) => {
      const opts = game.manaOpts(id, ab);
      if (!opts?.length || (ab.cost.tap && (o.tapped || (game.is(id, 'creature') && o.sick && !game.kw(id, 'haste'))))) return;
      const k = `${o.name}|${ai}|${opts.join()}`; // Chrome Mox: same name, different exiled cards
      if (!groups.has(k)) groups.set(k, { ids: [], ai, opts, ab, name: o.name });
      groups.get(k).ids.push(id);
    });
  }
  const tap = (g, oi) => { if (act(x => x.tapForMana(g.ids[0], g.ai, oi))) setTaps(taps + 1); };
  const cancel = () => { for (let i = 0; i < taps; i++) undo(); close(); };
  const pool = [...COLORS, 'C'].filter(c => s.pool[c]);
  return html`<${Modal} title=${p.title} close=${cancel}>
    <p>Kosten: <${Cost} cost=${cost} />${p.x ? ` (X = ${p.x})` : ''}</p>
    ${p.adjustable && html`<div class="row counter" title="Für Effekte, die die App nicht kennt, z. B. Affinität oder Konvokation">Kosten anpassen
      <button onClick=${() => setAdjust(adjust - 1)}>−1</button><b>${adjust > 0 ? '+' : ''}${adjust}</b><button onClick=${() => setAdjust(adjust + 1)}>+1</button></div>`}
    <p>Manapool: ${pool.length ? pool.map(c => html`<${Sym} s=${c} />${s.pool[c]} `) : '–'}</p>
    <p class="muted small">Tippe die Quellen an, die du tappen willst:</p>
    <div class="paysrc">${[...groups.values()].map(g => html`<div class="row">
      <span class="grow">${g.name}${g.ids.length > 1 ? ` ×${g.ids.length}` : ''}${g.ab.cost.sacSelf ? ' (opfern)' : ''}${g.ab.cost.mana.length ? html` <${Cost} cost=${g.ab.cost.mana} />` : ''}</span>
      ${g.opts.map((opt, oi) => html`<button onClick=${() => tap(g, oi)}><${Cost} cost=${opt} /></button>`)}</div>`)}
      ${!groups.size && html`<p class="muted">Keine ungetappten Manaquellen.</p>`}</div>
    <div class="row end"><button onClick=${cancel}>Abbrechen</button>
      <button class="primary" onClick=${() => { if (act(g => p.run(g, adjust))) close(); }}>${covered ? 'Bezahlen' : 'Rest automatisch tappen'}</button></div>
  </${Modal}>`;
}

function Sheet({ game, id, act, close, onEquip, onPay, ro }) {
  const [x, setX] = useState(0);
  const o = game.s.objs[id];
  const timg = useTokenImage(o?.token ? game.face(id) : null, o?.token && game.card(id).colorIdentity);
  if (!o) return null;
  const zone = game.zoneOf(id), c = game.card(id), a = game.info(id), f = game.face(id);
  const acts = [];
  // mana costs open the payment dialog; free ones run right away
  const payFor = (title, cost, run, adjustable = false) => cost.length ? { pay: { title, cost, run, adjustable } } : g => run(g, 0);
  const add = (label, run, keep = false, primary = false) => acts.push({ label, run, keep, primary });
  const pl = zone === 'battlefield' ? { ok: false } : game.playable(id); // hand, command, exile (impulse), library top, graveyard lands
  let needsX = false;
  if (pl.ok && !ro) {
    for (const fi of game.castFaces(id)) {
      const cf = c.faces[fi], fa = analyze(cf, c), multi = c.faces.length > 1 ? `: ${cf.name}` : '';
      if (fa.types.includes('land')) { if (zone !== 'command' && !pl.castOnly) add(`Land spielen${multi}`, g => g.playLand(id, fi), false, true); continue; }
      if (pl.landOnly) continue;
      const cost = pl.life ? [] : game.costOf(id, fi);
      needsX ||= cost.includes('X') || /\bX\b/.test(fa.spellText || '');
      const life = pl.life ? ` (${game.mv(id)} Leben)` : '';
      add(html`Wirken${multi} <${Cost} cost=${cost} />${life}`, payFor(`${cf.name} wirken`, cost, (g, adjust) => g.cast(id, { face: fi, x, adjust }), true), false, true);
      if (fa.kicker && !pl.life) {
        const kc = [...cost, ...fa.kicker];
        add(html`Wirken mit Kicker <${Cost} cost=${kc} />`, payFor(`${cf.name} mit Kicker`, kc, (g, adjust) => g.cast(id, { face: fi, x, adjust, kicked: true }), true));
      }
    }
    if (zone === 'hand' && a.cycling) add(html`${a.cycling.type || ''}Umwandeln <${Cost} cost=${a.cycling.cost} />`, g => g.cycle(id));
  }
  const ability = (ab, i) => {
    const cost = game.abilityCost(id, ab).mana;
    needsX ||= cost.includes('X');
    add(html`<${Text} t=${named(ab.costText, f.name)} />: <${Text} t=${named(ab.effect, f.name)} />`, payFor(f.name, cost, g => g.activate(id, i, x)));
  };
  if (zone === 'hand' && !ro) a.abilities.forEach((ab, i) => ab.hand && ability(ab, i)); // channel, "discard ~:" 
  if (zone === 'graveyard' && a.flashback && !ro) {
    needsX ||= a.flashback.includes('X');
    const cost = game.costOf(id, 0, true);
    add(html`Rückblende <${Cost} cost=${cost} />`, payFor(`${f.name}: Rückblende`, cost, (g, adjust) => g.cast(id, { flashback: true, x, adjust }), true), false, true);
  }
  if (zone === 'battlefield' && !ro) {
    a.mana.forEach((ab, ai) => {
      const opts = game.manaOpts(id, ab);
      if (opts?.length) opts.forEach((opt, oi) => add(html`<${Text} t=${named(ab.costText, f.name)} /> → <${Cost} cost=${opt} />`, g => g.tapForMana(id, ai, oi), false, true));
      else add(html`<${Text} t=${named(ab.costText, f.name)} />: Add <${Text} t=${ab.add} />`, g => g.tapForMana(id, ai, 0));
    });
    a.abilities.forEach((ab, i) => !ab.hand && ability(ab, i));
    a.loyalty.forEach((ab, i) => { needsX ||= ab.delta.includes('X'); add(html`[${ab.delta}]: <${Text} t=${named(ab.effect, f.name)} />`, g => g.loyalty(id, i, x)); });
    if (a.equip) add(html`Ausrüsten <${Cost} cost=${a.equip} /> …`, null);
    add(o.tapped ? 'Enttappen' : 'Tappen', g => g.toggleTap(id), true);
    if (c.faces.length > 1 && c.layout !== 'split' && c.layout !== 'adventure') add('Andere Seite (transformieren)', g => g.transform(id), true);
    add('Kopie als Spielstein', g => g.copyToken(id));
  }
  const run = act_ => {
    if (!act_.run) { onEquip(id); close(); return; }
    if (act_.run.pay) { onPay({ ...act_.run.pay, x }); close(); return; }
    act(act_.run);
    if (!act_.keep) close();
  };
  const counter = (kind, label) => html`<div class="row counter">${label}
    <button onClick=${() => act(g => g.addCounter(id, kind, -1))}>−</button><b>${o.counters[kind] || 0}</b>
    <button onClick=${() => act(g => g.addCounter(id, kind, 1))}>+</button></div>`;
  const moves = ['hand', 'battlefield', 'graveyard', 'exile', 'command'].filter(z => z !== zone && (z !== 'command' || o.cmdr));
  return html`<${Modal} title=${f.name} close=${close}>
    <div class="sheet-top">
      <div class="faces">${o.token && !f.image && timg ? html`<img class="cardimg" src=${timg} alt=${f.name} />` : c.faces.filter(cf => cf.image).map(cf => html`<img class="cardimg" src=${cf.image} alt=${cf.name} />`)}</div>
      <div class="oracle">
        ${c.faces.map(cf => html`<div><b>${cf.name}</b> <${Text} t=${cf.manaCost} /><div class="muted">${cf.typeLine}</div>
          ${cf.text.split('\n').map(l => html`<p><${Text} t=${l} /></p>`)}
          ${cf.power != null && html`<p><b>${cf.power}/${cf.toughness}</b></p>`}${cf.loyalty != null && html`<p>Loyalität ${cf.loyalty}</p>`}</div>`)}
        <div class="muted small">Zone: ${ZONE_NAMES[zone] || '–'}</div>
        ${!ro && ['hand', 'battlefield'].includes(zone) && rowOf(game, id).length > 1 && html`<div class="row counter">Position
          <button disabled=${rowOf(game, id)[0] === id} onClick=${() => { const r = rowOf(game, id); act(g => g.reorder([id], r[r.indexOf(id) - 1])); }}>◀</button>
          <button disabled=${rowOf(game, id).at(-1) === id} onClick=${() => { const r = rowOf(game, id); act(g => g.reorder([r[r.indexOf(id) + 1]], id)); }}>▶</button></div>`}
      </div>
    </div>
    ${needsX && html`<div class="row counter">X = <button onClick=${() => setX(Math.max(0, x - 1))}>−</button><b>${x}</b><button onClick=${() => setX(x + 1)}>+</button></div>`}
    <div class="actions">${acts.map(ac => html`<button class=${ac.primary ? 'primary' : ''} onClick=${() => run(ac)}>${ac.label}</button>`)}</div>
    ${!ro && zone === 'battlefield' && html`<details><summary>Marken & Werte</summary>
      ${counter('+1/+1', '+1/+1-Marken')}${counter('-1/-1', '−1/−1-Marken')}
      ${a.types.includes('planeswalker') && counter('loyalty', 'Loyalität')}${counter('charge', 'Sonstige Marken')}
      <div class="row counter">Bis Zugende
        <button onClick=${() => act(g => g.modify(id, -1, -1))}>−1/−1</button><button onClick=${() => act(g => g.modify(id, 1, 1))}>+1/+1</button>
        <button onClick=${() => act(g => g.modify(id, 1, 0))}>+1/+0</button></div>
    </details>`}
    ${!ro && zone === 'battlefield' && a.lines.length > 0 && html`<details><summary>Fähigkeit/Auslöser manuell ausführen</summary>
      <div class="actions">${a.lines.map(l => html`<button onClick=${() => { act(g => g.triggerText(id, l)); close(); }}><${Text} t=${named(l, f.name)} /></button>`)}</div></details>`}
    ${!ro && html`<details><summary>Bewegen nach …</summary><div class="actions">
      ${moves.map(z => html`<button onClick=${() => { act(g => g.moveTo(id, z)); close(); }}>${ZONE_NAMES[z]}</button>`)}
      ${zone !== 'library' && html`<button onClick=${() => { act(g => g.moveTo(id, 'library', { top: true })); close(); }}>Bibliothek (oben)</button>
      <button onClick=${() => { act(g => g.moveTo(id, 'library', { top: false })); close(); }}>Bibliothek (unten)</button>`}
    </div></details>`}
  </${Modal}>`;
}

function ZoneViewer({ game, zone, onCard, close, act }) {
  const ids = zone === 'library' ? game.s.zones.library : [...game.s.zones[zone]].reverse();
  return html`<${Modal} title=${`${ZONE_NAMES[zone]} (${ids.length})`} close=${close} wide>
    ${zone === 'library' && html`<p class="muted">Oberste Karte zuerst. Nur ansehen, wenn ein Effekt das erlaubt.</p>
      <button onClick=${() => { act(g => g.doStep({ op: 'shuffle' })); close(); }}>Mischen & schließen</button>`}
    <div class="grid">${ids.map(id => html`<${CardView} key=${id} game=${game} id=${id} onClick=${onCard} />`)}</div>
  </${Modal}>`;
}

function Menu({ game, act, close, openZone, setPoolEdit, setLog, onExit, onRestart, ro }) {
  const run = fn => { act(fn); close(); };
  const custom = () => {
    const v = prompt('Kreatur-Spielstein: Stärke/Widerstand Name (z. B. „2/2 Zombie“)', '1/1 Soldier');
    const m = v?.match(/^(\d+)\/(\d+)\s*(.*)$/);
    if (m) run(g => g.creatureToken(+m[1], +m[2], m[3] || 'Token'));
  };
  return html`<${Modal} title="Menü" close=${close}>
    <div class="actions">${!ro && html`
      <button onClick=${() => run(g => g.drawCards(1))}>Karte ziehen</button>
      <button onClick=${() => run(g => g.doStep({ op: 'scry', n: 1 }))}>Hellsicht 1</button>
      <button onClick=${() => run(g => g.doStep({ op: 'mill', n: 1 }))}>Oberste Karte in den Friedhof</button>
      <button onClick=${() => { close(); openZone('library'); }}>Bibliothek durchsehen</button>
      <button onClick=${() => run(g => g.doStep({ op: 'shuffle' }))}>Bibliothek mischen</button>
      ${['treasure', 'clue', 'food'].map(k => html`<button onClick=${() => run(g => g.token(k))}>${{ treasure: 'Schatz', clue: 'Hinweis', food: 'Nahrung' }[k]}-Spielstein</button>`)}
      <button onClick=${custom}>Kreatur-Spielstein …</button>
      <button onClick=${() => { close(); setPoolEdit(true); }}>Manapool bearbeiten</button>`}
      <button onClick=${() => { close(); setLog(true); }}>Protokoll</button>
      ${onRestart && html`<button onClick=${() => { if (confirm('Neues Spiel mit diesem Deck starten?')) { close(); onRestart(); } }}>Neues Spiel</button>`}
      <button onClick=${onExit}>Zur Deckliste</button>
    </div>
  </${Modal}>`;
}

function Stepper({ label, value, onChange }) {
  return html`<div class="row counter">${label}
    ${[-5, -1].map(d => html`<button onClick=${() => onChange(d)}>${d}</button>`)}<b>${value}</b>
    ${[1, 5].map(d => html`<button onClick=${() => onChange(d)}>+${d}</button>`)}</div>`;
}

const SPEEDS = [[1500, 'langsam'], [700, 'normal'], [250, 'schnell'], [40, 'sofort']];
/** Bots play on their own; pause them or change their pace. */
function BotSpeed({ bots }) {
  const i = Math.max(0, SPEEDS.findIndex(([ms]) => ms === bots.speed));
  return html`<button onClick=${() => bots.setPaused(!bots.paused)} aria-label="Bots anhalten">${bots.paused ? '▶ Bots' : '⏸'}</button>
    <button onClick=${() => bots.setSpeed(SPEEDS[(i + 1) % SPEEDS.length][0])}>Tempo: ${SPEEDS[i][1]}</button>`;
}

/** table: the Table when several players sit at it; game is the seat on screen, `me` your seat (-1: only bots). */
export function Board({ game, act, undo, canUndo, onExit, onRestart, table, me = 0, onSeat, bots }) {
  const s = game.s, ro = !!table && game.seat !== me, waiting = s.step === 'waiting';
  const [sheet, setSheet] = useState(null);
  const [zone, setZone] = useState(null);
  const [menu, setMenu] = useState(false);
  const [poolEdit, setPoolEdit] = useState(false);
  const [log, setLog] = useState(false);
  const [life, setLife] = useState(false);
  const [attack, setAttack] = useState({});
  const [target, setTarget] = useState(s.opps.findIndex(o => !o.out));
  const [equipFor, setEquipFor] = useState(null);
  const [payment, setPayment] = useState(null);

  const sheetOpen = sheet && s.objs[sheet];
  window.boardBack = () => {
    for (const [open, shut] of [[sheetOpen, setSheet], [zone, setZone], [menu, setMenu], [poolEdit, setPoolEdit], [log, setLog], [life, setLife], [equipFor, setEquipFor], [payment, setPayment]]) {
      if (open) { shut(open === true ? false : null); return true; }
    }
    return false;
  };

  const attackMode = !ro && s.step === 'combat_attack' && !s.stack.length && !s.prompt && !game.attackers().length;
  const blockTag = id => (s.blocks?.[id]?.length ? `🛡 ${s.blocks[id].map(b => table.games[b.seat].nameOf(b.id)).join(', ')}` : null);
  const click = id => {
    if (ro) { setSheet(id); return; }
    if (equipFor && game.zoneOf(id) === 'battlefield') { // equip cost goes through the payment dialog like any other cost
      const eq = equipFor, cost = game.info(eq).equip || [];
      setEquipFor(null);
      if (cost.length && game.is(id, 'creature')) setPayment({ title: `${game.nameOf(eq)} ausrüsten: ${game.nameOf(id)}`, cost, run: g => g.equip(eq, id) });
      else act(g => g.equip(eq, id));
      return;
    }
    if (attackMode && game.canAttack(id)) {
      const t = s.opps[target]?.out ? s.opps.findIndex(o => !o.out) : target;
      const next = { ...attack };
      if (next[id] === t) delete next[id]; else next[id] = t; // tapping it with another opponent chosen moves it there
      setAttack(next);
      return;
    }
    setSheet(id);
  };

  const bf = s.zones.battlefield;
  /** Identical tokens share one slot with a count; tapping it acts on one of them (selected attackers form their own stack). */
  const stacks = ids => {
    const m = new Map();
    for (const id of ids) {
      const o = s.objs[id], pt = game.is(id, 'creature') && [game.power(id), game.toughness(id)];
      const sick = pt && o.sick && !game.kw(id, 'haste'); // summoning sickness only matters for creatures
      const k = o.token ? JSON.stringify([o.name, o.tapped, sick, o.counters, pt, o.attacking ?? null, o.gained?.length ? o.gained : 0, o.damage || 0, bf.some(x => s.objs[x].attached === id), attackMode && attack[id]]) : id;
      m.set(k, [...(m.get(k) || []), id]);
    }
    return [...m.values()];
  };
  /** Drag a card (or token stack) onto another card of the same row: it goes in front of that card. */
  const dragRow = (ids, row) => Object.assign([...ids], {
    drop: (moved, onto) => {
      const rest = row.filter(x => !moved.includes(x));
      if (!moved.every(x => row.includes(x)) || !rest.length || (onto !== null && !rest.includes(onto))) return;
      const z = s.zones[game.zoneOf(rest[0])], before = onto ?? z[z.indexOf(rest.at(-1)) + 1] ?? null; // free space: behind the row's last card
      act(g => g.reorder(moved, before));
    },
  });
  const groups = [
    ['Kreaturen', bf.filter(id => section(game, id) === 0)],
    ['Weitere bleibende Karten', bf.filter(id => section(game, id) === 1)],
    ['Länder', bf.filter(id => section(game, id) === 2)],
  ];
  let i = STEPS.indexOf(s.step) + 1;
  if (s.step === 'combat_attack' && !game.attackers().length) i = STEPS.indexOf('combat_end');
  if (s.step === 'combat_attack' && game.attackers().length) i = STEPS.indexOf('combat_damage');
  const nextLabel = STEPS[i] === 'cleanup' || !STEPS[i] ? 'Zug beenden' : `Weiter: ${STEP_NAMES[STEPS[i]]}`;
  const nAttack = Object.keys(attack).filter(id => game.canAttack(id)).length;
  const modal = s.prompt?.modal;

  return html`<div class="board">
    <header class="top">
      <button class="icon" onClick=${() => setMenu(true)} aria-label="Menü">☰</button>
      <div class="turn">${table && html`<b>${table.name(game.seat)}</b> · `}<b>Zug ${s.turn}</b> · ${waiting ? 'wartet' : STEP_NAMES[s.step]}</div>
      <button class="life" disabled=${ro} onClick=${() => setLife(true)}>❤ ${s.life}${s.poison ? ` ☠${s.poison}` : ''}</button>
    </header>
    <div class="opps">${s.opps.map((o, k) => html`<button class=${cls('opp', o.out && 'out', attackMode && k === target && 'target', table && table.t.active === o.seat && 'active')}
        onClick=${() => attackMode ? setTarget(k) : table ? onSeat(o.seat) : setLife(true)}>${attackMode && Object.values(attack).filter(t => t === k).length ? `⚔${Object.values(attack).filter(t => t === k).length} ` : ''}${table && table.t.active === o.seat ? '▶ ' : ''}${o.name}: ${o.life}${o.poison ? ` ☠${o.poison}` : ''}${Object.values(o.cmd).some(Boolean) ? ` ♛${Math.max(...Object.values(o.cmd))}` : ''}${table ? ` ✋${o.hand ?? 0}` : ''}</button>`)}</div>
    ${table && !table.t.over && table.t.active !== game.seat && html`<div class="ticker muted small">▶ ${table.name(table.t.active)}: ${(table.games[table.t.active].s.log[0] || '').replace(/^Z\d+: /, '')}</div>`}
    ${table?.t.over ? html`<div class="result win">🏁 ${table.t.over} ${onRestart && html`<button onClick=${onRestart}>Neues Spiel</button>`}</div>`
      : (s.over || s.won > 0) && html`<div class=${cls('result', s.won && !s.over ? 'win' : 'lose')}>
      ${s.won && !s.over ? `🎉 Alle Gegner besiegt in Zug ${s.won}!` : s.over} ${onRestart && html`<button onClick=${onRestart}>Neues Spiel</button>`}</div>`}
    <div class="zones">
      ${s.zones.command.map(id => html`<${CardView} key=${id} game=${game} id=${id} onClick=${click} />`)}
      ${s.zones.library[0] && game.playable(s.zones.library[0]).ok && html`<span class="muted small">Oben:</span><${CardView} key="top" game=${game} id=${s.zones.library[0]} onClick=${click} />`}
      ${['library', 'graveyard', 'exile'].map(z => html`<button class="zone" disabled=${ro && z === 'library'} onClick=${() => setZone(z)}>${ZONE_NAMES[z]}<b>${s.zones[z].length}</b></button>`)}
      <button class="zone pool" disabled=${ro} onClick=${() => setPoolEdit(true)}>Mana
        <span>${[...COLORS, 'C'].filter(c => s.pool[c]).map(c => html`<${Sym} s=${c} />${s.pool[c]} `)}${![...COLORS, 'C'].some(c => s.pool[c]) && '–'}</span></button>
    </div>
    <main class="field">
      ${groups.map(([title, ids]) => ids.length > 0 && html`<section><h3>${title}</h3><div class="cards" onDragOver=${e => e.preventDefault()} onDrop=${e => { e.preventDefault(); if (!ro) dragRow([], ids).drop(e.dataTransfer.getData('text/plain').split(','), null); }}>
        ${stacks(ids).map(st => html`<${CardView} key=${st[0]} game=${game} id=${st[0]} count=${st.length} onClick=${click} sel=${st[0] in attack && attackMode} tag=${attackMode && st[0] in attack ? `⚔ ${s.opps[attack[st[0]]]?.name}` : blockTag(st[0])} drag=${ro ? null : dragRow(st, ids)} />`)}</div></section>`)}
      ${!bf.length && html`<p class="muted center">Schlachtfeld ist leer.${ro ? '' : ' Tippe auf eine Handkarte, um sie zu spielen.'}</p>`}
    </main>
    ${equipFor && html`<div class="banner">Wähle eine Kreatur für ${game.nameOf(equipFor)}. <button onClick=${() => setEquipFor(null)}>Abbrechen</button></div>`}
    ${attackMode && html`<div class="banner">Ziel oben wählen (jetzt: <b>${s.opps[target]?.name}</b>), dann Angreifer antippen. Für jeden Gegner wiederholen – erneut antippen wählt ab.
      <button onClick=${() => setAttack({ ...attack, ...Object.fromEntries(bf.filter(x => game.canAttack(x) && !(x in attack)).map(x => [x, target])) })}>Alle übrigen → ${s.opps[target]?.name}</button>
      <button class="primary" disabled=${!nAttack} onClick=${() => { act(g => g.attack(Object.fromEntries(Object.entries(attack).filter(([id]) => game.canAttack(id))))); setAttack({}); }}>Angreifen (${nAttack})</button></div>`}
    ${s.prompt && !modal && !ro && html`<${Banner} game=${game} act=${act} />`}
    ${ro && me >= 0 ? html`<div class="hand muted center">Hand: ${s.zones.hand.length} Karten (verdeckt)</div>`
      : html`<div class="hand">${s.zones.hand.map(id => html`<${CardView} key=${id} game=${game} id=${id} onClick=${click} big drag=${ro ? null : dragRow([id], s.zones.hand)} />`)}</div>`}
    ${table && (ro || waiting || s.over) ? html`<footer class="actionsbar">
      ${ro && me >= 0 && html`<button onClick=${() => onSeat(me)}>◀ Dein Spielfeld</button>`}
      <span class="grow muted small">${table.t.over ? '' : table.t.started ? (table.t.active === me ? '⏳ Du bist am Zug' : `⏳ ${table.name(table.t.active)} ist am Zug`) : '⏳ Mulligans …'}</span>
      ${bots && html`<${BotSpeed} bots=${bots} />`}
    </footer>` : html`<footer class="actionsbar">
      <button class="icon" disabled=${!canUndo} onClick=${undo} aria-label="Rückgängig">↶</button>
      <button class="primary grow" disabled=${!!s.prompt} onClick=${() => act(g => g.pass())}>${nextLabel}</button>
      ${s.step === 'main1' && html`<button disabled=${!!s.prompt} onClick=${() => act(g => g.advance('combat_attack'))}>⚔ Kampf</button>`}
      <button disabled=${!!s.prompt} onClick=${() => act(g => g.advance('next'))}>Zugende ⏭</button>
    </footer>`}

    ${zone && html`<${ZoneViewer} game=${game} zone=${zone} act=${act} close=${() => setZone(null)} onCard=${setSheet} />`}
    ${menu && html`<${Menu} game=${game} act=${act} close=${() => setMenu(false)} openZone=${setZone} setPoolEdit=${setPoolEdit} setLog=${setLog} onExit=${onExit} onRestart=${onRestart} ro=${ro || waiting} />`}
    ${poolEdit && html`<${Modal} title="Manapool" close=${() => setPoolEdit(false)}>
      <p class="muted">Mana verfällt am Ende jedes Schritts. Hier kannst du Mana aus Effekten hinzufügen, die nicht automatisch erkannt werden.</p>
      ${[...COLORS, 'C'].map(c => html`<div class="row counter"><${Sym} s=${c} />
        <button onClick=${() => act(g => g.poolAdd(c, -1))}>−</button><b>${s.pool[c]}</b><button onClick=${() => act(g => g.poolAdd(c, 1))}>+</button></div>`)}
    </${Modal}>`}
    ${life && html`<${Modal} title="Lebenspunkte" close=${() => setLife(false)}>
      <${Stepper} label="Du" value=${s.life} onChange=${d => act(g => g.lifeDelta(d))} />
      <${Stepper} label="Gift" value=${s.poison} onChange=${d => act(g => g.poisonDelta(d))} />
      ${s.opps.map((o, k) => html`<${Stepper} label=${o.name} value=${o.life} onChange=${d => act(g => g.oppDelta(k, 'life', d))} />
        ${Object.entries(o.cmd).map(([cid, d]) => html`<div class="muted small">Commanderschaden von ${game.nameOf(cid)}: ${d}</div>`)}`)}
    </${Modal}>`}
    ${log && html`<${Modal} title="Protokoll" close=${() => setLog(false)}><ul class="log">${s.log.map(l => html`<li>${l}</li>`)}</ul></${Modal}>`}
    ${sheetOpen && html`<${Sheet} game=${game} id=${sheet} act=${act} close=${() => setSheet(null)} onEquip=${setEquipFor} onPay=${setPayment} ro=${ro} />`}
    ${payment && html`<${PayDialog} game=${game} act=${act} undo=${undo} pay=${payment} close=${() => setPayment(null)} />`}
    ${modal && !ro && html`<${PromptDialog} game=${game} act=${act} table=${table} />`}
    <${Peek} />
  </div>`;
}
