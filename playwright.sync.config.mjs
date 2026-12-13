import { defineConfig } from '@playwright/test';
export default defineConfig({
  testMatch: '**/sync.spec.mjs',
  use: {channel:'chrome',baseURL:'http://127.0.0.1:8791'},
  webServer: ['owner','anonymous','outsider'].map((mode,i) => ({
    command: 'node tests/start-worker.mjs ' + mode,
    port: 8791+i,
    timeout: 30000,
    gracefulShutdown: {signal:'SIGTERM',timeout:3000},
  })),
});
