import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

declare global {
  interface Window {
    __ccDebug?: { dropSocket(): void; openDuplicateSession(): Promise<boolean> };
  }
}

export async function newUser(
  browser: Browser,
  options: Parameters<Browser['newContext']>[0] = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    permissions: ['camera', 'microphone'],
    ...options,
  });
  const page = await context.newPage();
  return { context, page };
}

/** The remote <video>: every video in the call view except the self-view. */
export function remoteVideo(page: Page) {
  return page.locator('video:not([aria-label="Your camera"])');
}

export async function fillPreJoin(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Turn on camera & mic' }).click();
  await page.getByLabel('Your name').fill(name);
}

/** Open `url`, turn on media, enter the name and join. */
export async function joinAs(page: Page, url: string, name: string): Promise<void> {
  await page.goto(url);
  await fillPreJoin(page, name);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
}

export async function expectRemoteVideoPlaying(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        remoteVideo(page).evaluate((el) => {
          const v = el as HTMLVideoElement;
          return v.readyState >= 2 && v.videoWidth > 0 && !v.paused;
        }),
      { timeout: 20_000, message: 'remote video should be playing' },
    )
    .toBe(true);
}

/** A starts a call from home, B opens the link; both end up connected. */
export async function connectPair(a: Page, b: Page): Promise<string> {
  await a.goto('/');
  await a.getByRole('button', { name: 'Start a call' }).click();
  await a.waitForURL(/\/r\/[a-z0-9-]+$/);
  const url = a.url();
  await fillPreJoin(a, 'Ann');
  await a.getByRole('button', { name: 'Join', exact: true }).click();
  await joinAs(b, url, 'Ben');
  await expectRemoteVideoPlaying(a);
  await expectRemoteVideoPlaying(b);
  return url;
}
