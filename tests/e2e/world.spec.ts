import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { createIsland, joinIsland, me, nearTile, pickThing, player, settle, tapTile, tileAt, walkNear, walkTo } from './helpers.ts';

test('digs a pond with Water, fills it again with a block, and undoes', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  const [x, y] = await nearTile(a.page, { minDist: 3 });
  await pickThing(a.page, 'Water');
  await tapTile(a.page, x, y);
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: [] });
  await settle(a.page);
  await pickThing(a.page, 'Sand');
  await tapTile(a.page, x, y);
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: ['sand'] });
  await a.page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: [] });
  expect(a.errors).toEqual([]);
  await a.close();
});

test('builds in the air: a click on a block\'s side puts a roof beside it, and the keyboard puts a window under it', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  // a pillar two high, with free grass on its right
  const [x, y] = await nearTile(a.page, { minDist: 3, free: [[1, 0]] });
  for (let k = 0; k < 2; k++) await a.page.evaluate(([x, y]) => (window as any).__sofa.send({ type: 'place', x, y, thing: 'stone' }), [x, y]);
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: ['grass', 'stone', 'stone'] });
  expect(await tileAt(a.page, x + 1, y)).toEqual({ b: ['grass'] });
  await settle(a.page);
  await pickThing(a.page, 'Roof');
  const side = await a.page.evaluate(([x, y]) => (window as any).__sofa.point(x + 0.5, y, 2.5), [x, y]);
  await a.page.mouse.click(side.x - 3, side.y);
  await expect.poll(() => tileAt(a.page, x + 1, y)).toEqual({ b: ['grass', 'air', 'roof'] });
  // the keyboard cursor goes down into the gap with Page Down, and Space puts a window in it
  await settle(a.page);
  await pickThing(a.page, 'Window');
  await a.page.locator('#game').focus();
  await a.page.keyboard.press('PageDown');
  await a.page.keyboard.press('PageDown');
  await a.page.keyboard.press(' ');
  await expect.poll(() => tileAt(a.page, x + 1, y)).toEqual({ b: ['grass', 'window', 'roof'] });
  await a.page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => tileAt(a.page, x + 1, y)).toEqual({ b: ['grass', 'air', 'roof'] });
  expect(a.errors).toEqual([]);
  await a.close();
});

test('in a turned view, a click on a block\'s side builds on the side that was clicked', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  await a.page.locator('#game').focus();
  await a.page.keyboard.press('e');
  await a.page.keyboard.press('e'); // half a turn: the sides in view are the ones that face away by default
  await expect.poll(() => a.page.evaluate(() => (window as any).__sofa.S.rot)).toBe(2);
  const [x, y] = await nearTile(a.page, { minDist: 3 });
  // the tile drawn to the lower right of the pillar is the one its right side faces
  const [nx, ny] = await a.page.evaluate(([x, y]) => {
    const h = (window as any).__sofa, c = h.tile(x, y);
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy]).find(([nx, ny]) => h.tile(nx, ny).x > c.x && h.tile(nx, ny).y > c.y)!;
  }, [x, y]);
  const n = await tileAt(a.page, nx, ny);
  test.skip(n.b.join() !== 'grass' || !!n.i, 'the tile beside the pillar is not free grass on this island');
  for (let k = 0; k < 2; k++) await a.page.evaluate(([x, y]) => (window as any).__sofa.send({ type: 'place', x, y, thing: 'stone' }), [x, y]);
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: ['grass', 'stone', 'stone'] });
  await settle(a.page);
  await pickThing(a.page, 'Roof');
  const side = await a.page.evaluate(([x, y, nx, ny]) => (window as any).__sofa.point((x + nx) / 2, (y + ny) / 2, 2.5), [x, y, nx, ny]);
  await a.page.mouse.click(side.x - 3, side.y);
  await expect.poll(() => tileAt(a.page, nx, ny)).toEqual({ b: ['grass', 'air', 'roof'] });
  expect(await tileAt(a.page, x, y)).toEqual({ b: ['grass', 'stone', 'stone'] });
  expect(a.errors).toEqual([]);
  await a.close();
});

test('paints the ground: sand on grass turns it into sand in one tap, and Undo brings the grass back', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  const [x, y] = await nearTile(a.page, { minDist: 3 });
  await pickThing(a.page, 'Sand');
  await tapTile(a.page, x, y);
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: ['sand'] });
  expect(await a.page.evaluate(() => (window as any).__sofa.R.motions)).toContain('place-settle');
  await a.page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => tileAt(a.page, x, y)).toEqual({ b: ['grass'] });
  expect(a.errors).toEqual([]);
  await a.close();
});

