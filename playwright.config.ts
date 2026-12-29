import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4387';
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 1,
  use: {
    baseURL, acceptDownloads: true, viewport: { width: 1366, height: 840 },
    // The update tests opt in with a simulated release. Keep other tests local.
    storageState: { cookies: [], origins: [{ origin:baseURL, localStorage:[{name:'resume:updates:auto',value:'off'}] }] },
  },
  webServer: { command: 'npm run preview -- --port 4387', url: baseURL, reuseExistingServer: false },
  projects: [
    { name: 'edge', use: { channel: 'msedge' } },
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
