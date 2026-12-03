import { expect, test } from '@playwright/test';
import { createIsland, me, nearTile, pickThing, player, settle, tapTile, tileAt } from './helpers.ts';

test.describe('motion', () => {
  test('input still works while an animation runs', async ({ browser }) => {
    const p = await player(browser);
    const { page } = p;
    await page.goto('/');
    await page.getByLabel('Island name').fill('Busy Isle');
    await page.getByRole('button', { name: 'Create island' }).click();
    await page.waitForFunction(() => !!(window as any).__sofa?.me());
    // the arrival ripple is still running: a tap walks anyway
    expect(await page.evaluate(() => performance.now() - (window as any).__sofa.S.joinT0)).toBeLessThan(500);
    const [x, y] = await nearTile(page, { minDist: 4, maxDist: 7 });
    await tapTile(page, x, y);
    await expect.poll(() => me(page)).toMatchObject({ x, y });
    // mid-walk, a second tap changes the destination at once
    await settle(page);
    const [x2, y2] = await nearTile(page, { minDist: 4, maxDist: 7 });
    await tapTile(page, x2, y2);
    await expect.poll(() => page.evaluate(() => (window as any).__sofa.S.players.get((window as any).__sofa.S.me).path.length)).toBeGreaterThan(0);
    const [x3, y3] = await nearTile(page, { minDist: 1, maxDist: 2 });
    // measure and tap in one go: the view follows the walk, so a measured spot goes stale within a frame
    await page.evaluate(([x, y]) => {
      const s = (window as any).__sofa.tile(x, y);
      const c = document.getElementById('game')!;
      for (const type of ['pointerdown', 'pointerup']) c.dispatchEvent(new PointerEvent(type, { clientX: s.x, clientY: s.y, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0 }));
    }, [x3, y3]);
    await expect.poll(() => me(page)).toMatchObject({ x: x3, y: y3 });
    await settle(page); // the view follows the walk; wait so the tile stays where the click goes
    // a placed block still drops while the next one is placed
    await pickThing(page, 'Wood');
    const [bx, by] = await nearTile(page);
    await tapTile(page, bx, by);
    await tapTile(page, bx, by);
    await expect.poll(() => tileAt(page, bx, by)).toEqual({ b: ['grass', 'wood', 'wood'] });
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('reduced motion switches the listed motions off', async ({ browser }) => {
    const run = async (reduced: boolean) => {
      const p = await player(browser, { reduced });
      const { page } = p;
      await createIsland(page);
      // walking: hops only without reduced motion
      await page.evaluate(() => {
        const h = (window as any).__sofa;
        (window as any).__hops = 0;
        const loop = () => { if (h.S.players.get(h.S.me)?.hop) (window as any).__hops++; requestAnimationFrame(loop); };
        loop();
      });
      const [x, y] = await nearTile(page, { minDist: 4, maxDist: 6 });
      await tapTile(page, x, y);
      await expect.poll(() => me(page)).toMatchObject({ x, y });
      await settle(page);
      const [bx, by] = await nearTile(page);
      await pickThing(page, 'Wood');
      await tapTile(page, bx, by);
      await expect.poll(() => tileAt(page, bx, by)).toEqual({ b: ['grass', 'wood'] });
      await page.getByRole('button', { name: 'More' }).click();
      const drawer = await page.locator('#drawer').evaluate((e) => getComputedStyle(e).transitionProperty);
      // a golden gift, as the server sends it
      await page.evaluate(() => (window as any).__sofa.S.ws.onmessage({ data: JSON.stringify({ type: 'gift', item: 'golden-lantern', from: 'The island' }) }));
      const result = {
        motions: await page.evaluate(() => (window as any).__sofa.R.motions as string[]),
        hops: await page.evaluate(() => (window as any).__hops as number),
        still: await page.evaluate(() => (window as any).__sofa.R.stepKey === ''),
        drawer,
      };
      await p.close();
      return result;
    };
    const normal = await run(false);
    expect(normal.motions).toEqual(expect.arrayContaining(['join-ripple', 'place-drop', 'gift-rise']));
    expect(normal.hops).toBeGreaterThan(0);
    expect(normal.still).toBe(false);
    expect(normal.drawer).toBe('transform');
    const reduced = await run(true);
    expect(reduced.motions).toEqual(expect.arrayContaining(['join-fade', 'place-fade', 'gift-still']));
    expect(reduced.motions).not.toContain('gift-rise');
    expect(reduced.motions).not.toContain('join-ripple');
    expect(reduced.motions).not.toContain('place-drop');
    expect(reduced.hops).toBe(0);
    expect(reduced.still).toBe(true); // water, trees and grass stand still
    expect(reduced.drawer).toBe('opacity');
  });
});
