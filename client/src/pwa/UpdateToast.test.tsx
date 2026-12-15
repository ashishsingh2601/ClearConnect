import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCallActive } from './callActivity';
import { UpdateToast } from './UpdateToast';

const sw = vi.hoisted(() => ({
  needRefresh: false,
  updateServiceWorker: vi.fn(async () => {}),
  options: undefined as undefined | { onNeedReload?: () => void },
}));
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (options?: { onNeedReload?: () => void }) => {
    sw.options ??= options;
    return {
      needRefresh: [sw.needRefresh, vi.fn()],
      offlineReady: [false, vi.fn()],
      updateServiceWorker: sw.updateServiceWorker,
    };
  },
}));

const reload = vi.fn();

beforeEach(() => {
  sw.needRefresh = false;
  sw.options = undefined;
  reload.mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
  sw.updateServiceWorker.mockClear();
  act(() => setCallActive(false));
});
afterEach(() => {
  act(() => setCallActive(false));
  vi.unstubAllGlobals();
});

describe('UpdateToast', () => {
  it('renders nothing when no update is waiting', () => {
    render(<UpdateToast />);
    expect(screen.queryByText('Update available')).toBeNull();
  });

  it('shows "Update available" + Reload in a status region when an update is waiting', () => {
    sw.needRefresh = true;
    render(<UpdateToast />);
    expect(screen.getByRole('status')).toHaveTextContent('Update available');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('is held while a call is active and appears once the call ends', () => {
    sw.needRefresh = true;
    act(() => setCallActive(true));
    render(<UpdateToast />);
    expect(screen.queryByText('Update available')).toBeNull();
    act(() => setCallActive(false));
    expect(screen.getByText('Update available')).toBeInTheDocument();
  });

  it('Reload calls updateServiceWorker(true); it is never called on its own', async () => {
    sw.needRefresh = true;
    render(<UpdateToast />);
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
  });

  // The plugin's 'controlling' listener (another tab clicked Reload and the new SW took over) calls
  // onNeedReload — without it, it would call location.reload() and kill a call in progress.
  it('onNeedReload with no call active reloads now', () => {
    render(<UpdateToast />);
    expect(sw.options?.onNeedReload).toBeTypeOf('function');
    act(() => sw.options!.onNeedReload!());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('onNeedReload during a call does not reload; the toast offers Reload once the call ends', async () => {
    act(() => setCallActive(true));
    render(<UpdateToast />);
    act(() => sw.options!.onNeedReload!());
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByText('Update available')).toBeNull();
    act(() => setCallActive(false));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText('Update available')).toBeInTheDocument();
    // The new SW already controls the page: Reload just reloads (no waiting SW to skip).
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
