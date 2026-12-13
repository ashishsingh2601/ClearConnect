import { defineConfig } from '@playwright/test';

const SERVER_PORT = 3199;
const CLIENT_PORT = 5199;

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
        permissions: ['camera', 'microphone'],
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
      env: { PORT: String(SERVER_PORT), ALLOWED_ORIGINS: `http://localhost:${CLIENT_PORT}` },
    },
    {
      command: `npm run dev -w client -- --port ${CLIENT_PORT} --strictPort`,
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: false,
      env: { VITE_SIGNALING_URL: `http://localhost:${SERVER_PORT}` },
    },
  ],
});
