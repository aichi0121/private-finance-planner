import { defineConfig } from '@playwright/test';
export default defineConfig({
  testMatch: '**/planner.spec.mjs',
  use: { channel: 'chrome', baseURL: 'http://127.0.0.1:8790', timezoneId: 'Asia/Taipei' },
  webServer: { command: 'python3 -m http.server 8790 --bind 127.0.0.1 --directory public', url: 'http://127.0.0.1:8790' },
});
