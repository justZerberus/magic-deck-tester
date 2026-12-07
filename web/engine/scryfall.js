// Card data from the free Scryfall API (https://scryfall.com/docs/api).
import { key } from './deck.js';

const API = 'https://api.scryfall.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Scryfall card -> the compact shape the engine uses. */
export function normalize(c) {
  return {
    name: c.name,
    layout: c.layout,
    cmc: c.cmc ?? 0,
    colorIdentity: c.color_identity || [],
    keywords: c.keywords || [],
    legal: c.legalities?.commander,
    faces: (c.card_faces || [c]).map(f => ({
      name: f.name,
      manaCost: f.mana_cost || '',
      typeLine: f.type_line || c.type_line || '',
      text: f.oracle_text || '',
      power: f.power, toughness: f.toughness, loyalty: f.loyalty,
      image: (f.image_uris || c.image_uris)?.normal || null,
    })),
  };
}

async function get(fetchFn, path, body) {
  const res = await fetchFn(API + path, body
    ? { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Scryfall ${res.status}`);
  return res.json();
}

/**
 * Look up card names (75 per request, then fuzzy search for the rest).
 * Returns {found: {key(name): card}, missing: [names]}.
 */
export async function fetchCards(names, fetchFn = fetch, onProgress = () => {}) {
  const found = {}, missing = [], still = [];
  for (let i = 0; i < names.length; i += 75) {
    const chunk = names.slice(i, i + 75);
    const res = await get(fetchFn, '/cards/collection', { identifiers: chunk.map(name => ({ name })) });
    const idx = {};
    for (const c of res.data) {
      const n = normalize(c);
      idx[key(c.name)] = n;
      for (const f of n.faces) idx[key(f.name)] ??= n;
    }
    for (const name of chunk) (idx[key(name)] ? (found[key(name)] = idx[key(name)]) : missing.push(name));
    onProgress(Math.min(i + 75, names.length), names.length);
    await sleep(100); // Scryfall asks for 50–100 ms between requests
  }
  for (const name of missing) {
    try { found[key(name)] = normalize(await get(fetchFn, `/cards/named?fuzzy=${encodeURIComponent(name)}`)); }
    catch { still.push(name); }
    await sleep(100);
  }
  return { found, missing: still };
}
