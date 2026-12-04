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
