import { devices, expect, test } from '@playwright/test';
import { connectPair, expectRemoteVideoPlaying, joinAs, newUser } from './helpers';

test('connects two browsers and shows names', async ({ browser }) => {
  const A = await newUser(browser);
  const B = await newUser(browser);
  try {
    await connectPair(A.page, B.page);
    await expect(A.page.getByText('Ben', { exact: true })).toBeVisible();
    await expect(B.page.getByText('Ann', { exact: true })).toBeVisible();
  } finally {
    await A.context.close();
    await B.context.close();
  }
});

test('hang-up propagates to the other side', async ({ browser }) => {
  const A = await newUser(browser);
  const B = await newUser(browser);
  try {
    await connectPair(A.page, B.page);
    await B.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(B.page.getByRole('heading', { name: 'Call ended' })).toBeVisible();
    await expect(A.page.getByText('Ben left')).toBeVisible();
    await expect(A.page.getByText('Waiting for someone to join')).toBeVisible();
  } finally {
    await A.context.close();
    await B.context.close();
  }
});

test('a third person gets the room-full message', async ({ browser }) => {
  const A = await newUser(browser);
  const B = await newUser(browser);
  const C = await newUser(browser);
  try {
    const url = await connectPair(A.page, B.page);
    await joinAs(C.page, url, 'Cat');
    await expect(C.page.getByText('This call already has two people.')).toBeVisible();
    // The existing call is undisturbed.
    await expectRemoteVideoPlaying(A.page);
    await expectRemoteVideoPlaying(B.page);
  } finally {
    await A.context.close();
    await B.context.close();
    await C.context.close();
  }
});

test('reconnect keeps the seat after the socket drops', async ({ browser }) => {
  const A = await newUser(browser);
  const B = await newUser(browser);
  try {
    await connectPair(A.page, B.page);
    // Fail fast if A ever sees the room-full message.
    const full = A.page.getByText('This call already has two people.');
    await A.page.evaluate(() => window.__ccDebug!.dropSocket());
    await expectRemoteVideoPlaying(A.page);
    await expectRemoteVideoPlaying(B.page);
    await expect(full).toHaveCount(0);
    await expect(A.page.getByText('Ben', { exact: true })).toBeVisible();
  } finally {
    await A.context.close();
    await B.context.close();
  }
});

test('deep link on a mobile viewport keeps Join on screen', async ({ browser }) => {
  const A = await newUser(browser);
  const M = await newUser(browser, { ...devices['Pixel 7'] });
  try {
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
    await A.context.close();
    await M.context.close();
  }
});
