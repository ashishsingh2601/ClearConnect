import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ROOM_ID_RE } from '@clearconnect/shared';
import { Home } from './Home';

const prewarm = vi.hoisted(() => vi.fn());
vi.mock('../lib/prewarm', () => ({ prewarmSignaling: prewarm }));

function Where() {
  return <p data-testid="path">{useLocation().pathname}</p>;
}

function setup() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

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
