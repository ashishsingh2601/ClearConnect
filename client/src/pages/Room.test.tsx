import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallState } from '../call/CallSession';
import { LocalMediaError } from '../call/media';
import { useCallActive } from '../pwa/callActivity';
import { Room } from './Room';

const h = vi.hoisted(() => {
  class FakeSession {
    static instances: FakeSession[] = [];
    opts: Record<string, unknown>;
    state: { kind: string } = { kind: 'idle' };
    listeners = new Map<string, Set<(v: unknown) => void>>();
    start = vi.fn(() => this.emit('state', { kind: 'connecting' }));
    retry = vi.fn();
    setMediaState = vi.fn();
    hangUp = vi.fn(() => this.emit('state', { kind: 'ended' }));
    debugDropSocket = vi.fn();
    debugOpenDuplicateSession = vi.fn(async () => true);
    constructor(opts: Record<string, unknown>) {
      this.opts = opts;
      FakeSession.instances.push(this);
    }
    on(event: string, cb: (v: unknown) => void) {
      let set = this.listeners.get(event);
      if (!set) this.listeners.set(event, (set = new Set()));
      set.add(cb);
      return () => set.delete(cb);
    }
    emit(event: string, v: unknown) {
      if (event === 'state') this.state = v as { kind: string };
      this.listeners.get(event)?.forEach((cb) => cb(v));
    }
  }
  return {
    FakeSession,
    acquireMedia: vi.fn(),
    isCallSupported: vi.fn(() => true),
    setTrackEnabled: vi.fn(),
    stopStream: vi.fn(),
    prewarm: vi.fn(),
  };
});

vi.mock('../lib/prewarm', () => ({ prewarmSignaling: h.prewarm }));
vi.mock('../call/CallSession', () => ({ CallSession: h.FakeSession }));
vi.mock('../call/media', async (importOriginal) => {
  const real = await importOriginal<typeof import('../call/media')>();
  return {
    ...real,
    acquireMedia: h.acquireMedia,
    isCallSupported: h.isCallSupported,
    setTrackEnabled: h.setTrackEnabled,
    stopStream: h.stopStream,
  };
});

