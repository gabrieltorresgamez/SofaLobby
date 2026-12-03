import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  createIsland, island, joinIsland, me, nearTile, pickThing, player, players, say, settle, tapTile, tileAt, walkTo,
} from './helpers.ts';

const comparable = async (page: Page) => {
  const is = await island(page);
  return JSON.stringify({ tiles: is.tiles, plots: is.plots, progress: is.progress, unlocked: is.unlocked });
};

test.describe('version 1.0 sessions', () => {
  test('a host and two joiners, one on a touch phone: join, walk, chat, build, save, reload, load, same island', async ({ browser }) => {
    const host = await player(browser, { name: 'Hana' });
    const desk = await player(browser, { name: 'Dev' });
    const phone = await player(browser, { name: 'Pip', phone: true });
    const code = await createIsland(host.page, 'Release Isle');
    await joinIsland(desk.page, code);
    await joinIsland(phone.page, code);
    await expect.poll(() => players(host.page).then((l) => l.length)).toBe(3);

    // walk: mouse and touch
    const [hx, hy] = await nearTile(host.page);
    await walkTo(host.page, hx, hy);
    const [px, py] = await nearTile(phone.page, { maxDist: 3 });
    await walkTo(phone.page, px, py, 'touch');
    await expect.poll(async () => (await players(desk.page)).find((p) => p.name === 'Pip')).toMatchObject({ x: px, y: py });

    // chat: the phone types with its on-screen keyboard
    await phone.page.getByRole('button', { name: 'Chat', exact: true }).tap();
    await phone.page.getByLabel('Chat message').fill('hi from the sofa');
    await phone.page.getByRole('button', { name: 'Send' }).tap();
    await expect(host.page.locator('#log')).toContainText('Pip: hi from the sofa');
    await expect(desk.page.locator('#log')).toContainText('Pip: hi from the sofa');
    await phone.page.getByRole('button', { name: 'Close' }).tap();

    // build from all three
    await pickThing(host.page, 'Wood');
    const [ax, ay] = await nearTile(host.page);
    await tapTile(host.page, ax, ay);
    await pickThing(desk.page, 'Roof');
    const [bx, by] = await nearTile(desk.page, { avoid: [[ax, ay]] });
    await tapTile(desk.page, bx, by);
    await phone.page.getByRole('button', { name: 'Build', exact: true }).tap();
    await phone.page.locator('#slots').getByRole('button', { name: 'Path', exact: true }).tap();
    const [cx, cy] = await nearTile(phone.page, { avoid: [[ax, ay], [bx, by]], maxDist: 3 });
    await tapTile(phone.page, cx, cy, 'touch');
    for (const page of [host.page, desk.page, phone.page]) {
      await expect.poll(() => tileAt(page, ax, ay)).toEqual({ b: ['grass', 'wood'] });
      await expect.poll(() => tileAt(page, bx, by)).toEqual({ b: ['grass', 'roof'] });
      await expect.poll(() => tileAt(page, cx, cy)).toEqual({ b: ['grass', 'path'] });
    }
    await settle(host.page);

    // save, reload, load: the same island
    const before = await comparable(host.page);
    await host.page.getByRole('button', { name: 'Menu' }).click();
    const [dl] = await Promise.all([host.page.waitForEvent('download'), host.page.getByRole('button', { name: 'Save the island' }).click()]);
    const file = await dl.path();
    await host.page.reload();
    await expect(host.page.locator('#hud')).toBeVisible();
    expect(await comparable(host.page)).toBe(before);
    await host.page.getByRole('button', { name: 'Menu' }).click();
    await host.page.getByRole('button', { name: 'Leave the island' }).click();
    await host.page.locator('#load-file').setInputFiles(file);
    await expect(host.page.locator('#hud')).toBeVisible();
    expect(await comparable(host.page)).toBe(before);
    for (const p of [host, desk, phone]) {
      expect(p.errors).toEqual([]);
      expect(p.foreign).toEqual([]);
    }
    await Promise.all([host.close(), desk.close(), phone.close()]);
  });

  test('keyboard only: create, walk, build, remove, undo and chat', async ({ browser }) => {
    const p = await player(browser, { fresh: true });
    const { page } = p;
    const kb = page.keyboard;
    await page.goto('/');
    await expect(page.locator('#char-name')).toBeFocused();
    await kb.type('Kiki');
    await kb.press('Enter');
    const focusOn = async (id: string) => {
      for (let i = 0; i < 30 && (await page.evaluate(() => document.activeElement?.id)) !== id; i++) await kb.press('Tab');
      await expect(page.locator(`#${id}`)).toBeFocused();
    };
    await focusOn('island-name');
    await kb.type('Keys Isle');
    await kb.press('Enter');
    await page.waitForFunction(() => !!(window as any).__sofa?.me());
    await settle(page);
    await expect(page.locator('#game')).toBeFocused();

    // walk with WASD
    const free = async (dx: number, dy: number) => page.evaluate(([dx, dy]) => {
      const h = (window as any).__sofa;
      const m = h.me();
      const is = h.S.island;
      const t = is.tiles[(m.y + dy) * is.w + m.x + dx];
      const taken = h.players().some((q: { x: number; y: number }) => q.x === m.x + dx && q.y === m.y + dy);
      return !!t && t.b.length === 1 && (!t.i || t.i === 'flower') && !taken;
    }, [dx, dy]);
    const start = await me(page);
    const keys: [string, number, number][] = [['d', 1, 0], ['s', 0, 1], ['a', -1, 0], ['w', 0, -1]];
    const [k, dx, dy] = (await Promise.all(keys.map(async (e) => ((await free(e[1], e[2])) ? e : null)))).find(Boolean)!;
    await kb.press(k);
    await expect.poll(() => me(page)).toMatchObject({ x: start.x + dx, y: start.y + dy });
    await settle(page);

    // build: B, a number key, arrows move the tile cursor, Space places
    await kb.press('b');
    await expect(page.getByRole('button', { name: 'Build', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await kb.press('2');
    await expect(page.locator('#slots button[aria-pressed="true"]')).toHaveAttribute('aria-label', 'Path');
    const target = await page.evaluate(() => {
      const h = (window as any).__sofa;
      const is = h.S.island;
      const m = h.me();
      const taken = new Set(h.players().map((q: { x: number; y: number }) => `${q.x},${q.y}`));
      for (let r = 1; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = m.x + dx, y = m.y + dy;
        const t = is.tiles[y * is.w + x];
        const inPlot = is.plots.some((p: { x: number; y: number }) => x >= p.x && y >= p.y && x < p.x + 6 && y < p.y + 6);
        if (t && t.b.length === 1 && t.b[0] === 'grass' && !t.i && !inPlot && !taken.has(`${x},${y}`)) return [x, y];
      }
      return null;
    });
    const cursor = await page.evaluate(() => (window as any).__sofa.S.cursor as [number, number]);
    const [tx, ty] = target!;
    for (let i = 0; i < Math.abs(tx - cursor[0]); i++) await kb.press(tx > cursor[0] ? 'ArrowRight' : 'ArrowLeft');
    for (let i = 0; i < Math.abs(ty - cursor[1]); i++) await kb.press(ty > cursor[1] ? 'ArrowDown' : 'ArrowUp');
    expect(await page.evaluate(() => (window as any).__sofa.S.cursor)).toEqual([tx, ty]);
    await kb.press('Space');
    await expect.poll(() => tileAt(page, tx, ty)).toEqual({ b: ['grass', 'path'] });
    // the path lies in the grass: nothing goes on it until it is taken up
    await kb.press('Space');
    await expect(page.locator('#toast')).toHaveText('That lies flat in the ground. Take it up first, then build there.');
    expect(await tileAt(page, tx, ty)).toEqual({ b: ['grass', 'path'] });
    await kb.press('Delete');
    await expect.poll(() => tileAt(page, tx, ty)).toEqual({ b: ['grass'] });
    await kb.press('Control+z');
    await expect.poll(() => tileAt(page, tx, ty)).toEqual({ b: ['grass', 'path'] });
    await kb.press('Meta+z');
    await expect.poll(() => tileAt(page, tx, ty)).toEqual({ b: ['grass'] });

    // chat: Enter opens it, shortcuts are off while typing, Escape leaves it
    await kb.press('Enter');
    await expect(page.getByLabel('Chat message')).toBeFocused();
    await kb.type('bwasd keys typed here');
    await kb.press('Enter');
    await expect(page.locator('#log')).toContainText('Kiki: bwasd keys typed here');
    await expect(page.getByRole('button', { name: 'Build', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await kb.press('Escape');
    await expect(page.locator('#game')).toBeFocused();
    await expect(page.locator('#chat')).toBeHidden();

    // the menu by keyboard, with the double focus ring
    await focusOn('menu-btn');
    const ring = await page.locator('#menu-btn').evaluate((e) => getComputedStyle(e).outlineColor + ' ' + getComputedStyle(e).boxShadow);
    expect(ring).toContain('rgb(255, 255, 255)');
    expect(ring).toContain('rgb(42, 42, 51)');
    await kb.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    await kb.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
    expect(p.errors).toEqual([]);
    await p.close();
  });

  test('confidentiality: no chat, names or addresses in the server log or save file, no outside requests, whispers reach only their receiver', async ({ browser }) => {
    const a = await player(browser, { name: 'Quill' });
    const b = await player(browser, { name: 'Wren' });
    const c = await player(browser, { name: 'Yarrow' });
    const code = await createIsland(a.page, 'Private Isle');
    await joinIsland(b.page, code);
    await joinIsland(c.page, code);
    const secret = 'the secret is under the sofa';
    await say(a.page, secret, 'Shout');
    await expect(c.page.locator('#log')).toContainText(secret);
    const cId = (await me(c.page)).id;
    await a.page.evaluate(([to, text]) => (window as any).__sofa.send({ type: 'chat', mode: 'whisper', to, text }), [cId, 'whisper for Yarrow only']);
    await expect(c.page.locator('#log')).toContainText('Quill whispers: whisper for Yarrow only');
    await b.page.waitForTimeout(500);
    expect(await b.page.locator('#log').textContent()).not.toContain('whisper for Yarrow only');
    // the whisper never even reached the third device
    const bSeen = await b.page.evaluate(() => (window as any).__sofa.S.players.get([...(window as any).__sofa.S.players.keys()].find((k: string) => (window as any).__sofa.S.players.get(k).v.name === 'Quill')).bubbles.map((x: { text: string }) => x.text));
    expect(bSeen).not.toContain('whisper for Yarrow only');

    await a.page.getByRole('button', { name: 'Menu' }).click();
    const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.getByRole('button', { name: 'Save the island' }).click()]);
    const save = await readFile(await dl.path(), 'utf8');
    expect(save).not.toContain(secret);
    expect(save).not.toContain('whisper');
    for (const p of [a, b, c]) expect(p.foreign).toEqual([]);
    // the page itself loads only from this server
    const csp = (await a.page.request.get('/')).headers()['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    await Promise.all([a.close(), b.close(), c.close()]);

    const log = await readFile('tests/.tmp/server.log', 'utf8');
    expect(log).toContain('island created');
    for (const s of [secret, 'whisper for Yarrow', 'Quill', 'Wren', 'Yarrow', 'Private Isle', '127.0.0.1', '::1', 'localhost:']) {
      expect(log, s).not.toContain(s);
    }
    // only events: every line is a time and a known event
    for (const line of log.trim().split('\n')) expect(line).toMatch(/^\S+ (server started on port \d+|island created|island dropped|message rejected \([a-z ]+\))$/);
  });
});
