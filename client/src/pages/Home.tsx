import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { generateRoomId } from '@clearconnect/shared';
import { prewarmSignaling } from '../lib/prewarm';
import { parseRoomInput } from '../lib/roomInput';
import { InstallControls } from '../pwa/InstallControls';
import { OfflineBanner } from '../pwa/OfflineBanner';
import { useOnline } from '../pwa/useOnline';

export function Home() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const online = useOnline();
  useEffect(() => prewarmSignaling(), []); // wake a sleeping server while the user decides

  function join(e: FormEvent) {
    e.preventDefault();
    if (!online) return;
    const id = parseRoomInput(value);
    if (!id) {
      setError(true);
      return;
    }
    setError(false);
    void navigate(`/r/${id}`);
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 p-safe-6">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">ClearConnect</h1>
        <p className="mt-2 text-slate-400">
          Free 1:1 video calls. Share a link, talk face to face.
        </p>
      </header>

      {!online && <OfflineBanner variant="blocking" />}

      <button
        type="button"
        disabled={!online}
        onClick={() => void navigate(`/r/${generateRoomId()}`)}
        className="min-h-12 rounded-lg bg-indigo-500 px-4 text-base font-medium text-white disabled:opacity-50"
      >
        Start a call
      </button>

      <form onSubmit={join} className="flex flex-col gap-3" noValidate>
        <label htmlFor="join-input" className="text-sm text-slate-300">
          Join with a code or link
        </label>
        <input
          id="join-input"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(false);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={error}
          aria-describedby={error ? 'join-error' : undefined}
          className="min-h-12 rounded-lg border border-slate-600 bg-slate-900 px-3 text-base text-white"
        />
        {error && (
          <p id="join-error" role="alert" className="text-sm text-red-400">
            That doesn't look like a ClearConnect link.
          </p>
        )}
        <button
          type="submit"
          disabled={!online}
          className="min-h-12 rounded-lg border border-slate-500 px-4 text-base font-medium disabled:opacity-50"
        >
          Join
        </button>
      </form>

      <InstallControls />
    </main>
  );
}
