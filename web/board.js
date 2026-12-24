// The game board, drawn only from one player's view (core/view.js). Every input becomes an action for act():
// local play, bots and players on other devices all go through the same `send(action)`.
import { html, useState, useEffect, useRef } from './vendor/preact-htm.js';
import { Sym, Text, Cost, useTokenImage } from './ui.js';
import { TOKENS } from './core/manual.js';
import { kwName } from './core/triggers.js';
import { STOP_STEPS } from './core/state.js';

export const STEP_NAMES = {
  mulligan: 'Mulligan', untap: 'Enttappen', upkeep: 'Versorgung', draw: 'Ziehen', main1: 'Hauptphase 1', begincombat: 'Kampfbeginn',
  attackers: 'Angreifer', blockers: 'Blocker', firststrike: 'Erstschlagschaden', damage: 'Kampfschaden', endcombat: 'Kampfende',
  main2: 'Hauptphase 2', end: 'Endsegment', cleanup: 'Aufräumen',
};
const COUNTER_NAMES = { P1P1: '+1/+1', M1M1: '−1/−1', LOYALTY: '◆' };
const PLAYER_COUNTERS = { ENERGY: '⚡', RAD: '☢', EXPERIENCE: '✦', TICKET: '🎟' };
const playerCounters = p => Object.entries(p.counters || {}).filter(([, n]) => n > 0).map(([k, n]) => ` ${PLAYER_COUNTERS[k] || k}${n}`).join('') + (p.speed ? ` 🏁${p.speed}` : ''); // 702.179: speed
const POOL = ['W', 'U', 'B', 'R', 'G', 'C'];

/** Desktop: hovering a card shows it large at the side (readable without opening it). */
let peek = () => {};
function Peek() {
  const [src, setSrc] = useState(null);
  useEffect(() => { peek = setSrc; return () => { peek = () => {}; }; }, []);
  return src && html`<img class="peek" src=${src} alt="" />`;
}

const cls = (...c) => c.filter(Boolean).join(' ');
const isP = r => typeof r === 'string' && r[0] === 'p';
const same = (a, b) => String(a) === String(b);
const nums = new WeakMap();
/** "#2" for a permanent that shares its name with others (two Lokis, Helm of the Host copies), oldest first; '' if the name is unique. */
const numOf = (v, id) => {
  let m = nums.get(v);
  if (!m) {
    const by = new Map();
    for (const x of v.battlefield) { const c = v.objs[x]?.ch; if (c && !c.types.includes('Land')) by.set(c.name, [...(by.get(c.name) || []), x]); } // lands alike are interchangeable
    m = new Map([...by.values()].filter(xs => xs.length > 1).flatMap(xs => [...xs].sort((a, b) => a - b).map((x, i) => [String(x), `#${i + 1}`])));
    nums.set(v, m);
  }
  return m.get(String(id)) || '';
};
export const nameOf = (v, r) => (isP(r) ? v.players[+r.slice(1)]?.name : v.objs[r] && `${v.objs[r].ch.name}${numOf(v, r) && ` ${numOf(v, r)}`}`) ?? '?';
const copyText = o => (o.copy.token ? `Spielstein-Kopie von ${o.copy.of}${o.copy.by ? `, durch ${o.copy.by}` : ''}` : `${o.copy.is}, Kopie von ${o.copy.of}`);
const has = (c, k) => c.keywords.some(x => x === k || x.startsWith(k + ':'));
const isCreature = o => o.ch.types.includes('Creature');
const sickOf = (v, o) => isCreature(o) && o.since >= v.players[o.ctrl].lastTurn && !has(o.ch, 'Haste'); // 302.6
const syms = cost => (cost || []).map(String);
/** Auras and equipment attached to id (303.4, 301.5), and a hover text: what is attached, what it says, the keywords it has now. */
const attachmentsOf = (v, id) => Object.values(v.objs).filter(x => x.zone === 'battlefield' && x.attachedTo != null && same(x.attachedTo, id));
const hoverText = (v, o, atts) => [o.copy ? `${nameOf(v, o.id)} (${copyText(o)})` : nameOf(v, o.id), ...atts.map(a => `⚙ ${a.ch.name}: ${a.ch.text}`),
  o.protector != null ? `Beschützer: ${v.players[o.protector]?.name}` : null, o.pairedWith != null ? `Gekoppelt mit: ${nameOf(v, o.pairedWith)}` : null, o.ch.keywords.length ? `Schlüsselwörter: ${o.ch.keywords.join(', ')}` : null].filter(Boolean).join('\n');

// a face-down card you may look at shows its real face off the battlefield (Scroll Rack, foretell); on the battlefield it is the 2/2 (708.2)
const shown = o => (o?.real && o.zone !== 'battlefield' ? o.real : o?.ch);

