import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    // The Tako server (docs/api.md §1). When it is not running, the app falls back to web/fixtures/.
    // changeOrigin: the server's Host check (api.md §1) only accepts its own host.
    proxy: { '/api': { target: 'http://127.0.0.1:8256', changeOrigin: true } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    // Above the 5 s findBy/waitFor limit (test-setup.ts), so a slow step fails with its own message.
    testTimeout: 15_000,
    // Not one jsdom worker per core: on a busy machine (the Raku suite alongside) that many starve each other, and
    // the pool times out starting them.
    maxWorkers: 4,
    css: { modules: { classNameStrategy: 'non-scoped' } },
  },
});