function track(kind: 'audio' | 'video') {
  return { kind, enabled: true, readyState: 'live', stop: vi.fn() };
}
function fakeStream(video = true) {
  const tracks = [track('audio'), ...(video ? [track('video')] : [])];
  return {
    id: 'local',
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
}

const session = () => {
  const s = h.FakeSession.instances.at(-1);
  if (!s) throw new Error('no session');
  return s;
};
const setState = (s: CallState) => act(() => session().emit('state', s));
const btn = (name: string | RegExp) => screen.getByRole('button', { name });

function renderRoom(path = '/r/abc-defg-hjk', strict = false) {
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/r/:roomId" element={<Room />} />
        <Route path="/" element={<p>Home page</p>} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

async function turnOn() {
  await act(async () => {
    fireEvent.click(btn('Turn on camera & mic'));
  });
}
function typeName(name: string) {
  const input = screen.getByLabelText('Your name');
  fireEvent.change(input, { target: { value: name } });
}
async function joinAs(name = 'Ann') {
  renderRoom();
  await turnOn();
  typeName(name);
  await act(async () => {
    fireEvent.click(btn('Join'));
  });
}

beforeEach(() => {
  h.FakeSession.instances = [];
  h.acquireMedia.mockReset().mockImplementation(async () => fakeStream());
  h.isCallSupported.mockReset().mockReturnValue(true);
  h.setTrackEnabled.mockReset();
  h.stopStream.mockReset();
  localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('Room: gating', () => {
  it('pre-warms the signaling server on mount', () => {
    renderRoom();
    expect(h.prewarm).toHaveBeenCalled();
  });

  it('invalid room id → "This link isn\'t valid" + Start a new call', () => {
    renderRoom('/r/not-valid');
    expect(screen.getByText("This link isn't valid")).toBeInTheDocument();
    expect(btn('Start a new call')).toBeInTheDocument();
  });

  it('unsupported browser → message', () => {
    h.isCallSupported.mockReturnValue(false);
    renderRoom();
    expect(
      screen.getByText(
        "Your browser can't make video calls. Try the latest Chrome, Safari, Firefox or Edge.",
      ),
    ).toBeInTheDocument();
  });
});

describe('Room: pre-join', () => {
  it('explains, and never acquires media on load', () => {
    renderRoom();
    expect(
      screen.getByText('ClearConnect needs your camera and microphone for the call.'),
    ).toBeInTheDocument();
    expect(h.acquireMedia).not.toHaveBeenCalled();
  });

  it('Join is disabled before media and enabled after camera + name "Ann"', async () => {
    renderRoom();
    typeName('Ann');
    expect(btn('Join')).toBeDisabled();
    await turnOn();
    expect(btn('Join')).toBeEnabled();
  });

  it('a whitespace-only name keeps Join disabled; maxLength is 40', async () => {
    renderRoom();
    await turnOn();
    typeName('   ');
    expect(btn('Join')).toBeDisabled();
    expect(screen.getByLabelText('Your name')).toHaveAttribute('maxLength', '40');
  });

  it('prefills the saved name and saves the normalized name on join', async () => {
    localStorage.setItem('cc:name', 'Zed');
    renderRoom();
    expect(screen.getByLabelText('Your name')).toHaveValue('Zed');
    await turnOn();
    typeName('  Ann   Lee ');
    await act(async () => {
      fireEvent.click(btn('Join'));
    });
    expect(session().opts).toMatchObject({ roomId: 'abc-defg-hjk', name: 'Ann Lee' });
    expect(session().start).toHaveBeenCalled();
    expect(localStorage.getItem('cc:name')).toBe('Ann Lee');
  });

  it('denied → blocked message + Try again', async () => {
    h.acquireMedia.mockRejectedValueOnce(new LocalMediaError('denied'));
    renderRoom();
    await turnOn();
    expect(
      screen.getByText(
        "Camera and microphone are blocked. Allow them in your browser's site settings, then try again.",
      ),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(btn('Try again'));
    });
    expect(h.acquireMedia).toHaveBeenCalledTimes(2);
    typeName('Ann');
    expect(btn('Join')).toBeEnabled(); // media is ready now
  });

  it('no-device → "Join with audio only" calls acquireMedia({video:false})', async () => {
    h.acquireMedia.mockRejectedValueOnce(new LocalMediaError('no-device'));
    renderRoom();
    await turnOn();
    expect(screen.getByText('No camera found.')).toBeInTheDocument();
    h.acquireMedia.mockResolvedValueOnce(fakeStream(false));
    await act(async () => {
      fireEvent.click(btn('Join with audio only'));
    });
    expect(h.acquireMedia).toHaveBeenLastCalledWith({ video: false });
    typeName('Ann');
    expect(btn('Join')).toBeEnabled();
  });

  it('in-use → message + Try again', async () => {
    h.acquireMedia.mockRejectedValueOnce(new LocalMediaError('in-use'));
    renderRoom();
    await turnOn();
    expect(
      screen.getByText('Your camera is being used by another app. Close it and try again.'),
    ).toBeInTheDocument();
    expect(btn('Try again')).toBeInTheDocument();
  });
});

describe('Room: in call', () => {
  it('waiting → "Waiting for someone to join" + share link', async () => {
    await joinAs();
    setState({ kind: 'waiting' });
    expect(screen.getByText('Waiting for someone to join')).toBeInTheDocument();
    expect(screen.getByLabelText('Invite link')).toHaveValue(`${location.origin}/r/abc-defg-hjk`);
  });

  it('waiting {lastLeft: Bob} → "Bob left"', async () => {
    await joinAs();
    setState({ kind: 'waiting', lastLeft: 'Bob' });
    expect(screen.getByText('Bob left')).toBeInTheDocument();
  });

  it('status text for connecting-peer, reconnecting and waking', async () => {
    await joinAs();
    setState({ kind: 'connecting-peer', peer: { id: 'p', name: 'Bob' } });
    expect(screen.getByText('Connecting to Bob…')).toBeInTheDocument();
    setState({ kind: 'reconnecting' });
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();
    setState({ kind: 'waking' });
    expect(
      screen.getByText('Waking up the server… this can take up to a minute.'),
    ).toBeInTheDocument();
  });

  it('peer name "<b>x</b>" renders literally as text', async () => {
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: '<b>x</b>' } });
    expect(screen.getByText('<b>x</b>')).toBeInTheDocument();
    expect(document.querySelector('b')).toBeNull();
  });

  it('remote mic off → "muted" badge', async () => {
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    act(() => session().emit('remoteMedia', { audio: false, video: true }));
    expect(screen.getByText('muted')).toBeInTheDocument();
  });

  it('error room-full → message + Start a new call', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'room-full' });
    expect(screen.getByText('This call already has two people.')).toBeInTheDocument();
    expect(btn('Start a new call')).toBeInTheDocument();
  });

  it('error server-unreachable → Try again calls retry', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'server-unreachable' });
    expect(screen.getByText("Can't reach the ClearConnect server.")).toBeInTheDocument();
    fireEvent.click(btn('Try again'));
    expect(session().retry).toHaveBeenCalled();
  });

  it('error peer-connection-failed → Try again starts a fresh session', async () => {
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    setState({ kind: 'error', error: 'peer-connection-failed' });
    expect(
      screen.getByText("Couldn't connect to Bob. Your networks may be blocking the call."),
    ).toBeInTheDocument();
    const first = session();
    await act(async () => {
      fireEvent.click(btn('Try again'));
    });
    expect(h.FakeSession.instances).toHaveLength(2);
    expect(first.hangUp).toHaveBeenCalled();
    expect(session().start).toHaveBeenCalled();
  });

  it('error invalid-name → back to pre-join', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'invalid-name' });
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  });

  it('Hang up stops the local tracks (camera and mic go off)', async () => {
    await joinAs();
    const stream = await (h.acquireMedia.mock.results[0]?.value as Promise<MediaStream>);
    setState({ kind: 'waiting' });
    expect(h.stopStream).not.toHaveBeenCalled();
    fireEvent.click(btn('Hang up'));
    expect(session().hangUp).toHaveBeenCalled();
    expect(screen.getByText('Call ended')).toBeInTheDocument();
    expect(h.stopStream).toHaveBeenCalledWith(stream);
  });

  it('the session ending by itself (e.g. pagehide) also stops the local tracks', async () => {
    await joinAs();
    const stream = await (h.acquireMedia.mock.results[0]?.value as Promise<MediaStream>);
    setState({ kind: 'ended' });
    expect(screen.getByText('Call ended')).toBeInTheDocument();
    expect(h.stopStream).toHaveBeenCalledWith(stream);
  });

  it('Rejoin returns to pre-join without media; "Turn on camera & mic" re-acquires', async () => {
    await joinAs();
    setState({ kind: 'waiting' });
    fireEvent.click(btn('Hang up'));
    fireEvent.click(btn('Rejoin'));
    expect(btn('Join')).toBeDisabled();
    expect(h.acquireMedia).toHaveBeenCalledTimes(1);
    await turnOn();
    expect(h.acquireMedia).toHaveBeenCalledTimes(2);
    expect(btn('Join')).toBeEnabled();
    await act(async () => {
      fireEvent.click(btn('Join'));
    });
    expect(h.FakeSession.instances).toHaveLength(2);
    expect(session().opts.localStream).toBe(
      await (h.acquireMedia.mock.results[1]?.value as Promise<MediaStream>),
    );
  });

  it.each([
    ['room-full', 'This call already has two people.'],
    ['invalid-room', "This link isn't valid"],
    ['replaced', 'This call is open in another tab.'],
  ] as const)('terminal error %s stops the local tracks', async (error, title) => {
    await joinAs();
    const stream = await (h.acquireMedia.mock.results[0]?.value as Promise<MediaStream>);
    setState({ kind: 'error', error });
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(h.stopStream).toHaveBeenCalledWith(stream);
  });

  it('server-unreachable and peer-connection-failed keep the tracks (Try again reuses them)', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'server-unreachable' });
    setState({ kind: 'error', error: 'peer-connection-failed' });
    expect(h.stopStream).not.toHaveBeenCalled();
  });

  it('error replaced → "open in another tab"; Use it here re-acquires media and rejoins', async () => {
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    setState({ kind: 'error', error: 'replaced' });
    expect(
      screen.getByRole('heading', { name: 'This call is open in another tab.' }),
    ).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Back to home' })).toBeInTheDocument();
    const first = session();
    await act(async () => {
      fireEvent.click(btn('Use it here'));
    });
    expect(h.acquireMedia).toHaveBeenCalledTimes(2);
    expect(h.FakeSession.instances).toHaveLength(2);
    expect(first.hangUp).toHaveBeenCalled();
    expect(session().start).toHaveBeenCalled();
    expect(session().opts).toMatchObject({ roomId: 'abc-defg-hjk', name: 'Ann' });
    expect(session().opts.localStream).toBe(
      await (h.acquireMedia.mock.results[1]?.value as Promise<MediaStream>),
    );
  });

  it('error replaced → Use it here with media blocked lands on pre-join with the problem', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'replaced' });
    h.acquireMedia.mockRejectedValueOnce(new LocalMediaError('denied'));
    await act(async () => {
      fireEvent.click(btn('Use it here'));
    });
    expect(h.FakeSession.instances).toHaveLength(1);
    expect(
      screen.getByText(
        "Camera and microphone are blocked. Allow them in your browser's site settings, then try again.",
      ),
    ).toBeInTheDocument();
  });

  it('error replaced → Back to home goes home', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'replaced' });
    fireEvent.click(screen.getByRole('link', { name: 'Back to home' }));
    expect(screen.getByText('Home page')).toBeInTheDocument();
  });

  it('toggling the mic calls setTrackEnabled and setMediaState', async () => {
    await joinAs();
    setState({ kind: 'waiting' });
    fireEvent.click(btn('Mute microphone'));
    const stream = h.acquireMedia.mock.results[0]?.value as Promise<MediaStream>;
    expect(h.setTrackEnabled).toHaveBeenCalledWith(await stream, 'audio', false);
    expect(session().setMediaState).toHaveBeenLastCalledWith({ audio: false, video: true });
    expect(btn('Unmute microphone')).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaving the page stops local tracks', async () => {
    await joinAs();
    const stream = await (h.acquireMedia.mock.results[0]?.value as Promise<MediaStream>);
    cleanupRoom();
    expect(h.stopStream).toHaveBeenCalledWith(stream);
    expect(session().hangUp).toHaveBeenCalled();
  });

  it('StrictMode: the first session is hung up, the second stays live', async () => {
    renderRoom('/r/abc-defg-hjk', true);
    await turnOn();
    typeName('Ann');
    await act(async () => {
      fireEvent.click(btn('Join'));
    });
    const live = h.FakeSession.instances.filter((s) => s.hangUp.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    expect(live[0]?.start).toHaveBeenCalled();
  });

  it('exposes window.__ccDebug in dev and removes it on cleanup', async () => {
    await joinAs();
    window.__ccDebug?.dropSocket();
    expect(session().debugDropSocket).toHaveBeenCalled();
    await expect(window.__ccDebug?.openDuplicateSession()).resolves.toBe(true);
    expect(session().debugOpenDuplicateSession).toHaveBeenCalled();
    cleanupRoom();
    expect(window.__ccDebug).toBeUndefined();
  });
});

