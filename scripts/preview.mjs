// Renders client/public/preview.png, the picture for the README and for link previews:
// a lived-in island, built as a save file and loaded by its host, with three players.
// Run the game first (npm start or docker compose up), then: node scripts/preview.mjs [address]
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { generate, place, placeDeny } from '../shared/island.ts';
import { toSave } from '../shared/save.ts';
const URL = process.argv[2] ?? 'http://localhost:8080';
const OUT = new globalThis.URL('../client/public/preview.png', import.meta.url).pathname;
const KEY = 'c'.repeat(64);
const is = generate(5, 'small', 'Sunny Isle', '0123456789abcdef0123456789abcdef');
is.unlocked = ['flower-pink', 'flower-yellow', 'fence'];
const pl = is.plots[0]; // one of the homes round the green, at ground level
const [px, py] = [pl.x, pl.y];
pl.owner = { fp: createHash('sha256').update(`${is.id}:${KEY}`).digest('hex'), name: 'Mika', motto: '' };
// each thing is a name, or [name, level] for a block in the air; each goes in by the game's own rules, as a player would build it
const put = (x, y, ...things) => {
  for (const t of things) {
    const [name, z] = [].concat(t);
    const no = placeDeny(is, px + x, py + y, name, z);
    if (no) throw new Error(`could not place ${name} at ${x},${y}: ${no}`);
    place(is, px + x, py + y, name, z);
  }
};
const clear = (x, y) => { const t = is.tiles[(py + y) * is.w + px + x]; delete t.i; };
// a house three blocks high with windows in its middle row, a lintel over its door, and a porch roof in the air over a path
for (let x = 1; x <= 4; x++) for (const y of [1, 2]) { clear(x, y); clear(x, 3); }
const windows = ['3,2', '4,1', '4,2'];
for (let x = 1; x <= 4; x++) for (const y of [1, 2]) if (!(x === 2 && y === 2)) put(x, y, 'wood', windows.includes(`${x},${y}`) ? 'window' : 'wood', 'wood', 'roof');
put(2, 2, 'door', ['wood', 3], 'roof');
for (const x of [1, 2]) put(x, 3, ['roof', 4]);
put(2, 3, ['path', 1]);
put(2, 4, 'path');
for (const [x, y, f] of [[1, 3, 'flower-pink'], [3, 3, 'flower-yellow'], [4, 3, 'flower'], [5, 3, 'flower-pink'], [5, 1, 'flower-yellow'], [5, 2, 'flower'], [1, 7, 'flower-yellow'], [6, 7, 'flower-pink'], [7, 3, 'flower'], [0, 3, 'flower-yellow']]) { clear(x, y); put(x, y, f); }
for (const [x, y] of [[5, 0], [0, 5], [7, 1], [8, 7], [0, 0], [8, 4]]) { clear(x, y); put(x, y, 'tree'); }
for (const x of [2, 3, 4]) { clear(x, 5); put(x, 5, 'sofa'); }
for (const y of [1, 2, 3, 4, 5]) { clear(6, y); put(6, y, 'fence'); }
const file = `${process.env.TMPDIR ?? '/tmp'}/sofa-preview-save.json`;
writeFileSync(file, JSON.stringify(toSave(is)));

const b = await chromium.launch();
const mk = async (name, look, key) => {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
  await ctx.addInitScript(([n, l, k]) => { localStorage.setItem('sofa.char', JSON.stringify({ name: n, ...l, motto: '' })); localStorage.setItem('sofa.hints', '"done"'); Date.prototype.getHours = () => 12; /* always the day palette */ if (k) localStorage.setItem('sofa.key', JSON.stringify(k)); }, [name, look, key]);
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
await send(n, { type: 'walk', x: px + 1, y: py + 3 }); // under the porch roof
await a.waitForTimeout(4000);
await say(n, 'Room for one more?');
await a.waitForTimeout(700);
await say(a, 'Always! Grab a seat');
await a.waitForTimeout(300);
const me = await a.evaluate(() => { const m = window.__sofa.me(); return [m.x, m.y]; });
await a.evaluate(([dx, dy, z]) => { const S = window.__sofa.S; S.pan = { x: dx, y: dy }; S.zoom = z; window.__sofa.R.dirty = true; }, [px + 2.8 - me[0], py + 3.8 - me[1], 7]);
await a.waitForTimeout(900);
// centre the scene: the garden from corner to corner, and the top of the roof
await a.evaluate(([px, py]) => {
  const h = window.__sofa, S = h.S;
  const pts = [[px - 0.5, py - 0.5, 1], [px + 8.5, py - 0.5, 1], [px - 0.5, py + 7.5, 1], [px + 8.5, py + 7.5, 1], [px + 0.5, py + 0.5, 5], [px + 4.5, py + 3.5, 5]].map(([x, y, z]) => h.point(x, y, z));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const dx = (Math.min(...xs) + Math.max(...xs)) / 2 - innerWidth / 2, dy = (Math.min(...ys) + Math.max(...ys)) / 2 - innerHeight / 2;
  // a step of one tile along x and along y on screen, to turn the screen offset into tiles
  const o = h.point(px, py, 1), ex = h.point(px + 1, py, 1), ey = h.point(px, py + 1, 1);
  const [ax, ay, bx, by] = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y];
  const det = ax * by - ay * bx;
  S.pan = { x: S.pan.x + (dx * by - dy * bx) / det, y: S.pan.y + (ax * dy - ay * dx) / det };
  h.R.dirty = true;
}, [px, py]);
await a.addStyleTag({ content: '#hud, #toast, #prompt { display: none !important; }' });
await a.waitForTimeout(900);
await a.screenshot({ path: OUT });
console.log('wrote', OUT);
await b.close();
