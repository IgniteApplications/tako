import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** The Tako server (`tako serve`'s default port). */
const TAKO = 'http://127.0.0.1:8256';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    // The Tako server (docs/api.md §1). When it is not running, the app falls back to web/fixtures/.
    // changeOrigin: the server's Host check (api.md §1) only accepts its own host. `origin`: its POST check (§37.4) only
    // accepts its own origin, and the browser sends Vite's (lower case: it replaces the browser's header).
    proxy: { '/api': { target: TAKO, changeOrigin: true, headers: { origin: TAKO } } },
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