test('a tap on a switch walks up to it and flips it, and the gate next to it opens', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  const [x, y] = await nearTile(a.page, { minDist: 3 });
  const free = await a.page.evaluate(([x, y]) => {
    const is = (window as any).__sofa.S.island;
    const t = is.tiles[y * is.w + x - 1]; // behind the switch, so it does not cover it on screen
    return t.b.length === 1 && !t.i;
  }, [x, y]);
  test.skip(!free, 'no room for a gate next to the switch on this island');
  await pickThing(a.page, 'Switch');
  await tapTile(a.page, x, y);
  await expect.poll(async () => (await tileAt(a.page, x, y)).i).toBe('switch');
  await pickThing(a.page, 'Gate');
  await tapTile(a.page, x - 1, y);
  await expect.poll(async () => (await tileAt(a.page, x - 1, y)).i).toBe('gate');
  await settle(a.page);
  await a.page.getByRole('button', { name: 'Walk', exact: true }).click();
  await tapTile(a.page, x, y);
  await expect.poll(async () => (await tileAt(a.page, x, y)).i).toBe('switch-on');
  await expect.poll(async () => (await tileAt(a.page, x - 1, y)).i).toBe('gate-open');
  expect(a.errors).toEqual([]);
  await a.close();
});

test('trades rare items from a loaded save through the player card, and builds one from the bag', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  const b = await player(browser, { name: 'Ben' });
  const code = await createIsland(a.page);
  await joinIsland(b.page, code);
  const [af, bf] = [(await me(a.page)).fp, (await me(b.page)).fp];
  // a save that gives each of them a rare item, loaded as a new island
  await a.page.getByRole('button', { name: 'Menu' }).click();
  const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.getByRole('button', { name: 'Save the island' }).click()]);
  const save = JSON.parse(await readFile((await dl.path())!, 'utf8'));
  save.island.bags = { [af]: { 'golden-tree': 1 }, [bf]: { 'golden-bench': 1 } };
  const file = test.info().outputPath('rare.sofalobby.json');
  await writeFile(file, JSON.stringify(save));
  await a.page.keyboard.press('Escape');
  await a.page.getByRole('button', { name: 'Menu' }).click();
  await a.page.getByRole('button', { name: 'Leave the island' }).click();
  await a.page.locator('#load-file').setInputFiles(file);
  await expect(a.page.locator('#hud')).toBeVisible();
  await b.page.goto('/'); // to the start screen: a new hash alone does not leave an island
  await joinIsland(b.page, await a.page.evaluate(() => (window as any).__sofa.S.code));

  await a.page.getByRole('button', { name: 'Build', exact: true }).click();
  await a.page.getByRole('button', { name: 'More' }).click();
  await expect(a.page.locator('#drawer-grid').getByRole('button', { name: 'Golden tree (1)' })).toBeVisible();
  await a.page.keyboard.press('Escape');
  await a.page.getByRole('button', { name: 'Walk', exact: true }).click();

  // Ana offers her golden tree for Ben's golden bench; Ben accepts
  await walkNear(a.page, (await me(b.page)).x, (await me(b.page)).y);
  const spot = await a.page.evaluate((id) => (window as any).__sofa.playerSpot(id), (await me(b.page)).id);
  await a.page.mouse.click(spot.x, spot.y);
  const card = a.page.locator('#card');
  await card.getByLabel('You give').selectOption('golden-tree');
  await card.getByLabel('You ask Ben for').selectOption('golden-bench');
  await card.getByRole('button', { name: 'Offer the trade' }).click();
  await expect(b.page.locator('#prompt-text')).toHaveText('Ana offers a golden tree for your golden bench.');
  await b.page.getByRole('button', { name: 'Accept' }).click();
  await expect(a.page.locator('#toast')).toHaveText('You traded a golden tree for a golden bench with Ben.');
  await expect.poll(() => me(a.page).then((m: any) => m.bag)).toEqual({ 'golden-bench': 1 });
  await expect.poll(() => me(b.page).then((m: any) => m.bag)).toEqual({ 'golden-tree': 1 });
  await expect(b.page.locator('#prompt')).toBeHidden();
  for (const p of [a, b]) expect(p.errors).toEqual([]);
  await Promise.all([a.close(), b.close()]);
});

