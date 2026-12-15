import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ROOM_ID_RE } from '@clearconnect/shared';
import { resetInstallPromptForTests } from '../pwa/useInstallPrompt';
import { Home } from './Home';

const prewarm = vi.hoisted(() => vi.fn());
vi.mock('../lib/prewarm', () => ({ prewarmSignaling: prewarm }));

function Where() {
  return <p data-testid="path">{useLocation().pathname}</p>;
}

function setup() {
  const view = render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return Object.assign(userEvent.setup(), { view });
}

beforeEach(() => {
  localStorage.clear();
  resetInstallPromptForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'maxTouchPoints');
});

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}
function fire(type: 'online' | 'offline') {
  setOnline(type === 'online');
  act(() => void window.dispatchEvent(new Event(type)));
}
function setStandalone(standalone: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: standalone && query === '(display-mode: standalone)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}
function setUserAgent(ua: string, maxTouchPoints = 0) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  // jsdom has no maxTouchPoints; removed again in afterEach.
  Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true });
}
function fireBeforeInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => {}),
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  });
  act(() => void window.dispatchEvent(event));
  return event;
}

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPADOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const OFFLINE = "You're offline. Calls need an internet connection.";
const IOS_HINT = 'Install: tap Share, then Add to Home Screen.';

describe('Home', () => {
  it('pre-warms the signaling server on mount', () => {
    setup();
    expect(prewarm).toHaveBeenCalled();
  });

  it('shows the heading', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'ClearConnect' })).toBeInTheDocument();
  });

  it('Start a call navigates to a fresh room', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Start a call' }));
    const path = screen.getByTestId('path').textContent ?? '';
    expect(path.startsWith('/r/')).toBe(true);
    expect(ROOM_ID_RE.test(path.slice(3))).toBe(true);
  });

  it('shows an alert for junk input', async () => {
    const user = setup();
    await user.type(screen.getByLabelText('Join with a code or link'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      "That doesn't look like a ClearConnect link.",
    );
  });

  it('clears the alert when the input changes', async () => {
    const user = setup();
    const input = screen.getByLabelText('Join with a code or link');
    await user.type(input, 'nope');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(input).toHaveAttribute('aria-describedby', 'join-error');
    await user.type(input, 'x');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it.each([
    'https://clearconnect.netlify.app/r/abc-defg-hjk/',
    '  https://x.example/r/ABC-DEFG-HJK?x=1#y ',
    'abc-defg-hjk',
  ])('joins with %j', async (raw) => {
    const user = setup();
    await user.type(screen.getByLabelText('Join with a code or link'), raw);
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/r/abc-defg-hjk');
  });
});

describe('Home: offline', () => {
  it('offline → banner, Start a call and Join disabled; back online → enabled, banner gone', () => {
    setOnline(false);
    setup();
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a call' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Join' })).toBeDisabled();

    fire('online');
    expect(screen.queryByText(OFFLINE)).toBeNull();
    expect(screen.getByRole('button', { name: 'Start a call' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled();
    expect(screen.getByRole('heading', { name: 'ClearConnect' })).toBeInTheDocument();
  });

  it('submitting the Join form while offline does not navigate', () => {
    setOnline(false);
    setup();
    fireEvent.change(screen.getByLabelText('Join with a code or link'), {
      target: { value: 'abc-defg-hjk' },
    });
    const form = screen.getByRole('button', { name: 'Join' }).closest('form');
    if (!form) throw new Error('no form');
    fireEvent.submit(form);
    expect(screen.queryByTestId('path')).toBeNull();
    expect(screen.getByRole('heading', { name: 'ClearConnect' })).toBeInTheDocument();
  });

  it('going offline while on Home shows the banner', () => {
    setOnline(true);
    setup();
    expect(screen.queryByText(OFFLINE)).toBeNull();
    fire('offline');
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a call' })).toBeDisabled();
  });
});

describe('Home: install', () => {
  it('no beforeinstallprompt → no Install app button', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('beforeinstallprompt → Install app; click calls prompt() and hides it', async () => {
    const user = setup();
    const event = fireBeforeInstallPrompt();
    await user.click(screen.getByRole('button', { name: 'Install app' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('appinstalled (e.g. installed from the browser menu) hides the button without a click', () => {
    setup();
    const event = fireBeforeInstallPrompt();
    expect(screen.getByRole('button', { name: 'Install app' })).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event('appinstalled')));
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
    expect(event.prompt).not.toHaveBeenCalled();
  });

  it('a dismissed prompt hides the button (a prompt can only be used once)', async () => {
    const user = setup();
    fireBeforeInstallPrompt('dismissed');
    await user.click(screen.getByRole('button', { name: 'Install app' }));
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('a prompt that fired before Home mounted still shows the button', () => {
    fireBeforeInstallPrompt();
    setup();
    expect(screen.getByRole('button', { name: 'Install app' })).toBeInTheDocument();
  });

  it('standalone → never shown', () => {
    setStandalone(true);
    setup();
    fireBeforeInstallPrompt();
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });
});

describe('Home: iOS install hint', () => {
  it('iPhone Safari, not standalone → hint; dismiss → hidden, and stays hidden after remount', async () => {
    setUserAgent(IPHONE_UA, 5);
    const user = setup();
    expect(screen.getByText(IOS_HINT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss install hint' }));
    expect(screen.queryByText(IOS_HINT)).toBeNull();
    user.view.unmount();
    setup();
    expect(screen.queryByText(IOS_HINT)).toBeNull();
  });

  it('iPadOS (desktop UA with touch) → hint', () => {
    setUserAgent(IPADOS_UA, 5);
    setup();
    expect(screen.getByText(IOS_HINT)).toBeInTheDocument();
  });

  it('macOS Safari (no touch) → no hint', () => {
    setUserAgent(IPADOS_UA, 0);
    setup();
    expect(screen.queryByText(IOS_HINT)).toBeNull();
  });

  it('non-iOS → never', () => {
    setUserAgent(ANDROID_UA, 5);
    setup();
    expect(screen.queryByText(IOS_HINT)).toBeNull();
  });

  it('iOS standalone → no hint', () => {
    setUserAgent(IPHONE_UA, 5);
    setStandalone(true);
    setup();
    expect(screen.queryByText(IOS_HINT)).toBeNull();
  });
});
