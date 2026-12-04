import { expect, test } from '@playwright/test';
import { createIsland, joinIsland, player, say } from './helpers.ts';

const night = (p: import('@playwright/test').Page) => p.evaluate(() => (window as any).__sofa.R.night as boolean);
/** The colour of the backdrop in the canvas corner, which is open water. */
const corner = (p: import('@playwright/test').Page) => p.evaluate(() => [...(document.getElementById('game') as HTMLCanvasElement).getContext('2d')!.getImageData(2, 2, 1, 1).data].slice(0, 3));

test('night follows each player\'s own clock: the same island is dark for one and light for the other', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  const b = await player(browser, { name: 'Ben' });
  await a.page.clock.setFixedTime(new Date('2026-12-03T22:30:00'));
  await b.page.clock.setFixedTime(new Date('2026-12-03T12:00:00'));
  const code = await createIsland(a.page);
  await joinIsland(b.page, code);
  expect(await night(a.page)).toBe(true);
  expect(await night(b.page)).toBe(false);
  // water at night: red 78%, green 82%, blue as by day (#4a9fd8 → #3a82d8)
  await expect.poll(() => corner(a.page)).toEqual([0x3a, 0x82, 0xd8]);
  await expect.poll(() => corner(b.page)).toEqual([0x4a, 0x9f, 0xd8]);
  // and the sun: the trees throw shadows for the one at noon, and none for the one at night
  const shadows = (p: import('@playwright/test').Page) => p.evaluate(() => {
    const R = (window as any).__sofa.R;
    return !!R.sun && [...(R.shadows?.memo.values() ?? [])].some((s: unknown[]) => s.length > 0);
  });
  await expect.poll(() => shadows(b.page)).toBe(true);
  expect(await shadows(a.page)).toBe(false);
  // the lantern can be built by anyone, and it lights up only at night
  await a.page.getByRole('button', { name: 'Build', exact: true }).click();
  await a.page.getByRole('button', { name: 'More' }).click();
  await expect(a.page.locator('#drawer-grid').getByRole('button', { name: 'Lantern', exact: true })).toBeVisible();
  for (const p of [a, b]) {
    expect(p.errors).toEqual([]);
    expect(p.foreign).toEqual([]);
  }
  await Promise.all([a.close(), b.close()]);
});

test('sound: a chime when someone joins and blips for chat; the menu switches turn them off and are remembered', async ({ browser }) => {
  const a = await player(browser, { name: 'Ana' });
  const code = await createIsland(a.page); // the click on Create counts as touching the page: sound may start
  const played = () => a.page.evaluate(() => [...(window as any).__sofa.sound.played] as string[]);
  await expect.poll(played).toContain('music');
  // the music by the player's own clock: one of two lounge pieces by day, a slow one at night
  const song = () => a.page.evaluate(() => (window as any).__sofa.sound.song as string);
  await a.page.clock.setFixedTime(new Date(2026, 11, 3, 12));
  await expect.poll(song).toMatch(/^(lounge|sunny)$/);
  await a.page.clock.setFixedTime(new Date(2026, 11, 3, 23));
  await expect.poll(song, { timeout: 8000 }).toBe('night');
  const b = await player(browser, { name: 'Ben' });
  await joinIsland(b.page, code);
  await expect.poll(played).toContain('join');
  await say(b.page, 'hello there');
  await expect.poll(played).toContain('say');
  // own lines make no sound
  await say(a.page, 'hi Ben');
  await expect(a.page.locator('#log')).toContainText('hi Ben');
  expect((await played()).filter((s) => s === 'say')).toHaveLength(1);

  await a.page.locator('#chat').press('Escape').catch(() => {});
  await a.page.getByRole('button', { name: 'Menu' }).click();
  await a.page.getByLabel('Sound effects').uncheck();
  await a.page.getByLabel('Music').uncheck();
  await a.page.locator('#menu [data-close]').click();
  await say(b.page, 'are you there?');
  await expect(a.page.locator('#log')).toContainText('are you there?');
  expect((await played()).filter((s) => s === 'say')).toHaveLength(1);

  await a.page.reload();
  expect(await a.page.evaluate(() => localStorage.getItem('sofa.sound'))).toBe('{"effects":false,"music":false}');
  await expect(a.page.getByLabel('Sound effects')).not.toBeChecked();
  await expect(a.page.getByLabel('Music')).not.toBeChecked();
  for (const p of [a, b]) expect(p.foreign).toEqual([]);
  await Promise.all([a.close(), b.close()]);
});
