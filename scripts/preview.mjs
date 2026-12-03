// Renders client/public/preview.png, the picture for the README and for link previews:
// a lived-in island, built as a save file and loaded by its host, with three players.
// Run the game first (npm start or docker compose up), then: node scripts/preview.mjs [address]
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { generate, place } from '../shared/island.ts';
import { toSave } from '../shared/save.ts';
const URL = process.argv[2] ?? 'http://localhost:8080';
const OUT = new globalThis.URL('../client/public/preview.png', import.meta.url).pathname;
const KEY = 'c'.repeat(64);
const is = generate(5, 'small', 'Sunny Isle', '0123456789abcdef0123456789abcdef');
is.unlocked = ['flower-pink', 'flower-yellow', 'fence'];
const pl = is.plots[3];
const [px, py] = [pl.x, pl.y];
pl.owner = { fp: createHash('sha256').update(`${is.id}:${KEY}`).digest('hex'), name: 'Mika', motto: '' };
const put = (x, y, ...things) => { for (const t of things) { const t0 = JSON.stringify(is.tiles[(py + y) * is.w + px + x]); place(is, px + x, py + y, t); if (t0 === JSON.stringify(is.tiles[(py + y) * is.w + px + x])) throw new Error(`could not place ${t} at ${x},${y}`); } };
const clear = (x, y) => { const t = is.tiles[(py + y) * is.w + px + x]; delete t.i; };
for (let x = 1; x <= 4; x++) for (const y of [1, 2]) if (!(x === 2 && y === 2)) put(x, y, 'wood', 'wood', 'roof');
put(2, 2, 'door');
for (const [x, y, f] of [[1, 3, 'flower-pink'], [3, 3, 'flower-yellow'], [4, 3, 'flower'], [5, 3, 'flower-pink'], [5, 1, 'flower-yellow'], [5, 2, 'flower'], [1, 7, 'flower-yellow'], [6, 7, 'flower-pink'], [7, 3, 'flower'], [0, 3, 'flower-yellow']]) { clear(x, y); put(x, y, f); }
for (const [x, y] of [[5, 0], [0, 5], [7, 1], [8, 7], [0, 0], [8, 4]]) { clear(x, y); put(x, y, 'tree'); }
for (const x of [2, 3, 4]) { clear(x, 5); put(x, 5, 'sofa'); }
for (const y of [1, 2, 3, 4, 5]) { clear(6, y); put(6, y, 'fence'); }
const file = `${process.env.TMPDIR ?? '/tmp'}/sofa-preview-save.json`;
writeFileSync(file, JSON.stringify(toSave(is)));

const b = await chromium.launch();
const mk = async (name, look, key) => {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
  await ctx.addInitScript(([n, l, k]) => { localStorage.setItem('sofa.char', JSON.stringify({ name: n, ...l, motto: '' })); localStorage.setItem('sofa.hints', '"done"'); if (k) localStorage.setItem('sofa.key', JSON.stringify(k)); }, [name, look, key]);
  return ctx.newPage();
};
const send = (p, m) => p.evaluate((m) => window.__sofa.send(m), m);
const say = (p, text) => send(p, { type: 'chat', text, mode: 'say' });
const a = await mk('Mika', { skin: 4, colour: 'orange', hat: 'straw' }, KEY);
await a.goto(URL);
await a.waitForSelector('#load-btn');
await a.locator('#load-file').setInputFiles(file);
await a.waitForFunction(() => window.__sofa?.me()); await a.waitForTimeout(300);
const code = await a.evaluate(() => window.__sofa.S.code);
const l = await mk('Leonardo', { skin: 0, colour: 'blue', hat: 'beanie' });
await l.goto(`${URL}/#${code}`);
const n = await mk('Ana', { skin: 2, colour: 'pink', hat: 'cap' });
await n.goto(`${URL}/#${code}`);
for (const p of [l, n]) await p.waitForFunction(() => window.__sofa?.me());
await send(a, { type: 'sit', x: px + 2, y: py + 5 });
await send(l, { type: 'sit', x: px + 3, y: py + 5 });
await send(n, { type: 'walk', x: px + 5, y: py + 5 });
await a.waitForTimeout(4000);
await say(n, 'Room for one more?');
await a.waitForTimeout(700);
await say(a, 'Always! Grab a seat');
await a.waitForTimeout(300);
const me = await a.evaluate(() => { const m = window.__sofa.me(); return [m.x, m.y]; });
await a.evaluate(([dx, dy, z]) => { const S = window.__sofa.S; S.pan = { x: dx, y: dy }; S.zoom = z; window.__sofa.R.dirty = true; }, [px + 2.8 - me[0], py + 3.8 - me[1], 7]);
await a.addStyleTag({ content: '#hud, #toast, #prompt { display: none !important; }' });
await a.waitForTimeout(900);
await a.screenshot({ path: OUT });
console.log('wrote', OUT);
await b.close();
