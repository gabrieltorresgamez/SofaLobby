// Renders the pictures for the README and for link previews: a lived-in island in the golden hour, with long shadows,
// built as a save file and loaded by its host, with five players: two on the sofa, two round a campfire on the beach, and
// one who jumps off the roof. Kept sparse on purpose, so it reads at a glance. PREVIEW_TIME sets another time of day.
//   client/public/preview.png  the still, 1200 by 630, mid-jump: link previews show no animation
//   docs/preview.gif           with --gif: a loop of the jump, the tumble and the climb back up, for the README
// Run the game first (npm start or docker compose up), then: node scripts/preview.mjs [address] [--gif]. The GIF needs ffmpeg.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { at, generate, place, placeDeny, siteWork } from '../shared/island.ts';
import { toSave } from '../shared/save.ts';

const args = process.argv.slice(2), GIF = args.includes('--gif');
const URL = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:8080';
const out = (p) => new globalThis.URL(`../${p}`, import.meta.url).pathname;
const KEY = 'c'.repeat(64);
const is = generate(5, 'small', 'Sunny Isle', '0123456789abcdef0123456789abcdef');
is.unlocked = ['flower-pink', 'flower-yellow', 'fence', 'campfire'];
const pl = is.plots[0]; // one of the homes round the green, with the beach below it
const [px, py] = [pl.x, pl.y];
pl.owner = { fp: createHash('sha256').update(`${is.id}:${KEY}`).digest('hex'), name: 'Mika', motto: '' };
// a small island has room for one player a home, four; a save may hold up to ten, so a spare slot makes room for five
is.plots.push(structuredClone(is.plots.at(-1)));
// the patch tidied first, as a player would: what is left to do made flat grass like the rest
const work = siteWork(is, px, py) ?? [];
const flat = at(is, ...[0, 1, 2, 3, 4, 5].flatMap((y) => [0, 1, 2, 3, 4, 5].map((x) => [px + x, py + y])).find(([x, y]) => !work.some(([a, b]) => a === x && b === y))).b;
for (const [x, y] of work) { const t = at(is, x, y); delete t.i; t.b = [...flat]; }
// each thing is a name, or [name, level] for a block in the air; each goes in by the game's own rules, as a player would build it
const put = (x, y, ...things) => {
  for (const t of things) {
    const [name, z] = [].concat(t);
    const no = placeDeny(is, px + x, py + y, name, z);
    if (no) throw new Error(`could not place ${name} at ${x},${y}: ${no}`);
    place(is, px + x, py + y, name, z);
  }
};
const clear = (x, y) => { delete at(is, px + x, py + y).i; };
// a house three blocks high with windows in its middle row, a lintel over its door, a porch roof in the air over a path,
// and a ladder up to the roof
for (let x = 1; x <= 4; x++) for (const y of [1, 2]) { clear(x, y); clear(x, 3); }
const windows = ['3,2', '4,1', '4,2'];
for (let x = 1; x <= 4; x++) for (const y of [1, 2]) if (!(x === 2 && y === 2)) put(x, y, 'wood', windows.includes(`${x},${y}`) ? 'window' : 'wood', 'wood', 'roof');
put(2, 2, 'door', ['wood', 3], 'roof');
for (const x of [1, 2]) put(x, 3, ['roof', 4]);
put(2, 3, ['path', 1]);
put(2, 4, 'path');
clear(0, 3);
put(0, 3, 'ladder'); // against the porch roof, away from the jump: a jump counts as ten steps, so the ladder would win
for (const [x, y, f] of [[1, 3, 'flower-pink'], [3, 3, 'flower-yellow'], [4, 3, 'flower-pink']]) { clear(x, y); put(x, y, f); }
for (const [x, y] of [[0, 5], [0, 0]]) { clear(x, y); put(x, y, 'tree'); } // none by where Jo lands, so the fall stands out
at(is, px + 7, py + 4).i = 'tree'; // a wild one on the open green past the plot, as the island grows them
for (const x of [2, 3, 4]) { clear(x, 5); put(x, 5, 'sofa'); }
for (const [x, y] of [[1, 8], [2, 7], [2, 8]]) clear(x, y);
put(2, 8, 'campfire'); // on the beach
const dir = mkdtempSync(`${tmpdir()}/sofa-preview-`), file = `${dir}/save.json`;
writeFileSync(file, JSON.stringify(toSave(is)));

