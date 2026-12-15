import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as joinedFallback from './joinedFallback';
import { NotifyButton } from './NotifyButton';
import { resetPushKeyForTests } from './push';
import { installPushEnv, pretendIos, SUB_JSON, type PushEnv } from './testGlobals';

const LABEL = 'Notify me when someone joins';
const KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

let env: PushEnv;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  env = installPushEnv();
  fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({ enabled: true, publicKey: KEY }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  resetPushKeyForTests();
  localStorage.clear();
});
afterEach(() => {
  env.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function renderButton(onSubscribed = vi.fn()) {
  await act(async () => {
    render(<NotifyButton onSubscribed={onSubscribed} />);
  });
  return onSubscribed;
}
const button = () => screen.queryByRole('button', { name: LABEL });

describe('NotifyButton: when it shows', () => {
  it('supported + key + permission default → shown', async () => {
    await renderButton();
    expect(button()).toBeInTheDocument();
  });

  it('permission denied → hidden', async () => {
    env.permission = 'denied';
    await renderButton();
    expect(button()).toBeNull();
  });

  it('permission already granted → hidden (Room subscribes silently)', async () => {
    env.permission = 'granted';
    await renderButton();
    expect(button()).toBeNull();
  });

  it('declined before (cc.pushDeclined) → hidden', async () => {
    localStorage.setItem('cc.pushDeclined', '1');
    await renderButton();
    expect(button()).toBeNull();
  });

  it('push disabled on the server (no key) → hidden', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ enabled: false }) });
    await renderButton();
    expect(button()).toBeNull();
  });

  it('no PushManager → hidden, and the key is never fetched', async () => {
    delete (window as { PushManager?: unknown }).PushManager;
    await renderButton();
    expect(button()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('iOS Safari tab (not installed) → hidden; installed iOS app → shown', async () => {
    let undo = pretendIos(false);
    const { unmount } = render(<NotifyButton onSubscribed={vi.fn()} />);
    await act(async () => {});
    expect(button()).toBeNull();
    unmount();
    undo();
    undo = pretendIos(true);
    await renderButton();
    expect(button()).toBeInTheDocument();
    undo();
  });
});

describe('NotifyButton: click', () => {
  it('asks permission, subscribes, hands the subscription over and goes away', async () => {
    env.requestPermission.mockImplementation(async () => (env.permission = 'granted'));
    const onSubscribed = await renderButton();
    await act(async () => {
      fireEvent.click(button()!);
    });
    expect(env.requestPermission).toHaveBeenCalled();
    expect(env.pushSubscribe).toHaveBeenCalled();
    expect(onSubscribed).toHaveBeenCalledWith(SUB_JSON);
    expect(button()).toBeNull();
  });

  it('Block → remembered, button gone, no subscription', async () => {
    env.requestPermission.mockImplementation(async () => (env.permission = 'denied'));
    const onSubscribed = await renderButton();
    await act(async () => {
      fireEvent.click(button()!);
    });
    expect(localStorage.getItem('cc.pushDeclined')).toBe('1');
    expect(button()).toBeNull();
    expect(onSubscribed).not.toHaveBeenCalled();
    expect(env.pushSubscribe).not.toHaveBeenCalled();
  });

  it('prompt dismissed (still default) → the button stays', async () => {
    const onSubscribed = await renderButton();
    await act(async () => {
      fireEvent.click(button()!);
    });
    expect(button()).toBeInTheDocument();
    expect(onSubscribed).not.toHaveBeenCalled();
  });

  it('subscribe fails after grant → no callback, button gone (permission is no longer default)', async () => {
    env.requestPermission.mockImplementation(async () => (env.permission = 'granted'));
    env.pushSubscribe.mockRejectedValue(new Error('push service down'));
    const onSubscribed = await renderButton();
    await act(async () => {
      fireEvent.click(button()!);
    });
    expect(onSubscribed).not.toHaveBeenCalled();
    expect(button()).toBeNull();
  });
});

describe('NotifyButton: audio', () => {
  it('the tap primes the join-alert audio before anything async (user gesture)', async () => {
    const prime = vi.spyOn(joinedFallback, 'primeJoinAlertAudio').mockImplementation(() => {});
    env.requestPermission.mockImplementation(async () => {
      expect(prime).toHaveBeenCalledTimes(1);
      return (env.permission = 'denied');
    });
    await renderButton();
    await act(async () => {
      fireEvent.click(button()!);
    });
    expect(prime).toHaveBeenCalledTimes(1);
    expect(env.requestPermission).toHaveBeenCalled();
  });
});
