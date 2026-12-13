import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShareLink } from './ShareLink';

const URL_ = 'https://example.com/r/abc-defg-hjk';

function stub(name: 'clipboard' | 'share', value: unknown) {
  Object.defineProperty(navigator, name, { value, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  stub('share', undefined);
  stub('clipboard', undefined);
});

afterEach(() => {
  vi.useRealTimers();
  stub('share', undefined);
  stub('clipboard', undefined);
  Reflect.deleteProperty(document, 'execCommand');
  vi.restoreAllMocks();
});

async function clickCopy() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /copy link|copied/i }));
  });
}

describe('ShareLink', () => {
  it('copies, shows Copied, announces, and reverts after 2000ms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stub('clipboard', { writeText });
    render(<ShareLink url={URL_} />);
    await clickCopy();
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('Link copied');
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('');
  });

  it('shows failure message and selects input when both paths fail', async () => {
    stub('clipboard', { writeText: vi.fn().mockRejectedValue(new Error('no')) });
    Object.defineProperty(document, 'execCommand', {
      value: vi.fn().mockReturnValue(false),
      configurable: true,
    });
    render(<ShareLink url={URL_} />);
    await clickCopy();
    expect(screen.getByText(/Couldn't copy\. Press Ctrl\/⌘\+C\./)).toBeVisible();
    const input = screen.getByDisplayValue(URL_) as HTMLInputElement;
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(URL_.length);
  });

  it('has no Share invite button without navigator.share', () => {
    render(<ShareLink url={URL_} />);
    expect(screen.queryByRole('button', { name: 'Share invite' })).toBeNull();
  });

  it('calls navigator.share and ignores AbortError', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    stub('share', share);
    render(<ShareLink url={URL_} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share invite' }));
    });
    expect(share).toHaveBeenCalledWith({ title: 'Join my ClearConnect call', url: URL_ });
    expect(screen.queryByText(/Couldn't copy/)).toBeNull();
  });

  it('clears the timer on unmount', async () => {
    stub('clipboard', { writeText: vi.fn().mockResolvedValue(undefined) });
    const { unmount } = render(<ShareLink url={URL_} />);
    await clickCopy();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps focus and full selection on repeated failures', async () => {
    stub('clipboard', { writeText: vi.fn().mockRejectedValue(new Error('no')) });
    Object.defineProperty(document, 'execCommand', {
      value: vi.fn().mockReturnValue(false),
      configurable: true,
    });
    render(<ShareLink url={URL_} />);
    const input = screen.getByDisplayValue(URL_) as HTMLInputElement;
    for (let i = 0; i < 2; i++) {
      input.blur();
      input.setSelectionRange(0, 0);
      await clickCopy();
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(URL_.length);
    }
  });

  it('falls back to copy when share fails with a non-Abort error', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stub('clipboard', { writeText });
    stub('share', vi.fn().mockRejectedValue(new Error('boom')));
    render(<ShareLink url={URL_} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share invite' }));
    });
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
  });

  it('schedules no timer if unmounted while the copy is in flight', async () => {
    let resolve!: () => void;
    const writeText = vi.fn().mockReturnValue(new Promise<void>((r) => (resolve = r)));
    stub('clipboard', { writeText });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<ShareLink url={URL_} />);
    await clickCopy();
    unmount();
    await act(async () => {
      resolve();
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(err).not.toHaveBeenCalled();
  });
});
