import { expect, test, type Page } from '@playwright/test';

// Runs against the production build served by `vite preview` (the dev server has no SW).
const PREVIEW = 'http://localhost:5198';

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
  await page.goto(`${PREVIEW}/`);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await request.get(new URL(href!, `${PREVIEW}/`).toString());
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
  await page.goto(`${PREVIEW}/`);
  await waitForController(page);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
    `${PREVIEW}/sw.js`,
  );
});

test('offline: reload of / shows the app shell', async ({ page, context }) => {
  await page.goto(`${PREVIEW}/`);
  await waitForController(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'ClearConnect' })).toBeVisible();
});

test('offline: /r/abc-defg-hjk renders the app shell, not a browser error', async ({
  page,
  context,
}) => {
  await page.goto(`${PREVIEW}/`);
  await waitForController(page);
  await context.setOffline(true);
  await page.goto(`${PREVIEW}/r/abc-defg-hjk`);
  // The React app rendered the room route (any h1 that isn't the 404 page), served from the SW.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
  await expect(page).toHaveTitle('ClearConnect');
});
