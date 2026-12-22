import { defineConfig } from '@playwright/test';
// Never reuse a developer's live Vite server: it may be serving an older build.
const port = 5189;
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL, viewport: { width: 1240, height: 840 }, channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: {
    command: `npm run dev:web -- --port ${port} --strictPort`,
    env: { AMBLELOFT_E2E: '1' },
    url: baseURL,
    reuseExistingServer: false,
  },
});