const b = await chromium.launch();
// the golden hour by every player's own clock; the camera's clock is a fake one, so its frames can be taken on the beat
const EVENING = new Date(process.env.PREVIEW_TIME ?? '2026-12-04T18:30:00');
const mk = async (name, look, { key, camera } = {}) => {
  // 800 by 420 at one and a half times: 1200 by 630 pixels, with the scene and the names big enough for a small preview
  const ctx = await b.newContext({ viewport: { width: 800, height: 420 }, deviceScaleFactor: 1.5, bypassCSP: true });
  await ctx.addInitScript(([n, l, k]) => { localStorage.setItem('sofa.char', JSON.stringify({ name: n, ...l, motto: '' })); localStorage.setItem('sofa.hints', '"done"'); if (k) localStorage.setItem('sofa.key', JSON.stringify(k)); }, [name, look, key]);
  const page = await ctx.newPage();
  if (camera) await page.clock.install({ time: EVENING });
  return page;
};
const send = (p, m) => p.evaluate((m) => window.__sofa.send(m), m);
const say = (p, text) => send(p, { type: 'chat', text, mode: 'say' });
const until = async (p, f, arg) => { for (let i = 0; i < 200 && !(await p.evaluate(f, arg)); i++) await new Promise((r) => setTimeout(r, 50)); };
const host = await mk('Mika', { skin: 4, colour: 'orange', hat: 'straw' }, { key: KEY });
await host.goto(URL);
await host.waitForSelector('#load-btn');
await host.locator('#load-file').setInputFiles(file);
await until(host, () => window.__sofa?.me());
const code = await host.evaluate(() => window.__sofa.S.code);
const cast = {
  ana: await mk('Ana', { skin: 1, colour: 'pink', hat: 'cap' }),
  leo: await mk('Leonardo', { skin: 0, colour: 'blue', hat: 'beanie' }),
  kai: await mk('Kai', { skin: 2, colour: 'aqua', hat: 'none' }, { camera: true }),
  jo: await mk('Jo', { skin: 1, colour: 'cream', hat: 'cap' }),
};
for (const p of Object.values(cast)) {
  await p.goto(`${URL}/#${code}`);
  await until(p, () => window.__sofa?.me());
  if (!(await p.evaluate(() => window.__sofa?.me()))) throw new Error(`could not join: ${await p.locator("#state").textContent()}`);
}
const { ana, leo, kai, jo } = cast, cam = kai;
const id = (p) => p.evaluate(() => window.__sofa.me().id);
const [joId] = [await id(jo)];
// everyone to their place, one after the other, so nobody's way is blocked; then down they sit
const at_ = (x, y, z) => ({ type: 'walk', x: px + x, y: py + y, ...(z ? { z } : {}) });
const sitHere = async (p) => { const m = await p.evaluate(() => window.__sofa.me()); await send(p, { type: 'sit', x: m.x, y: m.y }); };
await send(host, { type: 'sit', x: px + 2, y: py + 5 });
await send(ana, { type: 'sit', x: px + 3, y: py + 5 });
for (const [p, x, y, z] of [[leo, 1, 8], [kai, 2, 7], [jo, 4, 1, 5]]) await send(p, at_(x, y, z));
await cam.waitForTimeout(6000);
for (const p of [leo, kai]) await sitHere(p);
await cam.waitForTimeout(1500);
const where = await cam.evaluate(() => window.__sofa.players().map((v) => `${v.name} ${v.x},${v.y},${v.z}${v.sit ? ' sitting' : ''}`));
console.log(where.join(' · '));
// the camera: zoomed in, and centred on the scene from the fire to the roof and Jo's bubble
await cam.evaluate(() => { window.__sofa.S.zoom = 7; window.__sofa.R.dirty = true; }); // the largest step
await cam.waitForTimeout(600);
await cam.evaluate(([px, py]) => {
  const h = window.__sofa, S = h.S;
  // Leonardo's name, the fire, the top of the house, and Jo's bubble over where Jo lands
  const pts = [[px + 0.4, py + 8.4, 3], [px + 2.6, py + 9, 1], [px + 0.5, py + 0.5, 5], [px + 6, py + 1, 7.5]].map(([x, y, z]) => h.point(x, y, z));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const dx = (Math.min(...xs) + Math.max(...xs)) / 2 - innerWidth / 2, dy = (Math.min(...ys) + Math.max(...ys)) / 2 - innerHeight / 2;
  // a step of one tile along x and along y on screen, to turn the screen offset into tiles
  const o = h.point(px, py, 1), ex = h.point(px + 1, py, 1), ey = h.point(px, py + 1, 1);
  const [ax, ay, bx, by] = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y];
  const det = ax * by - ay * bx;
  S.pan = { x: S.pan.x + (dx * by - dy * bx) / det, y: S.pan.y + (ax * dy - ay * dx) / det };
  h.R.dirty = true;
}, [px, py]);
await cam.addStyleTag({ content: '#hud, #toast, #prompt { display: none !important; }' });
await cam.waitForTimeout(1200);

