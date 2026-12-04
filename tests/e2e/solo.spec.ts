import { expect, test } from '@playwright/test';
import { createIsland, island, me, nearTile, pickThing, pickTool, player, screenOf, settle, tapTile, tileAt, walkTo } from './helpers.ts';

test.describe('step 0 and 1: the page and a solo island', () => {
  test('first visit asks for a character, then shows the start screen, with no errors and nothing loaded from other sites', async ({ browser }) => {
    const p = await player(browser, { fresh: true });
    const { page } = p;
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your character' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Pick a name.')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Rosa');
    await page.getByLabel('Skin tone 5').check({ force: true });
    await page.getByLabel('Orange').check({ force: true });
    await page.getByLabel('Straw hat').check({ force: true });
    await page.getByLabel(/Motto/).fill('Sun and sofas');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { name: 'Sofa Lobby' })).toBeVisible();
    await expect(page.locator('#start-name')).toHaveText('Rosa');
    await expect(page.getByText('suggested for 3–5 players')).toBeVisible();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sofa.char')!));
    expect(stored).toEqual({ name: 'Rosa', skin: 4, colour: 'orange', hat: 'straw', motto: 'Sun and sofas' });
    expect(p.errors).toEqual([]);
    expect(p.foreign).toEqual([]);
    await p.close();
  });

  test('walks by mouse click, by keyboard, and stays put on a blocked tile', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await createIsland(page);
    const [x, y] = await nearTile(page);
    await walkTo(page, x, y);
    // keyboard: D walks +x, S walks +y, when the way is free
    const before = await me(page);
    const is = await island(page);
    const free = (tx: number, ty: number) => { const t = is.tiles[ty * is.w + tx]; return t.b.length === 1 && (!t.i || t.i === 'flower'); };
    const key = free(before.x + 1, before.y) ? 'd' : free(before.x - 1, before.y) ? 'a' : free(before.x, before.y + 1) ? 's' : 'w';
    await page.locator('#game').focus();
    await page.keyboard.press(key);
    await expect.poll(async () => { const m = await me(page); return Math.abs(m.x - before.x) + Math.abs(m.y - before.y); }).toBe(1);
    await settle(page);
    // water on screen: deep (no land within two tiles) or shallow (by the shore), with nothing in front hiding it
    const water = (deep: boolean) => page.evaluate((deep) => {
      const h = (window as any).__sofa;
      const is = h.S.island;
      const m = h.me();
      const wet = (x: number, y: number) => { const f = is.tiles[y * is.w + x]; return !f || !f.b.length; };
      for (let r = 1; r < 30; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = m.x + dx, y = m.y + dy;
        const s = h.tile(x, y);
        let land = false;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) land ||= !wet(x + a, y + b);
        const open = [[1, 0], [0, 1], [1, 1]].every(([a, b]) => wet(x + a, y + b));
        if (x >= 0 && y >= 0 && x < is.w && y < is.w && wet(x, y) && land !== deep && open && s.x > 100 && s.x < innerWidth - 100 && s.y > 150 && s.y < innerHeight - 150) return [x, y];
      }
      return null;
    }, deep);
    // the open sea is too deep to swim: the tile shows a crossed outline and the character stays put
    const deep = await water(true);
    if (deep) {
      const at = await me(page);
      await tapTile(page, deep[0], deep[1]);
      await expect.poll(() => page.evaluate(() => (window as any).__sofa.S.crossed?.x)).toBe(deep[0]);
      expect(await me(page)).toMatchObject({ x: at.x, y: at.y });
    }
    // by the shore, the character swims
    const shallow = await water(false);
    if (shallow) {
      await tapTile(page, shallow[0], shallow[1]);
      await expect.poll(() => me(page)).toMatchObject({ x: shallow[0], y: shallow[1] });
    }
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('a step key held down walks on tile after tile without stopping, and the walk ends when it is let go', async ({ browser }) => {
    const p = await player(browser);
    await createIsland(p.page);
    const [x, y] = await nearTile(p.page, { maxDist: 8, free: [[1, 0], [2, 0], [3, 0], [4, 0]] });
    await walkTo(p.page, x, y);
    await p.page.locator('#game').focus();
    await p.page.keyboard.down('d'); // one keydown: the browser's own repeats are not needed
    await expect.poll(async () => (await me(p.page)).x, { timeout: 3000 }).toBeGreaterThanOrEqual(x + 3);
    await p.page.keyboard.up('d');
    await settle(p.page);
    const stop = (await me(p.page)).x;
    await p.page.waitForTimeout(400);
    expect((await me(p.page)).x).toBe(stop);
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('builds, removes and undoes with the mouse', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await createIsland(page);
    const [x, y] = await nearTile(page);
    await pickThing(page, 'Wood');
    await tapTile(page, x, y);
    await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass', 'wood'] });
    await settle(page);
    await tapTile(page, x, y);
    await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass', 'wood', 'wood'] });
    await settle(page);
    // right click removes
    await tapTile(page, x, y, 'right');
    await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass', 'wood'] });
    await settle(page);
    // the Remove tool removes, the Undo button brings it back
    await pickTool(page, 'Remove');
    await tapTile(page, x, y);
    await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass'] });
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass', 'wood'] });
    // items from the More drawer
    await pickThing(page, 'Bench');
    const [x2, y2] = await nearTile(page, { avoid: [[x, y]] });
    await tapTile(page, x2, y2);
    await expect.poll(() => tileAt(page, x2, y2)).toEqual({ b: ['grass'], i: 'bench' });
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('zooms with buttons, keys and the wheel, and dragging moves the view without building', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await createIsland(page);
    const tw = () => page.evaluate(() => (window as any).__sofa.S.zoom as number);
    const z0 = await tw();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(tw).toBe(z0 + 1);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(tw).toBe(z0);
    await page.locator('#game').focus();
    await page.keyboard.press('Minus');
    await expect.poll(tw).toBe(z0 - 1);
    await page.keyboard.press('Equal');
    await expect.poll(tw).toBe(z0);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, -100);
    await expect.poll(tw).toBe(z0 + 1);
    await settle(page);
    await pickThing(page, 'Wood');
    const before = JSON.stringify((await island(page)).tiles);
    await page.mouse.move(600, 400);
    await page.mouse.down();
    await page.mouse.move(500, 350, { steps: 8 });
    await page.mouse.up();
    expect(await page.evaluate(() => (window as any).__sofa.S.pan.x)).not.toBe(0);
    await page.waitForTimeout(150);
    expect(JSON.stringify((await island(page)).tiles)).toBe(before);
    // the view returns to the character on the next walk
    await pickTool(page, 'Walk');
    const [x, y] = await nearTile(page);
    await walkTo(page, x, y);
    await expect.poll(() => page.evaluate(() => (window as any).__sofa.S.pan.x)).toBe(0);
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('on a phone: starts zoomed in, walks, builds and removes by touch', async ({ browser }) => {
    const p = await player(browser, { phone: true });
    const { page } = p;
    await createIsland(page);
    expect(await page.evaluate(() => (window as any).__sofa.R.tw)).toBe(56);
    // every button is at least 48 pixels, and the layout fits 390 pixels without scrolling
    for (const b of await page.locator('#hud button:visible').all()) {
      const box = (await b.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    const [x, y] = await nearTile(page, { maxDist: 3 });
    await walkTo(page, x, y, 'touch');
    await page.getByRole('button', { name: 'Build', exact: true }).tap();
    await expect(page.locator('#slots button')).toHaveCount(5);
    for (const b of await page.locator('.bottom button:visible').all()) expect(((await b.boundingBox())!).x + 48).toBeLessThanOrEqual(390);
    await page.locator('#slots').getByRole('button', { name: 'Path', exact: true }).tap();
    const [bx, by] = await nearTile(page, { maxDist: 3 });
    await tapTile(page, bx, by, 'touch');
    await expect.poll(() => tileAt(page, bx, by)).toEqual({ b: ['grass', 'path'] });
    await settle(page);
    await page.getByRole('button', { name: 'Remove', exact: true }).tap();
    await tapTile(page, bx, by, 'touch');
    await expect.poll(() => tileAt(page, bx, by)).toEqual({ b: ['grass'] });
    // a drag on a phone moves the view and never places a block
    await page.getByRole('button', { name: 'Build', exact: true }).tap();
    const before = JSON.stringify((await island(page)).tiles);
    const s = await screenOf(page, bx, by);
    await page.locator('#game').dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: s.x, clientY: s.y, isPrimary: true, button: 0 });
    for (let i = 1; i <= 5; i++) await page.locator('#game').dispatchEvent('pointermove', { pointerId: 7, pointerType: 'touch', clientX: s.x - i * 12, clientY: s.y - i * 6, isPrimary: true });
    await page.locator('#game').dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', clientX: s.x - 60, clientY: s.y - 30, isPrimary: true, button: 0 });
    await page.waitForTimeout(200);
    expect(JSON.stringify((await island(page)).tiles)).toBe(before);
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('a narrow phone shows four block slots', async ({ browser }) => {
    const p = await player(browser, { phone: true });
    await p.page.setViewportSize({ width: 360, height: 740 });
    await createIsland(p.page);
    await p.page.getByRole('button', { name: 'Build', exact: true }).tap();
    await expect(p.page.locator('#slots button')).toHaveCount(4);
    await p.close();
  });
});
