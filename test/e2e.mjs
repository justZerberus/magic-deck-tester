// Browser test: the app in Chromium, you + 3 bots at a table, played to the end through the UI; then a few solo turns.
// You confirm every decision with its default, play the cards the board highlights and otherwise pass.
// Usage: npm run test:e2e   (needs Playwright with Chromium; offline: card data from test/data/cards.json)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../web/', import.meta.url);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  if (path.includes('..')) { res.writeHead(400).end(); return; }
  try {
    const body = await readFile(new URL(path, root));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const cards = readFileSync(new URL('data/cards.json', import.meta.url), 'utf8');
const seats = [['human', 'krenko-goblins.txt'], ['bot', 'aesi-landfall.txt', 'easy'], ['bot', 'talrand-spellslinger.txt', 'medium'], ['bot', 'elas-aristocrats.txt', 'hard']]
  .map(([kind, file, level]) => ({ kind, deckId: `b:${file}`, level }));
const settings = { opponents: 3, botSpeed: 0, playerName: 'Testerin', table: seats };

const browser = await chromium.launch();
const errors = [];
let failed = false;
try {
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(`${e.message} ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
  page.on('console', m => m.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(m.text()) && errors.push(m.text()));
  await page.route(url => !url.href.startsWith(base), r => r.abort()); // offline: no Scryfall, no images
  await page.addInitScript(([c, st]) => {
    if (sessionStorage.getItem('e2e')) return;
    sessionStorage.setItem('e2e', '1');
    localStorage.clear();
    localStorage.setItem('mdt.cards', c);
    localStorage.setItem('mdt.settings', st);
  }, [cards, JSON.stringify(settings)]);
  await page.goto(base);
  await page.click('summary:has-text("Mehrspieler-Tisch")');
  await page.click('button:has-text("Tisch starten")');
  await page.waitForSelector('.board', { timeout: 60000 });

  /** Play through the UI until done() holds: defaults for decisions, highlighted hand cards, else pass. */
  const t0 = Date.now(), tries = new Map();
  let lastAsk = '', same = 0; // the same dialog over and over: stuck
  let moves = 0;
  const stopped = new Set(); // where the pass button waited (solo: only the main phases by default)
  const playUntil = async done => {
    while (!(await done())) {
      if (Date.now() - t0 > 15 * 60000) throw new Error('Spiel nach 15 Minuten nicht zu Ende');
      if (errors.length) throw new Error(errors.join('\n'));
      const confirm = page.locator('.ask .confirm');
      if (await confirm.count()) {
        const text = await page.locator('.ask').innerText();
        same = text === lastAsk ? same + 1 : 0; lastAsk = text;
        if (same > 15) throw new Error(`Dialog hängt: ${text.slice(0, 300)}`);
        const auto = page.locator('.ask button:has-text("Automatisch wählen")'); // paying starts empty too: take the engine's plan
        if (await auto.count()) await auto.first().click();
        const opts = page.locator('.ask .grid .card:not(.sel), .ask .row button:not(.sel), .ask .actions button:not(.sel)'); // choices start empty: pick until enough
        for (let i = 0; i < 20 && await confirm.first().isDisabled() && await opts.count(); i++) await opts.first().click();
        await confirm.first().click(); moves++; continue;
      }
      const pass = page.locator('.actionsbar .pass');
      if (await pass.count()) {
        const where = await page.locator('.top .turn').innerText(), n = tries.get(where) || 0;
        const playable = page.locator('.hand .card.sel');
        if (n < 3 && await playable.count()) { // try what the board offers, a few times per step
          tries.set(where, n + 1);
          await playable.first().click();
          const action = page.locator('.sheet-actions button');
          if (await action.count()) { await action.first().click(); moves++; continue; }
          await page.locator('.modal .x').first().click();
        }
        if (!(await page.locator('section.stack').count())) stopped.add(where.split(' · ')[1]);
        await pass.click();
        moves++;
        continue;
      }
      await page.waitForTimeout(20);
    }
  };
  await playUntil(async () => (await page.locator('.result').count()) > 0);
  const result = await page.locator('.result').innerText(), turn = await page.locator('.top .turn').innerText();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`ok: Tisch: ${result.trim()} – ${turn}, ${moves} Eingaben, ${Math.round((Date.now() - t0) / 1000)} s`);

  // solo: your deck against goldfish opponents, a few turns
  await page.click('button[aria-label="Menü"]');
  await page.click('button:has-text("Zur Deckliste")');
  await page.locator('.decks li', { hasText: 'Krenko' }).locator('button:has-text("Spielen")').click();
  await page.waitForSelector('.board');
  stopped.clear();
  await playUntil(async () => /Runde [5-9]|Runde \d\d/.test(await page.locator('.top .turn').innerText()));
  if ((await page.locator('.seat-head', { hasText: 'Gegner' }).count()) !== 3) throw new Error('Solo: drei Platzhalter-Gegner erwartet');
  if (errors.length) throw new Error(errors.join('\n'));
  if ([...stopped].some(x => !/^Hauptphase [12]$/.test(x))) throw new Error(`Solo hält standardmäßig nur in den Hauptphasen, nicht in: ${[...stopped].join(', ')}`);
  console.log(`ok: Solo bis ${await page.locator('.top .turn').innerText()}, angehalten nur in: ${[...stopped].join(', ')}`);

  // a changed stop is kept for the next solo game
  const endStop = async () => {
    await page.click('button[aria-label="Menü"]');
    await page.click('button:has-text("Einstellungen")');
    return page.locator('.stops tr', { hasText: 'Endsegment' }).locator('input').first();
  };
  const box = await endStop();
  if (await box.isChecked()) throw new Error('Solo: Endsegment sollte anfangs kein Stopp sein');
  await box.check();
  await page.locator('.modal .x').first().click();
  await page.click('button[aria-label="Menü"]');
  await page.click('button:has-text("Zur Deckliste")');
  await page.locator('.decks li', { hasText: 'Krenko' }).locator('button:has-text("Spielen")').click();
  await page.waitForSelector('.board');
  await page.locator('.ask button:has-text("Behalten")').click(); // the new game starts with the mulligan
  if (!(await (await endStop()).isChecked())) throw new Error('Solo: geänderter Stopp ging beim neuen Spiel verloren');
  await page.locator('.modal .x').first().click();
  console.log('ok: Solo-Stopps bleiben fürs nächste Spiel erhalten');
} catch (e) {
  try { const pg = browser.contexts()[0]?.pages()[0]; if (pg) console.error('Overlay:', (await pg.locator('.overlay').allInnerTexts()).join(' | ').slice(0, 500)); } catch {}
  failed = true;
  console.error('E2E fehlgeschlagen:', e.message, errors.length ? `\nSeitenfehler: ${errors.join('\n')}` : '');
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
