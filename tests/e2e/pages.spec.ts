import { expect, test } from '@playwright/test';
import { BASE } from './helpers.ts';

test('link previews, search tags and the privacy notice, all from this server', async ({ page, request }) => {
  const elsewhere: string[] = [];
  const errors: string[] = [];
  page.context().on('request', (r) => !r.url().startsWith(BASE) && elsewhere.push(r.url()));
  page.context().on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(BASE);

  // the server fills in PUBLIC_URL, because previews need absolute addresses
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', `${BASE}/preview.png`);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${BASE}/`);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/`);
  expect(await page.locator('meta[name="description"]').getAttribute('content')).toMatch(/island with friends/);
  const img = await request.get(`${BASE}/preview.png`);
  expect(img.headers()['content-type']).toBe('image/png');
  // the first screen says what the game is
  await expect(page.locator('#character .intro')).toContainText('Sofa Lobby is a little island');

  // the notice opens in a new tab, so nobody leaves an island by accident
  const [notice] = await Promise.all([page.context().waitForEvent('page'), page.locator('#character').getByRole('link', { name: 'Privacy notice' }).click()]);
  await expect(notice).toHaveURL(`${BASE}/privacy/`);
  await expect(notice.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await expect(notice.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/privacy/`);
  // its stylesheet loads under the strict content security policy
  expect(await notice.locator('main').evaluate((m) => getComputedStyle(m).borderTopWidth)).toBe('2px');
  // and the address without the slash works too
  expect((await request.get(`${BASE}/privacy`)).status()).toBe(200);

  expect(elsewhere.filter((u) => !u.startsWith('data:'))).toEqual([]);
  expect(errors).toEqual([]);
});
