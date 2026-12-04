import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  createIsland, island, joinIsland, me, nearTile, pickThing, player, SMALL, tapTile, tidyPatch, tileAt, walkNear,
} from './helpers.ts';

/** Tidy the i-th patch of a new island, walk to it and make a home there. Gives the plot's slot and where it lies. */
async function claimPlot(page: Page, patch: number) {
  await tidyPatch(page, patch);
  const p = (await island(page)).plots[patch];
  await walkNear(page, p.x + 2, p.y + 2);
  await page.getByRole('button', { name: 'Make your home here' }).click();
  const fp = (await me(page)).fp;
  await expect.poll(async () => (await island(page)).plots.findIndex((q) => q.owner?.fp === fp)).toBeGreaterThanOrEqual(0);
  const plots = (await island(page)).plots;
  const i = plots.findIndex((q) => q.owner?.fp === fp);
  return { ...plots[i], i };
}

async function saveFile(page: Page) {
  await page.getByRole('button', { name: 'Menu' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the island' }).click()]);
  await expect(page.locator('#toast')).toHaveText('Island saved');
  await page.keyboard.press('Escape');
  const path = await dl.path();
  return { path, text: await readFile(path, 'utf8'), name: dl.suggestedFilename() };
}

const comparable = async (page: Page) => {
  const is = await island(page);
  return JSON.stringify({ tiles: is.tiles, plots: is.plots, progress: is.progress, unlocked: is.unlocked });
};

test.describe('step 4: saving and plots', () => {
  test('saves, reloads and loads into the same island; the plot comes back with the same key', async ({ browser }) => {
    const host = await player(browser, { name: 'Host' });
    const ben = await player(browser, { name: 'Ben' });
    const code = await createIsland(host.page, 'Keep Isle');
    await joinIsland(ben.page, code);
    const benPlot = await claimPlot(ben.page, 1);
    const [x, y] = await nearTile(host.page);
    await pickThing(host.page, 'Stone');
    await tapTile(host.page, x, y);
    await expect.poll(() => tileAt(host.page, x, y)).toEqual({ b: ['grass', 'stone'] });
    const before = await comparable(host.page);
    const file = await saveFile(host.page);
    expect(file.name).toBe('Keep-Isle.sofalobby.json');
    const save = JSON.parse(file.text);
    expect(save.version).toBe(5);
    expect(save.island.plots[benPlot.i].owner.name).toBe('Ben');
    expect(file.text).not.toContain(await ben.page.evaluate(() => localStorage.getItem('sofa.key')!.replaceAll('"', '')));

    // reload the page, leave, and load the file as a new island
    await host.page.reload();
    await expect(host.page.locator('#hud')).toBeVisible();
    await host.page.getByRole('button', { name: 'Menu' }).click();
    await host.page.getByRole('button', { name: 'Leave the island' }).click();
    await expect(host.page.getByRole('heading', { name: 'Sofa Lobby' })).toBeVisible();
    await host.page.locator('#load-file').setInputFiles(file.path);
    await expect(host.page.locator('#hud')).toBeVisible();
    await expect(host.page.locator('#island-name-label')).toHaveText('Keep Isle');
    expect(await comparable(host.page)).toBe(before);
    const newCode = await host.page.evaluate(() => (window as any).__sofa.S.code);
    expect(newCode).not.toBe(code);

    // Ben comes back by the new link with his own key and can build on his plot again
    await joinIsland(ben.page, newCode);
    const p = (await island(ben.page)).plots[benPlot.i];
    await walkNear(ben.page, p.x + 2, p.y + 2);
    await ben.page.evaluate(([px, py]) => (window as any).__sofa.send({ type: 'place', x: px, y: py, thing: 'wood' }), [p.x, p.y]);
    await expect.poll(() => tileAt(ben.page, p.x, p.y)).toEqual({ b: ['grass', 'wood'] });
    expect(host.errors).toEqual([]);
    await Promise.all([host.close(), ben.close()]);
  });

  test('a wrong key does not get the plot, and owners grant building rights; the host can free a plot', async ({ browser }) => {
    const host = await player(browser, { name: 'Host' });
    const ben = await player(browser, { name: 'Ben' });
    const code = await createIsland(host.page);
    await joinIsland(ben.page, code);
    const p = await claimPlot(ben.page, 2);
    await ben.close();
    // someone else typing the name Ben is not Ben
    const fake = await player(browser, { name: 'Ben' });
    await joinIsland(fake.page, code);
    await walkNear(fake.page, p.x + 1, p.y + 1);
    const [tx, ty] = await nearTile(fake.page, { inside: [p.x, p.y, p.x + 5, p.y + 5], minDist: 1, maxDist: 4 });
    await pickThing(fake.page, 'Wood');
    await tapTile(fake.page, tx, ty);
    await expect(fake.page.locator('#toast')).toHaveText("This is Ben's plot. Ask them for building rights.");
    expect(await tileAt(fake.page, tx, ty)).toEqual({ b: ['grass'] });
    // the fake gets their own plot and gives the host building rights there
    await fake.page.getByRole('button', { name: 'Walk', exact: true }).click();
    const p3 = await claimPlot(fake.page, 3);
    const hostId = (await me(host.page)).id;
    await fake.page.evaluate((id) => (window as any).__sofa.send({ type: 'rights', id, on: true }), hostId);
    await expect.poll(async () => (await island(host.page)).plots[p3.i].friends.length).toBe(1);
    await host.page.evaluate(([x, y]) => (window as any).__sofa.send({ type: 'place', x, y, thing: 'roof' }), [p3.x, p3.y]);
    await expect.poll(() => tileAt(host.page, p3.x, p3.y)).toEqual({ b: ['grass', 'roof'] });
    // the host frees Ben's plot from the menu
    await host.page.getByRole('button', { name: 'Menu' }).click();
    host.page.once('dialog', (d) => d.accept());
    await host.page.locator('#plot-list li', { hasText: "Ben's plot" }).first().getByRole('button', { name: 'Free' }).click();
    await expect.poll(async () => (await island(host.page)).plots[p.i].owner).toBeUndefined();
    expect(await host.page.evaluate(() => (window as any).__sofa.R.motions)).toContain('plot-undraw');
    await Promise.all([host.close(), fake.close()]);
  });

  test('a friend gets building rights from the character card', async ({ browser }) => {
    const owner = await player(browser, { name: 'Owner' });
    const pal = await player(browser, { name: 'Pal' });
    const code = await createIsland(owner.page);
    await joinIsland(pal.page, code);
    const p = await claimPlot(owner.page, 0);
    const palId = (await me(pal.page)).id;
    await walkNear(pal.page, p.x + 3, p.y + 3);
    const spot = await owner.page.evaluate((id) => (window as any).__sofa.playerSpot(id), palId);
    await owner.page.mouse.click(spot.x, spot.y);
    await owner.page.getByRole('button', { name: 'Give building rights on my plot' }).click();
    await expect.poll(async () => (await island(pal.page)).plots[p.i].friends.length).toBe(1);
    const [tx, ty] = await nearTile(pal.page, { inside: [p.x, p.y, p.x + 5, p.y + 5], minDist: 1, maxDist: 3 });
    await pickThing(pal.page, 'Wood');
    await tapTile(pal.page, tx, ty);
    await expect.poll(() => tileAt(pal.page, tx, ty)).toEqual({ b: ['grass', 'wood'] });
    await Promise.all([owner.close(), pal.close()]);
  });

  test('keeps the newest autosave on the host device, offers it on the start screen, and deletes it', async ({ browser }) => {
    const host = await player(browser, { name: 'Host', base: SMALL });
    await createIsland(host.page, 'Auto Isle');
    const [x, y] = await nearTile(host.page);
    await pickThing(host.page, 'Wood');
    await tapTile(host.page, x, y);
    await expect.poll(() => tileAt(host.page, x, y)).toEqual({ b: ['grass', 'wood'] });
    await expect.poll(() => host.page.evaluate(() => JSON.parse(localStorage.getItem('sofa.autosave') ?? 'null')?.save.island.tiles.join('|').includes('grass,wood')), { timeout: 5000 }).toBe(true);
    const before = await comparable(host.page);
    await host.page.getByRole('button', { name: 'Menu' }).click();
    await host.page.getByRole('button', { name: 'Leave the island' }).click();
    await host.page.getByRole('button', { name: 'Continue "Auto Isle" from the autosave' }).click();
    await expect(host.page.locator('#hud')).toBeVisible();
    expect(await comparable(host.page)).toBe(before);
    await host.page.getByRole('button', { name: 'Menu' }).click();
    host.page.once('dialog', (d) => d.accept());
    await host.page.getByRole('button', { name: 'Delete the autosave' }).click();
    await expect(host.page.locator('#toast')).toHaveText('Autosave deleted');
    expect(await host.page.evaluate(() => localStorage.getItem('sofa.autosave'))).toBeNull();
    await host.close();
  });

  test('drops an island after the set time once everyone has left', async ({ browser }) => {
    const host = await player(browser, { name: 'Host', base: SMALL });
    const code = await createIsland(host.page, 'Short Isle');
    await host.page.getByRole('button', { name: 'Menu' }).click();
    await host.page.getByRole('button', { name: 'Leave the island' }).click();
    await host.page.waitForTimeout(2500);
    await host.page.goto(`/#${code}`);
    await expect(host.page.getByText('This island has closed. Ask the host to open it again.')).toBeVisible();
    await host.close();
  });
});