export function CardView({ v, id, onClick, sel, tag, big, count = 1 }) {
  const o = v.objs[id], c = shown(o);
  const img = useTokenImage(o?.token ? { name: c.name, power: c.p, toughness: c.t, image: c.image } : null, c?.colors);
  if (!o) return null;
  const src = img || c.image, onBf = o.zone === 'battlefield';
  const counters = Object.entries(o.counters || {}).filter(([, n]) => n);
  const att = onBf ? v.combat?.attackers?.[id] : null, blk = onBf ? v.combat?.blockers?.[id] : null, atts = onBf ? attachmentsOf(v, id) : [];
  const label = tag || (att ? `⚔ ${nameOf(v, att.target)}` : blk != null ? `🛡 ${nameOf(v, blk)}` : null);
  return html`<div class=${cls('card', big && 'big', onBf && o.tapped && 'tapped', sel && 'sel', att && 'attacking', count > 1 && 'stack')}
      onClick=${() => { peek(null); onClick?.(id); }} onMouseEnter=${() => peek(src)} onMouseLeave=${() => peek(null)} title=${hoverText(v, o, atts)}>
    ${src ? html`<img src=${src} alt=${c.name} loading="lazy" draggable="false" />`
      : html`<div class="textcard"><b>${c.name}</b><small>${[...c.supertypes, ...c.types].join(' ')}</small><small>${c.text}</small></div>`}
    ${(o.merged || [o]).some(x => x.card && v.cards[x.card]?.commander) && html`<span class="badge cmdr">♛</span>`}
    ${o.mergedNames && html`<span class="badge copy" title=${o.mergedNames.join(' / ')}>🧬 mutiert ×${o.mergedNames.length}</span>`}
    ${count > 1 && html`<span class="badge count">×${count}</span>`}
    ${counters.length > 0 || o.classLevel ? html`<span class="badge counters">${[...(o.classLevel ? [`Stufe ${o.classLevel}`] : []), ...counters.map(([k, n]) => `${n}×${COUNTER_NAMES[k] || k}`)].join(' ')}</span>` : null}
    ${onBf && isCreature(o) && html`<span class="badge pt">${c.p}/${c.t}${o.damage ? ` ✹${o.damage}` : ''}</span>`}
    ${onBf && sickOf(v, o) && html`<span class="badge sick">💤</span>`}
    ${c !== o.ch && html`<span class="badge copy">🂠 verdeckt</span>`}
    ${o.copy && html`<span class="badge copy" title=${copyText(o)}>🪞 ${o.copy.token ? `Kopie${o.copy.by ? ` · ${o.copy.by}` : ''}` : c.name === o.copy.is ? `Kopie von ${o.copy.of}` : o.copy.is}</span>`}
    ${onBf && count === 1 && numOf(v, id) && html`<span class="badge num">${numOf(v, id)}</span>`}
    ${onBf && o.attachedTo != null && html`<span class="badge att">⚙ an ${nameOf(v, o.attachedTo)}</span>`}
    ${atts.length > 0 && html`<span class="badge atts">⚙ ${atts.map(a => a.ch.name).join(', ')}</span>`}
    ${label && html`<span class="badge tag">${label}</span>`}
    ${!onBf && v.playFrom?.[id] && html`<span class="badge play" title=${`Spielbar durch ${v.playFrom[id]}`}>▶<span> ${v.playFrom[id]}</span></span>`}
  </div>`;
}

