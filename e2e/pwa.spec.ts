import { expect, test, type Page } from '@playwright/test';
import { connectPair, expectRemoteVideoPlaying, newUser } from './helpers';

// Runs against the production build served by `vite preview` (the dev server has no SW).
const PREVIEW = 'http://localhost:5198';
test.use({ baseURL: PREVIEW });

async function waitForController(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

test('manifest link resolves with the exact name/display/start_url/theme_color', async ({
  page,
  request,
}) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.ok()).toBe(true);
  const manifest = await res.json();
  expect(manifest).toMatchObject({
    name: 'ClearConnect',
    short_name: 'ClearConnect',
    display: 'standalone',
    start_url: '/',
    scope: '/',
    id: '/',
    theme_color: '#0b0d12',
    background_color: '#0b0d12',
  });
});

test('service worker controls the page after one reload', async ({ page }) => {
  await page.goto('/');
  await waitForController(page);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
    `${PREVIEW}/sw.js`,
  );
});

test('Chrome reports no installability errors', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Page.getInstallabilityErrors is Chromium-only');
  await page.goto('/');
  await waitForController(page);
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors).toEqual([]);
});

test('offline: reload of / shows the app shell', async ({ page, context }) => {
  await page.goto('/');
  await waitForController(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'ClearConnect' })).toBeVisible();
});

test('offline: deep link /r/<id> from an SW-controlled page shows the offline message', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await waitForController(page);
  await context.setOffline(true);
  await page.goto('/r/abc-defg-hjk');
  await expect(page.getByText("You're offline. Calls need an internet connection.")).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
  await expect(page).toHaveTitle('ClearConnect');
});

test('call connects with the SW active and survives a short offline blip', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser, { baseURL: PREVIEW });
    users.push(A);
    const B = await newUser(browser, { baseURL: PREVIEW });
    users.push(B);
    for (const u of users) {
      await u.page.goto('/');
      await waitForController(u.page);
    }

    await connectPair(A.page, B.page);
    for (const u of users) {
      expect(await u.page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    }

    const banner = B.page.getByText("You're offline — trying to reconnect…");
    await B.context.setOffline(true);
    await expect(banner).toBeVisible();
    await B.page.waitForTimeout(2_000);
    await B.context.setOffline(false);
    await expect(banner).toBeHidden();

    // The call screen stayed: never replaced by CallEnded.
    for (const u of users) {
      await expect(u.page.getByRole('heading', { name: 'Call ended' })).toHaveCount(0);
      await expect(u.page.getByRole('button', { name: 'Rejoin' })).toHaveCount(0);
      await expect(u.page.getByRole('button', { name: 'Hang up' })).toBeVisible();
    }
    await expectRemoteVideoPlaying(A.page);
    await expectRemoteVideoPlaying(B.page);
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});
