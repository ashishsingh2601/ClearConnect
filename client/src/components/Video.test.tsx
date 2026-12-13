import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Video } from './Video';

const A = { id: 'a' } as unknown as MediaStream;
const B = { id: 'b' } as unknown as MediaStream;

let play: ReturnType<typeof vi.fn<() => Promise<void>>>;
beforeEach(() => {
  play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
});
afterEach(() => vi.restoreAllMocks());

function videoEl(): HTMLVideoElement {
  const el = document.querySelector('video');
  if (!el) throw new Error('no video');
  return el;
}

describe('Video', () => {
  it('sets srcObject to A then B as the stream changes', () => {
    const { rerender } = render(<Video stream={A} label="Remote" />);
    expect(videoEl().srcObject).toBe(A);
    rerender(<Video stream={B} label="Remote" />);
    expect(videoEl().srcObject).toBe(B);
    rerender(<Video stream={null} label="Remote" />);
    expect(videoEl().srcObject).toBeNull();
  });

  it('is inline + autoplay; muted when asked', () => {
    render(<Video stream={A} label="You" muted mirrored />);
    const el = videoEl();
    expect(el.autoplay).toBe(true);
    expect(el.hasAttribute('playsinline')).toBe(true);
    expect(el.muted).toBe(true);
  });

  it('shows "Tap to start audio" when autoplay is blocked, and plays on tap', async () => {
    play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    await act(async () => {
      render(<Video stream={A} label="Remote" />);
    });
    const btn = screen.getByRole('button', { name: 'Tap to start audio' });
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(play).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Tap to start audio' })).toBeNull();
  });

  it('resets "Tap to start audio" when the stream changes (to another stream or null)', async () => {
    play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    let r!: ReturnType<typeof render>;
    await act(async () => {
      r = render(<Video stream={A} label="Remote" />);
    });
    expect(screen.getByRole('button', { name: 'Tap to start audio' })).toBeInTheDocument();
    play.mockReturnValueOnce(new Promise<void>(() => undefined)); // B's play() never settles
    await act(async () => {
      r.rerender(<Video stream={B} label="Remote" />);
    });
    expect(screen.queryByRole('button', { name: 'Tap to start audio' })).toBeNull();

    play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    await act(async () => {
      r.rerender(<Video stream={A} label="Remote" />);
    });
    expect(screen.getByRole('button', { name: 'Tap to start audio' })).toBeInTheDocument();
    await act(async () => {
      r.rerender(<Video stream={null} label="Remote" />);
    });
    expect(screen.queryByRole('button', { name: 'Tap to start audio' })).toBeNull();
  });
});