export function Modal({ title, children, close, wide, cls: extra }) {
  return html`<div class="overlay" onClick=${e => e.target === e.currentTarget && close?.()}>
    <div class=${cls('modal', wide && 'wide', extra)}>
      <div class="modal-head"><b>${title}</b>${close && html`<button class="x" onClick=${close}>✕</button>`}</div>
      <div class="modal-body">${children}</div>
    </div></div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Decisions (core/ask.js): choices start empty, you click what you want (user wish: no preselection); only what the rules force is set (must attack/block). Exception: mana payment (Pay).

const toggle = (sel, r, max) => (sel.some(x => same(x, r)) ? sel.filter(x => !same(x, r)) : max === 1 ? [r] : sel.length < max ? [...sel, r] : sel);
const Confirm = ({ ok = true, onClick, children }) => html`<button class="primary wide confirm" disabled=${!ok} onClick=${onClick}>${children}</button>`;

function Choose({ v, q, answer }) {
  const [sel, setSel] = useState([]);
  const on = r => sel.some(x => same(x, r));
  const players = q.options.filter(isP), objs = q.options.filter(r => !isP(r));
  const reveal = (q.reveal || []).filter(r => !q.options.some(x => same(x, r)));
  const atk = q.card != null && Object.values(v.combat?.attackers || {}), n = r => atk.filter(a => same(a.target, r)).length; // entering attacking: who is attacked so far
  return html`
    ${q.card != null && v.objs[q.card] && html`<div class="grid"><${CardView} v=${v} id=${q.card} /></div><p class="muted small">⚔ = so viele Kreaturen greifen diesen Spieler schon an.</p>`}
    ${players.length > 0 && html`<div class="row">${players.map(r => html`<button class=${on(r) ? 'sel' : ''} onClick=${() => setSel(toggle(sel, r, q.max))}>
      ${nameOf(v, r)} (❤ ${v.players[+r.slice(1)].life}${atk ? ` · ⚔ ${n(r)}` : ''})</button>`)}</div>`}
    <div class="grid">${objs.map(r => html`<${CardView} key=${r} v=${v} id=${r} sel=${on(r)} onClick=${() => setSel(toggle(sel, r, q.max))} />`)}</div>
    ${reveal.length > 0 && html`<h3>Aufgedeckt</h3><div class="grid">${reveal.map(r => html`<${CardView} key=${r} v=${v} id=${r} />`)}</div>`}
    <${Confirm} ok=${sel.length >= q.min && sel.length <= q.max} onClick=${() => answer(sel)}>Bestätigen (${sel.length}${q.max > 1 ? ` von ${q.min < q.max ? `${q.min}–` : ''}${q.max}` : ''})</${Confirm}>
    ${q.min === 0 && sel.length > 0 && html`<button class="wide" onClick=${() => answer([])}>${q.none || 'Keine wählen'}</button>`}`; // "you may": declining is one click
}

function Modes({ v, q, answer }) {
  const [sel, setSel] = useState([]), [f, setF] = useState('');
  const long = q.options.length > 12, shown = q.options.filter(o => sel.includes(o.i) || !f || o.label.toLowerCase().includes(f.toLowerCase())); // e.g. 380 creature types
  return html`${q.card != null && v.objs[q.card] && html`<div class="grid"><${CardView} v=${v} id=${q.card} /></div>`}
    ${long && html`<input type="search" placeholder="Suchen …" aria-label="Optionen filtern" value=${f} onInput=${e => setF(e.target.value)} />`}
    <div class="actions">${(long && !f ? shown.filter(o => sel.includes(o.i)) : shown).map(o => html`<button class=${sel.includes(o.i) ? 'sel' : ''} onClick=${() => setSel(toggle(sel, o.i, q.max))}><${Text} t=${o.label} /></button>`)}</div>
    <${Confirm} ok=${sel.length >= q.min && sel.length <= q.max} onClick=${() => answer(sel)}>Bestätigen (${sel.length})</${Confirm}>`;
}

function NumberPick({ q, answer }) {
  const [n, setN] = useState(q.default ?? q.min);
  return html`<div class="row counter"><button disabled=${n <= q.min} onClick=${() => setN(n - 1)}>−</button><b>${n}</b>
    <button disabled=${n >= q.max} onClick=${() => setN(n + 1)}>+</button><span class="muted">${q.min}–${q.max}</span></div>
    <${Confirm} onClick=${() => answer(n)}>Bestätigen</${Confirm}>`;
}

/** 201.3: any card name; the visible names are suggestions. */
function NameEntry({ q, answer }) {
  const [n, setN] = useState(q.default ?? '');
  return html`<div class="row"><input list="name-options" value=${n} aria-label="Kartenname" maxlength="200" onInput=${e => setN(e.target.value)} />
    <datalist id="name-options">${q.options.map(o => html`<option value=${o} />`)}</datalist></div>
    <${Confirm} ok=${!!n.trim()} onClick=${() => answer(n.trim())}>Bestätigen</${Confirm}>`;
}

function Order({ v, q, answer }) {
  // tap in the wanted order (Arena/Forge make you move items step by step); untapped ones keep the suggested order
  const opts = q.options.map(o => ({ r: o?.i ?? o, label: o?.label, id: o?.i != null ? o.id : o }));
  const [picked, setPicked] = useState([]);
  const on = r => picked.some(p => same(p, r));
  const list = [...picked, ...(q.default || opts.map(o => o.r)).filter(r => !on(r))];
  return html`<p class="muted small">Antippen vergibt die nächste Nummer, nochmal antippen nimmt sie zurück. Graue Nummern: Vorschlag für den Rest.</p>
    <ol class="order">${opts.map(o => html`<li key=${String(o.r)} class=${on(o.r) ? 'on' : ''} onClick=${() => setPicked(on(o.r) ? picked.filter(p => !same(p, o.r)) : [...picked, o.r])}>
      <button class=${cls('num', on(o.r) && 'sel')} aria-pressed=${on(o.r)}>${list.findIndex(r => same(r, o.r)) + 1}</button>
      ${o.id != null && v.objs[o.id] ? html`<${CardView} v=${v} id=${o.id} />` : ''}<span class="grow"><${Text} t=${o.label ?? nameOf(v, o.r)} /></span></li>`)}</ol>
    <div class="row"><button disabled=${!picked.length} onClick=${() => setPicked([])}>Zurücksetzen</button></div>
    <${Confirm} onClick=${() => answer(list)}>Bestätigen</${Confirm}>`;
}

/** Mana payment: the engine's plan is preselected (user wish: here it helps); tap other sources to override it. */
function Pay({ v, q, answer }) {
  const [plan, setPlan] = useState(q.plan || []);
  const pick = (id, opt) => setPlan(plan.some(x => same(x.id, id) && x.opt === opt) ? plan.filter(x => !same(x.id, id)) : [...plan.filter(x => !same(x.id, id)), { id, opt }]);
  const pool = POOL.filter(c => q.pool?.[c]);
  return html`<p>Kosten: <${Cost} cost=${syms(q.cost)} /></p>
    ${pool.length > 0 && html`<p>Manapool: ${pool.map(c => html`<${Sym} s=${c} />${q.pool[c]} `)}</p>`}
    <p class="muted small">Tippe die Quellen an, mit denen du bezahlst.</p>
    ${q.plan?.length > 0 && html`<div class="row"><button onClick=${() => setPlan(q.plan)}>Automatisch wählen</button></div>`}
    <div class="paysrc">${q.sources.map(src => html`<div class="row">
      <span class="grow">${nameOf(v, src.id)}</span>
      ${src.options.map((opt, oi) => html`<button class=${plan.some(x => same(x.id, src.id) && x.opt === oi) ? 'sel' : ''} onClick=${() => pick(src.id, oi)}>
        <${Cost} cost=${syms(opt)} /></button>`)}</div>`)}
      ${!q.sources.length && html`<p class="muted">Keine ungetappten Manaquellen.</p>`}</div>
    <${Confirm} onClick=${() => answer(plan)}>Bezahlen (${plan.length} ${plan.length === 1 ? 'Quelle' : 'Quellen'})</${Confirm}>`;
}

function Attackers({ v, q, answer }) {
  const [decl, setDecl] = useState(q.default || []);
  const targets = q.options.flatMap(o => o.targets).filter((t, i, a) => a.findIndex(x => same(x, t)) === i); // 508.1c: not every creature can attack everything
  const [tgt, setTgt] = useState(targets[0]);
  const can = o => o.targets.some(x => same(x, tgt));
  const target = id => decl.find(x => same(x.id, id))?.target;
  const flip = id => {
    const o = q.options.find(x => same(x.id, id)), t = target(id);
    if (t != null && same(t, tgt)) { if (!o.must) setDecl(decl.filter(x => !same(x.id, id))); return; } // 508.1d: must attack if able
    if (!can(o)) return;
    setDecl([...decl.filter(x => !same(x.id, id)), { id, target: tgt }]);
  };
  const count = t => decl.filter(x => same(x.target, t)).length;
  return html`<p class="muted">Ziel wählen, dann Angreifer antippen. Erneut antippen nimmt sie heraus.</p>
    <div class="row">${targets.map(t => html`<button class=${same(t, tgt) ? 'sel' : ''} onClick=${() => setTgt(t)}>
      ${nameOf(v, t)}${isP(t) ? ` (❤ ${v.players[+t.slice(1)].life})` : ''}${count(t) ? ` ⚔${count(t)}` : ''}</button>`)}</div>
    <div class="grid">${q.options.map(o => html`<${CardView} key=${o.id} v=${v} id=${o.id} sel=${target(o.id) != null}
      tag=${target(o.id) != null ? `⚔ ${nameOf(v, target(o.id))}` : o.must ? 'muss angreifen' : null} onClick=${flip} />`)}</div>
    <div class="row"><button onClick=${() => setDecl([...decl, ...q.options.filter(o => target(o.id) == null && can(o)).map(o => ({ id: o.id, target: tgt }))])}>Alle übrigen → ${nameOf(v, tgt)}</button></div>
    <${Confirm} onClick=${() => answer(decl)}>${decl.length ? `Angreifen (${decl.length})` : 'Nicht angreifen'}</${Confirm}>`;
}

function Blockers({ v, q, answer }) {
  const [decl, setDecl] = useState(q.default || []);
  const attackers = [...new Set(q.options.flatMap(o => o.attackers).map(String))].map(Number);
  const [cur, setCur] = useState(attackers[0]);
  const blocking = id => decl.find(x => same(x.id, id))?.attacker;
  const flip = id => { // a creature that can block more than one attacker keeps its other blocks
    const o = q.options.find(x => same(x.id, id)), mine = decl.filter(x => same(x.id, id));
    if (mine.some(x => same(x.attacker, cur))) setDecl(decl.filter(x => !(same(x.id, id) && same(x.attacker, cur))));
    else if (o.attackers.some(a => same(a, cur))) setDecl([...(mine.length < (o.max || 1) ? decl : decl.filter(x => !same(x.id, id))), { id, attacker: cur }]);
  };
  const n = a => decl.filter(x => same(x.attacker, a)).length;
  return html`<p class="muted">Angreifer antippen, dann die Kreaturen, die ihn blocken.</p>
    <div class="grid">${attackers.map(a => html`<${CardView} key=${a} v=${v} id=${a} sel=${same(a, cur)} onClick=${setCur}
      tag=${n(a) ? `🛡 ${n(a)}` : `⚔ ${v.objs[a]?.ch.p}`} />`)}</div>
    <h3>Deine Kreaturen</h3>
    <div class="grid">${q.options.map(o => html`<${CardView} key=${o.id} v=${v} id=${o.id} sel=${blocking(o.id) != null}
      tag=${blocking(o.id) != null ? `🛡 ${nameOf(v, blocking(o.id))}` : null} onClick=${flip} />`)}</div>
    <${Confirm} onClick=${() => answer(decl)}>${decl.length ? `Blocken (${decl.length})` : 'Nicht blocken'}</${Confirm}>`;
}

function Damage({ v, q, answer }) {
  const [split, setSplit] = useState(q.default || {});
  const sum = Object.values(split).reduce((a, b) => a + b, 0);
  const add = (r, d) => setSplit({ ...split, [r]: Math.max(0, (split[r] || 0) + d) });
  return html`${q.recipients.map(r => html`<div class="row counter"><span class="grow">${nameOf(v, r)}${q.lethal?.[r] != null ? html` <span class="muted small">(tödlich: ${q.lethal[r]})</span>` : ''}</span>
      <button onClick=${() => add(r, -1)}>−</button><b>${split[r] || 0}</b><button onClick=${() => add(r, 1)}>+</button></div>`)}
    <${Confirm} ok=${sum === q.amount} onClick=${() => answer(split)}>Verteilen (${sum}/${q.amount})</${Confirm}>`;
}

function YesNo({ v, q, answer }) {
  const [no, yes] = q.mulligan ? ['Mulligan', 'Behalten'] : ['Nein', 'Ja'];
  const hand = q.mulligan ? v.players[v.seat].hand : [];
  return html`${hand.length > 0 && html`<div class="grid">${hand.map(id => html`<${CardView} key=${id} v=${v} id=${id} />`)}</div>`}
    <div class="row end"><button class=${q.default ? '' : 'primary confirm'} onClick=${() => answer(false)}>${no}</button>
      <button class=${q.default ? 'primary confirm' : ''} onClick=${() => answer(true)}>${yes}</button></div>`;
}

function Look({ v, q, answer }) {
  return html`<div class="grid">${q.options.map(id => html`<${CardView} key=${id} v=${v} id=${id} />`)}</div>
    ${!q.options.length && html`<p class="muted">Keine Karten.</p>`}
    <${Confirm} onClick=${() => answer(true)}>OK</${Confirm}>`;
}

/** M8: the engine can't do this (or only try): the player does it with the tools (card sheet, menu "Von Hand"), then confirms. */
function Manual({ v, q, answer, hide, onCard }) {
  const done = html`<button class=${q.auto ? '' : 'primary confirm'} onClick=${() => answer(true)}>Erledigt</button>`;
  return html`<p><${Text} t=${q.text || ''} /></p>
    ${q.why?.length > 0 && html`<p class="muted small">Nicht automatisch: ${q.why.join(', ')}</p>`}
    <p class="muted small">Ausführen: Karten antippen (verschieben, Marken, tappen) oder im Menü „Von Hand“ (Leben, Karten, Spielsteine). Danach „Erledigt“.</p>
    ${q.reveal?.length > 0 && html`<h3>Deine Bibliothek (oben zuerst)</h3>
      <div class="grid">${q.reveal.map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${onCard} />`)}</div>`}
    <div class="row end">
      <button onClick=${hide}>Von Hand ausführen</button>
      ${q.auto ? html`${done}<button class="primary confirm" onClick=${() => answer('auto')}>Automatisch versuchen</button>` : done}
    </div>`;
}

