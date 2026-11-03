import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.mjs',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    browserName: 'chromium',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
    cwd: '../jukebox-web-controller',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Member sign-in goes through the RadioTEDU account page. Keep it same-origin so the
    // controller adds `return_to`; the spec stubs the page instead of reaching radiotedu.com.
    env: { VITE_ACCOUNT_PAGE_URL: 'http://127.0.0.1:5173/profilim/' },
  },
});
