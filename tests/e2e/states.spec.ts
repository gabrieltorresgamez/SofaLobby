import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { createIsland, island, joinIsland, player, SMALL, tapTile, walkNear } from './helpers.ts';

/** Records every message the state overlay shows, so short-lived ones can be checked too. */
async function recordStates(page: Page) {
  await page.addInitScript(() => {
    (window as any).__states = [];
    addEventListener('DOMContentLoaded', () => {
      const t = document.getElementById('state-text')!;
      new MutationObserver(() => (window as any).__states.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
    });
  });
}

async function savedFile(page: Page, edit: (save: any) => void, path: string) {
  await page.getByRole('button', { name: 'Menu' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the island' }).click()]);
  const save = JSON.parse(await readFile(await dl.path(), 'utf8'));
  edit(save);
  await writeFile(path, JSON.stringify(save));
  await page.getByRole('button', { name: 'Leave the island' }).click();
}

test.describe('every screen state shows its message', () => {
  test('connecting, invalid link and link copied', async ({ browser }, info) => {
    const p = await player(browser);
    await recordStates(p.page);
    await createIsland(p.page, 'Hello Isle');
    expect(await p.page.evaluate(() => (window as any).__states)).toContain('Joining island… Hello Isle');
    await p.page.getByRole('button', { name: 'Menu' }).click();
    await p.page.getByRole('button', { name: 'Copy the island link' }).click();
    await expect(p.page.locator('#toast')).toHaveText('Link copied');
    const link = await p.page.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/^http:\/\/localhost:8790\/#[A-Za-z0-9_-]{22}$/);
    await p.page.keyboard.press('Escape');
    const q = await player(browser);
    await q.page.goto('/#AAAAAAAAAAAAAAAAAAAAAA');
    await expect(q.page.getByText("This island link doesn't work. Ask the host for a new one.")).toBeVisible();
    await q.page.getByRole('button', { name: 'Back to start' }).click();
    await expect(q.page.getByRole('heading', { name: 'Sofa Lobby' })).toBeVisible();
    void info;
    await Promise.all([p.close(), q.close()]);
  });

  test('island full and island closed', async ({ browser }) => {
    const host = await player(browser, { name: 'Host', base: SMALL });
    const two = await player(browser, { name: 'Two', base: SMALL });
    const three = await player(browser, { name: 'Three', base: SMALL });
    const code = await createIsland(host.page);
    await joinIsland(two.page, code);
    await three.page.goto(`/#${code}`);
    await expect(three.page.getByText('This island is full. It has room for 2 players.')).toBeVisible();
    await host.close();
    await two.close();
    await three.page.waitForTimeout(2500);
    await three.page.reload();
    await expect(three.page.getByText('This island has closed. Ask the host to open it again.')).toBeVisible();
    await three.close();
  });

  test('connection lost: reconnects by itself, then offers Try again', async ({ browser }) => {
    const p = await player(browser);
    await recordStates(p.page);
    let allow = true;
    const live: WebSocketRoute[] = [];
    await p.page.routeWebSocket(/\/ws$/, (ws) => {
      if (!allow) return void ws.close();
      ws.connectToServer();
      live.push(ws);
    });
    const code = await createIsland(p.page);
    // a short drop: the game reconnects by itself and is back on the same island
    await live.at(-1)!.close();
    await expect.poll(() => p.page.evaluate(() => (window as any).__states)).toContain('Reconnecting…');
    await expect(p.page.locator('#state')).toBeHidden();
    expect(await p.page.evaluate(() => (window as any).__sofa.S.code)).toBe(code);
    // a long one: after the retries, a Try again button
    allow = false;
    await live.at(-1)!.close();
    await expect(p.page.getByText("Couldn't reach the island.")).toBeVisible({ timeout: 15_000 });
    allow = true;
    await p.page.getByRole('button', { name: 'Try again' }).click();
    await expect(p.page.locator('#state')).toBeHidden();
    await expect(p.page.locator('#hud')).toBeVisible();
    expect(await p.page.evaluate(() => (window as any).__sofa.S.code)).toBe(code);
    await p.close();
  });

  test('removed by the host, and a name already on the island', async ({ browser }) => {
    const host = await player(browser, { name: 'Host' });
    const twin = await player(browser, { name: 'Host' });
    const code = await createIsland(host.page);
    await twin.page.goto(`/#${code}`);
    await expect(twin.page.getByText("That name's already taken here. Try another.")).toBeVisible();
    await twin.page.getByRole('button', { name: 'Change name' }).click();
    await twin.page.getByLabel('Name', { exact: true }).fill('Twin');
    await twin.page.getByRole('button', { name: 'Done' }).click();
    await expect(twin.page.locator('#hud')).toBeVisible();
    await host.page.getByRole('button', { name: 'Menu' }).click();
    host.page.once('dialog', (d) => d.accept());
    await host.page.locator('#player-list li', { hasText: 'Twin' }).getByRole('button', { name: 'Ban' }).click();
    await expect(twin.page.getByText('The host removed you from this island.')).toBeVisible();
    await twin.page.reload();
    await expect(twin.page.getByText('The host removed you from this island.')).toBeVisible();
    await Promise.all([host.close(), twin.close()]);
  });

  test('a save file that is invalid or from an unknown version', async ({ browser }, info) => {
    const p = await player(browser);
    await p.page.goto('/');
    const junk = info.outputPath('junk.json');
    await writeFile(junk, 'this is not json');
    await p.page.locator('#load-file').setInputFiles(junk);
    await expect(p.page.getByText("This save file can't be loaded. It isn't a Sofa Lobby save file.")).toBeVisible();
    await p.page.getByRole('button', { name: 'Back to start' }).click();
    const future = info.outputPath('future.json');
    await writeFile(future, JSON.stringify({ game: 'sofa-lobby', version: 99, island: {} }));
    await p.page.locator('#load-file').setInputFiles(future);
    await expect(p.page.getByText("This save file can't be loaded. It comes from a newer version of the game (save version 99).")).toBeVisible();
    await p.close();
  });

  test('island saved, all plots taken, no open requests, way blocked, building on a plot', async ({ browser }, info) => {
    const p = await player(browser, { name: 'Solo' });
    const { page } = p;
    await createIsland(page, 'Full Isle');
    const path = info.outputPath('full.json');
    await savedFile(page, (save) => {
      save.island.plots.forEach((pl: any, i: number) => (pl.owner = { fp: String(i).repeat(64), name: `Owner${i}`, motto: '' }));
      save.island.progress = { flowers: 5, paths: 10, trees: 3, garden: 20, lanterns: 5, bridge: 3, pond: 8, home: 1, door: 1, cosy: 2, lights: 3, sofa: 1, dance: 1, visit: 1, roof: 1, tumble: 3, tidy: 1, fire: 1, 'fire-together': 1 };
    }, path);
    await page.locator('#load-file').setInputFiles(path);
    await expect(page.locator('#hud')).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Save the island' }).click();
    await expect(page.locator('#toast')).toHaveText('Island saved');
    await page.keyboard.press('Escape');
    // all the plots are taken: no home for one more player
    const plot = (await island(page)).plots[1];
    await page.evaluate(() => (window as any).__sofa.send({ type: 'claim', x: 0, y: 0 }));
    await expect(page.locator('#toast')).toHaveText('All the homes on this island are taken. The host can free one.');
    await walkNear(page, plot.x + 2, plot.y + 2);
    // building on someone's plot
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await tapTile(page, plot.x + 3, plot.y + 3);
    await expect(page.locator('#toast')).toHaveText("This is Owner1's plot. Ask them for building rights.");
    await page.getByRole('button', { name: 'Walk', exact: true }).click();
    // the notice board with nothing left to do
    await page.evaluate(() => {
      const is = (window as any).__sofa.S.island;
      const i = is.tiles.findIndex((t: { i?: string }) => t.i === 'board');
      return [i % is.w, Math.floor(i / is.w)];
    }).then(([x, y]) => tapTile(page, x, y));
    await expect(page.getByText('All requests are done.')).toBeVisible();
    await page.keyboard.press('Escape');
    // the way blocked: a tree's tile shows a crossed outline and the character stays put
    const tree = await page.evaluate(() => {
      const h = (window as any).__sofa;
      const is = h.S.island;
      const m = h.me();
      for (let r = 1; r < 12; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = m.x + dx, y = m.y + dy;
        const t = is.tiles[y * is.w + x];
        const front = [[1, 0], [0, 1], [1, 1]].every(([a, b]) => { const f = is.tiles[(y + b) * is.w + x + a]; return f && f.b.length <= t?.b.length && !f.i; });
        const s = h.tile(x, y);
        if (t?.i === 'tree' && front && s.x > 100 && s.x < innerWidth - 100 && s.y > 150 && s.y < innerHeight - 150) return [x, y];
      }
      return null;
    });
    if (tree) {
      const before = await page.evaluate(() => (window as any).__sofa.me());
      await tapTile(page, tree[0], tree[1]);
      await expect.poll(() => page.evaluate(() => (window as any).__sofa.S.crossed)).toMatchObject({ x: tree[0], y: tree[1] });
      expect(await page.evaluate(() => (window as any).__sofa.me())).toMatchObject({ x: before.x, y: before.y });
    }
    expect(p.errors).toEqual([]);
    await p.close();
  });
});