test('turns the view: taps still land on the tile under the pointer, and W walks up the screen', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  await a.page.locator('#game').focus();
  await a.page.keyboard.press('e');
  await expect.poll(() => a.page.evaluate(() => (window as any).__sofa.S.rot)).toBe(1);
  const [x, y] = await nearTile(a.page, { minDist: 2, maxDist: 4 });
  await walkTo(a.page, x, y); // the helper taps where the tile is drawn, in the turned view
  // one quarter turn clockwise: up on screen is west on the island
  const free = await a.page.evaluate(([x, y]) => {
    const is = (window as any).__sofa.S.island;
    const t = is.tiles[y * is.w + x - 1];
    return t.b.length === 1 && !t.i;
  }, [x, y]);
  test.skip(!free, 'no free tile to the west on this island');
  await a.page.locator('#game').focus();
  await a.page.keyboard.press('w');
  await expect.poll(async () => { const m = await me(a.page); return [m.x, m.y]; }).toEqual([x - 1, y]);
  await a.page.getByRole('button', { name: 'Turn the view' }).click();
  await a.page.getByRole('button', { name: 'Turn the view' }).click();
  await a.page.getByRole('button', { name: 'Turn the view' }).click();
  await expect.poll(() => a.page.evaluate(() => (window as any).__sofa.S.rot)).toBe(0);
  expect(a.errors).toEqual([]);
  await a.close();
});

test('climbs a ladder onto a roof by tapping it, and falls off it unhurt when the roof is taken away', async ({ browser }) => {
  for (const reduced of [false, true]) {
    const a = await player(browser, { name: 'Ana', reduced });
    await createIsland(a.page);
    // a wall three high, a roof beside it at the third level, and a ladder beside the roof
    const [x, y] = await nearTile(a.page, { minDist: 3, free: [[1, 0], [2, 0], [3, 0]] });
    const send = (m: object) => a.page.evaluate((m) => (window as any).__sofa.send(m), m);
    for (let k = 0; k < 3; k++) await send({ type: 'place', x, y, thing: 'stone' });
    await send({ type: 'place', x: x + 1, y, thing: 'roof', z: 3 });
    await send({ type: 'place', x: x + 2, y, thing: 'ladder' });
    await expect.poll(() => tileAt(a.page, x + 2, y)).toEqual({ b: ['grass'], i: 'ladder' });
    expect(await tileAt(a.page, x + 1, y)).toEqual({ b: ['grass', 'air', 'air', 'roof'] });
    await settle(a.page);
    // a tap on the roof's top walks there: over to the ladder, up it, and across
    const top = await a.page.evaluate(([x, y]) => (window as any).__sofa.point(x + 1, y, 4), [x, y]);
    await a.page.mouse.click(top.x, top.y);
    await expect.poll(async () => { const m = await me(a.page); return [m.x, m.y, (m as any).z]; }).toEqual([x + 1, y, 4]);
    await settle(a.page);
    // the roof goes from under the feet: down to the grass, with a tumble (or none, with reduced motion)
    await send({ type: 'remove', x: x + 1, y, z: 3 });
    await expect.poll(async () => { const m = await me(a.page); return [m.x, m.y, (m as any).z]; }).toEqual([x + 1, y, 1]);
    await expect.poll(() => a.page.evaluate(() => (window as any).__sofa.R.motions as string[])).toContain(reduced ? 'fall-still' : 'fall-tumble');
    expect(a.errors).toEqual([]);
    await a.close();
  }
});

test('sits down on the ground with the Sit button, stands up to walk, and draws each part of the day', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page);
  await settle(a.page);
  await a.page.getByRole('button', { name: 'Chat' }).click();
  await a.page.getByRole('button', { name: 'Sit', exact: true }).click();
  await expect.poll(async () => (await me(a.page)).sit).toBe(true);
  await a.page.keyboard.press('Escape');
  const [x, y] = await nearTile(a.page, { minDist: 2 });
  await walkTo(a.page, x, y);
  expect((await me(a.page)).sit).toBe(false);
  // the host's city can set the part of the day; the picture is redrawn in its light, the weather's touch included
  for (const part of ['morning', 'golden', 'dusk', 'night', 'day']) {
    await a.page.evaluate((part) => { (window as any).__sofa.S.sun = part; (window as any).__sofa.S.weather = 'clouds'; }, part);
    await expect.poll(() => a.page.evaluate(() => (window as any).__sofa.R.light)).toMatch(new RegExp(`^${part} clouds `)); // then the way to the sun
  }
  expect(a.errors).toEqual([]);
  await a.close();
});

