// Shared UI helpers: storage, mana symbols, toasts.
import { html, useState, useEffect } from './vendor/preact-htm.js';
export { html };

export const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const save = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Speicher voll – Spielstand konnte nicht gesichert werden.'); }
};

/** Card database (Scryfall data by lowercase name), persisted. */
export const db = load('mdt.cards', {});
export const saveDb = () => save('mdt.cards', db);

const SYM = 'https://svgs.scryfall.io/card-symbols/';
export const Sym = ({ s }) => html`<img class="sym" alt=${`{${s}}`} src=${SYM + s.replace(/\//g, '') + '.svg'} />`;

/** Oracle text with {X} symbols as images. */
export const Text = ({ t }) => html`${String(t || '').split(/(\{[^}]+\})/).map(p =>
  /^\{[^}]+\}$/.test(p) ? html`<${Sym} s=${p.slice(1, -1)} />` : p)}`;

export const Cost = ({ cost }) => html`${cost.length ? cost.map(s => html`<${Sym} s=${s} />`) : html`<${Sym} s="0" />`}`;

let pushToast = () => {};
export const toast = msg => pushToast(msg);
export function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    pushToast = msg => {
      const id = Math.random();
      setList(l => [...l, { id, msg }]);
      setTimeout(() => setList(l => l.filter(x => x.id !== id)), 3500);
    };
  }, []);
  return html`<div class="toasts">${list.map(t => html`<div class="toast" key=${t.id}>${t.msg}</div>`)}</div>`;
}

// Token art: tokens made from card text carry no image, so look one up on Scryfall once per kind (kept in localStorage).
const tokenArt = load('mdt.tokenArt2', {}), waiters = {}; // 2: entries from before the face fix showed the wrong face
let lookups = Promise.resolve();
async function findToken(f, colors) {
  const name = `t:token !"${f.name.replace(/"/g, '')}"`, pt = f.power != null ? ` pow=${f.power} tou=${f.toughness}` : '';
  const col = colors?.length ? ` c=${colors.join('')}` : f.power != null ? ' c=c' : '';
  for (const q of [...new Set([name + pt + col, name + pt, name])]) {
    const res = await fetch(`https://api.scryfall.com/cards/search?unique=art&order=released&q=${encodeURIComponent(q)}`);
    if (res.ok) {
      const c = (await res.json()).data[0], face = c.card_faces?.find(x => x.name === f.name && x.image_uris); // "Fish // Kraken": the Kraken face
      const img = (face?.image_uris || c.image_uris || c.card_faces?.[0]?.image_uris)?.normal;
      if (img) return img;
    } else if (res.status !== 404) throw new Error(`Scryfall ${res.status}`);
    await new Promise(r => setTimeout(r, 100));
  }
  return ''; // Scryfall has no such token: don't ask again
}
/** Image for a token face (null while loading or when there is none). `f` null: nothing to look up. */
export function useTokenImage(f, colors) {
  const k = f && [f.name, f.power, f.toughness, (colors || []).join('')].join('|');
  const [, rerender] = useState(0);
  useEffect(() => {
    if (!k || f.image || k in tokenArt) return;
    const w = (waiters[k] ||= new Set()), me = () => rerender(n => n + 1);
    w.add(me);
    if (w.size === 1) {
      lookups = lookups.then(() => findToken(f, colors)).then(url => { tokenArt[k] = url; save('mdt.tokenArt2', tokenArt); }, () => {}) // offline: try next time
        .then(() => { waiters[k]?.forEach(fn => fn()); delete waiters[k]; });
    }
    return () => w.delete(me);
  }, [k]);
  return f ? f.image || tokenArt[k] || null : null;
}