describe('Room: live status region', () => {
  it('one status region stays mounted and holds both "<name> left" and the status text', async () => {
    await joinAs();
    setState({ kind: 'waiting', lastLeft: 'Bob' });
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Bob left');
    expect(region).toHaveTextContent('Waiting for someone to join');
    setState({ kind: 'connecting-peer', peer: { id: 'p', name: 'Cy' } });
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Connecting to Cy…');
    setState({ kind: 'connected', peer: { id: 'p', name: 'Cy' } });
    expect(screen.getByRole('status')).toBe(region);
    expect(region).not.toHaveTextContent('Connecting');
  });
});

describe('Room: focus management', () => {
  const heading = (name: string) => screen.getByRole('heading', { name });

  it('does not move focus on first load', () => {
    renderRoom();
    expect(document.activeElement).toBe(document.body);
  });

  it('call → Hang up focused; ended → heading; rejoin → pre-join heading', async () => {
    await joinAs();
    expect(btn('Hang up')).toHaveFocus();
    fireEvent.click(btn('Hang up'));
    expect(heading('Call ended')).toHaveFocus();
    expect(heading('Call ended')).toHaveAttribute('tabindex', '-1');
    fireEvent.click(btn('Rejoin'));
    expect(heading('Ready to join?')).toHaveFocus();
  });

  it('error screen → its heading is focused', async () => {
    await joinAs();
    setState({ kind: 'error', error: 'room-full' });
    expect(heading('This call already has two people.')).toHaveFocus();
  });

  it('state updates within the call do not steal focus', async () => {
    await joinAs();
    setState({ kind: 'waiting' });
    const mic = btn('Mute microphone');
    mic.focus();
    setState({ kind: 'connecting-peer', peer: { id: 'p', name: 'Bob' } });
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    expect(mic).toHaveFocus();
  });
});

