const raw: string | undefined = import.meta.env.VITE_SIGNALING_URL;

export const SIGNALING_URL: string = (
  raw || (import.meta.env.DEV ? 'http://localhost:3001' : '')
).replace(/\/+$/, '');
