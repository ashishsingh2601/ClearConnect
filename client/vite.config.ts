import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  if (command === 'build' && !env.VITE_SIGNALING_URL) {
    throw new Error('VITE_SIGNALING_URL must be set for production builds');
  }
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt', // never auto-reload: the app shows an "Update available" toast
        injectRegister: false, // registered from React via useRegisterSW (src/pwa/SwRegistration)
        strategies: 'generateSW',
        includeManifestIcons: false, // globPatterns already precaches everything in public/
        manifest: {
          name: 'ClearConnect',
          short_name: 'ClearConnect',
          description: 'Free 1:1 video calls. Share a link, talk face to face.',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          id: '/',
          theme_color: '#0b0d12',
          background_color: '#0b0d12',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            {
              src: '/icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
          globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
          // push + notificationclick handlers (plain JS, served from public/).
          importScripts: ['/push-sw.js'],
          // Nothing is cached at runtime: the signaling origin, /api and Socket.IO always hit the network.
          runtimeCaching: [],
        },
        devOptions: { enabled: false },
      }),
    ],
    // strictPort: never silently move to a port the server's ALLOWED_ORIGINS (CORS) rejects.
    server: { port: 5173, strictPort: true },
  };
});
