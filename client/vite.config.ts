import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  if (command === 'build' && !env.VITE_SIGNALING_URL) {
    throw new Error('VITE_SIGNALING_URL must be set for production builds');
  }
  return {
    plugins: [react(), tailwindcss()],
    // strictPort: never silently move to a port the server's ALLOWED_ORIGINS (CORS) rejects.
    server: { port: 5173, strictPort: true },
  };
});
