import { expect, test } from '@playwright/test';
import { createIsland, player } from './helpers.ts';

// Runs on its own after the other browser tests, in Chromium drawing with the graphics card as a player's browser does
// (the default headless one draws in software and is slower), so the timings mean something.
test('panning a huge island in the golden hour keeps every frame short, and moves the picture instead of redrawing it', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  // the golden hour by a shifted Date, not Playwright's clock: that one rounds performance.now to whole milliseconds
  await a.page.addInitScript(() => {
    const D = Date, off = new D('2026-12-04T18:30:00').getTime() - D.now();
    (window as any).Date = class extends D {
      constructor(...v: []) { super(...((v.length ? v : [D.now() + off]) as [])); }
      static now() { return D.now() + off; }
    };
  });
  await createIsland(a.page, 'Wide Isle', 'huge');
  expect(await a.page.evaluate(() => !!(window as any).__sofa.R.sun)).toBe(true); // shadows on: the costliest light
  await a.page.waitForTimeout(1000);
  await a.page.evaluate(() => {
    const R = (window as any).__sofa.R, log = ((window as any).__log = { frames: [] as number[], atOnce: 0, whole: R.terrainDraws });
    const draw = R.draw.bind(R), drawTerrain = R.drawTerrain.bind(R);
    R.draw = (sc: unknown) => { const t = performance.now(); draw(sc); log.frames.push(performance.now() - t); };
    R.drawTerrain = (sc: unknown) => { log.atOnce++; drawTerrain(sc); };
  });

  // a quick drag, about 1200 pixels a second, there and back
  const box = (await a.page.locator('#game').boundingBox())!;
  let x = box.x + box.width / 2, y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 0; i < 120; i++) {
    const dir = i < 30 || i >= 90 ? 1 : -1;
    x += dir * 20;
    y += dir * 6;
    await a.page.mouse.move(x, y);
    await a.page.waitForTimeout(16);
  }
  await a.page.mouse.up();

  const log = await a.page.evaluate(() => {
    const l = (window as any).__log, R = (window as any).__sofa.R;
    return { frames: l.frames as number[], atOnce: l.atOnce as number, whole: R.terrainDraws - l.whole };
  });
  expect(log.frames.length).toBeGreaterThan(60);
  expect(log.atOnce, 'no picture of the island drawn all at once while panning').toBe(0);
  // the waves step every 800 ms, which draws the picture anew; the drag itself only moves it and fills the edge
  expect(log.whole, 'whole pictures drawn during the drag').toBeLessThanOrEqual(5);
  expect(log.frames.filter((t) => t > 16), 'frames over 16 ms').toEqual([]);
  expect(a.errors).toEqual([]);
  await a.close();
});