test('a pan moves the island picture and draws only the strip it uncovers, the same as drawing it all anew', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await a.page.clock.setFixedTime(new Date('2026-12-04T18:30:00')); // the golden hour: shadows in the strips too
  await createIsland(a.page, 'Pan Isle', 'medium');
  await a.page.evaluate(() => {
    const R = (window as any).__sofa.R, draw = R.draw.bind(R), moved = R.moved.bind(R);
    (window as any).__pan = { moves: 0, sc: null };
    R.draw = (sc: unknown) => { (window as any).__pan.sc = sc; draw(sc); };
    R.moved = (sc: unknown) => { const j = moved(sc); if (j) (window as any).__pan.moves++; return j; };
  });
  const frames = () => a.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // pans of 64 to 152 pixels move it behind the scenes; a longer one, near the picture's edge, moves it at once
  for (const [dx, dy] of [[3, -1], [4, 4], [-5, 2], [6, -3], [-2, -6]]) {
    await a.page.evaluate(([dx, dy]) => { const S = (window as any).__sofa.S; S.pan = { x: S.pan.x + dx, y: S.pan.y + dy }; S.panFrom = null; }, [dx, dy]);
    for (let i = 0; i < 2; i++) {
      await frames();
      await a.page.waitForFunction(() => !(window as any).__sofa.R.job);
    }
    // the picture on show against the same picture drawn whole, for the same place and time
    const d = await a.page.evaluate(() => {
      const R = (window as any).__sofa.R, W = R.cache.width, H = R.cache.height;
      const t = document.createElement('canvas');
      [t.width, t.height] = [W, H];
      const it = R.paint({ ...(window as any).__pan.sc, now: R.cacheNow }, t.getContext('2d'), R.cacheCam);
      while (!it.next().done) continue;
      const shown = R.cctx.getImageData(0, 0, W, H).data, whole = t.getContext('2d')!.getImageData(0, 0, W, H).data;
      let off = 0, max = 0;
      for (let i = 0; i < shown.length; i++) {
        const e = Math.abs(shown[i] - whole[i]);
        if (e > 2) off++;
        max = Math.max(max, e);
      }
      return { share: off / shown.length, max };
    });
    // only the antialiasing of a thin wave dash where it crosses a seam or the picture's edge may differ, a little
    expect(d.max, `pan ${dx},${dy}`).toBeLessThanOrEqual(48);
    expect(d.share, `pan ${dx},${dy}`).toBeLessThan(0.001);
  }
  // most pans were moves; one that comes as the waves step is drawn whole at its new place instead, which is right too
  expect(await a.page.evaluate(() => (window as any).__pan.moves)).toBeGreaterThanOrEqual(3);
  expect(a.errors).toEqual([]);
  await a.close();
});

test('photo mode puts the buttons away, can leave out names and bubbles, and saves the island as a picture', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  await createIsland(a.page, 'Photo Isle');
  await a.page.evaluate(() => {
    const R = (window as any).__sofa.R, labels = R.labels.bind(R);
    (window as any).__labels = 0;
    R.labels = (c: unknown, sc: unknown) => { (window as any).__labels++; labels(c, sc); };
  });
  const labelled = async () => {
    const n = await a.page.evaluate(() => (window as any).__labels);
    await a.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    return (await a.page.evaluate(() => (window as any).__labels)) > n;
  };
  await a.page.getByRole('button', { name: 'Menu' }).click();
  await a.page.getByRole('button', { name: 'Take a photo' }).click();
  await expect(a.page.getByRole('button', { name: 'Menu' })).toBeHidden();
  await expect(a.page.getByRole('button', { name: 'Build', exact: true })).toBeHidden();
  await expect(a.page.getByRole('button', { name: 'Save the picture' })).toBeFocused();
  expect(await labelled()).toBe(true);
  await a.page.keyboard.press('Enter'); // the chat is put away too
  await expect(a.page.getByRole('textbox', { name: 'Chat message' })).toBeHidden();

  await a.page.getByLabel('Names and bubbles').uncheck();
  expect(await labelled()).toBe(false);
  const download = a.page.waitForEvent('download');
  await a.page.getByRole('button', { name: 'Save the picture' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Photo Isle.png');
  const png = await readFile((await file.path())!);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const size = await a.page.evaluate(() => { const c = document.getElementById('game') as HTMLCanvasElement; return [c.width, c.height]; });
  expect([w, h]).toEqual(size); // the whole island view, at the screen's own sharpness

  await a.page.keyboard.press('Escape');
  await expect(a.page.getByRole('button', { name: 'Menu' })).toBeFocused();
  await expect(a.page.locator('#photo-bar')).toBeHidden();
  expect(await labelled()).toBe(true);
  expect(a.errors).toEqual([]);
  expect(a.foreign).toEqual([]);
  await a.close();
});
