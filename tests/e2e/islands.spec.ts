import { expect, test } from '@playwright/test';
import { createIsland, island, me, player, settle } from './helpers.ts';

test.describe('island sizes, the preview and the map', () => {
  test('shows the island before it is made, another one on request, and makes a huge one with ten homes', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await page.goto('/');
    const preview = page.getByRole('img', { name: /The new island from above: medium, 48 by 48 tiles, with room for 6 homes/ });
    await expect(preview).toBeVisible();
    const pixels = () => page.locator('#preview-map').evaluate((c: HTMLCanvasElement) => c.toDataURL());
    const first = await pixels();
    await page.getByRole('button', { name: 'Another island' }).click();
    await expect.poll(pixels).not.toBe(first);
    await page.locator('input[name="size"][value="huge"]').check({ force: true });
    await expect(page.getByRole('img', { name: /huge, 96 by 96 tiles, with room for 10 homes/ })).toBeVisible();
    await expect(page.getByText('suggested for 6–10 players')).toBeVisible();
    await createIsland(page, 'Wide Isle', 'huge');
    const is = await island(page);
    expect(is.w).toBe(96);
    expect(is.plots).toHaveLength(10);
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('the map in the menu shows the island and walks me to a place on it, by button or by tapping', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await createIsland(page, 'Map Isle', 'medium');
    const [bx, by] = await page.evaluate(() => {
      const is = (window as any).__sofa.S.island;
      const i = is.tiles.findIndex((t: { i?: string }) => t.i === 'board');
      return [i % is.w, Math.floor(i / is.w)];
    });
    // first away from the board, so the walk back shows
    await page.evaluate(([x, y]) => (window as any).__sofa.send({ type: 'walk', x: x + 3, y }), [bx, by]);
    await expect.poll(() => me(page)).toMatchObject({ x: bx + 3, y: by });
    await settle(page);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('img', { name: /Map of the island/ })).toBeVisible();
    await page.getByRole('button', { name: 'The notice board' }).click();
    await expect(page.locator('#menu')).not.toBeVisible();
    await expect.poll(async () => { const m = await me(page); return Math.max(Math.abs(m.x - bx), Math.abs(m.y - by)); }).toBe(1); // beside it, corners too
    await settle(page);
    // a tap on the map: the middle of the map is the middle of the island
    await page.getByRole('button', { name: 'Menu' }).click();
    const before = await me(page);
    const box = (await page.locator('#map').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.62);
    await expect(page.locator('#menu')).not.toBeVisible();
    await expect.poll(async () => { const m = await me(page); return m.x !== before.x || m.y !== before.y; }).toBe(true);
    expect(p.errors).toEqual([]);
    await p.close();
  });
});
