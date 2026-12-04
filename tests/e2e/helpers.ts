import { expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

export const BASE = 'http://localhost:8790';
export const SMALL = 'http://localhost:8791';

type Tile = { b: string[]; i?: string };
type IslandLite = { w: number; tiles: Tile[]; plots: { x: number; y: number; owner?: { fp: string; name: string }; friends: string[]; pet: { kind: string; colour: string; wish?: string } | null; room: { door: string; tiles: Tile[] } }[]; unlocked: string[]; progress: Record<string, number> };

export interface Player {
  page: Page;
  errors: string[];
  foreign: string[];
  close: () => Promise<void>;
}

const DESKTOP: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

/** A browser of its own, with a character already made unless `fresh`. Console errors and foreign requests are recorded. */
export async function player(browser: Browser, o: { name?: string; phone?: boolean; fresh?: boolean; reduced?: boolean; hints?: boolean; base?: string } = {}): Promise<Player> {
  const ctx = await browser.newContext({
    ...(o.phone ? PHONE : DESKTOP),
    reducedMotion: o.reduced ? 'reduce' : 'no-preference',
    permissions: ['clipboard-read', 'clipboard-write'],
    baseURL: o.base ?? BASE,
  });
  if (!o.fresh) {
    await ctx.addInitScript(([name, hints]) => {
      if (!localStorage.getItem('sofa.char')) {
        localStorage.setItem('sofa.char', JSON.stringify({ name, skin: 2, colour: 'aqua', hat: 'cap', motto: `I am ${name}` }));
      }
      if (!hints) localStorage.setItem('sofa.hints', '"done"');
    }, [o.name ?? 'Mika', !!o.hints] as const);
  }
  const page = await ctx.newPage();
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) foreign.push(r.url());
  });
  return { page, errors, foreign, close: () => ctx.close() };
}

/** Tests build on the same island each time, so a hill or a wood in an odd place cannot make one fail now and then. */
export const SEED = 1;

export async function createIsland(page: Page, name = 'Test Isle', size: 'small' | 'medium' | 'large' | 'huge' = 'small', seed = SEED) {
  await page.goto('/');
  await page.evaluate((s) => (window as any).__sofa.setSeed(s), seed);
  await page.getByLabel('Island name').fill(name);
  await page.locator(`input[name="size"][value="${size}"]`).check({ force: true });
  await page.getByRole('button', { name: 'Create island' }).click();
  await joined(page);
  return code(page);
}

export async function joinIsland(page: Page, islandCode: string) {
  await page.goto(`/#${islandCode}`);
  await joined(page);
}

export async function joined(page: Page) {
  await page.waitForFunction(() => !!(window as any).__sofa?.me());
  await expect(page.locator('#hud')).toBeVisible();
  await settle(page);
}

export const code = (page: Page) => page.evaluate(() => (window as any).__sofa.S.code as string);
export const me = (page: Page) => page.evaluate(() => (window as any).__sofa.me() as { id: string; x: number; y: number; fp: string; name: string; sit: boolean });
export const island = (page: Page) => page.evaluate(() => (window as any).__sofa.S.island as IslandLite);
export const tileAt = async (page: Page, x: number, y: number) => (await island(page)).tiles[y * (await island(page)).w + x];
export const players = (page: Page) => page.evaluate(() => (window as any).__sofa.players() as { id: string; name: string; x: number; y: number }[]);

/** Waits until nobody is walking and no block is animating. */
export async function settle(page: Page) {
  await page.waitForFunction(() => (window as any).__sofa?.settled());
  await page.waitForTimeout(50);
}

/** Where a tile is drawn, after the next frame: a turn or zoom moves the camera only when a frame is drawn. */
export async function screenOf(page: Page, x: number, y: number) {
  return page.evaluate(async ([x, y]) => {
    await new Promise(requestAnimationFrame);
    return (window as any).__sofa.tile(x, y) as { x: number; y: number };
  }, [x, y]);
}

/** Taps, clicks or right-clicks a tile where it is drawn. */
export async function tapTile(page: Page, x: number, y: number, how: 'mouse' | 'touch' | 'right' = 'mouse') {
  const p = await screenOf(page, x, y);
  if (how === 'touch') await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y, { button: how === 'right' ? 'right' : 'left' });
}

/**
 * A tile near the player that is free grass on shared land (or anywhere when `plotOk`), drawn on screen clear of the
 * buttons, with no character on it, and where nothing stands in front of it.
 */