/** Unmount everything rendered (simulates leaving the page). */
function cleanupRoom() {
  cleanup();
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}
function fireNetwork(type: 'online' | 'offline') {
  setOnline(type === 'online');
  act(() => void window.dispatchEvent(new Event(type)));
}
const OFFLINE_BLOCKING = "You're offline. Calls need an internet connection.";
const OFFLINE_IN_CALL = "You're offline — trying to reconnect…";

describe('Room: offline', () => {
  it('offline before joining → blocking banner, Join disabled, no CallSession created', async () => {
    setOnline(false);
    renderRoom();
    expect(screen.getByText(OFFLINE_BLOCKING)).toBeInTheDocument();
    await turnOn(); // the camera preview works without a network
    typeName('Ann');
    expect(btn('Join')).toBeDisabled();
    await act(async () => {
      fireEvent.click(btn('Join'));
    });
    expect(h.FakeSession.instances).toHaveLength(0);
    expect(screen.getByText('Ready to join?')).toBeInTheDocument();
  });

  it('submitting the pre-join form while offline creates no CallSession', async () => {
    setOnline(false);
    renderRoom();
    await turnOn();
    typeName('Ann');
    const form = btn('Join').closest('form');
    if (!form) throw new Error('no form');
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(h.FakeSession.instances).toHaveLength(0);
    expect(screen.getByText('Ready to join?')).toBeInTheDocument();
  });

  it('coming back online before joining clears the banner and enables Join', async () => {
    setOnline(false);
    renderRoom();
    await turnOn();
    typeName('Ann');
    fireNetwork('online');
    expect(screen.queryByText(OFFLINE_BLOCKING)).toBeNull();
    expect(btn('Join')).toBeEnabled();
  });

  it('offline while connected → in-call banner, InCall stays, no hang up', async () => {
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    fireNetwork('offline');
    expect(screen.getByText(OFFLINE_IN_CALL)).toBeInTheDocument();
    expect(screen.queryByText(OFFLINE_BLOCKING)).toBeNull();
    expect(btn('Hang up')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(session().hangUp).not.toHaveBeenCalled();
    fireNetwork('online');
    expect(screen.queryByText(OFFLINE_IN_CALL)).toBeNull();
    expect(h.FakeSession.instances).toHaveLength(1);
  });
});

function CallActiveProbe() {
  return <p data-testid="call-active">{String(useCallActive())}</p>;
}

describe('Room: call activity (holds the update toast)', () => {
  const active = () => screen.getByTestId('call-active').textContent;

  it('active from connecting through connected/reconnecting; inactive on pre-join and after hang up', async () => {
    render(<CallActiveProbe />);
    await joinAs();
    expect(active()).toBe('true'); // connecting
    for (const s of [
      { kind: 'waking' },
      { kind: 'waiting' },
      { kind: 'connecting-peer', peer: { id: 'p', name: 'Bob' } },
      { kind: 'connected', peer: { id: 'p', name: 'Bob' } },
      { kind: 'reconnecting' },
    ] as CallState[]) {
      setState(s);
      expect(active()).toBe('true');
    }
    fireEvent.click(btn('Hang up'));
    expect(active()).toBe('false');
  });

  it('pre-join is not active', () => {
    render(<CallActiveProbe />);
    renderRoom();
    expect(active()).toBe('false');
  });

  it('an error screen is not active', async () => {
    render(<CallActiveProbe />);
    await joinAs();
    setState({ kind: 'error', error: 'server-unreachable' });
    expect(active()).toBe('false');
  });

  it('leaving the room page resets it', async () => {
    render(<CallActiveProbe />);
    await joinAs();
    setState({ kind: 'connected', peer: { id: 'p', name: 'Bob' } });
    expect(active()).toBe('true');
    cleanup();
    render(<CallActiveProbe />);
    expect(active()).toBe('false');
  });
});
