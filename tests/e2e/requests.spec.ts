import { expect, test } from '@playwright/test';
import { createIsland, island, nearTile, pickThing, player, say, settle, tapTile, tidyPatch, tileAt, walkNear, walkTo } from './helpers.ts';

test.describe('step 5: requests, the pet and welcome hints', () => {
  test('a scripted session finishes a request, gets its reward and adopts the pet', async ({ browser }) => {
    const p = await player(browser, { name: 'Rosa' });
    const { page } = p;
    await createIsland(page, 'Pet Isle', 'medium');
    // read the notice board by tapping it
    const board = await page.evaluate(() => {
      const is = (window as any).__sofa.S.island;
      const i = is.tiles.findIndex((t: { i?: string }) => t.i === 'board');
      return [i % is.w, Math.floor(i / is.w)];
    });
    await tapTile(page, board[0], board[1]);
    const dialog = page.getByRole('dialog', { name: 'Notice board' });
    await expect(dialog).toContainText('Plant 5 flowers');
    await expect(dialog).toContainText('Reward: Pink and yellow flowers');
    await expect(dialog).not.toContainText('Plant 3 trees on shared land'); // it comes after the flowers and the paths
    await expect(dialog).not.toContainText('Two players sit on a sofa together'); // only with two players
    await expect(dialog).toContainText('More requests show up as you finish these.');
    await expect(dialog).toContainText('Climb onto a roof');
    await expect(dialog.locator('li')).toHaveCount(4); // the first of each strand: flowers, bridge, tidy and roof
    await page.keyboard.press('Escape');

    // the flowers and the paths come first: lay them over the socket, away from the flat patches for homes
    await page.evaluate(() => {
      const h = (window as any).__sofa;
      const is = h.S.island;
      const inPatch = (x: number, y: number) => is.plots.some((p: { x: number; y: number }) => x >= p.x - 1 && y >= p.y - 1 && x < p.x + 7 && y < p.y + 7);
      let n = 0;
      for (let y = 0; y < is.w && n < 15; y++) for (let x = 0; x < is.w && n < 15; x++) {
        const t = is.tiles[y * is.w + x];
        if (t.b.length !== 1 || t.b[0] !== 'grass' || t.i || inPatch(x, y)) continue;
        h.send({ type: 'place', x, y, thing: n < 5 ? 'flower' : 'path' });
        n++;
      }
    });
    await expect.poll(() => page.evaluate(() => (window as any).__sofa.S.island.progress.paths ?? 0)).toBe(10);
    expect(await page.evaluate(() => (window as any).__sofa.R.motions)).toContain('place-settle'); // a path settles into the grass

    await pickThing(page, 'Tree');
    const used: [number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const [x, y] = await nearTile(page, { avoid: used });
      used.push([x, y]);
      await tapTile(page, x, y);
      await expect.poll(() => tileAt(page, x, y)).toEqual({ b: ['grass'], i: 'tree', p: Math.floor(Date.now() / 86_400_000) }); // a sapling, planted today
      await settle(page);
    }
    await expect(page.locator('#toast')).toContainText('Request done: Plant 3 trees on shared land');
    expect(await page.evaluate(() => (window as any).__sofa.R.motions)).toContain('request-burst');
    await page.getByRole('button', { name: 'Walk', exact: true }).click();

    // a patch for a home needs a little work first: the game says how much and marks the tiles, and offers the home when it is done.
    // Then adopt at the board
    const plot = (await island(page)).plots[4];
    await walkNear(page, plot.x + 2, plot.y + 2);
    await expect(page.locator('#prompt-text')).toHaveText(/^A home could go here\. First make the (marked tile|\d marked tiles) flat, empty grass, level with the rest\.$/);
    await expect(page.getByRole('button', { name: 'Make your home here' })).toBeHidden();
    await tidyPatch(page, 4);
    await page.getByRole('button', { name: 'Make your home here' }).click();
    const mine = async () => (await island(page)).plots.find((q) => q.owner?.name === 'Rosa');
    await expect.poll(async () => !!(await mine())).toBe(true);
    await walkNear(page, board[0], board[1] + 1);
    await page.locator('#game').focus();
    await page.keyboard.press('f');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: 'Bunny' }).check({ force: true });
    await dialog.getByRole('radio', { name: 'Pink' }).check({ force: true });
    await dialog.getByRole('button', { name: 'Adopt the pet' }).click();
    await expect(dialog).toContainText('Your pink bunny lives on your plot and follows you around.');
    await expect.poll(async () => (await mine())?.pet).toEqual({ kind: 'bunny', colour: 'pink' });
    await expect.poll(() => page.evaluate(() => !!(window as any).__sofa.S.players.get((window as any).__sofa.S.me).pet)).toBe(true);
    expect(await page.evaluate(() => (window as any).__sofa.R.motions)).toContain('hearts-rise');
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('five flowers unlock the pink and yellow flowers', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await createIsland(page);
    await pickThing(page, 'White flower');
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.locator('#drawer-grid').getByRole('button', { name: 'Pink flower' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More' }).click();
    const used: [number, number][] = [];
    for (let i = 0; i < 5; i++) {
      const [x, y] = await nearTile(page, { avoid: used, maxDist: 7 });
      used.push([x, y]);
      await tapTile(page, x, y);
      await expect.poll(() => tileAt(page, x, y)).toMatchObject({ i: 'flower' });
      await settle(page);
    }
    await expect.poll(async () => (await island(page)).unlocked).toEqual(expect.arrayContaining(['flower-pink', 'flower-yellow']));
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.locator('#drawer-grid').getByRole('button', { name: 'Pink flower' })).toBeVisible();
    await p.close();
  });

  test('shows three welcome hints once, each passing when done', async ({ browser }) => {
    const p = await player(browser, { hints: true });
    const { page } = p;
    await createIsland(page);
    const hint = page.locator('#hint');
    await expect(hint).toContainText('walk there');
    const [x, y] = await nearTile(page);
    await walkTo(page, x, y);
    await expect(hint).toContainText('say hello');
    await say(page, 'hello');
    await expect(hint).toContainText('place a block');
    await page.getByRole('button', { name: 'Close' }).click();
    await pickThing(page, 'Grass');
    const [bx, by] = await nearTile(page);
    await tapTile(page, bx, by);
    await expect(hint).toBeHidden();
    await page.reload();
    await expect(page.locator('#hud')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(hint).toBeHidden();
    await p.close();
  });

  test('welcome hints can be skipped', async ({ browser }) => {
    const p = await player(browser, { hints: true });
    await createIsland(p.page);
    await p.page.getByRole('button', { name: 'Skip' }).click();
    await expect(p.page.locator('#hint')).toBeHidden();
    expect(await p.page.evaluate(() => localStorage.getItem('sofa.hints'))).toBe('"done"');
    await p.close();
  });
});
