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

test('a duplicate session takes the seat; the old tab stops, "Use it here" takes it back', async ({
  browser,
}) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    await connectPair(A.page, B.page);
    const tagStream = (page: Page) =>
      remoteVideo(page).evaluate((el) => {
        const stream = (el as HTMLVideoElement).srcObject as
          (MediaStream & { old?: boolean }) | null;
        if (stream) stream.old = true;
        return stream !== null;
      });
    expect(await tagStream(A.page)).toBe(true);
    expect(await tagStream(B.page)).toBe(true);

    // A second, signaling-only socket with A's sessionId joins while A's socket stays connected
    // (a duplicated tab). The server evicts A's original socket, which must stop for good, not
    // reconnect and evict the duplicate back (the old ping-pong).
    expect(await A.page.evaluate(() => window.__ccDebug!.openDuplicateSession())).toBe(true);
    await expect(
      A.page.getByRole('heading', { name: 'This call is open in another tab.' }),
    ).toBeVisible();
    // B now sees the duplicate in A's seat (it never answers, so B stays "connecting").
    await expect(B.page.getByText('Connecting to Ann…')).toBeVisible();
    // Still settled a moment later: A did not reconnect and take the seat back by itself.
    await A.page.waitForTimeout(1500);
    await expect(
      A.page.getByRole('heading', { name: 'This call is open in another tab.' }),
    ).toBeVisible();
    await expect(B.page.getByText('Connecting to Ann…')).toBeVisible();

    // Explicit user action: this tab takes the seat back (evicting the duplicate).
    await A.page.getByRole('button', { name: 'Use it here' }).click();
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
    await expect(B.page.getByText('Ann', { exact: true })).toBeVisible();
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});

test('hang up turns the camera off; Rejoin asks for it again', async ({ browser }) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    // Record every local track the page acquires so we can check they are stopped.
    await A.context.addInitScript(() => {
      const w = window as unknown as { __tracks: MediaStreamTrack[] };
      w.__tracks = [];
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = async (c) => {
        const s = await orig(c);
        w.__tracks.push(...s.getTracks());
        return s;
      };
    });
    await connectPair(A.page, B.page);
    await A.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(A.page.getByRole('heading', { name: 'Call ended' })).toBeVisible();
    const states = await A.page.evaluate(() =>
      (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState),
    );
    expect(states.length).toBeGreaterThan(0);
    expect(states.every((s) => s === 'ended')).toBe(true);
    await A.page.getByRole('button', { name: 'Rejoin' }).click();
    await expect(A.page.getByRole('button', { name: 'Turn on camera & mic' })).toBeVisible();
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

test('safe-area padding: non-call layouts get p-safe-6, the call screen stays full-bleed', async ({
  browser,
}) => {
  const users: Awaited<ReturnType<typeof newUser>>[] = [];
  try {
    const A = await newUser(browser);
    users.push(A);
    const B = await newUser(browser);
    users.push(B);
    await A.page.goto('/');
    const homePadding = await A.page.evaluate(() => ({
      root: getComputedStyle(document.getElementById('root')!).paddingTop,
      main: getComputedStyle(document.querySelector('main')!).paddingTop,
    }));
    // env() insets are 0 on desktop, so the utility resolves to p-6 (1.5rem = 24px).
    expect(homePadding).toEqual({ root: '0px', main: '24px' });

    await connectPair(A.page, B.page);
    const call = await A.page.evaluate(() => {
      const main = document.querySelector('main')!.getBoundingClientRect();
      return {
        root: getComputedStyle(document.getElementById('root')!).paddingTop,
        top: main.top,
        height: main.height,
        viewport: window.innerHeight,
      };
    });
    expect(call).toEqual({ root: '0px', top: 0, height: call.viewport, viewport: call.viewport });
  } finally {
    await Promise.allSettled(users.map((u) => u.context.close()));
  }
});
