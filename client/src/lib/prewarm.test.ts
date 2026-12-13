import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prewarmSignaling, resetPrewarmForTests } from './prewarm';

beforeEach(() => resetPrewarmForTests());

describe('prewarmSignaling', () => {
  it('fires one GET /healthz per page load, however often it is called', () => {
    const fetchFn = vi.fn(() => Promise.resolve(new Response('{}')));
    prewarmSignaling('https://sig.example', fetchFn);
    prewarmSignaling('https://sig.example', fetchFn);
    prewarmSignaling('https://other.example', fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith('https://sig.example/healthz', { cache: 'no-store' });
  });

  it('swallows network errors (sync throw or rejection)', async () => {
    const rejecting = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(() => prewarmSignaling('https://sig.example', rejecting)).not.toThrow();
    await Promise.resolve();
    resetPrewarmForTests();
    const throwing = vi.fn((): Promise<Response> => {
      throw new TypeError('bad url');
    });
    expect(() => prewarmSignaling('https://sig.example', throwing)).not.toThrow();
  });

  it('does nothing without a signaling URL', () => {
    const fetchFn = vi.fn(() => Promise.resolve(new Response('{}')));
    prewarmSignaling('', fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
    prewarmSignaling('https://sig.example', fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
