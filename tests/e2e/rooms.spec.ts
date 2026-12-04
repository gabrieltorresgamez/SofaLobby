import { expect, test, type Page } from '@playwright/test';
import { createIsland, island, joinIsland, me, pickThing, player, say, settle, tidyPatch, tileAt } from './helpers.ts';

const send = (page: Page, m: object) => page.evaluate((m) => (window as any).__sofa.send(m), m);
const room = (page: Page) => page.evaluate(() => (window as any).__sofa.room() as number);

/** Taps a tile `lift` blocks above its top, `left` tile-widths left of its centre: the visible part of a door or a gap in a wall. */
async function tapAt(page: Page, x: number, y: number, o: { lift?: number; left?: number; touch?: boolean } = {}) {
  const p = await page.evaluate(([x, y, lift, left]) => {
    const h = (window as any).__sofa;
    const s = h.tile(x, y);
    return { x: s.x - left * h.R.tw, y: s.y - lift * h.R.tw * 0.3 };
  }, [x, y, o.lift ?? 0, o.left ?? 0]);
  if (o.touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

async function walkTo(page: Page, x: number, y: number) {
  await send(page, { type: 'walk', x, y });
  await expect.poll(async () => { const m = await me(page); return [m.x, m.y]; }).toEqual([x, y]);
  await settle(page);
}

test('a house door leads to its owner\'s room: doorbell, privacy, lock, sending out and the way out', async ({ browser }) => {
  const ana = await player(browser, { name: 'Ana' });
  const ben = await player(browser, { name: 'Ben', phone: true });
  const cleo = await player(browser, { name: 'Cleo' });
  const code = await createIsland(ana.page, 'Room Isle');
  await joinIsland(ben.page, code);
  await joinIsland(cleo.page, code);

  // Ana makes a home on the first flat patch and builds a wall two wood blocks high with a gap
  await tidyPatch(ana.page, 0);
  const plot = (await island(ana.page)).plots[0];
  const door: [number, number] = [plot.x + 2, plot.y + 3];
  await send(ana.page, { type: 'claim', x: plot.x, y: plot.y });
  for (const dx of [-1, 1]) for (let i = 0; i < 2; i++) await send(ana.page, { type: 'place', x: door[0] + dx, y: door[1], thing: 'wood' });
  await expect.poll(() => tileAt(ana.page, door[0] + 1, door[1])).toEqual({ b: ['grass', 'wood', 'wood'] });

  // a door goes only in a wall; the gap's left half is the part not hidden behind the wall in front. The first tap is on a
  // tile whose tiles in front are on the tidied patch, so no higher ground or flower from the wild covers it
  await walkTo(ana.page, door[0], door[1] + 2);
  await pickThing(ana.page, 'Door');
  await tapAt(ana.page, door[0] - 1, door[1] + 1);
  await expect(ana.page.locator('#toast')).toHaveText('A door goes in a wall: put wood, stone or room wall blocks on both sides of it first.');
  await tapAt(ana.page, door[0], door[1], { left: 0.15 });
  await expect.poll(() => tileAt(ana.page, ...door)).toEqual({ b: ['grass'], i: 'door' });

  // the owner taps the door: walks up to it and goes in
  await ana.page.getByRole('button', { name: 'Walk', exact: true }).click();
  await tapAt(ana.page, ...door, { lift: 1, left: 0.12 });
  await expect.poll(() => room(ana.page)).toBe(0);
  await expect(ana.page.locator('#island-name-label')).toHaveText("Ana's room");
  expect(await ana.page.evaluate(() => (window as any).__sofa.R.motions)).toContain('room-fade');

  // Ben, on a phone, taps the door and rings; Ana lets him in
  await walkTo(ben.page, door[0], door[1] + 2);
  await tapAt(ben.page, ...door, { lift: 1, left: 0.12, touch: true });
  await expect(ben.page.locator('#toast')).toHaveText('You rang the doorbell. Wait for someone to open.');
  await expect(ana.page.locator('#log')).toContainText('Ben rang the doorbell.');
  await ana.page.getByRole('button', { name: 'Let Ben in' }).click();
  await expect.poll(() => room(ben.page)).toBe(0);
  await expect(ben.page.locator('#island-name-label')).toHaveText("Ana's room");
  await expect(ana.page.getByRole('button', { name: 'Let Ben in' })).toBeHidden();

  // what is said in the room stays in the room, even for Cleo right outside the door; shouts come in
  await walkTo(cleo.page, door[0] - 1, door[1] + 1); // beside the door, not in front of it on screen
  await say(ana.page, 'only in here');
  await expect(ben.page.locator('#log')).toContainText('Ana: only in here');
  await say(cleo.page, 'Dinner time!', 'Shout');
  await expect(ana.page.locator('#log')).toContainText('Cleo shouts: Dinner time!');
  expect(await cleo.page.locator('#log').textContent()).not.toContain('only in here');
  // the room's contents reach only the browsers of the players inside, and Cleo does not know where they stand
  expect((await island(ben.page)).plots[0].room.tiles).toHaveLength(64);
  expect((await island(cleo.page)).plots[0].room.tiles).toEqual([]);
  expect(await cleo.page.evaluate(() => (window as any).__sofa.players())).toContainEqual(expect.objectContaining({ name: 'Ana', x: 0, y: 0 }));
  await ana.page.getByRole('button', { name: 'Close' }).click();

  // Ana locks the door and sends Ben out, from the menu
  await ana.page.getByRole('button', { name: 'Menu' }).click();
  await ana.page.locator('#door-modes').getByText('Locked').click();
  await expect.poll(async () => (await island(ana.page)).plots[0]).toMatchObject({ room: { door: 'locked' } });
  await ana.page.locator('#player-list li', { hasText: 'Ben' }).getByRole('button', { name: 'Send out' }).click();
  await expect.poll(() => room(ben.page)).toBe(-1);
  await expect(ben.page.locator('#toast')).toHaveText('The owner asked you to leave the room.');
  await ana.page.keyboard.press('Escape');
  await settle(ben.page);
  await tapAt(ben.page, ...door, { lift: 1, left: 0.12, touch: true });
  await expect(ben.page.locator('#toast')).toHaveText('The door is locked.');

  // the way out, by keyboard: F next to it
  await ana.page.locator('#game').focus();
  await ana.page.keyboard.press('f');
  await expect.poll(() => room(ana.page)).toBe(-1);
  await expect(ana.page.locator('#island-name-label')).toHaveText('Room Isle');

  for (const p of [ana, ben, cleo]) expect(p.errors).toEqual([]);
  await Promise.all([ana.close(), ben.close(), cleo.close()]);
});