// from here the camera's time runs only when a frame is taken: TICK is the 800 ms step of the water, trees and fire
const TICK = 800, FRAME = TICK / 10;
const t0 = await cam.evaluate(() => Date.now());
await cam.clock.pauseAt(new Date(Math.ceil((t0 + 100) / TICK) * TICK));
const jo_ = () => cam.evaluate((id) => { const p = window.__sofa.S.players.get(id); return { fz: p.fz, fallK: p.fallK, path: p.path.length, land: !!p.land, sit: p.v.sit }; }, joId);
const jump = async () => {
  await say(jo, 'Wheee!');
  await send(jo, at_(5, 1)); // off the roof's edge
  await until(cam, (id) => window.__sofa.S.players.get(id).path.length > 0, joId);
};
// the still: the jump, caught in the air
await jump();
for (let i = 0; i < 40; i++) {
  await cam.clock.runFor(20);
  const j = await jo_();
  if (j.fallK >= 0 && j.fz < 3.4) break;
}
await cam.screenshot({ path: out('client/public/preview.png') });
console.log('wrote', out('client/public/preview.png'));

if (GIF) {
  // let the landing finish and Jo climb back up, then film the loop from a beat of the water, trees and fire: a quiet
  // moment, the jump, the tumble and the dizzy stars, and the way back round to the ladder and up to where it began.
  // It runs on until Jo is back and a whole number of their cycles (2, 3 and 4 beats) has passed, so it loops seamlessly
  const awake = () => Promise.all([host, ana, leo, kai].map((p) => send(p, { type: 'typing', on: false }))); // no "zzz"
  const back = async () => { await send(jo, at_(4, 1, 5)); await until(cam, (id) => window.__sofa.S.players.get(id).path.length > 0, joId); };
  await cam.clock.runFor(3000);
  await back();
  await cam.clock.runFor(12000);
  await cam.clock.runFor(TICK - ((await cam.evaluate(() => performance.now())) % TICK));
  await awake();
  const frames = mkdtempSync(`${tmpdir()}/sofa-frames-`);
  let n = 0;
  const shoot = async (ms) => { for (let t = 0; t < ms; t += FRAME) { await cam.screenshot({ path: `${frames}/f${String(n++).padStart(4, '0')}.png` }); await cam.clock.runFor(FRAME); } };
  await shoot(1200);
  await jump();
  await shoot(3600); // so far six beats
  await awake();
  await back();
  for (let k = 0; k < 60 && ((await jo_()).path || n % (12 * TICK / FRAME)); k++) await shoot(TICK);
  if ((await jo_()).path) throw new Error('Jo did not get back up the ladder');
  console.log('frames', n, 'seconds', (n * FRAME) / 1000);
  mkdirSync(out('docs'), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(1000 / FRAME), '-i', `${frames}/f%04d.png`,
    '-vf', 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', out('docs/preview.gif')]);
  console.log('wrote', out('docs/preview.gif'));
}
await b.close();
