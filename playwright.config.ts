import { defineConfig } from '@playwright/test';

const SERVER_PORT = 3199;
const CLIENT_PORT = 5199;
// Production build + `vite preview`: the only place the service worker exists (e2e/pwa.spec.ts).
const PREVIEW_PORT = 5198;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${CLIENT_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'npm run dev -w server',
      url: `http://localhost:${SERVER_PORT}/healthz`,
      reuseExistingServer: false,
      env: {
        PORT: String(SERVER_PORT),
        ALLOWED_ORIGINS: `http://localhost:${CLIENT_PORT},http://localhost:${PREVIEW_PORT}`,
      },
    },
    // --bypass-lock: Vite 8 refuses a second dev/preview process per project (e.g. a developer's
    // own `npm run dev`); these servers use their own strict ports, so the lock doesn't apply.
    {
      command: `npm run dev -w client -- --port ${CLIENT_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: false,
      env: { VITE_SIGNALING_URL: `http://localhost:${SERVER_PORT}` },
    },
    {
      command: `npm run build -w client && npm run preview -w client -- --port ${PREVIEW_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${PREVIEW_PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_SIGNALING_URL: `http://localhost:${SERVER_PORT}` },
    },
  ],
});
