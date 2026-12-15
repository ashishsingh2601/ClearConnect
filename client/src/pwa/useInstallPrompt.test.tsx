import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetInstallPromptForTests, useInstallPrompt } from './useInstallPrompt';

beforeEach(() => resetInstallPromptForTests());

function firePrompt(prompt: () => Promise<void>, userChoice: Promise<unknown>) {
  userChoice.catch(() => {}); // only install() should observe it
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(prompt),
    userChoice,
  });
  act(() => void window.dispatchEvent(event));
  return event;
}

describe('useInstallPrompt.install', () => {
  it('a rejecting prompt() is swallowed and the button goes away', async () => {
    const event = firePrompt(
      () => Promise.reject(new Error('NotAllowedError')),
      Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    );
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.canInstall).toBe(true);
    await act(async () => {
      await expect(result.current.install()).resolves.toBeUndefined();
    });
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(result.current.canInstall).toBe(false);
  });

  it('a rejecting userChoice is swallowed', async () => {
    firePrompt(() => Promise.resolve(), Promise.reject(new Error('stale')));
    const { result } = renderHook(() => useInstallPrompt());
    await act(async () => {
      await expect(result.current.install()).resolves.toBeUndefined();
    });
    expect(result.current.canInstall).toBe(false);
  });
});