const DIALOGS = { manual: Manual, look: Look, choose: Choose, mode: Modes, number: NumberPick, name: NameEntry, order: Order, pay: Pay, attackers: Attackers, blockers: Blockers, damage: Damage, yesno: YesNo };
const WIDE = ['choose', 'attackers', 'blockers', 'look', 'manual'];

function AskDialog({ v, send, hide, onCard }) {
  const q = v.decision.ask, D = DIALOGS[q.kind] || YesNo;
  const answer = value => send({ type: 'answer', value });
  return html`<${Modal} title=${q.prompt || 'Entscheidung'} wide=${WIDE.includes(q.kind) || q.mulligan} cls="ask">
    ${q.about && html`<div class="about">${v.objs[q.about.src] && html`<${CardView} v=${v} id=${q.about.src} onClick=${() => { hide(); onCard(q.about.src); }} />`}<p><${Text} t=${q.about.text} /></p></div>`}
    <${D} key=${JSON.stringify(q)} v=${v} q=${q} answer=${answer} hide=${hide} onCard=${id => { hide(); onCard(id); }} />
    <div class="row end">
      ${q.kind !== 'manual' && html`<button onClick=${hide}>Spielfeld ansehen</button>`}
      ${v.decision.cancelable && html`<button onClick=${() => send({ type: 'cancel' })}>Abbrechen</button>`}
    </div>
  </${Modal}>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Card details with what you can do with it now (from v.actions)

const TYPE_COUNT = [['Creature', 'Kreaturen'], ['Land', 'Länder'], ['Instant', 'Spontanzauber'], ['Sorcery', 'Hexereien'], ['Artifact', 'Artefakte'], ['Enchantment', 'Verzauberungen'], ['Planeswalker', 'Planeswalker'], ['Battle', 'Schlachten']];
/** "Kreaturen 3 · Länder 2": a card with two types counts for both (an artifact creature); face-down cards as „verdeckt“ (type null). */
const ofType = (v, id, t) => (t ? !!v.objs[id]?.ch?.types?.includes(t) : !v.objs[id]?.ch?.types?.length);
const typeCounts = (v, ids) => [...TYPE_COUNT, [null, 'verdeckt']].map(([t, label]) => ({ t, label, n: ids.filter(id => ofType(v, id, t)).length })).filter(x => x.n);
const ZONES = { battlefield: 'Schlachtfeld', hand: 'Hand', graveyard: 'Friedhof', exile: 'Exil', command: 'Kommandozone', stack: 'Stapel', library: 'Bibliothek' };

const MOVES = [['hand', 'Hand'], ['battlefield', 'Schlachtfeld'], ['graveyard', 'Friedhof'], ['exile', 'Exil'], ['library', 'Bibliothek oben'], ['bottom', 'Bibliothek unten']];

/** M8: change a card by hand (core/manual.js checks every edit). */
function Tools({ v, o, edit }) {
  const id = o.id, onBf = o.zone === 'battlefield';
  const counters = [...new Set(['P1P1', ...(o.ch.loyalty != null ? ['LOYALTY'] : []), ...Object.keys(o.counters || {})])];
  return html`<details class="tools"><summary>Von Hand ändern</summary>
    <div class="row wrap">${MOVES.filter(([z]) => z !== o.zone).map(([to, label]) => html`<button class="small" onClick=${() => edit({ op: 'move', id, to })}>→ ${label}</button>`)}
      ${o.card && v.cards[o.card]?.commander && o.zone !== 'command' && html`<button class="small" onClick=${() => edit({ op: 'move', id, to: 'command' })}>→ Kommandozone</button>`}</div>
    ${onBf && html`<div class="row wrap">
      <button class="small" onClick=${() => edit({ op: 'tap', id, tapped: !o.tapped })}>${o.tapped ? 'Enttappen' : 'Tappen'}</button>
      ${isCreature(o) && html`<button class="small" onClick=${() => edit({ op: 'pump', id, p: 1, t: 1 })}>+1/+1 bis Zugende</button>
        <button class="small" onClick=${() => edit({ op: 'pump', id, p: -1, t: -1 })}>−1/−1 bis Zugende</button>`}</div>
      ${counters.map(k => html`<div class="row counter"><span class="grow">Marke ${COUNTER_NAMES[k] || k}</span>
        <button onClick=${() => edit({ op: 'counter', id, counter: k, n: -1 })} disabled=${!o.counters?.[k]}>−</button><b>${o.counters?.[k] || 0}</b>
        <button onClick=${() => edit({ op: 'counter', id, counter: k, n: 1 })}>+</button></div>`)}`}
  </details>`;
}

function Sheet({ v, id, send, close, edit }) {
  const o = v.objs[id];
  if (!o) return null;
  const c = shown(o), acts = v.actions.filter(a => a.id != null && same(a.id, id));
  const reach = o.owner === v.seat || o.zone === 'battlefield' || ['graveyard', 'exile', 'command'].includes(o.zone); // what manual.js lets you change
  const counters = Object.entries(o.counters || {}).filter(([, n]) => n);
  return html`<${Modal} title=${nameOf(v, id)} close=${close}>
    <div class="sheet-top">
      ${c.image && html`<div class="faces"><img class="cardimg" src=${c.image} alt=${c.name} /></div>`}
      <div class="oracle">
        <div><b>${c.name}</b> <${Cost} cost=${syms(c.cost)} /></div>
        <div class="muted">${[...c.supertypes, ...c.types].join(' ')}${c.subtypes.length || c.allCreatureTypes ? ` – ${[...c.subtypes, ...(c.allCreatureTypes ? ['alle Kreaturentypen'] : [])].join(' ')}` : ''}</div>
        ${c.text.split('\n').map(l => html`<p><${Text} t=${l} /></p>`)}
        ${c.p != null && isCreature(o) && html`<p><b>${c.p}/${c.t}</b>${o.damage ? ` (${o.damage} Schaden)` : ''}</p>`}
        ${c.loyalty != null && html`<p>Loyalität ${c.loyalty}</p>`}
        ${counters.length > 0 && html`<p>Marken: ${counters.map(([k, n]) => `${n}× ${COUNTER_NAMES[k] || k}`).join(', ')}</p>`}
        ${c.keywords.length > 0 && html`<p class="muted small">${c.keywords.join(', ')}</p>`}
        ${o.copy && html`<p class="muted small">🪞 ${copyText(o)}</p>`}
        ${o.attachedTo != null && html`<p class="muted small">⚙ Angelegt an ${nameOf(v, o.attachedTo)}</p>`}
        ${attachmentsOf(v, id).map(a => html`<p class="small">⚙ <b>${a.ch.name}</b>: ${a.ch.text}</p>`)}
        ${c.gaps && html`<p class="muted small">Von Hand: ${c.gaps.join(' · ')}</p>`}
        <div class="muted small">${ZONES[o.zone] || o.zone} · ${v.players[o.ctrl ?? o.owner]?.name}${o.token ? ' · Spielstein' : ''}</div>
      </div>
    </div>
    <div class="actions sheet-actions">${acts.map((a, i) => html`<button class=${i === 0 ? 'primary' : ''}
      onClick=${() => { const { label, ...action } = a; close(); send(action); }}>${a.label}</button>`)}
      ${(v.mana || []).filter(m => same(m.id, id)).flatMap(m => m.options.map((opt, i) => html`<button onClick=${() => { close(); send({ type: 'mana', id, opt: i }); }}>
        Mana erzeugen <${Cost} cost=${syms(opt)} /></button>`))}</div>
    ${edit && reach && !o.ability && o.zone !== 'stack' && html`<${Tools} v=${v} o=${o} edit=${edit} />`}
  </${Modal}>`;
}

/** M8: life, cards and tokens by hand. */
function ManualMenu({ v, edit, tokens, close }) {
  const [tok, setTok] = useState(Object.keys(tokens)[0]);
  return html`<${Modal} title="Von Hand" close=${close}>
    ${v.players.filter(p => !p.lost).map(p => html`<div class="row counter"><span class="grow">${p.name} ❤ ${p.life}</span>
      ${[-5, -1, 1, 5].map(n => html`<button onClick=${() => edit({ op: 'life', seat: p.seat, n })}>${n > 0 ? '+' : '−'}${Math.abs(n)}</button>`)}</div>`)}
    <div class="row wrap"><button onClick=${() => edit({ op: 'draw', n: 1 })}>Karte ziehen</button><button onClick=${() => edit({ op: 'shuffle' })}>Bibliothek mischen</button></div>
    <div class="row"><select class="grow" value=${tok} onChange=${e => setTok(e.target.value)}>
      ${Object.entries(tokens).map(([k, label]) => html`<option value=${k}>${label}</option>`)}</select>
      <button onClick=${() => edit({ op: 'token', script: tok })}>Spielstein erzeugen</button></div>
  </${Modal}>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Board

const SPEEDS = [[1500, 'langsam'], [700, 'normal'], [250, 'schnell'], [40, 'sofort']];
/** Bots play on their own; pause them or change their pace. */
function BotSpeed({ bots }) {
  const i = Math.max(0, SPEEDS.findIndex(([ms]) => ms === bots.speed));
  return html`<button onClick=${() => bots.setPaused(!bots.paused)} aria-label="Bots anhalten">${bots.paused ? '▶ Bots' : '⏸'}</button>
    <button onClick=${() => bots.setSpeed(SPEEDS[(i + 1) % SPEEDS.length][0])}>Tempo: ${SPEEDS[i][1]}</button>`;
}

function Settings({ me, send, close }) {
  const st = me.settings, set = patch => send({ type: 'settings', settings: patch });
  const stop = (side, step) => {
    const list = st.stops[side];
    set({ stops: { ...st.stops, [side]: list.includes(step) ? list.filter(x => x !== step) : [...list, step] } });
  };
  return html`<${Modal} title="Einstellungen" close=${close}>
    <label class="check"><input type="checkbox" checked=${st.fullControl} onChange=${() => set({ fullControl: !st.fullControl })} />
      Volle Kontrolle (bei jeder Priorität anhalten)</label>
    <label class="check"><input type="checkbox" checked=${st.confirmPay} onChange=${() => set({ confirmPay: !st.confirmPay })} />
      Manaquellen beim Bezahlen selbst wählen</label>
    <label class="check"><input type="checkbox" checked=${st.oppRespond !== false} onChange=${() => set({ oppRespond: st.oppRespond === false })} />
      Im gegnerischen Zug bei Zaubern und Auslösern anhalten, wenn ich antworten kann (aus: der Zug läuft durch, Blocken wird weiter gefragt)</label>
    <h3>Anhalten in diesen Schritten</h3>
    <p class="muted small">Wo du nur Mana erzeugen kannst, passt die App von selbst. Auf gegnerische Zauber und Fähigkeiten kannst du antworten, außer im gegnerischen Zug, wenn das Anhalten oben aus ist.</p>
    <table class="stops"><tr><th></th><th>Eigener Zug</th><th>Gegnerzug</th></tr>
      ${STOP_STEPS.map(step => html`<tr><td>${STEP_NAMES[step]}</td>
        ${['own', 'opp'].map(side => html`<td><input type="checkbox" checked=${st.stops[side].includes(step)} onChange=${() => stop(side, step)} /></td>`)}</tr>`)}
    </table>
  </${Modal}>`;
}

/** Identical tokens share one slot with a count. */
function stacks(v, ids) {
  const m = new Map();
  for (const id of ids) {
    const o = v.objs[id], c = o.ch;
    const k = o.token ? JSON.stringify([c.name, c.p, c.t, o.tapped, o.counters, o.damage || 0, sickOf(v, o), v.combat?.attackers?.[id]?.target ?? null,
      v.combat?.blockers?.[id] ?? null, attachmentsOf(v, id).map(a => a.id)]) : id; // tokens with something attached stand alone
    m.set(k, [...(m.get(k) || []), id]);
  }
  return [...m.values()];
}
const section = o => (isCreature(o) ? 0 : o.ch.types.includes('Land') ? 2 : 1); // creatures on top, lands at the bottom

/** A permanent with its Auras and Equipment tucked behind it, names showing (as in Arena), wherever their controllers sit. */
function Hosted({ v, id, count, onCard }) {
  const atts = count === 1 ? attachmentsOf(v, id) : [];
  const card = html`<${CardView} v=${v} id=${id} count=${count} onClick=${onCard} />`;
  return atts.length ? html`<div class="host">${atts.map(a => html`<${Hosted} key=${a.id} v=${v} id=${a.id} count=${1} onCard=${onCard} />`)}${card}</div>` : card;
}
const hosted = (v, id) => v.objs[v.objs[id].attachedTo]?.zone === 'battlefield'; // attached to a permanent (not a player: Curses stay in the row)

function Field({ v, seat, onCard, mine }) {
  const ids = v.battlefield.filter(id => v.objs[id].ctrl === seat && !hosted(v, id));
  const rows = mine ? [0, 1, 2].map(k => ids.filter(id => section(v.objs[id]) === k)) : [ids.sort((a, b) => section(v.objs[a]) - section(v.objs[b]))];
  const phased = (v.phased || []).filter(id => v.objs[id]?.ctrl === seat);
  return [...rows.map(r => r.length > 0 && html`<div class="cards">${stacks(v, r).map(st => html`<${Hosted} key=${st[0]} v=${v} id=${st[0]} count=${st.length} onCard=${onCard} />`)}</div>`),
    phased.length > 0 && html`<div class="cards phased" title="Ausgephast">${phased.map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${onCard} />`)}</div>`];
}

/** v: the view of your seat (seat null: you only watch). send(action) applies an action for that seat. */
export function Board({ v, send, onExit, onRestart, bots }) {
  const [sheet, setSheet] = useState(null);
  const [zone, setZone] = useState(null); // {title, ids}
  const [menu, setMenu] = useState(false);
  const [log, setLog] = useState(false);
  const [settings, setSettings] = useState(false);
  const [hidden, setHidden] = useState(false); // decision dialog minimised to look at the board
  const [tools, setTools] = useState(false);
  const me = v.seat != null ? v.players[v.seat] : null, t = v.turn;
  const ask = v.decision?.ask, prio = v.actions.length > 0;
  // M8: edits by hand answer a pending "do it by hand" question, or are an action of their own (needs priority)
  const edit = ask?.kind === 'manual' ? e => send({ type: 'answer', value: [e] }) : prio ? e => send({ type: 'manual', edits: [e] }) : null;
  useEffect(() => setHidden(false), [JSON.stringify(ask)]);
  const field = useRef(null);
  useEffect(() => { field.current.scrollTop = field.current.scrollHeight; }, []); // your own side is at the bottom: show it first

  window.boardBack = () => {
    for (const [open, shut] of [[sheet != null && v.objs[sheet], setSheet], [zone, setZone], [menu, setMenu], [log, setLog], [settings, setSettings], [tools, setTools]]) {
      if (open) { shut(typeof open === 'boolean' ? false : null); return true; }
    }
    if (ask && !hidden) { setHidden(true); return true; }
    return false;
  };

  const order = v.seat != null ? [...v.players.slice(v.seat + 1), ...v.players.slice(0, v.seat)] : v.players;
  const cmdDamage = p => Math.max(0, ...Object.values(p.cmdDamage || {}));
  const graveyard = p => setZone({ title: `Friedhof: ${p.name}`, ids: [...p.graveyard].reverse() });
  const commanders = seat => v.command.filter(id => v.objs[id].owner === seat && !v.objs[id].effect && !v.objs[id].dungeon);
  const quest = p => { const d = v.objs[p.dungeon], done = p.completed?.length || 0; // 309: dungeon and room; 727: the initiative
    return html`${p.initiative ? html` <span title="Initiative">🎯</span>` : ''}${d ? html` <span title=${`${nameOf(v, d.id)}: ${d.roomName}${done ? ` · ${done} abgeschlossen` : ''}`}>🏰 ${d.roomName}</span>` : done ? html` <span title="Dungeons abgeschlossen">🏰${done}</span>` : ''}`; };
  /** Hidden cards this player may look at (top of library, revealed hands): MayLookAt. */
  const seen = p => (p.seen || []).map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${setSheet} sel=${v.actions.some(a => same(a.id, id))} />`);
  const waitingFor = v.decision && !ask ? v.decision.seat : null;
  const reveal = v.log.slice(-5, -1).findLast(l => /^Aufgedeckt|deckt auf:/.test(l)); // 701.16a: what was just revealed stays in view a moment
  const last = v.log.length ? [reveal, v.log.at(-1)].filter(Boolean).join(' · ') : null;
  const targets = o => { const t = Object.values(o.targets || {}).flat(); return t.length ? ` → ${t.map(r => nameOf(v, r)).join(', ')}` : ''; };

  return html`<div class="board">
    <header class="top">
      <button class="icon" onClick=${() => setMenu(true)} aria-label="Menü">☰</button>
      <div class="turn"><b title=${`Zug ${t.n} insgesamt`}>Runde ${t.round || t.n}</b> · ${STEP_NAMES[t.step] || t.step} · ▶ ${v.players[t.active]?.name}${v.dayNight ? (v.dayNight === 'day' ? ' · ☀ Tag' : ' · ☾ Nacht') : ''}</div>
      ${me && html`<span class="life">❤ ${me.life}${me.poison ? ` ☠${me.poison}` : ''}${playerCounters(me)}${me.monarch ? html` <span title="Monarch">👑</span>` : ''}${me.ring ? html` <span title="Der Ring hat dich ${me.ring}× in Versuchung geführt">💍${me.ring}</span>` : ''}${quest(me)}</span>`}
    </header>
    ${last && html`<button class="ticker muted small" onClick=${() => setLog(true)}>${last}</button>`}
    ${v.steering != null && html`<div class="ticker small">🎮 Du steuerst ${v.players[v.steering].name} in diesem Zug: Hand und alle Entscheidungen</div>`}
    ${v.steeredBy != null && html`<div class="ticker small">🎮 ${v.players[v.steeredBy].name} steuert dich in diesem Zug</div>`}
    ${v.over && html`<div class=${cls('result', v.winner != null && v.winner === v.seat ? 'win' : 'lose')}>
      🏁 ${v.winner != null ? (v.winner === v.seat ? 'Du hast gewonnen!' : `${v.players[v.winner].name} gewinnt.`) : 'Spiel vorbei.'}
      ${onRestart && html`<button onClick=${onRestart}>Neues Spiel</button>`}</div>`}
    <main class="field" ref=${field}>
      ${order.map(p => html`<section class=${cls('seat', p.lost && 'out', t.active === p.seat && 'active')}>
        <div class="seat-head">
          <b>${t.priority === p.seat && !v.decision ? '◆ ' : ''}${p.name}</b>
          <span>❤ ${p.life}${p.poison ? ` ☠${p.poison}` : ''}${playerCounters(p)}${cmdDamage(p) ? ` ♛${cmdDamage(p)}` : ''}${p.monarch ? html` <span title="Monarch">👑</span>` : ''}${p.ring ? html` <span title="Der Ring: ${p.ring}× in Versuchung geführt">💍${p.ring}</span>` : ''}${quest(p)}</span>
          ${!p.dummy && html`<span class="muted small">✋${typeof p.hand === 'number' ? p.hand : p.hand.length} · 📚${p.library}</span>`}
          ${seen(p)}
          ${p.graveyard.length > 0 && html`<button class="small" onClick=${() => graveyard(p)}>Friedhof ${p.graveyard.length}</button>`}
          ${commanders(p.seat).map(id => html`<button class="small" onClick=${() => setSheet(id)}>♛ ${nameOf(v, id)}</button>`)}
        </div>
        <div class="opp-field"><${Field} v=${v} seat=${p.seat} onCard=${setSheet} /></div>
      </section>`)}
      ${v.stack.length > 0 && html`<section class="stack"><h3>Stapel (oben zuerst)</h3>
        ${[...v.stack].reverse().map(id => { const o = v.objs[id]; return html`<button class="stack-item" onClick=${() => setSheet(id)}>
          <b>${o.ch.name}</b>${o.ability ? ` (${kwName(o.tkey) || 'Fähigkeit'})` : ''} <span class="muted small">· ${v.players[o.ctrl]?.name}${targets(o)}</span></button>`; })}</section>`}
      ${me && html`<section class=${cls('seat', 'mine', t.active === me.seat && 'active')}>
        <div class="seat-head">
          <b>${t.priority === me.seat && !v.decision ? '◆ ' : ''}${me.name}</b>
          <span class="muted small">📚${me.library}</span>
          ${seen(me)}
          ${POOL.some(c => me.pool[c]) && html`<span>${POOL.filter(c => me.pool[c]).map(c => html`<${Sym} s=${c} />${me.pool[c]} `)}</span>`}
          ${me.restricted?.length > 0 && html`<span title=${`Nur für: ${me.restricted.map(r => r.valid || 'alles').join(' · ')}`}>${me.restricted.map(r => html`<${Sym} s=${r.c} />`)}*</span>`}
          <button class="small" onClick=${() => graveyard(me)}>Friedhof ${me.graveyard.length}</button>
          ${v.exile.length > 0 && html`<button class="small" onClick=${() => setZone({ title: 'Exil', ids: [...v.exile].reverse() })}>Exil ${v.exile.length}</button>`}
          ${commanders(me.seat).map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${setSheet} sel=${v.actions.some(a => same(a.id, id))} />`)}
          ${v.command.filter(id => v.objs[id].effect && v.actions.some(a => same(a.id, id))).map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${setSheet} sel />`)}
          ${v.exile.some(id => v.playFrom?.[id]) && html`<span class="muted small">aus dem Exil:</span>`}
          ${v.exile.filter(id => v.playFrom?.[id]).map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${setSheet} sel=${v.actions.some(a => same(a.id, id))} />`)}
        </div>
        <${Field} v=${v} seat=${me.seat} onCard=${setSheet} mine />
      </section>`}
    </main>
    ${ask && hidden && html`<div class="banner">${ask.prompt} <button class="primary" onClick=${() => setHidden(false)}>Entscheiden</button>
      ${ask.kind === 'manual' && html`<button onClick=${() => send({ type: 'answer', value: true })}>Erledigt</button>`}</div>`}
    ${me && html`<div class="hand">${me.hand.map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${setSheet} big
      sel=${v.actions.some(a => same(a.id, id))} />`)}</div>`}
    <footer class="actionsbar">
      ${prio ? html`<button class="primary grow pass" onClick=${() => send({ type: 'pass' })}>${v.stack.length ? 'Passen' : 'Weiter'}</button>`
        : html`<span class="grow muted small">${v.over ? '' : waitingFor != null ? `⏳ ${v.players[waitingFor].name} entscheidet …`
          : ask ? '' : `⏳ ${v.players[t.priority]?.name ?? '…'} ist dran`}</span>`}
      ${me && html`<button class=${me.settings.fullControl ? 'sel' : ''} onClick=${() => send({ type: 'settings', settings: { fullControl: !me.settings.fullControl } })}
        title="Volle Kontrolle: bei jeder Priorität anhalten">${me.settings.fullControl ? '✋ Voll' : '⚡ Auto'}</button>`}
      ${me && html`<button class=${me.settings.oppRespond === false ? 'sel' : ''} onClick=${() => send({ type: 'settings', settings: { oppRespond: me.settings.oppRespond === false } })}
        title="Gegnerischer Zug: bei Zaubern und Auslösern anhalten (Antworten) oder durchlaufen lassen">${me.settings.oppRespond === false ? '⏩ Durch' : '🛡 Antworten'}</button>`}
      ${bots && html`<${BotSpeed} bots=${bots} />`}
    </footer>

    ${zone && html`<${Modal} title=${`${zone.title} (${zone.ids.length})`} close=${() => setZone(null)} wide>
      ${zone.ids.length > 0 && html`<div class="row">${typeCounts(v, zone.ids).map(x => html`<button class=${cls('small', zone.only === x.t && 'sel')} aria-pressed=${zone.only === x.t}
        onClick=${() => setZone({ ...zone, only: zone.only === x.t ? undefined : x.t })}>${x.label} ${x.n}</button>`)}</div>`}
      <div class="grid">${zone.ids.filter(id => zone.only === undefined || ofType(v, id, zone.only)).map(id => html`<${CardView} key=${id} v=${v} id=${id} onClick=${id => { setZone(null); setSheet(id); }} sel=${v.actions.some(a => same(a.id, id))} />`)}</div></${Modal}>`}
    ${menu && html`<${Modal} title="Menü" close=${() => setMenu(false)}><div class="actions">
      <button onClick=${() => { setMenu(false); setLog(true); }}>Protokoll</button>
      ${edit && html`<button onClick=${() => { setMenu(false); setTools(true); }}>Von Hand (Leben, Karten, Spielsteine)</button>`}
      ${me && html`<button onClick=${() => { setMenu(false); setSettings(true); }}>Einstellungen (Stopps, volle Kontrolle)</button>`}
      ${me && !me.lost && !v.over && html`<button class="danger" onClick=${() => { if (confirm('Aufgeben?')) { setMenu(false); send({ type: 'concede' }); } }}>Aufgeben</button>`}
      ${onRestart && html`<button onClick=${() => { if (confirm('Neues Spiel mit denselben Decks starten?')) { setMenu(false); onRestart(); } }}>Neues Spiel</button>`}
      <button onClick=${onExit}>Zur Deckliste</button>
    </div></${Modal}>`}
    ${log && html`<${Modal} title="Protokoll" close=${() => setLog(false)}><ul class="log">${[...v.log].reverse().map(l => html`<li>${l}</li>`)}</ul></${Modal}>`}
    ${settings && me && html`<${Settings} me=${me} send=${send} close=${() => setSettings(false)} />`}
    ${tools && edit && html`<${ManualMenu} v=${v} edit=${edit} tokens=${TOKENS} close=${() => setTools(false)} />`}
    ${sheet != null && v.objs[sheet] && html`<${Sheet} v=${v} id=${sheet} send=${send} edit=${edit} close=${() => setSheet(null)} />`}
    ${ask && !hidden && html`<${AskDialog} v=${v} send=${send} hide=${() => setHidden(true)} onCard=${setSheet} />`}
    <${Peek} />
  </div>`;
}
