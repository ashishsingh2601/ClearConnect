import { devices, expect, test, type Page } from '@playwright/test';
import { connectPair, expectRemoteVideoPlaying, joinAs, newUser, remoteVideo } from './helpers';

test('connects two browsers and shows names', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    await connectPair(A.page, B.page);
    await expect(A.page.getByText('Ben', { exact: true })).toBeVisible();
    await expect(B.page.getByText('Ann', { exact: true })).toBeVisible();
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});

test('hang-up propagates to the other side', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    await connectPair(A.page, B.page);
    await B.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(B.page.getByRole('heading', { name: 'Call ended' })).toBeVisible();
    await expect(A.page.getByText('Ben left')).toBeVisible();
    await expect(A.page.getByText('Waiting for someone to join')).toBeVisible();
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});

test('a third person gets the room-full message', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    const C = await newUser(browser);
    users.push(C);
    const url = await connectPair(A.page, B.page);
    await joinAs(C.page, url, 'Cat');
    await expect(C.page.getByText('This call already has two people.')).toBeVisible();
    // The existing call is undisturbed.
    await expectRemoteVideoPlaying(A.page);
    await expectRemoteVideoPlaying(B.page);
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});

test('reconnect keeps the seat after the socket drops', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    // Watch A for the room-full message for the whole test, not just at the end.
    await A.context.addInitScript(() => {
      const w = window as unknown as { __sawFull: boolean };
      w.__sawFull = false;
      const check = () => {
        if (document.body?.innerText.includes('This call already has two people.')) {
          w.__sawFull = true;
        }
      };
      new MutationObserver(check).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await connectPair(A.page, B.page);

    // Stream ids are inherited from the sender, so tag the old MediaStream objects instead.
    const tagStream = async (page: Page) =>
      expect(
        await remoteVideo(page).evaluate((el) => {
          const stream = (el as HTMLVideoElement).srcObject as
            (MediaStream & { old?: boolean }) | null;
          if (stream) stream.old = true;
          return stream !== null;
        }),
      ).toBe(true);
    await tagStream(A.page);
    await tagStream(B.page);

    await A.page.evaluate(() => window.__ccDebug!.dropSocket());

    // Rejoin evicts A's old seat and renegotiates: both sides end up with a NEW stream object.
    const hasFreshStream = (page: Page) =>
      remoteVideo(page).evaluate((el) => {
        const stream = (el as HTMLVideoElement).srcObject as
          (MediaStream & { old?: boolean }) | null;
        return stream !== null && !stream.old;
      });
    await expect.poll(() => hasFreshStream(A.page), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => hasFreshStream(B.page), { timeout: 20_000 }).toBe(true);
    await expectRemoteVideoPlaying(A.page);
    await expectRemoteVideoPlaying(B.page);
    await expect(A.page.getByText('Ben', { exact: true })).toBeVisible();

    const sawFull = await A.page.evaluate(
      () => (window as unknown as { __sawFull: boolean }).__sawFull,
    );
    expect(sawFull).toBe(false);
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});

test('deep link on a mobile viewport keeps Join on screen', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const M = await newUser(browser, { ...devices['Pixel 7'] });
    users.push(M);
    await A.page.goto('/');
    await A.page.getByRole('button', { name: 'Start a call' }).click();
    await A.page.waitForURL(/\/r\/[a-z0-9-]+$/);
    const path = new URL(A.page.url()).pathname;

    await M.page.goto(path);
    await expect(M.page.getByRole('heading', { name: 'Ready to join?' })).toBeVisible();
    const join = M.page.getByRole('button', { name: 'Join', exact: true });
    await expect(join).toBeVisible();
    const box = await join.boundingBox();
    const viewport = M.page.viewportSize()!;
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});
