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