export async function nearTile(page: Page, o: { minDist?: number; maxDist?: number; avoid?: [number, number][]; plotOk?: boolean; inside?: [number, number, number, number]; free?: [number, number][] } = {}) {
  return page.evaluate(async (o) => {
    await new Promise(requestAnimationFrame); // the camera after a turn or zoom
    const h = (window as any).__sofa;
    const is = h.S.island as IslandLite;
    const m = h.me();
    const vw = innerWidth, vh = innerHeight;
    const taken = new Set(h.players().map((p: { x: number; y: number }) => `${p.x},${p.y}`));
    const inPlot = (x: number, y: number) => is.plots.some((p) => x >= p.x && y >= p.y && x < p.x + 6 && y < p.y + 6);
    const cands: [number, number, number][] = [];
    for (let y = 0; y < is.w; y++) for (let x = 0; x < is.w; x++) {
      const d = Math.abs(x - m.x) + Math.abs(y - m.y);
      if (d < (o.minDist ?? 2) || d > (o.maxDist ?? 6)) continue;
      const t = is.tiles[y * is.w + x];
      const grass = (gx: number, gy: number) => { const g = is.tiles[gy * is.w + gx]; return g && g.b.length === 1 && g.b[0] === 'grass' && !g.i && !taken.has(`${gx},${gy}`); };
      if (!grass(x, y) || !(o.free ?? []).every(([dx, dy]) => grass(x + dx, y + dy))) continue;
      if (!o.plotOk && !o.inside && inPlot(x, y)) continue;
      if (o.inside && (x < o.inside[0] || y < o.inside[1] || x > o.inside[2] || y > o.inside[3])) continue;
      if ((o.avoid ?? []).some(([ax, ay]) => Math.abs(ax - x) + Math.abs(ay - y) < 2)) continue;
      // nothing tall right in front of it, so a click lands on this tile
      let clear = true;
      for (const [dx, dy] of [[1, 1], [1, 0], [0, 1], [2, 2], [2, 1], [1, 2]]) {
        const f = is.tiles[(y + dy) * is.w + (x + dx)];
        const flush = f && f.b.length === 2 && f.b[1] === 'path'; // a path lies flush in the grass
        if (f && ((f.b.length > 1 && !flush) || (f.i && f.i !== 'flower'))) clear = false;
      }
      if (!clear) continue;
      const s = h.tile(x, y);
      if (s.x < 90 || s.x > vw - 90 || s.y < 150 || s.y > vh - 150) continue;
      // a tap there lands on this tile in the view as it is turned, and not on something in front of it
      const back = h.pickAt(s.x, s.y);
      if (!back || back[0] !== x || back[1] !== y) continue;
      cands.push([x, y, d]);
    }
    cands.sort((a, b) => a[2] - b[2]);
    if (!cands.length) throw new Error('no free tile near the player');
    return [cands[0][0], cands[0][1]] as [number, number];
  }, o);
}

export async function walkTo(page: Page, x: number, y: number, how: 'mouse' | 'touch' = 'mouse') {
  await tapTile(page, x, y, how);
  await expect.poll(async () => { const m = await me(page); return [m.x, m.y]; }).toEqual([x, y]);
  await settle(page);
}

export async function pickTool(page: Page, tool: 'Walk' | 'Build' | 'Remove') {
  await page.getByRole('button', { name: tool, exact: true }).click();
}

export async function pickThing(page: Page, label: string) {
  await pickTool(page, 'Build');
  const slot = page.locator('#slots').getByRole('button', { name: label, exact: true });
  if (await slot.count()) return slot.click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.locator('#drawer-grid').getByRole('button', { name: label, exact: true }).click();
}

export async function say(page: Page, text: string, mode: 'Say' | 'Shout' = 'Say') {
  if (await page.locator('#chat').isHidden()) await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.locator('#chat-mode').selectOption({ label: mode }).catch(() => {});
  await page.getByLabel('Chat message').fill(text);
  await page.getByLabel('Chat message').press('Enter');
}

/** Moves a player next to another with a walk the server checks. */
export async function walkNear(page: Page, tx: number, ty: number) {
  const spot = await page.evaluate(([tx, ty]) => {
    const h = (window as any).__sofa;
    const is = h.S.island as IslandLite;
    const taken = new Set(h.players().map((p: { x: number; y: number }) => `${p.x},${p.y}`));
    for (let r = 1; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = tx + dx, y = ty + dy;
      const t = is.tiles[y * is.w + x];
      if (t && t.b.length && (!t.i || t.i === 'flower') && !taken.has(`${x},${y}`)) return [x, y];
    }
    return null;
  }, [tx, ty]);
  if (!spot) throw new Error('nowhere to stand');
  await page.evaluate(([x, y]) => (window as any).__sofa.send({ type: 'walk', x, y }), spot);
  await expect.poll(async () => { const m = await me(page); return [m.x, m.y]; }).toEqual(spot);
  await settle(page);
}

/**
 * Does to the i-th patch for a home what a player would before making a home there: takes off what stands on it, and builds
 * it up or digs it down to flat grass level with the rest. New islands leave a little of that work on every patch.
 */
export async function tidyPatch(page: Page, patch: number) {
  await expect.poll(() => page.evaluate((i) => {
    const h = (window as any).__sofa, is = h.S.island as IslandLite, p = is.plots[i];
    const work: [number, number][] = h.siteWork(p.x, p.y);
    const left = new Set(work.map(([x, y]) => `${x},${y}`));
    const tile = (x: number, y: number) => is.tiles[y * is.w + x];
    let level = 1;
    for (let y = p.y; y < p.y + 6; y++) for (let x = p.x; x < p.x + 6; x++) if (!left.has(`${x},${y}`)) level = tile(x, y).b.length;
    for (const [x, y] of work) {
      const t = tile(x, y);
      h.send(t.i || t.b.length > level ? { type: 'remove', x, y } : { type: 'place', x, y, thing: 'grass' });
    }
    return work.length;
  }, patch), { intervals: [300] }).toBe(0);
}
