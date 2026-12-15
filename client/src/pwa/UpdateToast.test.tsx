import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCallActive } from './callActivity';
import { UpdateToast } from './UpdateToast';

const sw = vi.hoisted(() => ({
  needRefresh: false,
  updateServiceWorker: vi.fn(async () => {}),
}));
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [sw.needRefresh, vi.fn()],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: sw.updateServiceWorker,
  }),
}));

beforeEach(() => {
  sw.needRefresh = false;
  sw.updateServiceWorker.mockClear();
  act(() => setCallActive(false));
});
afterEach(() => act(() => setCallActive(false)));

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
});
