import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidSessionId } from '@clearconnect/shared';

async function fresh() {
  vi.resetModules();
  return import('./storage');
}

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe('storage', () => {
  it('returns a stable valid session id', async () => {
    const { getSessionId } = await fresh();
    const a = getSessionId();
    expect(isValidSessionId(a)).toBe(true);
    expect(getSessionId()).toBe(a);
    expect(sessionStorage.getItem('cc:session')).toBe(a);
  });

  it('reuses the id across module loads in the same tab', async () => {
    const a = (await fresh()).getSessionId();
    expect((await fresh()).getSessionId()).toBe(a);
  });

  it('still returns a valid stable id when sessionStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { getSessionId } = await fresh();
    const a = getSessionId();
    expect(isValidSessionId(a)).toBe(true);
    expect(getSessionId()).toBe(a);
  });

  it('saves and reads the name', async () => {
    const { getSavedName, saveName } = await fresh();
    expect(getSavedName()).toBe('');
    saveName('Ada');
    expect(getSavedName()).toBe('Ada');
    expect(localStorage.getItem('cc:name')).toBe('Ada');
  });

  it('keeps the name in memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { getSavedName, saveName } = await fresh();
    saveName('Grace');
    expect(getSavedName()).toBe('Grace');
  });
});
