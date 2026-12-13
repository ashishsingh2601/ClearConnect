import { createApp } from './app';
import { loadConfig } from './config';

try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
}

const cfg = loadConfig(process.env);
createApp(cfg).httpServer.listen(cfg.port, () => {
  console.log(`ClearConnect signaling on :${cfg.port}`);
});
