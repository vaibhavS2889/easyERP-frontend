import { defineConfig } from '@playwright/test';

// Browser tests of the flows that already work, run against the built app on demo data.
// They guard old features while new modules are added: `npm run e2e`.
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // Demo data only: never point these tests at a live server.
    env: { VITE_API_URL: '' },
  },
});
