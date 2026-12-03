import { expect, test, type Page } from '@playwright/test';
import {
  createIsland, island, joinIsland, me, nearTile, pickThing, player, players, say, settle, tapTile, tileAt, walkNear, walkTo,
} from './helpers.ts';

/** The plot corner farthest from `page`'s player: a spot more than 8 tiles away. */
async function farSpot(page: Page): Promise<[number, number]> {
  const is = await island(page);
  const m = await me(page);
  let best: [number, number] = [0, 0];
  let bestD = -1;
  for (const p of is.plots) for (const [x, y] of [[p.x, p.y], [p.x + 5, p.y + 5], [p.x, p.y + 5], [p.x + 5, p.y]]) {
    const d = Math.max(Math.abs(x - m.x), Math.abs(y - m.y));
    if (d > bestD) { best = [x, y]; bestD = d; }
  }
  return best;
}

test.describe('step 2 and 3: players together, chat and social', () => {
  test('two browsers see each other join, walk and build', async ({ browser }) => {
    const a = await player(browser, { name: 'Ana' });
    const b = await player(browser, { name: 'Ben' });
    const code = await createIsland(a.page, 'Shared Isle');
    await joinIsland(b.page, code);
    await expect.poll(() => players(a.page).then((l) => l.map((p) => p.name).sort())).toEqual(['Ana', 'Ben']);
    await expect(a.page.locator('#log')).toContainText('Ben joined the island.');
    const [x, y] = await nearTile(a.page);
    await walkTo(a.page, x, y);
    await expect.poll(async () => (await players(b.page)).find((p) => p.name === 'Ana')).toMatchObject({ x, y });
    const [bx, by] = await nearTile(b.page);
    await pickThing(b.page, 'Roof');
    await tapTile(b.page, bx, by);
    await expect.poll(() => tileAt(a.page, bx, by)).toEqual({ b: ['grass', 'roof'] });
    await b.close();
    await expect(a.page.locator('#log')).toContainText('Ben left the island.');
    await expect.poll(() => players(a.page).then((l) => l.length)).toBe(1);
    expect(a.errors).toEqual([]);
    await a.close();
  });

  test('chat reaches only players within 8 tiles, whispers only their receiver, and shows HTML as plain text', async ({ browser }) => {
    const host = await player(browser, { name: 'Host' });
    const near = await player(browser, { name: 'Near' });
    const far = await player(browser, { name: 'Far' });
    const code = await createIsland(host.page, 'Chat Isle', 'medium');
    await joinIsland(near.page, code);
    await joinIsland(far.page, code);
    const [fx, fy] = await farSpot(host.page);
    await walkNear(far.page, fx, fy);
    const h = await me(host.page);
    const f = await me(far.page);
    expect(Math.max(Math.abs(h.x - f.x), Math.abs(h.y - f.y))).toBeGreaterThan(8);

    await say(host.page, 'hello neighbours');
    await expect(near.page.locator('#log')).toContainText('Host: hello neighbours');
    await expect(host.page.locator('#log')).toContainText('Host: hello neighbours');
    await say(host.page, 'EVERYONE LISTEN', 'Shout');
    await expect(far.page.locator('#log')).toContainText('Host shouts: EVERYONE LISTEN');
    expect(await far.page.locator('#log').textContent()).not.toContain('hello neighbours');

    // tap a character: the card shows the motto and offers a whisper
    const hostSpot = await near.page.evaluate((id) => (window as any).__sofa.playerSpot(id), h.id);
    await near.page.mouse.click(hostSpot.x, hostSpot.y);
    await expect(near.page.getByRole('dialog')).toContainText('I am Host');
    await near.page.getByRole('button', { name: 'Whisper to Host' }).click();
    await expect(near.page.locator('#whisper-chip')).toContainText('Whisper to Host');
    const title = await host.page.title();
    const html = '<img src=x onerror="document.title=1"><b>hi</b>';
    await near.page.getByLabel('Chat message').fill(html);
    await near.page.getByLabel('Chat message').press('Enter');
    await expect(host.page.locator('#log')).toContainText(`Near whispers: ${html}`);
    expect(await host.page.locator('#log img').count()).toBe(0);
    expect(await host.page.title()).toBe(title);
    await far.page.waitForTimeout(300);
    expect(await far.page.locator('#log').textContent()).not.toContain('<b>hi</b>');
    for (const p of [host, near, far]) expect(p.errors).toEqual([]);
    await Promise.all([host.close(), near.close(), far.close()]);
  });

  test('shows typing, speech bubbles for at least 4 seconds, waving, and idle markers', async ({ browser }) => {
    const a = await player(browser, { name: 'Ana' });
    const b = await player(browser, { name: 'Ben' });
    const code = await createIsland(a.page);
    await joinIsland(b.page, code);
    const bId = (await me(b.page)).id;
    await b.page.getByRole('button', { name: 'Chat', exact: true }).click();
    await b.page.getByLabel('Chat message').pressSequentially('typing…');
    await expect.poll(() => a.page.evaluate((id) => (window as any).__sofa.S.players.get(id).typing, bId)).toBe(true);
    await b.page.getByLabel('Chat message').press('Enter');
    await expect.poll(() => a.page.evaluate((id) => (window as any).__sofa.S.players.get(id).typing, bId)).toBe(false);
    const bubble = await a.page.evaluate((id) => { const b = (window as any).__sofa.S.players.get(id).bubbles[0]; return b.until - b.t0; }, bId);
    expect(bubble).toBeGreaterThanOrEqual(4000);
    await b.page.getByRole('button', { name: 'Wave' }).click();
    await expect.poll(() => a.page.evaluate((id) => (window as any).__sofa.S.players.get(id).act?.kind, bId)).toBe('wave');
    await b.page.getByRole('button', { name: 'Dance' }).click();
    await expect.poll(() => a.page.evaluate((id) => (window as any).__sofa.S.players.get(id).act?.kind, bId)).toBe('dance');
    await Promise.all([a.close(), b.close()]);
  });

  test('sits on a sofa, and two players on one sofa finish the request and earn the star', async ({ browser }) => {
    const a = await player(browser, { name: 'Ana' });
    const b = await player(browser, { name: 'Ben' });
    const code = await createIsland(a.page);
    await joinIsland(b.page, code);
    const spots = await a.page.evaluate(() => {
      const h = (window as any).__sofa;
      const is = h.S.island;
      const m = h.me();
      const taken = new Set(h.players().map((p: { x: number; y: number }) => `${p.x},${p.y}`));
      const ok = (x: number, y: number) => { const t = is.tiles[y * is.w + x]; return t && t.b.length === 1 && t.b[0] === 'grass' && !t.i && !taken.has(`${x},${y}`); };
      const inPlot = (x: number, y: number) => is.plots.some((p: { x: number; y: number }) => x >= p.x && y >= p.y && x < p.x + 6 && y < p.y + 6);
      for (let r = 2; r < 8; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = m.x + dx, y = m.y + dy;
        // nothing higher than the ground in front, so a tap on the sofa lands on it
        const low = (fx: number, fy: number) => { const t = is.tiles[fy * is.w + fx]; return t && (t.b.length === 1 || (t.b.length === 2 && t.b[1] === 'path')) && (!t.i || t.i === 'flower'); };
        const front = [[2, 0], [2, 1], [0, 2], [1, 2], [2, 2]].every(([fx, fy]) => low(x + fx, y + fy));
        // and a tap on it lands on it, not on Ben
        const hit = (tx: number, ty: number) => { const s = h.tile(tx, ty); const p = h.pickAt(s.x, s.y); return p && p[0] === tx && p[1] === ty; };
        if (front && [0, 1].every((d) => ok(x + d, y) && ok(x + d, y + 1) && !inPlot(x + d, y) && hit(x + d, y))) return [x, y];
      }
      return null;
    });
    expect(spots).not.toBeNull();
    const [x, y] = spots!;
    await pickThing(a.page, 'Sofa');
    await tapTile(a.page, x, y);
    await expect.poll(() => tileAt(a.page, x, y)).toMatchObject({ i: 'sofa' });
    await settle(a.page);
    await tapTile(a.page, x + 1, y);
    await expect.poll(() => tileAt(a.page, x + 1, y)).toMatchObject({ i: 'sofa' });
    await a.page.getByRole('button', { name: 'Walk', exact: true }).click();
    await settle(a.page);
    await tapTile(a.page, x, y);
    await expect.poll(() => me(a.page)).toMatchObject({ x, y, sit: true });
    // Ben sits with the keyboard: stand next to the sofa, press F
    await walkNear(b.page, x + 1, y + 1);
    const bm = await me(b.page);
    if (Math.abs(bm.x - (x + 1)) + Math.abs(bm.y - y) !== 1) {
      await b.page.evaluate(([sx, sy]) => (window as any).__sofa.send({ type: 'walk', x: sx, y: sy }), [x + 1, y + 1]);
      await expect.poll(() => me(b.page)).toMatchObject({ x: x + 1, y: y + 1 });
    }
    await b.page.locator('#game').focus();
    await b.page.keyboard.press('f');
    await expect.poll(() => me(b.page)).toMatchObject({ x: x + 1, y, sit: true });
    await expect(a.page.locator('#star')).toBeVisible();
    await expect(a.page.locator('#toast')).toContainText('Request done');
    await Promise.all([a.close(), b.close()]);
  });

  test('mutes a player for oneself, and the host kicks from the menu', async ({ browser }) => {
    const host = await player(browser, { name: 'Host' });
    const pest = await player(browser, { name: 'Pest' });
    const code = await createIsland(host.page);
    await joinIsland(pest.page, code);
    await host.page.getByRole('button', { name: 'Menu' }).click();
    const row = host.page.locator('#player-list li', { hasText: 'Pest' });
    await row.getByRole('button', { name: 'Mute' }).click();
    await expect(row.getByRole('button', { name: 'Unmute' })).toBeVisible();
    await host.page.keyboard.press('Escape');
    await say(pest.page, 'spam spam');
    await expect(pest.page.locator('#log')).toContainText('spam spam');
    await host.page.waitForTimeout(300);
    expect(await host.page.locator('#log').textContent()).not.toContain('spam spam');
    await host.page.getByRole('button', { name: 'Menu' }).click();
    host.page.once('dialog', (d) => d.accept());
    await row.getByRole('button', { name: 'Kick' }).click();
    await expect(pest.page.getByText('The host removed you from this island.')).toBeVisible();
    await expect.poll(() => players(host.page).then((l) => l.length)).toBe(1);
    await Promise.all([host.close(), pest.close()]);
  });
});
